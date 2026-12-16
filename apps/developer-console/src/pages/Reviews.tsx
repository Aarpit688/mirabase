/**
 * Reviews: the file changes waiting for a decision. An agent whose Space membership says "propose changes" does not
 * change another member's file; its write is kept as a proposal until someone who may edit that file directly
 * approves or rejects it. Approving creates a new version of the file; rejecting leaves the file as it is.
 *
 * Shared by both editions. The list is read per Space; a proposal opens with its difference from the version it was
 * made against. Deciding takes `knowledge:write` (and, on the engine, being the Space's owner or an editor who is not
 * limited to proposals): a caller without it sees the same list without the two buttons. A decision that arrives late
 * (someone else decided first, 409) shows the engine's own sentence and reads the list again. Where proposals cannot
 * be read with this sign-in at all (a console session the engine sends to an API key), the page says so. Mirabase Cloud
 * does not list this page yet: its console sessions cannot read proposals.
 *
 * The engine lets only a reviewer decide: `knowledge:write` plus owning the Space or editing it directly. The console
 * checks the capability and hides the buttons from the proposal's own author; any other refusal is the engine's
 * sentence after the click.
 */
import { useCallback, useEffect, useRef, useState } from "react"

import { createAccessApi, PROPOSAL_STATUSES, PROPOSALS_PER_SPACE, type Proposal, type ProposalDiff, type ProposalStatus, type ReviewDecision } from "../access-api.ts"
import { NoticeBar, useCapabilities, type Notice } from "../actions.tsx"
import { ApiError, type Api, type Session, type Space } from "../api.ts"
import { UnifiedDiff } from "../diff.tsx"
import { lookup, useI18n } from "../i18n.ts"
import { REVIEW_SPACES, setOpenReviews } from "../review-count.ts"
import { useSpaces } from "../space-store.ts"
import { ActionsHeader, ErrorNote, formatDateTime, PageHeader, PagePending, StateBlock, useErrorText } from "../ui.tsx"

type Row = { readonly proposal: Proposal; readonly space: Space }
type Detail = {
  readonly row: Row
  readonly proposal: Proposal
  readonly diff: ProposalDiff | undefined
  readonly diffError: string
}

/** The sign-in cannot use the proposal routes at all: a console session, which the engine sends to an API key. */
const keyOnly = (error: unknown): boolean => error instanceof ApiError && error.status === 403 && error.code === "api_key_required"

