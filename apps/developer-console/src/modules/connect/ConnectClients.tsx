import { useEffect, useState } from "react"

import { connectClient, connectGuide, CONNECT_CLIENTS, localText, type ConnectClientId, type ConnectMode } from "../../connect-clients.ts"
import { useI18n } from "../../i18n.ts"
import { CodeBlock, repoDocUrl } from "../../ui.tsx"

/**
 * "Select an agent": a tile per host and, for the chosen one, the address to copy, how it signs in, what it needs,
 * numbered steps, a command or a one-click link. Both editions draw it from `connect-clients.ts`. A wrapper that wants to know the
 * chosen tool (to remember a connection started from the console) passes `onChoose`; one with an address of its own (a
 * chosen toolset) passes `url`, and one that prints its own command for some tools names them in `hideCommandFor`.
 */
export function ConnectClients({ apiUrl, mode, initial, onChoose, url, hideCommandFor }: {
  readonly apiUrl: string
  readonly mode: ConnectMode
  readonly initial?: ConnectClientId | undefined
  readonly onChoose?: ((id: ConnectClientId) => void) | undefined
  /** The MCP address to show instead of the API origin's own, in the address, the steps, the command and the links. */
  readonly url?: string | undefined
  /** Tools whose command block the caller prints itself. */
  readonly hideCommandFor?: readonly ConnectClientId[] | undefined
}) {
  const { t, language } = useI18n()
  const [chosen, setChosen] = useState<ConnectClientId | undefined>(initial)
  // A tool named after the picker was drawn (the address is read once the page is shown) opens that tile.
  useEffect(() => { if (initial !== undefined) setChosen(initial) }, [initial])
  const client = chosen === undefined ? undefined : connectClient(chosen)
  const guide = client === undefined ? undefined : connectGuide(client, { apiUrl, mode, url })
  return (
    <section className="connect-clients stack" data-module="connect" aria-labelledby="connect-title">
      <h2 id="connect-title" className="section-title">{t("connect.title")}</h2>
      <p className="muted">{t("connect.lead")}</p>
      <div className="connect-tiles" role="group" aria-label={t("connect.tiles")}>
        {CONNECT_CLIENTS.map((item) => (
          <button
            key={item.id} type="button" className="connect-tile" aria-pressed={chosen === item.id}
            onClick={() => { setChosen(item.id); onChoose?.(item.id) }}
          >
            <span className="connect-tile-name">{localText(item.name, language)}</span>
            <span className="muted small">{localText(item.hint, language)}</span>
          </button>
        ))}
      </div>
      {client !== undefined && guide !== undefined && (
        <div className="connect-card panel stack" data-client={client.id}>
          <CodeBlock code={guide.url} label={t("connect.mcpUrl")} wrap />
          <p className="muted small">{t("connect.mcpHint")} {t(`connect.auth.${guide.auth}`)}</p>
          <h3 className="connect-sub">{t("connect.requirements")}</h3>
          <ul className="connect-requirements">
            {client.requirements.map((item) => <li key={item.en}>{localText(item, language)}</li>)}
          </ul>
          <h3 className="connect-sub">{t("connect.steps")}</h3>
          <ol className="connect-steps">
            {guide.steps.map((step) => <li key={step.en}>{localText(step, language)}</li>)}
          </ol>
          {guide.command !== undefined && hideCommandFor?.includes(client.id) !== true && <CodeBlock code={guide.command} label={localText(client.name, language)} />}
          {guide.link !== undefined && <a className="button button-primary" href={guide.link.href} target="_blank" rel="noreferrer noopener">{localText(guide.link.label, language)}</a>}
          <p className="muted small">
            {client.checkedOn === undefined ? t("connect.unchecked") : t("connect.checked", { name: localText(client.name, language), date: client.checkedOn })}{" "}
            <a href={repoDocUrl("mcp.md")} target="_blank" rel="noreferrer noopener">{t("connect.guide")}</a>
          </p>
        </div>
      )}
    </section>
  )
}
