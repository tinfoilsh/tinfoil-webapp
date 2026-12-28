import { STOCK_WIDGET } from '@tinfoil/chat-client/protocol'
import type { TimelineBlock } from '@tinfoil/chat-client/types'
import type { StockCardProps } from '@tinfoil/chat-ui/stock-card'
import { z } from 'zod'

const MAX_SYMBOL_CHARS = 20
const MAX_NAME_CHARS = 120
const MAX_LABEL_CHARS = 40
const MAX_UPDATED_CHARS = 80
const MAX_CURRENCY_CHARS = 10
const MAX_RANGE_CHARS = 20
const MIN_POINTS = 2
const MAX_POINTS = 200

const stockSchema: z.ZodType<StockCardProps> = z.object({
  symbol: z.string().min(1).max(MAX_SYMBOL_CHARS),
  name: z.string().max(MAX_NAME_CHARS).optional(),
  exchange: z.string().max(MAX_LABEL_CHARS).optional(),
  currency: z.string().max(MAX_CURRENCY_CHARS).optional(),
  price: z.number(),
  change: z.number().optional(),
  changePercent: z.number().optional(),
  marketState: z.enum(['open', 'closed', 'pre', 'post']).optional(),
  range: z.string().max(MAX_RANGE_CHARS).optional(),
  updatedAt: z.string().max(MAX_UPDATED_CHARS).optional(),
  previousClose: z.number().optional(),
  open: z.number().optional(),
  dayHigh: z.number().optional(),
  dayLow: z.number().optional(),
  fiftyTwoWeekHigh: z.number().optional(),
  fiftyTwoWeekLow: z.number().optional(),
  volume: z.string().max(MAX_LABEL_CHARS).optional(),
  marketCap: z.string().max(MAX_LABEL_CHARS).optional(),
  peRatio: z.number().optional(),
  points: z
    .array(
      z.object({
        label: z.string().min(1).max(MAX_LABEL_CHARS),
        price: z.number(),
      }),
    )
    .min(MIN_POINTS)
    .max(MAX_POINTS)
    .optional(),
})

export const isStockCall = (block: TimelineBlock) =>
  block.type === 'tool_call' && block.name === STOCK_WIDGET

export function stockOf(block: TimelineBlock): StockCardProps | undefined {
  if (!isStockCall(block) || block.invalidArguments) return undefined
  try {
    return stockSchema.safeParse(JSON.parse(block.arguments ?? '')).data
  } catch {
    return undefined
  }
}
