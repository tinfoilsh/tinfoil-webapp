import {
  useId,
  useMemo,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'

export interface StockPoint {
  label: string
  price: number
}

export interface StockCardProps {
  symbol: string
  name?: string
  exchange?: string
  currency?: string
  price: number
  change?: number
  changePercent?: number
  marketState?: 'open' | 'closed' | 'pre' | 'post'
  range?: string
  updatedAt?: string
  previousClose?: number
  open?: number
  dayHigh?: number
  dayLow?: number
  fiftyTwoWeekHigh?: number
  fiftyTwoWeekLow?: number
  volume?: string
  marketCap?: string
  peRatio?: number
  points?: StockPoint[]
}

const DEFAULT_CURRENCY = 'USD'
const NUMERAL_FONT_FAMILY =
  'ui-rounded, "SF Pro Rounded", system-ui, -apple-system, sans-serif'

const CHART_WIDTH = 520
const CHART_HEIGHT = 160
const CHART_PAD_X = 6
const CHART_PAD_TOP = 14
const CHART_PAD_BOTTOM = 10
const MIN_CHART_POINTS = 2
const DOMAIN_PADDING_RATIO = 0.08
const FLAT_DOMAIN_FALLBACK = 1
const FULL_PERCENT = 100
const SMALL_PRICE_THRESHOLD = 1
const SMALL_PRICE_MAX_DECIMALS = 4
const STANDARD_PRICE_DECIMALS = 2
const PERCENT_DECIMALS = 2
const RATIO_DECIMALS = 2

const MARKET_STATE_LABELS: Record<
  NonNullable<StockCardProps['marketState']>,
  string
> = {
  open: 'Market open',
  closed: 'Market closed',
  pre: 'Pre-market',
  post: 'After-hours',
}

function formatMoney(value: number, currency: string): string {
  const abs = Math.abs(value)
  const decimals =
    abs > 0 && abs < SMALL_PRICE_THRESHOLD
      ? SMALL_PRICE_MAX_DECIMALS
      : STANDARD_PRICE_DECIMALS
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      minimumFractionDigits: STANDARD_PRICE_DECIMALS,
      maximumFractionDigits: decimals,
    }).format(value)
  } catch {
    return `${currency} ${value.toFixed(decimals)}`
  }
}

function formatSignedNumber(value: number): string {
  const abs = Math.abs(value)
  const decimals =
    abs > 0 && abs < SMALL_PRICE_THRESHOLD
      ? SMALL_PRICE_MAX_DECIMALS
      : STANDARD_PRICE_DECIMALS
  const prefix = value > 0 ? '+' : value < 0 ? '-' : ''
  return `${prefix}${abs.toFixed(decimals)}`
}

function formatSignedPercent(value: number): string {
  const prefix = value > 0 ? '+' : value < 0 ? '-' : ''
  return `${prefix}${Math.abs(value).toFixed(PERCENT_DECIMALS)}%`
}

function computeDirection(
  change: number | undefined,
  changePercent: number | undefined,
  points: StockPoint[] | undefined,
): 'up' | 'down' | 'flat' {
  const reference =
    change ??
    changePercent ??
    (points && points.length >= MIN_CHART_POINTS
      ? points[points.length - 1].price - points[0].price
      : 0)
  if (reference > 0) return 'up'
  if (reference < 0) return 'down'
  return 'flat'
}

function clampPosition(value: number, low: number, high: number): number {
  const span = high - low
  if (span <= 0) return FULL_PERCENT / 2
  const raw = ((value - low) / span) * FULL_PERCENT
  return Math.max(0, Math.min(FULL_PERCENT, raw))
}

interface ChartGeometry {
  coords: Array<{ x: number; y: number; point: StockPoint }>
  linePath: string
  areaPath: string
  minPrice: number
  maxPrice: number
  baselineY: number | undefined
}

