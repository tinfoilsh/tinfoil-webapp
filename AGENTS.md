# Colors

Actions, selections, and highlights follow the accent color the user chooses
in Settings → General → Appearance. The presets are listed in
`packages/chat-ui/src/accent.ts` and defined in `src/styles/tailwind.css`;
each must pass WCAG AA in both themes. Never hard-code these colors: use
`primary`, `primary-foreground`, `primary-hover`, and `primary-active` for
buttons, selected tabs (with a `highlight` border), and other filled
controls, and `highlight` for accent text, icons, borders, notices, and
status indicators. The speakers of a voice conversation are set apart by
`speaker-shade` fills with `brand-dark` text: pastel shades of blue, green
and gray, the same in both themes, and no other hue.
The default accent is teal: Deep Teal (`#004444`) with
Bone (`#F9F8F6`) text in light mode, and light teal (`#7FB5B4`) with Midnight
Petrol (`#05252E`) text in dark mode, which are also its highlights. Keep Twilight purple (`#6B5B95`,
light `#A89ACB` on dark surfaces) for secondary accents and Deep Teal
(`#004444`) for branding. Links and focus indicators use the theme-aware `link`
and `ring` tokens so they remain readable on light surfaces. Match the
websites' surface roles: Bone (`#F9F8F6`) for `surface-canvas`, white for
`surface-raised`, and pale cool gray (`#F0F4F4`) for `surface-muted`. Dark mode maps these to
`#15171B`, `#1C1C1E`, and `#2C2C2E`. Use the semantic surface tokens for chat,
sidebar, input, and dialog backgrounds.

Search bars use `bg-surface-raised` across the complete control, including search
icons and clear buttons: white in light mode and the raised surface in dark mode.
Do not let search bars inherit the canvas or muted background.

# Logging in this project

Never use console.log/error/warn in production code. Use the logging utilities from `@/utils/error-handling`.

# Building and Running

All agents may run builds, type checks, linters, and automated tests, including browser integration tests, to validate changes. Start development servers only when the user requests them.

# API Requests

NEVER use raw fetch() for API requests to Tinfoil enclaves. Always use the Tinfoil SDK client for the enclave: `HarnessClient` (src/services/harness/client.ts) for the chat harness, which makes every inference call itself, and the SDK's `EnclaveHTTPClient` for any other enclave. The SDK handles attestation verification which is critical for security.

The harness's wire types come from `harness-protocol/openapi.yaml` through `packages/chat-client/src/openapi.ts`; `types.ts` only names them. Never hand-write a harness request, response or event type, or edit the generated file: sync the protocol from the harness (see DEVELOPMENT.md).

# Harness-Owned Configuration

Anything shared across chat clients that can be configured or served by the harness — such as the system prompt, models, voices, presets, the connector catalog, limits, defaults, and feature flags — must come from the harness rather than being hardcoded in this client. Do not bundle static copies of harness-managed catalogs or config in `src/`.

# Voice

Keep voice selection silent. Never call inference to preview a voice or bundle samples keyed to model or voice IDs. Only offer playback if the harness explicitly supplies a matching prerecorded clip for that voice. Take the available voices, defaults and speed limits from the harness.

# Error Classification

Do not add fallbacks. When required data is unavailable, show a clear error and offer a retry when useful. Never silently substitute stale data or hardcoded defaults.

Keep shared state and business rules on the server. Use client state for presentation and pending actions only. A disabled button or cached result cannot guarantee uniqueness: the server must handle concurrent writes and retries after a lost response.

