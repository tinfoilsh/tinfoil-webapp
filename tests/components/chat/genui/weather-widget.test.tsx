import { GenUIToolCallRenderer } from '@/components/chat/genui/GenUIToolCallRenderer'
import type { RenderWeatherArgs } from '@/components/chat/genui/widget-args'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

const sanFrancisco: RenderWeatherArgs = {
  location: 'San Francisco, CA',
  unit: 'fahrenheit',
  current: {
    temperature: 63.6,
    condition: 'Partly cloudy',
    icon: 'partly_cloudy',
    isDay: false,
    feelsLike: 61.2,
    humidity: 72,
    windSpeed: 12,
    windUnit: 'mph',
    precipitationChance: 10,
  },
  high: 68,
  low: 55,
  hourly: [
    { time: '3 PM', temperature: 65, icon: 'cloudy', precipitationChance: 20 },
    { time: '4 PM', temperature: 62, icon: 'clear', isDay: false },
  ],
  daily: [
    { day: 'Mon', high: 68, low: 55, icon: 'rain', precipitationChance: 60 },
    { day: 'Tue', high: 71, low: 57, icon: 'sleet' },
  ],
  asOf: 'Updated 2:15 PM',
  source: 'weather.gov',
}

function renderWeather(args: RenderWeatherArgs) {
  render(
    <GenUIToolCallRenderer
      isStreaming={false}
      toolCalls={[
        {
          id: 'weather-1',
          name: 'render_weather',
          arguments: JSON.stringify(args),
        },
      ]}
    />,
  )
}

function detailsShown(): string[][] {
  return screen
    .queryAllByRole('term')
    .map((term) => [
      term.textContent ?? '',
      term.nextElementSibling?.textContent ?? '',
    ])
}

describe('render_weather', () => {
  it('shows the conditions and forecast it was given in whole degrees', () => {
    renderWeather(sanFrancisco)

    expect(
      screen.getByText(
        'San Francisco, CA, 64 degrees Fahrenheit, Partly cloudy, high 68, low 55',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('64°')).toBeInTheDocument()
    expect(screen.getByText('F')).toBeInTheDocument()
    expect(screen.getByText('High 68° · Low 55°')).toBeInTheDocument()
    expect(detailsShown()).toEqual([
      ['Feels like', '61°'],
      ['Humidity', '72%'],
      ['Wind', '12 mph'],
      ['Precipitation', '10%'],
    ])

    const hourly = screen.getByRole('list', { name: 'Hourly forecast' })
    expect(within(hourly).getAllByRole('listitem')).toHaveLength(2)
    expect(
      within(hourly).getByText(
        '3 PM, 65 degrees, Cloudy, 20% chance of precipitation',
      ),
    ).toBeInTheDocument()
    expect(
      within(hourly).getByText('4 PM, 62 degrees, Clear'),
    ).toBeInTheDocument()

    const daily = screen.getByRole('list', { name: 'Daily forecast' })
    expect(within(daily).getAllByRole('listitem')).toHaveLength(2)
    expect(
      within(daily).getByText(
        'Mon, Rain, low 55, high 68, 60% chance of precipitation',
      ),
    ).toBeInTheDocument()
    expect(
      within(daily).getByText('Tue, Sleet, low 57, high 71'),
    ).toBeInTheDocument()

    expect(
      screen.getByText('Source: weather.gov · Updated 2:15 PM'),
    ).toBeInTheDocument()
  })

  it('leaves out what the search did not find', () => {
    renderWeather({
      location: 'Oslo',
      unit: 'celsius',
      current: { temperature: -3.6, condition: 'Fog', icon: 'fog' },
    })

    expect(
      screen.getByText('Oslo, -4 degrees Celsius, Fog'),
    ).toBeInTheDocument()
    expect(screen.getByText('-4°')).toBeInTheDocument()
    expect(screen.getByText('C')).toBeInTheDocument()
    expect(detailsShown()).toEqual([])
    expect(screen.queryByRole('list')).toBeNull()
    expect(screen.queryByText(/^High|^Low|^Source/)).toBeNull()
  })
})
