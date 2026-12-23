// The dashboard's page script. Everything it shows from the library (file names, paths, Space and key names, search
// hits, context packs, answers) is text somebody else may have written, so it is only ever placed with textContent or
// as a text node: nothing in this file parses a string as markup, attaches an inline handler or sets a global, and the
// page's Content-Security-Policy allows no inline script.
(() => {
  "use strict";

  const TOKEN = document.querySelector('meta[name="mirabase-dashboard-token"]').content;
  const TEXT_MAX_BYTES = 1024 * 1024;
  const PAGE_LIMIT = 100; // the API's largest page
  const MAX_PAGES = 20;

  const state = {
    spaces: [],
    connected: false,
    keyPrefix: "",
    treePath: "/",
    treeNodes: [],
    treeCursor: null,
    activeTab: "overview",
    // The file in the editor: { space, path, etag, type, eol, editable, size }.
    open: null,
  };

  const tabMeta = {
    overview: ["Overview", "Engine status, processing queue and usage"],
    agents: ["Agents and keys", "Connect agent hosts and manage API keys"],
    files: ["Spaces and files", "Browse a Space, read a file and write text files"],
    playground: ["Retrieval", "Run a search, build a context pack or get an answer"],
  };

  const $ = (id) => document.getElementById(id);

  // el builds one element. props: class, text, title, type, value, disabled, colSpan, attrs (attribute map).
  // Children are nodes or strings; a string becomes a text node.
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    if (props.class) node.className = props.class;
    if (props.text !== undefined) node.textContent = String(props.text);
    if (props.title) node.title = String(props.title);
    if (props.type) node.type = props.type;
    if (props.value !== undefined) node.value = props.value;
    if (props.disabled) node.disabled = true;
    if (props.colSpan) node.colSpan = props.colSpan;
    for (const [k, v] of Object.entries(props.attrs || {})) node.setAttribute(k, String(v));
    for (const child of children) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  function button(label, cls, onClick) {
    const b = el("button", { class: cls, type: "button", text: label });
    b.addEventListener("click", onClick);
    return b;
  }

  function setRows(tbody, rows, emptyText, cols) {
    if (rows.length) tbody.replaceChildren(...rows);
    else tbody.replaceChildren(el("tr", {}, el("td", { class: "muted", colSpan: cols, text: emptyText })));
  }

  let toastTimer = 0;
  function showToast(msg) {
    const t = $("toast");
    t.textContent = msg;
    t.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add("hidden"), 4000);
  }

  // api sends one request to the dashboard's own server with the page's token.
  function api(url, opts = {}) {
    const headers = new Headers(opts.headers || {});
    headers.set("X-Mirabase-Dashboard", TOKEN);
    return fetch(url, { ...opts, headers, credentials: "same-origin", redirect: "error", cache: "no-store" });
  }

  // errorText words a failed response: the API's status, code and message, as they came.
  function errorText(status, statusText, data) {
    const e = data && data.error;
    if (e && typeof e === "object") {
      return `${status} ${e.code || ""}: ${e.message || statusText}`.replace("  ", " ");
    }
    if (typeof e === "string") return `${status}: ${e}`;
    return `${status} ${statusText}`.trim();
  }

  async function apiJson(url, opts = {}) {
    const res = await api(url, opts);
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = null;
    }
    if (!res.ok) throw new Error(errorText(res.status, res.statusText, data));
    if (data === null) throw new Error(`${res.status}: the response is not JSON`);
    return data;
  }

  function postJson(url, body, method = "POST") {
    return apiJson(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  }

  // listAll follows next_cursor through a paginated list and returns the items, at most MAX_PAGES pages of them.
  async function listAll(path) {
    const items = [];
    let cursor = "";
    for (let page = 0; page < MAX_PAGES; page++) {
      const q = new URLSearchParams({ limit: String(PAGE_LIMIT) });
      if (cursor) q.set("cursor", cursor);
      const res = await apiJson(`${path}?${q}`);
      items.push(...(res.data || []));
      if (page === 0) items.first = res;
      if (!res.next_cursor) break;
      cursor = res.next_cursor;
    }
    return items;
  }

  function fmtBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    const units = ["B", "KiB", "MiB", "GiB", "TiB"];
    let i = 0;
    let v = bytes;
    while (v >= 1024 && i < units.length - 1) {
      v /= 1024;
      i++;
    }
    return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
  }

  function fmtTime(iso) {
    return typeof iso === "string" && iso.length >= 19 ? iso.slice(0, 19).replace("T", " ") : "";
  }

  function spaceLabel(sp) {
    return sp.name && sp.name !== sp.id ? `${sp.name} (${sp.id})` : sp.id;
  }

  function switchTab(tab) {
    state.activeTab = tab;
    document.querySelectorAll(".nav-item").forEach((b) => {
      const on = b.dataset.tab === tab;
      b.classList.toggle("active", on);
      if (on) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
    document.querySelectorAll(".tab-panel").forEach((p) => {
      p.classList.toggle("active", p.id === `tab-${tab}`);
    });
    const [title, sub] = tabMeta[tab] || [tab, ""];
    $("page-title").textContent = title;
    $("page-subtitle").textContent = sub;
    refreshActiveTab();
  }

  async function loadStatus() {
    const st = await apiJson("/api/status");
    state.connected = Boolean(st.connected);
    state.keyPrefix = st.key_prefix || "";
    $("base-url-badge").textContent = st.base_url;
    const urlInput = $("cfg-url");
    if (document.activeElement !== urlInput) urlInput.value = st.base_url;
    $("cli-version").textContent = `CLI ${st.cli_version}`;
    $("conn-dot").className = st.connected ? "dot ok" : "dot err";
    $("conn-text").textContent = st.connected ? `Key ${st.key_hint}` : "No API key";
    return st;
  }

  function fillSpaceSelect(select, first) {
    const previous = select.value;
    const options = first ? [new Option(first, "")] : [];
    for (const sp of state.spaces) options.push(new Option(spaceLabel(sp), sp.id));
    select.replaceChildren(...options);
    if (previous && state.spaces.some((s) => s.id === previous)) select.value = previous;
  }

  async function loadSpaces() {
    state.spaces = [];
    if (state.connected) {
      try {
        state.spaces = await listAll("/api/mirabase/v2/spaces");
      } catch (err) {
        showToast(`List Spaces failed: ${err.message}`);
      }
    }
    fillSpaceSelect($("agent-space-select"), "Choose a Space");
    fillSpaceSelect($("files-space-select"), "");
    fillSpaceSelect($("pg-space-select"), "");
  }

  async function loadOverview() {
    const usageBody = $("usage-tbody");
    if (!state.connected) {
      $("stat-health").textContent = "No API key";
      $("stat-version").textContent = "Enter a key below";
      for (const id of ["stat-queue", "stat-eta", "stat-storage", "stat-writes"]) $(id).textContent = "--";
      setRows(usageBody, [], "No API key.", 4);
      return;
    }
    // Each figure is read on its own: a key that may not read the queue still sees the rest.
    const [health, queue, usage] = await Promise.allSettled([
      apiJson("/api/mirabase/health"),
      apiJson("/api/mirabase/v2/queue"),
      listAll("/api/mirabase/v2/usage"),
    ]);

    if (health.status === "fulfilled") {
      const service = health.value.service || {};
      $("stat-health").textContent = health.value.ok ? "Running" : "Not healthy";
      $("stat-version").textContent = service.version ? `Version ${service.version}` : "--";
    } else {
      $("stat-health").textContent = "Not reachable";
      $("stat-version").textContent = health.reason.message;
    }

    if (queue.status === "fulfilled") {
      const q = queue.value;
      $("stat-queue").textContent = q.paused ? `${q.queued ?? 0} queued, paused` : `${q.queued ?? 0} queued`;
      const eta = Number.isFinite(q.eta_seconds) ? `about ${Math.max(1, Math.ceil(q.eta_seconds / 60))} min left` : "no estimate";
      $("stat-eta").textContent = `${q.running ?? 0} running, ${eta}`;
    } else {
      $("stat-queue").textContent = "--";
      $("stat-eta").textContent = queue.reason.message;
    }

    if (usage.status !== "fulfilled") {
      $("stat-storage").textContent = "--";
      $("stat-writes").textContent = usage.reason.message;
      setRows(usageBody, [], usage.reason.message, 4);
      return;
    }
    const rows = usage.value;
    const totals = (rows.first && rows.first.tenant_totals) || null;
    const bySpace = new Map();
    for (const row of rows) {
      if (!bySpace.has(row.space_id)) bySpace.set(row.space_id, { storage: 0, writes: 0 });
      if (row.metric === "storage_bytes") bySpace.get(row.space_id).storage = row.used;
      if (row.metric === "writes") bySpace.get(row.space_id).writes = row.used;
    }
    let storage = 0;
    let writes = 0;
    if (totals) {
      storage = (totals.find((m) => m.metric === "storage_bytes") || {}).used || 0;
      writes = (totals.find((m) => m.metric === "writes") || {}).used || 0;
    } else {
      for (const v of bySpace.values()) {
        storage += v.storage;
        writes += v.writes;
      }
    }
    $("stat-storage").textContent = fmtBytes(storage);
    $("stat-writes").textContent = `${writes} writes this month${totals ? "" : " in the Spaces listed"}`;

    const names = new Map(state.spaces.map((s) => [s.id, s.name || s.id]));
    setRows(
      usageBody,
      [...bySpace.entries()].map(([sid, v]) =>
        el("tr", {},
          el("td", { text: names.get(sid) || sid }),
          el("td", { class: "meta-line", text: sid }),
          el("td", { text: fmtBytes(v.storage) }),
          el("td", { text: v.writes }),
        ),
      ),
      "No usage yet.",
      4,
    );
  }

  const agentButtonLabels = { connected: "Apply again", manual: "Show command", pending: "Connect", error: "Try again", skipped: "Connect" };
  const agentStatusLabels = { connected: "connected", manual: "manual step", pending: "not connected", error: "failed", skipped: "not available" };

  async function loadAgents() {
    const project = $("agent-project-mode").checked;
    const tools = $("agent-tools-mode").value;
    const grid = $("agent-grid");
    let res;
    try {
      res = await apiJson(`/api/agents?${new URLSearchParams({ project: String(project), tools })}`);
    } catch (err) {
      grid.replaceChildren(el("div", { class: "muted", text: err.message }));
      return;
    }
    grid.replaceChildren(
      ...(res.data || []).map((ag) => {
        const status = Object.hasOwn(agentStatusLabels, ag.status) ? ag.status : "error";
        const card = el("div", { class: "agent-card" },
          el("div", { class: "agent-head" },
            el("div", { class: "agent-title", text: ag.name }),
            el("span", { class: `pill pill-${status}`, text: agentStatusLabels[status] }),
          ),
        );
        for (const step of ag.steps || []) {
          if (step.file) card.append(el("div", { class: "agent-file", text: step.target ? `${step.file} -> ${step.target}` : step.file }));
          if (step.change) card.append(el("div", { class: "agent-note", text: `mirabase connect would change the entry that is there: ${step.change}` }));
          if (step.note) card.append(el("div", { class: "agent-note", text: step.note }));
        }
        card.append(el("div", { class: "controls-inline" }, button(agentButtonLabels[status], "btn btn-primary btn-small", () => connectAgent(ag.host))));
        return card;
      }),
    );
  }

  function closeIssuedBanner() {
    const banner = $("issued-key-banner");
    // The secret is only in the DOM; emptying the node drops it.
    for (const code of banner.querySelectorAll("code")) code.textContent = "";
    banner.replaceChildren();
    banner.classList.add("hidden");
  }

  // copyFrom copies the text of a node to the clipboard. It reads the node when clicked, so no handler holds the text.
  function copyButton(label, source) {
    return button(label, "btn btn-small", async () => {
      try {
        await navigator.clipboard.writeText(source.textContent);
        showToast("Copied");
      } catch {
        const range = document.createRange();
        range.selectNodeContents(source);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        showToast("Copy it from the selection");
      }
    });
  }

  function showConnectResult(res) {
    closeIssuedBanner();
    const banner = $("issued-key-banner");
    const parts = [el("strong", { text: `${res.name}: ${agentStatusLabels[res.status] || res.status}` })];
    if (res.issued_key) {
      const code = el("code", { class: "token" });
      code.textContent = res.issued_key.token;
      // Nothing keeps the token but that node.
      res.issued_key.token = "";
      parts.push(
        el("div", { class: "token-row" },
          el("span", { text: `Key for the agent, shown once. Set it as ${res.key_env} where the agent host starts:` }),
          code,
          copyButton("Copy key", code),
        ),
      );
    }
    if (res.issue_err) parts.push(el("div", { class: "banner-error", text: `No key was issued. ${res.issue_err}` }));
    for (const step of res.steps || []) {
      if (step.note) parts.push(el("div", { class: "muted agent-note", text: step.note }));
      if (step.snippet) {
        const pre = el("pre", { text: step.snippet });
        parts.push(pre, copyButton("Copy command", pre));
      }
    }
    parts.push(el("div", { class: "controls-inline" }, button("Close", "btn btn-small", closeIssuedBanner)));
    banner.replaceChildren(...parts);
    banner.classList.remove("hidden");
  }

  async function connectAgent(host) {
    const role = $("agent-issue-role").value;
    const spaceId = $("agent-space-select").value;
    if (role && !spaceId) {
      showToast("Choose the Space the key is limited to");
      return;
    }
    try {
      // No role means no key: the server issues one only for a role it knows.
      const res = await postJson("/api/agents/connect", {
        host,
        project: $("agent-project-mode").checked,
        tools: $("agent-tools-mode").value,
        role,
        space_id: role ? spaceId : "",
      });
      showConnectResult(res);
      await Promise.all([loadAgents(), loadKeys()]);
    } catch (err) {
      showToast(`Connect failed: ${err.message}`);
    }
  }

  // ownKey finds which listed key the dashboard itself uses: { known, id, prefix }. whoami names the key exactly; when
  // it cannot be read, the prefix the dashboard shows is compared instead.
  async function ownKey() {
    try {
      const who = await apiJson("/api/mirabase/v2/whoami");
      return { known: true, id: (who.key && who.key.id) || "", prefix: "" };
    } catch {
      return { known: Boolean(state.keyPrefix), id: "", prefix: state.keyPrefix };
    }
  }

  function isOwnKey(own, k) {
    if (own.id) return k.id === own.id;
    return Boolean(own.prefix) && typeof k.prefix === "string" && k.prefix.startsWith(own.prefix);
  }

  function revokeCell(k, own) {
    const cell = el("td");
    const start = button("Revoke key", "btn btn-danger btn-small", () => {
      const mine = isOwnKey(own, k);
      let warning = "Requests made with it will be refused.";
      if (mine) warning = "This is the key this dashboard uses: revoking it disconnects the dashboard.";
      else if (!own.known) warning += " If it is the key this dashboard uses, revoking it disconnects the dashboard.";
      const confirmRow = el("div", { class: "confirm-row" },
        el("span", { text: `Revoke the key "${k.name || k.id}" (${k.prefix || k.id})? ${warning}` }),
        button("Revoke key", "btn btn-danger btn-small", async () => {
          try {
            await apiJson(`/api/mirabase/v2/api-keys/${encodeURIComponent(k.id)}`, { method: "DELETE" });
            showToast("Key revoked");
          } catch (err) {
            showToast(`Revoke failed: ${err.message}`);
          }
          await refreshActiveTab();
        }),
        button("Cancel", "btn btn-small", () => cell.replaceChildren(start)),
      );
      cell.replaceChildren(confirmRow);
    });
    cell.append(start);
    return cell;
  }

  async function loadKeys() {
    const tbody = $("keys-tbody");
    if (!state.connected) {
      setRows(tbody, [], "No API key.", 6);
      return;
    }
    let keys;
    let own;
    try {
      [keys, own] = await Promise.all([listAll("/api/mirabase/v2/api-keys"), ownKey()]);
    } catch (err) {
      setRows(tbody, [], err.message, 6);
      return;
    }
    setRows(
      tbody,
      keys.map((k) => {
        const name = el("td", { text: k.name || k.id });
        if (isOwnKey(own, k)) name.append(" ", el("span", { class: "cap-tag", text: "this dashboard" }));
        const caps = el("td", {}, ...(k.capabilities || []).map((c) => el("span", { class: "cap-tag", text: c })));
        const spaces = Array.isArray(k.allowed_space_ids) ? k.allowed_space_ids.join(", ") : "not limited";
        return el("tr", {},
          name,
          el("td", { class: "meta-line", text: k.prefix || "--" }),
          caps,
          el("td", { class: "meta-line", text: spaces }),
          el("td", { class: "meta-line", text: fmtTime(k.last_used_at) || "never" }),
          k.revoked_at ? el("td", { class: "muted", text: `Revoked ${fmtTime(k.revoked_at)}` }) : revokeCell(k, own),
        );
      }),
      "No API keys.",
      6,
    );
  }

  function parentPath(p) {
    const parts = p.split("/").filter(Boolean);
    parts.pop();
    return "/" + parts.join("/");
  }

  function renderTree(message) {
    const list = $("tree-list");
    if (message) {
      list.replaceChildren(el("div", { class: "tree-note muted", text: message }));
      return;
    }
    const rows = state.treeNodes.map((node) => {
      const isDir = node.kind === "dir";
      const row = el("button", { class: "tree-row", type: "button" },
        el("span", { class: "tree-name", text: isDir ? `${node.name}/` : node.name }),
        el("span", { class: "meta-line", text: isDir ? "folder" : node.kind === "file" ? fmtBytes(node.size_bytes) : node.kind }),
      );
      row.addEventListener("click", () => (isDir ? loadTree(node.path) : openFile(node)));
      return row;
    });
    if (!rows.length) rows.push(el("div", { class: "tree-note muted", text: "This folder is empty." }));
    if (state.treeCursor) rows.push(button("Load more", "btn btn-small tree-more", () => loadTree(state.treePath, true)));
    list.replaceChildren(...rows);
  }

  async function loadTree(path = state.treePath, more = false) {
    const spaceId = $("files-space-select").value;
    if (!spaceId) {
      renderTree(state.connected ? "No Space to show. Create one above." : "No API key.");
      return;
    }
    if (!more) {
      state.treePath = path;
      state.treeNodes = [];
      state.treeCursor = null;
    }
    $("tree-path").textContent = state.treePath;
    try {
      const q = new URLSearchParams({ path: state.treePath, limit: String(PAGE_LIMIT) });
      if (more && state.treeCursor) q.set("cursor", state.treeCursor);
      const res = await apiJson(`/api/mirabase/v2/spaces/${encodeURIComponent(spaceId)}/tree?${q}`);
      state.treeNodes.push(...(res.data || []));
      state.treeCursor = res.next_cursor || null;
      renderTree();
    } catch (err) {
      renderTree(err.message);
    }
  }

  function setFileInfo(lines) {
    const info = $("file-info");
    info.replaceChildren(...lines.map((line) => el("div", { text: line })));
    info.classList.toggle("hidden", lines.length === 0);
  }

  function setSaveStatus(text, isError) {
    const s = $("save-status");
    s.textContent = text;
    s.classList.toggle("status-error", Boolean(isError));
  }

  // syncSaveButton turns Save off while the path in the field is a file that was opened and cannot be edited here.
  function syncSaveButton() {
    const o = state.open;
    const blocked = Boolean(o && !o.editable && o.space === $("files-space-select").value && o.path === $("write-path").value.trim());
    $("save-file-btn").disabled = blocked;
    $("write-content").disabled = blocked;
  }

  function showUneditable(node, spaceId, reason, type) {
    state.open = { space: spaceId, path: node.path, editable: false };
    $("write-content").value = "";
    setFileInfo([
      `Name: ${node.name}`,
      `Size: ${Number.isFinite(node.size_bytes) ? fmtBytes(node.size_bytes) : "unknown"}`,
      `Type: ${type || node.media_type || "unknown"}`,
      `${reason} It is not loaded into the editor, and it cannot be saved from here.`,
    ]);
    syncSaveButton();
  }

  // decodeText returns the text of bytes that are UTF-8 text a textarea round-trips exactly, with the line ending to
  // write it back with; null for anything else (not UTF-8, a NUL, or mixed line endings).
  function decodeText(bytes) {
    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      return null;
    }
    if (text.includes("\u0000")) return null;
    const crlf = (text.match(/\r\n/g) || []).length;
    const cr = (text.match(/\r/g) || []).length;
    const lf = (text.match(/\n/g) || []).length;
    if (cr === 0) return { text, eol: "\n" };
    if (cr === crlf && lf === crlf) return { text: text.replace(/\r\n/g, "\n"), eol: "\r\n" };
    return null;
  }

  async function openFile(node) {
    const spaceId = $("files-space-select").value;
    $("write-path").value = node.path;
    $("preview-title").textContent = node.path;
    setSaveStatus("");
    setFileInfo([]);
    if (Number.isFinite(node.size_bytes) && node.size_bytes > TEXT_MAX_BYTES) {
      showUneditable(node, spaceId, "The file is larger than 1 MiB.");
      return;
    }
    let res;
    try {
      const q = new URLSearchParams({ path: node.path });
      res = await api(`/api/mirabase/v2/spaces/${encodeURIComponent(spaceId)}/files?${q}`);
    } catch (err) {
      showUneditable(node, spaceId, `The file could not be read: ${err.message}.`);
      return;
    }
    if (!res.ok) {
      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }
      showUneditable(node, spaceId, `The file could not be read: ${errorText(res.status, res.statusText, data)}.`);
      return;
    }
    // The proxy relabels what the engine sent: text of any kind arrives as text/plain, JSON as JSON, the rest as bytes.
    const served = (res.headers.get("Content-Type") || "").toLowerCase();
    const type = res.headers.get("X-Mirabase-Upstream-Type") || node.media_type || "";
    const textual = served.startsWith("text/plain; charset=utf-8") || served.startsWith("application/json");
    if (!textual) {
      await res.body?.cancel();
      showUneditable(node, spaceId, "The file is not UTF-8 text.", type);
      return;
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > TEXT_MAX_BYTES) {
      showUneditable({ ...node, size_bytes: bytes.byteLength }, spaceId, "The file is larger than 1 MiB.", type);
      return;
    }
    const decoded = decodeText(bytes);
    if (!decoded) {
      showUneditable({ ...node, size_bytes: bytes.byteLength }, spaceId, "The file is not plain UTF-8 text with one kind of line ending.", type);
      return;
    }
    state.open = { space: spaceId, path: node.path, etag: res.headers.get("ETag") || "", type, eol: decoded.eol, editable: true };
    $("write-content").value = decoded.text;
    syncSaveButton();
  }

  async function saveFile() {
    const spaceId = $("files-space-select").value;
    const p = $("write-path").value.trim();
    if (!spaceId) {
      setSaveStatus("Choose a Space first.", true);
      return;
    }
    if (!p.startsWith("/") || p.endsWith("/")) {
      setSaveStatus("The path must start with / and name a file.", true);
      return;
    }
    const o = state.open && state.open.space === spaceId && state.open.path === p ? state.open : null;
    if (o && !o.editable) return;
    let content = $("write-content").value;
    const headers = {};
    if (o) {
      // The file as it was opened: keep its type and line endings, and replace it only if nobody changed it since.
      if (o.eol === "\r\n") content = content.replace(/\r?\n/g, "\r\n");
      headers["Content-Type"] = o.type || "text/plain; charset=utf-8";
      if (o.etag) headers["If-Match"] = o.etag;
    } else {
      // A path that was not opened is a new file: never overwrite one that is already there.
      headers["Content-Type"] = /\.(md|markdown)$/i.test(p) ? "text/markdown; charset=utf-8" : "text/plain; charset=utf-8";
      headers["If-None-Match"] = "*";
    }
    setSaveStatus("Saving");
    try {
      const q = new URLSearchParams({ path: p });
      const res = await api(`/api/mirabase/v2/spaces/${encodeURIComponent(spaceId)}/files?${q}`, { method: "PUT", headers, body: content });
      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }
      if (!res.ok) {
        // 412 and 409 say the file changed or already exists: shown as the API worded it, and it stays on screen.
        setSaveStatus(`Not saved. ${errorText(res.status, res.statusText, data)}`, true);
        return;
      }
      if (res.status === 202) {
        setSaveStatus("Sent as a proposal: the file changes when a reviewer approves it.");
        return;
      }
      const etag = res.headers.get("ETag") || (data && data.version_id ? `"${data.version_id}"` : "");
      state.open = { space: spaceId, path: p, etag, type: headers["Content-Type"], eol: o ? o.eol : "\n", editable: true };
      $("preview-title").textContent = p;
      setSaveStatus(data && data.version_created === false ? "No change to save." : `Saved ${p}`);
      await loadTree(state.treePath);
    } catch (err) {
      setSaveStatus(`Not saved. ${err.message}`, true);
    }
  }

  function resultCard(head, text) {
    const card = el("div", { class: "result-card" });
    if (head.length) card.append(el("div", { class: "result-head" }, ...head.map((h) => el("span", { text: h }))));
    card.append(el("div", { class: "result-text", text }));
    return card;
  }

  async function runPlayground() {
    const spaceId = $("pg-space-select").value;
    const mode = $("pg-mode").value;
    const query = $("pg-query").value.trim();
    const meta = $("pg-meta");
    const out = $("pg-results");
    if (!spaceId) {
      showToast("Choose a Space");
      return;
    }
    if (!query) {
      showToast("Enter a query");
      return;
    }
    // The API takes 500 to 16000.
    const budget = Math.min(16000, Math.max(500, Math.round(Number($("pg-budget").value)) || 2000));
    meta.replaceChildren(el("span", { class: "muted", text: "Running" }));
    out.replaceChildren();

    const t0 = performance.now();
    const badge = (text) => meta.replaceChildren(el("span", { class: "mono-badge", text }));
    try {
      if (mode === "search") {
        const data = await postJson("/api/mirabase/v2/retrieval/search", { space_ids: [spaceId], query, limit: 8 });
        badge(`${Math.round(performance.now() - t0)} ms`);
        const hits = data.data || [];
        out.replaceChildren(
          ...(hits.length
            ? hits.map((h, i) =>
                resultCard(
                  [`#${i + 1} ${h.path || h.title || h.entry_id}`, `score ${Number(h.score || 0).toFixed(3)}${h.index_failed ? ", indexing failed" : h.freshness === "pending_index" ? ", not indexed yet" : ""}`],
                  String(h.text || "").slice(0, 600),
                ),
              )
            : [el("div", { class: "muted", text: "No results." })]),
        );
      } else if (mode === "context") {
        const data = await postJson("/api/mirabase/v2/retrieval/context", { space_ids: [spaceId], task: query, budget_tokens: budget, render: "compact" });
        badge(`${Math.round(performance.now() - t0)} ms, ${data.tokens_used} of ${data.budget_tokens} tokens`);
        const text = data.rendered && typeof data.rendered.text === "string" ? data.rendered.text : JSON.stringify(data.items || [], null, 2);
        out.replaceChildren(resultCard([`${(data.items || []).length} items`], text));
      } else {
        const data = await postJson("/api/mirabase/v2/retrieval/answer", { space_ids: [spaceId], question: query, budget_tokens: budget });
        badge(`${Math.round(performance.now() - t0)} ms`);
        const citations = data.citations || [];
        const head = [data.reason ? `${data.status} (${data.reason})` : String(data.status), `${citations.length} citations`];
        out.replaceChildren(
          resultCard(head, String(data.answer || "")),
          ...citations.map((c) => resultCard([`[${c.citation_id}] ${c.path || c.title || c.entry_id}`], String(c.text || "").slice(0, 600))),
        );
      }
    } catch (err) {
      badge(`Failed after ${Math.round(performance.now() - t0)} ms`);
      out.replaceChildren(el("div", { class: "result-card", text: err.message }));
    }
  }

  let refreshing = null;
  async function refreshActiveTab() {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      try {
        await loadStatus();
        await loadSpaces();
        if (state.activeTab === "overview") await loadOverview();
        if (state.activeTab === "agents") await Promise.all([loadAgents(), loadKeys()]);
        if (state.activeTab === "files") await loadTree(state.treePath);
        syncSaveButton();
      } catch (err) {
        showToast(`Refresh failed: ${err.message}`);
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  }

  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  $("refresh-btn").addEventListener("click", refreshActiveTab);
  $("agent-project-mode").addEventListener("change", loadAgents);
  $("agent-tools-mode").addEventListener("change", loadAgents);
  $("files-space-select").addEventListener("change", () => {
    syncSaveButton();
    loadTree("/");
  });
  $("tree-up-btn").addEventListener("click", () => loadTree(parentPath(state.treePath)));
  $("write-path").addEventListener("input", syncSaveButton);
  $("save-file-btn").addEventListener("click", saveFile);
  $("pg-run-btn").addEventListener("click", runPlayground);
  $("pg-query").addEventListener("keydown", (e) => {
    if (e.key === "Enter") runPlayground();
  });

  $("config-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const keyInput = $("cfg-key");
    try {
      await postJson("/api/config", { base_url: $("cfg-url").value.trim(), api_key: keyInput.value.trim() });
      keyInput.value = "";
      showToast("Connection saved");
      state.open = null;
      state.treePath = "/";
      await refreshActiveTab();
    } catch (err) {
      showToast(`Connection not saved: ${err.message}`);
    }
  });

  $("create-space-btn").addEventListener("click", async () => {
    const input = $("new-space-name");
    const name = input.value.trim();
    if (!name) return;
    try {
      const sp = await postJson("/api/mirabase/v2/spaces", { name });
      input.value = "";
      showToast("Space created");
      await loadSpaces();
      if (sp && sp.id) $("files-space-select").value = sp.id;
      await loadTree("/");
    } catch (err) {
      showToast(`Create Space failed: ${err.message}`);
    }
  });

  refreshActiveTab();
})();