NEVER string match on error messages to drive control flow (retries, fallbacks, recovery). Messages vary across browsers, SDK versions, and locales. Classify errors with structured signals instead: error classes (instanceof, e.g. the OpenAI SDK's APIConnectionError), spec-defined error names (DOMException "AbortError"), error codes, and HTTP status codes. A harness error with a code this client has no handling for is handled by its `action`; every error this client creates names one too.

# Feature Announcements

Record whether a signed-in user has seen a feature announcement or popup in
Clerk `unsafeMetadata`, never in `publicMetadata`, the harness profile, or
local-only storage (`localStorage`). Use a shared snake_case boolean key across
web, iOS, and Android (`has_seen_<feature>_announcement`, defined as a named
constant in `src/components/chat/constants.ts`).

Always write the flag with `user.updateMetadata({ unsafeMetadata: { [KEY]: true } })`
so Clerk deep-merges only that key; never call `user.update({ unsafeMetadata })`
or spread existing metadata, which can clobber concurrent writes from other
tabs or devices.

Keep an in-session display map keyed by `HarnessAPI` so navigating before Clerk
refreshes does not show the announcement twice. Wait until the tab is visible
(`!document.hidden`, listening for `visibilitychange`) before marking it seen,
and retry a failed save on the next eligible chat without re-showing
the popup.

Gate announcements on the feature being enabled for the active session, a
signed-in user matching `api.userId`, an unlocked key (`keyReady`), and a blank
idle chat (`currentChat.isBlankChat` with no draft or active voice session).
Never stack an announcement over onboarding, workspace choice, cloud-sync setup,
or another open modal, and hold lower-priority inline announcements while a
modal announcement is open.

# Inline Feedback

Prefer inline errors, notices, and status indicators near the message or control that caused them instead of toast notifications. Do not add new toasts when inline feedback fits.

# Testing

- A test must reject a plausible wrong implementation. Call the live production entry point; do not copy its logic into a local proxy, or retain unused production helpers solely for tests.
- Observe a transition, not a pre-satisfied result: seed the key before testing preservation, use a valid pending tool before testing its resolved gate, and populate data before testing deletion. Isolate each rejecting guard so an expired fixture cannot mask an ownership failure.
- Assert exact payloads and surviving records, not only counts, truthiness, or status. Require callbacks to run before relying on assertions inside them. Assert event presence before comparing indexes; `-1` is not proof of event order.
- Use real IndexedDB transactions through `fake-indexeddb` for persistence and rollback claims. Reuse `tests/services/speech/fixtures.ts` for controlled audio/streams. Stream fixtures claiming success must include a completion marker.
- Reset mock implementations and establish required defaults in each file's setup, not a sibling describe block. `vi.clearAllMocks()` only resets call history. Vitest restores spies, `vi.stubGlobal` globals, and `vi.stubEnv` variables before each test; restore listeners, timers, and directly assigned globals or environment variables yourself, and delete an originally absent `TZ` instead of assigning `undefined`.
- Own and clear animation-frame callbacks across every describe block in a file. A native frame scheduled by a fork test can notify a later upload test; do not layer fake-timer RAF scheduling over a separate manual frame queue.
- Shared `vitest.setup.ts` resets a plain-object `localStorage` adapter and `sessionStorage` before each test, and activates a signed-out fake harness from `tests/harness-fixture.ts` whose client rejects every request but the session until a test scripts it. Spy on `localStorage` itself, not `Storage.prototype`, when injecting storage failures. Module state needs its own cleanup.
- Use held promises or transaction events to test await/account-switch boundaries, not sleeps or the number of times a guard was called. Keep different accounts, attachment occurrences, and concurrent operations distinguishable.
- Run `npm test`, `npm run test:shuffle -- --sequence.seed=<seed>`, and `npm run test:typecheck`. CI runs shuffled tests and typechecks tests as well as building the app. Validate locally in the workstation's timezone; use explicit timezone overrides only for labeled timezone-specific checks.
- Don't write tests that only check Tailwind classes, icons, fixed copy, or a constant list; that a mock was called with what the test passed in; or code that nothing in `src` calls (delete such code instead). Check that the input reaches the branch under test: a short paste into a composer without an upload handler never reached the paste-as-file length check, so its test passed with the check removed.
- Script harness responses with `signIn` from `tests/harness-fixture.ts` and the store helpers in `tests/services/harness/thread-fixture.ts`; don't build another fake harness client, and don't answer `{}` for undeclared requests. A lenient fake once decided which branch a passkey migration test took.
- CSP/iframe configuration lints do not prove browser enforcement or layout. Keep rendered sandbox/source/nonce tests alongside them. Script tests use local HTTP servers; the scheduled Clerk configuration check contacts the real service and is separate from the unit suite.

# WEBCAT

The production site is enrolled in WEBCAT: the browser extension verifies every response against a signed manifest listing each path's hash and the CSP it must carry, and refuses anything else. A release is a signed tag (`.github/workflows/release.yml`); `webcat/webcat.config.json` holds the CSP, fallbacks and the Mermaid preview's own policy.

- Keep the CSP in `vercel.json` as it is: `style-src 'self'`, `script-src 'self'`, and the `sandbox` directive, which WEBCAT requires of a document that frames other origins. Never add `'unsafe-inline'`, nonces, hashes or a new allowed flag. Fix the component instead: no `style` attributes or `<style>` elements in prerendered HTML (framer-motion serialises its rest state, `next/image` inlines `color:transparent`), no inline scripts. `npm run build` fails on either, except on a page whose own header block in `vercel.json` allows inline styles (`/preview/mermaid.html`, mirrored under `extra_csp`).
- A page lives at one path. Add a rewrite only to the exact page the exported HTML has, and never a trailing-slash variant (`trailingSlash: false` redirects them); an unlisted path is denied, not served. A new dynamic route needs its export in `fallbacks` in `webcat/webcat.config.json`.
- A page with its own CSP header in `vercel.json` needs the same policy under `extra_csp` in `webcat/webcat.config.json`.
- The sandbox origin for model-authored content is deliberately unverified; keep the chat's iframes to it sandboxed (`tests/iframes-are-sandboxed.test.ts`).
- `tests/csp-policy.test.ts` and `tests/rewrites.test.ts` pin these; a change that needs them loosened is a WEBCAT change and needs a release, not a quick fix.
