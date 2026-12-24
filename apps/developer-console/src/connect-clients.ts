/**
 * Where people use AI, and how each one connects to Mirabase: one table both editions read (the host picker in the
 * console, an edition's own first-run flow). Per host: the MCP address, how it signs in, what it needs, the
 * steps, a deep link where the host has one, and where the sign-in returns to.
 *
 * Nothing here claims what a vendor's own screens say beyond what `docs/mcp.md` (Hosted chat apps) and the README state.
 * Menu labels are those of the vendors' English pages, as read on 2026-12-22. `checkedOn` is the day a person compared
 * a host's steps with the vendor's pages; it is set only after that was done, and the console says nothing about a
 * comparison without it. Hosts whose menus still wait for that comparison carry `manualCheck`.
 */

import type { Language } from "./i18n.ts"

/** A host's text in each of the console's languages. */
export type LocalText = { readonly [language in Language]: string }

/** A host's text in a language. */
export function localText(text: LocalText, language: Language): string {
  return text[language]
}
export type ConnectClientId = "claude" | "chatgpt" | "claude-code" | "cursor" | "vscode" | "codex" | "windsurf" | "other" | "api"
export const CONNECT_CLIENT_IDS: readonly ConnectClientId[] = ["claude", "chatgpt", "claude-code", "cursor", "vscode", "codex", "windsurf", "other", "api"]
/** The clients an agent runs in: every tile but `api`, which is for an application of your own. */
export const AGENT_CLIENT_IDS: readonly ConnectClientId[] = CONNECT_CLIENT_IDS.filter((id) => id !== "api")

/** Mirabase Cloud signs in (OAuth) where the host can; a self-hosted engine has no sign-in and takes an API key. */
export type ConnectMode = "cloud" | "self-hosted"
export type ConnectAuth = "oauth" | "key" | "unsupported"

/** Mirabase Cloud's API host; the console a CLI serves can point at it with a Cloud key, or at any self-hosted engine. */
const CLOUD_API_HOST = "api.mirabase.io"

/** The mode for an engine's address: Mirabase Cloud's API signs in, any other engine is self-hosted. */
export function connectModeOf(apiUrl: string): ConnectMode {
  try { return new URL(apiUrl).hostname === CLOUD_API_HOST ? "cloud" : "self-hosted" } catch { return "self-hosted" }
}

export type ConnectClient = {
  readonly id: ConnectClientId
  readonly name: LocalText
  /** The line under the tile's name. */
  readonly hint: LocalText
  readonly auth: Readonly<Record<ConnectMode, ConnectAuth>>
  /** What the host itself needs (a plan, a mode), said honestly. */
  readonly requirements: readonly LocalText[]
  /**
   * Where the sign-in comes back to, for the consent page to check a console-started connection against: a host name,
   * `loopback` (a local port) or the host's own address scheme.
   */
  readonly returnsTo: readonly string[]
  /** The day a person compared the steps with the vendor's pages; unset until then (and for tiles that name no vendor). */
  readonly checkedOn?: string
  /** Menu labels are not verified against the vendor's current screens: a person compares them before release. */
  readonly manualCheck: boolean
  readonly steps: (url: string, mode: ConnectMode) => readonly LocalText[]
  /**
   * The steps once the console has made a key for this client: where the setup with the key goes, and how to check it.
   * Absent where the client cannot send a key (ChatGPT).
   */
  readonly keySteps?: (url: string) => readonly LocalText[]
  /** A command to paste. */
  readonly command?: (url: string, mode: ConnectMode) => string | undefined
  /** A one-click install link to an MCP address; keyless, so Cloud only. */
  readonly link?: (url: string) => { readonly href: string; readonly label: LocalText } | undefined
}

/** The MCP address of an API origin. */
export function mcpAddress(apiUrl: string): string {
  return `${apiUrl.replace(/\/+$/u, "")}/mcp`
}

/** The keyless Cursor install link to an MCP address: its `config` is the base64 of `{"url": <address>}`. */
function cursorLinkTo(address: string): string {
  const config = btoa(JSON.stringify({ url: address }))
  return `https://cursor.com/en/install-mcp?name=mirabase&config=${config}`
}

/** The keyless VS Code install link to an MCP address: its `config` is the URL-encoded JSON of the server entry. */
function vscodeLinkTo(address: string): string {
  const config = encodeURIComponent(JSON.stringify({ type: "http", url: address }))
  return `https://insiders.vscode.dev/redirect/mcp/install?name=mirabase&config=${config}`
}

