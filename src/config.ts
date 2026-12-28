// Account, billing, and public map tokens use the control plane.
export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL || 'https://api.tinfoil.sh'

// Injected from package.json at build time (see next.config.mjs).
export const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION || 'dev'

// The Vercel deployment this page was built in, injected at build time (see
// next.config.mjs). Empty for a build outside Vercel.
export const DEPLOYMENT_ID = process.env.NEXT_PUBLIC_DEPLOYMENT_ID || ''

// Gated on NODE_ENV so that no production build can skip attestation.
export const LOCAL_STACK =
  process.env.NODE_ENV === 'development' &&
  process.env.NEXT_PUBLIC_LOCAL_STACK === 'true'

export const PAGINATION = { CHATS_PER_PAGE: 20 } as const

// Origin of the unverified sandbox that runs model-authored HTML and JavaScript
// previews (github.com/tinfoilsh/tinfoil-webapp-sandbox).
export const SANDBOX_ORIGIN =
  process.env.NEXT_PUBLIC_SANDBOX_ORIGIN || 'https://webapp-sandbox.tinfoil.sh'

// Firebase Cloud Messaging (web push). All values are public identifiers
// (the Firebase web config is not secret); push stays disabled when unset.
export const FIREBASE_CONFIG = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || '',
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || '',
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || '',
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || '',
} as const

// Public VAPID key ("Web Push certificates" key pair in the Firebase console).
export const FIREBASE_VAPID_KEY =
  process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY || ''
