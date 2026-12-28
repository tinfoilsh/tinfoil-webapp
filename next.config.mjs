import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = dirname(fileURLToPath(import.meta.url))
const { version: appVersion } = JSON.parse(
  readFileSync(join(projectRoot, 'package.json'), 'utf8'),
)

const isDev = process.env.NODE_ENV === 'development'

// `npm run dev:local` forwards the harness and control plane routes to cmd/localstack.
const isLocalStack = isDev && process.env.NEXT_PUBLIC_LOCAL_STACK === 'true'
const LOCAL_ORIGIN = 'https://localhost:3000'
const LOCAL_STACK_URL = 'http://127.0.0.1:8090'
// How long a quiet reply is waited on, and how large an upload is forwarded.
const LOCAL_PROXY_TIMEOUT_MS = 60 * 60 * 1000
const LOCAL_MAX_UPLOAD = '1gb'

/** @type {import('next').NextConfig} */
const nextConfig = {
  ...(isDev ? {} : { output: 'export' }),
  outputFileTracingRoot: projectRoot,
  transpilePackages: ['@tinfoil/chat-client', '@tinfoil/chat-ui'],
  env: {
    NEXT_PUBLIC_APP_VERSION: appVersion,
    // The Vercel deployment being built, which scripts/write-deployment.mjs
    // also publishes for pages left open to compare with their own.
    NEXT_PUBLIC_DEPLOYMENT_ID: process.env.VERCEL_DEPLOYMENT_ID ?? '',
    ...(isLocalStack && {
      NEXT_PUBLIC_API_BASE_URL: LOCAL_ORIGIN,
      NEXT_PUBLIC_HARNESS_ENCLAVE_URL: LOCAL_ORIGIN,
    }),
  },

  // Disable image optimization for static export
  images: {
    unoptimized: true,
  },

  // Performance optimizations
  // Compression would hold back streamed replies.
  compress: !isLocalStack,
  poweredByHeader: false,

  // Optimize production builds
  productionBrowserSourceMaps: false,

  // Tree-shake large icon and utility packages.
  experimental: {
    optimizePackageImports: ['react-icons', 'lucide-react', '@heroicons/react'],
    // The shared runtime inlines each page's bootstrap as a <script>, which
    // script-src 'self' blocks, leaving the page on its loading screen.
    turbopackSharedRuntime: false,
    ...(isLocalStack && {
      proxyTimeout: LOCAL_PROXY_TIMEOUT_MS,
      proxyClientMaxBodySize: LOCAL_MAX_UPLOAD,
    }),
  },

  ...(isLocalStack && {
    turbopack: {
      resolveAlias: { '@clerk/react': './src/local-stack/clerk.tsx' },
    },
    async rewrites() {
      return ['/v1/:path*', '/api/:path*'].map((source) => ({
        source,
        destination: LOCAL_STACK_URL + source,
      }))
    },
  }),

  // The in-origin preview runners (Python, CSS, Mermaid) run in opaque-origin
  // frames and import modules from /preview and /vendor, which is a CORS
  // fetch. Vercel sends this header from vercel.json; `next dev` needs it
  // here. Only defined in development: export ignores headers and warns
  // when the hook merely exists.
  ...(isDev
    ? {
        async headers() {
          return [
            {
              source: '/(preview|vendor)/:path*',
              headers: [{ key: 'Access-Control-Allow-Origin', value: '*' }],
            },
          ]
        },
      }
    : {}),
}

export default nextConfig