/** The keyless Cursor install link of an API origin's MCP address. */
export function cursorInstallLink(apiUrl: string): string {
  return cursorLinkTo(mcpAddress(apiUrl))
}

/** The keyless VS Code install link of an API origin's MCP address. */
export function vscodeInstallLink(apiUrl: string): string {
  return vscodeLinkTo(mcpAddress(apiUrl))
}

const KEY_STEP: LocalText = {
  en: "Make an agent key in the console (Agents) with the access the tool needs, and keep it out of chats and shared files.",
  zh: "在控制台（Agent 页）里建一把 Agent 用的 Key，权限只给这个工具要用的，不要放进聊天或共享文件。",
  es: "Crea una clave de agente en la consola (Agentes) con el acceso que necesita la herramienta, y no la pongas en chats ni archivos compartidos.",
}

/** The step after the approval, for every client that signs in: without Write the agent reads and saves nothing. */
const GRANT_STEP: LocalText = {
  en: "On that page, choose the Spaces and make sure Write is ticked, or the agent can search but cannot save anything.",
  zh: "在该页面选择 Space，并确认已勾选“写入”，否则 Agent 只能检索，不能保存内容。",
  es: "En esa página, elige los Spaces y comprueba que Escritura esté marcada, o el agente podrá buscar, pero no guardar nada.",
}

