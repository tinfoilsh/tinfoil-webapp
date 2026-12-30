import { GenUIToolCallRenderer } from '@/components/chat/genui/GenUIToolCallRenderer'
import type { RenderStockArgs } from '@/components/chat/genui/widget-args'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

function renderStock(args: RenderStockArgs) {
  return render(
    <GenUIToolCallRenderer
      isStreaming={false}
      toolCalls={[
        {
          id: 'stock-1',
          name: 'render_stock',
          arguments: JSON.stringify(args),
        },
      ]}
    />,
  )
}

describe('render_stock', () => {
  it('renders full stock quote, metrics, range bars, and interactive price graph', () => {
    renderStock({
      symbol: 'nvda',
      name: 'NVIDIA Corporation',
      exchange: 'NASDAQ',
      currency: 'USD',
      price: 140.25,
      change: 3.15,
      changePercent: 2.3,
      marketState: 'open',
      range: '1D',
      updatedAt: 'Dec 27, 2:15 PM EST',
      previousClose: 137.1,
      open: 137.8,
      dayLow: 137.4,
      dayHigh: 141.0,
      fiftyTwoWeekLow: 75.61,
      fiftyTwoWeekHigh: 152.89,
      volume: '42.8M',
      marketCap: '$3.42T',
      peRatio: 54.2,
      points: [
        { label: '9:30 AM', price: 137.8 },
        { label: '12:00 PM', price: 139.5 },
        { label: '2:15 PM', price: 140.25 },
      ],
    })

    expect(
      screen.getByRole('region', { name: 'NVDA stock quote' }),
    ).toBeInTheDocument()
    expect(screen.getByText('NVDA')).toBeInTheDocument()
    expect(screen.getByText('NVIDIA Corporation')).toBeInTheDocument()
    expect(screen.getByText('NASDAQ')).toBeInTheDocument()
    expect(screen.getByText('Market open')).toBeInTheDocument()
    expect(screen.getByTestId('stock-price')).toHaveTextContent('$140.25')
    expect(screen.getByText('+3.15')).toBeInTheDocument()
    expect(screen.getByText('+2.30%')).toBeInTheDocument()
    expect(screen.getByText('Day range')).toBeInTheDocument()
    expect(screen.getByText('52-week range')).toBeInTheDocument()
    expect(screen.getByText('42.8M')).toBeInTheDocument()
    expect(screen.getByText('$3.42T')).toBeInTheDocument()
    expect(screen.getByText('54.20')).toBeInTheDocument()

    const chart = screen.getByRole('img', { name: 'NVDA price history chart' })
    expect(chart).toBeInTheDocument()

    // Keyboard scrubbing updates the displayed price and label, and Escape resets it.
    fireEvent.keyDown(chart, { key: 'ArrowLeft' })
    expect(screen.getByTestId('stock-hover-label')).toHaveTextContent('2:15 PM')
    fireEvent.keyDown(chart, { key: 'ArrowLeft' })
    expect(screen.getByTestId('stock-hover-label')).toHaveTextContent(
      '12:00 PM',
    )
    expect(screen.getByTestId('stock-price')).toHaveTextContent('$139.50')
    fireEvent.keyDown(chart, { key: 'Escape' })
    expect(screen.queryByTestId('stock-hover-label')).not.toBeInTheDocument()
    expect(screen.getByTestId('stock-price')).toHaveTextContent('$140.25')
  })

  it('formats negative changes and omits graph when points are not provided', () => {
    renderStock({
      symbol: 'AAPL',
      price: 221.4,
      change: -4.6,
      changePercent: -2.04,
      marketState: 'closed',
    })

    expect(screen.getByTestId('stock-price')).toHaveTextContent('$221.40')
    expect(screen.getByText('-4.60')).toBeInTheDocument()
    expect(screen.getByText('-2.04%')).toBeInTheDocument()
    expect(screen.getByText('Market closed')).toBeInTheDocument()
    expect(
      screen.queryByRole('img', { name: 'AAPL price history chart' }),
    ).not.toBeInTheDocument()
  })
})
