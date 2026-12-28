// These functions are serialized into the inspected document. All arguments
// travel as CDP values; page content is never interpolated into executable code.
export function inspectElement(this: Element) {
  const box = this.getBoundingClientRect()
  const style = getComputedStyle(this)
  const input = this instanceof HTMLInputElement ? this : undefined
  const sensitive =
    input?.type === 'password' ||
    /(?:^|\s)(?:cc-|one-time-code|current-password|new-password)/i.test(
      this.getAttribute('autocomplete') || '',
    )
  const visibleLeft = Math.max(0, box.left)
  const visibleRight = Math.min(innerWidth, box.right)
  const visibleTop = Math.max(0, box.top)
  const visibleBottom = Math.min(innerHeight, box.bottom)
  const inViewport = visibleRight > visibleLeft && visibleBottom > visibleTop
  const centerX = box.left + box.width / 2
  const centerY = box.top + box.height / 2
  const x = inViewport
    ? (visibleLeft + visibleRight) / 2
    : Math.max(0, Math.min(innerWidth - 1, centerX))
  const y = inViewport
    ? (visibleTop + visibleBottom) / 2
    : Math.max(0, Math.min(innerHeight - 1, centerY))
  let hit = this.ownerDocument.elementFromPoint(x, y)
  const roots: ShadowRoot[] = []
  for (
    let root = this.getRootNode();
    root instanceof ShadowRoot;
    root = root.host.getRootNode()
  )
    roots.unshift(root)
  for (const root of roots) {
    if (hit !== root.host) break
    hit = root.elementFromPoint(x, y)
  }
  while (hit?.shadowRoot) {
    const nested = hit.shadowRoot.elementFromPoint(x, y)
    if (!nested || nested === hit) break
    hit = nested
  }
  let withinTarget = false
  for (let element = hit; element;) {
    if (element === this) {
      withinTarget = true
      break
    }
    const root = element.getRootNode()
    element =
      element.parentElement || (root instanceof ShadowRoot ? root.host : null)
  }
  // What lies over the element, by the words it shows, as coverName reads
  // them.
  const cover =
    hit && !withinTarget
      ? (
          hit.getAttribute('aria-label') ||
          (hit instanceof HTMLElement ? hit.innerText : hit.textContent) ||
          ''
        )
          .replace(/[\s\p{Pi}\p{Pf}"'＂″〝〞„‟❝❞]+/gu, ' ')
          .trim()
      : ''
  // A slider covered only by another handle of its own, as two handles of a
  // range are where they meet, which keys reach all the same.
  const SLIDER = '[role="slider"], input[type="range"]'
  const other = hit && !withinTarget ? hit.closest(SLIDER) : null
  const html = this.ownerDocument.documentElement
  const body = this.ownerDocument.body
  const near = (levels: number) => {
    const ancestors: Element[] = []
    for (
      let ancestor = this.parentElement;
      ancestor &&
      ancestor !== body &&
      ancestor !== html &&
      ancestors.length < levels;
      ancestor = ancestor.parentElement
    )
      ancestors.push(ancestor)
    return ancestors
  }
  const widget = near(3)
  // Something no larger than the element itself, as its own placeholder or
  // a handle beside it is, and not a dialog or a banner over the page.
  const area = (element: Element) => {
    const rect = element.getBoundingClientRect()
    return rect.width * rect.height
  }
  const small = (element: Element | null) =>
    !!element && area(element) <= Math.max(area(this), 1) * 2
  // A box the page marks as one control with the field in it, as a search
  // box it draws is.
  const FIELD_BOX =
    '[role="combobox"], [role="searchbox"], [role="textbox"], [role="spinbutton"]'
  const label = hit && !withinTarget ? hit.closest('label') : null
  return {
    cover: Array.from(cover).slice(0, 40).join(''),
    // What lies over the element is its own, as a placeholder is: no larger
    // than it, and in a label of it or in a box the page marks as its
    // control. Anything else over it hides it.
    coverNear:
      !!hit &&
      !withinTarget &&
      small(hit) &&
      ((label instanceof HTMLLabelElement && label.control === this) ||
        near(2).some(
          (ancestor) => ancestor.contains(hit) && ancestor.matches(FIELD_BOX),
        )),
    coveredByTwin:
      !!other &&
      other !== this &&
      this.matches(SLIDER) &&
      small(other) &&
      widget.some((ancestor) => ancestor.contains(other)),
    // Shown, as no transparent or hidden element around it keeps it from
    // being.
    opaque: this.checkVisibility({
      opacityProperty: true,
      visibilityProperty: true,
    }),
    connected: this.isConnected,
    inViewport,
    visible:
      box.width > 0 &&
      box.height > 0 &&
      style.visibility === 'visible' &&
      style.display !== 'none',
    covered: !withinTarget,
    disabled: this.matches(':disabled, [aria-disabled="true"]'),
    sensitive,
  }
}

// The words a page element shows, which a refusal names it by when it lies
// over what the task points at, as inspectElement reads them.
export function coverName(this: Element): string {
  const words = (
    this.getAttribute('aria-label') ||
    (this instanceof HTMLElement ? this.innerText : this.textContent) ||
    ''
  )
    .replace(/[\s\p{Pi}\p{Pf}"'＂″〝〞„‟❝❞]+/gu, ' ')
    .trim()
  return Array.from(words).slice(0, 40).join('')
}

// Whether an element shows plainly where it is: within the viewport, with a
// size, and with no more than half of it faded away by it or what holds it.
// A field typed into and a frame it lies in must show so.
export function shownPlainly(this: Element): boolean {
  if (
    !this.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  )
    return false
  let opacity = 1
  for (let element: Element | null = this; element;) {
    opacity *= Number(getComputedStyle(element).opacity)
    const root = element.getRootNode()
    element =
      element.parentElement || (root instanceof ShadowRoot ? root.host : null)
  }
  const box = this.getBoundingClientRect()
  const view = this.ownerDocument.defaultView!
  return (
    opacity >= 0.5 &&
    box.width > 0 &&
    box.height > 0 &&
    box.right > 0 &&
    box.bottom > 0 &&
    box.left < view.innerWidth &&
    box.top < view.innerHeight
  )
}

// The label a person clicks for a checkbox, radio button or select that the
// page draws over or hides: one the browser ties to the control, that shows,
// and whose words, if it has any, are among those the control is named by.
// A label that says something other than what the task was told it acts on
// is not used.
export function visibleLabel(this: Element, name: string): Element | null {
  const control = this
  if (!(
    (control instanceof HTMLInputElement &&
      (control.type === 'checkbox' || control.type === 'radio')) ||
    control instanceof HTMLSelectElement
  ))
    return null
  // The words of a text, in any order: a control's name can hold its
  // label's words around those of its own value.
  const words = (text: string) =>
    new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
  const shows = (element: Element) =>
    element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  // The words of a label that a person sees, apart from those of the
  // control within it, such as a select's options.
  const shown = (node: Node): string =>
    node === control
      ? ''
      : node.nodeType === Node.TEXT_NODE
        ? (node as Text).data
        : node instanceof Element && shows(node)
          ? Array.from(node.childNodes, shown).join(' ')
          : ''
  // The label itself shows with no more than half of it faded away.
  const faded = (element: Element) => {
    let opacity = 1
    for (let current: Element | null = element; current;) {
      opacity *= Number(getComputedStyle(current).opacity)
      const root = current.getRootNode()
      current =
        current.parentElement || (root instanceof ShadowRoot ? root.host : null)
    }
    return opacity < 0.5
  }
  const named = words(name)
  for (const label of Array.from(control.labels ?? [])) {
    if (label.control !== control || !shows(label) || faded(label)) continue
    if ([...words(shown(label))].every((word) => named.has(word))) return label
  }
  return null
}

// Whether a press on a label reaches its control the way a person's does: on
// the label itself, or on what it holds only to show, such as words, a box or
// a picture. Anything in it that could take the press itself, as a link,
// another control or another label could, does not count.
export function plainHit(
  this: Element,
  node: Node | null,
  control: Element,
): boolean {
  const TAKES_INPUT =
    'a[href], area[href], button, input, select, textarea, summary, details, label, audio[controls], video[controls], iframe, object, embed, [contenteditable]:not([contenteditable="false"]), [onclick], [tabindex]'
  const SHOWN_ROLES = ['presentation', 'none', 'generic', 'img', 'text']
  for (let current = node; current;) {
    // The control itself takes the press as its label would pass it on.
    if (current === this || current === control) return true
    if (current instanceof Element) {
      const role = current.getAttribute('role')?.trim().toLowerCase()
      if (
        current.matches(TAKES_INPUT) ||
        (role !== undefined && !SHOWN_ROLES.includes(role))
      )
        return false
    }
    const root = current.getRootNode()
    current =
      current.parentNode || (root instanceof ShadowRoot ? root.host : null)
  }
  return false
}

// The element that has focus in this frame's document, through the shadow
// trees it lies in. A frame whose focus lies in a frame within it, or which
// does not have the focus, has none of its own.
export function focusedElement(): Element | null {
  if (!document.hasFocus()) return null
  let focused = document.activeElement
  while (focused?.shadowRoot?.activeElement)
    focused = focused.shadowRoot.activeElement
  if (
    !focused ||
    focused === document.body ||
    focused === document.documentElement ||
    focused instanceof HTMLIFrameElement ||
    focused.localName === 'frame' ||
    focused.localName === 'object' ||
    focused.localName === 'embed'
  )
    return null
  return focused
}

// Whether the element, or something in it or in its shadow trees, has the
// focus, by the document's own record of it, which it keeps while its window
// is in the background. A focus inside a closed shadow tree shows only at the
// tree's host.
export function hasFocus(this: Element): boolean {
  let active = this.ownerDocument.activeElement
  while (active?.shadowRoot?.activeElement)
    active = active.shadowRoot.activeElement
  if (!active) return false
  for (
    let node: Node | null = active;
    node;
    node = node instanceof ShadowRoot ? node.host : node.parentNode
  )
    if (node === this) return true
  for (
    let root = this.getRootNode();
    root instanceof ShadowRoot;
    root = root.host.getRootNode()
  )
    if (root.host === active) return true
  return false
}

// The value of a slider the page draws, and the range it takes, as it tells
// assistive technology. A native range input is set as a value instead.
export function sliderState(this: Element) {
  if (this instanceof HTMLInputElement) return null
  const number = (name: string, fallback: number) => {
    const value = this.getAttribute(name)
    return value === null || value.trim() === '' ? fallback : Number(value)
  }
  const now = number('aria-valuenow', Number.NaN)
  if (!Number.isFinite(now)) return null
  return {
    now,
    min: number('aria-valuemin', 0),
    max: number('aria-valuemax', 100),
    focused: (() => {
      let active = this.ownerDocument.activeElement
      while (active?.shadowRoot?.activeElement)
        active = active.shadowRoot.activeElement
      return active === this
    })(),
  }
}

// The center of the part of an element within the viewport: of the open
// modal dialog, where a scroll that names no element turns the wheel.
export function visibleCenter(this: Element) {
  const view = this.ownerDocument.defaultView!
  const box = this.getBoundingClientRect()
  const left = Math.max(0, box.left)
  const right = Math.min(view.innerWidth, box.right)
  const top = Math.max(0, box.top)
  const bottom = Math.min(view.innerHeight, box.bottom)
  if (right <= left || bottom <= top) return null
  return { x: (left + right) / 2, y: (top + bottom) / 2 }
}

export function includesHit(this: Element, node: Node | null): boolean {
  for (let current = node; current;) {
    if (current === this) return true
    const root = current.getRootNode()
    current =
      current.parentNode || (root instanceof ShadowRoot ? root.host : null)
  }
  return false
}

export async function selectText(this: Element): Promise<boolean> {
  if (
    (this instanceof HTMLInputElement &&
      /^(?:text|search|url|tel|email|password|number)$/.test(this.type)) ||
    this instanceof HTMLTextAreaElement
  ) {
    if (this.readOnly) return false
    this.select()
    return true
  }
  if (this instanceof HTMLElement && this.isContentEditable) {
    const selection = this.ownerDocument.getSelection()
    if (!selection) return false
    selection.selectAllChildren(this)
    await new Promise<number>((resolve) => requestAnimationFrame(resolve))
    return true
  }
  return false
}

export async function holdsText(this: Element, text: string) {
  // A controlled field can restore its value when the page renders the edit.
  await new Promise<number>((resolve) => requestAnimationFrame(resolve))
  if (!this.isConnected) return
  const expected = text.replace(/\r\n?/g, '\n')
  if (this instanceof HTMLInputElement || this instanceof HTMLTextAreaElement)
    return this.value === expected
  if (!(this instanceof HTMLElement && this.isContentEditable)) return

  // Chrome can represent a blank line as a block containing a br. Both
  // contribute a line break to innerText, and spaces may be nonbreaking.
  const rendered = this.innerText
    .replaceAll('\u200b', '')
    .replaceAll('\u00a0', ' ')
  const plain = expected.replaceAll('\u200b', '').replaceAll('\u00a0', ' ')
  const trimmed = rendered.replace(/\n$/, '')
  if (plain === '') return trimmed === ''
  return (
    rendered === plain ||
    trimmed === plain ||
    rendered ===
      plain
        .split('\n')
        .map((line) => line || '\n')
        .join('\n') ||
    trimmed === plain.split('\n').join('\n\n') ||
    trimmed ===
      plain
        .split('\n')
        .map((line) => line || '\n')
        .join('\n\n')
  )
}

export function chooseOption(this: Element, value: string) {
  if (!(this instanceof HTMLSelectElement)) {
    if (this.matches('[role="listbox"]')) return { open: false }
    if (this.matches('[role="combobox"], [aria-haspopup="listbox"]'))
      return { open: this.ariaExpanded !== 'true' }
    return false
  }
  const options = Array.from(this.options).filter(
    (option) => !option.matches(':disabled, [aria-disabled="true"]'),
  )
  const exact = options.filter((option) => option.value === value)
  const normalized = (text: string) => text.trim().replace(/\s+/g, ' ')
  const matches = exact.length
    ? exact
    : options.filter((option) => normalized(option.label) === normalized(value))
  if (matches.length !== 1) return false
  const selected = matches[0]
  this.selectedIndex = selected.index
  this.dispatchEvent(new Event('input', { bubbles: true }))
  this.dispatchEvent(new Event('change', { bubbles: true }))
  return selected.selected
}

// A popup can live outside the combobox and replace its items as it opens or
// scrolls. Only look inside the control and the lists it explicitly owns.
export async function listOption(
  this: Element,
  value: string,
  timeoutMs: number,
) {
  const root = this.getRootNode()
  if (!(root instanceof Document || root instanceof ShadowRoot)) return
  const normalized = (text: string) => text.trim().replace(/\s+/g, ' ')
  const label = normalized(value)
  const deadline = performance.now() + timeoutMs
  let previous: Element | undefined
  while (this.isConnected && performance.now() < deadline) {
    const drawn = await new Promise<boolean>((resolve) => {
      const frame = requestAnimationFrame(() => {
        clearTimeout(timer)
        resolve(true)
      })
      const timer = setTimeout(() => {
        cancelAnimationFrame(frame)
        resolve(false)
      }, deadline - performance.now())
    })
    if (!drawn || !this.isConnected) return
    const lists = new Set([this])
    for (const attribute of ['aria-controls', 'aria-owns']) {
      for (const id of this.getAttribute(attribute)?.split(/\s+/) ?? []) {
        const list = root.getElementById(id)
        if (list?.matches('[role="listbox"]')) lists.add(list)
      }
    }
    const exact = new Set<HTMLElement>()
    const labels = new Set<HTMLElement>()
    for (const list of lists)
      for (const option of list.querySelectorAll<HTMLElement>(
        '[role="option"]',
      )) {
        const byValue =
          option.getAttribute('value') === value ||
          option.dataset.value === value
        if (
          !byValue &&
          (!label || normalized(option.ariaLabel || option.innerText) !== label)
        )
          continue
        if (
          !option.checkVisibility({
            visibilityProperty: true,
            opacityProperty: true,
          }) ||
          option.closest(
            '[aria-hidden="true"], [aria-disabled="true"], :disabled, [inert]',
          )
        )
          continue
        if (byValue) exact.add(option)
        else labels.add(option)
      }
    const matches = exact.size ? exact : labels
    if (matches.size > 1) return
    const [option] = matches
    if (option && option === previous) return option
    option?.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
      behavior: 'instant',
    })
    previous = option
  }
}

// Inputs a value is picked in rather than typed into, set as pinchtab's fill
// sets them: through the native setter, which frameworks that track the value
// do not intercept.
export function setValue(this: Element, value: string): string | undefined {
  if (
    !(this instanceof HTMLInputElement) ||
    !/^(?:color|range|date|time|datetime-local|month|week)$/.test(this.type) ||
    this.readOnly
  )
    return
  const assign = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )?.set
  const before = this.value
  assign?.call(this, value)
  // The browser puts its default in place of a value the input cannot hold.
  const held =
    this.type === 'range'
      ? value.trim() !== '' && Number(this.value) === Number(value)
      : this.type === 'color'
        ? this.value === value.toLowerCase()
        : !value || this.value !== ''
  if (!held) {
    assign?.call(this, before)
    return
  }
  const accepted = this.value
  this.dispatchEvent(new Event('input', { bubbles: true }))
  this.dispatchEvent(new Event('change', { bubbles: true }))
  return accepted
}

// Writes a text input or textarea without focusing it, for fields where focus
// triggers another extension's autofill frame and detaches the debugger.
export function setTextValue(this: Element, value: string): boolean {
  if (this instanceof HTMLElement && this.isContentEditable) {
    const inputType = value ? 'insertText' : 'deleteContentBackward'
    const allowed = this.dispatchEvent(
      new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        composed: true,
        inputType,
        data: value || null,
      }),
    )
    if (!allowed) return true
    this.textContent = value
    this.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        composed: true,
        inputType,
        data: value || null,
      }),
    )
    return true
  }
  if (
    !(
      (this instanceof HTMLInputElement &&
        /^(?:text|search|url|tel|email|password|number)$/.test(this.type)) ||
      this instanceof HTMLTextAreaElement
    ) ||
    this.readOnly
  )
    return false
  const proto =
    this instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype
  const assign = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  if (!assign) return false
  const inputType = value ? 'insertText' : 'deleteContentBackward'
  const allowed = this.dispatchEvent(
    new InputEvent('beforeinput', {
      bubbles: true,
      cancelable: true,
      composed: true,
      inputType,
      data: value || null,
    }),
  )
  if (!allowed) return true
  const max = this.maxLength
  const next = max >= 0 ? value.slice(0, max) : value
  assign.call(this, next)
  this.dispatchEvent(
    new InputEvent('input', {
      bubbles: true,
      composed: true,
      inputType,
      data: value || null,
    }),
  )
  this.dispatchEvent(new Event('change', { bubbles: true }))
  return true
}