export const CONNECT_CLIENTS: readonly ConnectClient[] = [
  {
    id: "claude",
    name: { en: "Claude", zh: "Claude", es: "Claude" },
    hint: { en: "Web and desktop app", zh: "网页版和桌面版", es: "Aplicación web y de escritorio" },
    auth: { cloud: "oauth", "self-hosted": "key" },
    requirements: [
      { en: "The free plan allows one custom connector. On Team or Enterprise an Owner adds it in the organization settings.", zh: "免费版只能添加一个自定义连接器；Team 或 Enterprise 版由 Owner 在组织设置中添加。", es: "El plan gratuito permite un conector personalizado. En Team o Enterprise, lo añade un Owner en los ajustes de la organización." },
      { en: "Claude connects from Anthropic's servers, so a self-hosted engine must be on a public https address.", zh: "Claude 从 Anthropic 的服务器发起连接，自托管的引擎必须有公网 https 地址。", es: "Claude se conecta desde los servidores de Anthropic, así que un motor autoalojado necesita una dirección https pública." },
    ],
    returnsTo: ["claude.ai"],
    manualCheck: true,
    steps: (url, mode) => mode === "cloud"
      ? [
        { en: "Open https://claude.ai/customize/connectors, select Add, then Add custom connector.", zh: "打开 https://claude.ai/customize/connectors，点击 Add，再选 Add custom connector。", es: "Abre https://claude.ai/customize/connectors, selecciona Add y luego Add custom connector." },
        { en: `Enter the address ${url} (and the name Mirabase if it asks for one), then select Continue. No API key is needed.`, zh: `填入地址 ${url}（要求填写名称时填 Mirabase），再点击 Continue。不需要 API Key。`, es: `Escribe la dirección ${url} (y el nombre Mirabase si lo pide) y selecciona Continue. No hace falta ninguna clave de API.` },
        { en: "Keep the sign-in choice marked Detected and select Add.", zh: "保留标为 Detected 的登录方式，再点击 Add。", es: "Deja la opción de inicio de sesión marcada como Detected y selecciona Add." },
        { en: "Select Connect, then approve on the Mirabase page that opens.", zh: "点击 Connect，并在打开的 Mirabase 页面上批准。", es: "Selecciona Connect y aprueba en la página de Mirabase que se abre." },
        GRANT_STEP,
      ]
      : [
        { en: `Add a custom connector with ${url} (your engine's public https address plus /mcp/lean).`, zh: `添加自定义连接器，地址填 ${url}（你的引擎公网 https 地址加 /mcp/lean）。`, es: `Añade un conector personalizado con ${url} (la dirección https pública de tu motor más /mcp/lean).` },
        { en: "Choose the API key sign-in method and paste an agent key, or add an Authorization: Bearer header.", zh: "认证方式选 API Key 并粘贴 Agent Key，或自己加 Authorization: Bearer 请求头。", es: "Elige el método de inicio de sesión con clave de API y pega una clave de agente, o añade un encabezado Authorization: Bearer." },
      ],
    keySteps: (url) => [
      { en: `Open Claude's connector settings and add a custom connector named Mirabase with the address ${url}.`, zh: `打开 Claude 的连接器设置，添加名为 Mirabase 的自定义连接器，地址填 ${url}。`, es: `Abre los ajustes de conectores de Claude y añade un conector personalizado llamado Mirabase con la dirección ${url}.` },
      { en: "Choose the API key sign-in method and paste the key. If the dialog does not offer it, add the header Authorization with the value Bearer and the key.", zh: "认证方式选 API Key 并粘贴 Key；对话框没有这一项时，添加请求头 Authorization，值为 Bearer 加 Key。", es: "Elige el método de inicio de sesión con clave de API y pega la clave. Si el cuadro de diálogo no lo ofrece, añade el encabezado Authorization con el valor Bearer seguido de la clave." },
    ],
  },
  {
    id: "chatgpt",
    name: { en: "ChatGPT", zh: "ChatGPT", es: "ChatGPT" },
    hint: { en: "Custom MCP server", zh: "自定义 MCP 服务", es: "Servidor MCP personalizado" },
    auth: { cloud: "oauth", "self-hosted": "unsupported" },
    requirements: [
      { en: "On Business, Enterprise and Edu an admin decides who may add a custom MCP server. ChatGPT may ask you to confirm before it saves.", zh: "在 Business、Enterprise 和 Edu 版中，由管理员决定谁可以添加自定义 MCP 服务。保存内容前，ChatGPT 可能会请你确认。", es: "En Business, Enterprise y Edu, un administrador decide quién puede añadir un servidor MCP personalizado. ChatGPT puede pedirte confirmación antes de guardar." },
      { en: "ChatGPT signs in with OAuth and cannot send an API key, so it cannot connect to a self-hosted engine.", zh: "ChatGPT 只能用 OAuth 登录、不能发送 API Key，所以连不上自托管的引擎。", es: "ChatGPT inicia sesión con OAuth y no puede enviar una clave de API, así que no puede conectarse a un motor autoalojado." },
    ],
    returnsTo: ["chatgpt.com"],
    manualCheck: true,
    steps: (url, mode) => mode === "cloud"
      ? [
        { en: "Open https://chatgpt.com/plugins, select the plus button, then Add custom MCP server.", zh: "打开 https://chatgpt.com/plugins，点击加号，再选 Add custom MCP server。", es: "Abre https://chatgpt.com/plugins, selecciona el botón del signo más y luego Add custom MCP server." },
        { en: `Enter the name Mirabase and, under Connection, the address ${url}. Choose OAuth as the sign-in method.`, zh: `名称填 Mirabase，在 Connection 下填入地址 ${url}，认证方式选 OAuth。`, es: `Escribe el nombre Mirabase y, en Connection, la dirección ${url}. Elige OAuth como método de inicio de sesión.` },
        { en: "Select I understand and want to continue, then Create as a plugin, and approve on the Mirabase page that opens.", zh: "勾选 I understand and want to continue，再点击 Create as a plugin，并在打开的 Mirabase 页面上批准。", es: "Selecciona I understand and want to continue y luego Create as a plugin, y aprueba en la página de Mirabase que se abre." },
        GRANT_STEP,
        { en: "Install the plugin, start a new conversation, type @ and choose Mirabase.", zh: "安装这个插件，新建对话，输入 @ 并选择 Mirabase。", es: "Instala el plugin, empieza una conversación nueva, escribe @ y elige Mirabase." },
      ]
      : [{ en: "Use the REST API, an SDK, or a client that sends request headers.", zh: "请改用 REST API、SDK 或能发请求头的客户端。", es: "Usa la API REST, un SDK o un cliente que envíe encabezados de solicitud." }],
  },
  {
    id: "claude-code",
    name: { en: "Claude Code", zh: "Claude Code", es: "Claude Code" },
    hint: { en: "One command", zh: "一条命令", es: "Un comando" },
    auth: { cloud: "oauth", "self-hosted": "key" },
    requirements: [{ en: "Add it for your user (--scope user), or it exists only in the current project.", zh: "加到用户范围（--scope user），否则只在当前项目里有。", es: "Añádelo para tu usuario (--scope user); si no, solo existe en el proyecto actual." }],
    returnsTo: ["loopback"],
    manualCheck: false,
    command: (url, mode) => mode === "cloud"
      ? `claude mcp add --transport http --scope user mirabase ${url}`
      : `claude mcp add --transport http --scope user mirabase ${url} --header "Authorization: Bearer $AGENT_KEY"`,
    steps: (_url, mode) => mode === "cloud"
      ? [
        { en: "Run the command in a terminal.", zh: "在终端运行下面的命令。", es: "Ejecuta el comando en una terminal." },
        { en: "Start Claude Code, type /mcp, choose mirabase, then Authenticate. Approve in the browser that opens.", zh: "启动 Claude Code，输入 /mcp，选 mirabase，再点击 Authenticate；在打开的浏览器里批准。", es: "Inicia Claude Code, escribe /mcp, elige mirabase y luego Authenticate. Aprueba en el navegador que se abre." },
        GRANT_STEP,
      ]
      : [
        { en: "Export the agent key as AGENT_KEY, then run the command.", zh: "先把 Agent Key 导出为 AGENT_KEY，再运行下面的命令。", es: "Exporta la clave de agente como AGENT_KEY y luego ejecuta el comando." },
        { en: "Start Claude Code and type /mcp to check that mirabase is connected.", zh: "启动 Claude Code，输入 /mcp 确认 mirabase 已连接。", es: "Inicia Claude Code y escribe /mcp para comprobar que mirabase está conectado." },
      ],
    keySteps: () => [
      { en: "Run the command in a terminal.", zh: "在终端运行下面的命令。", es: "Ejecuta el comando en una terminal." },
      { en: "Start Claude Code and type /mcp to check that mirabase is connected.", zh: "启动 Claude Code，输入 /mcp 确认 mirabase 已连接。", es: "Inicia Claude Code y escribe /mcp para comprobar que mirabase está conectado." },
    ],
  },
  {
    id: "cursor",
    name: { en: "Cursor", zh: "Cursor", es: "Cursor" },
    hint: { en: "One-click add", zh: "一键添加", es: "Añadir con un clic" },
    auth: { cloud: "oauth", "self-hosted": "key" },
    requirements: [{ en: "If you add it by hand, add the entry under mcpServers in ~/.cursor/mcp.json and keep your other servers.", zh: "手动添加时，把这一项加到 ~/.cursor/mcp.json 的 mcpServers 下，保留其他服务。", es: "Si lo añades a mano, pon la entrada en mcpServers de ~/.cursor/mcp.json y conserva tus otros servidores." }],
    returnsTo: ["cursor"],
    manualCheck: true,
    link: (url) => ({ href: cursorLinkTo(url), label: { en: "Add to Cursor", zh: "添加到 Cursor", es: "Añadir a Cursor" } }),
    steps: (url, mode) => mode === "cloud"
      ? [
        { en: "Use the add button below, or add this entry by hand and restart Cursor.", zh: "点击下面的添加按钮，或手动加这一项并重启 Cursor。", es: "Usa el botón de añadir de abajo, o añade esta entrada a mano y reinicia Cursor." },
        { en: `The entry is {"mcpServers": {"mirabase": {"url": "${url}"}}}.`, zh: `这一项是 {"mcpServers": {"mirabase": {"url": "${url}"}}}。`, es: `La entrada es {"mcpServers": {"mirabase": {"url": "${url}"}}}.` },
        { en: "Open Customize in the sidebar, select MCPs, then Sign In next to mirabase, and approve in the browser that opens.", zh: "在侧边栏打开 Customize，选择 MCPs，点击 mirabase 旁的 Sign In，并在打开的浏览器里批准。", es: "Abre Customize en la barra lateral, selecciona MCPs y luego Sign In junto a mirabase, y aprueba en el navegador que se abre." },
        GRANT_STEP,
      ]
      : [
        KEY_STEP,
        { en: `Add ${url} under mcpServers in ~/.cursor/mcp.json with an Authorization: Bearer header, keep your other servers, and restart Cursor.`, zh: `把 ${url} 加到 ~/.cursor/mcp.json 的 mcpServers 下并带 Authorization: Bearer 请求头，保留其他服务，然后重启 Cursor。`, es: `Añade ${url} en mcpServers de ~/.cursor/mcp.json con un encabezado Authorization: Bearer, conserva tus otros servidores y reinicia Cursor.` },
      ],
    keySteps: () => [
      { en: "Add the entry below under mcpServers in ~/.cursor/mcp.json and keep your other servers.", zh: "把下面这一项加到 ~/.cursor/mcp.json 的 mcpServers 下，保留其他服务。", es: "Añade la entrada de abajo en mcpServers de ~/.cursor/mcp.json y conserva tus otros servidores." },
      { en: "Restart Cursor, open Customize in the sidebar, select MCPs, and check that mirabase is listed.", zh: "重启 Cursor，在侧边栏打开 Customize，选择 MCPs，确认 mirabase 已列出。", es: "Reinicia Cursor, abre Customize en la barra lateral, selecciona MCPs y comprueba que mirabase aparece." },
    ],
  },
  {
    id: "vscode",
    name: { en: "VS Code", zh: "VS Code", es: "VS Code" },
    hint: { en: "One-click add", zh: "一键添加", es: "Añadir con un clic" },
    auth: { cloud: "oauth", "self-hosted": "key" },
    requirements: [{ en: "VS Code 1.142 or newer.", zh: "VS Code 1.142 或更高版本。", es: "VS Code 1.142 o posterior." }],
    returnsTo: ["vscode"],
    manualCheck: true,
    link: (url) => ({ href: vscodeLinkTo(url), label: { en: "Add to VS Code", zh: "添加到 VS Code", es: "Añadir a VS Code" } }),
    steps: (url, mode) => mode === "cloud"
      ? [
        { en: "Use the add button below. If VS Code says later that the entry needs an update, select Review Migrations.", zh: "点击下面的添加按钮。如果 VS Code 之后提示这一项需要更新，选择 Review Migrations。", es: "Usa el botón de añadir de abajo. Si VS Code avisa después de que la entrada necesita una actualización, selecciona Review Migrations." },
        { en: `Or add {"mcpServers": {"mirabase": {"type": "http", "url": "${url}"}}} to ~/.copilot/mcp-config.json and keep your other servers.`, zh: `或把 {"mcpServers": {"mirabase": {"type": "http", "url": "${url}"}}} 加到 ~/.copilot/mcp-config.json，保留其他服务。`, es: `O añade {"mcpServers": {"mirabase": {"type": "http", "url": "${url}"}}} a ~/.copilot/mcp-config.json y conserva tus otros servidores.` },
        { en: "Run Chat: Open Customizations, select MCP Servers, open the menu next to mirabase, select Authenticate, and approve in the browser that opens.", zh: "运行 Chat: Open Customizations，选择 MCP Servers，打开 mirabase 旁的菜单，选择 Authenticate，并在打开的浏览器里批准。", es: "Ejecuta Chat: Open Customizations, selecciona MCP Servers, abre el menú junto a mirabase, elige Authenticate y aprueba en el navegador que se abre." },
        GRANT_STEP,
      ]
      : [KEY_STEP, { en: `Add a server named mirabase of type http with the address ${url} and an Authorization: Bearer header under mcpServers in ~/.copilot/mcp-config.json, and keep your other servers.`, zh: `在 ~/.copilot/mcp-config.json 的 mcpServers 下添加名为 mirabase、类型为 http、地址为 ${url} 并带 Authorization: Bearer 请求头的服务，保留其他服务。`, es: `Añade en mcpServers de ~/.copilot/mcp-config.json un servidor llamado mirabase de tipo http con la dirección ${url} y un encabezado Authorization: Bearer, y conserva tus otros servidores.` }],
    keySteps: () => [
      { en: "Add the entry below under mcpServers in ~/.copilot/mcp-config.json (VS Code 1.142 or newer) and keep your other servers.", zh: "把下面这一项加到 ~/.copilot/mcp-config.json 的 mcpServers 下（VS Code 1.142 或更高版本），保留其他服务。", es: "Añade la entrada de abajo en mcpServers de ~/.copilot/mcp-config.json (VS Code 1.142 o posterior) y conserva tus otros servidores." },
      { en: "Run Chat: Open Customizations, select MCP Servers, and check that mirabase is listed.", zh: "运行 Chat: Open Customizations，选择 MCP Servers，确认 mirabase 已列出。", es: "Ejecuta Chat: Open Customizations, selecciona MCP Servers y comprueba que mirabase aparece." },
    ],
  },
  {
    id: "codex",
    name: { en: "Codex", zh: "Codex", es: "Codex" },
    hint: { en: "One command", zh: "一条命令", es: "Un comando" },
    auth: { cloud: "oauth", "self-hosted": "key" },
    requirements: [{ en: "A Codex CLI with MCP sign-in (codex mcp login). With an API key, the export line has to be in your shell profile, or a new terminal has no key.", zh: "需要支持 MCP 登录（codex mcp login）的 Codex CLI。使用 API Key 时，export 那一行要写进 shell 配置，新开的终端才有这把 Key。", es: "Una CLI de Codex con inicio de sesión MCP (codex mcp login). Con una clave de API, la línea export tiene que estar en el perfil de tu shell; si no, una terminal nueva no tiene la clave." }],
    returnsTo: ["loopback"],
    manualCheck: true,
    command: (url, mode) => mode === "cloud"
      ? `codex mcp add mirabase --url ${url}`
      : `export AGENT_KEY='<your agent key>'\ncodex mcp add mirabase --url ${url} \\\n  --bearer-token-env-var AGENT_KEY\n# Add the export line to ~/.zshrc (or ~/.bashrc) so new terminals have the key.`,
    steps: (_url, mode) => mode === "cloud"
      ? [
        { en: "Run the command in a terminal. Codex adds the server and opens the sign-in page.", zh: "在终端运行下面的命令。Codex 会添加服务并打开登录页。", es: "Ejecuta el comando en una terminal. Codex añade el servidor y abre la página de inicio de sesión." },
        { en: "Approve in the browser that opens.", zh: "在打开的浏览器里批准。", es: "Aprueba en el navegador que se abre." },
        GRANT_STEP,
        { en: "If the sign-in does not finish, run codex mcp login mirabase.", zh: "如果登录没有完成，运行 codex mcp login mirabase。", es: "Si el inicio de sesión no termina, ejecuta codex mcp login mirabase." },
      ]
      : [
        KEY_STEP,
        { en: "Run the commands, and add the export line to ~/.zshrc (or ~/.bashrc).", zh: "运行下面的命令，并把 export 那一行加进 ~/.zshrc（或 ~/.bashrc）。", es: "Ejecuta los comandos y añade la línea export a ~/.zshrc (o ~/.bashrc)." },
      ],
    keySteps: () => [
      { en: "Run the commands, and add the export line to ~/.zshrc (or ~/.bashrc) so new terminals have the key.", zh: "运行下面的命令，并把 export 那一行加进 ~/.zshrc（或 ~/.bashrc），新开的终端才有这把 Key。", es: "Ejecuta los comandos y añade la línea export a ~/.zshrc (o ~/.bashrc) para que las terminales nuevas tengan la clave." },
      { en: "Start Codex and type /mcp to check that mirabase is connected.", zh: "启动 Codex，输入 /mcp 确认 mirabase 已连接。", es: "Inicia Codex y escribe /mcp para comprobar que mirabase está conectado." },
    ],
  },
  {
    id: "windsurf",
    name: { en: "Devin Desktop (formerly Windsurf)", zh: "Devin Desktop（原 Windsurf）", es: "Devin Desktop (antes Windsurf)" },
    hint: { en: "One config entry", zh: "一项配置", es: "Una entrada de configuración" },
    auth: { cloud: "oauth", "self-hosted": "key" },
    requirements: [{ en: "On Windows the file is %APPDATA%\\devin\\mcp_config.json. An older Windsurf reads ~/.codeium/windsurf/mcp_config.json and names the address serverUrl.", zh: "Windows 上的文件是 %APPDATA%\\devin\\mcp_config.json。旧版 Windsurf 读取 ~/.codeium/windsurf/mcp_config.json，地址字段名是 serverUrl。", es: "En Windows, el archivo es %APPDATA%\\devin\\mcp_config.json. Un Windsurf más antiguo lee ~/.codeium/windsurf/mcp_config.json y llama serverUrl a la dirección." }],
    returnsTo: [],
    manualCheck: true,
    steps: (url, mode) => mode === "cloud"
      ? [
        { en: `Add {"mcpServers": {"mirabase": {"url": "${url}"}}} to ~/.config/devin/mcp_config.json and keep your other servers.`, zh: `把 {"mcpServers": {"mirabase": {"url": "${url}"}}} 加到 ~/.config/devin/mcp_config.json，保留其他服务。`, es: `Añade {"mcpServers": {"mirabase": {"url": "${url}"}}} a ~/.config/devin/mcp_config.json y conserva tus otros servidores.` },
        { en: "Open Customize in the Agents window, select MCPs, then This computer, and refresh the list. Select Authenticate next to mirabase, and approve in the browser that opens.", zh: "在 Agents 窗口打开 Customize，选择 MCPs，再选 This computer，刷新列表。点击 mirabase 旁的 Authenticate，并在打开的浏览器里批准。", es: "Abre Customize en la ventana Agents, selecciona MCPs y luego This computer, y actualiza la lista. Selecciona Authenticate junto a mirabase y aprueba en el navegador que se abre." },
        GRANT_STEP,
      ]
      : [
        KEY_STEP,
        { en: `Add ${url} under mcpServers in ~/.config/devin/mcp_config.json with an Authorization: Bearer header, and keep your other servers.`, zh: `把 ${url} 加到 ~/.config/devin/mcp_config.json 的 mcpServers 下并带 Authorization: Bearer 请求头，保留其他服务。`, es: `Añade ${url} en mcpServers de ~/.config/devin/mcp_config.json con un encabezado Authorization: Bearer y conserva tus otros servidores.` },
        { en: "Open Customize in the Agents window, select MCPs, then This computer, and refresh the list.", zh: "在 Agents 窗口打开 Customize，选择 MCPs，再选 This computer，刷新列表。", es: "Abre Customize en la ventana Agents, selecciona MCPs y luego This computer, y actualiza la lista." },
      ],
    keySteps: () => [
      { en: "Add the entry below under mcpServers in ~/.config/devin/mcp_config.json (Windows: %APPDATA%\\devin\\mcp_config.json) and keep your other servers.", zh: "把下面这一项加到 ~/.config/devin/mcp_config.json（Windows：%APPDATA%\\devin\\mcp_config.json）的 mcpServers 下，保留其他服务。", es: "Añade la entrada de abajo en mcpServers de ~/.config/devin/mcp_config.json (Windows: %APPDATA%\\devin\\mcp_config.json) y conserva tus otros servidores." },
      { en: "Open Customize in the Agents window, select MCPs, then This computer, refresh the list, and check that mirabase is listed.", zh: "在 Agents 窗口打开 Customize，选择 MCPs，再选 This computer，刷新列表，确认 mirabase 已列出。", es: "Abre Customize en la ventana Agents, selecciona MCPs y luego This computer, actualiza la lista y comprueba que mirabase aparece." },
    ],
  },
  {
    id: "other",
    name: { en: "Other MCP clients", zh: "其他 MCP 客户端", es: "Otros clientes MCP" },
    hint: { en: "Any client that speaks MCP over HTTP", zh: "任何支持 MCP over HTTP 的客户端", es: "Cualquier cliente compatible con MCP sobre HTTP" },
    auth: { cloud: "oauth", "self-hosted": "key" },
    requirements: [{ en: "A client that signs in with OAuth (Cloud), or one that can send an Authorization header.", zh: "能用 OAuth 登录的客户端（Cloud），或能发 Authorization 请求头的客户端。", es: "Un cliente que inicie sesión con OAuth (Cloud) o que pueda enviar un encabezado Authorization." }],
    returnsTo: [],
    manualCheck: false,
    steps: (url, mode) => mode === "cloud"
      ? [
        { en: `Add an MCP server with the address ${url} (Streamable HTTP). No key or header is needed.`, zh: `添加 MCP 服务，地址 ${url}（Streamable HTTP）。不需要 Key 或请求头。`, es: `Añade un servidor MCP con la dirección ${url} (Streamable HTTP). No hace falta clave ni encabezado.` },
        { en: "Sign in when the client asks, and approve in the browser that opens.", zh: "客户端要求登录时登录，并在打开的浏览器里批准。", es: "Inicia sesión cuando el cliente lo pida y aprueba en el navegador que se abre." },
        GRANT_STEP,
      ]
      : [KEY_STEP, { en: `Add an MCP server with the address ${url} (Streamable HTTP) and the header Authorization: Bearer <the key>.`, zh: `添加 MCP 服务，地址 ${url}（Streamable HTTP），请求头 Authorization: Bearer <Key>。`, es: `Añade un servidor MCP con la dirección ${url} (Streamable HTTP) y el encabezado Authorization: Bearer <la clave>.` }],
    keySteps: (url) => [
      { en: `Add an MCP server named mirabase with the address ${url} (Streamable HTTP) and the header in the entry below.`, zh: `添加名为 mirabase 的 MCP 服务，地址 ${url}（Streamable HTTP），请求头见下面这一项。`, es: `Añade un servidor MCP llamado mirabase con la dirección ${url} (Streamable HTTP) y el encabezado de la entrada de abajo.` },
      { en: "Restart the client if it asks, and check that the mirabase tools are listed.", zh: "按客户端提示重启，确认 mirabase 的工具已列出。", es: "Reinicia el cliente si lo pide y comprueba que aparecen las herramientas de mirabase." },
    ],
  },
  {
    id: "api",
    name: { en: "Your own app: use the API", zh: "自有应用：使用 API", es: "Tu propia aplicación: usa la API" },
    hint: { en: "REST API and SDKs", zh: "REST API 和 SDK", es: "API REST y SDK" },
    auth: { cloud: "key", "self-hosted": "key" },
    requirements: [{ en: "An API key that can read and write.", zh: "一把能读写的 API Key。", es: "Una clave de API que pueda leer y escribir." }],
    returnsTo: [],
    manualCheck: false,
    steps: () => [
      { en: "Make an API key in the console (Agents, New API key).", zh: "在控制台（Agent 页，新建 API Key）里建一把 Key。", es: "Crea una clave de API en la consola (Agentes, Nueva clave de API)." },
      { en: "Write a note and ask a question with the commands in Connect agent, My own code.", zh: "用“连接 Agent”里“我自己的代码”的命令写入一条笔记并提问。", es: "Escribe una nota y haz una pregunta con los comandos de Conectar agente, Mi propio código." },
    ],
  },
]

