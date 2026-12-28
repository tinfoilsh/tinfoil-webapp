import { HarnessClient, type GetToken } from '@tinfoil/chat-client/client'
import { logError } from '@tinfoil/chat-client/logging'
import { defineBackground } from 'wxt/utils/define-background'
import { AccountChats } from '../account-chats'
import { BrowserDriver, releaseLeftTabs } from '../browser/driver'
import { releaseLeftGroups } from '../browser/task-groups'
import {
  CONTROLPLANE_URL,
  HARNESS_URL,
  PANEL_CHAT_PARAM,
  PANEL_PATH,
  PANEL_PORT,
} from '../config'
import { TaskController } from '../controller'
import { PanelHost } from '../panel-host'
import {
  apiCreditsAllowed,
  browserAllowed,
  catalog,
  chosenSearchEngine,
  keptCacheSecret,
  privacyVerified,
  promptLibrary,
  replyLanguage,
  reviewActions,
} from '../settings'
import { TaskStore } from '../storage'
import {
  chromeTimerScheduler,
  clearAllTimerAlarms,
  parseTimerAlarmName,
  timerAlarmName,
} from '../timers'

// The chat service's client, which names the extension and its version to
// the chat service.
function harnessClient(getToken: GetToken) {
  const client = new HarnessClient(
    HARNESS_URL,
    getToken,
    undefined,
    CONTROLPLANE_URL,
  )
  client.app = `extension/${chrome.runtime.getManifest().version}`
  return client
}

export default defineBackground(() => {
  const store = new TaskStore()
  const dispatchTimer = (owner: string, taskId: string) => {
    const alarmName = timerAlarmName(owner, taskId)
    const clearStale = async () => {
      await chrome.alarms.clear(alarmName)
      const stored = await store.get(owner, taskId)
      if (stored?.timer) {
        stored.timer = undefined
        await store.put(stored)
      }
    }
    void panels
      .fireTimer(owner, taskId)
      .then(async (handled) => {
        if (!handled) await clearStale()
      })
      .catch(async (cause) => {
        logError('Unable to fire scheduled timer', cause)
        await clearStale().catch((cleanupErr) =>
          logError('Unable to clear failed timer state', cleanupErr),
        )
      })
  }
  const panels = new PanelHost(
    (owner) => {
      const chats = new AccountChats(store, owner)
      return (getToken, publish, window) =>
        new TaskController(
          harnessClient(getToken),
          owner,
          store,
          chats,
          publish,
          {
            browserAllowed: () => browserAllowed.getValue(),
            allowBrowser: () => browserAllowed.setValue(true),
            reviewActions: () => reviewActions.getValue(),
            replyLanguage: () => replyLanguage.getValue(),
            searchEngine: () => chosenSearchEngine.getValue(),
            promptLibrary: () => promptLibrary(owner).getValue(),
            creditsAllowed: async () => {
              const kept = await apiCreditsAllowed.getValue()
              return kept?.owner === owner && kept.allowed
            },
            allowCredits: () =>
              apiCreditsAllowed.setValue({ owner, allowed: true }),
            cacheSecret: () => keptCacheSecret(owner),
          },
          // A task starts in the tab shown by the window its chat was last
          // written to from, and the panels it opens show its chat.
          (signal, interrupted, engine, chat, tab) =>
            new BrowserDriver(
              signal,
              interrupted,
              window(),
              tab,
              `${PANEL_PATH}?${new URLSearchParams({ [PANEL_CHAT_PARAM]: chat })}`,
              undefined,
              engine,
            ),
          async () =>
            (await chrome.tabs.query({ active: true, windowId: window() }))[0]
              ?.id,
          chromeTimerScheduler(owner, (taskId) => dispatchTimer(owner, taskId)),
        )
    },
    ({ session, verified }) =>
      void Promise.all([
        privacyVerified.setValue(verified),
        ...(session
          ? [
              catalog.setValue({
                models: session.models,
                auto: session.auto,
                defaultModel: session.defaultModel,
              }),
            ]
          : []),
      ]).catch((cause) => logError('Unable to share the session', cause)),
  )
  // Each tab owns its panel, so Chrome hides it when another tab is selected.
  void Promise.all([
    chrome.sidePanel.setOptions({ enabled: false }),
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }),
  ]).catch((cause) =>
    logError('Unable to configure tab-specific panels', cause),
  )
  chrome.action.onClicked.addListener((tab) => {
    const tabId = tab.id
    if (tabId === undefined) return
    // Chrome toggles enabled panels itself. A tab without one needs both
    // requests issued in the click's user gesture, without awaiting either.
    void Promise.all([
      chrome.sidePanel.setOptions({ tabId, path: PANEL_PATH, enabled: true }),
      chrome.sidePanel.open({ tabId }),
    ]).catch((cause) => logError('Unable to open side panel', cause))
  })
  // A closed tab-specific entry must not reappear when another tab opens
  // the same extension's panel. Switching tabs only hides it, without closing.
  chrome.sidePanel.onClosed.addListener(({ tabId }) => {
    if (tabId === undefined) return
    void chrome.sidePanel
      .setOptions({ tabId, enabled: false })
      .catch((cause) => logError('Unable to disable closed side panel', cause))
  })
  chrome.runtime.onInstalled.addListener(() => {
    void chrome.storage.local
      .setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
      .catch((cause) => logError('Unable to restrict extension storage', cause))
  })
  // No panel has verified the service for a worker that is starting.
  void privacyVerified
    .setValue(false)
    .catch((cause) => logError('Unable to share the session', cause))
  // Nor has it a task under way, so tabs still grouped for one were left by
  // the worker before it.
  void releaseLeftGroups().catch((cause) =>
    logError('Unable to return the tabs a task left grouped', cause),
  )
  // So were the tabs still under its control.
  void releaseLeftTabs().catch((cause) =>
    logError('Unable to give back the tabs a task left under control', cause),
  )
  // The shortcut stops the tasks of the window it is pressed in. Chrome names
  // no tab where the window in front has none, and the tasks stopped are then
  // those of the browser window last in front.
  chrome.commands.onCommand.addListener((command, tab) => {
    if (command !== 'stop-task') return
    void (
      tab
        ? Promise.resolve(tab.windowId)
        : chrome.windows.getLastFocused().then(({ id }) => id)
    )
      .then((windowId) => {
        if (windowId !== undefined) panels.stop(windowId)
      })
      .catch((cause) =>
        logError('Unable to stop the tasks of the window in front', cause),
      )
  })
  chrome.alarms.onAlarm.addListener((alarm) => {
    const target = parseTimerAlarmName(alarm.name)
    if (!target) return
    dispatchTimer(target.owner, target.taskId)
  })
  self.addEventListener('offline', () => {
    panels.clearTimers()
    void clearAllTimerAlarms().catch((cause) =>
      logError('Unable to clear timer alarms offline', cause),
    )
  })
  chrome.runtime.onConnect.addListener((port) => {
    const sender = port.sender
    const url = new URL(sender?.url || 'about:blank')
    if (
      port.name !== PANEL_PORT ||
      sender?.id !== chrome.runtime.id ||
      url.protocol !== 'chrome-extension:' ||
      url.hostname !== chrome.runtime.id ||
      url.pathname !== `/${PANEL_PATH}`
    ) {
      port.disconnect()
      return
    }
    panels.connect(port)
  })
})
