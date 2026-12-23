import {
  Listbox,
  ListboxButton,
  ListboxOption,
  ListboxOptions,
} from '@headlessui/react'
import { TfBoxCheckmark, type IconType } from '@tinfoilsh/tinfoil-icons'
import { TfChevronDownAnimated } from '@tinfoilsh/tinfoil-icons/animated'

type Choice<T> = { value: T; label: string; Icon?: IconType }

type SettingsPickerProps<T> = {
  id?: string
  label: string
  value: T
  onChange: (value: T) => void
  options: Choice<T>[]
  groups?: { name: string; options: Choice<T>[] }[]
}

export function SettingsPicker<T extends string | number>({
  id,
  label,
  value,
  onChange,
  options,
  groups = [],
}: SettingsPickerProps<T>) {
  const selected = [
    ...options,
    ...groups.flatMap((group) => group.options),
  ].find((option) => option.value === value)
  const option = ({ value, label, Icon }: Choice<T>) => (
    <ListboxOption
      key={value}
      value={value}
      className="group flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 data-[focus]:bg-surface-muted data-[selected]:bg-primary/20 data-[selected]:text-content-primary data-[focus]:ring-1 data-[focus]:ring-inset data-[focus]:ring-ring"
    >
      {Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />}
      <span className="min-w-0 flex-1 break-words">{label}</span>
      <TfBoxCheckmark
        aria-hidden="true"
        className="invisible h-4 w-4 shrink-0 text-highlight group-data-[selected]:visible"
      />
    </ListboxOption>
  )
  return (
    <Listbox value={value} onChange={onChange}>
      <ListboxButton
        id={id}
        aria-label={`${label}: ${selected?.label}`}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            event.currentTarget.click()
          }
        }}
        className="group flex w-full items-center gap-2 rounded-md border border-border-subtle bg-surface-raised px-3 py-2 text-left text-sm text-content-primary hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="min-w-0 flex-1 truncate">{selected?.label}</span>
        <TfChevronDownAnimated
          aria-hidden="true"
          className="h-4 w-4 shrink-0 text-content-muted transition-transform group-data-[open]:rotate-180"
        />
      </ListboxButton>
      <ListboxOptions
        modal={false}
        anchor="bottom start"
        aria-label={label}
        className="z-[60] w-[var(--button-width)] overflow-y-auto overscroll-contain rounded-lg border border-border-subtle bg-surface-raised p-2 font-aeonik-fono text-sm text-content-secondary shadow-lg [--anchor-gap:0.5rem] [--anchor-max-height:16rem] focus:outline-none"
      >
        {options.map(option)}
        {groups.map((group) =>
          group.options.length ? (
            <div key={group.name} role="group" aria-label={group.name}>
              <div className="mt-2 border-t border-border-subtle px-3 pb-1 pt-2 text-xs text-content-muted">
                {group.name}
              </div>
              {group.options.map(option)}
            </div>
          ) : null,
        )}
      </ListboxOptions>
    </Listbox>
  )
}
