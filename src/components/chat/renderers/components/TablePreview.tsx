import {
  TfBoxCheckmark,
  TfDocumentPlus,
  TfDownload,
} from '@tinfoilsh/tinfoil-icons'
import { PiSpinner } from 'react-icons/pi'
import type { Attachment } from '../../types'

const PREVIEW_ROWS = 8
const PREVIEW_COLUMNS = 6
// A table this long is not read whole for a preview; its file shows as a
// chip instead.
const MAX_TABLE_TEXT_LENGTH = 2_000_000

export type Table = { header: string[]; rows: string[][] }

const plural = (count: number, noun: string) =>
  `${count} more ${noun}${count === 1 ? '' : 's'}`

// The delimiter of a file a reply's table previews: a CSV's comma or a
// TSV's tab, by its name or type. Any other file has none.
export function tableDelimiter(attachment: Attachment): ',' | '\t' | null {
  const name = attachment.fileName.toLowerCase()
  // A type's parameters, as `; charset=utf-8`, do not change the table.
  const type = attachment.mimeType?.split(';')[0].trim().toLowerCase()
  if (name.endsWith('.csv') || type === 'text/csv') return ','
  if (name.endsWith('.tsv') || type === 'text/tab-separated-values') return '\t'
  return null
}

// A CSV's or TSV's rows, quoted fields included, or null for text that is
// not plainly a table: an unclosed or stray quote, rows of different
// widths, a single column, or no row below the header.
export function parseTable(text: string, delimiter: string): Table | null {
  if (text.length > MAX_TABLE_TEXT_LENGTH) return null
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let fieldStart = true
  const endField = () => {
    row.push(field)
    field = ''
    fieldStart = true
  }
  const endRow = () => {
    endField()
    rows.push(row)
    row = []
  }
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char !== '"') field += char
      else if (text[i + 1] === '"') {
        field += '"'
        i++
      } else {
        quoted = false
        const next = text[i + 1]
        if (
          next !== undefined &&
          next !== delimiter &&
          next !== '\n' &&
          next !== '\r'
        )
          return null
      }
    } else if (char === '"') {
      if (!fieldStart) return null
      quoted = true
      fieldStart = false
    } else if (char === delimiter) endField()
    else if (char === '\n') endRow()
    else if (char === '\r') {
      if (text[i + 1] !== '\n') return null
    } else {
      field += char
      fieldStart = false
    }
  }
  if (quoted) return null
  if (field !== '' || row.length) endRow()
  // Blank lines at the end, each a single empty field, are no rows; a row of
  // empty fields is one.
  const isBlankLine = (cells: string[]) => cells.length === 1 && !cells[0]
  while (rows.length && isBlankLine(rows.at(-1)!)) rows.pop()
  const [header, ...body] = rows
  if (!header || header.length < 2 || !body.length) return null
  if (!header.some((cell) => cell.trim())) return null
  if (body.some((cells) => cells.length !== header.length)) return null
  return { header, rows: body }
}

// A reply's CSV or TSV, as its first rows and columns, with its download.
export function TablePreview({
  attachment,
  table,
  onDownload,
  downloading,
  onPromote,
  promoting,
  promoteError,
}: {
  attachment: Attachment
  table: Table
  onDownload?: () => void
  downloading: 'loading' | 'failed' | null
  onPromote?: () => void
  promoting?: 'loading' | 'saved' | 'failed' | null
  promoteError?: string
}) {
  const columns = table.header.slice(0, PREVIEW_COLUMNS)
  const rows = table.rows.slice(0, PREVIEW_ROWS)
  const moreRows = table.rows.length - rows.length
  const moreColumns = table.header.length - columns.length
  const more = [
    moreRows > 0 && plural(moreRows, 'row'),
    moreColumns > 0 && plural(moreColumns, 'column'),
  ].filter(Boolean)

  return (
    <figure className="w-full overflow-hidden rounded-xl border border-border-subtle bg-surface-card">
      <figcaption className="flex items-center gap-3 border-b border-border-subtle py-1.5 pl-3 pr-1.5">
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-content-primary">
          {attachment.fileName}
        </span>
        {onPromote && (
          <button
            type="button"
            onClick={onPromote}
            disabled={promoting === 'loading' || promoting === 'saved'}
            aria-label={
              promoting === 'saved'
                ? `Added ${attachment.fileName} to project files`
                : `Add ${attachment.fileName} to project files`
            }
            aria-busy={promoting === 'loading' || undefined}
            className={
              promoting === 'saved'
                ? 'flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm text-highlight transition-colors disabled:opacity-60'
                : 'flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm text-content-secondary transition-colors hover:bg-surface-chat hover:text-content-primary disabled:opacity-60'
            }
          >
            {promoting === 'loading' ? (
              <PiSpinner className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : promoting === 'saved' ? (
              <TfBoxCheckmark className="h-4 w-4" aria-hidden="true" />
            ) : (
              <TfDocumentPlus className="h-4 w-4" aria-hidden="true" />
            )}
            {promoting === 'saved' ? 'Added' : 'Add to project'}
          </button>
        )}
        {onDownload && (
          <button
            type="button"
            onClick={onDownload}
            aria-label={`Download ${attachment.fileName}`}
            aria-busy={downloading === 'loading' || undefined}
            className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm text-content-secondary transition-colors hover:bg-surface-chat hover:text-content-primary"
          >
            {downloading === 'loading' ? (
              <PiSpinner className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <TfDownload className="h-4 w-4" aria-hidden="true" />
            )}
            Download
          </button>
        )}
      </figcaption>
      <div
        tabIndex={0}
        role="region"
        aria-label={`Preview of ${attachment.fileName}`}
        className="overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-border-subtle bg-surface-chat-background">
              {columns.map((cell, i) => (
                <th
                  key={i}
                  scope="col"
                  className="max-w-[14rem] truncate whitespace-nowrap px-3 py-2 font-medium text-content-primary"
                >
                  {cell}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((cells, r) => (
              <tr
                key={r}
                className="border-b border-border-subtle last:border-b-0"
              >
                {cells.slice(0, PREVIEW_COLUMNS).map((cell, c) => (
                  <td
                    key={c}
                    className="max-w-[14rem] truncate whitespace-nowrap px-3 py-1.5 tabular-nums text-content-secondary"
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {more.length > 0 && (
        <p className="border-t border-border-subtle px-3 py-1.5 text-xs text-content-muted">
          +{more.join(', ')}
        </p>
      )}
      {downloading === 'failed' && (
        <p
          role="alert"
          className="border-t border-border-subtle px-3 py-1.5 text-xs text-content-muted"
        >
          The file could not be downloaded.
        </p>
      )}
      {promoting === 'failed' && promoteError && (
        <p
          role="alert"
          className="border-t border-border-subtle px-3 py-1.5 text-xs text-content-muted"
        >
          {promoteError}
        </p>
      )}
    </figure>
  )
}
