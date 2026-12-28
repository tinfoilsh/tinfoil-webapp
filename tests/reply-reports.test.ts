import { API_BASE_URL } from '@/config'
import { HarnessClient } from '@/services/harness/client'
import { HarnessError } from '@/services/harness/sse'
import {
  REPLY_REPORT_NOTE_MAX_CHARS,
  REPLY_REPORT_TEXT_MAX_BYTES,
  replyReport,
} from '@tinfoil/chat-client/reply-reports'
import { describe, expect, it, onTestFinished, vi } from 'vitest'

const REPORTS = `${API_BASE_URL}/api/chat/reports`
// The largest body the API takes; a larger one is refused unread.
const API_BODY_MAX_BYTES = 448 * 1024
const FREE_KEYS = `${API_BASE_URL}/api/keys/chat`

const report = replyReport({
  id: '1b7c4f0e-8f7a-4c1e-9a52-0c8f0d4b2e61',
  reason: 'hateful',
  model: 'gpt-oss-120b',
  client: 'web',
  clientVersion: '1.3.6',
  note: 'It insulted me',
})

const freeKey = (key: string) =>
  Response.json({
    key,
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    is_free_tier: true,
  })
const refused = () => new Response(null, { status: 401 })
const stored = () => new Response(null, { status: 204 })

// Answers the control plane's routes in turn, recording each request.
function controlplane(answers: Record<string, Array<() => Response>>) {
  const requests: Array<{ url: string; init: RequestInit }> = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input, init = {}) => {
      const url = String(input)
      requests.push({ url, init })
      const answer = answers[url]?.shift()
      if (!answer) throw new Error(`Unexpected request: ${url}`)
      return answer()
    }),
  )
  const sent = () =>
    requests
      .filter(({ url }) => url === REPORTS)
      .map(({ init }) => ({
        authorization: new Headers(init.headers).get('Authorization'),
        body: JSON.parse(String(init.body)),
      }))
  return { requests, sent }
}

const client = (getToken: () => Promise<string | null>) =>
  new HarnessClient('https://harness.example', getToken, async () => {
    throw new Error('A report never reaches the chat service')
  })

describe('reporting a reply', () => {
  it("sends a signed-out report with its chats' free key, and the same report with a new key once one is refused", async () => {
    const { sent } = controlplane({
      [FREE_KEYS]: [
        () => freeKey('free_monday'),
        () => freeKey('free_tuesday'),
      ],
      [REPORTS]: [refused, stored],
    })

    await client(async () => null).reportReply(report)

    expect(sent()).toEqual([
      { authorization: 'Bearer free_monday', body: report },
      { authorization: 'Bearer free_tuesday', body: report },
    ])
  })

  it('fails a signed-out report whose new key is refused too, without trying a third time', async () => {
    const { sent } = controlplane({
      [FREE_KEYS]: [
        () => freeKey('free_monday'),
        () => freeKey('free_tuesday'),
      ],
      [REPORTS]: [refused, refused],
    })

    const failure = await client(async () => null)
      .reportReply(report)
      .catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(HarnessError)
    expect(failure).toMatchObject({
      status: 401,
      detail: { code: 'UNAUTHENTICATED', action: 'reauthenticate' },
    })
    expect(sent()).toHaveLength(2)
  })

  it('renews a refused session once and never sends a signed-in report as signed out', async () => {
    const { requests, sent } = controlplane({ [REPORTS]: [refused] })
    const getToken = vi
      .fn<(options?: { skipCache?: boolean }) => Promise<string | null>>()
      .mockResolvedValueOnce('old')
      .mockResolvedValueOnce(null)

    await expect(client(getToken).reportReply(report)).rejects.toMatchObject({
      status: 401,
    })

    expect(getToken).toHaveBeenLastCalledWith({ skipCache: true })
    expect(sent()).toEqual([{ authorization: 'Bearer old', body: report }])
    expect(requests.map(({ url }) => url)).not.toContain(FREE_KEYS)
  })

  it('sends nothing once the account changed while a free key was issued', async () => {
    const { requests } = controlplane({
      [FREE_KEYS]: [() => freeKey('free_monday')],
    })
    const getToken = vi
      .fn<() => Promise<string | null>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValue('bob')

    await expect(client(getToken).reportReply(report)).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(requests.map(({ url }) => url)).toEqual([FREE_KEYS])
  })

  it('fails a report on any answer but a 204, naming one refused for too many reports', async () => {
    controlplane({
      [REPORTS]: [
        () =>
          Response.json(
            { error: 'rate_limited' },
            { status: 429, headers: { 'Retry-After': '120' } },
          ),
        () =>
          Response.json(
            {
              error: 'invalid reply report',
              code: 'BAD_REQUEST',
              field: 'model',
            },
            { status: 400 },
          ),
        // A control plane without the route yet.
        () => new Response('404 page not found', { status: 404 }),
        () => Response.json({}),
        () => new Response(null, { status: 500 }),
      ],
    })
    const signedIn = client(async () => 'session')

    await expect(signedIn.reportReply(report)).rejects.toMatchObject({
      status: 429,
      detail: { code: 'RATE_LIMITED' },
    })
    for (const status of [400, 404, 200, 500])
      await expect(signedIn.reportReply(report)).rejects.toMatchObject({
        status,
        detail: { code: 'UPSTREAM_REFUSED' },
      })
  })
})

