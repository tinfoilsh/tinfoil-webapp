import {
  parseTable,
  tableDelimiter,
} from '@/components/chat/renderers/components/TablePreview'
import type { Attachment } from '@/components/chat/types'
import { expect, it } from 'vitest'

const file = (fileName: string, mimeType?: string) =>
  ({ id: 'att', type: 'document', fileName, mimeType }) as Attachment

it('reads a table by its type, whatever parameters the type has', () => {
  expect(tableDelimiter(file('export', 'text/csv; charset=utf-8'))).toBe(',')
  expect(
    tableDelimiter(file('export', 'Text/Tab-Separated-Values;charset=utf-8')),
  ).toBe('\t')
  expect(tableDelimiter(file('export', 'text/plain; charset=utf-8'))).toBe(null)
})

it('keeps a last row of empty fields, and drops the blank lines after it', () => {
  expect(parseTable('a,b\n1,2\n,\n\n\n', ',')).toEqual({
    header: ['a', 'b'],
    rows: [
      ['1', '2'],
      ['', ''],
    ],
  })
})
