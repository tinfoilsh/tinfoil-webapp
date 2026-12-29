import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import type { HarnessClient } from '@tinfoil/chat-client/client'
import { STOCK_WIDGET, TIMERS_FEATURE } from '@tinfoil/chat-client/protocol'
import { SYSTEM_RESPONSE_LANGUAGE } from '@tinfoil/chat-client/response-language'
import type { Frame, Message, Session, Turn } from '@tinfoil/chat-client/types'
import 'fake-indexeddb/auto'
import { createElement } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { client, signIn, testSession } from '../../../tests/harness-fixture'
import { storedThread } from '../../../tests/services/harness/thread-fixture'
import { AccountChats } from '../src/account-chats'
import { TaskController } from '../src/controller'
import { MessageView } from '../src/message-view'
import type { View } from '../src/messages'
import { TaskStore } from '../src/storage'
import {
  parseTimerAlarmName,
  timerAlarmName,
  type TimerScheduler,
} from '../src/timers'

const MODEL = 'gpt-oss-120b'
const CACHE_SECRET = 'c'.repeat(64)

const timerSession: Session = {
  ...testSession,
  user: { id: 'alice', anonymous: false },
  widgets: [...testSession.widgets, STOCK_WIDGET],
  features: {
    ...testSession.features,
    browserTools: true,
    [TIMERS_FEATURE]: true,
  },
  models: [{ ...testSession.models[1], id: MODEL }],
}

const close: (() => Promise<void>)[] = []
afterEach(async () => {
  cleanup()
  for (const finish of close.splice(0)) await finish()
})

function framesFor(
  threadId: string,
  runId: string,
  timeline: NonNullable<Message['timeline']>,
  text: string,
): Frame[] {
  const ts = '2026-12-27T12:00:00Z'
  const messageId = `msg_${runId}`
  const frames: Frame[] = [
    {
      id: 1,
      event: {
        type: 'RUN_STARTED',
        timestamp: ts,
        threadId,
        runId,
        instance: 'inst-1',
      },
    },
  ]
  let id = 2
  for (const block of timeline) {
    if (block.type === 'tool_call') {
      const toolCallId = block.toolCallId ?? block.id
      frames.push({
        id: id++,
        event: {
          type: 'TOOL_CALL_START',
          timestamp: ts,
          toolCallId,
          toolCallName: block.name ?? '',
          parentMessageId: messageId,
        },
      })
      frames.push({
        id: id++,
        event: {
          type: 'TOOL_CALL_ARGS',
          timestamp: ts,
          toolCallId,
          delta: block.arguments ?? '{}',
        },
      })
      frames.push({
        id: id++,
        event: {
          type: 'TOOL_CALL_END',
          timestamp: ts,
          toolCallId,
        },
      })
      frames.push({
        id: id++,
        event: {
          type: 'TOOL_CALL_RESULT',
          timestamp: ts,
          messageId: `res_${toolCallId}`,
          toolCallId,
          role: 'tool',
          content: block.result,
        },
      })
    }
  }
  frames.push({
    id: id++,
    event: {
      type: 'TEXT_MESSAGE_CHUNK',
      timestamp: ts,
      messageId,
      role: 'assistant',
      delta: text,
    },
  })
  frames.push({
    id: id++,
    event: {
      type: 'RUN_FINISHED',
      timestamp: ts,
      threadId,
      runId,
      metadata: {
        thread: {
          ...storedThread(threadId, {
            title: 'Price watch',
            model: MODEL,
            messages: [
              {
                id: messageId,
                role: 'assistant',
                content: text,
                createdAt: ts,
                timeline,
              },
            ],
          }),
          recordVersion: 1,
        },
      },
    },
  })
  return frames
}

test('timerAlarmName and parseTimerAlarmName round-trip owner and task ids', () => {
  const name = timerAlarmName('user:alice/1', 'chat:42')
  expect(parseTimerAlarmName(name)).toEqual({
    owner: 'user:alice/1',
    taskId: 'chat:42',
  })
  expect(parseTimerAlarmName('other-alarm')).toBeUndefined()
})

