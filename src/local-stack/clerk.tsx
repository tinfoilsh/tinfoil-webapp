// Stands in for @clerk/react under `npm run dev:local`, with one local account.
import { useRouter } from 'next/router'
import { useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react'

const USER_ID = 'user_local'
const SIGN_IN_PAGES = ['/signin', '/signup']
const SIGNED_OUT_COOKIE = 'local-stack-signed-out=1'
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365
const METADATA_KEY = 'local-stack-metadata'

interface Account {
  signedOut: boolean
  unsafeMetadata: Record<string, unknown>
}

const listeners = new Set<() => void>()
let cached: Account | undefined

// A cookie, as Clerk's session is: the app's sign-out clears local storage.
const read = (): Account =>
  (cached ??= {
    signedOut: document.cookie.includes(SIGNED_OUT_COOKIE),
    unsafeMetadata: JSON.parse(localStorage.getItem(METADATA_KEY) ?? '{}'),
  })

function write(change: Partial<Account>) {
  cached = { ...read(), ...change }
  const maxAge = cached.signedOut ? COOKIE_MAX_AGE_SECONDS : 0
  document.cookie = `${SIGNED_OUT_COOKIE}; path=/; max-age=${maxAge}`
  localStorage.setItem(METADATA_KEY, JSON.stringify(cached.unsafeMetadata))
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

const useAccount = () => useSyncExternalStore(subscribe, read, () => undefined)

const getToken = async () =>
  read().signedOut ? null : (await fetch('/api/local/session-token')).text()
const signOut = async () => write({ signedOut: true })
const save = async ({ unsafeMetadata }: Partial<Account>) =>
  write({ unsafeMetadata: { ...read().unsafeMetadata, ...unsafeMetadata } })

export function useAuth() {
  const account = useAccount()
  const isSignedIn = account && !account.signedOut
  return {
    isLoaded: !!account,
    isSignedIn,
    userId: account && (isSignedIn ? USER_ID : null),
    getToken,
    signOut,
  }
}

export function useUser() {
  const account = useAccount()
  const user = useMemo(
    () =>
      account && !account.signedOut
        ? {
            id: USER_ID,
            firstName: 'Local',
            lastName: 'Developer',
            emailAddresses: [{ emailAddress: 'developer@localhost' }],
            hasImage: false,
            imageUrl: '',
            publicMetadata: {},
            unsafeMetadata: account.unsafeMetadata,
            totpEnabled: false,
            update: save,
            updateMetadata: save,
            reload: async () => {},
          }
        : null,
    [account],
  )
  return { isLoaded: !!account, isSignedIn: !!user, user }
}

// The sign-in pages drive Clerk's own flow, so they are replaced by signing in.
export function ClerkProvider({ children }: { children: ReactNode }) {
  const router = useRouter()
  const isSignInPage = SIGN_IN_PAGES.includes(router.pathname)
  useEffect(() => {
    if (!isSignInPage) return
    write({ signedOut: false })
    void router.replace('/')
  }, [isSignInPage, router])
  return isSignInPage ? null : children
}

// Only the sign-in pages call these, and they are never rendered.
const unused = () => ({})
export { unused as useClerk, unused as useSignIn, unused as useSignUp }

export const AuthenticateWithRedirectCallback = () => null
export const useReverification = <T,>(action: T) => action
