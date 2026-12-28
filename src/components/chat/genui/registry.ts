import type { GenUIWidget } from './types'
import { widget as ArtifactPreview } from './widgets/ArtifactPreview'
import { widget as Chart } from './widgets/Chart'
import { widget as Clock } from './widgets/Clock'
import { widget as Image } from './widgets/Image'
import { widget as LinkPreview } from './widgets/LinkPreview'
import { widget as Map } from './widgets/Map'
import { widget as MessageCompose } from './widgets/MessageCompose'
import { widget as Questions } from './widgets/Questions'
import { widget as RecipeCard } from './widgets/RecipeCard'
import { widget as SportsData } from './widgets/SportsData'
import { widget as StatCards } from './widgets/StatCards'
import { widget as Stock } from './widgets/Stock'
import { widget as Timeline } from './widgets/Timeline'
import { widget as Weather } from './widgets/Weather'

/**
 * Full widget list. Order affects nothing functionally but influences the
 * order of prompt hints presented to the model — keep frequently-useful
 * widgets near the top.
 */
export const GENUI_WIDGETS: GenUIWidget[] = [
  StatCards,
  Timeline,
  Chart,
  Image,
  LinkPreview,
  ArtifactPreview,
  Clock,
  RecipeCard,
  MessageCompose,
  SportsData,
  Stock,
  Weather,
  Map,
  Questions,
]

/**
 * Lookup table keyed by tool name.
 */
export const GENUI_WIDGETS_BY_NAME: Record<string, GenUIWidget> =
  Object.fromEntries(GENUI_WIDGETS.map((w) => [w.name, w]))