// Blurs another focused text field that may be anchoring an autofill popup
// over this element, without disturbing a combobox whose popup owns it.
export function dismissFieldPopup(this: Element): boolean {
  const active = this.ownerDocument.activeElement
  if (
    !(active instanceof HTMLElement) ||
    active === this ||
    active.contains(this) ||
    this.contains(active)
  )
    return false
  if (!(
    (active instanceof HTMLInputElement &&
      /^(?:text|search|url|tel|email|password|number)$/.test(active.type)) ||
    active instanceof HTMLTextAreaElement
  ))
    return false
  const root = this.getRootNode()
  if (root instanceof Document || root instanceof ShadowRoot) {
    for (const attribute of ['aria-controls', 'aria-owns']) {
      for (const id of active.getAttribute(attribute)?.split(/\s+/) ?? []) {
        const owned = root.getElementById(id)
        if (owned?.contains(this)) return false
      }
    }
  }
  active.blur()
  return true
}

export function stableViewport(
  frames: number,
  timeoutMs: number,
): Promise<boolean> {
  return new Promise((resolve) => {
    let previous = ''
    let stable = 0
    let frame: number
    const finish = (ready: boolean) => {
      clearTimeout(timer)
      cancelAnimationFrame(frame)
      resolve(ready)
    }
    const timer = setTimeout(() => finish(false), timeoutMs)
    const inspect = () => {
      const v = visualViewport
      const current = JSON.stringify([
        innerWidth,
        innerHeight,
        scrollX,
        scrollY,
        devicePixelRatio,
        v?.width,
        v?.height,
        v?.offsetLeft,
        v?.offsetTop,
        v?.scale,
      ])
      stable = current === previous ? stable + 1 : 0
      previous = current
      if (stable >= frames) finish(true)
      else frame = requestAnimationFrame(inspect)
    }
    frame = requestAnimationFrame(inspect)
  })
}

