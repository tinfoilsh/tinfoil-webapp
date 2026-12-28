import { ROUTES } from '@/services/harness/protocol'
import type { Session } from '@/services/harness/types'
import { expect, it } from 'vitest'
import { client, KEY, signIn, testSession } from '../../harness-fixture'

// Client key exchange excluded from profile unlock and refresh.

// A chat account's Bunker keys are two random values its client makes once:
// owner seeds the key the harness signs in to the Bunker with, and workspace
// unlocks the Bunker's volume. The harness keeps them sealed on the
// Bunker's record, so every device of the account uses the same ones for as
// long as the Bunker lives. A new Bunker, as after starting fresh, gets new
// ones. This client holds them in memory only, and reads them again from
// the harness each time the content key is unlocked.

// How long a turn waits for a check still in flight before it goes without
// the keys: longer for the first check after unlock, as the first `ensure`
// of a new account creates its Bunker. And how long after a failed check the
// next one may run.

// The account's Bunker keys, once the harness has created or started the
// Bunker with them. After the content key is unlocked: the keys the harness
// stores, or else new ones, as no stored keys means no Bunker, are sent to
// `ensure`, which the Bunker's first owner wins. Keys it refuses as not the
// stored ones are dropped for the stored ones, once. Keys the harness has
// not accepted are never used, and a turn is never held up for long by the
// check: it goes without the keys instead.

// Counts resets, so a check begun under another content key keeps nothing.

// No stored keys means no Bunker: a new one gets new keys.

// Another device's keys own the Bunker: adopt the stored ones and ask
// once more.

// Checks the keys with the harness in the background, unless they are
// accepted, a check is in flight, or one failed less than
// `BUNKER_RETRY_MS` ago.

// The keys a turn carries: the accepted ones, or those of the check in
// flight if it ends in time, or none. The first check after unlock may
// take up to `BUNKER_FIRST_WAIT_MS`, as it may create the Bunker; any
// other, as the retry a turn starts after a failed check, up to
// `BUNKER_TURN_WAIT_MS`. Within `BUNKER_RETRY_MS` of a failed check, a turn
// goes without the keys at once. `cap` shortens any of these waits.

// The keys the harness stores now, adopted in place of those held, as
// after it refused the held ones as not the stored ones. None when it
// stores none, as when the Bunker is gone.

// The content key changed, as when the account starts fresh: the keys are
// forgotten and checked again under it.

// The account's Bunker keys, confirmed once its content key is unlocked.

// Starts the account's Bunker as soon as the content key is
// unlocked, so it is warm for the first command.

// Keys another device registered first.

// What the harness was sent on its Bunker routes, in order.

// Answers the session, the profile and the Bunker routes like a harness
// whose Bunker stores the keys it is first ensured with: `current` reads the
// stored keys, and `ensure` stores the keys it is sent when there are none
// and refuses keys that are not the stored ones. `ensure` may be replaced.

// Nothing of them is kept on the device.

// The harness stores no keys when first asked; another device's ensure
// stores its keys before this one's arrives.

// Within the minute, turns go without the keys and nothing is asked.

// After it, the next turn retries the check and carries its keys.

// Holds the Bunker's ensure until `answer` is called.

// Asks for a turn's keys, and says whether the turn is still held.

// The check goes on, and later turns carry the keys it accepts.

// Starting fresh removes the Bunker and its stored keys, and changes
// the content key.

// The read answers once the new content key is unlocked.

it.each<Session['features']>([
  { bunker: true },
  { bunker: true, bunkerManagedKeys: true },
])('keeps Bunker keys out of profile refresh with %j', async (features) => {
  const session = {
    ...testSession,
    features: { ...testSession.features, ...features },
  }
  const api = signIn({ cloud: true, session })
  client.post.mockImplementation(async (path) => {
    if (path === ROUTES.profileGet) return {}
    throw new Error(`Unexpected ${path}`)
  })
  await api.refreshProfile()
  await api.refreshProfile({ background: true })
  api.invalidateKey()
  await api.refreshProfile()
  expect(client.post.mock.calls.map(([route, body]) => [route, body])).toEqual([
    [ROUTES.profileGet, { key: KEY }],
    [ROUTES.profileGet, { key: KEY }],
    [ROUTES.profileGet, { key: KEY }],
  ])
})
