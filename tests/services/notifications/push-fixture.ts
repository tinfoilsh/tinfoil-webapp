import { onTestFinished, vi } from 'vitest'

// The Firebase web configuration of a deployment that offers notifications.
export const FIREBASE_CONFIG = {
  apiKey: 'api-key',
  authDomain: 'project.firebaseapp.example',
  projectId: 'project',
  messagingSenderId: 'sender',
  appId: 'app',
}
export const FIREBASE_VAPID_KEY = 'vapid-key'
export const FCM_TOKEN = 'fcm-token-1'

// The Firebase messaging SDK, which a test file mocks with these. They act
// on the browser the test installed.
export const fcm = {
  isSupported: vi.fn(),
  getMessaging: vi.fn(),
  onRegistered: vi.fn(),
  register: vi.fn(),
  unregister: vi.fn(),
}

// The Firebase installations SDK, which a test file mocks with these. They act
// on the browser the test installed.
export const firebaseInstallations = {
  getInstallations: vi.fn(),
  deleteInstallations: vi.fn(),
}

interface PushBrowserOptions {
  // The notification permission the browser holds, and what the user
  // answers when asked for it.
  permission?: NotificationPermission
  answer?: NotificationPermission
  // The browser registered for push on an earlier page load: its worker is
  // registered and subscribed, and FCM holds its token.
  registered?: boolean
}

// The notification worker's registration: its active worker, or the one
// still installing.
interface WorkerRegistration {
  active: object | null
  installing?: {
    state: string
    addEventListener(type: string, listener: () => void): void
    removeEventListener(type: string, listener: () => void): void
  }
  pushManager: { getSubscription(): Promise<object | null> }
}

// Installs the parts of a browser that push notifications use, none of which
// happy-dom has, as a page finds them when it loads, and the FCM service
// behind the SDK. They are gone when the test ends.
export function installPushBrowser({
  permission = 'default',
  answer = 'granted',
  registered = false,
}: PushBrowserOptions = {}) {
  let nextInstallation = registered ? 1 : 0
  const state = {
    permission,
    workerRegistered: registered,
    subscribed: registered,
    // The token FCM delivers to this browser under, while it holds one.
    token: registered ? FCM_TOKEN : (null as string | null),
    // The Firebase installation ID this browser holds until deleted.
    installationId: registered ? FCM_TOKEN : (null as string | null),
  }
  const subscription = {
    unsubscribe: vi.fn(async () => {
      const subscribed = state.subscribed
      state.subscribed = false
      return subscribed
    }),
  }
  const registration: WorkerRegistration = {
    active: {},
    pushManager: {
      getSubscription: vi.fn(async () =>
        state.subscribed ? subscription : null,
      ),
    },
  }
  const serviceWorker = {
    register: vi.fn(async (_url: string, _options: { scope: string }) => {
      state.workerRegistered = true
      return registration
    }),
    getRegistration: vi.fn(async (_scope: string) =>
      state.workerRegistered ? registration : undefined,
    ),
  }
  const requestPermission = vi.fn(async () => {
    if (state.permission === 'default') state.permission = answer
    return state.permission
  })
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: serviceWorker,
  })
  onTestFinished(() => {
    delete (navigator as { serviceWorker?: unknown }).serviceWorker
  })
  vi.stubGlobal('PushManager', class {})
  vi.stubGlobal('Notification', {
    get permission() {
      return state.permission
    },
    requestPermission,
  })

  const messaging = { name: 'messaging' }
  const installations = { name: 'installations' }
  let registeredHandler: ((fid: string) => void) | null = null
  fcm.isSupported.mockReset().mockResolvedValue(true)
  fcm.getMessaging.mockReset().mockReturnValue(messaging)
  fcm.onRegistered
    .mockReset()
    .mockImplementation(
      (_messaging: unknown, handler: (fid: string) => void) => {
        registeredHandler = handler
        return () => {
          if (registeredHandler === handler) registeredHandler = null
        }
      },
    )
  fcm.register
    .mockReset()
    .mockImplementation(
      async (
        _messaging: unknown,
        _options: { serviceWorkerRegistration: unknown },
      ) => {
        if (state.permission === 'default') await requestPermission()
        if (state.permission !== 'granted')
          throw new Error('messaging/permission-blocked')
        if (!registeredHandler)
          throw new Error('messaging/invalid-on-registered-handler')
        state.subscribed = true
        state.installationId ??= `fcm-token-${++nextInstallation}`
        state.token = state.installationId
        registeredHandler(state.token)
      },
    )
  fcm.unregister.mockReset().mockImplementation(async () => {
    state.token = null
  })
  firebaseInstallations.getInstallations
    .mockReset()
    .mockReturnValue(installations)
  firebaseInstallations.deleteInstallations
    .mockReset()
    .mockImplementation(async () => {
      state.installationId = null
    })

  return {
    state,
    registration,
    subscription,
    serviceWorker,
    requestPermission,
    messaging,
    installations,
  }
}

// A promise a test settles when it chooses.
export function held<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}
