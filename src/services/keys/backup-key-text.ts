/**
 * The key a backup file holds between its BEGIN and END lines, as the app
 * writes it, or null where it holds none.
 */
export function extractKeyFromPEM(pemContent: string): string | null {
  const lines = pemContent.split('\n')
  const startIndex = lines.findIndex((line) =>
    line.includes('BEGIN TINFOIL CHAT ENCRYPTION KEY'),
  )
  const endIndex = lines.findIndex((line) =>
    line.includes('END TINFOIL CHAT ENCRYPTION KEY'),
  )

  if (startIndex !== -1 && endIndex !== -1 && startIndex < endIndex) {
    const keyLines = lines.slice(startIndex + 1, endIndex)
    const keyContent = keyLines.join('').trim()
    return keyContent ? `key_${keyContent}` : null
  }

  return null
}

/**
 * The key `text` holds: a backup file's contents, or the key itself as it
 * is typed, pasted or scanned.
 */
export function backupKeyFromText(text: string): string {
  return extractKeyFromPEM(text) ?? text.trim()
}
