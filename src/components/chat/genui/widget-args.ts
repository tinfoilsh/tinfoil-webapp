// Generated from the harness's widgets.json by `npm run generate:widgets`.
// Do not edit.

export interface RenderStatCardsArgs {
  /**
   * Metrics or KPIs to display in a responsive grid
   *
   * @minItems 1
   */
  stats: {
    label: string
    value: string | number
    trend?: 'up' | 'down'
  }[]
}

export interface RenderTimelineArgs {
  /**
   * Chronological events
   *
   * @minItems 1
   */
  events: {
    date: string
    title: string
    description?: string
  }[]
  title?: string
}

export interface RenderChartArgs {
  /**
   * Chart type. "bar" for categorical comparisons, "line" for trends or sequences, "pie" for parts of a whole.
   */
  type: 'bar' | 'line' | 'pie'
  /**
   * Data points sharing the same keys — e.g. [{"label":"A","value":10}, ...]
   *
   * @minItems 1
   */
  data: {
    [k: string]: string | number
  }[]
  /**
   * For bar/line: key for the category axis. For pie: key for slice names. Defaults to the first string field.
   */
  xKey?: string
  /**
   * For bar/line: key for the numeric axis. For pie: key for slice values. Defaults to the first numeric field.
   */
  yKey?: string
  title?: string
  /**
   * Primary series color for bar/line charts. Pie slices use a built-in palette.
   */
  color?: string
}

export interface RenderImageArgs {
  /**
   * One or more images. A single image renders large with an optional caption; multiple images render in a responsive grid.
   *
   * @minItems 1
   */
  images: {
    /**
     * Image URL
     */
    url: string
    /**
     * Accessible alt text
     */
    alt?: string
    caption?: string
    /**
     * Optional destination when clicked
     */
    link?: string
  }[]
  title?: string
  /**
   * Single-image only. Container shape: square (1:1), video (16:9), or auto. Ignored when multiple images are provided.
   */
  aspectRatio?: 'square' | 'video' | 'auto'
}

export interface RenderLinkPreviewArgs {
  /**
   * Full URL of the resource
   */
  url: string
  /**
   * Best guess at the page or resource title. Used as a fallback if the metadata fetch fails.
   */
  title: string
}

export interface RenderArtifactPreviewArgs {
  title?: string
  description?: string
  /**
   * The artifact payload. Pick the `type` that matches your content: `svg` for a picture, illustration, icon or schematic; `mermaid` for a flowchart, sequence, state, class or entity-relationship diagram, Gantt chart or mind map; `code` for a complete source file; `html` for a self-contained interactive page; `markdown` for a long document; or `url` for a live site.
   */
  source:
    | {
        type: 'url'
        /**
         * Absolute URL rendered inside a sandboxed iframe
         */
        url: string
      }
    | {
        type: 'html'
        /**
         * Raw HTML rendered in a sandboxed iframe. Use exactly {"type":"html","html":"..."}.
         */
        html: string
      }
    | {
        type: 'markdown'
        /**
         * Markdown source. Use exactly {"type":"markdown","markdown":"..."}.
         */
        markdown: string
      }
    | {
        type: 'svg'
        /**
         * One complete <svg> element with a viewBox, self-contained: no scripts, external images or web fonts. Use exactly {"type":"svg","svg":"<svg ...>...</svg>"}.
         */
        svg: string
      }
    | {
        type: 'mermaid'
        /**
         * Mermaid diagram source, without a code fence. Use exactly {"type":"mermaid","mermaid":"flowchart TD\n  A --> B"}.
         */
        mermaid: string
      }
    | {
        type: 'code'
        /**
         * The whole file, without a code fence.
         */
        code: string
        /**
         * The language as a code fence names it, e.g. "python" or "tsx".
         */
        language: string
        /**
         * Optional file name with its extension, e.g. "server.py".
         */
        filename?: string
      }
  /**
   * Optional small footnote text
   */
  footer?: string
  /**
   * Omit to create a new artifact. To revise an existing artifact, from this chat or another, pass its id (each artifact's result names it, and find_artifacts lists the user's artifacts) and the complete new content: the artifact then shows this version wherever it appears.
   */
  artifactId?: string
}

/**
 * Display either a live analog clock or an interactive countdown timer.
 */
export interface RenderClockArgs {
  /**
   * What to display. "clock" shows the current time as an analog face. "timer" counts down from a duration or to a target time. Defaults to "clock".
   */
  mode?: 'clock' | 'timer'
  /**
   * Short label, e.g. "New York" for a clock or "Tea" for a timer.
   */
  label?: string
  /**
   * Main title (timer mode)
   */
  title?: string
  /**
   * Optional description
   */
  description?: string
  /**
   * Clock mode only. IANA time zone, e.g. "America/New_York". Defaults to local.
   */
  timeZone?: string
  /**
   * Clock mode: include the second hand (default true).
   */
  showSeconds?: boolean
  /**
   * Clock mode: include date line (default true).
   */
  showDate?: boolean
  /**
   * Timer mode. Duration in seconds. Prefer this for requests like "set a 5 minute timer".
   */
  durationSeconds?: number
  /**
   * Timer mode. ISO date-time when the timer should end, e.g. "2026-12-31T23:59:59Z". Use when an exact end time is known.
   */
  target?: string
  /**
   * Timer mode. Message shown when the timer finishes.
   */
  completedMessage?: string
  /**
   * Timer mode. Alarm behavior when done. "sound" beeps; "flash" stays silent and flashes visually. Defaults to sound.
   */
  alarmMode?: 'sound' | 'flash'
}

