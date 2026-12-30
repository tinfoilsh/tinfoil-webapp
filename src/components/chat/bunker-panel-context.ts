import { createContext, useContext } from 'react'

// Id of the Bunker panel, for the `aria-controls` of the steps that open it.
export const BUNKER_PANEL_ID = 'bunker-panel'

type BunkerPanelContextValue = {
  // Opens the panel on the reply holding this step, at the step.
  open: (stepId: string) => void
  // The steps of the reply the open panel shows; none while it is closed.
  shownStepIds: ReadonlySet<string>
}

const BunkerPanelContext = createContext<BunkerPanelContextValue | null>(null)

export const BunkerPanelProvider = BunkerPanelContext.Provider

// The open chat's Bunker panel. Views without one, as a shared or printed
// chat, show Bunker steps as lines that open nothing.
export function useBunkerPanel(): BunkerPanelContextValue | null {
  return useContext(BunkerPanelContext)
}
