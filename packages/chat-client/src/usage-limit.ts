export function isUsageWindow(hours: unknown): hours is number {
  return typeof hours === 'number' && Number.isSafeInteger(hours) && hours > 0
}

// The length of a subscriber's chat usage limit, as the user is told it. The
// control plane sets the limit itself; this names it in the copy.
export function usageLabel(windowHours?: number): string {
  return isUsageWindow(windowHours) ? `${windowHours}-hour usage` : 'Usage'
}

export function usageLimit(windowHours?: number): string {
  return `${usageLabel(windowHours).toLowerCase()} limit`
}
