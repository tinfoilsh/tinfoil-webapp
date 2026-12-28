import type { Protocol } from 'devtools-protocol'
import { continueWith, retryFrom } from './continuation'

// What a page observation carries and how it is written, after PinchTab's
// accessibility snapshot: https://github.com/pinchtab/pinchtab

// A sensitive field's content, at a width that does not tell its length.
export const MASKED_VALUE = '\u2022'.repeat(8)
const MASK = '\u2022'
export const BYTES_PER_TOKEN = 4
// Keeps long editor values from exceeding the snapshot token budget and losing
// their element ref in read observations.
const MAX_VALUE_PREVIEW_CHARS = 4_000

const INTERACTIVE_ROLES: ReadonlySet<string> = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'combobox',
  'listbox',
  'option',
  'checkbox',
  'radio',
  'switch',
  'slider',
  'spinbutton',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'tab',
  'treeitem',
  'gridcell',
  'ColorWell',
  'iframe',
  'Iframe',
])
// Kept beside the interactive roles: where the page is, not what it does.
const CONTEXT_ROLES: ReadonlySet<string> = new Set([
  'heading',
  'image',
  'cell',
  'columnheader',
  'rowheader',
  'caption',
  'figure',
])
// Live regions announce their text, as status messages and alerts do.
const ANNOUNCED_LIVE_SETTINGS: ReadonlySet<string> = new Set([
  'polite',
  'assertive',
])
const SKIPPED_ROLES: ReadonlySet<string> = new Set([
  'none',
  'generic',
  'InlineTextBox',
])
const FRAME_ROOT_ROLES: ReadonlySet<string> = new Set([
  'WebArea',
  'RootWebArea',
])
const CHECKED_MARKS: Readonly<Record<string, string>> = {
  true: ' [x]',
  false: ' [ ]',
  mixed: ' [/]',
}
const TIER_ACTIONABLE = 0
const TIER_CONTEXT = 1
const TIER_REMAINDER = 2

export type AXInput = {
  id: string
  childIds: string[]
  frameId: string
  // The element that hosts this node's frame, for a frame inside the page.
  frameOwner?: string
  // The DOM node, as it is known across reads; empty for a node without one.
  node: string
  ignored: boolean
  role: string
  name: string
  value: string
  properties: Protocol.Accessibility.AXProperty[]
  sensitive: boolean
}

export type SnapshotNode = {
  ref: string
  node: string
  role: string
  name: string
  value: string
  depth: number
  focused: boolean
  expanded?: boolean
  disabled: boolean
  checked?: string
  hidden: boolean
}

type Changes = {
  added: SnapshotNode[]
  changed: SnapshotNode[]
  removed: SnapshotNode[]
}

// The role a node is shown with. The element a rich-text editor such as a
// mail composer is typed in is a textbox, whatever role its markup gives it:
// it is the editable element that takes focus, which its contents do not.
export function roleOf(
  node: Pick<Protocol.Accessibility.AXNode, 'role' | 'properties'>,
): string {
  const role = String(node.role?.value ?? '')
  const has = (name: string) =>
    node.properties?.some((p) => p.name === name && !!p.value.value) ?? false
  return !INTERACTIVE_ROLES.has(role) &&
    !FRAME_ROOT_ROLES.has(role) &&
    has('editable') &&
    has('focusable')
    ? 'textbox'
    : role
}

const byteLength = (text: string) => new TextEncoder().encode(text).length
const estimateTokens = (bytes: number) => Math.floor(bytes / BYTES_PER_TOKEN)

const masked = (value: string) =>
  value.trim() && [...value.trim()].every((char) => char === MASK)
    ? MASKED_VALUE
    : value