export function stableElement(
  this: Element,
  frames: number,
  timeoutMs: number,
): Promise<boolean> {
  return new Promise((resolve) => {
    let previous = ''
    let stable = 0
    let frame: number
    const finish = (ready: boolean) => {
      clearTimeout(timer)
      cancelAnimationFrame(frame)
      resolve(ready)
    }
    const timer = setTimeout(() => finish(false), timeoutMs)
    // A frame sandboxed without scripts calls back as it is drawn, but never
    // on a timer, so the frames keep the time as well.
    const deadline = performance.now() + timeoutMs
    const inspect = () => {
      if (!this.isConnected || performance.now() >= deadline) {
        finish(false)
        return
      }
      const box = this.getBoundingClientRect()
      const current = JSON.stringify([
        box.x,
        box.y,
        box.width,
        box.height,
        innerWidth,
        innerHeight,
      ])
      stable = current === previous ? stable + 1 : 0
      previous = current
      if (stable >= frames) finish(true)
      else frame = requestAnimationFrame(inspect)
    }
    frame = requestAnimationFrame(inspect)
  })
}

// Brings an element that is not wholly in view to the middle of it by
// degrees, for the user to follow, and waits for the page to come to rest:
// for no scroll to have happened in so many frames. An element in view is
// left where it is.
export function glideIntoView(
  this: Element,
  restFrames: number,
  timeoutMs: number,
  recenter: boolean,
): Promise<void> {
  return new Promise((resolve) => {
    let frame = 0
    let atRest = 0
    const scrolled = () => {
      atRest = 0
    }
    const finish = () => {
      clearTimeout(timer)
      cancelAnimationFrame(frame)
      observer.disconnect()
      removeEventListener('scroll', scrolled, true)
      resolve()
    }
    const timer = setTimeout(finish, timeoutMs)
    const rest = () => {
      if (++atRest > restFrames) finish()
      else frame = requestAnimationFrame(rest)
    }
    const observer = new IntersectionObserver(([entry]) => {
      observer.disconnect()
      if (entry.intersectionRatio === 1 && !recenter) {
        finish()
        return
      }
      addEventListener('scroll', scrolled, true)
      this.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
        inline: 'center',
      })
      frame = requestAnimationFrame(rest)
    })
    observer.observe(this)
  })
}

