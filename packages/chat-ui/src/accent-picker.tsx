import { TfBoxCheckmark } from '@tinfoilsh/tinfoil-icons'
import { ACCENTS, type Accent } from './accent'
import { cn } from './utils'

// The accent colors as swatches. Each swatch names its preset, so it shows
// that preset's color in the current theme whatever the chosen accent is.
export function AccentPicker({
  value,
  onChange,
  name,
  'aria-labelledby': labelledBy,
}: {
  value: Accent
  onChange: (accent: Accent) => void
  name: string
  'aria-labelledby': string
}) {
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      className="flex flex-wrap gap-3"
    >
      {ACCENTS.map((accent) => {
        const selected = accent.id === value
        return (
          <label
            key={accent.id}
            data-accent={accent.id}
            className={cn(
              'flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-primary text-primary-foreground transition-transform hover:scale-110 has-[:disabled]:cursor-default has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-4 has-[:focus-visible]:outline-ring has-[:disabled]:hover:scale-100',
              selected &&
                'ring-2 ring-content-primary ring-offset-2 ring-offset-white dark:ring-offset-surface-sidebar',
            )}
          >
            <input
              type="radio"
              name={name}
              value={accent.id}
              aria-label={accent.label}
              checked={selected}
              onChange={() => onChange(accent.id)}
              className="sr-only"
            />
            {selected && (
              <TfBoxCheckmark className="h-4 w-4" aria-hidden="true" />
            )}
          </label>
        )
      })}
    </div>
  )
}
