import { z } from 'zod'

const MANIFEST_NAME = /^(?:export[_-])?manifest(?:[-_. (].*)?\.json$/i
const MAX_MANIFEST_BYTES = 1024 * 1024
const CLAUDE_LINK_LIFETIME_MS = 24 * 60 * 60 * 1000
const CLAUDE_DOWNLOAD =
  /^https:\/\/claude\.ai\/export\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\/download\/[a-zA-Z0-9_-]+$/
const CLAUDE_PART = /^(conversations|projects)-(\d+)\.zip$/
const INVALID_MANIFEST =
  'Could not verify the download links. Select the original Claude manifest or request a new export.'

export function isExportManifest(file: File) {
  return MANIFEST_NAME.test(file.name)
}

const manifestSchema = z.object({
  version: z.literal('1.0').optional(),
  created_at: z.iso.datetime({ offset: true }).optional(),
  total_files: z.int().nonnegative().optional(),
  data_files: z.array(
    z.object({
      category: z.string(),
      filename: z.string(),
      part: z.int().nonnegative().optional(),
      export_url: z.string(),
    }),
  ),
})

export type ClaudeDownload = {
  filename: string
  url: string
}

export type ClaudeManifest = { downloads: ClaudeDownload[] } | { error: string }

function claudeManifest(value: unknown): ClaudeManifest {
  const result = manifestSchema.safeParse(value)
  if (!result.success) return { error: INVALID_MANIFEST }
  const { data_files, total_files, created_at } = result.data
  if (total_files !== undefined && total_files !== data_files.length)
    return { error: INVALID_MANIFEST }
  if (created_at !== undefined) {
    const created = Date.parse(created_at)
    if (!Number.isFinite(created)) return { error: INVALID_MANIFEST }
    if (created + CLAUDE_LINK_LIFETIME_MS <= Date.now())
      return {
        error:
          'These Claude links have expired. Select the ZIPs you already downloaded or request a new export.',
      }
  }

  const downloads: ClaudeDownload[] = []
  const names = new Set<string>()
  const urls = new Set<string>()
  for (const { category, filename, part, export_url } of data_files) {
    if (category !== 'conversations' && category !== 'projects') continue
    const match = CLAUDE_PART.exec(filename)
    if (
      !match ||
      match[1] !== category ||
      (part !== undefined && Number(match[2]) !== part) ||
      !CLAUDE_DOWNLOAD.test(export_url) ||
      names.has(filename) ||
      urls.has(export_url)
    )
      return { error: INVALID_MANIFEST }
    names.add(filename)
    urls.add(export_url)
    downloads.push({ filename, url: export_url })
  }
  if (!downloads.length)
    return { error: 'This Claude export lists no conversations or projects.' }
  downloads.sort((a, b) =>
    a.filename.localeCompare(b.filename, 'en', { numeric: true }),
  )
  return { downloads }
}

// Only small JSON objects can be download lists. Leave the archives and
// large conversation histories for the harness to stream.
export async function readClaudeManifest(
  file: File,
): Promise<ClaudeManifest | null> {
  if (!file.name.toLowerCase().endsWith('.json')) return null
  const named = isExportManifest(file)
  if (file.size > MAX_MANIFEST_BYTES)
    return named ? { error: INVALID_MANIFEST } : null
  try {
    const text = (await file.text()).trimStart()
    if (!named && !text.startsWith('{')) return null
    const value: unknown = JSON.parse(text)
    if (
      named ||
      (value !== null && typeof value === 'object' && 'data_files' in value)
    )
      return claudeManifest(value)
    return null
  } catch {
    // A parser error can quote the single-use URL.
    return {
      error: named
        ? INVALID_MANIFEST
        : 'Could not read this Claude file. Select the original ZIP or JSON file.',
    }
  }
}
