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

test('signing in on a narrow screen reveals tools and leaves the switch alone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 600 })
  await previewPage(
    page,
    `
    import { useState } from 'react'
    import { createRoot } from 'react-dom/client'
    import { PluginsMenu } from './src/components/chat/plugins-menu'

    function Menu() {
      const [plugin, setPlugin] = useState({
        id: 'docs',
        name: 'Team documentation and shared files',
        url: 'https://docs.example/mcp',
        enabled: false,
        status: 'signedOut',
        tools: [],
      })
      const list = {
        async signIn(id) {
          if (id === plugin.id) window.finishSignIn = () => setPlugin(current => ({
            ...current,
            status: 'connected',
            tools: [{ name: 'search', title: 'Search pages', permission: 'ask' }],
          }))
        },
        async update(id, changes) {
          if (id === plugin.id) setPlugin(current => ({ ...current, ...changes }))
        },
      }
      return <PluginsMenu plugins={{ listed: true, connectors: [plugin], list }} available />
    }
    createRoot(document.querySelector('main')).render(<Menu />)
  `,
  )

  await page.getByRole('menuitem', { name: 'Plugins', exact: true }).tap()
  const action = page.getByRole('menuitem', { name: /Sign in to Team/ })
  const toggle = page.getByRole('menuitemcheckbox', { name: /Team/ })
  await expect(action).toBeInViewport({ ratio: 1 })
  await expect(toggle).toBeInViewport({ ratio: 1 })
  await expect(toggle).not.toBeChecked()
  await action.tap()
  await expect(action).toBeFocused()
  await page.evaluate('window.finishSignIn()')
  await expect(action).toBeHidden()
  await expect(toggle).toBeFocused()
  await expect(toggle).not.toBeChecked()
  await page.getByRole('menuitem', { name: /Team.* tools/ }).tap()
  await expect(
    page.getByRole('combobox', { name: /Search pages/ }),
  ).toHaveValue('ask')

  await page.reload()
  await page.getByRole('menuitem', { name: 'Plugins', exact: true }).tap()
  await action.press('Enter')
  const search = page.getByRole('searchbox')
  await search.focus()
  await page.evaluate('window.finishSignIn()')
  await expect(action).toBeHidden()
  await expect(search).toBeFocused()
})
