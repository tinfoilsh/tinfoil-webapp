// The accent colors a user can choose, for actions, selections and
// highlights. Each id is a value of the profile's accent and names a preset
// in the web app's tailwind.css; public/js/boot.js keeps its own copy of the
// ids it applies before the first paint. The labels name the swatches for
// assistive technology only.
export const ACCENTS = [
  { id: 'blue', label: 'Blue' },
  { id: 'oak', label: 'Pale oak' },
  { id: 'teal', label: 'Teal' },
  { id: 'twilight', label: 'Twilight' },
  { id: 'neutral', label: 'Neutral' },
] as const

export type Accent = (typeof ACCENTS)[number]['id']

export const DEFAULT_ACCENT: Accent = 'teal'

// A value this client does not know shows the default accent.
export const normalizeAccent = (value: unknown): Accent =>
  ACCENTS.find((accent) => accent.id === value)?.id ?? DEFAULT_ACCENT