// The mark a task leaves on the tab it works in, for the user to follow: a
// glow around the edge of the page, and, once the task points at something,
// a cursor that travels there and pulses where it presses. The mark takes no
// input from the page it lies over, and it changes inside its own shadow
// tree, where the page's scripts do not watch.
export function markPage(
  tag: string,
  look: {
    ink: string
    glow: string
    edge: string
    tilePx: number
    depthPx: number
  },
  // The task the mark is of.
  task: string,
  point: {
    x: number
    y: number
    press: boolean
    minTravelMs: number
    maxTravelMs: number
    pxPerMs: number
  } | null,
): Promise<boolean> {
  const SVG = 'http://www.w3.org/2000/svg'
  const CURSOR_PX = 36
  // Where the arrow's tip sits in its drawing, which is 24 units across.
  const TIP_X = (CURSOR_PX * 4) / 24
  const TIP_Y = (CURSOR_PX * 2) / 24
  const PULSE_PX = 64
  const PRESS_MS = 320
  const RING_MS = 650
  const PULSE_MS = 450
  const EDGE_TRAVEL_MS = 1800
  // How long past its travel time a cursor that never arrives is waited for.
  const LATE_MS = 100
  let host = document.documentElement.querySelector<HTMLElement>(
    `:scope > ${tag}`,
  )
  // A mark another task left on the page is not this task's to show: it is
  // drawn as that task drew it.
  if (!host?.shadowRoot || host.dataset.task !== task) {
    host?.remove()
    const created = document.createElement(tag)
    host = created
    created.setAttribute('aria-hidden', 'true')
    created.dataset.task = task
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(
      ':host{all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;overflow:hidden;contain:strict}' +
        '#layer{position:absolute;inset:0}' +
        // A line and a glow in each of two shades, so that one of them shows
        // on a page of any color.
        `#ring{border:3px solid ${look.ink};box-shadow:0 0 0 1px ${look.glow}}` +
        // The fade and dots share one ink. Only the dots travel along the edge.
        `#glow{position:absolute;inset:0;color:${look.ink};opacity:.9}` +
        '#glow::before{content:"";position:absolute;inset:0;box-shadow:inset 0 0 20px 4px,inset 0 0 48px 10px;opacity:.55}' +
        `#glow>div{position:absolute;left:0;top:0;width:calc(100vmax + ${look.tilePx}px);height:${look.depthPx}px;transform-origin:0 0;background:${look.edge}}` +
        '#glow>#right{left:100%;rotate:90deg}' +
        '#glow>#bottom{left:100%;top:100%;rotate:180deg}' +
        '#glow>#left{top:100%;rotate:270deg}' +
        `@keyframes drift{from{transform:translateX(-${look.tilePx}px)}to{transform:translateX(0)}}` +
        `@media (prefers-reduced-motion:no-preference){#glow:not([data-capture])>div{animation:drift ${EDGE_TRAVEL_MS}ms linear infinite}}` +
        '#arrow,#ring,#pulse{position:absolute;left:0;top:0}' +
        // The cursor is not shown before the task has pointed. It is left out
        // rather than hidden, so that it is out of sight with the layer.
        `#arrow{width:${CURSOR_PX}px;height:${CURSOR_PX}px;display:none;transform-origin:${TIP_X}px ${TIP_Y}px;filter:drop-shadow(0 2px 4px rgb(0 0 0/.35))}` +
        `#ring,#pulse{width:${PULSE_PX}px;height:${PULSE_PX}px;margin:${-PULSE_PX / 2}px 0 0 ${-PULSE_PX / 2}px;box-sizing:border-box;border-radius:50%;opacity:0}` +
        `#pulse{background:${look.ink}}`,
    )
    const tree = created.attachShadow({ mode: 'open' })
    tree.adoptedStyleSheets = [sheet]
    const part = (id: string, ...parts: Element[]) => {
      const element = document.createElement('div')
      element.id = id
      element.append(...parts)
      return element
    }
    const shape = (
      name: string,
      attributes: Record<string, string | number>,
      ...parts: Element[]
    ) => {
      const element = document.createElementNS(SVG, name)
      for (const [attribute, value] of Object.entries(attributes))
        element.setAttribute(attribute, String(value))
      element.append(...parts)
      return element
    }
    // Only the moving cursor layer leaves the capture. The translucent edge
    // stays in place, identical for the screenshot and its coordinate checks.
    // Each capture freezes the dots at the start of their repeating pattern.
    tree.append(
      part('glow', part('top'), part('right'), part('bottom'), part('left')),
      part(
        'layer',
        part('pulse'),
        part('ring'),
        shape(
          'svg',
          { id: 'arrow', viewBox: '0 0 24 24' },
          shape('path', {
            d: 'M4 2v17l4.6-4.1 3 6.7 2.7-1.2-3-6.6h6.2z',
            fill: look.ink,
            stroke: '#fff',
            'stroke-width': 1.5,
            'stroke-linejoin': 'round',
          }),
        ),
      ),
    )
    document.documentElement.append(created)
  }
  const tree = host.shadowRoot!
  const layer = tree.getElementById('layer') as HTMLElement
  layer.style.visibility = ''
  if (!point) return Promise.resolve(true)
  const { x, y, press, minTravelMs, maxTravelMs, pxPerMs } = point
  const arrow = tree.getElementById('arrow') as unknown as SVGElement
  const ring = tree.getElementById('ring') as HTMLElement
  const pulse = tree.getElementById('pulse') as HTMLElement
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  const at = `translate(${x}px, ${y}px)`
  const to = `translate(${x - TIP_X}px, ${y - TIP_Y}px)`
  // The cursor travels only from a point it was at to another, for longer
  // the farther it goes.
  const from = arrow.style.transform
  const distance = Math.hypot(
    x - Number(arrow.dataset.x),
    y - Number(arrow.dataset.y),
  )
  arrow.dataset.x = String(x)
  arrow.dataset.y = String(y)
  arrow.style.display = 'block'
  arrow.style.transform = to
  ring.style.transform = at
  pulse.style.transform = at
  const travel =
    !from || !distance || still
      ? 0
      : Math.min(maxTravelMs, Math.max(minTravelMs, distance / pxPerMs))
  const arrived = travel
    ? Promise.race([
        arrow.animate([{ transform: from }, { transform: to }], {
          duration: travel,
          easing: 'cubic-bezier(0.65, 0, 0.35, 1)',
        }).finished,
        new Promise((resolve) => setTimeout(resolve, travel + LATE_MS)),
      ])
    : Promise.resolve()
  return arrived.then(() => {
    // Where it presses, the cursor dips and a pulse spreads from its tip.
    if (press && !still) {
      arrow.animate(
        [
          { transform: `${to} scale(1)` },
          { transform: `${to} scale(0.78)`, offset: 0.4 },
          { transform: `${to} scale(1)` },
        ],
        { duration: PRESS_MS, easing: 'ease-in-out' },
      )
      pulse.animate(
        [
          { opacity: 0.4, transform: `${at} scale(0.15)` },
          { opacity: 0, transform: `${at} scale(1)` },
        ],
        { duration: PULSE_MS, easing: 'ease-out' },
      )
      ring.animate(
        [
          { opacity: 0.9, transform: `${at} scale(0.2)` },
          { opacity: 0, transform: `${at} scale(1.5)` },
        ],
        { duration: RING_MS, easing: 'ease-out' },
      )
    }
    return true
  })
}