test('extension controller schedules, fires, repeats, cancels, and clears timers on dispose', async () => {
  signIn({ userId: 'alice', session: timerSession })
  const store = new TaskStore(crypto.randomUUID())
  const chats = new AccountChats(store, 'alice')
  const views: View[] = []
  const observers = new Set<(view: View) => void>()
  const until = (predicate: (view: View) => boolean) =>
    new Promise<View>((resolve) => {
      const current = views.at(-1)
      if (current && predicate(current)) {
        resolve(current)
        return
      }
      const observe = (view: View) => {
        if (predicate(view)) {
          observers.delete(observe)
          resolve(view)
        }
      }
      observers.add(observe)
    })
  const scheduled: Array<{ taskId: string; fireAtMs: number }> = []
  const cleared: string[] = []
  const scheduler: TimerScheduler = {
    async schedule(taskId, fireAtMs) {
      scheduled.push({ taskId, fireAtMs })
    },
    async clear(taskId) {
      cleared.push(taskId)
    },
  }

  const sentTurns: Turn[] = []
  let runSeq = 0
  let scheduleNext = true
  const fireAt = new Date().toISOString()

  client.events.mockImplementation(async function* (
    _path: string,
    body: unknown,
  ) {
    const turn = body as Turn
    sentTurns.push(turn)
    runSeq += 1
    const shouldSchedule = scheduleNext
    scheduleNext = false
    const frames = shouldSchedule
      ? framesFor(
          turn.threadId,
          `run-${runSeq}`,
          [
            {
              id: `call_${runSeq}`,
              type: 'tool_call',
              toolCallId: `call_${runSeq}`,
              name: 'set_timer',
              arguments: JSON.stringify({
                delaySeconds: 60,
                repeat: true,
                reason: 'Check NVDA price',
              }),
              result: {
                status: 'scheduled',
                timer: {
                  id: `tmr_${runSeq}`,
                  fireAt,
                  delaySeconds: 60,
                  repeat: true,
                  reason: 'Check NVDA price',
                },
              },
            },
          ],
          'Watching NVDA every minute.',
        )
      : framesFor(turn.threadId, `run-${runSeq}`, [], 'NVDA is $141.00.')
    for (const frame of frames) yield frame
  })

  const fake = Object.assign(client, { dispose: vi.fn() })
  const controller = new TaskController(
    fake as unknown as HarnessClient,
    'alice',
    store,
    chats,
    (view) => {
      const snapshot = structuredClone(view)
      views.push(snapshot)
      for (const observe of observers) observe(snapshot)
    },
    {
      browserAllowed: async () => true,
      allowBrowser: async () => {},
      reviewActions: async () => false,
      replyLanguage: async () => SYSTEM_RESPONSE_LANGUAGE,
      searchEngine: async () => 'Google',
      promptLibrary: async () => ({ prompts: [], defaultId: null }),
      creditsAllowed: async () => false,
      allowCredits: async () => {},
      cacheSecret: async () => CACHE_SECRET,
    },
    () => ({
      tab: 1,
      execute: async () => ({ text: '' }),
      describe: async () => '',
      dispose: async () => {},
    }),
    async () => 1,
    scheduler,
  )
  close.push(async () => {
    await controller.dispose()
    store.close()
  })

  await controller.initialize()
  await controller.command({
    kind: 'send',
    content: 'Check NVDA every minute',
    model: MODEL,
    effort: 'medium',
  })

  const afterFirst = await until(
    (view) => view.task?.phase === 'completed' && !!view.task.timer,
  )
  expect(sentTurns).toHaveLength(1)
  expect(sentTurns[0].options?.timers).toBe(true)
  expect(sentTurns[0].widgets).toContain(STOCK_WIDGET)
  expect(scheduled).toHaveLength(1)

  const taskId = afterFirst.task!.id
  expect(afterFirst.task?.timer?.reason).toBe('Check NVDA price')

  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  await controller.refreshTimer()
  expect(scheduled.at(-1)!.fireAtMs).toBeGreaterThan(Date.parse(fireAt))
  await controller.fireTimer(taskId)
  expect(cleared).toEqual([])
  expect(scheduled).toHaveLength(3)
  expect(scheduled.at(-1)!.fireAtMs).toBeGreaterThan(Date.now())
  expect(sentTurns).toHaveLength(1)
  expect((await store.get('alice', taskId))?.timer).toEqual(
    afterFirst.task?.timer,
  )
  online.mockReturnValue(true)
  await controller.refreshTimer()
  expect(scheduled.at(-1)).toEqual({ taskId, fireAtMs: Date.parse(fireAt) })
  scheduled.length = 0

  // Firing the repeating timer triggers a wake-up turn and re-arms the alarm.
  await controller.fireTimer(taskId)
  await until(
    (view) =>
      view.task?.phase === 'completed' &&
      view.task.state.messages.some((m) =>
        m.timeline?.some((b) => b.content === 'NVDA is $141.00.'),
      ),
  )
  expect(sentTurns).toHaveLength(2)
  expect(sentTurns[1].content).toBe('[Scheduled timer] Check NVDA price')
  expect(scheduled).toHaveLength(1)
  expect(scheduled.at(-1)!.fireAtMs).toBeGreaterThan(Date.parse(fireAt))

  // Explicit cancellation clears the alarm and removes the timer from the view.
  await controller.command({ kind: 'cancelTimer' })
  expect(cleared).toContain(taskId)
  expect(views.at(-1)?.task?.timer).toBeUndefined()

  // Re-scheduling and disposing clears the active timer and persisted alarm state.
  scheduleNext = true
  await controller.command({
    kind: 'send',
    content: 'Watch NVDA again',
    model: MODEL,
    effort: 'medium',
  })
  await until((view) => view.task?.phase === 'completed' && !!view.task.timer)
  cleared.length = 0
  await controller.dispose()
  expect(cleared).toContain(taskId)
  const storedAfterDispose = await store.get('alice', taskId)
  expect(storedAfterDispose?.timer).toBeUndefined()
})

