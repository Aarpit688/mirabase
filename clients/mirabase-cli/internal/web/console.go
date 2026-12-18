package web

import (
	"bytes"
	"embed"
	"errors"
	"html"
	"io/fs"
	"net/http"
	"path"
	"strings"
)

// The console is the application Mirabase Cloud serves as its console, built without the account system (the local
// edition of apps/developer-console). scripts/build-console.mjs writes it to console/dist before the CLI is built; a
// binary built without it holds only this folder's README and serves the classic dashboard.
//
// The page is served under the same rules as the classic dashboard (see the package comment): loopback Host, a token
// in the served page that every /api/ request must carry, no inline script. It never holds the API key: its requests go
// to /api/mirabase/…, which this process forwards with the key.
//
//go:embed all:console
var embeddedConsole embed.FS

const (
	// consoleCSP is the page policy of the console. Unlike the classic dashboard it styles elements inline
	// (style-src 'unsafe-inline') and lays its graph out in a worker of its own origin; script is still its own
	// files only, and it connects nowhere but here. The file preview shows a picture, a sound, a video or a PDF it has
	// read through this server from a blob: URL it made itself, hence blob: for img, media and frame, and nothing more:
	// no other origin, and the bytes are never fetched by the browser from anywhere but here.
	//
	// It draws Word, PowerPoint and Excel files with a WebAssembly parser of its own bundle (a .wasm file served from
	// here), run in a module worker the library starts from a blob: URL it makes itself. Hence 'wasm-unsafe-eval' in
	// script-src, which lets the page compile WebAssembly and nothing else (no eval, no inline script, no other
	// origin), and blob: for workers.
	consoleCSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src blob:; frame-src blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

	// consoleHashedDir is where the console's build writes the files it names after their content (Vite's assets/), and
	// consoleHashedCacheControl how long a browser may keep them: a year, without asking again. private: the console is
	// served on this machine only.
	consoleHashedDir          = "assets/"
	consoleHashedCacheControl = "private, max-age=31536000, immutable"

	consoleTokenMeta  = "mirabase-dashboard-token"
	consoleAPIURLMeta = "mirabase-api-url"
)

// consoleTypes are the kinds of file the console bundle may hold, by extension. A file of another kind is not served.
var consoleTypes = map[string]string{
	".js":    "text/javascript; charset=utf-8",
	".css":   "text/css; charset=utf-8",
	".svg":   "image/svg+xml",
	".png":   "image/png",
	".ico":   "image/x-icon",
	".webp":  "image/webp",
	".woff2": "font/woff2",
	".txt":   "text/plain; charset=utf-8",
	".wasm":  "application/wasm",
}

// bundledConsole returns the console built into this binary, or nil when it was built without one.
func bundledConsole() fs.FS {
	sub, err := fs.Sub(embeddedConsole, "console/dist")
	if err != nil {
		return nil
	}
	if _, err := fs.Stat(sub, "index.html"); err != nil {
		return nil
	}
	return sub
}

// HasConsole reports whether this binary carries the console, so `mirabase web` can say which interface it opens.
func HasConsole() bool {
	return bundledConsole() != nil
}

// loadConsolePage reads the bundle's page and checks that it can carry what the server writes into it.
func loadConsolePage(bundle fs.FS) ([]byte, error) {
	page, err := fs.ReadFile(bundle, "index.html")
	if err != nil {
		return nil, err
	}
	if bytes.Count(page, []byte("</head>")) != 1 {
		return nil, errors.New("the console page has no single </head> to carry its token")
	}
	for _, name := range []string{consoleTokenMeta, consoleAPIURLMeta} {
		if bytes.Contains(page, []byte(name)) {
			return nil, errors.New("the console page already names " + name)
		}
	}
	return page, nil
}

// consoleIndex is the console's page with this process's token and the engine's address written into its head. The
// address is only shown (in the snippets and prompts the console prints); the page sends its requests here.
func (s *Server) consoleIndex() []byte {
	metas := `<meta name="` + consoleTokenMeta + `" content="` + s.token + `">` +
		`<meta name="` + consoleAPIURLMeta + `" content="` + html.EscapeString(s.getClient().BaseURL) + `">`
	return bytes.Replace(s.consolePage, []byte("</head>"), []byte(metas+"</head>"), 1)
}

// handleConsole serves the console: a file of the bundle by its path, and the page itself for every other path
// without an extension, which is one of the console's own addresses (/files, /memory, …). guard has already limited
// these requests to GET and HEAD from this page or the address bar.
func (s *Server) handleConsole(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimPrefix(r.URL.Path, "/")
	ext := path.Ext(name)
	if name == "" || name == "index.html" || ext == "" {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(s.consoleIndex())
		return
	}
	ctype, ok := consoleTypes[ext]
	if !ok || !fs.ValidPath(name) {
		writeJSONError(w, http.StatusNotFound, "not found")
		return
	}
	data, err := fs.ReadFile(s.console, name)
	if err != nil {
		writeJSONError(w, http.StatusNotFound, "not found")
		return
	}
	w.Header().Set("Content-Type", ctype)
	if strings.HasPrefix(name, consoleHashedDir) {
		// The build names every file under assets/ after its content, so a name never changes meaning: the browser keeps
		// it instead of asking again on every page load. The page itself, which names them, stays no-store.
		w.Header().Set("Cache-Control", consoleHashedCacheControl)
	}
	_, _ = w.Write(data)
}

// handleAgentKeys issues a key for one agent, limited to the Spaces chosen (`space_ids`, or the older `space_id`): an
// Agent principal with the role's capabilities, its membership of each Space, then the key (issueScopedAgentKey, which takes back what it made when a step fails).
// The console's "Connect an agent" form calls it; the key is in the response once and is not kept here.
func (s *Server) handleAgentKeys(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var req struct {
		Name     string   `json:"name"`
		SpaceID  string   `json:"space_id"`
		SpaceIDs []string `json:"space_ids"`
		Role     string   `json:"role"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	role, ok := agentRoles[req.Role]
	if !ok {
		writeJSONError(w, http.StatusBadRequest, "role must be "+agentRoleNames)
		return
	}
	spaces, err := agentSpaces(req.SpaceID, req.SpaceIDs)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	if len(spaces) == 0 {
		writeJSONError(w, http.StatusBadRequest, "space_ids must name at least one Space the key is limited to")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" || len(name) > 256 {
		writeJSONError(w, http.StatusBadRequest, "name must be 1 to 256 characters")
		return
	}
	c := s.getClient()
	if !c.HasKey() {
		writeJSONError(w, http.StatusUnauthorized, "No API key is set, so no key was issued. Set MIRABASE_API_KEY and start mirabase web again.")
		return
	}
	issued, err := issueScopedAgentKey(r.Context(), c, name, spaces, role)
	if err != nil {
		writeJSONError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, issued)
}