export function buildSnapshot(
  nodes: AXInput[],
  interactive: boolean,
  maxDepth: number,
  scoped: boolean,
): SnapshotNode[] {
  const byId = new Map<string, AXInput>()
  const parents = new Map<string, string>()
  const byNode = new Map<string, string>()
  const frameRoots = new Map<string, string[]>()
  const owners = new Map<string, string>()
  for (const n of nodes) {
    byId.set(n.id, n)
    if (n.node) byNode.set(n.node, n.id)
    if (!frameRoots.has(n.frameId)) frameRoots.set(n.frameId, [])
    if (n.frameOwner && !owners.has(n.frameId))
      owners.set(n.frameId, n.frameOwner)
    for (const child of n.childIds) parents.set(child, n.id)
  }
  const isHidden = (id: string) => {
    for (
      let current: string | undefined = id, walk = parents.size + 1;
      current && walk > 0;
      current = parents.get(current), walk--
    )
      if (
        byId
          .get(current)
          ?.properties.some(
            (p) => p.name === 'hidden' && String(p.value.value) === 'true',
          )
      )
        return true
    return false
  }
  for (const n of nodes) {
    const parent = byId.get(parents.get(n.id) ?? '')
    if (!parent || parent.frameId !== n.frameId)
      frameRoots.get(n.frameId)!.push(n.id)
  }
  const frames = [...frameRoots.keys()]
  const rootFrame = frames.find((frame) => !owners.has(frame)) ?? frames[0]
  const topRoots: string[] = []
  const frameChildren = new Map<string, string[]>()
  for (const frame of frames) {
    const roots = frameRoots.get(frame)!
    const owner = byNode.get(owners.get(frame) ?? '')
    if (frame === rootFrame || !owner) topRoots.push(...roots)
    else
      frameChildren.set(owner, [...(frameChildren.get(owner) ?? []), ...roots])
  }
  if (!topRoots.length) topRoots.push(...nodes.map((n) => n.id))

  const flat: SnapshotNode[] = []
  const entry = (n: AXInput, depth: number): SnapshotNode => {
    const property = (name: string) =>
      String(n.properties.find((p) => p.name === name)?.value.value ?? '')
    const checked = property('checked')
    return {
      ref: `e${flat.length}`,
      node: n.node,
      role: n.role,
      name: n.name,
      value: n.sensitive ? (n.value ? MASKED_VALUE : '') : masked(n.value),
      depth,
      focused: property('focused') === 'true',
      expanded: property('expanded')
        ? property('expanded') === 'true'
        : undefined,
      disabled: property('disabled') === 'true',
      checked: checked in CHECKED_MARKS ? checked : undefined,
      hidden: isHidden(n.id),
    }
  }
  const visited = new Set<string>()
  const visit = (id: string, depth: number, announced = false) => {
    const n = byId.get(id)
    if (!n || visited.has(id)) return
    visited.add(id)
    if (maxDepth >= 0 && depth > maxDepth) return
    // Chrome includes every option of a closed native picker, even though
    // none is clickable. A read scoped to the picker shows the choices.
    if (
      !scoped &&
      n.role === 'MenuListPopup' &&
      byId
        .get(parents.get(id) ?? '')
        ?.properties.some(
          (p) => p.name === 'expanded' && p.value.value === false,
        )
    )
      return
    const live =
      announced ||
      n.properties.some(
        (p) =>
          p.name === 'live' &&
          ANNOUNCED_LIVE_SETTINGS.has(String(p.value.value)),
      )
    const skipped =
      n.ignored ||
      SKIPPED_ROLES.has(n.role) ||
      (!n.name && n.role === 'StaticText')
    if (
      !skipped &&
      (!interactive ||
        INTERACTIVE_ROLES.has(n.role) ||
        CONTEXT_ROLES.has(n.role) ||
        (live && n.name.trim() !== ''))
    )
      flat.push(entry(n, depth))
    // What a sensitive field contains would show what was entered in it.
    if (n.sensitive) return
    for (const child of n.childIds) visit(child, depth + 1, live)
    for (const root of frameChildren.get(id) ?? [])
      visitFrameRoot(root, depth + 1)
  }
  const visitFrameRoot = (id: string, depth: number) => {
    const n = byId.get(id)
    if (!n) return
    if (n.frameOwner && FRAME_ROOT_ROLES.has(n.role))
      for (const child of n.childIds) visit(child, depth)
    else visit(id, depth)
  }
  for (const root of topRoots) visit(root, 0)
  return flat
}

