import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// A keyboard reduces the available height. A pinch only magnifies it.
export function getUnzoomedViewportHeight() {
  const viewport = window.visualViewport
  return viewport ? viewport.height * viewport.scale : window.innerHeight
}
