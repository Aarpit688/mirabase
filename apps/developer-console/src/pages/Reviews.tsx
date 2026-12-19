/**
 * Reviews: the file changes waiting for a decision. An agent whose Space membership says "propose changes" does not
 * change another member's file; its write is kept as a proposal until someone who may edit that file directly
 * approves or rejects it. Approving creates a new version of the file; rejecting leaves the file as it is.
 *
 * Shared by both editions. The list is read per Space; a proposal opens with its difference from the version it was
 * made against. Deciding takes `knowledge:write` (and, on the engine, being the Space's owner or an editor who is not
 * limited to proposals): a caller without it sees the same list without the two buttons. A decision that arrives late
 * (someone else decided first, or the file changed: 409) says so and reads the list again. Where proposals cannot
 * be read with this sign-in at all (a console session the engine sends to an API key), the page says so. Mirabase Cloud
 * does not list this page yet: its console sessions cannot read proposals.
 *
 * The engine lets only a reviewer decide: `knowledge:write` plus owning the Space or editing it directly. The console
 * checks the capability and tells the proposal's own author why there are no buttons; any other refusal is shown as a
 * translated sentence after the click. Authors and deciders are named, never shown as principal ids.
 */
import { useCallback, useEffect, useRef, useState } from "react"

import { createAccessApi, PROPOSAL_STATUSES, PROPOSALS_PER_SPACE, type AccessKey, type Principal, type Proposal, type ProposalDiff, type ProposalStatus, type ReviewDecision } from "../access-api.ts"
import { NoticeBar, useCapabilities, type Notice } from "../actions.tsx"
import { ApiError, type Api, type Session, type Space } from "../api.ts"
import { UnifiedDiff } from "../diff.tsx"
import { lookup, useI18n } from "../i18n.ts"
import { NextLink } from "../modules/kit/AppLink.tsx"
import { principalName } from "../principal-name.ts"
import { REVIEW_SPACES, setOpenReviews } from "../review-count.ts"
import { formatBytes } from "../snippets.ts"
import { loadSpaces, useSpaces } from "../space-store.ts"
import { ActionsHeader, ErrorNote, ErrorState, PageHeader, PagePending, StateBlock, Time, useErrorText } from "../ui.tsx"

type Row = { readonly proposal: Proposal; readonly space: Space }
type Detail = {
  readonly row: Row
  readonly proposal: Proposal
  readonly diff: ProposalDiff | undefined
  readonly diffError: string
}
type People = { readonly principals: readonly Principal[]; readonly keys: readonly AccessKey[] }

/** The sign-in cannot use the proposal routes at all: a console session, which the engine sends to an API key. */
const keyOnly = (error: unknown): boolean => error instanceof ApiError && error.status === 403 && error.code === "api_key_required"

/** Open proposals oldest first (the longest waiting at the top); decided ones newest decision first. */
export function sortProposals(rows: readonly Row[], status: ProposalStatus): readonly Row[] {
  if (status === "open") return rows.toSorted((a, b) => a.proposal.created_at.localeCompare(b.proposal.created_at))
  const at = (row: Row) => row.proposal.reviewed_at ?? row.proposal.created_at
  return rows.toSorted((a, b) => at(b).localeCompare(at(a)))
}

