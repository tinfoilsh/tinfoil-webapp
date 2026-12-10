import { expect, type BrowserContext, type Page } from '@playwright/test'

// Clicks the extension's button in the toolbar of the tab showing a page.
// The browser takes the click from a test only when it is started with
// --enable-unsafe-extension-debugging.
export async function clickToolbar(
  context: BrowserContext,
  extensionId: string,
  page: Page,
) {
  const session = await context.browser()!.newBrowserCDPSession()
  try {
    const { targetInfos } = await session.send('Target.getTargets', {
      filter: [{ type: 'tab' }],
    })
    const target = targetInfos.find((target) => target.url === page.url())
    expect(target).toBeDefined()
    await session.send('Extensions.triggerAction', {
      id: extensionId,
      targetId: target!.targetId,
    })
  } finally {
    await session.detach()
  }
}
