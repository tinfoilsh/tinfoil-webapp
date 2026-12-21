import { API_BASE_URL, FIREBASE_CONFIG, FIREBASE_VAPID_KEY } from '@/config'
import { authTokenManager } from '@/services/auth'
import { logError } from '@/utils/error-handling'
import { settleWithAbortSignal } from '@tinfoil/chat-client/abort-signal'
import { forgetReplyTag, rememberReplyTag } from './reply-tags'

const SERVICE_WORKER_URL = '/firebase-messaging-sw.js'
const SERVICE_WORKER_SCOPE = '/push/'
const DEVICES_URL = `${API_BASE_URL}/api/notifications/devices`
const PUSH_DEVICE_KIND_FID = 'fid'
// How long an account's sign-out waits for FCM and the control plane before
// it goes on without them.
export const PUSH_REVOKE_TIMEOUT_MS = 5_000

// The device registration this page last made with the control plane, which
// it does not make again.
let registered: { userId: string; token: string } | null = null
// Serializes FCM register/unregister operations so concurrent callers never
// overwrite each other's single onRegistered handler or recreate a push
// subscription after revocation begins.
let fidOps: Promise<void> = Promise.resolve()
let revocationEpoch = 0

function pushNotificationsConfigured(): boolean {
  return (
    Object.values(FIREBASE_CONFIG).every(Boolean) && Boolean(FIREBASE_VAPID_KEY)
  )
}

function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'Notification' in window &&
    'PushManager' in window
  )
}

export function pushNotificationsAvailable(): boolean {
  return pushNotificationsConfigured() && pushSupported()
}

export function pushPermissionDenied(): boolean {
  return (
    typeof window !== 'undefined' &&
    'Notification' in window &&
    Notification.permission === 'denied'
  )
}

export function pushPermissionGranted(): boolean {
  return (
    typeof window !== 'undefined' &&
    'Notification' in window &&
    Notification.permission === 'granted'
  )
}

// Asks for permission to show notifications, in the click that turns them
// on, and says whether this browser may show them.
export async function requestPushPermission(): Promise<boolean> {
  return (await Notification.requestPermission()) === 'granted'
}

// The Firebase SDK, loaded when this browser registers or revokes rather
// than with the page.
async function firebaseMessaging() {
  const [{ initializeApp }, sdk] = await Promise.all([
    import('firebase/app'),
    import('firebase/messaging'),
  ])
  if (!(await sdk.isSupported()))
    throw new Error('This browser does not support Firebase messaging')
  const app = initializeApp(FIREBASE_CONFIG)
  return { app, sdk, messaging: sdk.getMessaging(app) }
}

// Resolves once the registration has an active worker, which subscribing it
// to push needs and registering it does not wait for.
function activated(registration: ServiceWorkerRegistration): Promise<void> {
  if (registration.active) return Promise.resolve()
  const worker = registration.installing ?? registration.waiting
  return new Promise((resolve, reject) => {
    if (!worker) {
      reject(new Error('The notification worker did not install'))
      return
    }
    const changed = () => {
      if (worker.state === 'activated') resolve()
      else if (worker.state === 'redundant')
        reject(new Error('The notification worker failed to install'))
      else return
      worker.removeEventListener('statechange', changed)
    }
    worker.addEventListener('statechange', changed)
  })
}

type FirebaseMessaging = Awaited<ReturnType<typeof firebaseMessaging>>

// Registers the browser with FCM using its Firebase Installation ID (FID),
// delivered via the required onRegistered callback rather than as register()'s
// return value.
async function registerFid(
  { sdk, messaging }: FirebaseMessaging,
  registration: ServiceWorkerRegistration,
  signal: AbortSignal,
  epoch: number,
): Promise<string> {
  const run = fidOps.then(async () => {
    signal.throwIfAborted()
    if (epoch !== revocationEpoch) {
      throw new DOMException('Push registration revoked', 'AbortError')
    }
    let fid: string | undefined
    const unsubscribe = sdk.onRegistered(messaging, (id) => {
      fid = id
    })
    try {
      await sdk.register(messaging, {
        vapidKey: FIREBASE_VAPID_KEY,
        serviceWorkerRegistration: registration,
      })
    } finally {
      unsubscribe()
    }
    if (!fid) {
      throw new Error('Firebase messaging did not report an installation ID')
    }
    return fid
  })
  fidOps = run.then(
    () => {},
    () => {},
  )
  return run
}

