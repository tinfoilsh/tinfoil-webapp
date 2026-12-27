import { CONSTANTS } from '@/components/chat/constants'
import { CodeBlock } from '@/components/code-block'
import { Favicon } from '@/components/ui/favicon'
import { PrivateImage } from '@/components/ui/private-image'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { sanitizeUrl } from '@braintree/sanitize-url'
import { createContext, isValidElement, useContext } from 'react'
import type { Components } from 'react-markdown'
import { lookupCitationTitle, normalizeCitationUrl } from './citation-url'
import { ExpandableTable } from './ExpandableTable'

const MAX_CITATION_PILL_LABEL_LENGTH = 40
const NUMERIC_CITATION_LABEL = /^\[?\d+\]?$/
const RAW_URL_PREFIX = /^(?:https?:\/\/|www\.)/i

function getDomainName(url: string): string {
  try {
    const parsedUrl = new URL(url)
    const hostname = parsedUrl.hostname.replace(/^www\./, '')
    const parts = hostname.split('.')
    return parts.length > 1 ? parts[parts.length - 2] : hostname
  } catch {
    return ''
  }
}

function extractLinkText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node)
  }
  if (Array.isArray(node)) {
    return node.map(extractLinkText).join('')
  }
  if (isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractLinkText(node.props.children)
  }
  return ''
}

function resolveCitationPillLabel(
  children: React.ReactNode,
  url: string,
): { mode: 'pill'; label: string } | { mode: 'link' } {
  const trimmed = extractLinkText(children).trim()
  if (
    !trimmed ||
    NUMERIC_CITATION_LABEL.test(trimmed) ||
    (!/\s/.test(trimmed) && RAW_URL_PREFIX.test(trimmed)) ||
    normalizeCitationUrl(trimmed) === normalizeCitationUrl(url)
  ) {
    return { mode: 'pill', label: getDomainName(url) }
  }
  if (trimmed.length > MAX_CITATION_PILL_LABEL_LENGTH) {
    return { mode: 'link' }
  }
  return { mode: 'pill', label: trimmed }
}

function CitationPill({
  url,
  title,
  label,
}: {
  url: string
  title?: string
  label?: string
}) {
  const sanitizedHref = sanitizeUrl(url)
  const displayLabel = label || getDomainName(url)

  return (
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>
        <a
          href={sanitizedHref}
          target="_blank"
          rel="noopener noreferrer"
          className="not-prose mx-0.5 inline-flex max-w-full items-center gap-1.5 rounded-full bg-content-primary/[0.06] py-0.5 pl-1 pr-2 align-middle text-sm font-medium leading-none text-content-secondary no-underline transition-colors hover:bg-content-primary/10 hover:text-link focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span
            className="inline-flex h-[1.15em] w-[1.15em] shrink-0 items-center justify-center rounded-full bg-white"
            aria-hidden="true"
          >
            <Favicon url={url} className="h-full w-full rounded-full p-[1px]" />
          </span>
          <span className="min-w-0 truncate">{displayLabel}</span>
        </a>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-xs">
        {title && <p className="text-sm font-medium leading-tight">{title}</p>}
        <a
          href={sanitizedHref}
          target="_blank"
          rel="noopener noreferrer"
          className="block truncate text-xs text-link hover:underline"
        >
          {url}
        </a>
      </TooltipContent>
    </Tooltip>
  )
}

interface MarkdownRenderingOptions {
  isDarkMode: boolean
  isStreaming: boolean
  showMarkdownTablePlaceholder: boolean
  // URLs the router annotated as web-search citations, mapped to the source
  // title. Any markdown link whose href matches one of these URLs is rendered
  // as a citation pill to stay visually consistent with legacy chats that
  // stored citations as #cite-... anchors.
  citationUrlTitles?: Map<string, string>
}

const MarkdownRenderingContext = createContext<MarkdownRenderingOptions>({
  isDarkMode: false,
  isStreaming: false,
  showMarkdownTablePlaceholder: false,
})

export const MarkdownRenderingProvider = MarkdownRenderingContext.Provider

