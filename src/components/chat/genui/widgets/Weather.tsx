import { Card } from '@/components/ui/card'
import type { IconType } from 'react-icons'
import {
  PiCloud,
  PiCloudFog,
  PiCloudLightning,
  PiCloudMoon,
  PiCloudRain,
  PiCloudSnow,
  PiCloudSun,
  PiDrop,
  PiMoon,
  PiSun,
  PiThermometer,
  PiUmbrella,
  PiWind,
} from 'react-icons/pi'
import { defineGenUIWidget } from '../types'
import type { RenderWeatherArgs } from '../widget-args'

type WeatherProps = RenderWeatherArgs
type Unit = WeatherProps['unit']
type Condition = WeatherProps['current']['icon']
type Hour = NonNullable<WeatherProps['hourly']>[number]
type Day = NonNullable<WeatherProps['daily']>[number]

interface ConditionIcon {
  day: IconType
  night: IconType
  label: string
}

// Phosphor icons stand in until Tinfoil's icon set has weather icons.
const CONDITION_ICONS: Record<Condition, ConditionIcon> = {
  clear: { day: PiSun, night: PiMoon, label: 'Clear' },
  partly_cloudy: {
    day: PiCloudSun,
    night: PiCloudMoon,
    label: 'Partly cloudy',
  },
  cloudy: { day: PiCloud, night: PiCloud, label: 'Cloudy' },
  rain: { day: PiCloudRain, night: PiCloudRain, label: 'Rain' },
  drizzle: { day: PiCloudRain, night: PiCloudRain, label: 'Drizzle' },
  thunderstorm: {
    day: PiCloudLightning,
    night: PiCloudLightning,
    label: 'Thunderstorms',
  },
  snow: { day: PiCloudSnow, night: PiCloudSnow, label: 'Snow' },
  sleet: { day: PiCloudSnow, night: PiCloudSnow, label: 'Sleet' },
  fog: { day: PiCloudFog, night: PiCloudFog, label: 'Fog' },
  wind: { day: PiWind, night: PiWind, label: 'Windy' },
}
// Shown for a condition a newer declaration names that this client predates.
const FALLBACK_CONDITION: Condition = 'cloudy'

const DETAIL_ICONS = {
  feelsLike: PiThermometer,
  humidity: PiDrop,
  wind: PiWind,
  precipitation: PiUmbrella,
} satisfies Record<string, IconType>

const UNIT_SYMBOLS: Record<Unit, string> = { celsius: 'C', fahrenheit: 'F' }
const UNIT_NAMES: Record<Unit, string> = {
  celsius: 'Celsius',
  fahrenheit: 'Fahrenheit',
}

const NUMERAL_FONT_FAMILY =
  'ui-rounded, "SF Pro Rounded", system-ui, -apple-system, sans-serif'
const FULL_RANGE_PERCENT = 100
// A day whose low and high are equal still shows a sliver of its range.
const MIN_RANGE_FILL_PERCENT = 4

function conditionOf(condition: Condition): ConditionIcon {
  return CONDITION_ICONS[condition] ?? CONDITION_ICONS[FALLBACK_CONDITION]
}

function iconFor(condition: Condition, isDay: boolean | undefined): IconType {
  const icon = conditionOf(condition)
  return isDay === false ? icon.night : icon.day
}

function degrees(value: number): string {
  return `${Math.round(value)}°`
}

function percent(value: number): string {
  return `${Math.round(value)}%`
}

function headerSummary({
  location,
  unit,
  current,
  high,
  low,
}: WeatherProps): string {
  const parts = [
    location,
    `${Math.round(current.temperature)} degrees ${UNIT_NAMES[unit]}`,
    current.condition,
  ]
  if (high !== undefined) parts.push(`high ${Math.round(high)}`)
  if (low !== undefined) parts.push(`low ${Math.round(low)}`)
  return parts.join(', ')
}

function precipitationSummary(chance: number | undefined): string[] {
  return chance === undefined
    ? []
    : [`${percent(chance)} chance of precipitation`]
}

function hourSummary(hour: Hour): string {
  return [
    hour.time,
    `${Math.round(hour.temperature)} degrees`,
    conditionOf(hour.icon).label,
    ...precipitationSummary(hour.precipitationChance),
  ].join(', ')
}

