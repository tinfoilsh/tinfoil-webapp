import type { ImportFailureReason } from './archives'
import { ERROR_CODES } from './protocol'
import { HarnessError } from './sse'

/** Which user flow drove the enclave import job; picks matching wording. */
export type ImportSurface = 'chat_import' | 'backup_restore'

const IMPORT_FAILURE_COPY: Record<
  ImportSurface,
  Record<ImportFailureReason, string>
> = {
  chat_import: {
    timeout:
      'The import ran out of time before finishing. Chats already imported were kept; run the import again to continue with the rest.',
    invalid_archive:
      'The file could not be read as a supported chat export. Select the ZIP file you downloaded, without unzipping or changing it, or the conversations JSON files from inside it.',
    limit_exceeded:
      'The export is larger than the import limits allow. Try splitting it into smaller exports.',
    key_mismatch:
      'The encryption key used for the import no longer matches the key on your account. Nothing was written; try the import again.',
    internal:
      'Something went wrong on our side while processing the import. Please try again.',
  },
  backup_restore: {
    timeout:
      'The restore ran out of time before finishing. Cloud items already restored were kept; reselect the archive to continue with the rest.',
    invalid_archive:
      'The file could not be read as a Tinfoil export or backup. Select the original ZIP or JSON file and try again.',
    limit_exceeded:
      'The file is larger than the import limits allow. Try a smaller export or backup.',
    key_mismatch:
      'The encryption key used for the restore no longer matches the key on your account. Nothing was written; try the restore again.',
    internal:
      'Something went wrong on our side while importing the file. Please try again.',
  },
}

// Chat-import copy for the archive checks where the user needs to do
// something other than what the reason's copy says. Every entry refines
// invalid_archive.
const INVALID_ARCHIVE_DETAIL_COPY: Record<string, string> = {
  corrupt_zip:
    'The ZIP file is incomplete or damaged, which usually means the download was interrupted. Download the export again and upload the new file.',
  unsupported_compression:
    'The ZIP file was compressed again with a method Tinfoil cannot read. Upload the original ZIP file you downloaded, or the conversations JSON files from inside it.',
  missing_conversations:
    'The ZIP file does not contain any conversations. Make sure you selected the chat export itself, or select the conversations JSON files from inside it.',
  invalid_json:
    'This file is not a chat export. Select the ZIP file you downloaded, or the conversations JSON files from inside it.',
  unexpected_json:
    'This file is from the export but does not contain conversations. Select the conversations JSON files, such as conversations.json or conversations-000.json, not files like user.json.',
}

// Copy for the chat service's refusals of an import, export, or restore.
const ARCHIVE_ERROR_COPY: Record<string, string> = {
  [ERROR_CODES.archiveTooLarge]:
    'This archive is too large for the chat service to process.',
  [ERROR_CODES.tempSpaceBusy]:
    'The chat service is busy with other archives. Try again shortly.',
  [ERROR_CODES.projectsRequireCloud]:
    'This file includes projects, which are kept in the cloud. Turn on cloud sync, then try again.',
  [ERROR_CODES.importInvalid]:
    'This file could not be read. Select a Tinfoil backup or a ChatGPT, Claude, or Tinfoil export as you downloaded it.',
  [ERROR_CODES.importTooLarge]:
    'This file is larger than the import limits allow. Try a smaller export or backup.',
  [ERROR_CODES.payloadTooLarge]:
    'This is more than the chat service accepts. Remove some large images or documents, or choose a smaller file, then try again.',
  [ERROR_CODES.subscriptionRequired]:
    'Importing chats and restoring backups requires Premium.',
}

/**
 * User-facing explanation for an error the chat service refused an import,
 * export, or restore with, or undefined when the error has no copy of its
 * own.
 */
export function describeArchiveError(error: unknown): string | undefined {
  if (
    error instanceof HarnessError &&
    Object.hasOwn(ARCHIVE_ERROR_COPY, error.code)
  )
    return ARCHIVE_ERROR_COPY[error.code]
}

/**
 * User-facing explanation for a failed import job. Falls back to the
 * generic message for reasons this build does not know about so a
 * newer enclave never produces an empty explanation.
 */
export function describeImportFailure(
  reason: string | undefined,
  surface: ImportSurface = 'chat_import',
  detail?: string,
): string {
  if (
    surface === 'chat_import' &&
    reason === 'invalid_archive' &&
    detail &&
    Object.hasOwn(INVALID_ARCHIVE_DETAIL_COPY, detail)
  )
    return INVALID_ARCHIVE_DETAIL_COPY[detail]
  const copy = IMPORT_FAILURE_COPY[surface]
  if (reason && Object.hasOwn(copy, reason))
    return copy[reason as ImportFailureReason]
  return copy.internal
}
