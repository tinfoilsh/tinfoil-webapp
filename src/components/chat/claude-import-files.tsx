import { ArrowUpTrayIcon } from '@heroicons/react/24/outline'
import { useState, type ReactNode, type RefObject } from 'react'
import { readClaudeManifest, type ClaudeManifest } from './import-manifest'

export type ClaudeImportKind = 'claude-conversations' | 'claude-projects'

const PROJECT_FILE = /^projects(?:-\d+)?(?: \(\d+\))?\.(json|zip)$/i
const CONVERSATIONS_FILE = /^conversations(?:-\d+)?(?: \(\d+\))?\.(json|zip)$/i
const OTHER_CLAUDE_ZIP =
  /^(?:light_metadata|memories|feedback|frames|design_chats|claude_code_cloud)-\d+(?: \(\d+\))?\.zip$/i
const PROJECT_ENTRY = /(?:^|\/)(?:projects\.json|projects\/[^/.][^/]*\.json)$/
const ZIP_TYPE = 'application/zip'

// The cloud import reads every supported record it receives. Copy only
// project entries out of a combined ZIP, keeping their compressed bytes.
async function projectArchive(file: File): Promise<File | null> {
  const { BlobReader, BlobWriter, ZipWriter } = await import('@zip.js/zip.js')
  const writer = new ZipWriter(new BlobWriter(ZIP_TYPE), {
    useWebWorkers: false,
  })
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let hasProjects = false
  await writer.appendZip(new BlobReader(file), {
    readerOptions: { strictness: 'strict', useWebWorkers: false },
    filter(entry) {
      if (
        entry.directory ||
        !PROJECT_ENTRY.test(entry.filename) ||
        CONVERSATIONS_FILE.test(
          entry.filename.slice(entry.filename.lastIndexOf('/') + 1),
        )
      )
        return false
      if (
        entry.encrypted ||
        decoder.decode(entry.rawFilename) !== entry.filename
      )
        throw new Error('Unreadable project entry')
      hasProjects = true
      return true
    },
  })
  const archive = await writer.close()
  return hasProjects
    ? new File([archive], file.name, {
        type: ZIP_TYPE,
        lastModified: file.lastModified,
      })
    : null
}

function ClaudeDownloads({
  manifest,
  staged,
}: {
  manifest: ClaudeManifest
  staged: readonly File[]
}) {
  if ('error' in manifest) return <p role="alert">{manifest.error}</p>
  const selected = new Set(staged.map((file) => file.name))
  return (
    <>
      <p>
        Stay signed in to Claude and download one ZIP at a time. Let each
        finish. Links expire after 24 hours and may only work once.
      </p>
      <ul className="mt-2 space-y-1">
        {manifest.downloads.map(({ filename, url }) => (
          <li key={filename}>
            {selected.has(filename) ? (
              <span className="break-all">Selected {filename}</span>
            ) : (
              <button
                type="button"
                className="break-all text-left text-link underline"
                onClick={() =>
                  window.open(url, '_blank', 'noopener,noreferrer')
                }
              >
                Download {filename}
              </button>
            )}
          </li>
        ))}
      </ul>
    </>
  )
}

export function ClaudeImportFiles({
  conversationsRef,
  projectsRef,
  manifestRef,
  staged,
  disabled,
  onStage,
  children,
}: {
  conversationsRef: RefObject<HTMLInputElement | null>
  projectsRef: RefObject<HTMLInputElement | null>
  manifestRef: RefObject<HTMLInputElement | null>
  staged: readonly File[]
  disabled: boolean
  onStage: (kind: ClaudeImportKind, files: File[]) => void
  children: ReactNode
}) {
  const [manifest, setManifest] = useState<ClaudeManifest | null>(null)
  const [notice, setNotice] = useState('')
  const [reading, setReading] = useState(false)

  const select = async (
    kind: ClaudeImportKind | 'manifest',
    input: HTMLInputElement,
  ) => {
    const selected = Array.from(input.files ?? [])
    input.value = ''
    if (!selected.length || reading || disabled) return
    setReading(true)
    setNotice('')
    const files: File[] = []
    let guide: ClaudeManifest | null = null
    let excluded = false
    for (const file of selected) {
      const result = await readClaudeManifest(file)
      if (!input.isConnected) return
      if (result) {
        guide = guide
          ? { error: 'Select one Claude manifest at a time.' }
          : result
        continue
      }
      if (kind === 'manifest') {
        guide = {
          error:
            'Select the manifest from Claude, or use the buttons below for ZIPs and JSON files.',
        }
        continue
      }
      if (
        OTHER_CLAUDE_ZIP.test(file.name) ||
        (kind === 'claude-projects'
          ? CONVERSATIONS_FILE.test(file.name)
          : PROJECT_FILE.test(file.name))
      ) {
        excluded = true
        continue
      }
      if (
        kind === 'claude-projects' &&
        (file.type === ZIP_TYPE || /\.zip$/i.test(file.name))
      ) {
        try {
          const projects = await projectArchive(file)
          if (!input.isConnected) return
          if (!projects) {
            setNotice(
              `No project files found in ${file.name}. No files were added. Select a ZIP containing projects.json or a projects folder.`,
            )
            setReading(false)
            return
          }
          files.push(projects)
        } catch {
          setNotice(
            `Could not read ${file.name}. No files were added. Unzip it and select projects.json or the JSON files in the projects folder.`,
          )
          setReading(false)
          return
        }
      } else {
        files.push(file)
      }
    }
    if (guide) setManifest(guide)
    if (excluded)
      setNotice(
        'Some files were left out. Select conversation ZIPs under Conversations and project ZIPs separately under Projects. Other Claude downloads are not needed.',
      )
    setReading(false)
    if (kind !== 'manifest' && files.length) onStage(kind, files)
  }

  const pickers = [
    {
      ref: conversationsRef,
      kind: 'claude-conversations',
      label: 'Conversations',
    },
    { ref: projectsRef, kind: 'claude-projects', label: 'Projects' },
  ] as const
  return (
    <>
      {pickers.map(({ ref, kind, label }) => (
        <input
          key={kind}
          ref={ref}
          type="file"
          aria-label={`Claude ${label}`}
          accept=".json,.zip"
          onChange={(event) => void select(kind, event.currentTarget)}
          className="hidden"
          disabled={disabled || reading}
          multiple
        />
      ))}
      <input
        ref={manifestRef}
        type="file"
        aria-label="Claude manifest"
        accept=".json"
        className="hidden"
        onChange={(event) => void select('manifest', event.currentTarget)}
        disabled={disabled || reading}
      />
      {manifest && (
        <div className="rounded-lg border border-border-subtle bg-surface-muted p-3 text-sm text-content-primary">
          <ClaudeDownloads manifest={manifest} staged={staged} />
          <button
            type="button"
            className="mt-2 text-content-secondary hover:underline"
            onClick={() => setManifest(null)}
          >
            Dismiss manifest
          </button>
        </div>
      )}
      {notice && (
        <p role="alert" className="text-sm text-content-secondary">
          {notice}
        </p>
      )}
      {reading ? (
        <p role="status">Reading files…</p>
      ) : (
        (children ?? (
          <div className="flex flex-wrap gap-2">
            {pickers.map(({ ref, kind, label }) => (
              <button
                key={kind}
                type="button"
                onClick={() => ref.current?.click()}
                disabled={disabled}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg border border-border-subtle bg-surface-raised px-4 py-2.5 text-sm font-medium text-content-primary hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50"
              >
                <ArrowUpTrayIcon className="h-4 w-4" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
        ))
      )}
    </>
  )
}