test('extension MessageView renders render_stock and timer tool steps', () => {
  const message: Message = {
    id: 'reply-1',
    role: 'assistant',
    createdAt: '2026-12-27T12:00:00Z',
    timeline: [
      {
        id: 'stock-call',
        type: 'tool_call',
        toolCallId: 'stock-call',
        name: 'render_stock',
        arguments: JSON.stringify({
          symbol: 'NVDA',
          name: 'NVIDIA Corporation',
          price: 140.25,
          change: 3.15,
          changePercent: 2.3,
          points: [
            { label: '9:30 AM', price: 137.8 },
            { label: '2:15 PM', price: 140.25 },
          ],
        }),
      },
      {
        id: 'timer-call',
        type: 'tool_call',
        toolCallId: 'timer-call',
        name: 'set_timer',
        result: {
          status: 'scheduled',
          timer: {
            id: 'tmr_1',
            fireAt: '2026-12-27T12:15:00Z',
            delaySeconds: 900,
            repeat: true,
            reason: 'Refresh NVDA',
          },
        },
      },
      {
        id: 'text-1',
        type: 'content',
        content: 'Updated NVDA quote.',
      },
    ],
  }

  render(
    createElement(MessageView, {
      message,
      streaming: false,
      isDarkMode: false,
    }),
  )
  expect(screen.getByText('NVDA')).toBeInTheDocument()
  expect(screen.getByText('$140.25')).toBeInTheDocument()
  expect(
    screen.getByRole('img', { name: 'NVDA price history chart' }),
  ).toBeInTheDocument()
  expect(screen.getByText('Timer scheduled')).toBeInTheDocument()
  expect(screen.getByText('Every 15m')).toBeInTheDocument()
  expect(screen.getByText('Refresh NVDA')).toBeInTheDocument()
})

test('extension MessageView renders a compact muted label for timer wake-up turns', () => {
  const wakeup: Message = {
    id: 'wakeup-1',
    role: 'user',
    content: '[Scheduled timer] Say "hello" to the user.',
    createdAt: '2026-12-27T12:05:00Z',
  }
  render(
    createElement(MessageView, {
      message: wakeup,
      streaming: false,
      isDarkMode: false,
    }),
  )
  const formattedWakeup = new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(wakeup.createdAt))
  expect(screen.getByText(`Timer · ${formattedWakeup}`)).toBeInTheDocument()
  expect(
    screen.queryByText('[Scheduled timer] Say "hello" to the user.'),
  ).not.toBeInTheDocument()
})