function buildChartGeometry(
  points: StockPoint[],
  previousClose: number | undefined,
): ChartGeometry {
  const prices = points.map((p) => p.price)
  const rawMin = Math.min(...prices)
  const rawMax = Math.max(...prices)
  const includeBaseline =
    previousClose !== undefined &&
    previousClose >= rawMin - (rawMax - rawMin || FLAT_DOMAIN_FALLBACK) &&
    previousClose <= rawMax + (rawMax - rawMin || FLAT_DOMAIN_FALLBACK)
  const domainMin = includeBaseline ? Math.min(rawMin, previousClose!) : rawMin
  const domainMax = includeBaseline ? Math.max(rawMax, previousClose!) : rawMax
  const rawSpan = domainMax - domainMin
  const padding =
    rawSpan > 0 ? rawSpan * DOMAIN_PADDING_RATIO : FLAT_DOMAIN_FALLBACK
  const minVal = domainMin - padding
  const maxVal = domainMax + padding
  const span = maxVal - minVal

  const innerWidth = CHART_WIDTH - CHART_PAD_X * 2
  const innerHeight = CHART_HEIGHT - CHART_PAD_TOP - CHART_PAD_BOTTOM
  const toY = (price: number) =>
    CHART_PAD_TOP + (1 - (price - minVal) / span) * innerHeight

  const coords = points.map((point, index) => {
    const x =
      CHART_PAD_X + (index / Math.max(1, points.length - 1)) * innerWidth
    return { x, y: toY(point.price), point }
  })

  const linePath = coords
    .map(
      ({ x, y }, index) =>
        `${index === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`,
    )
    .join(' ')
  const bottomY = CHART_HEIGHT - CHART_PAD_BOTTOM
  const first = coords[0]
  const last = coords[coords.length - 1]
  const areaPath = `${linePath} L${last.x.toFixed(1)},${bottomY.toFixed(1)} L${first.x.toFixed(1)},${bottomY.toFixed(1)} Z`

  return {
    coords,
    linePath,
    areaPath,
    minPrice: rawMin,
    maxPrice: rawMax,
    baselineY: includeBaseline ? toY(previousClose!) : undefined,
  }
}

function RangeBar({
  label,
  low,
  high,
  current,
  currency,
}: {
  label: string
  low: number
  high: number
  current: number
  currency: string
}) {
  const position = clampPosition(current, low, high)
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between text-[11px] text-content-muted">
        <span>{label}</span>
        <span className="tabular-nums">
          {formatMoney(low, currency)} – {formatMoney(high, currency)}
        </span>
      </div>
      <div className="relative h-1.5 w-full rounded-full bg-surface-muted">
        <div
          className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-highlight ring-2 ring-surface-raised"
          style={{ left: `${position}%` }}
        />
      </div>
    </div>
  )
}