// Takes the task's mark out of sight, as while the page is captured, or
// brings it back. Says whether the page has one.
// Only the cursor and its click effects are hidden. The dithered border stays visible.
export function hideMark(tag: string, hidden: boolean): boolean {
  const FADE_MS = 200
  const tree = document.documentElement.querySelector(
    `:scope > ${tag}`,
  )?.shadowRoot
  if (!tree) return false
  const layer = tree.getElementById('layer')
  if (!layer) return false
  // Align the dots to the same grid for each pixel comparison.
  tree.getElementById('glow')?.toggleAttribute('data-capture', hidden)
  layer.style.visibility = hidden ? 'hidden' : ''
  // It comes back gently, where it left at once to be out of the capture.
  if (!hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches)
    layer.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: FADE_MS,
      easing: 'ease-out',
    })
  return true
}

// Takes the task's mark out of the page's layout, or puts it back: a check of
// what lies over part of the page, counting what takes no input, would
// otherwise find the mark, which lies over all of it.
export function layMark(tag: string, laid: boolean): boolean {
  const host = document.documentElement.querySelector<HTMLElement>(
    `:scope > ${tag}`,
  )
  if (!host) return false
  host.style.display = laid ? '' : 'none'
  return true
}

export function removeMark(tag: string) {
  document.documentElement.querySelector(`:scope > ${tag}`)?.remove()
}

