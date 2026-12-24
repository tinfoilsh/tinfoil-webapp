import { clsx } from 'clsx'

export function Logo({
  className,
  dark,
}: {
  className?: string
  dark?: boolean
}) {
  return (
    // A plain img: next/image inlines color:transparent, which style-src 'self' blocks.
    <img
      src={dark ? '/logo-white.svg' : '/logo-green.svg'}
      alt="Tinfoil"
      width={194}
      height={50}
      className={clsx(className)}
    />
  )
}
