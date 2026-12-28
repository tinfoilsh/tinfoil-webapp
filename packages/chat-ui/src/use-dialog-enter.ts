import { useEffect } from 'react'

const IME_COMPOSITION_KEY_CODE = 229

const INTERACTIVE_ENTER_SELECTOR = [
  'textarea',
  '[contenteditable="true"]',
  '[contenteditable=""]',
  '[contenteditable="plaintext-only"]',
  'a[href]',
  'button',
  'select',
  'summary',
  '[role="button"]',
  '[role="link"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="tab"]',
  '[role="combobox"]',
  '[role="listbox"]',
  '[role="treeitem"]',
  '[role="switch"]',
  '[aria-expanded="true"]',
].join(', ')

const NATIVE_ENTER_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'submit',
  'radio',
  'reset',
  'file',
  'image',
])

const PRIMARY_ACTION_SELECTOR = [
  'button[data-variant="default"]',
  'button[data-variant="solid"]',
  'a[data-variant="default"]',
  'a[data-variant="solid"]',
  'button.bg-primary:not([data-variant])',
  'a.bg-primary:not([data-variant])',
  'button[type="submit"]:not([data-variant="destructive"]):not([data-variant="outline"]):not([data-variant="landingOutline"]):not([data-variant="secondary"]):not([data-variant="ghost"]):not([data-variant="link"])',
].join(', ')

const activeDialogs: HTMLElement[] = []

function isElementVisible(element: HTMLElement): boolean {
  if (!element.isConnected) return false
  if (element.closest('[hidden], [aria-hidden="true"]')) return false
  if (typeof element.checkVisibility === 'function') {
    return element.checkVisibility({
      opacityProperty: true,
      visibilityProperty: true,
    })
  }
  let current: HTMLElement | null = element
  while (current) {
    if (
      current.hidden ||
      current.classList.contains('hidden') ||
      current.style.display === 'none' ||
      current.style.visibility === 'hidden'
    ) {
      return false
    }
    current = current.parentElement
  }
  return true
}

function isElementDisabled(element: HTMLElement): boolean {
  if (
    'disabled' in element &&
    Boolean((element as HTMLButtonElement).disabled)
  ) {
    return true
  }
  return element.getAttribute('aria-disabled') === 'true'
}

function hasFormSubmitControl(form: HTMLFormElement): boolean {
  const controls = form.querySelectorAll<HTMLElement>(
    'button[type="submit"], button:not([type]), input[type="submit"]',
  )
  for (const control of controls) {
    if (isElementVisible(control)) return true
  }
  return false
}

function findPrimaryAction(dialog: HTMLElement): HTMLElement | null {
  const explicit = Array.from(
    dialog.querySelectorAll<HTMLElement>('[data-dialog-primary]'),
  ).filter(isElementVisible)
  if (explicit.length > 0) {
    return explicit.length === 1 ? explicit[0] : null
  }

  const candidates = Array.from(
    dialog.querySelectorAll<HTMLElement>(PRIMARY_ACTION_SELECTOR),
  ).filter(isElementVisible)
  return candidates.length === 1 ? candidates[0] : null
}

export function useDialogEnterToConfirm(
  dialog: HTMLElement | null,
  enabled = true,
) {
  useEffect(() => {
    if (!dialog || !enabled) return

    activeDialogs.push(dialog)

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Enter') return
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === IME_COMPOSITION_KEY_CODE
      ) {
        return
      }
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
        return
      }
      if (!dialog.isConnected || dialog.dataset.state === 'closed') return
      if (activeDialogs[activeDialogs.length - 1] !== dialog) return

      const target = event.target instanceof Element ? event.target : null
      const withinDialog = target !== null && dialog.contains(target)
      const fallbackTarget =
        target === null ||
        target === document.body ||
        target === document.documentElement
      if (!withinDialog && !fallbackTarget) return

      if (withinDialog && target) {
        if (
          (target instanceof HTMLElement && target.isContentEditable) ||
          target.closest(INTERACTIVE_ENTER_SELECTOR)
        ) {
          return
        }
        if (target instanceof HTMLInputElement) {
          if (NATIVE_ENTER_INPUT_TYPES.has(target.type)) return
          if (target.hasAttribute('aria-autocomplete')) return
          if (
            target.form &&
            dialog.contains(target.form) &&
            hasFormSubmitControl(target.form)
          ) {
            return
          }
        }
      }

      const primary = findPrimaryAction(dialog)
      if (!primary || isElementDisabled(primary)) return

      event.preventDefault()
      primary.click()
    }

    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      const index = activeDialogs.lastIndexOf(dialog)
      if (index !== -1) activeDialogs.splice(index, 1)
    }
  }, [dialog, enabled])
}