// The open modal dialog the user's attention is on: of the visible ones, the
// innermost that most of the points across it reach, after PinchTab.
export function topmostModal(this: Document): Element | null {
  const view = this.defaultView!
  const candidates = new Set<Element>()
  const composedParent = (node: Node): Node | null =>
    node.parentNode || (node instanceof ShadowRoot ? node.host : null)
  const composedContains = (ancestor: Node, node: Node | null) => {
    for (let current = node; current; current = composedParent(current))
      if (current === ancestor) return true
    return false
  }
  const visit = (root: Document | ShadowRoot) => {
    for (const element of root.querySelectorAll('dialog, [aria-modal="true"]'))
      candidates.add(element)
    for (const element of root.querySelectorAll('*'))
      if (element.shadowRoot) visit(element.shadowRoot)
  }
  visit(this)
  const visible = [...candidates].filter((element) => {
    if (!element.isConnected) return false
    let nativeModal = false
    try {
      nativeModal = element.matches(':modal')
    } catch {
      // A browser without :modal knows only aria-modal.
    }
    if (!nativeModal && element.getAttribute('aria-modal') !== 'true')
      return false
    for (
      let current: Node | null = element;
      current;
      current = composedParent(current)
    ) {
      if (!(current instanceof Element)) continue
      if (current.getAttribute('aria-hidden') === 'true') return false
      const style = view.getComputedStyle(current)
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.visibility === 'collapse' ||
        Number.parseFloat(style.opacity || '1') <= 0
      )
        return false
    }
    const box = element.getBoundingClientRect()
    return (
      box.width > 0 &&
      box.height > 0 &&
      box.right > 0 &&
      box.bottom > 0 &&
      box.left < view.innerWidth &&
      box.top < view.innerHeight
    )
  })
  const leaves = visible.filter(
    (candidate) =>
      !visible.some(
        (other) => other !== candidate && composedContains(candidate, other),
      ),
  )
  const points = new Map<string, [number, number]>()
  const addPoint = (x: number, y: number) => {
    x = Math.max(0, Math.min(view.innerWidth - 1, x))
    y = Math.max(0, Math.min(view.innerHeight - 1, y))
    points.set(`${Math.round(x)}:${Math.round(y)}`, [x, y])
  }
  const INSET = 0.2
  for (const element of leaves) {
    const box = element.getBoundingClientRect()
    const left = Math.max(0, box.left)
    const right = Math.min(view.innerWidth, box.right)
    const top = Math.max(0, box.top)
    const bottom = Math.min(view.innerHeight, box.bottom)
    const dx = (right - left) * INSET
    const dy = (bottom - top) * INSET
    addPoint((left + right) / 2, (top + bottom) / 2)
    addPoint(left + dx, top + dy)
    addPoint(right - dx, top + dy)
    addPoint(left + dx, bottom - dy)
    addPoint(right - dx, bottom - dy)
  }
  const deepHit = (x: number, y: number) => {
    let root: Document | ShadowRoot | null = this
    let hit: Element | null = null
    while (root) {
      const next: Element | null = root.elementFromPoint(x, y)
      if (!next || next === hit) break
      hit = next
      root = next.shadowRoot
    }
    return hit
  }
  let best: Element | null = null
  let bestHits = 0
  for (const candidate of leaves) {
    let hits = 0
    for (const [x, y] of points.values())
      if (composedContains(candidate, deepHit(x, y))) hits++
    if (hits > 0 && hits >= bestHits) {
      best = candidate
      bestHits = hits
    }
  }
  return best
}

