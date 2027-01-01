const GRID_OPACITY = 0.04
const TINTED_GRID_OPACITY = 0.1

export function GridTexture({
  className = '',
  tinted = false,
  opacity = tinted ? TINTED_GRID_OPACITY : GRID_OPACITY,
}: {
  className?: string
  tinted?: boolean
  opacity?: number
}) {
  const size = 16
  const strokeColor = `rgba(0,0,0,${opacity})`

  const svgPattern = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
    <path d="M ${size} 0 L 0 0 0 ${size}" fill="none" stroke="${strokeColor}" stroke-width="1" />
  </svg>`
  const encodedSvg = `data:image/svg+xml,${encodeURIComponent(svgPattern)}`
  const pattern = `url("${encodedSvg}") center repeat`

  return (
    <div
      className={`pointer-events-none absolute inset-0 z-0 ${tinted ? 'bg-highlight' : 'dark:invert'} ${className}`}
      style={
        tinted
          ? { mask: pattern, WebkitMask: pattern }
          : { background: pattern }
      }
    />
  )
}
