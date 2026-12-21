import { SubscribePromptModal } from '@/components/modals/subscribe-prompt-modal'
import { enterWorkspace } from '@/services/workspaces'
import { render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

const router = vi.hoisted(() => ({ asPath: '/chat' }))

vi.mock('next/router', () => ({
  useRouter: () => router,
}))

beforeEach(() => {
  router.asPath = '/chat'
})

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

it('asks a signed-out visitor to sign up, or log in, and come back to the chat without its draft', () => {
  router.asPath = '/chat/chat-1?q=private%20draft'
  render(<SubscribePromptModal isOpen isSignedIn={false} onClose={vi.fn()} />)

  expect(
    screen.getByRole('link', { name: 'Sign up for Premium' }),
  ).toHaveAttribute('href', '/signup?redirect_url=%2Fchat%2Fchat-1')
  expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute(
    'href',
    '/signin?redirect_url=%2Fchat%2Fchat-1',
  )
  expect(screen.getAllByRole('link')).toHaveLength(2)
})
