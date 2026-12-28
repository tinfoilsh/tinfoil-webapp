import { StockCard } from '@tinfoil/chat-ui/stock-card'
import { defineGenUIWidget } from '../types'
import type { RenderStockArgs } from '../widget-args'

export const widget = defineGenUIWidget({
  name: 'render_stock',
  render: (args: RenderStockArgs) => <StockCard {...args} />,
})