describe('what a report carries', () => {
  // Timezone-specific: the day is UTC's, which in Los Angeles is a day
  // after the local one in the evening.
  it("leaves the reply's text out unless included, and sends only the reply's UTC day", () => {
    const zone = process.env.TZ
    process.env.TZ = 'America/Los_Angeles'
    onTestFinished(() => {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    })
    const fields = {
      id: 'report-1',
      reason: 'misleading' as const,
      client: 'web' as const,
      clientVersion: '1.3.6',
      repliedAt: new Date('2026-12-18T23:30:00-08:00'),
      note: '  ',
    }

    expect(replyReport(fields)).toEqual({
      id: 'report-1',
      reason: 'misleading',
      client: 'web',
      client_version: '1.3.6',
      replied_on: '2026-12-19',
    })
    expect(
      replyReport({ ...fields, replyText: 'The moon is cheese.' }),
    ).toEqual({
      id: 'report-1',
      reason: 'misleading',
      client: 'web',
      client_version: '1.3.6',
      replied_on: '2026-12-19',
      reply_text: 'The moon is cheese.',
      reply_text_truncated: false,
    })
  })

  it('cuts a long reply before the first character that would pass the limit', () => {
    const fits = 'a'.repeat(REPLY_REPORT_TEXT_MAX_BYTES - 1)

    const cut = replyReport({
      id: 'report-1',
      reason: 'other',
      client: 'web',
      clientVersion: '1.3.6',
      replyText: `${fits}🙂b`,
    })

    expect(cut.reply_text).toBe(fits)
    expect(cut.reply_text_truncated).toBe(true)
  })
})

describe('what the API takes', () => {
  const fields = {
    id: '1b7c4f0e-8f7a-4c1e-9a52-0c8f0d4b2e61',
    reason: 'other' as const,
    client: 'web' as const,
    clientVersion: '1.3.6',
  }

  it('leaves out a model id and text the API would refuse, rather than failing the report', () => {
    expect(
      replyReport({
        ...fields,
        model: 'Kimi K3 (preview)',
        note: '\0',
        replyText: 'Fine\0 text',
      }),
    ).toEqual({
      id: fields.id,
      reason: 'other',
      client: 'web',
      client_version: '1.3.6',
      reply_text: 'Fine text',
      reply_text_truncated: false,
    })
    expect(
      replyReport({ ...fields, model: 'accounts/tinfoil/glm-5.3@nvfp4+mtp:2' })
        .model,
    ).toBe('accounts/tinfoil/glm-5.3@nvfp4+mtp:2')
  })

  // JSON writes a control character as six bytes, the worst it does.
  it('fits the longest note and reply in a body the API takes, however JSON escapes them', () => {
    const report = replyReport({
      ...fields,
      model: 'm'.repeat(128),
      clientVersion: 'v'.repeat(64),
      repliedAt: new Date(),
      note: '\u0001'.repeat(REPLY_REPORT_NOTE_MAX_CHARS),
      replyText: '\u0001'.repeat(REPLY_REPORT_TEXT_MAX_BYTES + 1),
    })

    expect(report.reply_text_truncated).toBe(true)
    expect(
      new TextEncoder().encode(JSON.stringify(report)).length,
    ).toBeLessThanOrEqual(API_BODY_MAX_BYTES)
  })
})