function daySummary(day: Day): string {
  return [
    day.day,
    conditionOf(day.icon).label,
    `low ${Math.round(day.low)}`,
    `high ${Math.round(day.high)}`,
    ...precipitationSummary(day.precipitationChance),
  ].join(', ')
}

// Where a day's range sits on a track spanning every day's lows and highs.
function rangeFill(
  day: Day,
  floor: number,
  ceiling: number,
): { left: number; width: number } {
  const span = ceiling - floor
  if (span <= 0) return { left: 0, width: MIN_RANGE_FILL_PERCENT }
  const low = Math.min(day.low, day.high)
  const high = Math.max(day.low, day.high)
  const width = Math.max(
    ((high - low) / span) * FULL_RANGE_PERCENT,
    MIN_RANGE_FILL_PERCENT,
  )
  const left = ((low - floor) / span) * FULL_RANGE_PERCENT
  return { left: Math.min(left, FULL_RANGE_PERCENT - width), width }
}

interface Detail {
  label: string
  value: string
  Icon: IconType
}

function details(current: WeatherProps['current']): Detail[] {
  const items: Detail[] = []
  if (current.feelsLike !== undefined) {
    items.push({
      label: 'Feels like',
      value: degrees(current.feelsLike),
      Icon: DETAIL_ICONS.feelsLike,
    })
  }
  if (current.humidity !== undefined) {
    items.push({
      label: 'Humidity',
      value: percent(current.humidity),
      Icon: DETAIL_ICONS.humidity,
    })
  }
  if (current.windSpeed !== undefined) {
    items.push({
      label: 'Wind',
      value: [String(Math.round(current.windSpeed)), current.windUnit]
        .filter(Boolean)
        .join(' '),
      Icon: DETAIL_ICONS.wind,
    })
  }
  if (current.precipitationChance !== undefined) {
    items.push({
      label: 'Precipitation',
      value: percent(current.precipitationChance),
      Icon: DETAIL_ICONS.precipitation,
    })
  }
  return items
}

function SectionLabel({ children }: { children: string }) {
  return (
    <p
      aria-hidden="true"
      className="text-[11px] font-semibold uppercase tracking-wider text-content-muted"
    >
      {children}
    </p>
  )
}