export function filterSubtree(nodes: AXInput[], scope: string): AXInput[] {
  const root = nodes.find((n) => n.node === scope)
  if (!root) return []
  const byId = new Map(nodes.map((n) => [n.id, n]))
  // A frame's document hangs from the element that holds it.
  const framed = new Map<string, string[]>()
  for (const n of nodes)
    if (n.frameOwner)
      framed.set(n.frameOwner, [...(framed.get(n.frameOwner) ?? []), n.id])
  const included = new Set([root.id])
  const queue = [root.id]
  for (let head = 0; head < queue.length; head++) {
    const n = byId.get(queue[head])
    for (const child of [
      ...(n?.childIds ?? []),
      ...(framed.get(n?.node || '') ?? []),
    ])
      if (!included.has(child)) {
        included.add(child)
        queue.push(child)
      }
  }
  return nodes.filter((n) => included.has(n.id))
}

const previewValue = (value: string) =>
  value.length > MAX_VALUE_PREVIEW_CHARS
    ? `${value.slice(0, MAX_VALUE_PREVIEW_CHARS)}… (${value.length} chars; use text with selector)`
    : value

const line = (n: SnapshotNode, marker = '') =>
  `${n.ref}:${n.role}${n.name ? ` ${JSON.stringify(n.name)}` : ''}${n.value ? ` val=${JSON.stringify(previewValue(n.value))}` : ''}${n.focused ? ' *' : ''}${n.checked ? CHECKED_MARKS[n.checked] : ''}${n.expanded === undefined ? '' : n.expanded ? ' [expanded]' : ' [collapsed]'}${n.disabled ? ' -' : ''}${n.hidden ? ' [hidden]' : ''}${marker}\n`

const tier = (n: SnapshotNode) =>
  INTERACTIVE_ROLES.has(n.role) || n.role === 'heading'
    ? TIER_ACTIONABLE
    : CONTEXT_ROLES.has(n.role)
      ? TIER_CONTEXT
      : TIER_REMAINDER

// Spends the budget on what can be acted on before what can be read, and
// keeps the nodes in the order the page has them.
function truncateToTokens(
  nodes: SnapshotNode[],
  maxTokens: number,
  start: number,
) {
  const ordered = nodes.toSorted((a, b) => tier(a) - tier(b))
  const keep = new Set<SnapshotNode>()
  let used = 0
  let oversized: number | undefined
  let next = start
  for (; next < ordered.length; next++) {
    const node = ordered[next]
    const cost = byteLength(line(node))
    if (estimateTokens(cost) > maxTokens) {
      oversized ??= next
      continue
    }
    if (estimateTokens(used + cost) > maxTokens) break
    keep.add(node)
    used += cost
  }
  return { nodes: nodes.filter((n) => keep.has(n)), next, oversized }
}

// Gives each DOM node one reference for as long as the book is kept: the next
// number the first time it is seen, the same one each time after.
export class RefBook {
  private readonly refs = new Map<string, string>()
  private next = 0

  rebind(nodes: SnapshotNode[]) {
    for (const n of nodes) {
      let ref = n.node ? this.refs.get(n.node) : undefined
      if (!ref) {
        ref = `e${this.next++}`
        if (n.node) this.refs.set(n.node, ref)
      }
      n.ref = ref
    }
  }
}

