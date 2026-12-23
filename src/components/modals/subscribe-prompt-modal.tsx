import { Modal, ModalDescription, ModalTitle } from '@/components/ui/modal'
import { useUpgradeToPro } from '@/hooks/use-upgrade-to-pro'
import { useCurrentWorkspace } from '@/services/workspaces'
import { postAuthRedirectTarget } from '@/utils/redirect-url'
import Link from 'next/link'
import { useRouter } from 'next/router'

interface SubscribePromptModalProps {
  isOpen: boolean
  onClose: () => void
  isSignedIn: boolean
}

export function SubscribePromptModal({
  isOpen,
  onClose,
  isSignedIn,
}: SubscribePromptModalProps) {
  const { startUpgrade, upgradeLoading, upgradeError } = useUpgradeToPro()
  const router = useRouter()
  // An organization's workspace has the plan its organization provides.
  const workspace = useCurrentWorkspace()
  // Send users back to where they hit the limit after they authenticate,
  // instead of dropping them on the home screen.
  const redirectUrl = postAuthRedirectTarget(router.asPath)
  const signInHref = `/signin?redirect_url=${redirectUrl}`
  const signUpHref = `/signup?redirect_url=${redirectUrl}`

  return (
    <Modal isOpen={isOpen && !workspace} onClose={onClose}>
      <ModalTitle className="mt-2 text-balance px-8 text-center text-xl font-bold">
        Upgrade to Premium
      </ModalTitle>

      <ModalDescription className="mt-2 text-balance px-2 text-center">
        Get every model, including Auto, longer chats, larger files, and much
        higher usage limits.
      </ModalDescription>

      <p className="mt-3 text-center text-sm text-content-secondary">
        <span className="font-aeonik text-base font-semibold text-content-primary">
          $35
        </span>
        <span className="text-content-muted">/month</span>
        <span className="mx-2 text-content-muted">·</span>
        <span>Cancel anytime</span>
      </p>

      <div className="mt-6 space-y-2">
        {isSignedIn ? (
          <>
            <button
              type="button"
              onClick={() => {
                onClose()
                void startUpgrade()
              }}
              disabled={upgradeLoading}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              {upgradeLoading ? 'Redirecting…' : 'Subscribe to Premium'}
            </button>
            {upgradeError && (
              <p className="text-center text-xs text-destructive">
                {upgradeError}
              </p>
            )}
          </>
        ) : (
          <>
            <Link
              href={signUpHref}
              onClick={onClose}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
            >
              Sign up for Premium
            </Link>
            <p className="text-center text-xs text-content-secondary">
              Already have an account?{' '}
              <Link
                href={signInHref}
                onClick={onClose}
                className="cursor-pointer underline hover:text-content-primary"
              >
                Log in
              </Link>
            </p>
          </>
        )}
      </div>
    </Modal>
  )
}
