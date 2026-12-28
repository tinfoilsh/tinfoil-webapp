export function SwitchTrack({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`relative h-5 w-9 flex-none rounded-full border border-border-subtle transition-colors after:absolute after:left-[1px] after:top-[1px] after:h-4 after:w-4 after:rounded-full after:shadow-sm after:transition-all after:content-[''] peer-focus:outline-none peer-focus-visible:ring-2 peer-focus-visible:ring-border-strong peer-disabled:opacity-50 ${checked ? 'bg-primary after:translate-x-full after:bg-primary-foreground' : 'bg-content-muted/40 after:bg-content-muted/70'}`}
    />
  )
}

// A setting that is on or off.
export function ToggleSwitch({
  checked,
  onChange,
  disabled,
  'aria-label': ariaLabel,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  'aria-label'?: string
}) {
  return (
    <label className="relative inline-flex cursor-pointer items-center has-[:disabled]:cursor-default">
      <input
        type="checkbox"
        aria-label={ariaLabel}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="peer sr-only"
      />
      <SwitchTrack checked={checked} />
    </label>
  )
}