export function connectClient(id: ConnectClientId): ConnectClient {
  const found = CONNECT_CLIENTS.find((client) => client.id === id)
  if (found === undefined) throw new Error(`unknown connect client ${id}`)
  return found
}

/** A `?connect=` / `?start=` value that names a tile; anything else (including `pick`) names none. */
export function parseConnectClient(value: string | null | undefined): ConnectClientId | undefined {
  return CONNECT_CLIENT_IDS.find((id) => id === value)
}

/**
 * The names a client's product gives itself in MCP (`clientInfo.name`), after the engine's normalisation: the request log
 * holds "codex-mcp-client" for Codex and "cursor-vscode" for Cursor. The same families as the engine's own table
 * (`MCP_CLIENT_FAMILIES`), less the names more than one product uses ("openai-mcp", "github-copilot", "claude-…").
 */
const CLIENT_NAMES: readonly (readonly [RegExp, ConnectClientId])[] = [
  // Exact: "claude-code-router" and the like are other products.
  [/^claude-code$/u, "claude-code"],
  [/^claude(?:-ai|-desktop)?$/u, "claude"],
  [/^cursor(?:-|$)/u, "cursor"],
  [/^(?:openai-)?codex(?:-|$)/u, "codex"],
  [/^chatgpt(?:-|$)/u, "chatgpt"],
  [/^(?:visual-studio-code|vscode)(?:-|$)/u, "vscode"],
  [/^windsurf(?:-|$)/u, "windsurf"],
]