// Adds this browser to, or removes it from, the devices the control plane
// notifies for the account whose session the signal ends with.
async function devicesRequest(
  method: 'POST' | 'DELETE',
  token: string,
  session: AbortSignal,
): Promise<void> {
  const headers = await authTokenManager.getAuthHeaders(session)
  const payload =
    method === 'POST' ? { token, kind: PUSH_DEVICE_KIND_FID } : { token }
  const response = await fetch(DEVICES_URL, {
    method,
    headers,
    body: JSON.stringify(payload),
    // An account's session ends before the next account's credentials can
    // be read, so a request that is sent carries those of the account that
    // asked.
    signal: session,
  })
  if (!response.ok)
    throw new Error(`Notification devices request failed: ${response.status}`)
}

// Whether the browser will be notified of the reply, needs no notification
// because the reply's run is ending or over, or could not be set up to be.
type ReplyNotification = 'confirmed' | 'unneeded' | 'failed'

interface ReplyNotificationRequest {
  userId: string
  // Ends with the account's session on this page, as when it signs out or
  // another account signs in.
  session: AbortSignal
  // The in-app path of the reply's chat, which its notification opens.
  path: string
  // Asks the chat service to notify the account under a tag once the reply's
  // run ends, on the device the FCM token names alone, and says whether it
  // will.
  notify(tag: string, device: string): Promise<boolean>
}

/**
 * Has this browser notified when a reply is ready: asks for notification
 * permission, registers this browser's Firebase Installation ID (FID) bound to
 * our push service worker, registers it with the controlplane under the
 * signed-in user, and asks the chat service to notify this browser alone under
 * a tag that only this browser can tell the chat of. Must be called from the
 * click itself.
 *
 * Nothing is registered or asked, and nothing is reported as set up, once
 * the account's session has ended.
 */
export function notifyWhenReplyReady(
  request: ReplyNotificationRequest,
): Promise<ReplyNotification> {
  return setUpReplyNotification(
    request,
    () => Notification.requestPermission(),
    'notifyWhenReplyReady',
  )
}

/**
 * Has this browser notified when a reply is ready as notifyWhenReplyReady
 * does, but without asking for permission, so it needs no click: a browser
 * that has not given permission is not set up.
 */
export function notifyWhenReplyReadyIfPermitted(
  request: ReplyNotificationRequest,
): Promise<ReplyNotification> {
  return setUpReplyNotification(
    request,
    async () => Notification.permission,
    'notifyWhenReplyReadyIfPermitted',
  )
}

async function setUpReplyNotification(
  { userId, session, path, notify }: ReplyNotificationRequest,
  permit: () => Promise<NotificationPermission>,
  // The function that asked, which a failure is logged under.
  action: string,
): Promise<ReplyNotification> {
  const epoch = revocationEpoch
  let tag: string | undefined
  try {
    // Asked before anything is awaited: Safari shows the prompt only during
    // the user's click.
    const permission = await permit()
    session.throwIfAborted()
    if (epoch !== revocationEpoch) return 'failed'
    if (permission !== 'granted') return 'failed'

    const firebase = await firebaseMessaging()
    // Scope the worker away from '/' so it never intercepts page fetches
    // or clashes with any future app-wide service worker.
    const registration = await navigator.serviceWorker.register(
      SERVICE_WORKER_URL,
      { scope: SERVICE_WORKER_SCOPE },
    )
    await activated(registration)
    const token = await registerFid(firebase, registration, session, epoch)
    session.throwIfAborted()
    if (epoch !== revocationEpoch) return 'failed'

    if (registered?.userId !== userId || registered.token !== token) {
      await devicesRequest('POST', token, session)
      registered = { userId, token }
    }

    tag = crypto.randomUUID()
    await rememberReplyTag(tag, path)
    session.throwIfAborted()
    const pending = await notify(tag, token)
    session.throwIfAborted()
    if (pending) return 'confirmed'
    await forgetReplyTag(tag)
    return 'unneeded'
  } catch (error) {
    if (!session.aborted)
      logError('Failed to set up a reply notification', error, {
        component: 'push-notifications',
        action,
      })
    // No push will carry the tag, so the browser keeps no record of it.
    if (tag) await forgetReplyTag(tag).catch(() => {})
    return 'failed'
  }
}

