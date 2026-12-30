import type { Message } from '@/components/chat/types'

const FETCHED_PAGE_TITLE = 'Fetched page'
const DOWNLOADED_FILE_TITLE = 'Downloaded file'

const INVISIBLE_RUNES = /[\p{Cf}\u2028\u2029]/gu
const PERCENT_ESCAPE = /%([0-9a-f]{2})/gi
const UNRESERVED_PATH_CHAR = /[A-Za-z0-9\-._~]/

const TRACKING_PARAMS: ReadonlySet<string> = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'fbclid',
  'gclid',
  'msclkid',
  'yclid',
  'mc_cid',
  'mc_eid',
  'ref',
  'ref_src',
  'srsltid',
  'ocid',
  'guccounter',
  'guce_referrer',
  'guce_referrer_sig',
  'si',
  'igshid',
])

export function normalizeCitationUrl(raw: string): string {
  const cleaned = raw.replace(INVISIBLE_RUNES, '').trim()
  if (!cleaned) return ''
  try {
    const parsed = new URL(cleaned)
    const protocol =
      parsed.protocol === 'http:' ? 'https:' : parsed.protocol.toLowerCase()
    const hostname = parsed.hostname.toLowerCase().replace(/^www\./, '')
    const host = parsed.port ? `${hostname}:${parsed.port}` : hostname
    const pathname = parsed.pathname
      .replace(PERCENT_ESCAPE, (match, hex: string) => {
        const char = String.fromCharCode(parseInt(hex, 16))
        return UNRESERVED_PATH_CHAR.test(char) ? char : match.toUpperCase()
      })
      .replace(/\/+$/, '')
    const params = new URLSearchParams()
    for (const [key, value] of parsed.searchParams.entries()) {
      if (!TRACKING_PARAMS.has(key.toLowerCase())) {
        params.append(key, value)
      }
    }
    params.sort()
    const query = params.toString()
    const auth = parsed.username
      ? `${parsed.username}${parsed.password ? `:${parsed.password}` : ''}@`
      : ''
    return `${protocol}//${auth}${host}${pathname}${query ? `?${query}` : ''}`
  } catch {
    return cleaned
  }
}

function hasRealTitle(title: string | undefined): boolean {
  const trimmed = title?.trim() ?? ''
  return (
    trimmed !== '' &&
    trimmed !== FETCHED_PAGE_TITLE &&
    trimmed !== DOWNLOADED_FILE_TITLE
  )
}

export function addCitationSource(
  titles: Map<string, string>,
  url: string | undefined,
  title?: string,
): boolean {
  if (!url) return false
  const key = normalizeCitationUrl(url)
  if (!key) return false
  const nextTitle = title ?? ''
  if (!titles.has(key)) {
    titles.set(key, nextTitle)
    return true
  }
  const existing = titles.get(key) ?? ''
  const shouldReplace =
    (existing.trim() === '' && nextTitle.trim() !== '') ||
    (!hasRealTitle(existing) && hasRealTitle(nextTitle))
  if (shouldReplace) {
    titles.set(key, nextTitle)
    return true
  }
  return false
}

export function lookupCitationTitle(
  citationUrlTitles: Map<string, string> | undefined,
  href: string | undefined,
): { matched: boolean; title?: string } {
  if (!href || !citationUrlTitles?.size) return { matched: false }
  if (citationUrlTitles.has(href)) {
    return { matched: true, title: citationUrlTitles.get(href) || undefined }
  }
  const key = normalizeCitationUrl(href)
  if (key && citationUrlTitles.has(key)) {
    return { matched: true, title: citationUrlTitles.get(key) || undefined }
  }
  return { matched: false }
}

function collectMessageSources(
  message: Message,
): Array<{ url: string; title?: string }> {
  const sources: Array<{ url: string; title?: string }> = []
  for (const annotation of message.annotations ?? []) {
    if (annotation.url_citation?.url) {
      sources.push(annotation.url_citation)
    }
  }
  for (const block of message.timeline ?? []) {
    if (block.type === 'web_search') {
      for (const source of block.state.sources ?? []) {
        sources.push(source)
      }
    } else if (block.type === 'url_fetches') {
      for (const fetch of block.fetches) {
        for (const source of fetch.sources ?? []) {
          sources.push(source)
        }
      }
    } else if (block.type === 'web_download') {
      for (const download of block.downloads) {
        for (const source of download.sources ?? []) {
          sources.push(source)
        }
      }
    }
  }
  return sources
}

export function priorCitationEntriesByMessage(messages: Message[]): string[] {
  const accumulated = new Map<string, string>()
  const result: string[] = []
  let serialized = ''
  for (const message of messages) {
    result.push(serialized)
    let changed = false
    for (const { url, title } of collectMessageSources(message)) {
      if (addCitationSource(accumulated, url, title)) {
        changed = true
      }
    }
    if (changed) {
      serialized = JSON.stringify([...accumulated])
    }
  }
  return result
}