/** The client a request log's client name stands for; `undefined` for a name the console does not know. */
export function clientOfName(name: string): ConnectClientId | undefined {
  const slug = name.toLowerCase().split(/[^a-z0-9]+/u).filter((word) => word !== "").join("-")
  return CLIENT_NAMES.find(([pattern]) => pattern.test(slug))?.[1]
}

export type ConnectGuide = {
  readonly url: string
  readonly auth: ConnectAuth
  readonly steps: readonly LocalText[]
  readonly command: string | undefined
  readonly link: { readonly href: string; readonly label: LocalText } | undefined
}

/**
 * What a card shows for one host. The address is `/mcp`; Claude's web connector on a self-hosted engine, which sends the
 * key as a header, gets the lean address the docs name. A caller with an address of its own (a chosen toolset) passes
 * `url`, and the steps, the command and the one-click link all use it.
 */
export function connectGuide(client: ConnectClient, input: { readonly apiUrl: string; readonly mode: ConnectMode; readonly url?: string | undefined }): ConnectGuide {
  const base = mcpAddress(input.apiUrl)
  const url = input.url ?? (client.id === "claude" && input.mode === "self-hosted" ? `${base}/lean` : base)
  return {
    url,
    auth: client.auth[input.mode],
    steps: client.steps(url, input.mode),
    command: client.command?.(url, input.mode),
    link: input.mode === "cloud" ? client.link?.(url) : undefined,
  }
}
