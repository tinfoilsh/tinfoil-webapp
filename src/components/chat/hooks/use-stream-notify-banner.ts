import { ALWAYS_NOTIFY_FEATURE } from '@/services/harness/protocol'
import { useHarness, useSessionFeature } from '@/services/harness/provider'
import {
  notifyWhenReplyReady,
  notifyWhenReplyReadyIfPermitted,
  pushNotificationsAvailable,
  pushPermissionDenied,
  pushPermissionGranted,
} from '@/services/notifications/push-notifications'
import { getChatPath } from '@/utils/navigation'
import { useEffect, useEffectEvent, useState } from 'react'
import { CONSTANTS } from '../constants'
import type { Chat } from '../types'
import { useAlwaysNotify } from './use-always-notify'

// 'offerAlways' is a confirmation that also offers to always notify.
export type NotifyBannerState =
  'hidden' | 'offer' | 'enabling' | 'confirmed' | 'offerAlways' | 'failed'

// What became of a run's offer once the user answered it. A run answered
// is not offered again, whatever the answer came to. A run set up without an
// offer is 'automatic' until its setup ends.
type Answer =
  | Exclude<NotifyBannerState, 'hidden' | 'offer' | 'offerAlways'>
  | 'closed'
  | 'automatic'

interface UseStreamNotifyBannerArgs {
  chat: Pick<Chat, 'isLocalOnly' | 'isTemporary' | 'projectId'>
  /** The run streaming the open chat's reply, while one is. */
  run: { threadId: string; runId: string } | null
  /**
   * Asks the chat service to notify the account, on the device the push
   * token names, once a run ends, and says whether it will.
   */
  notify: (
    threadId: string,
    runId: string,
    tag: string,
    device: string,
  ) => Promise<boolean>
}

interface UseStreamNotifyBannerReturn {
  bannerState: NotifyBannerState
  requestNotification: () => void
  enableAlwaysNotify: () => void
  dismissBanner: () => void
}

/**
 * Drives the "Want to be notified when the reply is ready?" banner above the
 * chat input. The offer appears once a signed-in account's reply has
 * streamed for NOTIFY_BANNER_DELAY_MS, and clicking Notify registers this
 * browser for a push and asks the chat service to send one when the reply's
 * run ends. Only a chat the chat service stores is offered one: a temporary
 * chat has no address a notification could open, and the chat service keeps
 * a finished reply of a chat on this device for only half an hour for the
 * device to collect, so a notification opened later would find no reply.
 *
 * Everything the banner shows belongs to one run: it goes when the run ends
 * or the view moves to another chat, and the next run is offered anew.
 *
 * An account that always asks to be notified is not offered: once a run has
 * streamed for the delay, this browser is set up for it on its own, where it
 * may already show notifications, and only a setup that fails shows. A
 * browser that may not yet is offered as before, since only a click can ask
 * for permission, and so is a run offered before the switch was turned on.
 *
 * Where the switch is offered and off, the confirmation of a click on Notify
 * also offers to always notify, and stays until it is answered. Once the
 * switch is on, it confirms for a while as any other.
 */
export function useStreamNotifyBanner({
  chat,
  run,
  notify,
}: UseStreamNotifyBannerArgs): UseStreamNotifyBannerReturn {
  const { api } = useHarness()
  const [answers, setAnswers] = useState<ReadonlyMap<string, Answer>>(new Map())
  // The run that has streamed for the delay.
  const [waited, setWaited] = useState<string | null>(null)

  const userId = api.userId
  const runKey =
    run && !chat.isTemporary && !chat.isLocalOnly
      ? `${run.threadId}:${run.runId}`
      : null
  const answer = runKey ? answers.get(runKey) : undefined
  const offerable =
    !!userId && pushNotificationsAvailable() && !pushPermissionDenied()
  // A harness that cannot keep the setting does not offer the switch that
  // would turn it off, so the setting is followed only where it can.
  const alwaysNotifyOffered = useSessionFeature(ALWAYS_NOTIFY_FEATURE)
  const [alwaysNotify, setAlwaysNotify] = useAlwaysNotify()
  const offersAlways =
    answer === 'confirmed' && !!userId && alwaysNotifyOffered && !alwaysNotify

  // A run's offer stays closed once it is, also when a setup the user
  // dismissed ends afterwards.
  const answerRun = (key: string, next: Answer) =>
    setAnswers((current) =>
      current.get(key) === 'closed' ? current : new Map(current).set(key, next),
    )

  // The request a run's notification is set up with, which tells the chat
  // service to notify this browser alone.
  const replyNotification = (
    target: { threadId: string; runId: string },
    account: string,
  ) => ({
    userId: account,
    session: api.lifetime.signal,
    path: getChatPath(target.threadId, { projectId: chat.projectId }),
    notify: (tag: string, device: string) =>
      notify(target.threadId, target.runId, tag, device),
  })

  // A run that has streamed for the delay is offered, or this browser is set
  // up for it when the account always asks to be notified.
  const onWaited = useEffectEvent((key: string) => {
    setWaited(key)
    // Permission is read as the run is set up: a prompt answered since this
    // rendered changes no state.
    const automatic =
      offerable &&
      alwaysNotifyOffered &&
      alwaysNotify &&
      pushPermissionGranted()
    if (!automatic || !run || !userId || key !== runKey || answers.has(key))
      return
    answerRun(key, 'automatic')
    void notifyWhenReplyReadyIfPermitted(replyNotification(run, userId)).then(
      (result) => answerRun(key, result === 'failed' ? 'failed' : 'closed'),
    )
  })

  useEffect(() => {
    if (!runKey || !offerable) return
    const timer = window.setTimeout(
      () => onWaited(runKey),
      CONSTANTS.NOTIFY_BANNER_DELAY_MS,
    )
    return () => window.clearTimeout(timer)
  }, [runKey, offerable])

  useEffect(() => {
    if (
      !runKey ||
      offersAlways ||
      (answer !== 'confirmed' && answer !== 'failed')
    )
      return
    const timer = window.setTimeout(
      () => answerRun(runKey, 'closed'),
      CONSTANTS.NOTIFY_BANNER_CONFIRMATION_MS,
    )
    return () => window.clearTimeout(timer)
  }, [runKey, answer, offersAlways])

  const requestNotification = () => {
    if (!run || !runKey || !userId) return
    // Called within the click, which the permission prompt needs.
    const outcome = notifyWhenReplyReady(replyNotification(run, userId))
    answerRun(runKey, 'enabling')
    // A run that is ending needs no notification: its reply is about to show.
    void outcome.then((result) =>
      answerRun(runKey, result === 'unneeded' ? 'closed' : result),
    )
  }

  const enableAlwaysNotify = () => setAlwaysNotify(true)

  const dismissBanner = () => {
    if (runKey) answerRun(runKey, 'closed')
  }

  const bannerState: NotifyBannerState = !runKey
    ? 'hidden'
    : answer
      ? answer === 'closed' || answer === 'automatic'
        ? 'hidden'
        : offersAlways
          ? 'offerAlways'
          : answer
      : offerable && waited === runKey
        ? 'offer'
        : 'hidden'

  return { bannerState, requestNotification, enableAlwaysNotify, dismissBanner }
}
