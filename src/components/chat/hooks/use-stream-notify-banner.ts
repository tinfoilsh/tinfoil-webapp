import { useHarness } from '@/services/harness/provider'
import {
  notifyWhenReplyReady,
  pushNotificationsAvailable,
  pushPermissionDenied,
} from '@/services/notifications/push-notifications'
import { getChatPath } from '@/utils/navigation'
import { useEffect, useState } from 'react'
import { CONSTANTS } from '../constants'
import type { Chat } from '../types'

export type NotifyBannerState =
  'hidden' | 'offer' | 'enabling' | 'confirmed' | 'failed'

// What became of a run's offer once the user answered it. A run answered
// is not offered again, whatever the answer came to.
type Answer = Exclude<NotifyBannerState, 'hidden' | 'offer'> | 'closed'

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

  // A run's offer stays closed once it is, also when a setup the user
  // dismissed ends afterwards.
  const answerRun = (key: string, next: Answer) =>
    setAnswers((current) =>
      current.get(key) === 'closed' ? current : new Map(current).set(key, next),
    )

  useEffect(() => {
    if (!runKey || !offerable) return
    const timer = window.setTimeout(
      () => setWaited(runKey),
      CONSTANTS.NOTIFY_BANNER_DELAY_MS,
    )
    return () => window.clearTimeout(timer)
  }, [runKey, offerable])

  useEffect(() => {
    if (!runKey || (answer !== 'confirmed' && answer !== 'failed')) return
    const timer = window.setTimeout(
      () => answerRun(runKey, 'closed'),
      CONSTANTS.NOTIFY_BANNER_CONFIRMATION_MS,
    )
    return () => window.clearTimeout(timer)
  }, [runKey, answer])

  const requestNotification = () => {
    if (!run || !runKey || !userId) return
    const { threadId, runId } = run
    // Called within the click, which the permission prompt needs.
    const outcome = notifyWhenReplyReady({
      userId,
      session: api.lifetime.signal,
      path: getChatPath(threadId, { projectId: chat.projectId }),
      notify: (tag, device) => notify(threadId, runId, tag, device),
    })
    answerRun(runKey, 'enabling')
    // A run that is ending needs no notification: its reply is about to show.
    void outcome.then((result) =>
      answerRun(runKey, result === 'unneeded' ? 'closed' : result),
    )
  }

  const dismissBanner = () => {
    if (runKey) answerRun(runKey, 'closed')
  }

  const bannerState: NotifyBannerState = !runKey
    ? 'hidden'
    : answer
      ? answer === 'closed'
        ? 'hidden'
        : answer
      : offerable && waited === runKey
        ? 'offer'
        : 'hidden'

  return { bannerState, requestNotification, dismissBanner }
}