function diffSnapshot(previous: SnapshotNode[], current: SnapshotNode[]) {
  const key = (n: SnapshotNode) => n.node || `${n.role}:${n.name}`
  const before = new Map(previous.map((n) => [key(n), n]))
  const now = new Set(current.map(key))
  const changes: Changes = { added: [], changed: [], removed: [] }
  for (const n of current) {
    const old = before.get(key(n))
    if (!old) changes.added.push(n)
    else if (
      old.role !== n.role ||
      old.name !== n.name ||
      old.value !== n.value ||
      old.focused !== n.focused ||
      old.expanded !== n.expanded ||
      old.disabled !== n.disabled ||
      old.checked !== n.checked ||
      old.hidden !== n.hidden
    )
      changes.changed.push(n)
  }
  changes.removed = previous.filter((n) => !now.has(key(n)))
  return changes
}

function formatCompact(nodes: SnapshotNode[], changes?: Changes) {
  const added = new Set(changes?.added.map((n) => n.ref))
  const changed = new Set(changes?.changed.map((n) => n.ref))
  const text = nodes
    .map((n) =>
      line(n, added.has(n.ref) ? ' [+]' : changed.has(n.ref) ? ' [~]' : ''),
    )
    .join('')
  return text + removedLine(changes)
}

const removedLine = (changes?: Changes) =>
  changes?.removed.length
    ? `# removed: ${changes.removed.map((n) => n.ref).join(' ')}\n`
    : ''
const counts = (changes?: Changes) =>
  changes
    ? ` | +${changes.added.length} ~${changes.changed.length} -${changes.removed.length}`
    : ''

const TEXT_HINT = 'use text for prose'
const header = (
  title: string,
  url: string,
  count: number,
  interactive: boolean,
) =>
  `# ${title} | ${url} | ${count} nodes${interactive ? `, interactive only; ${TEXT_HINT}` : ''}`
const truncation = (next: number) =>
  ` (more nodes; ${continueWith('read', next)})`
const omissions = (first: number) =>
  ` (oversized nodes omitted; ${retryFrom(first)})`

// The observation of a page, and what it leaves for the next one: the nodes a
// diff is taken against, and the book of references. frame writes everything
// before the nodes from the header line; it is priced before nodes are chosen.
export function observe(input: {
  nodes: AXInput[]
  title: string
  url: string
  interactive: boolean
  depth: number
  maxTokens: number
  start: number
  scoped: boolean
  diff: boolean
  previous?: SnapshotNode[]
  book?: RefBook
  frame: (header: string) => string
}) {
  const flat = buildSnapshot(
    input.nodes,
    input.interactive,
    input.depth,
    input.scoped,
  )
  const book = input.book ?? new RefBook()
  book.rebind(flat)
  // A removed node is gone from the page, not left out to fit the budget.
  const found =
    input.diff && input.previous
      ? diffSnapshot(input.previous, flat)
      : undefined
  const reserve = Math.ceil(
    byteLength(
      input.frame(
        header(input.title, input.url, flat.length, input.interactive) +
          counts(found) +
          truncation(flat.length),
      ) + removedLine(found),
    ) / BYTES_PER_TOKEN,
  )
  const budget = input.maxTokens - reserve - 1
  let slice = truncateToTokens(flat, Math.max(budget, 0), input.start)
  if (slice.oversized !== undefined) {
    const hint = Math.ceil(byteLength(omissions(flat.length)) / BYTES_PER_TOKEN)
    slice = truncateToTokens(flat, Math.max(budget - hint, 0), input.start)
  }
  const { nodes, next, oversized } = slice
  const kept = new Set(nodes)
  const changes = found && {
    added: found.added.filter((n) => kept.has(n)),
    changed: found.changed.filter((n) => kept.has(n)),
    removed: found.removed,
  }
  return {
    text:
      input.frame(
        header(input.title, input.url, nodes.length, input.interactive) +
          counts(changes) +
          (next < flat.length ? truncation(next) : '') +
          (oversized !== undefined ? omissions(oversized) : ''),
      ) + formatCompact(nodes, changes),
    nodes,
    book,
  }
}
