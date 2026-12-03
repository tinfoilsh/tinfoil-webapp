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
   * The artifact payload. Pick the `type` that matches your content: `url` for a live site, `html` for a self-contained page, or `markdown` for rich text. For SVG illustrations and Mermaid diagrams, emit a fenced ```svg or ```mermaid code block in the regular assistant message instead — the renderer shows the source and a live preview side-by-side automatically.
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
  /**
   * Optional small footnote text
   */
  footer?: string
}

export interface RenderLatexDocumentArgs {
  /**
   * Template to start from. letter: personal letter; fields SenderName, SenderAddress, SenderEmail, RecipientBlock, LetterDate, Greeting, Closing; body: the letter paragraphs only; greeting, closing and signature come from the fields. formal-letter: business letter with letterhead, reference line and legal footer; fields CompanyName, CompanyAddress, CompanyContact, CompanyLegal, SenderName, SenderTitle, RecipientBlock, LetterDate, Reference, Subject, Greeting, Closing; body: the letter paragraphs only; greeting, closing and signature come from the fields. cv: CV / resume (body uses \cventry{dates}{title}{organisation}{description}); fields Name, Headline, ContactLine; body: a one-paragraph summary, then \section{Experience} with \cventry{dates}{title}{organisation}{description} entries, \section{Education}, \section{Skills} as a tabular with \lab labels. report: report, memo or proposal; fields ReportTitle, ReportSubtitle, Author, Organisation, ReportDate; body: a keybox{Summary} panel, then numbered \section and \subsection text with itemize lists and booktabs tables. slides: beamer slides, 16:9; fields title, subtitle, author, institute, date; body: \section and \begin{frame}{Title}...\end{frame} slides, at most six bullets per frame; the title and closing frames are in the template. paper: academic paper or essay; fields PaperTitle, Authors, Affiliations, Keywords; body: a keybox{Abstract} with a Keywords line, \section text with equations, tables and \citep, then a thebibliography. invoice: invoice (body uses \invoiceline{description}{qty}{unit price}{amount} rows); fields CompanyName, CompanyAddress, CompanyContact, ClientBlock, InvoiceNumber, InvoiceDate, DueDate, Terms, Currency, Subtotal, TaxLabel, Tax, Total, PaymentDetails, Notes; body: \invoiceline{description}{qty}{unit price}{amount} rows only; subtotal, tax and total are fields. contract: contract or agreement with numbered clauses and signature blocks; fields ContractTitle, EffectiveDate, PartyAName, PartyADetails, PartyAShort, PartyBName, PartyBDetails, PartyBShort; body: a Recitals heading and paragraph, then \section{Clause title} with \subsection{clause text} items; parties and signature blocks are in the template. notes: notes with margin notes (\sidenote), key boxes and a checklist; fields NotesTitle, NotesSubtitle, NotesMeta; body: \section headings with text, \sidenote{} margin notes, keybox{Title} panels, tables and a checklist of \todo{} and \done{} items inside an itemize list.
   */
  template:
    | 'letter'
    | 'formal-letter'
    | 'cv'
    | 'report'
    | 'slides'
    | 'paper'
    | 'invoice'
    | 'contract'
    | 'notes'
  /**
   * Short label for the card, also used as the PDF file name
   */
  title?: string
  /**
   * Values for the template's personalization macros keyed by macro name without backslash, e.g. {"SenderName":"Ada Lovelace"}. Values are LaTeX; use \\ for line breaks inside address blocks.
   */
  fields?: {
    [k: string]: string
  }
  /**
   * LaTeX for the editable region of the template; the template list says what belongs there, everything else (header, title, signature) is generated from the fields. Always write it: the sample body in each template only shows the layout. Available: booktabs tables, amsmath, \lab{label}, \twocol{left}{right}, keybox environment, \hairline, \accentbar. Not available: enumitem, titlesec, tcolorbox, multicol, tabularx, colortbl, \textbullet (use $\bullet$), fonts other than Computer Modern and Times.
   */
  body?: string
  /**
   * Full LaTeX source compiled verbatim instead of the template; keep \usepackage{tinfoil-base}. Use only when the user supplies their own document.
   */
  latex?: string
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
  render_latex_document: RenderLatexDocumentArgs
  render_clock: RenderClockArgs
  render_recipe_card: RenderRecipeCardArgs
  render_message_compose: RenderMessageComposeArgs
  render_sports_data: RenderSportsDataArgs
  render_map: RenderMapArgs
  render_questions: RenderQuestionsArgs
}
