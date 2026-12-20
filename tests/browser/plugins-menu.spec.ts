import { expect, test } from '@playwright/test'
import { previewPage } from './preview-page'

test.use({ hasTouch: true })

test('plugin menus open side by side with a mouse and one level at a time on a phone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await previewPage(
    page,
    `
    import { createRoot } from 'react-dom/client'
    import { PluginsMenu } from './src/components/chat/plugins-menu'

    const plugins = {
      listed: true,
      connectors: [{
        id: 'docs',
        name: 'Docs',
        url: 'https://docs.example/mcp',
        enabled: true,
        status: 'connected',
        tools: [{ name: 'search', title: 'Search pages', permission: 'ask' }],
      }],
    }
    createRoot(document.querySelector('main')).render(
      <div style={{ position: 'fixed', left: 16, bottom: 16, width: 220 }}>
        <PluginsMenu plugins={plugins} available />
      </div>
    )
  `,
  )
  const trigger = page.getByRole('menuitem', { name: 'Plugins', exact: true })
  const list = page.getByRole('menu', { name: 'Plugins' })
  const tools = page.getByRole('menuitem', { name: 'Docs tools' })
  const permission = page.getByRole('combobox', {
    name: 'Permission for Search pages',
  })
  await trigger.hover()
  await tools.hover()
  await permission.hover()
  await expect(permission).toHaveValue('ask')
  const bounds = await list.boundingBox()
  const picker = await permission.boundingBox()
  expect(picker!.x).toBeGreaterThan(bounds!.x + bounds!.width)

  await page.mouse.move(0, 0)
  await page.setViewportSize({ width: 375, height: 600 })
  await page.reload()
  await trigger.tap()
  await tools.tap()
  await expect(permission).toBeInViewport({ ratio: 1 })
  await expect(list).toBeHidden()
  await page.getByRole('button', { name: 'Back from Docs tools' }).tap()
  await expect(list).toBeInViewport({ ratio: 1 })
  await expect(permission).toBeHidden()
  await page.getByRole('menuitem', { name: 'Back from Plugins' }).tap()
  await expect(list).toBeHidden()
  await expect(trigger).toBeVisible()
})
