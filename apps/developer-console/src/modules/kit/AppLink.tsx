import type { ReactNode } from "react"

import { edition } from "#edition"
import { navigateTo } from "../../nav.ts"

/**
 * A link to another page of the console: changes the page without a reload. A click with a modifier key (open in a new
 * tab) is left to the browser, and the address stays a real `href` for middle-click and copy.
 */
export function AppLink({ href, className, title, children }: { readonly href: string; readonly className?: string | undefined; readonly title?: string | undefined; readonly children: ReactNode }) {
  // A page this edition does not have (`edition.hasRoute`): the content is drawn without the link, so a figure that
  // links to its page (a cell of the chain) keeps its figure. A caller whose link is only an action leaves it out.
  if (!edition.hasRoute(pathOf(href))) return <span className={className} title={title}>{children}</span>
  return (
    <a
      href={href} className={className} title={title}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        navigateTo(href)
        scrollTo(0, 0)
      }}
    >
      {children}
    </a>
  )
}

function pathOf(href: string): string {
  const end = href.search(/[?#]/u)
  return end === -1 ? href : href.slice(0, end)
}

/** A named next step inside the console: the step's name and "→" ("Open Quickstart →"). */
export function NextLink({ href, className = "text-link next-link", children }: { readonly href: string; readonly className?: string; readonly children: ReactNode }) {
  return <AppLink href={href} className={className}>{children}<span aria-hidden="true"> →</span></AppLink>
}