function createMarkdownComponents(columnMaxWidth?: number): Components {
  return {
    // Suppress hr elements
    hr: () => null,

    // Inline code and code blocks
    code({
      className,
      children,
      ...props
    }: {
      className?: string
      children?: React.ReactNode
      inline?: boolean
    } & React.HTMLAttributes<HTMLElement>) {
      if ((props as any).inline) {
        return (
          <code
            className={`${className || ''} bg-surface-secondary inline break-words rounded px-1.5 py-0.5 align-baseline font-mono text-sm text-content-primary`}
            {...props}
          >
            {children}
          </code>
        )
      }
      return (
        <code className={className} {...props}>
          {children}
        </code>
      )
    },

    // Code blocks
    pre: function MarkdownCodeBlock({
      children,
      ...props
    }: {
      children?: React.ReactNode
    }) {
      const { isDarkMode, isStreaming, showMarkdownTablePlaceholder } =
        useContext(MarkdownRenderingContext)
      if (
        children &&
        typeof children === 'object' &&
        'props' in (children as any)
      ) {
        const codeProps = (children as any).props
        const className = codeProps?.className || ''
        const match = /language-([\w+#-]+)/.exec(className)
        const language = match ? match[1] : 'text'
        const code = String(codeProps?.children || '').replace(/\n$/, '')

        if (
          showMarkdownTablePlaceholder &&
          (language === 'markdown' || language === 'md')
        ) {
          return null
        }

        return (
          <CodeBlock
            code={code}
            language={language}
            isDarkMode={isDarkMode}
            isStreaming={isStreaming}
          />
        )
      }
      return <pre {...props}>{children}</pre>
    },

    // Table elements
    table({ children }: any) {
      return <ExpandableTable>{children}</ExpandableTable>
    },

    thead({ children, ...props }: any) {
      return (
        <thead {...props} className="border-border-subtle bg-surface-muted/60">
          {children}
        </thead>
      )
    },

    tbody({ children, ...props }: any) {
      return (
        <tbody
          {...props}
          className="bg-surface-primary divide-y divide-border-subtle"
        >
          {children}
        </tbody>
      )
    },

    tr({ children, ...props }: any) {
      return (
        <tr {...props} className="border-border-subtle">
          {children}
        </tr>
      )
    },

    th({ children, ...props }: any) {
      return (
        <th
          {...props}
          scope="col"
          className="min-w-[5.5em] whitespace-normal px-2 py-3 text-left text-sm font-bold text-content-primary md:px-4"
          style={{ ...props.style, maxWidth: columnMaxWidth }}
        >
          {children}
        </th>
      )
    },

    td({ children, ...props }: any) {
      return (
        <td
          {...props}
          className="whitespace-normal px-2 py-3 align-top text-sm text-content-primary md:px-4"
          style={{ ...props.style, maxWidth: columnMaxWidth }}
        >
          {children}
        </td>
      )
    },

    // Block elements
    blockquote({ children, ...props }: any) {
      return (
        <blockquote
          {...props}
          className="my-4 border-l-4 border-border-subtle pl-4 text-content-primary"
        >
          {children}
        </blockquote>
      )
    },

    // Links with citation pill support
    a: function MarkdownLink({ children, href, ...props }: any) {
      const { citationUrlTitles } = useContext(MarkdownRenderingContext)
      if (href?.startsWith('#cite-')) {
        const tildeIndex = href.indexOf('~')
        if (tildeIndex !== -1) {
          const rest = href.slice(tildeIndex + 1)
          const secondTildeIndex = rest.indexOf('~')
          if (secondTildeIndex !== -1) {
            // Legacy format retained so chats saved before the router started
            // emitting markdown citations keep rendering as pills.
            const url = rest.slice(0, secondTildeIndex)
            const title = decodeURIComponent(rest.slice(secondTildeIndex + 1))
            return <CitationPill url={url} title={title || undefined} />
          }
          return <CitationPill url={rest} />
        }
      }
      // Render as a citation pill when the markdown link points at a URL the
      // router annotated as a web-search source. Falls back to a regular
      // hyperlink for any other external link.
      const citation = lookupCitationTitle(citationUrlTitles, href)
      if (href && citation.matched) {
        const resolved = resolveCitationPillLabel(children, href)
        if (resolved.mode === 'pill') {
          return (
            <CitationPill
              url={href}
              title={citation.title}
              label={resolved.label}
            />
          )
        }
        const sanitizedCitationHref = sanitizeUrl(href)
        const linkEl = (
          <a
            {...props}
            href={sanitizedCitationHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline align-baseline text-link underline hover:underline-offset-2"
          >
            {children}
          </a>
        )
        if (!citation.title) return linkEl
        return (
          <Tooltip delayDuration={300}>
            <TooltipTrigger asChild>{linkEl}</TooltipTrigger>
            <TooltipContent side="top" className="max-w-xs">
              <p className="text-sm font-medium leading-tight">
                {citation.title}
              </p>
              <a
                href={sanitizedCitationHref}
                target="_blank"
                rel="noopener noreferrer"
                className="block truncate text-xs text-link hover:underline"
              >
                {href}
              </a>
            </TooltipContent>
          </Tooltip>
        )
      }
      const sanitizedHref = sanitizeUrl(href)
      return (
        <a
          {...props}
          href={sanitizedHref}
          target="_blank"
          rel="noopener noreferrer"
          className="inline align-baseline text-link underline hover:underline-offset-2"
        >
          {children}
        </a>
      )
    },

    // Text formatting
    strong({ children, ...props }: any) {
      return (
        <strong {...props} className="inline align-baseline font-semibold">
          {children}
        </strong>
      )
    },

    b({ children, ...props }: any) {
      return (
        <b {...props} className="inline align-baseline font-semibold">
          {children}
        </b>
      )
    },

    em({ children, ...props }: any) {
      return (
        <em {...props} className="inline align-baseline italic">
          {children}
        </em>
      )
    },

    i({ children, ...props }: any) {
      return (
        <i {...props} className="inline align-baseline italic">
          {children}
        </i>
      )
    },

    u({ children, ...props }: any) {
      return (
        <u {...props} className="inline align-baseline underline">
          {children}
        </u>
      )
    },

    s({ children, ...props }: any) {
      return (
        <s {...props} className="inline align-baseline line-through">
          {children}
        </s>
      )
    },

    del({ children, ...props }: any) {
      return (
        <del {...props} className="inline align-baseline line-through">
          {children}
        </del>
      )
    },

    mark({ children, ...props }: any) {
      return (
        <mark
          {...props}
          className="inline rounded bg-primary/30 px-0.5 align-baseline text-content-primary"
        >
          {children}
        </mark>
      )
    },

    // Superscript and subscript
    sup({ children, ...props }: any) {
      return (
        <sup {...props} className="align-super text-xs">
          {children}
        </sup>
      )
    },

    sub({ children, ...props }: any) {
      return (
        <sub {...props} className="align-sub text-xs">
          {children}
        </sub>
      )
    },

    // Line break
    br({ ...props }: any) {
      return <br {...props} />
    },

    // Generic container elements - pass through with text color
    div({ children, className, ...props }: any) {
      return (
        <div {...props} className={className || 'text-content-primary'}>
          {children}
        </div>
      )
    },

    span({ children, className, ...props }: any) {
      return (
        <span {...props} className={className || 'text-content-primary'}>
          {children}
        </span>
      )
    },

    p({ children, className, ...props }: any) {
      return (
        <p {...props} className={className || 'text-content-primary'}>
          {children}
        </p>
      )
    },

    // Lists
    ul({ children, ...props }: any) {
      return (
        <ul {...props} className="my-2 list-disc pl-6 text-content-primary">
          {children}
        </ul>
      )
    },

    ol({ children, ...props }: any) {
      return (
        <ol {...props} className="my-2 list-decimal pl-6 text-content-primary">
          {children}
        </ol>
      )
    },

    li({ children, ...props }: any) {
      return (
        <li {...props} className="my-1 text-content-primary">
          {children}
        </li>
      )
    },

    // Headings
    h1({ children, ...props }: any) {
      return (
        <h1
          {...props}
          className="mb-5 mt-8 text-3xl font-bold text-content-primary first:mt-0"
        >
          {children}
        </h1>
      )
    },

    h2({ children, ...props }: any) {
      return (
        <h2
          {...props}
          className="mb-4 mt-7 text-2xl font-bold text-content-primary first:mt-0"
        >
          {children}
        </h2>
      )
    },

    h3({ children, ...props }: any) {
      return (
        <h3
          {...props}
          className="mb-4 mt-6 text-xl font-bold text-content-primary first:mt-0"
        >
          {children}
        </h3>
      )
    },

    h4({ children, ...props }: any) {
      return (
        <h4
          {...props}
          className="mb-3 mt-5 text-lg font-bold text-content-primary first:mt-0"
        >
          {children}
        </h4>
      )
    },

    h5({ children, ...props }: any) {
      return (
        <h5
          {...props}
          className="mb-2 mt-4 text-base font-bold text-content-primary first:mt-0"
        >
          {children}
        </h5>
      )
    },

    h6({ children, ...props }: any) {
      return (
        <h6
          {...props}
          className="mb-2 mt-4 text-sm font-bold text-content-primary first:mt-0"
        >
          {children}
        </h6>
      )
    },

    // Images
    img({ src, alt, ...props }: any) {
      return (
        <PrivateImage
          {...props}
          src={src}
          alt={alt || ''}
          className="my-2 max-w-full rounded"
        />
      )
    },
  }
}

export const markdownComponents = createMarkdownComponents()

const TASK_LIST_CLASS = 'contains-task-list'

// An artifact is a document of its own: its rules separate sections, its
// task lists show checkboxes instead of bullets, and its tables scroll
// inside the panel instead of breaking out of the chat column.
export const artifactMarkdownComponents: Components = {
  ...createMarkdownComponents(CONSTANTS.TABLE_COLUMN_MAX_WIDTH_PX),

  hr({ node: _node, ...props }: any) {
    return <hr {...props} className="my-5 border-border-subtle" />
  },

  table({ children }: any) {
    return (
      <div
        tabIndex={0}
        role="group"
        aria-label="Table, scroll horizontally to see more"
        className="my-4 overflow-x-auto rounded-lg border border-border-subtle"
      >
        <table className="my-0 w-full divide-y divide-border-subtle">
          {children}
        </table>
      </div>
    )
  },

  ul({ children, className, node: _node, ...props }: any) {
    const isTaskList = String(className ?? '')
      .split(' ')
      .includes(TASK_LIST_CLASS)
    return (
      <ul
        {...props}
        className={
          isTaskList
            ? 'my-2 list-none pl-1 text-content-primary'
            : 'my-2 list-disc pl-6 text-content-primary'
        }
      >
        {children}
      </ul>
    )
  },

  input({ node: _node, ...props }: any) {
    return <input {...props} className="mr-2 align-middle" />
  },
}