// A heading reads as its section, up to the next heading of its level or above.
export function nodeText(this: HTMLElement) {
  if (this instanceof HTMLTextAreaElement || this instanceof HTMLInputElement) {
    const sensitive =
      (this instanceof HTMLInputElement && this.type === 'password') ||
      /(?:^|\s)(?:cc-|one-time-code|current-password|new-password)/i.test(
        this.getAttribute('autocomplete') || '',
      )
    return sensitive ? '' : this.value
  }
  const doc = this.ownerDocument
  const headings = Array.from(
    doc.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]'),
  )
  const level = (heading: Element) =>
    Number(heading.getAttribute('aria-level') || heading.tagName.slice(1)) || 2
  const at = headings.indexOf(this)
  if (at < 0) return this.innerText || this.textContent || ''
  const next = headings
    .slice(at + 1)
    .find((heading) => level(heading) <= level(this))
  const section = doc.createRange()
  section.selectNodeContents(doc.body)
  section.setStartBefore(this)
  if (next) section.setEndBefore(next)
  const parts: string[] = []
  const collect = (node: Node) => {
    if (!section.intersectsNode(node)) return
    const whole = doc.createRange()
    whole.selectNode(node)
    if (
      section.compareBoundaryPoints(Range.START_TO_START, whole) > 0 ||
      section.compareBoundaryPoints(Range.END_TO_END, whole) < 0
    )
      node.childNodes.forEach(collect)
    else if (node.nodeType === Node.TEXT_NODE) parts.push((node as Text).data)
    else if (node instanceof HTMLElement && node.checkVisibility())
      parts.push(node.innerText)
  }
  collect(section.commonAncestorContainer)
  return parts.join('\n')
}