export interface RenderRecipeCardArgs {
  title: string
  description?: string
  image?: string
  cuisine?: string
  difficulty?: 'easy' | 'medium' | 'hard'
  servings?: string | number
  prepTime?: string
  cookTime?: string
  totalTime?: string
  ingredients?: {
    quantity?: string
    item: string
    note?: string
  }[]
  steps?: {
    title?: string
    content: string
  }[]
  sourceUrl?: string
  source?: string
}

export interface RenderMessageComposeArgs {
  /**
   * email (shows subject + "Open in Mail") or message (body only)
   */
  channel?: 'email' | 'message'
  /**
   * Recipient — used for mailto:
   */
  to?: string
  /**
   * Card title, e.g. "Draft reply to Alice"
   */
  title?: string
  /**
   * One or more message drafts to offer. First variant is selected by default.
   *
   * @minItems 1
   */
  variants: {
    /**
     * Short variant label, e.g. "Formal", "Concise", "Apologetic"
     */
    label: string
    subject?: string
    body: string
  }[]
}

export interface RenderSportsDataArgs {
  /**
   * e.g. "NBA", "Premier League"
   */
  sport?: string
  /**
   * `fixture` for a single game (scoreline), `standings` for a league table
   */
  kind: 'fixture' | 'standings'
  title?: string
  /**
   * e.g. "Final", "Live — 3rd quarter", "Scheduled"
   */
  status?: string
  venue?: string
  startTime?: string
  home?: {
    name: string
    score?: string | number
    logo?: string
    rank?: string
  }
  away?: {
    name: string
    score?: string | number
    logo?: string
    rank?: string
  }
  standings?: {
    team: string
    wins?: number
    losses?: number
    ties?: number
    points?: string | number
    gamesBack?: string
  }[]
}

export interface RenderWeatherArgs {
  /**
   * The place, e.g. "San Francisco, CA"
   */
  location: string
  /**
   * The unit of every temperature: the one the user asked for or used, otherwise the one customary where they are
   */
  unit: 'celsius' | 'fahrenheit'
  current: {
    temperature: number
    /**
     * e.g. "Partly cloudy"
     */
    condition: string
    icon:
      | 'clear'
      | 'partly_cloudy'
      | 'cloudy'
      | 'rain'
      | 'drizzle'
      | 'thunderstorm'
      | 'snow'
      | 'sleet'
      | 'fog'
      | 'wind'
    /**
     * false at night, for a moon instead of a sun. Defaults to true.
     */
    isDay?: boolean
    feelsLike?: number
    /**
     * Relative humidity in percent
     */
    humidity?: number
    windSpeed?: number
    /**
     * e.g. "mph", "km/h"
     */
    windUnit?: string
    /**
     * Chance of rain or snow in percent
     */
    precipitationChance?: number
  }
  /**
   * Today's high
   */
  high?: number
  /**
   * Today's low
   */
  low?: number
  /**
   * The next hours, in order, at most 12
   *
   * @maxItems 12
   */
  hourly?: {
    /**
     * e.g. "3 PM"
     */
    time: string
    temperature: number
    icon:
      | 'clear'
      | 'partly_cloudy'
      | 'cloudy'
      | 'rain'
      | 'drizzle'
      | 'thunderstorm'
      | 'snow'
      | 'sleet'
      | 'fog'
      | 'wind'
    /**
     * false at night. Defaults to true.
     */
    isDay?: boolean
    precipitationChance?: number
  }[]
  /**
   * The coming days, in order, at most 7
   *
   * @maxItems 7
   */
  daily?: {
    /**
     * e.g. "Mon"
     */
    day: string
    high: number
    low: number
    icon:
      | 'clear'
      | 'partly_cloudy'
      | 'cloudy'
      | 'rain'
      | 'drizzle'
      | 'thunderstorm'
      | 'snow'
      | 'sleet'
      | 'fog'
      | 'wind'
    precipitationChance?: number
  }[]
  /**
   * When the source last updated the data, as it states it, e.g. "Updated 2:15 PM"
   */
  asOf?: string
  /**
   * The site the data came from, e.g. "weather.gov"
   */
  source?: string
}

