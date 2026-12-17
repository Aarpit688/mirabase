package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"runtime"
	"time"

	"github.com/mirabase/mirabase/clients/mirabase-cli/internal/web"
)

const webUsage = `Usage: mirabase web [--addr 127.0.0.1:4011] [--open] [--classic]

Start the Mirabase console in the browser for the server at MIRABASE_API_URL, a self-hosted engine or Mirabase Cloud:
what is connected, files with their versions, memories with their sources, what an agent receives for a question,
keys (and a form that issues a key for one agent, limited to one Space), the processing queue and the request logs.
It is the console of Mirabase Cloud without the account pages.

It listens on this machine only and has no sign-in, so --addr takes a loopback address and nothing else. The key from
MIRABASE_API_KEY stays in this process's memory: it is sent to the server, never to the browser, and never written to
disk. Stop it with Ctrl-C.

In a self-hosted checkout (this directory or one above it holds .self-host/root-key.json, written by
./scripts/self-host.sh up) no variable is needed: without MIRABASE_API_KEY the console uses that root key, with the
address in .self-host/client.env; MIRABASE_API_URL is used for it only when client.env has none and it names this
machine or a private network. The file must be private (mode 0600) and yours.

--classic opens the small dashboard of earlier versions instead (agent hosts, a key entered in the page). A binary
built without the console (go install, a plain go build) always opens that one; the released CLI has the console, and
from a checkout "node scripts/build-console.mjs" before "go build" builds it in (clients/mirabase-cli/README.md).`

func cmdWeb(ctx context.Context, args []string) error {
	fs := flag.NewFlagSet("web", flag.ContinueOnError)
	setUsage(fs, webUsage)
	addr := fs.String("addr", "127.0.0.1:4011", "loopback address to listen on")
	openBrowser := fs.Bool("open", false, "open the console in the default browser")
	classic := fs.Bool("classic", false, "open the small dashboard of earlier versions instead of the console")
	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return nil
		}
		return usageError{err}
	}
	if fs.NArg() > 0 {
		return usageError{fmt.Errorf("unexpected argument %q", fs.Arg(0))}
	}
	if err := web.ValidateListenAddr(*addr); err != nil {
		return usageError{err}
	}

	wd, _ := os.Getwd()
	client, err := webClient(wd, os.Stdout)
	if err != nil {
		return err
	}
	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		return err
	}
	// The server checks the address the listener really has: localhost is resolved by the system, not by us.
	srv, err := web.NewServer(web.Options{
		Client:     client,
		WorkDir:    wd,
		Version:    version,
		ListenAddr: ln.Addr().String(),
		Classic:    *classic,
	})
	if err != nil {
		ln.Close()
		return err
	}
	dashboardURL := "http://" + ln.Addr().String()
	console := web.HasConsole() && !*classic
	if console {
		fmt.Printf("Mirabase console: %s (this machine only; stop it with Ctrl-C)\n", dashboardURL)
	} else {
		fmt.Printf("Mirabase dashboard: %s (this machine only; stop it with Ctrl-C)\n", dashboardURL)
		if !*classic {
			fmt.Println("This binary was built without the console, so it opens the classic dashboard. The released CLI (npm, Homebrew, a release archive) has the console.")
			fmt.Println("To build it in from a checkout (Node.js 24 and npm): cd clients/mirabase-cli && node scripts/build-console.mjs && go build -o bin/mirabase ./cmd/mirabase")
		}
	}
	switch {
	case client.HasKey():
	case console:
		fmt.Println("MIRABASE_API_KEY is not set in this shell: set it and start mirabase web again. In a self-hosted checkout, ./scripts/self-host.sh console does both.")
	default:
		fmt.Println("MIRABASE_API_KEY is not set in this shell: the dashboard shows the agent hosts, and the rest once a key is entered on its Overview page.")
	}

	httpSrv := &http.Server{
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		// A request body is at most one file of 16 MiB from this machine's own browser.
		ReadTimeout: 60 * time.Second,
		IdleTimeout: 2 * time.Minute,
		// No WriteTimeout: an answer can take longer than a minute, and a streamed one stays open while it is written.
		MaxHeaderBytes: 64 << 10,
	}
	errCh := make(chan error, 1)
	go func() {
		err := httpSrv.Serve(ln)
		if errors.Is(err, http.ErrServerClosed) {
			err = nil
		}
		errCh <- err
	}()
	// The listener is already accepting connections, so the page loads on the first try.
	if *openBrowser {
		if err := openURLInBrowser(dashboardURL); err != nil {
			fmt.Printf("The browser could not be opened (%v); open the address above yourself.\n", err)
		}
	}

	select {
	case <-ctx.Done():
		shutCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		if err := httpSrv.Shutdown(shutCtx); err != nil {
			// A request still running (a long answer) does not keep the process alive.
			_ = httpSrv.Close()
		}
		return <-errCh
	case err := <-errCh:
		return err
	}
}

func openURLInBrowser(rawURL string) error {
	switch runtime.GOOS {
	case "darwin":
		return exec.Command("open", rawURL).Start()
	case "windows":
		return exec.Command("rundll32", "url.dll,FileProtocolHandler", rawURL).Start()
	default:
		return exec.Command("xdg-open", rawURL).Start()
	}
}
