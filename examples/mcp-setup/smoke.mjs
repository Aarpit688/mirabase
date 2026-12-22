// Checks that the MCP server the configs point at works with your key, the way a client uses it: initialize,
// list the tools, write a file, read it back (same version as REST), and ask a question that cites it.
// The key is the agent's own key in AGENT_KEY, the one the client configs use; never the root key.
const address = process.env.MIRABASE_API_URL ?? "https://api.mirabase.io";
const key = process.env.AGENT_KEY;
if (!key) throw new Error("Set AGENT_KEY to the agent's own key (see .env.example).");
const base = checkedBase(address);
const started = Date.now();
const step = (label) => console.log(`[${((Date.now() - started) / 1000).toFixed(1)}s] ${label}`);
let id = 0;

/**
 * The address the key may be sent to, without a trailing slash: https anywhere, plain http only on this machine. The
 * messages never repeat the address: it may hold a secret.
 */
function checkedBase(given) {
  if (!URL.canParse(given)) throw new Error("MIRABASE_API_URL is not an address such as https://api.mirabase.io");
  const url = new URL(given);
  if (url.username || url.password || /[?#]/u.test(given)) {
    throw new Error("MIRABASE_API_URL must not contain a user name, password, query or fragment");
  }
  const thisMachine = url.hostname === "localhost" || url.hostname === "[::1]" || /^127\.\d+\.\d+\.\d+$/u.test(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && thisMachine)) {
    throw new Error("MIRABASE_API_URL must be https, or plain http on this machine (localhost, 127.0.0.0/8 or [::1])");
  }
  return `${url.origin}${url.pathname.replace(/\/$/u, "")}`;
}

/** One JSON-RPC call over Streamable HTTP; the reply may come as JSON or as a server-sent event. */
async function rpc(method, params) {
  const response = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-06-18",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    // A redirect would carry the request, and perhaps the key, to an address nobody checked.
    redirect: "error",
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method}: HTTP ${response.status} ${text.slice(0, 200)}`);
  const json = response.headers.get("content-type")?.includes("text/event-stream")
    ? text.split("\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)).join("")
    : text;
  const message = JSON.parse(json);
  if (message.error) throw new Error(`${method}: ${JSON.stringify(message.error)}`);
  return message.result;
}

const tool = async (name, args) => {
  const result = await rpc("tools/call", { name, arguments: args });
  if (result.isError) throw new Error(`${name}: ${JSON.stringify(result.content)}`);
  return result.structuredContent ?? JSON.parse(result.content?.find((part) => part.type === "text")?.text ?? "{}");
};

const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "mirabase-mcp-smoke", version: "0" } });
step(`initialize: ${init.serverInfo?.name} ${init.serverInfo?.version}, protocol ${init.protocolVersion}`);
const { tools } = await rpc("tools/list", {});
step(`tools/list: ${tools.length} tools (${tools.map((t) => t.name).filter((n) => /files|answer|search/u.test(n)).join(", ")})`);
for (const name of ["mira.files.write", "mira.files.read", "mira.search", "mira.whoami"]) {
  if (!tools.some((t) => t.name === name)) throw new Error(`missing tool ${name}`);
}
const path = "/mcp-smoke/decision.md";
const written = await tool("mira.files.write", {
  path,
  content: "# Decision\n\nThe MCP smoke test decided that the team standup moves to 9:30.\n",
  media_type: "text/markdown",
});
step(`mira.files.write ${path}: ${JSON.stringify(written).slice(0, 160)}`);
const read = await tool("mira.files.read", { path });
step(`mira.files.read: ${JSON.stringify(read).slice(0, 160)}`);
const rest = await fetch(`${base}/v2/spaces/default/files?path=${encodeURIComponent(path)}`, { method: "HEAD", headers: { authorization: `Bearer ${key}` }, redirect: "error" });
const restVersion = rest.headers.get("mirabase-version-id");
if (!JSON.stringify(read).includes(restVersion)) throw new Error(`MCP and REST disagree on the version (${restVersion})`);
step(`REST HEAD sees the same version ${restVersion}`);
// `mira.answer` needs `knowledge:answer`, which an agent's key has only when it was issued with it (docs/mcp.md).
const whoami = await tool("mira.whoami", {});
if (whoami.effective_capabilities?.includes("knowledge:answer")) {
  if (!tools.some((t) => t.name === "mira.answer")) throw new Error("missing tool mira.answer");
  const answer = await tool("mira.answer", { question: "When is the team standup?" });
  step(`mira.answer: ${JSON.stringify(answer).slice(0, 240)}`);
  if (!JSON.stringify(answer).includes(path)) throw new Error("the answer does not cite the file");
} else {
  step("mira.answer: skipped, the key does not have knowledge:answer");
}
step("smoke passed");
