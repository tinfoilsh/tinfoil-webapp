import { SubscribePromptModal } from '@/components/modals/subscribe-prompt-modal'
import { enterWorkspace } from '@/services/workspaces'
import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

vi.mock('next/router', () => ({
  useRouter: () => ({ asPath: '/chat' }),
}))

it('never asks for a subscription in an organization workspace', () => {
  const { unmount } = render(
    <SubscribePromptModal isOpen isSignedIn onClose={vi.fn()} />,
  )
  expect(
    screen.getByRole('button', { name: 'Subscribe to Premium' }),
  ).toBeInTheDocument()
  unmount()

  enterWorkspace({ org: 'org_acme', name: 'Acme', userId: 'user_alice' })
  render(<SubscribePromptModal isOpen isSignedIn onClose={vi.fn()} />)

  expect(
    screen.queryByRole('button', { name: 'Subscribe to Premium' }),
  ).not.toBeInTheDocument()
})
