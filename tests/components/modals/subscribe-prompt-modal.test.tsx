import { SubscribePromptModal } from '@/components/modals/subscribe-prompt-modal'
import { API_BASE_URL } from '@/config'
import { enterWorkspace } from '@/services/workspaces'
import { render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

const router = vi.hoisted(() => ({ asPath: '/chat' }))

vi.mock('next/router', () => ({
  useRouter: () => router,
}))

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  router.asPath = '/chat'
  fetchMock = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        products: [{ id: 'chat', price: '$42', priceUnit: '/month' }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ),
  )
  vi.stubGlobal('fetch', fetchMock)
})

it('never asks for a subscription in an organization workspace', () => {
  const { unmount } = render(
    <SubscribePromptModal isOpen isSignedIn onClose={vi.fn()} />,
  )
  expect(
    screen.getByRole('button', { name: 'Subscribe to Premium' }),
  ).toBeInTheDocument()
  unmount()

  fetchMock.mockClear()
  enterWorkspace({ org: 'org_acme', name: 'Acme', userId: 'user_alice' })
  render(<SubscribePromptModal isOpen isSignedIn onClose={vi.fn()} />)

  expect(
    screen.queryByRole('button', { name: 'Subscribe to Premium' }),
  ).not.toBeInTheDocument()
  expect(fetchMock).not.toHaveBeenCalled()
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

it('loads the Chat monthly price from the products config endpoint', async () => {
  render(<SubscribePromptModal isOpen isSignedIn onClose={vi.fn()} />)

  await waitFor(() => {
    expect(screen.getByText('$42')).toBeInTheDocument()
  })
  expect(screen.getByText('/month')).toBeInTheDocument()
  expect(screen.getByText('Cancel anytime')).toBeInTheDocument()
  expect(fetchMock).toHaveBeenCalledWith(
    `${API_BASE_URL}/api/config/products`,
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  )
})

it('keeps the modal usable without showing a price when the products config fails', async () => {
  fetchMock.mockRejectedValueOnce(new Error('network error'))
  render(<SubscribePromptModal isOpen isSignedIn onClose={vi.fn()} />)

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
  expect(screen.getByText('Cancel anytime')).toBeInTheDocument()
  expect(screen.queryByText('$35')).not.toBeInTheDocument()
  expect(screen.queryByText('/month')).not.toBeInTheDocument()
})