// The push subscription of the notification worker, when this browser has
// one.
async function heldSubscription() {
  if (!pushSupported()) return null
  const registration =
    await navigator.serviceWorker.getRegistration(SERVICE_WORKER_SCOPE)
  const subscription = await registration?.pushManager.getSubscription()
  return registration && subscription ? { registration, subscription } : null
}

// This browser's Firebase Installation ID, read through register() only where
// notification permission was already granted so it never prompts.
async function heldFid(
  registration: ServiceWorkerRegistration,
  signal: AbortSignal,
  epoch: number,
): Promise<string | null> {
  if (!pushNotificationsConfigured() || Notification.permission !== 'granted')
    return null
  const firebase = await firebaseMessaging()
  signal.throwIfAborted()
  return registerFid(firebase, registration, signal, epoch)
}

// Runs work for as long as a sign-out waits for it: the signal the work is
// given aborts at the deadline, and so does the wait for it.
async function beforeDeadline<T>(
  work: (deadline: AbortSignal) => Promise<T>,
): Promise<T> {
  const deadline = new AbortController()
  const timer = setTimeout(
    () => deadline.abort(new DOMException('Timed out', 'TimeoutError')),
    PUSH_REVOKE_TIMEOUT_MS,
  )
  try {
    return await settleWithAbortSignal(work(deadline.signal), deadline.signal)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Removes this browser from the signed-in account's devices with the control
 * plane, before the account signs out and its credentials stop working. Best
 * effort: revokePushRegistration ends delivery to this browser whatever the
 * control plane still holds.
 */
export async function unregisterPushDevice(
  session: AbortSignal,
): Promise<void> {
  const epoch = revocationEpoch
  try {
    const held = await heldSubscription()
    if (!held) return
    await beforeDeadline(async (deadline) => {
      const signal = AbortSignal.any([session, deadline])
      const token = await heldFid(held.registration, signal, epoch)
      if (token) await devicesRequest('DELETE', token, signal)
    })
    registered = null
  } catch (error) {
    if (!session.aborted)
      logError('Failed to unregister this browser for notifications', error, {
        component: 'push-notifications',
        action: 'unregisterPushDevice',
      })
  }
}

/**
 * Ends this browser's registration with FCM, whichever account made it, so
 * no device registration an account left with the control plane can deliver
 * here. Runs as an account's data is cleared from the browser, when its
 * credentials are gone or another account's are in their place, so it uses
 * none. The push subscription ends even when FCM cannot be reached.
 */
export async function revokePushRegistration(): Promise<void> {
  registered = null
  revocationEpoch += 1
  const priorOps = fidOps
  try {
    let held: Awaited<ReturnType<typeof heldSubscription>> = null
    const revoke = beforeDeadline(async (deadline) => {
      await settleWithAbortSignal(priorOps, deadline)
      held = await heldSubscription()
      if (!held || !pushNotificationsConfigured()) return
      const { app, sdk, messaging } = await firebaseMessaging()
      deadline.throwIfAborted()
      try {
        await sdk.unregister(messaging)
      } catch (error) {
        if (deadline.aborted) throw error
        logError('Failed to unregister this browser from FCM', error, {
          component: 'push-notifications',
          action: 'revokePushRegistration',
        })
      }
      deadline.throwIfAborted()
      try {
        const { getInstallations, deleteInstallations } =
          await import('firebase/installations')
        deadline.throwIfAborted()
        await deleteInstallations(getInstallations(app))
      } catch (error) {
        if (deadline.aborted) throw error
        logError('Failed to delete Firebase installation', error, {
          component: 'push-notifications',
          action: 'revokePushRegistration',
        })
      }
    })
    fidOps = revoke.then(
      () => {},
      () => {},
    )
    try {
      await revoke
    } catch (error) {
      logError('Failed to unregister this browser from FCM', error, {
        component: 'push-notifications',
        action: 'revokePushRegistration',
      })
    }
    held ??= await heldSubscription()
    if (held) await held.subscription.unsubscribe()
  } catch (error) {
    logError('Failed to end the push subscription', error, {
      component: 'push-notifications',
      action: 'revokePushRegistration',
    })
  }
}