export interface RenderMapArgs {
  title?: string
  /**
   * `place` (default) for a single location, `search` for a POI query, `directions` for a routed list
   */
  mode?: 'place' | 'search' | 'directions'
  /**
   * Used when `mode === "search"`, e.g. "coffee"
   */
  query?: string
  /**
   * @minItems 1
   */
  locations: {
    /**
     * Display name shown on the pin
     */
    name: string
    /**
     * Full address or place query (e.g. "1 Apple Park Way, Cupertino, CA" or "Eiffel Tower, Paris"). Used for geocoding when coordinates are not provided.
     */
    address?: string
    /**
     * Latitude in degrees. Always provide this when you know it — relying on geocoding alone can fail for ambiguous names.
     */
    latitude?: number
    /**
     * Longitude in degrees. Always provide this when you know it — relying on geocoding alone can fail for ambiguous names.
     */
    longitude?: number
    /**
     * One-line subtitle
     */
    description?: string
  }[]
  travelMode?: 'driving' | 'walking' | 'transit' | 'cycling'
  /**
   * Visual style of the map tiles
   */
  mapType?: 'standard' | 'hybrid' | 'satellite' | 'muted'
}

export interface RenderQuestionsArgs {
  title?: string
  /**
   * Every question to ask, in order
   *
   * @minItems 1
   * @maxItems 50
   */
  questions: {
    /**
     * Unique within this call, e.g. "q1"
     */
    id: string
    /**
     * The question or checklist heading
     */
    prompt: string
    /**
     * `single` when exactly one option is the answer, as in a quiz; `multiple` when any number may be picked, as in a checklist
     */
    selection: 'single' | 'multiple'
    /**
     * @minItems 1
     * @maxItems 20
     */
    options: {
      /**
       * Unique within its question, e.g. "a"
       */
      id: string
      label: string
    }[]
    /**
     * `true` to also give the user a field to write an answer of their own, in place of an option of a `single` question or beside the options of a `multiple` one. Set it when the options may not cover what the user would answer, as when you ask what they want or need; leave it out of a quiz
     */
    freeText?: boolean
  }[]
}

export interface RenderStockArgs {
  /**
   * Ticker symbol, e.g. "NVDA", "AAPL", "BTC-USD", or "^GSPC"
   */
  symbol: string
  /**
   * Company, fund, index, or asset name, e.g. "NVIDIA Corporation"
   */
  name?: string
  /**
   * Exchange label, e.g. "NASDAQ", "NYSE", or "CRYPTO"
   */
  exchange?: string
  /**
   * Currency code, e.g. "USD" or "EUR" (defaults to "USD")
   */
  currency?: string
  /**
   * Current or latest traded price
   */
  price: number
  /**
   * Absolute price change over the period, e.g. 4.12 or -2.35
   */
  change?: number
  /**
   * Percentage change over the period, e.g. 2.84 for +2.84%
   */
  changePercent?: number
  /**
   * Market session status
   */
  marketState?: 'open' | 'closed' | 'pre' | 'post'
  /**
   * Timeframe label for the price change and graph, e.g. "1D", "5D", "1M", "6M", "YTD", "1Y", "5Y"
   */
  range?: string
  /**
   * Human-readable quote timestamp or date, e.g. "Dec 27, 4:00 PM EST"
   */
  updatedAt?: string
  /**
   * Previous closing price
   */
  previousClose?: number
  /**
   * Opening price for the session
   */
  open?: number
  /**
   * Intraday high price
   */
  dayHigh?: number
  /**
   * Intraday low price
   */
  dayLow?: number
  /**
   * 52-week high price
   */
  fiftyTwoWeekHigh?: number
  /**
   * 52-week low price
   */
  fiftyTwoWeekLow?: number
  /**
   * Formatted trading volume, e.g. "42.8M"
   */
  volume?: string
  /**
   * Formatted market capitalization, e.g. "$3.42T"
   */
  marketCap?: string
  /**
   * Price-to-earnings ratio
   */
  peRatio?: number
  /**
   * Ordered price points plotted on the interactive price graph, oldest to newest
   *
   * @minItems 2
   * @maxItems 200
   */
  points?: {
    /**
     * Time or date label for this point, e.g. "10:00 AM" or "Dec 20"
     */
    label: string
    /**
     * Price at this point
     */
    price: number
  }[]
}

// The arguments of each widget, by its tool name.
export interface WidgetArgs {
  render_stat_cards: RenderStatCardsArgs
  render_timeline: RenderTimelineArgs
  render_chart: RenderChartArgs
  render_image: RenderImageArgs
  render_link_preview: RenderLinkPreviewArgs
  render_artifact_preview: RenderArtifactPreviewArgs
  render_clock: RenderClockArgs
  render_recipe_card: RenderRecipeCardArgs
  render_message_compose: RenderMessageComposeArgs
  render_sports_data: RenderSportsDataArgs
  render_weather: RenderWeatherArgs
  render_map: RenderMapArgs
  render_questions: RenderQuestionsArgs
  render_stock: RenderStockArgs
}
