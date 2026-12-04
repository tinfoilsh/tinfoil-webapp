'use client'

import { setChatOrder } from '@/services/harness/chat-order'
import type { ThreadSort } from '@/services/harness/types'
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react'
import { TfAdjustmentToggle, TfBoxCheckmark } from '@tinfoilsh/tinfoil-icons'
import type { ComponentProps } from 'react'
import { cn } from '../ui/utils'

const MENU_GAP_PX = 4
const ITEM_CLASS_NAME =
  'flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm text-content-secondary transition-colors data-[focus]:bg-gray-100 dark:data-[focus]:bg-surface-sidebar'
const ORDER_OPTIONS: { order: ThreadSort; label: string }[] = [
  { order: 'activity', label: 'Most recent' },
  { order: 'created', label: 'Date created' },
]

// One of the menu's choices, of which one is checked. Headless UI gives
// every menu item the role of a plain action, which this role replaces.
function OrderOption({
  checked,
  ...props
}: ComponentProps<'button'> & { checked: boolean }) {
  return (
    <button
      type="button"
      {...props}
      role="menuitemradio"
      aria-checked={checked}
    />
  )
}

// Chooses the order of every chat list on this device.
export function ChatOrderMenu({
  order,
  className,
}: {
  order: ThreadSort
  className?: string
}) {
  return (
    <Menu as="div" className={cn('flex', className)}>
      <MenuButton
        aria-label="Sort chats"
        className="rounded-md p-1.5 text-content-muted transition-colors hover:bg-surface-chat hover:text-content-primary data-[open]:bg-surface-chat data-[open]:text-content-primary"
      >
        <TfAdjustmentToggle className="h-4 w-4" aria-hidden="true" />
      </MenuButton>
      <MenuItems
        anchor={{ to: 'bottom end', gap: MENU_GAP_PX }}
        // A modal menu makes the rest of the page inert while open, which the
        // sidebar's own menus leave usable.
        modal={false}
        className="z-[60] min-w-[180px] rounded-lg border border-border-subtle bg-white py-1 shadow-lg focus:outline-none dark:bg-surface-chat"
      >
        {ORDER_OPTIONS.map((option) => (
          <MenuItem
            key={option.order}
            as={OrderOption}
            checked={option.order === order}
            onClick={() => setChatOrder(option.order)}
            className={ITEM_CLASS_NAME}
          >
            <span className="flex-1">{option.label}</span>
            {option.order === order && (
              <TfBoxCheckmark className="h-4 w-4" aria-hidden="true" />
            )}
          </MenuItem>
        ))}
      </MenuItems>
    </Menu>
  )
}
