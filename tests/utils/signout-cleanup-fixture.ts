import {
  IndexedDBStorage,
  indexedDBStorage,
} from '@/services/storage/indexed-db'
import { vi } from 'vitest'

// Local chats are written through a separate connection, as another page
// load would; the cleanup clears them through the app's own store.
export async function seedLocalChat(id: string): Promise<void> {
  await new IndexedDBStorage().saveChat({
    id,
    title: 'Private local chat',
    messages: [
      {
        role: 'user',
        content: 'Only on this device',
        timestamp: new Date('2026-01-01T00:00:00.000Z'),
      },
    ],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    isLocalOnly: true,
  })
}

export const storedChatIds = () => new IndexedDBStorage().getAllChatIds()

export function holdStorageReset() {
  let finish!: () => void
  let fail!: (error: unknown) => void
  const held = new Promise<void>((resolve, reject) => {
    finish = resolve
    fail = reject
  })
  const reset = vi
    .spyOn(indexedDBStorage, 'resetForAccountChange')
    .mockReturnValue(held)
  return { reset, finish, fail }
}
