import { Logo } from '@/components/logo'
import type { OrgWorkspace } from '@/services/workspaces'
import { TfBuilding, TfPerson } from '@tinfoilsh/tinfoil-icons'
import Head from 'next/head'
import { useEffect, useRef } from 'react'

interface WorkspaceChoiceScreenProps {
  // The organization workspaces offered, listed before the personal one.
  workspaces: OrgWorkspace[]
  onChoose: (workspace: OrgWorkspace | null) => void
  onDismiss: () => void
}

export function WorkspaceChoiceScreen({
  workspaces,
  onChoose,
  onDismiss,
}: WorkspaceChoiceScreenProps) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus()
  }, [])

  return (
    <main
      aria-labelledby="workspace-heading"
      className="app-shell flex flex-col items-center overflow-y-auto bg-surface-chat-background px-6 py-16 font-aeonik"
      onKeyDown={(event) => {
        if (event.key === 'Escape') onDismiss()
      }}
    >
      <Head>
        <title>Choose a workspace · Tinfoil Chat</title>
      </Head>
      <div className="my-auto w-full max-w-sm">
        <Logo className="mx-auto mb-10 h-9 w-auto dark:hidden" />
        <Logo dark className="mx-auto mb-10 hidden h-9 w-auto dark:block" />
        <h1
          id="workspace-heading"
          ref={heading}
          tabIndex={-1}
          className="text-2xl font-medium leading-tight text-content-primary outline-none"
        >
          Choose a workspace
        </h1>
        <p className="mt-1 text-lg leading-tight text-content-muted">
          You can switch workspaces later from the account menu.
        </p>

        <ul className="mt-8 divide-y divide-border-subtle overflow-hidden rounded-lg border border-border-subtle bg-surface-raised">
          {[...workspaces, null].map((workspace) => {
            const Icon = workspace ? TfBuilding : TfPerson
            return (
              <li key={workspace?.org ?? 'personal'}>
                <button
                  type="button"
                  onClick={() => onChoose(workspace)}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-chat focus:outline-none focus-visible:bg-surface-chat focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span className="flex h-10 w-10 flex-none items-center justify-center rounded-lg border border-border-subtle bg-surface-muted text-content-secondary">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-aeonik text-sm font-semibold text-content-primary">
                      {workspace?.name ?? 'Personal'}
                    </span>
                    <span className="block truncate text-xs text-content-secondary">
                      {workspace
                        ? 'Organization workspace'
                        : 'Personal workspace'}
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
        <button
          type="button"
          onClick={onDismiss}
          className="mt-6 text-sm font-medium text-link hover:underline"
        >
          Continue in current workspace
        </button>
      </div>
    </main>
  )
}