export function Reviews({ api, session }: { readonly api: Api; readonly session: Session }) {
  const { t, language } = useI18n()
  const errorText = useErrorText()
  const capabilities = useCapabilities(api)
  const { spaces } = useSpaces(api)
  const [status, setStatus] = useState<ProposalStatus>("open")
  const [rows, setRows] = useState<readonly Row[] | undefined>(undefined)
  const [truncated, setTruncated] = useState(false)
  const [failure, setFailure] = useState<{ readonly keyOnly: boolean; readonly text: string } | undefined>(undefined)
  const [detail, setDetail] = useState<Detail | undefined>(undefined)
  const [opening, setOpening] = useState("")
  const [decisionError, setDecisionError] = useState("")
  const [deciding, setDeciding] = useState(false)
  const [notice, setNotice] = useState<Notice | undefined>(undefined)
  const closeNotice = useCallback(() => { setNotice(undefined) }, [])
  const round = useRef(0)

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
      const all = lists.flat().sort((a, b) => a.proposal.created_at.localeCompare(b.proposal.created_at))
      setFailure(undefined)
      setRows(all)
      if (status === "open") setOpenReviews(all.length)
    } catch (caught) {
      if (round.current !== mine) return
      setFailure({ keyOnly: keyOnly(caught), text: errorText(caught) })
      if (status === "open") setOpenReviews(undefined)
    }
    // `spaceIds` stands for the list of Spaces: the array is a new object on every read.
  }, [api, errorText, status, spaceIds])
  useEffect(() => { void load() }, [load])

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
      setFailure({ keyOnly: keyOnly(caught), text: errorText(caught) })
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
      // Already decided, or the file moved on (409): the engine's sentence says which. Other errors read as usual.
      setDecisionError(caught instanceof ApiError && caught.status === 409 ? caught.message : errorText(caught))
    } finally {
      setDeciding(false)
    }
    await load()
  }

  const header = <PageHeader title={t("reviews.title")} subtitle={t("reviews.subtitle")} />
  if (failure?.keyOnly === true) {
    return <>{header}<StateBlock tone="limited" title={t("reviews.keyRequired.title")}>{t("reviews.keyRequired.body")}</StateBlock></>
  }
  const mayDecide = capabilities === undefined || capabilities.includes("knowledge:write")
  const pathOf = (proposal: Proposal) => proposal.path ?? t("reviews.noPath")
  return (
    <>
      {header}
      <label className="field">
        <span>{t("reviews.status")}</span>
        <select name="status" value={status} onChange={(event) => { setRows(undefined); setDetail(undefined); setStatus(PROPOSAL_STATUSES.find((item) => item === event.target.value) ?? "open") }}>
          {PROPOSAL_STATUSES.map((item) => <option key={item} value={item}>{t(`reviews.status.${item}`)}</option>)}
        </select>
      </label>
      {failure !== undefined && (
        <StateBlock tone="error" title={failure.text} action={<button type="button" className="button button-quiet" onClick={() => { void load() }}>{t("common.retry")}</button>} />
      )}
      {!mayDecide && <p className="note" role="status">{t("reviews.needWrite")}</p>}
      {detail !== undefined && (
        <section className="panel stack" data-proposal={detail.proposal.id} aria-label={t("reviews.detailTitle", { path: pathOf(detail.proposal) })}>
          <h2>{t("reviews.detailTitle", { path: pathOf(detail.proposal) })}</h2>
          <p className="muted">
            {detail.row.space.name} · {t(`reviews.status.${detail.proposal.status}`)} · {detail.proposal.author_principal_id ?? t("reviews.unknownAuthor")} · {formatDateTime(detail.proposal.created_at, language)}
            {detail.proposal.size_bytes !== undefined && <> · {t("reviews.size", { bytes: detail.proposal.size_bytes, type: detail.proposal.media_type ?? "" })}</>}
          </p>
          <ErrorNote>{detail.diffError}</ErrorNote>
          {detail.diff !== undefined && (
            <UnifiedDiff
              diff={detail.diff}
              messages={{ identical: t("reviews.diff.identical"), omitted: (reason) => lookup(language, `reviews.diff.${reason}`, reason), label: t("reviews.diff.label") }}
            />
          )}
          <ErrorNote>{decisionError}</ErrorNote>
          <div className="row">
            {detail.proposal.status === "open" && mayDecide && detail.proposal.author_principal_id !== session.principal_id && (
              <>
                <button type="button" className="button button-primary" disabled={deciding} onClick={() => { void decide("approve") }}>{t("reviews.approve")}</button>
                <button type="button" className="button button-quiet" disabled={deciding} onClick={() => { void decide("reject") }}>{t("reviews.reject")}</button>
              </>
            )}
            <button type="button" className="button button-quiet" disabled={deciding} onClick={() => { setDetail(undefined); setDecisionError("") }}>{t("common.close")}</button>
          </div>
        </section>
      )}
      {rows === undefined && failure === undefined && <PagePending />}
      {rows !== undefined && rows.length === 0 && <StateBlock title={t("reviews.empty")} />}
      {rows !== undefined && rows.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t("reviews.col.file")}</th>
                <th>{t("reviews.col.space")}</th>
                <th>{t("reviews.col.author")}</th>
                <th>{t("reviews.col.proposed")}</th>
                <ActionsHeader />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.proposal.id} data-proposal-row={row.proposal.id}>
                  <td><code>{pathOf(row.proposal)}</code></td>
                  <td>{row.space.name}</td>
                  <td>{row.proposal.author_principal_id === undefined ? t("reviews.unknownAuthor") : <code>{row.proposal.author_principal_id}</code>}</td>
                  <td className="nowrap">{formatDateTime(row.proposal.created_at, language)}</td>
                  <td className="col-actions">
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