export function StockCard(props: StockCardProps) {
  const {
    symbol,
    name,
    exchange,
    currency = DEFAULT_CURRENCY,
    price,
    change,
    changePercent,
    marketState,
    range,
    updatedAt,
    previousClose,
    open,
    dayHigh,
    dayLow,
    fiftyTwoWeekHigh,
    fiftyTwoWeekLow,
    volume,
    marketCap,
    peRatio,
    points,
  } = props

  const gradientId = useId()
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null)

  const hasChart = (points?.length ?? 0) >= MIN_CHART_POINTS
  const geometry = useMemo(
    () => (hasChart ? buildChartGeometry(points!, previousClose) : null),
    [hasChart, points, previousClose],
  )

  const hovered =
    hoveredIndex !== null && geometry ? geometry.coords[hoveredIndex] : null

  const activePrice = hovered ? hovered.point.price : price
  const referenceBaseline =
    hovered && points?.length ? (previousClose ?? points[0].price) : undefined
  const activeChange = hovered
    ? referenceBaseline !== undefined
      ? hovered.point.price - referenceBaseline
      : undefined
    : change
  const activeChangePercent = hovered
    ? referenceBaseline && referenceBaseline !== 0
      ? ((hovered.point.price - referenceBaseline) / referenceBaseline) *
        FULL_PERCENT
      : undefined
    : changePercent

  const direction = computeDirection(activeChange, activeChangePercent, points)
  const strokeColor =
    direction === 'up'
      ? '#10b981'
      : direction === 'down'
        ? '#f43f5e'
        : '#64748b'
  const deltaTextClass =
    direction === 'up'
      ? 'text-emerald-600 dark:text-emerald-400'
      : direction === 'down'
        ? 'text-rose-600 dark:text-rose-400'
        : 'text-content-muted'
  const deltaBadgeClass =
    direction === 'up'
      ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
      : direction === 'down'
        ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
        : 'bg-surface-muted text-content-muted'

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (!geometry || geometry.coords.length === 0) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width <= 0) return
    const ratio = Math.max(
      0,
      Math.min(1, (event.clientX - rect.left) / rect.width),
    )
    const index = Math.round(ratio * (geometry.coords.length - 1))
    setHoveredIndex(index)
  }

  const handleKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (!geometry || geometry.coords.length === 0) return
    const lastIndex = geometry.coords.length - 1
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      setHoveredIndex((prev) =>
        prev === null ? lastIndex : Math.min(lastIndex, prev + 1),
      )
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      setHoveredIndex((prev) =>
        prev === null ? lastIndex : Math.max(0, prev - 1),
      )
    } else if (event.key === 'Escape') {
      setHoveredIndex(null)
    }
  }

  const stats: Array<{ label: string; value: string }> = []
  if (open !== undefined)
    stats.push({ label: 'Open', value: formatMoney(open, currency) })
  if (previousClose !== undefined)
    stats.push({
      label: 'Prev close',
      value: formatMoney(previousClose, currency),
    })
  if (dayHigh !== undefined && dayLow === undefined)
    stats.push({ label: 'High', value: formatMoney(dayHigh, currency) })
  if (dayLow !== undefined && dayHigh === undefined)
    stats.push({ label: 'Low', value: formatMoney(dayLow, currency) })
  if (volume) stats.push({ label: 'Volume', value: volume })
  if (marketCap) stats.push({ label: 'Mkt cap', value: marketCap })
  if (peRatio !== undefined)
    stats.push({ label: 'P/E', value: peRatio.toFixed(RATIO_DECIMALS) })

  const hasDayRange = dayLow !== undefined && dayHigh !== undefined
  const has52WeekRange =
    fiftyTwoWeekLow !== undefined && fiftyTwoWeekHigh !== undefined

  return (
    <div
      className="my-3 w-full overflow-hidden rounded-xl border border-border-subtle bg-surface-raised p-4 shadow-sm"
      role="region"
      aria-label={`${symbol.toUpperCase()} stock quote`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-base font-bold tracking-tight text-content-primary">
              {symbol.toUpperCase()}
            </span>
            {exchange && (
              <span className="rounded bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-content-muted">
                {exchange}
              </span>
            )}
            {marketState && (
              <span className="inline-flex items-center gap-1 text-[11px] text-content-muted">
                <span
                  className={
                    marketState === 'open'
                      ? 'h-1.5 w-1.5 rounded-full bg-emerald-500'
                      : 'h-1.5 w-1.5 rounded-full bg-content-muted/50'
                  }
                />
                {MARKET_STATE_LABELS[marketState]}
              </span>
            )}
          </div>
          {name && (
            <p className="mt-0.5 truncate text-xs text-content-muted">{name}</p>
          )}
        </div>
        {range && (
          <span className="rounded-md border border-border-subtle bg-surface-canvas px-2 py-0.5 text-xs font-medium text-content-secondary">
            {range}
          </span>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span
          className="text-3xl font-semibold tabular-nums tracking-tight text-content-primary"
          style={{ fontFamily: NUMERAL_FONT_FAMILY }}
          data-testid="stock-price"
        >
          {formatMoney(activePrice, currency)}
        </span>
        {(activeChange !== undefined || activeChangePercent !== undefined) && (
          <div className="flex items-center gap-1.5 text-sm font-medium tabular-nums">
            {activeChange !== undefined && (
              <span className={deltaTextClass}>
                {formatSignedNumber(activeChange)}
              </span>
            )}
            {activeChangePercent !== undefined && (
              <span
                className={`rounded-md px-1.5 py-0.5 text-xs font-semibold ${deltaBadgeClass}`}
              >
                {formatSignedPercent(activeChangePercent)}
              </span>
            )}
          </div>
        )}
        {hovered && (
          <span
            className="text-xs text-content-muted"
            data-testid="stock-hover-label"
          >
            {hovered.point.label}
          </span>
        )}
      </div>

      {geometry && (
        <div className="mt-3">
          <div className="flex items-center justify-between text-[11px] tabular-nums text-content-muted">
            <span>High {formatMoney(geometry.maxPrice, currency)}</span>
            <span>Low {formatMoney(geometry.minPrice, currency)}</span>
          </div>
          <svg
            viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
            className="mt-1 h-40 w-full cursor-crosshair select-none overflow-visible focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            role="img"
            tabIndex={0}
            aria-label={`${symbol.toUpperCase()} price history chart`}
            onPointerMove={handlePointerMove}
            onPointerLeave={() => setHoveredIndex(null)}
            onKeyDown={handleKeyDown}
          >
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={strokeColor} stopOpacity="0.22" />
                <stop offset="100%" stopColor={strokeColor} stopOpacity="0" />
              </linearGradient>
            </defs>
            {geometry.baselineY !== undefined && (
              <line
                x1={CHART_PAD_X}
                x2={CHART_WIDTH - CHART_PAD_X}
                y1={geometry.baselineY}
                y2={geometry.baselineY}
                stroke="currentColor"
                strokeOpacity="0.25"
                strokeDasharray="4 4"
                strokeWidth="1"
              />
            )}
            <path d={geometry.areaPath} fill={`url(#${gradientId})`} />
            <path
              d={geometry.linePath}
              fill="none"
              stroke={strokeColor}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {hovered && (
              <>
                <line
                  x1={hovered.x}
                  x2={hovered.x}
                  y1={CHART_PAD_TOP}
                  y2={CHART_HEIGHT - CHART_PAD_BOTTOM}
                  stroke={strokeColor}
                  strokeOpacity="0.45"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
                <circle
                  cx={hovered.x}
                  cy={hovered.y}
                  r="4.5"
                  fill={strokeColor}
                  stroke="hsl(var(--surface-raised))"
                  strokeWidth="2"
                />
              </>
            )}
          </svg>
          <div className="mt-1 flex items-center justify-between text-[11px] text-content-muted">
            <span className="truncate">{points![0].label}</span>
            <span className="truncate">
              {points![points!.length - 1].label}
            </span>
          </div>
        </div>
      )}

      {(hasDayRange || has52WeekRange) && (
        <div className="mt-3 grid gap-2.5 border-t border-border-subtle pt-3 sm:grid-cols-2">
          {hasDayRange && (
            <RangeBar
              label="Day range"
              low={dayLow!}
              high={dayHigh!}
              current={price}
              currency={currency}
            />
          )}
          {has52WeekRange && (
            <RangeBar
              label="52-week range"
              low={fiftyTwoWeekLow!}
              high={fiftyTwoWeekHigh!}
              current={price}
              currency={currency}
            />
          )}
        </div>
      )}

      {stats.length > 0 && (
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-border-subtle pt-3 sm:grid-cols-3">
          {stats.map((stat) => (
            <div key={stat.label} className="min-w-0">
              <dt className="text-[11px] text-content-muted">{stat.label}</dt>
              <dd className="truncate text-xs font-medium tabular-nums text-content-primary">
                {stat.value}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {updatedAt && (
        <p className="mt-3 text-[11px] text-content-muted">{updatedAt}</p>
      )}
    </div>
  )
}