export function Reviews({ api, session }: { readonly api: Api; readonly session: Session }) {
  const { t, language } = useI18n()
  const errorText = useErrorText()
  const capabilities = useCapabilities(api)
  const { spaces, error: spacesError } = useSpaces(api)
  const [status, setStatus] = useState<ProposalStatus>("open")
  const [rows, setRows] = useState<readonly Row[] | undefined>(undefined)
  const [truncated, setTruncated] = useState(false)
  const [failure, setFailure] = useState<{ readonly keyOnly: boolean; readonly error: unknown } | undefined>(undefined)
  const [people, setPeople] = useState<People | undefined>(undefined)
  const [detail, setDetail] = useState<Detail | undefined>(undefined)
  const [opening, setOpening] = useState("")
  const [decisionError, setDecisionError] = useState("")
  const [deciding, setDeciding] = useState(false)
  const [notice, setNotice] = useState<Notice | undefined>(undefined)
  const closeNotice = useCallback(() => { setNotice(undefined) }, [])
  const round = useRef(0)
  const detailHeading = useRef<HTMLHeadingElement>(null)

  const spaceIds = spaces?.map((space) => space.id).join(",")
  const latestSpaces = useRef(spaces)
  latestSpaces.current = spaces
  const load = useCallback(async () => {
    const listed = latestSpaces.current
    if (listed === undefined) return
    const mine = round.current + 1
    round.current = mine
    const access = createAccessApi(api)
    try {
      const pages = await Promise.all(listed.slice(0, REVIEW_SPACES).map(async (space) => ({ space, page: await access.proposals(space.id, status) })))
      if (round.current !== mine) return
      const lists = pages.map(({ space, page }) => page.items.map((proposal) => ({ proposal, space })))
      setTruncated(pages.some(({ page }) => page.truncated))
      const all = sortProposals(lists.flat(), status)
      setFailure(undefined)
      setRows(all)
      if (status === "open") setOpenReviews(all.length)
    } catch (caught) {
      if (round.current !== mine) return
      setFailure({ keyOnly: keyOnly(caught), error: caught })
      if (status === "open") setOpenReviews(undefined)
    }
    // `spaceIds` stands for the list of Spaces: the array is a new object on every read.
  }, [api, status, spaceIds])
  useEffect(() => { void load() }, [load])

  // Who wrote and who decided, by name: the principals and their keys (`principal-name.ts`). A key that may not list
  // principals reads "Unknown author" instead of an id.
  useEffect(() => {
    const access = createAccessApi(api)
    Promise.all([access.principals(), access.keys()])
      .then(([principals, keys]) => { setPeople({ principals: principals.items, keys: keys.items }) }, () => { setPeople({ principals: [], keys: [] }) })
  }, [api])
  const personName = (principalId: string | undefined): string => {
    if (principalId === undefined) return t("reviews.unknownAuthor")
    if (principalId === session.principal_id) return t("reviews.you")
    const principal = people?.principals.find((item) => item.id === principalId)
    const named = principalName(principalId, people?.keys ?? [])
    if (named !== undefined) return named
    if (principal === undefined) return t("reviews.unknownAuthor")
    return t(principal.kind === "agent" ? "members.unnamed.agent" : "members.unnamed.human")
  }

  // The opened proposal takes the focus (and so the view): a click on a row far down does not look like nothing.
  const openedId = detail?.proposal.id
  useEffect(() => {
    if (openedId === undefined) return
    detailHeading.current?.focus({ preventScroll: true })
    detailHeading.current?.scrollIntoView?.({ block: "nearest" })
  }, [openedId])

  const view = async (row: Row) => {
    const access = createAccessApi(api)
    setOpening(row.proposal.id)
    setDecisionError("")
    try {
      const proposal = await access.proposal(row.proposal.id)
      let diff: ProposalDiff | undefined
      let diffError = ""
      try {
        diff = await access.proposalDiff(row.proposal.id)
      } catch (caught) {
        diffError = errorText(caught)
      }
      setDetail({ row, proposal, diff, diffError })
    } catch (caught) {
      setFailure({ keyOnly: keyOnly(caught), error: caught })
    } finally {
      setOpening("")
    }
  }

  const decide = async (decision: ReviewDecision) => {
    if (detail === undefined || deciding) return
    const path = detail.proposal.path ?? t("reviews.noPath")
    setDeciding(true)
    setDecisionError("")
    try {
      await createAccessApi(api).decide(detail.proposal.id, decision)
      setDetail(undefined)
      setNotice({ text: t(decision === "approve" ? "reviews.approved" : "reviews.rejected", { path }) })
    } catch (caught) {
      // Already decided, or the file moved on (409): the list is read again below.
      setDecisionError(caught instanceof ApiError && caught.status === 409 ? t("reviews.conflict") : errorText(caught))
    } finally {
      setDeciding(false)
    }
    await load()
  }

  const header = <PageHeader route="/reviews" />
  if (failure?.keyOnly === true) {
    return <>{header}<StateBlock tone="limited" title={t("reviews.keyRequired.title")}>{t("reviews.keyRequired.body")}</StateBlock></>
  }
  const mayDecide = capabilities === undefined || capabilities.includes("knowledge:write")
  const pathOf = (proposal: Proposal) => proposal.path ?? t("reviews.noPath")
  const decided = status !== "open"
  // The Space list itself could not be read: without it there are no proposals to ask for.
  const spacesFailed = spaces === undefined && spacesError !== undefined
  const own = detail !== undefined && detail.proposal.author_principal_id === session.principal_id
  const choose = (next: ProposalStatus) => {
    if (next === status) return
    setRows(undefined)
    setDetail(undefined)
    setStatus(next)
  }
  return (
    <>
      {header}
      <div className="segments" role="radiogroup" aria-label={t("reviews.status")}>
        {PROPOSAL_STATUSES.map((item) => (
          <button key={item} type="button" role="radio" aria-checked={status === item} onClick={() => { choose(item) }}>{t(`reviews.status.${item}`)}</button>
        ))}
      </div>
      {spacesFailed && <ErrorState error={spacesError} onRetry={() => { void loadSpaces(api, { force: true }).catch(() => undefined) }} />}
      {failure !== undefined && <ErrorState error={failure.error} onRetry={() => { void load() }} />}
      {!mayDecide && <p className="note" role="status">{t("reviews.needWrite", { capability: lookup(language, "cap.knowledge:write", t("common.unknown")) })}</p>}
      {detail !== undefined && (
        <section className="panel stack" data-proposal={detail.proposal.id} aria-labelledby="review-detail">
          <h2 id="review-detail" ref={detailHeading} tabIndex={-1}>{t("reviews.detailTitle", { path: pathOf(detail.proposal) })}</h2>
          <p className="muted">
            {detail.row.space.name} · {t(`reviews.status.${detail.proposal.status}`)} · {personName(detail.proposal.author_principal_id)} · <Time value={detail.proposal.created_at} />
            {detail.proposal.size_bytes !== undefined && <> · {formatBytes(detail.proposal.size_bytes, language)}</>}
          </p>
          <ErrorNote>{detail.diffError}</ErrorNote>
          {detail.diff !== undefined && (
            <UnifiedDiff
              diff={detail.diff}
              messages={{ identical: t("reviews.diff.identical"), omitted: (reason) => lookup(language, `reviews.diff.${reason}`, t("reviews.diff.unavailable")), label: t("reviews.diff.label") }}
            />
          )}
          <ErrorNote>{decisionError}</ErrorNote>
          {detail.proposal.status === "open" && mayDecide && own && <p className="muted small">{t("reviews.ownProposal")}</p>}
          <div className="row">
            {detail.proposal.status === "open" && mayDecide && !own && (
              <>
                <button type="button" className="button button-primary" disabled={deciding} aria-busy={deciding || undefined} onClick={() => { void decide("approve") }}>{t("reviews.approve")}</button>
                <button type="button" className="button button-danger-quiet" disabled={deciding} onClick={() => { void decide("reject") }}>{t("reviews.reject")}</button>
              </>
            )}
            <button type="button" className="button button-quiet" disabled={deciding} onClick={() => { setDetail(undefined); setDecisionError("") }}>{t("common.close")}</button>
          </div>
        </section>
      )}
      {rows === undefined && failure === undefined && !spacesFailed && <PagePending />}
      {rows !== undefined && rows.length === 0 && failure === undefined && (
        status === "open"
          ? (
            <StateBlock title={t("reviews.emptyOpen")}>
              {t("reviews.emptyOpenBody")} <NextLink href="/spaces">{t("reviews.openSpaces")}</NextLink>
            </StateBlock>
          )
          : <StateBlock title={t("reviews.empty")} />
      )}
      {rows !== undefined && rows.length > 0 && (
        <div className="table-wrap table-cards reviews-table">
          <table>
            <thead>
              <tr>
                <th>{t("reviews.col.file")}</th>
                <th>{t("reviews.col.space")}</th>
                <th>{t("reviews.col.author")}</th>
                <th>{t("reviews.col.proposed")}</th>
                {decided && <th>{t("reviews.col.decidedBy")}</th>}
                {decided && <th>{t("reviews.col.decided")}</th>}
                <ActionsHeader />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.proposal.id} data-proposal-row={row.proposal.id} className={row.proposal.id === openedId ? "is-selected" : undefined} aria-current={row.proposal.id === openedId ? "true" : undefined}>
                  <td className="cell-title"><code>{pathOf(row.proposal)}</code></td>
                  <td data-label={t("reviews.col.space")}>{row.space.name}</td>
                  <td data-label={t("reviews.col.author")}>{personName(row.proposal.author_principal_id)}</td>
                  <td className="nowrap" data-label={t("reviews.col.proposed")}><Time value={row.proposal.created_at} /></td>
                  {decided && <td data-label={t("reviews.col.decidedBy")}>{row.proposal.reviewed_by_principal_id === undefined ? "" : personName(row.proposal.reviewed_by_principal_id)}</td>}
                  {decided && <td className="nowrap" data-label={t("reviews.col.decided")}>{row.proposal.reviewed_at === undefined ? "" : <Time value={row.proposal.reviewed_at} />}</td>}
                  <td className="actions">
                    <button
                      type="button" className="button button-small button-quiet" disabled={opening !== ""}
                      aria-label={t("reviews.viewOf", { path: pathOf(row.proposal) })} onClick={() => { void view(row) }}
                    >
                      {t("reviews.view")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {spaces !== undefined && spaces.length > REVIEW_SPACES && <p className="muted small">{t("reviews.spacesCut", { n: REVIEW_SPACES })}</p>}
      {truncated && <p className="muted small">{t("reviews.perSpaceCut", { n: PROPOSALS_PER_SPACE })}</p>}
      <NoticeBar notice={notice} onClose={closeNotice} />
    </>
  )
}
