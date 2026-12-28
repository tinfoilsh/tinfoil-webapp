// Stands in for @clerk/react under `npm run dev:local`, with one local account.
import { API_BASE_URL } from '@/config'
import { useRouter } from 'next/router'
import { useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react'

const USER_ID = 'user_local'
const SIGN_IN_PAGES = ['/signin', '/signup']
const SIGNED_OUT_COOKIE = 'local-stack-signed-out=1'
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365
const METADATA_KEY = 'local-stack-metadata'
const CHANGES_CHANNEL = 'local-stack-account'
const TOTP = { uri: 'otpauth://totp/local?secret=LOCAL', secret: 'LOCAL' }

type Metadata = Record<string, unknown>

// A cookie, as Clerk's session is: the app's sign-out clears local storage.
const readSignedOut = () => document.cookie.includes(SIGNED_OUT_COOKIE)
const readMetadata = () => localStorage.getItem(METADATA_KEY) ?? '{}'

// The channel reaches this tab's subscribers and every other tab's.
function subscribe(listener: () => void) {
  const channel = new BroadcastChannel(CHANGES_CHANNEL)
  channel.onmessage = listener
  return () => channel.close()
}

function announce() {
  const channel = new BroadcastChannel(CHANGES_CHANNEL)
  channel.postMessage(null)
  channel.close()
}

function setSignedOut(signedOut: boolean) {
  const maxAge = signedOut ? COOKIE_MAX_AGE_SECONDS : 0
  document.cookie = `${SIGNED_OUT_COOKIE}; path=/; max-age=${maxAge}`
  announce()
}

async function save({ unsafeMetadata }: { unsafeMetadata?: Metadata }) {
  const merged = { ...JSON.parse(readMetadata()), ...unsafeMetadata }
  localStorage.setItem(METADATA_KEY, JSON.stringify(merged))
  announce()
}

const getToken = async () =>
  readSignedOut()
    ? null
    : (await fetch(`${API_BASE_URL}/api/local/session-token`)).text()
const signOut = async () => setSignedOut(true)

const useSignedOut = () =>
  useSyncExternalStore(subscribe, readSignedOut, () => undefined)

export function useAuth() {
  const signedOut = useSignedOut()
  const isLoaded = signedOut !== undefined
  return {
    isLoaded,
    isSignedIn: isLoaded ? !signedOut : undefined,
    userId: isLoaded ? (signedOut ? null : USER_ID) : undefined,
    getToken,
    signOut,
  }
}

export function useUser() {
  const signedOut = useSignedOut()
  const metadata = useSyncExternalStore(subscribe, readMetadata, () => '{}')
  const user = useMemo(() => {
    if (signedOut !== false) return null
    const unsafeMetadata = JSON.parse(metadata) as Metadata
    return {
      id: USER_ID,
      firstName: 'Local',
      lastName: 'Developer',
      emailAddresses: [{ emailAddress: 'developer@localhost' }],
      hasImage: false,
      imageUrl: '',
      publicMetadata: { chat_subscription_status: 'active' },
      unsafeMetadata,
      update: save,
      updateMetadata: save,
      reload: async () => {},
      totpEnabled: unsafeMetadata.totpEnabled === true,
      createTOTP: async () => TOTP,
      verifyTOTP: async () => {
        await save({ unsafeMetadata: { totpEnabled: true } })
        return { verified: true, backupCodes: [] }
      },
      disableTOTP: () => save({ unsafeMetadata: { totpEnabled: false } }),
    }
  }, [signedOut, metadata])
  return { isLoaded: signedOut !== undefined, isSignedIn: !!user, user }
}

// The sign-in pages drive Clerk's own flow, so they are replaced by signing in.
export function ClerkProvider({ children }: { children: ReactNode }) {
  const router = useRouter()
  const isSignInPage = SIGN_IN_PAGES.includes(router.pathname)
  useEffect(() => {
    if (!isSignInPage) return
    setSignedOut(false)
    void router.replace('/')
  }, [isSignInPage, router])
  return isSignInPage ? null : children
}

// Only the sign-in pages call these, and they are never rendered.
const unused = () => ({})
export { unused as useClerk, unused as useSignIn, unused as useSignUp }

export const AuthenticateWithRedirectCallback = () => null
export const useReverification = <T,>(action: T) => action