// pinchtab's main-content extraction, read as rendered so that hidden text
// stays out.
export function readableText() {
  const strip =
    'nav, footer, aside, header, [role="navigation"], [role="banner"], ' +
    '[role="contentinfo"], [aria-hidden="true"], .ad, .ads, .advertisement, ' +
    '.sidebar, .cookie-banner, #cookie-consent, .popup, .modal, #SIvCob, ' +
    '[data-locale-picker], [role="listbox"], #Lb4nn, .language-selector, ' +
    '.locale-selector, [data-language-picker], #langsec-button'
  const visible = (element: Element) => {
    const style = getComputedStyle(element)
    if (style.display === 'none' || style.visibility === 'hidden') return false
    const rect = element.getBoundingClientRect()
    return rect.width > 0 || rect.height > 0
  }
  const firstVisible = (selector: string) =>
    Array.from(document.querySelectorAll(selector)).find(visible)
  const found =
    firstVisible('article') ||
    firstVisible('[role="main"]') ||
    firstVisible('main')
  if (found instanceof HTMLElement) return found.innerText
  const text = (node: Node): string =>
    node.nodeType === Node.TEXT_NODE
      ? (node as Text).data
      : !(node instanceof HTMLElement) ||
          node.matches(strip) ||
          !node.checkVisibility()
        ? ''
        : node.querySelector(strip)
          ? Array.from(node.childNodes, text).join('\n')
          : node.innerText
  return text(document.body)
}
