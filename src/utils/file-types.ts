/**
 * File type detection for attachment previews.
 */
import type { Attachment } from '@/components/chat/types'

const GIF_EXTENSION = '.gif'
const PDF_EXTENSION = '.pdf'
const PDF_MIME_TYPE = 'application/pdf'

export const isPdfFile = (file: File) =>
  file.type === PDF_MIME_TYPE || file.name.toLowerCase().endsWith(PDF_EXTENSION)

// A resized image in a device chat keeps the picked name and the JPEG copy's type.
export const pickedAsGif = (attachment: Attachment) =>
  attachment.type === 'image' &&
  attachment.fileName.toLowerCase().endsWith(GIF_EXTENSION)

// Financial data extensions that can be read as plain text
const FINANCIAL_EXTENSIONS = [
  '.qfx',
  '.qif',
  '.ofx',
  '.ifs',
  '.qbo',
  '.qbx',
  '.bai',
  '.bai2',
  '.mt940',
  '.sta',
  '.tsv',
  '.ics',
  '.vcf',
]

// Plain text / code extensions that can be read directly in the browser
const PLAIN_TEXT_EXTENSIONS = [
  '.txt',
  '.md',
  '.py',
  '.js',
  '.jsx',
  '.ts',
  '.tsx',
  '.css',
  '.json',
  '.xml',
  '.yaml',
  '.yml',
  '.toml',
  '.sh',
  '.bash',
  '.rb',
  '.java',
  '.cpp',
  '.c',
  '.h',
  '.hpp',
  '.go',
  '.rs',
  '.swift',
  '.kt',
  '.kts',
  '.r',
  '.sql',
  '.lua',
  '.pl',
  '.php',
  '.cs',
  '.csx',
  '.vb',
  '.fs',
  '.fsx',
  '.scala',
  '.dart',
  '.ex',
  '.exs',
  '.erl',
  '.hs',
  '.ml',
  '.mli',
  '.clj',
  '.cljs',
  '.groovy',
  '.gradle',
  '.m',
  '.mm',
  '.zig',
  '.nim',
  '.jl',
  '.ps1',
  '.psm1',
  '.bat',
  '.cmd',
  '.asm',
  '.s',
  '.proto',
  '.graphql',
  '.gql',
  '.tf',
  '.tfvars',
  '.dockerfile',
  '.makefile',
  '.cmake',
  '.tex',
  '.bib',
  '.svg',
  '.properties',
  '.lock',
  '.diff',
  '.patch',
  '.env',
  '.ini',
  '.cfg',
  '.conf',
  '.log',
  '.rtf',
  ...FINANCIAL_EXTENSIONS,
]

export function isPlainTextFile(filename: string): boolean {
  const lowerFilename = filename.toLowerCase()
  return PLAIN_TEXT_EXTENSIONS.some((ext) => lowerFilename.endsWith(ext))
}