function HourlyForecast({ hours }: { hours: Hour[] }) {
  return (
    <div className="flex flex-col gap-2">
      <SectionLabel>Hourly</SectionLabel>
      <ul aria-label="Hourly forecast" className="flex gap-1.5 overflow-x-auto">
        {hours.map((hour, i) => {
          const Icon = iconFor(hour.icon, hour.isDay)
          return (
            <li
              key={`${hour.time}-${i}`}
              className="flex min-w-[3.5rem] flex-shrink-0 rounded-lg bg-surface-chat-background px-2 py-2.5"
            >
              <span className="sr-only">{hourSummary(hour)}</span>
              <div
                aria-hidden="true"
                className="flex w-full flex-col items-center gap-1.5"
              >
                <span className="whitespace-nowrap text-xs text-content-muted">
                  {hour.time}
                </span>
                <Icon className="h-6 w-6 text-content-primary" />
                <span className="text-sm font-semibold tabular-nums text-content-primary">
                  {degrees(hour.temperature)}
                </span>
                {hour.precipitationChance !== undefined && (
                  <span className="text-[11px] font-medium tabular-nums text-highlight">
                    {percent(hour.precipitationChance)}
                  </span>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function DailyForecast({ days }: { days: Day[] }) {
  const floor = Math.min(...days.map((day) => Math.min(day.low, day.high)))
  const ceiling = Math.max(...days.map((day) => Math.max(day.low, day.high)))
  const showsPrecipitation = days.some(
    (day) => day.precipitationChance !== undefined,
  )
  return (
    <div className="flex flex-col gap-1">
      <SectionLabel>Daily</SectionLabel>
      <ul aria-label="Daily forecast" className="flex flex-col">
        {days.map((day, i) => {
          const Icon = iconFor(day.icon, true)
          const fill = rangeFill(day, floor, ceiling)
          return (
            <li
              key={`${day.day}-${i}`}
              className={`py-2 ${i > 0 ? 'border-t border-border-subtle/60' : ''}`}
            >
              <span className="sr-only">{daySummary(day)}</span>
              <div aria-hidden="true" className="flex items-center gap-2">
                <span className="w-12 flex-shrink-0 truncate text-sm font-medium text-content-primary">
                  {day.day}
                </span>
                <Icon className="h-5 w-5 flex-shrink-0 text-content-primary" />
                {showsPrecipitation && (
                  <span className="w-8 flex-shrink-0 text-[11px] font-medium tabular-nums text-highlight">
                    {day.precipitationChance !== undefined
                      ? percent(day.precipitationChance)
                      : ''}
                  </span>
                )}
                <span className="w-9 flex-shrink-0 text-right text-sm tabular-nums text-content-muted">
                  {degrees(day.low)}
                </span>
                <div className="relative h-1.5 min-w-[2rem] flex-1 overflow-hidden rounded-full bg-content-primary/10">
                  <div
                    className="absolute inset-y-0 rounded-full bg-highlight"
                    style={{ left: `${fill.left}%`, width: `${fill.width}%` }}
                  />
                </div>
                <span className="w-9 flex-shrink-0 text-sm font-medium tabular-nums text-content-primary">
                  {degrees(day.high)}
                </span>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function Weather(props: WeatherProps) {
  const { location, unit, current, high, low, hourly, daily, asOf, source } =
    props
  const Icon = iconFor(current.icon, current.isDay)
  const detailItems = details(current)
  const range = [
    high !== undefined ? `High ${degrees(high)}` : null,
    low !== undefined ? `Low ${degrees(low)}` : null,
  ].filter(Boolean)
  const footer = [source ? `Source: ${source}` : null, asOf || null].filter(
    Boolean,
  )

  return (
    <Card className="my-3 w-full overflow-hidden">
      <div className="flex flex-col gap-4 p-4 sm:p-5">
        <div>
          <p className="sr-only">{headerSummary(props)}</p>
          <div
            aria-hidden="true"
            className="flex items-start justify-between gap-4"
          >
            <div className="flex min-w-0 flex-col gap-1">
              <span className="break-words text-sm font-semibold text-content-primary">
                {location}
              </span>
              <div className="flex items-start gap-0.5 text-content-primary">
                <span
                  className="text-5xl font-semibold tabular-nums leading-none"
                  style={{ fontFamily: NUMERAL_FONT_FAMILY }}
                >
                  {degrees(current.temperature)}
                </span>
                <span className="text-lg font-medium leading-none text-content-muted">
                  {UNIT_SYMBOLS[unit]}
                </span>
              </div>
              <span className="text-sm text-content-primary">
                {current.condition}
              </span>
              {range.length > 0 && (
                <span className="text-xs tabular-nums text-content-muted">
                  {range.join(' · ')}
                </span>
              )}
            </div>
            <Icon className="h-14 w-14 flex-shrink-0 text-highlight sm:h-16 sm:w-16" />
          </div>
        </div>

        {detailItems.length > 0 && (
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {detailItems.map(({ label, value, Icon: DetailIcon }) => (
              <div
                key={label}
                className="flex min-w-0 flex-col gap-1 rounded-lg bg-surface-chat-background px-3 py-2"
              >
                <dt className="flex min-w-0 items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-content-muted">
                  <DetailIcon
                    aria-hidden="true"
                    className="h-3.5 w-3.5 flex-shrink-0"
                  />
                  <span className="truncate">{label}</span>
                </dt>
                <dd className="truncate text-sm font-semibold tabular-nums text-content-primary">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        )}

        {hourly && hourly.length > 0 && <HourlyForecast hours={hourly} />}

        {daily && daily.length > 0 && <DailyForecast days={daily} />}

        {footer.length > 0 && (
          <p className="border-t border-border-subtle pt-3 text-[11px] text-content-muted">
            {footer.join(' · ')}
          </p>
        )}
      </div>
    </Card>
  )
}

export const widget = defineGenUIWidget({
  name: 'render_weather',
  render: (args) => <Weather {...args} />,
})
