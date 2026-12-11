import { useState } from 'react'
import { MAX_PROMPT_CHARS } from '../config'
import {
  editPromptLibrary,
  usePromptLibrary,
  type NamedPrompt,
  type PromptLibrary,
} from '../settings'

const MAX_NAME_CHARS = 80
const FIELD =
  'mt-1 block w-full rounded-lg border border-border-subtle bg-surface-raised p-2'
const BUTTON =
  'rounded-lg border border-border-subtle px-3 py-1.5 hover:bg-surface-muted'

export function SavedPrompts({ owner }: { owner: string }) {
  const library = usePromptLibrary(owner)
  const [draft, setDraft] = useState<NamedPrompt>()
  const [original, setOriginal] = useState<NamedPrompt>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!library) return null

  const edit = (prompt?: NamedPrompt) => {
    setError('')
    setOriginal(prompt)
    setDraft(prompt ?? { id: crypto.randomUUID(), name: '', instructions: '' })
  }
  const update = async (change: (stored: PromptLibrary) => PromptLibrary) => {
    setBusy(true)
    setError('')
    try {
      await editPromptLibrary(owner, change)
      setDraft(undefined)
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Could not save your changes.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <fieldset disabled={busy} className="space-y-3 text-sm">
      <p className="text-content-muted">
        Save instructions for activities like research or reading a page.
        Prompts are kept for your account in this browser. Changes apply to new
        chats.
      </p>
      <label className="block">
        Default for new chats
        <select
          className={FIELD}
          value={library.defaultId ?? ''}
          disabled={!!draft}
          onChange={(event) => {
            const defaultId = event.target.value || null
            void update((stored) => {
              if (defaultId && !stored.prompts.some((p) => p.id === defaultId))
                throw new Error('That prompt was deleted.')
              return { ...stored, defaultId }
            })
          }}
        >
          <option value="">No prompt</option>
          {library.prompts.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {!draft ? (
        <>
          {library.prompts.map((prompt) => (
            <div
              key={prompt.id}
              className="flex items-center justify-between gap-3"
            >
              <span className="truncate">{prompt.name}</span>
              <button
                type="button"
                className={BUTTON}
                aria-label={`Edit ${prompt.name}`}
                onClick={() => edit(prompt)}
              >
                Edit
              </button>
            </div>
          ))}
          <button type="button" className={BUTTON} onClick={() => edit()}>
            Add prompt
          </button>
        </>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault()
            const saved = {
              ...draft,
              name: draft.name.trim(),
              instructions: draft.instructions.trim(),
            }
            void update((stored) => {
              if (!original)
                return { ...stored, prompts: [...stored.prompts, saved] }
              const current = stored.prompts.find(
                (prompt) => prompt.id === original.id,
              )
              if (
                current?.name !== original.name ||
                current.instructions !== original.instructions
              )
                throw new Error(
                  'This prompt changed in another window. Cancel and reopen it to edit the latest version.',
                )
              return {
                ...stored,
                prompts: stored.prompts.map((prompt) =>
                  prompt.id === saved.id ? saved : prompt,
                ),
              }
            })
          }}
        >
          <label className="block">
            Name
            <input
              className={FIELD}
              maxLength={MAX_NAME_CHARS}
              value={draft.name}
              onChange={(event) =>
                setDraft({ ...draft, name: event.target.value })
              }
            />
          </label>
          <label className="block">
            Instructions
            <textarea
              className={FIELD}
              rows={5}
              maxLength={MAX_PROMPT_CHARS}
              value={draft.instructions}
              onChange={(event) =>
                setDraft({ ...draft, instructions: event.target.value })
              }
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={!draft.name.trim() || !draft.instructions.trim()}
              className="rounded-lg bg-primary px-3 py-1.5 text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
            >
              Save prompt
            </button>
            <button
              type="button"
              className={BUTTON}
              onClick={() => {
                setDraft(undefined)
                setError('')
              }}
            >
              Cancel
            </button>
            {original && (
              <button
                type="button"
                className={BUTTON}
                onClick={() =>
                  void update((stored) => ({
                    defaultId:
                      stored.defaultId === original.id
                        ? null
                        : stored.defaultId,
                    prompts: stored.prompts.filter(
                      (prompt) => prompt.id !== original.id,
                    ),
                  }))
                }
              >
                Delete prompt
              </button>
            )}
          </div>
        </form>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  )
}
