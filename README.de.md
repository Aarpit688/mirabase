<p align="center"><img src="docs/assets/brand/mirabase-banner-dark.webp" alt="Mirabase" width="600"></p>

<p align="center"><img alt="Der Erinnerungsgraph der Mirabase-Konsole: zuerst der ganze Graph, dann bewegt sich der Zeiger auf die Erinnerung 'The Tern launch is on March 18.' und ihre drei Quelldateien leuchten auf, die Ansicht zoomt an sie heran, ihre Infokarte öffnet sich mit diesen Quellen, und die Ansicht zoomt zurück auf den ganzen Graphen." src="docs/assets/films/console-graph.gif" width="820"></p>
<p align="center"><sub>Der Erinnerungsgraph in der lokalen Konsole (<code>mirabase web</code>) mit Beispieldaten eines erfundenen Teams.</sub></p>

<!-- badges:start -->
<p align="center">
  <a href="https://github.com/mirabase/mirabase/releases/latest"><img src="https://img.shields.io/github/v/release/mirabase/mirabase" alt="Neuestes Release"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/ci.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/codeql.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/codeql.yml/badge.svg?branch=main" alt="CodeQL · main"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/mirabase/mirabase"><img src="https://api.scorecard.dev/projects/github.com/mirabase/mirabase/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="Apache-2.0"></a>
  <a href="https://github.com/mirabase/mirabase"><img src="https://img.shields.io/github/stars/mirabase/mirabase" alt="GitHub stars"></a>
</p>

<details><summary>Pakete, Agentenanbindung, Build-Status und Community</summary>

<p align="center">
  <strong>CLI, SDKs und API</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/cli"><img src="https://img.shields.io/npm/v/@mirabase/cli?label=npm%20CLI" alt="npm @mirabase/cli"></a>
  <a href="https://github.com/mirabase/homebrew-tap"><img src="https://img.shields.io/badge/Homebrew-CLI-FBB040.svg" alt="Homebrew mirabase/tap/mirabase"></a>
  <a href="https://www.npmjs.com/package/@mirabase/sdk"><img src="https://img.shields.io/npm/v/@mirabase/sdk?label=npm%20SDK" alt="npm @mirabase/sdk"></a>
  <a href="https://pypi.org/project/mirabase/"><img src="https://img.shields.io/pypi/v/mirabase?label=PyPI%20SDK" alt="PyPI mirabase"></a>
  <a href="https://pkg.go.dev/github.com/mirabase/mirabase/sdk-go"><img src="https://pkg.go.dev/badge/github.com/mirabase/mirabase/sdk-go.svg" alt="Go SDK · pkg.go.dev"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/schema/tsp-output/developer/openapi.public.yaml"><img src="https://img.shields.io/badge/OpenAPI-3.1-6BA539.svg" alt="OpenAPI 3.1"></a>
</p>

<p align="center">
  <strong>Downloads und Image-Pulls</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/cli"><img src="https://img.shields.io/npm/dm/@mirabase/cli?label=npm%20CLI" alt="npm @mirabase/cli downloads per month"></a>
  <a href="https://www.npmjs.com/package/@mirabase/sdk"><img src="https://img.shields.io/npm/dm/@mirabase/sdk?label=npm%20SDK" alt="npm @mirabase/sdk downloads per month"></a>
  <a href="https://pypi.org/project/mirabase/"><img src="https://img.shields.io/pypi/dm/mirabase?label=PyPI%20SDK" alt="PyPI mirabase downloads per month"></a>
  <a href="https://github.com/mirabase/mirabase/releases"><img src="https://img.shields.io/github/downloads/mirabase/mirabase/total?label=GitHub%20releases" alt="GitHub release asset downloads"></a>
  <a href="https://hub.docker.com/r/mirabase/mirabase-engine"><img src="https://img.shields.io/docker/pulls/mirabase/mirabase-engine?label=Docker%20Hub" alt="Docker Hub pulls · mirabase/mirabase-engine"></a>
</p>

<p align="center">
  <strong>Bereitstellung und Prüfung von Releases</strong><br>
  <a href="https://github.com/mirabase/mirabase/pkgs/container/mirabase-engine"><img src="https://img.shields.io/badge/GHCR-engine-2563EB.svg" alt="ghcr.io/mirabase/mirabase-engine"></a>
  <a href="https://github.com/mirabase/mirabase/pkgs/container/charts%2Fmirabase"><img src="https://img.shields.io/badge/Helm-OCI%20chart-0F1689.svg" alt="oci://ghcr.io/mirabase/charts/mirabase"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/docs/self-hosting.md#verify-a-release"><img src="https://img.shields.io/badge/Sigstore-verify-246BCE.svg" alt="Release-Signaturen prüfen"></a>
  <a href="https://www.npmjs.com/package/@mirabase/migrate"><img src="https://img.shields.io/npm/v/@mirabase/migrate?label=npm%20migrate" alt="npm @mirabase/migrate"></a>
</p>

<p align="center">
  <strong>TypeScript-Integrationen auf npm</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/langchain"><img src="https://img.shields.io/npm/v/@mirabase/langchain?label=LangChain" alt="npm @mirabase/langchain"></a>
  <a href="https://www.npmjs.com/package/@mirabase/langgraph"><img src="https://img.shields.io/npm/v/@mirabase/langgraph?label=LangGraph" alt="npm @mirabase/langgraph"></a>
  <a href="https://www.npmjs.com/package/@mirabase/mastra"><img src="https://img.shields.io/npm/v/@mirabase/mastra?label=Mastra" alt="npm @mirabase/mastra"></a>
  <a href="https://www.npmjs.com/package/@mirabase/openai-agents"><img src="https://img.shields.io/npm/v/@mirabase/openai-agents?label=OpenAI%20Agents" alt="npm @mirabase/openai-agents"></a>
  <a href="https://www.npmjs.com/package/@mirabase/vercel-ai"><img src="https://img.shields.io/npm/v/@mirabase/vercel-ai?label=Vercel%20AI%20SDK" alt="npm @mirabase/vercel-ai"></a>
</p>

<p align="center">
  <strong>Python-Integrationen auf PyPI</strong><br>
  <a href="https://pypi.org/project/mirabase-langchain/"><img src="https://img.shields.io/pypi/v/mirabase-langchain?label=LangChain" alt="PyPI mirabase-langchain"></a>
  <a href="https://pypi.org/project/mirabase-langgraph/"><img src="https://img.shields.io/pypi/v/mirabase-langgraph?label=LangGraph" alt="PyPI mirabase-langgraph"></a>
  <a href="https://pypi.org/project/mirabase-crewai/"><img src="https://img.shields.io/pypi/v/mirabase-crewai?label=CrewAI" alt="PyPI mirabase-crewai"></a>
  <a href="https://pypi.org/project/mirabase-llamaindex/"><img src="https://img.shields.io/pypi/v/mirabase-llamaindex?label=LlamaIndex" alt="PyPI mirabase-llamaindex"></a>
  <a href="https://pypi.org/project/mirabase-openai-agents/"><img src="https://img.shields.io/pypi/v/mirabase-openai-agents?label=OpenAI%20Agents" alt="PyPI mirabase-openai-agents"></a>
</p>

<p align="center">
  <strong>MCP-Server und Tools für Agenten</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/mcp"><img src="https://img.shields.io/npm/v/@mirabase/mcp?label=npm%20MCP" alt="npm @mirabase/mcp"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/server.json"><img src="https://img.shields.io/badge/MCP-server.json-30363D.svg" alt="MCP · io.github.mirabase/mirabase"></a>
  <a href="https://github.com/mirabase/skills"><img src="https://img.shields.io/badge/agent%20skills-mirabase%2Fskills-111111.svg" alt="Agent skills: mirabase/skills"></a>
  <a href="https://glama.ai/mcp/servers/mirabase/mirabase"><img src="https://glama.ai/mcp/servers/mirabase/mirabase/badges/score.svg" alt="Mirabase MCP server – quality and maintenance score on Glama"></a>
  <a href="https://mcptry.com/servers/io.github.mirabase/mirabase"><img src="https://mcptry.com/badge/io.github.mirabase/mirabase" alt="mcptry"></a>
  <a href="https://www.tensorblock.co/mcp/servers/github-mirabase-mirabase-9d96dd51"><img src="https://mcp-index.tensorblock.co/v1/servers/github-mirabase-mirabase-9d96dd51/badge.svg" alt="TensorBlock MCP Index"></a>
</p>

<p align="center">
  <strong>Mit Mirabase Cloud verbinden</strong><br>
  <a href="https://cursor.com/en/install-mcp?name=mirabase&amp;config=eyJ1cmwiOiJodHRwczovL2FwaS5taXJhYmFzZS5pby9tY3AifQ=="><img src="https://cursor.com/deeplink/mcp-install-dark.svg" alt="Mirabase zu Cursor hinzufügen"></a>
  <a href="https://insiders.vscode.dev/redirect/mcp/install?name=mirabase&amp;config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A//api.mirabase.io/mcp%22%7D"><img src="https://img.shields.io/badge/VS_Code-Install_MCP_server-0098FF?logo=visualstudiocode&amp;logoColor=white" alt="Mirabase in VS Code installieren"></a>
</p>

<p align="center">
  <strong>Builds und Beiträge</strong><br>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/image-cold-build.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/image-cold-build.yml/badge.svg?branch=main" alt="Image cold build · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/helm-kind.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/helm-kind.yml/badge.svg?branch=main" alt="Helm chart on kind · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/homebrew-verify.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/homebrew-verify.yml/badge.svg?branch=main" alt="Homebrew · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/dco.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/dco.yml/badge.svg?event=pull_request" alt="DCO · pull requests"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/CONTRIBUTING.md#commits"><img src="https://img.shields.io/badge/DCO-git%20commit%20--s-238636.svg" alt="Developer Certificate of Origin · git commit -s"></a>
</p>

<p align="center">
  <strong>Community</strong><br>
  <a href="https://github.com/mirabase/mirabase/graphs/contributors"><img src="https://img.shields.io/github/contributors/mirabase/mirabase" alt="Mitwirkende"></a>
  <a href="https://github.com/mirabase/mirabase/forks"><img src="https://img.shields.io/github/forks/mirabase/mirabase" alt="GitHub forks"></a>
  <a href="https://github.com/mirabase/mirabase/issues"><img src="https://img.shields.io/github/issues/mirabase/mirabase" alt="GitHub issues"></a>
  <a href="https://github.com/mirabase/mirabase/pulls"><img src="https://img.shields.io/github/issues-pr/mirabase/mirabase" alt="GitHub pull requests"></a>
  <a href="https://github.com/mirabase/mirabase/discussions"><img src="https://img.shields.io/github/discussions/mirabase/mirabase" alt="Discussions"></a>
  <a href="https://news.ycombinator.com/item?id=50849359"><img src="https://img.shields.io/badge/Hacker%20News-discuss-FF6600?logo=ycombinator&amp;logoColor=white" alt="Discuss on Hacker News"></a>
  <a href="https://deepwiki.com/mirabase/mirabase"><img src="https://deepwiki.com/badge.svg" alt="Ask DeepWiki"></a>
</p>

</details>
<!-- badges:end -->

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.es.md">Español</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a></p>

<p align="center"><a href="https://mirabase.io">Website</a> · <a href="https://mirabase.io/developers">Dokumentation</a> · <a href="https://mirabase.io/roadmap">Roadmap</a> · <a href="https://mirabase.io/roadmap/overview">Engineering-Überblick</a></p>

**Mirabase bietet alles, was du brauchst, um deinen Agenten besseren Kontext zu geben: eine einzige quelloffene Engine für versionierte Dateien, eine Wissensbasis, ein Langzeitgedächtnis und den Context Compiler.**

**Das Problem: Kontextfragmentierung.** Der Kontext eines Agenten ist über Dateien, Wissen und Gedächtnis sowie über die Agenten verstreut, die sich die Arbeit teilen; jeder Teil liegt in einem eigenen Speicher und veraltet mit der Zeit. Mirabase verwaltet den Kontext an einem Ort außerhalb der Agenten: Dateien, Wissen und Gedächtnis bauen auf denselben Daten auf, und Claude Code, Codex und jeder andere MCP-Client lesen und schreiben im selben Space. Wenn du den Agenten wechselst oder Arbeit übergibst, beginnt der nächste mit denselben Dateien, demselben Wissen und demselben Gedächtnis.

- **Versionierte Dateien.** Agenten schreiben Dateien und Gespräche über REST oder MCP; jede Änderung ist eine Version, die du vergleichen und zurücksetzen kannst.
- **Extrahiertes Wissen.** Jede Version wird geparst und indiziert, sodass die Suche nach Bedeutung sofort funktioniert.
- **Erinnerungen mit Herkunft.** Aus Dateien und Gesprächen extrahierte Erinnerungen nennen die Version und den Satz, aus dem sie stammen, und folgen der Datei, wenn sie sich ändert. Erinnerungen, die du direkt schreibst, können Quellen mitführen.
- **Kontext-Compiler.** Ein Aufruf liefert innerhalb eines Token-Budgets die Passagen und Erinnerungen, die eine Aufgabe braucht, mit ihren Quellen: in einem LoCoMo-Test 82% weniger Eingabe-Tokens als das gesamte Gespräch, bei 96% seiner Genauigkeit ([Benchmarks](#benchmarks)).

<img alt="Film: Zwischen 'Memory and' und 'for agents.' erscheinen nacheinander in Blau files, versions, branches, permissions, Spaces und knowledge; am Ende bleibt more stehen. Danach leuchtet das Architekturdiagramm unter vier Überschriften Teil für Teil auf: Files first (Versionierte Dateien), Indexed history (Extrahiertes Wissen), Cited memory (Erinnerungen mit Herkunft) und Compiled to fit (Kontext-Compiler). Ein Pfeil führt vom Compiler zurück zu 'Your agent or app': Der Compiler liefert pro Aufgabe ein Kontextpaket innerhalb eines Token-Budgets und gibt für jeden Eintrag die Quelle an. Zum Schluss erscheinen 'Optimal context for your agents.' und mirabase.io." src="docs/assets/films/00-layers-compiler.gif" width="820">

## Schnellstart

Wähle, wo Mirabase läuft, und verbinde dann deinen Agenten oder deinen Code.

**Du kommst von Mem0, Zep, Letta oder Hindsight?** [Bring deine Daten mit einem Befehl mit](#migrate).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/quickstart-flow-de-dark.svg">
  <img alt="Wo soll Mirabase laufen? Auf deinem Rechner (Docker) → Lokaler Starter: Von Claude Code oder Codex einrichten lassen / Installationsskript ausführen → Modell für Erinnerungen und Antworten einrichten (Anbieterschlüssel oder Ollama) → Agenten über MCP verbinden oder SDK, CLI oder REST-API nutzen. Ohne eigenen Server → Mirabase Cloud: Bei console.mirabase.io anmelden und einen API-Schlüssel erstellen → Agenten über MCP verbinden oder SDK, CLI oder REST-API nutzen." src="docs/assets/quickstart-flow-de-light.svg" width="560">
</picture>

| | Selbst hosten | Mirabase Cloud |
| --- | --- | --- |
| So startest du | [Vom Agenten einrichten lassen](#vom-agenten-einrichten-lassen) oder [das Installationsskript ausführen](#installationsskript-ausführen) | [Mit GitHub oder E-Mail anmelden](https://console.mirabase.io) und einen API-Schlüssel erstellen ([Details](#mirabase-cloud-verwenden)) |
| Voraussetzungen | Docker mit 6 GiB Arbeitsspeicher und 12 GB freiem Speicherplatz | Ein GitHub-Konto oder eine E-Mail-Adresse |
| Modelle | Die Suche funktioniert sofort. Erinnerungen und Antworten brauchen ein Modell, das du selbst einrichtest: einen Anbieterschlüssel oder Ollama | Enthalten |
| API-Adresse | `http://127.0.0.1:4010` | `https://api.mirabase.io` |
| Geeignet für | Mirabase auf deinem Rechner ausprobieren; für echte Daten siehe [Deployment](#deployment) | Mirabase ohne eigenen Server nutzen |

### Vom Agenten einrichten lassen

Öffne deinen Coding-Agenten in einem leeren Verzeichnis und füge diesen Prompt ein. Jeder Agent, der Shell-Befehle ausführen kann, eignet sich: Claude Code, Codex, Cursor, Gemini CLI und andere.

```text
Führe git clone --branch v0.11.4 --depth 1 https://github.com/mirabase/mirabase.git aus,
wechsle in das neue Verzeichnis mirabase und
lies AGENTS.md. Richte Mirabase auf diesem Rechner so ein, wie im Abschnitt
"If you were asked to set Mirabase up for someone" beschrieben: Prüfe die Voraussetzungen,
starte den Starter-Stack mit Docker Compose, führe die Demo aus und lade API-URL und
Schlüssel.
Frage mich danach, welchen MCP-Client ich verwende und ob der Agent nur lesen oder auch
schreiben darf. Erstelle gemäß docs/mcp.md einen eigenen API-Schlüssel mit diesem Zugriff
für den Standard-Space und verbinde meinen Client damit mit dem lokalen MCP-Server.
Installiere für diesen Client auch die offiziellen Skills aus mirabase/skills, sofern ich
nicht nur die Tools verlange; schalte bei einem Nur-Lese-Schlüssel das Speichern der
Gespräche aus. Prüfe danach, ob der Client den Server auflistet.
Schreibe niemals den Root-Schlüssel in eine Client-Konfiguration und gib Schlüssel nicht
vollständig aus.
Erkläre jeden Schritt; wenn ein Befehl fehlschlägt, halte an und erkläre, warum.
```

Der Agent erstellt für deinen MCP-Client einen eigenen, eingeschränkten Schlüssel. Der Client zeigt Mirabase erst nach einem Neustart an: Beende ihn und öffne ihn erneut, oder starte eine neue Sitzung.

<a id="migrate"></a>
### Du kommst von Mem0, Zep, Letta oder Hindsight?

Bring deine Daten mit. Ein Befehl liest den Export auf deiner Festplatte und zeigt genau, was importiert wird; mit `--apply` wird geschrieben. Er ruft den anderen Dienst nie auf, braucht keine seiner Zugangsdaten und lässt sich erneut ausführen, ohne etwas doppelt zu schreiben.

```bash
npx @mirabase/migrate mem0 memories.json           # jede Erinnerung, unter ihrem Nutzer oder Agenten
npx @mirabase/migrate zep thread.json edges.json   # Gespräche mit ihren Zeiten und die Fakten, die noch gelten
npx @mirabase/migrate letta agent.af               # Memory-Blöcke als Dateien, das Gespräch, Archiv-Passagen
npx @mirabase/migrate hindsight bank.zip           # der Originaltext jedes Dokuments, unter seiner Bank
```

In Mirabase sind deine Daten mehr als eine Liste von Erinnerungen. Dokumente und Gespräche werden zu versionierten Dateien, und jede daraus extrahierte Erinnerung nennt die Dateiversion und den Satz, aus dem sie stammt, und folgt der Datei, wenn sie sich ändert. Benötigt Node.js 22 oder neuer; der Hindsight-Import erscheint mit der nächsten Version. Siehe [was aus jeder Quelle übernommen wird und wie du einen Import fortsetzt](integrations/migrate/) oder die [Dokumentation](https://mirabase.io/developers/integrations).

### Installationsskript ausführen

```bash
curl -fsSL https://raw.githubusercontent.com/mirabase/mirabase/main/scripts/install.sh | sh
```

Das Installationsskript lädt das neueste Release nach `./mirabase` herunter, holt das veröffentlichte Engine-Image und startet den Starter: Engine, Datenbank und ein kleines Embedding-Modell. Es verwendet kein `sudo`. Findet es einen Anbieter-Schlüssel oder Ollama, fragt es, welches Modell verwendet werden soll; sonst wählt es keines. Wer das Skript vorher lesen möchte, findet es unter [`scripts/install.sh`](scripts/install.sh).

Am Ende gibt es die Zeilen für die nächsten Schritte aus. Sie laden API-URL und Schlüssel in deine Shell und starten dann die Demo (ein Schreibvorgang, eine Bearbeitung, der Diff und eine Suche):

```bash
cd mirabase
eval "$(docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env)"
docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js demo
```

Der erste Start lädt das Engine-Image (etwa 600 MB: bei einer schnellen Verbindung eine Minute, bei einer langsamen länger) und einmalig ein kleines Embedding-Modell (610 MiB), sodass die Suche ohne Schlüssel nach Bedeutung sortiert. Spätere Starts dauern Sekunden. Bevor es etwas herunterlädt, prüft das Installationsskript Docker, den Port und den freien Speicherplatz; schlägt der Start fehl, führt es `./scripts/self-host.sh doctor --starter` aus, das Ursache und Abhilfe nennt. Führe das Skript nach der Behebung erneut aus: Bereits Heruntergeladenes bleibt erhalten.

Das Engine-Image liegt auch auf Docker Hub: [`mirabase/mirabase-engine`](https://hub.docker.com/r/mirabase/mirabase-engine), aber nur für die Releases, deren Release Notes „Also on Docker Hub“ nennen; es kann also ein Release hinter ghcr.io liegen. Um den Starter mit der neuesten Version dort zu starten, führe im Verzeichnis `mirabase` Folgendes aus:

```bash
echo 'MIRABASE_IMAGE=docker.io/mirabase/mirabase-engine:0.11.4' >> .env
docker compose -f compose.quickstart.yml up -d --wait
```

Verbinde dann einen Agenten und öffne die Konsole, im Verzeichnis `mirabase`:

```bash
./scripts/self-host.sh agent --starter     # der eigene Schlüssel des Agenten für einen Space und die MCP-Zeilen für deinen Client
./scripts/self-host.sh console --starter   # die Konsole im Browser (braucht die CLI, unten)
```

`agent` legt den Schlüssel in `~/.config/mirabase/agent.env` ab, nur für dich lesbar, und gibt ihn nie aus. `--read-only` stellt einen Schlüssel aus, der nur liest, `--space ext:<repository>` gibt dem Agenten einen eigenen Space, und `--name` verbindet einen weiteren Agenten. Die Konsole zeigt jeden Agenten mit seinem Space und seinem Schlüssel.

> [!IMPORTANT]
> **Es wird kein Sprachmodell für dich ausgewählt.** Der Starter (von deinem Agenten oder vom Installationsskript eingerichtet) speichert und versioniert Dateien und durchsucht sie mit seinem kleinen lokalen Embedding-Modell nach Bedeutung. Antworten liefern `503 answer_not_configured`, und es werden keine Erinnerungen extrahiert, bis du einen Anbieter-Schlüssel exportierst oder Ollama startest und dann `./scripts/setup-models.sh` ausführst (**Modell für Erinnerungen und Antworten einrichten**, unten).
>
> **Der Starter ist zum Ausprobieren gedacht, nicht für echte Daten.** Die Datenbankpasswörter sind fest vorgegeben, und er verwendet unverschlüsseltes HTTP: Betreibe ihn nur unter `127.0.0.1`, und verwende für echte Daten den [Stack für einen Rechner](docs/self-hosting.md#docker-compose-one-machine). `MIRABASE_API_KEY` aus der `env`-Zeile ist der Root-Schlüssel: Gib ihn niemals einem Agenten und starte aus dieser Shell keine Coding-Agenten.

### In einem einzelnen Container ausführen

Um Mirabase mit einem einzigen Befehl auszuprobieren, startet das Image [`mirabase/mirabase`](https://hub.docker.com/r/mirabase/mirabase) die Engine, PostgreSQL und ein kleines Embedding-Modell in einem Container:

```bash
docker run -d --name mirabase -p 127.0.0.1:4010:4010 -v mirabase-data:/var/lib/mirabase mirabase/mirabase:0.11.3
docker logs -f mirabase                                               # auf "Mirabase is ready" warten, dann Ctrl-C
docker exec mirabase node /app/dist/starter/main.js demo
eval "$(docker exec mirabase /opt/mirabase/all-in-one/start.sh env)"  # lädt API-URL und Schlüssel
```

`0.11.3` ist das neueste All-in-one-Image auf Docker Hub: Das Release 0.11.4 erschien ohne eines. Ein Release, das das Image veröffentlicht, sagt es in seinen Release Notes („All-in-one image“); dann wird diese Zeile auf seine Version gesetzt.

Beim ersten Start wird das Embedding-Modell (610 MiB) in das Volume heruntergeladen. Die Demo schreibt und bearbeitet `/demo/launch.md`; in Schritt 4 erscheinen die bearbeitete Version und „We ship the Quokka release on Monday.“. Es ist kein Sprachmodell angebunden, sodass die Schritte für Erinnerungen und Antworten übersprungen werden und diese Funktionen deaktiviert bleiben, bis du eines konfigurierst: [Übergib die Modelleinstellungen bei `docker run`](docs/self-hosting.md#the-all-in-one-image) und verwende dasselbe Volume weiter. Der Hinweis auf `setup-models.sh` am Ende der Demo von 0.11.3 gilt nur für Compose. Dieses Image dient zum Ausprobieren von Mirabase: Verwende für echte Daten deinen eigenen Embedding-Dienst und dein eigenes Sprachmodell und betreibe die Datenbank separat ([Deployment](#deployment)).

Beende den Container mit `docker stop -t 90 mirabase`. Ein sauberes Herunterfahren kann etwa 30 Sekunden dauern; nach Dockers Standard von 10 Sekunden wird der Container beendet (Exit-Code 137), und PostgreSQL stellt die Datenbank beim nächsten Start aus ihrem Log wieder her. Mit `--stop-timeout 90` bei `docker run` gilt dieselbe Wartezeit für jedes `docker stop`. Das Daten-Volume bleibt erhalten.

### Mirabase Cloud verwenden

[Mirabase Cloud](https://mirabase.io/?utm_source=github&utm_medium=readme&utm_campaign=oss) stellt dieselbe Engine und API als gehosteten Dienst bereit. Melde dich auf [console.mirabase.io](https://console.mirabase.io) mit GitHub oder mit einem per E-Mail gesendeten Code an und erstelle einen API-Schlüssel. MCP-Clients verbinden sich mit `https://api.mirabase.io/mcp`; siehe [Mirabase Cloud](#mirabase-cloud).

### Agenten oder Code verbinden

Die Clients funktionieren mit einer selbst gehosteten Engine und mit Mirabase Cloud. Ohne die Adresse deiner Engine verbinden sie sich mit Mirabase Cloud:

| Client | Befehl | Voraussetzungen |
| --- | --- | --- |
| MCP in deinen Coding-Agenten | `npx @mirabase/mcp install` | Node.js 22 oder neuer. Für Mirabase Cloud fragt der Installer, ob sich die Agenten per OAuth anmelden oder einen API-Schlüssel verwenden; für deine eigene Engine ein API-Schlüssel und `--api-url` ([Details](docs/mcp.md#all-clients-on-this-machine)) |
| SDK | `npm install @mirabase/sdk` · `pip install mirabase` | `MIRABASE_API_KEY`, für deine eigene Engine zusätzlich `MIRABASE_API_URL` ([Im Code verwenden](#im-code-verwenden)) |
| CLI | `brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase` · `npm install -g @mirabase/cli` | macOS oder Linux; `MIRABASE_API_KEY`, für deine eigene Engine zusätzlich `MIRABASE_API_URL` ([CLI](docs/sdks.md#cli)) |

Um Dateien, Versionen und Erinnerungen im Browser anzusehen, installiere die CLI und führe `./scripts/self-host.sh console` im Checkout eines Stacks für einen Rechner aus (`--starter` für den Starter), oder `mirabase web --open` in der Shell, in die du API-Adresse und Schlüssel geladen hast ([die Konsole](docs/sdks.md#the-console)).

<details><summary>Modell für Erinnerungen und Antworten einrichten</summary>

Exportiere einen Anbieter-Schlüssel (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, …) oder starte Ollama und führe dann `./scripts/setup-models.sh` aus. Es listet auf, was es gefunden hat, fragt, welches Modell verwendet werden soll, schreibt `.env`, startet die Engine neu und prüft jedes Modell mit einem echten Aufruf ([Konfiguration](docs/configuration.md#models)).

Um den gesamten Ablauf ohne Modell zu sehen, bindet `./scripts/setup-models.sh --provider stand-in` einen Platzhalter an, der Sätze als Zitat zurückgibt. Er ist kein Sprachmodell: Verwende ihn für die Demo und die Beispiele, nicht für deine eigenen Dateien.

Dateien, die gespeichert wurden, bevor ein Modell angebunden war, haben noch keine Erinnerungen (und Dateien, die der Platzhalter verarbeitet hat, behalten dessen kopierte Sätze). Wenn `./scripts/setup-models.sh` ein echtes Modell anbindet, nennt es die Zahl dieser Dateien und bietet an, ihre Erinnerungen zu extrahieren (`docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js redistill`: ein Modellaufruf pro Datei, im Hintergrund).

Das DashScope-Preset ruft nur die Region Singapur (international) auf, und ein Schlüssel aus der Region Festlandchina (Peking) bekommt dort `401`: Die Einrichtung für einen solchen Schlüssel steht in der [Konfiguration](docs/configuration.md#dashscope-keys-from-mainland-china).

Welche Modelle Mirabase verwendet, welche davon optional sind und was wo installiert wird: [Modelle und was installiert wird](docs/models.md).

</details>

<details><summary>MCP-Client nach dem Installationsskript oder von Hand verbinden</summary>

[Vom Agenten einrichten lassen](#vom-agenten-einrichten-lassen) erledigt das für dich. Öffne nach dem Installationsskript deinen Coding-Agenten im Verzeichnis `mirabase` und füge diesen Prompt ein:

```text
Lies Schritt 4 des Abschnitts "If you were asked to set Mirabase up for someone" in
AGENTS.md sowie docs/mcp.md. Frage mich, welchen MCP-Client ich verwende und ob der Agent
nur lesen oder auch schreiben darf, erstelle dann einen eigenen API-Schlüssel mit diesem
Zugriff und verbinde den Client damit mit dem lokalen MCP-Server. Schreibe niemals den
Root-Schlüssel in eine Client-Konfiguration und gib Schlüssel nicht vollständig aus.
```

Mit einem Befehl: `./scripts/self-host.sh agent --starter` (oben). Von Hand geht es so: Die Engine stellt unter `$MIRABASE_API_URL/mcp` einen MCP-Endpunkt bereit. Hinterlege niemals den Root-Schlüssel in einem dauerhaft laufenden Client; er besitzt volle Mandantenrechte, einschließlich der Ausstellung neuer Schlüssel. Gib jedem Agenten einen eigenen Schlüssel, der auf die benötigten Spaces und Ordner beschränkt ist: Lege mit dem Root-Schlüssel einen Principal für den Agenten an, stelle einen Schlüssel aus, dessen `actor_id` dieser Principal ist und dessen `allowed_space_ids` seine Spaces aufführt, und mache den Agenten zum Mitglied jedes dieser Spaces. Der Zugriff wird über `grant_capabilities` sowohl beim Principal als auch beim Schlüssel festgelegt: `knowledge:read` mit der Rolle `viewer` für reinen Lesezugriff, `knowledge:write` mit der Rolle `editor` für Schreibzugriff, `knowledge:answer` für Antworten und `memory:confirm` für das Plugin und Projekterinnerungen. Die Befehle stehen in [docs/mcp.md](docs/mcp.md#give-the-agent-its-own-key). Bei Mirabase Cloud erstellst du den Schlüssel des Agenten in der Konsole. Mit dem Schlüssel des Agenten in `AGENT_KEY` fügst du den Server zu deinem Client hinzu:

**Claude Code**

```bash
claude mcp add --transport http --scope user mirabase "$MIRABASE_API_URL/mcp" \
  --header "Authorization: Bearer $AGENT_KEY"
```

Ohne `--scope user` ist der Server nur in dem Verzeichnis verfügbar, in dem du den Befehl ausgeführt hast.

**Codex** speichert den Namen der Umgebungsvariablen, nicht den Schlüssel; exportiere `AGENT_KEY` daher in der Shell, in der du Codex startest. Um den Schlüssel für spätere Shells zu behalten, speichere ihn wie in [docs/mcp.md](docs/mcp.md#keep-revoke-and-replace-the-key) beschrieben und führe `. ~/.config/mirabase/agent.env` aus, bevor du Codex startest:

```bash
codex mcp add mirabase --url "$MIRABASE_API_URL/mcp" --bearer-token-env-var AGENT_KEY
```

Für ein Gedächtnis über Sitzungen hinweg in Claude Code speichert das Plugin [mirabase/skills](https://github.com/mirabase/skills) Gespräche; verwende es anstelle der obigen Zeile mit `claude mcp add`, nicht zusätzlich dazu ([Einrichtung](docs/mcp.md#claude-code)). Dasselbe Repository enthält einen `AGENTS.md`-Abschnitt für Codex.

- **Weniger Tools laden:** `/mcp?toolsets=core,memory` listet nur die Core- und Memory-Tools auf und reduziert damit die Tool-Definitionen, die ein Agent pro Verbindung lädt, um etwa 40% ([Benchmarks](docs/benchmarks.md#mcp-tool-definition-tokens)).
- **Weitere Clients:** [docs/mcp.md](docs/mcp.md#connect-a-client) beschreibt die Schritte für Cursor, Claude Desktop und weitere Clients und was für jeden Client installiert sein muss.
- **Anmeldung oder API-Schlüssel:** Mirabase Cloud unterstützt die Anmeldung per OAuth für MCP-Clients, daher verbindet sich auch ein Client, der nur eine URL entgegennimmt, etwa claude.ai oder ChatGPT, und du genehmigst ihn in der Konsole. Eine selbst gehostete Engine akzeptiert nur API-Schlüssel, die im `Authorization`-Header gesendet werden ([gehostete Chat-Apps](docs/mcp.md#hosted-chat-apps)).

</details>

<details><summary>Was der Starter braucht</summary>

- `curl` und `tar` für das Installationsskript, oder Git für den Start aus einem Klon
- Docker Engine 20.10 oder neuer mit Compose 2.24 oder neuer (Docker Desktop, OrbStack oder Colima unter macOS; `docker-ce` mit `docker-compose-plugin` unter Linux), mit 6 GiB Arbeitsspeicher und 12 GB freiem Speicherplatz
- Eine Bash-kompatible Shell (unter Windows WSL 2 mit Integration von Docker Desktop; das Repository innerhalb von WSL mit dessen eigenem `git` klonen: [Was du brauchst](docs/self-hosting.md#what-you-need); ungetestet). Ohne WSL läuft der Starter aus PowerShell, aber die Zeilen mit `git clone`, `eval` und `curl` in dieser README sind Bash: [Windows ohne WSL](docs/configuration.md#windows-without-wsl) sagt, was du stattdessen ausführst
- `jq` für die Schlüsselbefehle in [docs/mcp.md](docs/mcp.md)
- Zum Ausführen sind kein Modell-API-Schlüssel und keine lokale Node.js-Installation nötig: Der Starter läuft in Docker mit einem kleinen lokalen Embedding-Modell, sodass Dateien, Versionen und Suche sofort funktionieren. Antworten und das Extrahieren von Erinnerungen brauchen ein Sprachmodell, das du selbst wählst (siehe den Hinweis oben; die Beispiele unter [Im Code verwenden](#im-code-verwenden) brauchen Node.js 24 mit pnpm, Python oder Go). Die vollständige Liste steht unter [Was du brauchst](docs/self-hosting.md#what-you-need); `./scripts/self-host.sh doctor --starter` prüft sie

</details>

<details><summary>Aus einem Klon statt mit dem Installationsskript starten</summary>

Oder starte aus einem Klon: das Release klonen, Engine und Datenbank starten, API-URL und Schlüssel in die Shell laden und die Demo ausführen:

```bash
git clone --branch v0.11.4 --depth 1 https://github.com/mirabase/mirabase.git && cd mirabase
docker compose -f compose.quickstart.yml up -d --wait
eval "$(docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env)"
docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js demo
```

Der Klon ist der Release-Tag, also lädt der Starter das veröffentlichte Image dieses Releases. Um den Code zu ändern, klone stattdessen `main` (ohne `--branch` und `--depth`). `main` nennt in der Regel ebenfalls das veröffentlichte Image des neuesten Releases; während ein neues Release veröffentlicht wird, nennt es das Image dieses Releases, bevor es existiert, und Compose baut die Engine dann aus dem Checkout. Um die aus deinem Checkout gebaute Engine zu starten, setze `MIRABASE_IMAGE=mirabase-engine:local` und ergänze `--build` in der `up`-Zeile. Der Build dauert etwa 6 bis 15 Minuten, je nach Rechner und Netzwerk, und braucht 12 GB Speicherplatz und 6 GiB Arbeitsspeicher. Um das Image stattdessen von Docker Hub zu laden, setze `MIRABASE_IMAGE=docker.io/mirabase/mirabase-engine:0.11.4` (wie oben gezeigt) oder eine neuere Version, falls [Docker Hub eine listet](https://hub.docker.com/r/mirabase/mirabase-engine/tags).

</details>

<details><summary>Was die Demo zeigt</summary>

Die Demo zeigt einen Schreibvorgang, eine Bearbeitung, den Diff und eine Suche; mit einem Modell folgen extrahierte Erinnerungen und eine belegte Antwort:

<img alt="Terminal-Aufzeichnung: Die Demo schreibt eine Datei, bearbeitet sie mit If-Match, zeigt beide Versionen, listet die aus der bearbeiteten Version extrahierten Erinnerungen auf und beantwortet eine Frage mit Verweis auf diese Version." src="docs/assets/demo.gif" width="820">

<sub>Die Demo ändert in einer Datei "Friday" zu "Monday"; die extrahierten Erinnerungen und die Antwort verweisen beide auf die bearbeitete Version. Aufgezeichnet mit <code>docs/assets/record-demo.sh</code> auf dem Starter mit dem Platzhalter als gewähltem Modell (<code>./scripts/setup-models.sh --provider stand-in</code>), in doppelter Geschwindigkeit.</sub>

```text
1. Write /demo/launch.md
   version ver_9b70…
2. Edit "on Friday" to "on Monday" with If-Match: "ver_9b70…"
   version ver_b1d0…
3. History of /demo/launch.md: 2 versions in total, newest first: ver_b1d0…, ver_9b70…
   -We ship the Quokka release on Friday.
   +We ship the Quokka release on Monday.
4. Search: When do we ship the Quokka release?
   /demo/launch.md @ ver_b1d0… (the edited version)
   "We ship the Quokka release on Monday."
5. Memories extracted from the file
   skipped: no language model is connected, so nothing extracts memories. Connect one (a provider key in your
   shell, or Ollama on this machine): ./scripts/setup-models.sh
6. Answer: When do we ship the Quokka release?
   skipped: no language model is connected (the API answers 503 answer_not_configured). The same command
   connects one.
```

Schritt 4 findet den bearbeiteten Satz und verweist auf die neue Version (`ver_b1d0…`). Nach `./scripts/setup-models.sh` listet Schritt 5 die aus dieser Version extrahierten Erinnerungen auf, jede mit dem Satz, aus dem sie stammt, und Schritt 6 verweist in seiner Antwort auf dieselbe Version.

</details>

<details><summary>Logs, Portkonflikte und Beenden des Starters</summary>

Schlägt ein Befehl fehl, prüfe die Engine-Logs mit `docker compose -f compose.quickstart.yml logs engine`. Bricht `up` mit `port is already allocated` ab, belegt ein anderes Programm Port 4010: Trage `MIRABASE_PORT=4020` in eine `.env`-Datei neben `compose.quickstart.yml` ein und führe `up` erneut aus. Nach einer Änderung von `MIRABASE_PORT` führe die `eval`-Zeile erneut aus: Sie gibt die Adresse mit dem neuen Port aus. [docs/troubleshooting.md](docs/troubleshooting.md) listet weitere Fehler und ihre Behebung auf, darunter einen ersten Start, der zu hängen scheint.

Mit `docker compose -f compose.quickstart.yml down` stoppst du den Starter (mit `-v` werden auch Daten und Schlüssel gelöscht).

</details>

## Mirabase in Aktion

<details name="graph-layout" open>
<summary>Spirale</summary>

<img alt="Der Erinnerungsgraph der Mirabase-Konsole: zuerst der ganze Graph, dann bewegt sich der Zeiger auf die Erinnerung 'The Tern launch is on March 18.' und ihre drei Quelldateien leuchten auf, die Ansicht zoomt an sie heran, ihre Infokarte öffnet sich mit diesen Quellen, und die Ansicht zoomt zurück auf den ganzen Graphen." src="docs/assets/films/console-graph.gif" width="820">

</details>
<details name="graph-layout">
<summary>Band</summary>

<img alt="Der Erinnerungsgraph der Mirabase-Konsole im Layout „Band“: zuerst der ganze Graph, dann bewegt sich der Zeiger auf die Erinnerung 'The Tern launch is on March 18.' und ihre drei Quelldateien leuchten auf, die Ansicht zoomt an sie heran, ihre Infokarte öffnet sich mit diesen Quellen, und die Ansicht zoomt zurück auf den ganzen Graphen." src="docs/assets/films/console-graph-ribbon.gif" width="820">

</details>
<details name="graph-layout">
<summary>Raster</summary>

<img alt="Der Erinnerungsgraph der Mirabase-Konsole im Layout „Raster“: zuerst der ganze Graph, dann bewegt sich der Zeiger auf die Erinnerung 'The Tern launch is on March 18.' und ihre drei Quelldateien leuchten auf, die Ansicht zoomt an sie heran, ihre Infokarte öffnet sich mit diesen Quellen, und die Ansicht zoomt zurück auf den ganzen Graphen." src="docs/assets/films/console-graph-grid.gif" width="820">

</details>

<sub>Der Erinnerungsgraph in der lokalen Konsole (`mirabase web`) mit Beispieldaten eines erfundenen Teams.</sub>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/token-chart-dark.svg">
  <img alt="Balkendiagramm der Eingabe-Tokens pro Frage bei LoCoMo, Claude Haiku antwortet: gesamtes Gespräch im Prompt, 31.299 Tokens bei 86,10% Genauigkeit; Mirabase-Kontext (Deep-Stufe, 4.000-Token-Budget), 5.510 Tokens bei 82,92% Genauigkeit." src="docs/assets/token-chart-light.svg" width="820">
</picture>

<sub>LoCoMo, Claude Haiku antwortet. Mirabase-Kontext: Deep-Stufe, 4.000-Token-Budget. Die Eingabe-Tokens umfassen den vollständigen Antwort-Prompt. Einstellungen und Einschränkungen: [Benchmarks](#benchmarks).</sub>

## Inhalt

- **Loslegen**
  - [Schnellstart](#schnellstart)
    - [Vom Agenten einrichten lassen](#vom-agenten-einrichten-lassen)
    - [Installationsskript ausführen](#installationsskript-ausführen)
    - [In einem einzelnen Container ausführen](#in-einem-einzelnen-container-ausführen)
    - [Mirabase Cloud verwenden](#mirabase-cloud-verwenden)
    - [Agenten oder Code verbinden](#agenten-oder-code-verbinden)
  - [Mirabase in Aktion](#mirabase-in-aktion)
  - [Im Code verwenden](#im-code-verwenden)
  - [Weitere Einstiegspunkte](#weitere-einstiegspunkte)
- **Verstehen**
  - [Funktionsweise](#funktionsweise)
    - [Versionierte Dateien](#1-versionierte-dateien)
    - [Extrahiertes Wissen](#2-extrahiertes-wissen)
    - [Erinnerungen mit Herkunft](#3-erinnerungen-mit-herkunft)
    - [Kontext-Compiler](#kontext-compiler)
    - [Warum Dateien den Kern bilden](#warum-dateien-den-kern-bilden)
  - [Einen Space mit mehreren Agenten teilen](#einen-space-mit-mehreren-agenten-teilen)
  - [Warum Mirabase](#warum-mirabase)
  - [Benchmarks](#benchmarks)
  - [Was noch fehlt](#was-noch-fehlt)
- **Betreiben und erweitern**
  - [Deployment](#deployment)
  - [Mirabase Cloud](#mirabase-cloud)
  - [Integrationen](#integrationen)
  - [Mirabase erweitern](#mirabase-erweitern)
- **Mitmachen**
  - [Roadmap und Funktionswünsche](#roadmap-und-funktionswünsche)
  - [Mitwirken](#mitwirken)
  - [Community](#community)
  - [Lizenz](#lizenz)
- **Mehr**
  - [Dokumentation](docs/README.md)
  - [Roadmap](ROADMAP.md)
  - [Engineering-Überblick](https://mirabase.io/roadmap/overview)

> [!NOTE]
> **Für KI-Agenten:** Diese README ist nicht die API-Referenz. Zum Einrichten von Mirabase folge [AGENTS.md, Abschnitt "If you were asked to set Mirabase up for someone"](AGENTS.md#if-you-were-asked-to-set-mirabase-up-for-someone). Um die API aufzurufen, lies zuerst `GET /llms.txt` auf der laufenden Engine und `GET /v2/openapi.yaml` nur für genaue Feldschemas ([Die gesamte API](#im-code-verwenden)). Mirabase hat Version 1.0 noch nicht erreicht: Die API kann sich zwischen Minor-Versionen ändern.

## Im Code verwenden

| Sprache | Installation | Anleitung |
| --- | --- | --- |
| TypeScript | `npm install @mirabase/sdk` | [TypeScript-SDK](docs/sdks.md#typescript) |
| Python | `pip install mirabase` | [Python-SDK](docs/sdks.md#python) |
| Go | `go get github.com/mirabase/mirabase/sdk-go@v0.11.5` | [Go-SDK](docs/sdks.md#go) |
| CLI (macOS, Linux) | `brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase` oder `npm install -g @mirabase/cli` | [CLI](docs/sdks.md#cli) |

Unter Debian, Ubuntu oder mit Homebrew-Python lehnt `pip install` die Installation außerhalb einer virtuellen Umgebung ab (PEP 668): Installiere in einer, `python3 -m venv .venv && . .venv/bin/activate && pip install mirabase`.

Die Clients lesen Adresse und Schlüssel aus `MIRABASE_API_URL` und `MIRABASE_API_KEY`; die `eval`-Zeile im [Schnellstart](#schnellstart) lädt sie für den Starter. Ohne `MIRABASE_API_URL` verbinden sie sich mit Mirabase Cloud und brauchen dann einen Schlüssel für Mirabase Cloud.

<details><summary>TypeScript</summary>

```ts
import { Mirabase } from "@mirabase/sdk";

const mb = new Mirabase(); // reads MIRABASE_API_URL and MIRABASE_API_KEY

await mb.files.write(
  "/notes/plan.md",
  "# Plan\n\nWe ship on Friday. Tina owns the launch.\n",
  { waitSeconds: 10 },
);
const pack = await mb.context("when do we ship, and who owns it?", {
  budget_tokens: 2000,
  render: "compact",
});
console.log(pack.rendered?.text); // passages and memories, within 2,000 tokens
```

Das SDK gibt es nur als ESM, und das Snippet verwendet `await` auf oberster Ebene: Speichere es in einer Datei, deren Name auf `.mjs` endet (`.mts` für TypeScript), oder in einem Projekt, dessen `package.json` `"type": "module"` enthält, und führe es mit Node.js 20.3 oder neuer aus. Als `.js`- oder `.ts`-Datei in einem CommonJS-Projekt schlägt es mit `Cannot use import statement outside a module` fehl.

</details>

<details><summary>Python</summary>

```python
from mirabase import Mirabase

mb = Mirabase()  # reads MIRABASE_API_URL and MIRABASE_API_KEY

mb.files.write(
    "/notes/plan.md",
    "# Plan\n\nWe ship on Friday. Tina owns the launch.\n",
    wait_seconds=10,
)
pack = mb.context(
    "when do we ship, and who owns it?",
    budget_tokens=2000,
    render="compact",
)
print(pack["rendered"]["text"])  # passages and memories, within 2,000 tokens
```

</details>

<details><summary>REST-API mit curl aufrufen</summary>

Schreibe bei geladener API-URL und geladenem Schlüssel eine Datei und suche danach:

```bash
curl -fsS -X PUT "$MIRABASE_API_URL/v2/spaces/default/files?path=/notes/plan.md" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: text/markdown" \
  --data-binary 'We ship on Friday. Tina owns the launch.'

curl -fsS -X POST "$MIRABASE_API_URL/v2/retrieval/search" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: application/json" \
  -d '{"query": "who owns the launch"}'

curl -fsS -X POST "$MIRABASE_API_URL/v2/retrieval/context" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: application/json" \
  -d '{"task": "when do we ship, and who owns the launch?", "budget_tokens": 2000}'
```

Die Suchantwort liefert `/notes/plan.md` zusammen mit der `version_id` des Schreibvorgangs. Der letzte Aufruf ist der Kontext-Compiler: Er nimmt `task` (die Suche nimmt `query`) und liefert ein Paket für diese Aufgabe innerhalb von `budget_tokens`, mit `rendered.text` zum direkten Einfügen in einen Prompt und `items`, die auf Datei und Version verweisen.

</details>

<details><summary>Die gesamte API</summary>

Die Beispiele oben zeigen einige Aufrufe. Für alle anderen Operationen (Erinnerungen, Antworten, Branches, Schlüssel), ihre Request-Bodys und ihre Fehler nutze statt dieser Seite die folgenden Quellen:

| Quelle | Inhalt |
| --- | --- |
| `GET /llms.txt` auf einer laufenden Engine | Der Leitfaden für Agenten; lies ihn zuerst. Jede Operation nach Zweck, die Regeln für Schlüssel und Fähigkeiten, Idempotenz, Vergessen und Wiederherstellen, Branches sowie die Namen der MCP-Tools mit der `?toolsets=`-Syntax |
| `GET /v2/openapi.yaml` auf einer laufenden Engine, oder [`schema/tsp-output/developer/openapi.public.yaml`](schema/tsp-output/developer/openapi.public.yaml) | Das OpenAPI-3.1-Dokument der Entwickler-API unter `/v2`, für genaue Feldschemas. Es ist etwa 2 MB groß (51.000 Zeilen): Lies es nicht vollständig. Finde eine Operation mit `grep -n '^  /v2/memories' schema/tsp-output/developer/openapi.public.yaml` oder `grep -n 'operationId: Branches_merge'` auf derselben Datei und lies diesen Block |
| [docs/api.md](docs/api.md) | Welche Pfade und OpenAPI-Tags jede Ressource abdecken (Dateien, Branches, Retrieval, Erinnerungen, Schlüssel), danach Authentifizierung, Fehler, bedingte Schreibvorgänge, Wiederholungen, Paginierung |
| [docs/mcp.md](docs/mcp.md) | Schlüssel für Agenten, Client-Einrichtung, die Tool-Liste |
| [AGENTS.md](AGENTS.md) | Das Einrichtungsverfahren für Coding-Agenten sowie Struktur, Befehle und Regeln dieses Repositorys |

Beim Starter liegt die API unter `http://127.0.0.1:4010` (`MIRABASE_PORT` ändert das), die ersten beiden sind also `$MIRABASE_API_URL/llms.txt` und `$MIRABASE_API_URL/v2/openapi.yaml`.

Die Request-Bodys unterscheiden sich je nach Operation: Die Suche nimmt `query`, der Kontext-Compiler `task` und Antworten `question`. Antworten brauchen die Fähigkeit `knowledge:answer` und ein Modell. Das Mergen eines Branches erfordert einen `Idempotency-Key`-Header und eine `message` im Body ([docs/api.md](docs/api.md#concurrency-and-retries)). `DELETE /v2/memories/{memory_id}` vergisst eine Erinnerung widerrufbar: `POST /v2/memories/{memory_id}/restore` stellt sie standardmäßig innerhalb von 30 Tagen wieder her. `DELETE /v2/memories/{memory_id}?mode=erase` löscht sie endgültig. Prüfe Feldnamen im OpenAPI-Dokument, statt sie aus einer anderen Operation abzuleiten.

</details>

## Weitere Einstiegspunkte

| Du willst | Starte mit |
| --- | --- |
| Die ersten Aufrufe mit TypeScript, Python oder curl machen | [docs/quickstart.md](docs/quickstart.md): eine Datei schreiben, sie per Suche finden, eine Antwort erhalten, die diese Datei als Quelle nennt, einen Agenten über MCP anbinden |
| Einer längeren Schritt-für-Schritt-Anleitung folgen | [docs/walkthrough.md](docs/walkthrough.md): eine Datei schreiben, sie sicher bearbeiten, ihre Historie lesen, auf einem Branch arbeiten, suchen, eine Frage stellen |
| Mirabase auf eigener Infrastruktur betreiben | [Self-Hosting](docs/self-hosting.md) |
| Von Mem0, Zep, Letta oder Hindsight umziehen | [Ein Befehl pro Quelle](#migrate) mit [@mirabase/migrate](integrations/migrate/): importiert den Export auf deiner Festplatte und behält Erinnerungen, Gespräche und Originaldokumente |
| Zwischen Mirabase Cloud und dem eigenen Server umziehen | Dateien ziehen mit Export und Import eines Space um, Erinnerungen und Versionsverlauf nicht ([was umzieht](docs/editions.md#moving-data-between-deployments); [was noch nicht getestet ist](#was-noch-fehlt)) |

## Funktionsweise

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/layers-dark.svg">
  <img alt="Die drei Schichten eines Space und der Kontext-Compiler: Ein Agent schreibt Dateien und Gespräche; sie werden als versionierte Dateien gespeichert, zu Wissen geparst und indiziert und in Erinnerungen überführt, die auf eine Dateiversion und einen Satz verweisen; der Kontext-Compiler greift auf alle drei zurück und liefert pro Aufgabe ein belegtes Kontextpaket innerhalb eines Token-Budgets." src="docs/assets/layers-light.svg" width="680">
</picture>

Ein Space enthält drei Schichten über denselben Daten, die jeweils aufeinander aufbauen. Der Kontext-Compiler liest aus allen dreien und liefert pro Aufgabe ein belegtes Paket.

### 1. Versionierte Dateien

<img alt="Film: Drei Agenten teilen sich einen Space, jeder mit eigenem Schlüssel und eigener Rolle. Der Coding-Agent schreibt Code direkt, die Planänderung des Recherche-Agenten wartet auf Freigabe, jede Änderung landet im Change Feed, und eine Datei wird auf eine frühere Version zurückgesetzt." src="docs/assets/films/01-file-system.gif" width="820">

Agenten schreiben Dateien über den Pfad. Jede Änderung erzeugt eine unveränderliche Version, und ein Space hat außerdem Branches und einen Papierkorb.

<details><summary>Was der Film zeigt</summary>

Im Film teilen sich drei Agenten einen Space, jeder mit eigenem Schlüssel und eigener Rolle. Der Coding-Agent schreibt Code direkt, die Planänderung des Recherche-Agenten wartet auf Freigabe, jede Änderung landet im Change Feed, und eine Datei kehrt zu einer früheren Version zurück.

</details>

### 2. Extrahiertes Wissen

<img alt="Film: Die optionale Wissenskarte ordnet die Fakten eines Space nach Themen, verknüpft Dateien, die dieselben Personen und Unternehmen nennen, markiert ein Duplikat und einen abgelösten Vertrag, summiert eine Tabellenspalte ohne Modell und liefert einen Fakt, der auf launch.md in Version 2 verweist." src="docs/assets/films/02-knowledge-base.gif" width="820">

Jede Version wird geparst, in Chunks zerlegt und für Volltext- und Vektorsuche indiziert, einschließlich Tabellen.

<details><summary>Was der Film zeigt</summary>

Im Film ordnet die optionale Wissenskarte (standardmäßig ausgeschaltet) die Fakten eines Space nach Themen, verknüpft Dateien, die dieselben Personen und Unternehmen nennen, markiert eine doppelte Datei und einen abgelösten Vertrag und summiert eine Tabellenspalte ohne Modell.

</details>

### 3. Erinnerungen mit Herkunft

<img alt="Film: Chatzeilen werden zu Erinnerungen, die ihre Quelle zitieren. Nach einem Umzug von Berlin nach Lissabon bleibt die Berlin-Erinnerung in der Historie, und Lesezugriffe liefern Lissabon; die Bitte, eine Telefonnummer zu vergessen, blendet sie widerrufbar aus; eine neue Sitzung nutzt die gespeicherten Vorlieben." src="docs/assets/films/03-memory.gif" width="820">

Fakten aus Dateien und Gesprächen werden zu Erinnerungen, jeweils mit Verweis auf eine Dateiversion und einen Satz.

<details><summary>Was der Film zeigt</summary>

Im Film werden Chatzeilen zu Erinnerungen, die ihre Quelle zitieren. Nach einem Umzug von Berlin nach Lissabon bleibt die Berlin-Erinnerung in der Historie, und Lesezugriffe liefern Lissabon; das Vergessen einer Telefonnummer blendet sie widerrufbar aus; eine neue Sitzung nutzt die gespeicherten Vorlieben.

</details>

### Kontext-Compiler

<img alt="Film: Eine Aufgabe hat mehr Kontext als ihr Budget von 4.000 Tokens, und POST /v2/retrieval/context stellt innerhalb dieses Budgets ein belegtes Kontextpaket zusammen. Bei LoCoMo, mit Claude Haiku als antwortendem Modell: 5.510 Eingabe-Tokens pro Frage statt 31.299 für das gesamte Gespräch, bei 82,92% Genauigkeit gegenüber 86,10%." src="docs/assets/films/04-context-compiler.gif" width="820">

Ein einziger Aufruf liefert für eine Aufgabe ein belegtes Paket aus allen drei Schichten, erneut gegen die Zugriffsrechte des Aufrufers geprüft und auf ein Token-Budget zugeschnitten.

<details><summary>Was der Film zeigt</summary>

Im Film hat eine Aufgabe mehr Kontext als ihr Budget von 4.000 Tokens, und `POST /v2/retrieval/context` stellt innerhalb dieses Budgets ein Paket zusammen. Die gemessenen Token-Einsparungen stehen unter [Benchmarks](#benchmarks).

</details>

### Warum Dateien den Kern bilden

<img alt="Film: launch.md wird in Version 1 geschrieben und ist sofort durchsuchbar; Fakten und Erinnerungen werden extrahiert, jeweils mit Verweis auf Version 1. Wird Freitag in Montag geändert, wandert die unveränderte Erinnerung auf Version 2 und die zum Freitag wird ersetzt, sodass die Antwort auf die Frage, wann wir ausliefern, Montag lautet, mit Verweis auf launch.md in Version 2." src="docs/assets/films/05-files-to-memory.gif" width="820">

Mirabase behandelt die Quelldateien als einzige verbindliche Grundlage und leitet daraus Versionen, Suchpassagen und Erinnerungen ab.

<details><summary>Was mit Erinnerungen geschieht, wenn eine Datei bearbeitet, gelöscht oder endgültig gelöscht wird</summary>

Wird in `launch.md` aus "Friday" "Monday", wandern Erinnerungen mit unverändertem Quellensatz sofort auf die neue Version; Erinnerungen zum bearbeiteten Satz werden neu extrahiert und in einer einzigen Transaktion ersetzt oder nach einer Übergangsfrist (standardmäßig 6 Stunden) ausgemustert, falls keine Aktualisierung eintrifft. Das Löschen einer Datei blendet ihre Erinnerungen aus, das Wiederherstellen bringt sie zurück, und das endgültige Löschen entfernt sie, sofern keine andere Quelle sie noch belegt.

</details>

<details><summary>Unter der Haube</summary>

- **Ein Engine-Prozess mit Rollen.** Eine einzige Node.js-Engine (`apps/mirabase-engine`) bedient `/v2`, `/mcp` und Hintergrundjobs. `MIRABASE_ROLE` wählt eine beliebige Kombination aus `ingest` (Schreiben), `retriever` (Lesen) und `worker` (Hintergrundjobs) oder alle drei, wenn nichts gesetzt ist.
- **PostgreSQL für Zustand und Jobs.** PostgreSQL speichert Dateien, Versionen, Chunks, Erinnerungen und die Job-Warteschlange, mit Row-Level Security zwischen Mandanten und ohne separaten Message-Broker.
- **Originale und Vektoren.** Originaldateien liegen in einem Objektspeicher oder einem lokalen Verzeichnis. Dense-Vektoren liegen in einem Vektorindex oder, im Starter, in PostgreSQL.
- **Modelle als HTTP-Endpunkte.** Embedding-, Reranking- und Chat-Modelle sind optional und werden über HTTP angebunden.
- **Prüfung vor der Rückgabe.** Vor der Ausgabe werden Suchkandidaten in PostgreSQL erneut auf Zugriffsrechte des Aufrufers und die aktuelle Version geprüft.

Informationen zum Lebenszyklus einer Erinnerung vom Schreiben bis zum Vergessen, zum Anfragepfad, zur Repository-Struktur und zu Erweiterungen findest du in [docs/architecture.md](docs/architecture.md) (oder in [AGENTS.md](AGENTS.md) für Coding-Agenten).

</details>

## Einen Space mit mehreren Agenten teilen

Jeder Agent kann einen eigenen Schlüssel und eine Rolle als viewer oder editor haben und arbeitet mit denselben Dateien, demselben Wissen und denselben Erinnerungen wie die anderen.

- **Dieselben Daten für jeden Client.** Claude Code, Codex, Cursor und jeder andere MCP-Client verbinden sich unter `/mcp` mit demselben Space; die SDKs und die REST-API greifen auf dieselben Daten zu.
- **Vor dem Überschreiben prüfen.** Lies eine Datei, um ihr `etag` zu erhalten (`mira.files.read` über MCP), und sende es beim Schreiben als `If-Match` (`if_match` in MCP). Wurde inzwischen eine andere Version geschrieben, schlägt der Schreibvorgang mit `412 precondition_failed` fehl, und nichts wird überschrieben.
  Der Besitzer eines Space kann `require_if_match_for_agents` einschalten: Ein Agent, der eine vorhandene Datei ohne `If-Match` überschreibt, erhält dann `428 precondition_required` und wird aufgefordert, neu zu lesen und es erneut zu versuchen.
- **Sehen, wer was geändert hat.** Eine neue Version hält fest, wer sie geschrieben hat: die Verbindung, über die sie kam (eine MCP-Verbindung, eine Delegation oder ein Schlüssel), und den Namen des Schlüssels dieser Verbindung zum Zeitpunkt des Schreibens, etwa „Claude“ oder „Cursor“. Der Name ist immer der Name eines Schlüssels, nie das, was ein Client über sich selbst angibt; ein Mensch, der in einer Sitzung schreibt, und eine Delegation haben daher keinen. Ein angenommener Vorschlag behält den Namen der Verbindung, die ihn vorgeschlagen hat. Wer den Space lesen kann, sieht den Namen in der Versionsliste und in der Quittung eines Datei-Schreibvorgangs (`written_by`) sowie in `mira_history` und `mira_save` über `/mcp/lean`; Angaben zu Schlüssel und Client sehen nur Mandanten-Admins. Lineage und Quellendossier zeigen ihn noch nicht. Versionen, die geschrieben wurden, bevor Schreibende erfasst wurden, zeigen `written_by: null`, „Schreibender nicht erfasst“.
  Ein Datei-Schreibvorgang (`PUT` oder `PATCH files` oder `mira_save`) kann eine einzeilige `message` und die Version mitgeben, auf der er beruht (`If-Match` oder `base_version_id`, das festgehalten, aber nicht erzwungen wird); ein Schreibvorgang, dessen Basis nicht die neueste Version war, wird mit `stale_base` markiert. Diese Schreibvorgänge halten bei Textdateien bis 1 MiB außerdem die hinzugefügten und entfernten Zeilen fest; Uploads, Wiederherstellungen und Entry-Schreibvorgänge halten keine Zeilenzahlen fest, ebenso wenig eine Änderung, die zu verstreut ist, um gezählt zu werden.
  Der Change Feed listet Änderungen auf, und die Aktivität (`mira.activity` über MCP) gruppiert neue Änderungen nach Principal, nicht nach Verbindung: Agenten, die als dieselbe Person verbunden sind, erscheinen als diese Person. Beide unterstützen die Filter `actor_id`, `exclude_actor` und `session_id` und zeigen den Anzeigenamen des Principals (`actor_display_name` im Change Feed). Ohne `session_id` zählt die Aktivität außerdem die mit 412 oder 428 abgelehnten Schreibvorgänge (als Untergrenze).
- **Kontext in eine Sitzung mitnehmen.** Mit dem Claude-Code-Plugin beginnt eine Sitzung mit dem, was Mirabase sich merkt, und den Änderungen der letzten drei Tage, und ihr Gespräch wird im Space gespeichert.
  In einem Checkout, der mit dem Skript `mirabase-team` des Plugins eingerichtet wurde, schreiben Claude-Code- und Codex-Sitzungen außerdem eine Übergabe (Aufgabe, letzte Notiz, bearbeitete Dateien, nicht committete Änderungen, offene Punkte), wenn sie anhalten, kompaktieren oder enden, und die nächste Sitzung beginnt mit der vorherigen Übergabe und den neuen Übergaben anderer Agenten.
  Dort nimmt jede Sitzung eine Bearbeitungs-Lease auf die Dateien, die sie ändert: Standardmäßig wird die erste Änderung an einer Datei, die eine andere Sitzung gerade bearbeitet, gestoppt, bevor etwas geschrieben wird, und der Agent wird aufgefordert, den Nutzer zu fragen. Leases gelten nur für Agenten, die die Hooks ausführen, nicht für Menschen.

<details><summary>Unterschiede zwischen Clients</summary>

`npx @mirabase/mcp install` schreibt die Konfiguration für Claude Code, Codex, Cursor, Windsurf, VS Code, Claude Desktop und DeepSeek Harness (ab 0.11.5). Standardmäßig laufen die Hooks des Plugins nur in Claude Code. Ohne sie verbindet sich Codex über MCP und liest einen Abschnitt in `AGENTS.md`, und seine Gespräche werden nicht gespeichert. Cursor und andere reine MCP-Clients erhalten die Tools ohne Hooks und haben daher keine Übergaben und keine Bearbeitungs-Leases.

`mirabase-team init` legt pro Rolle (lead, worker, reviewer, reader) einen Agenten an, jeden mit eigenem Schlüssel und Anzeigenamen; der worker ändert Dateien anderer Agenten über Vorschläge, und der reader liest nur. `assign --codex` gibt einem Codex-Checkout dieselben Hooks: Seine Übergaben und Bearbeitungs-Leases funktionieren, und seine Gespräche werden wie bei Claude Code im Space gespeichert. Die Befehle stehen in [mirabase/skills](https://github.com/mirabase/skills#several-agents-on-one-project).

</details>

Einrichtung: [docs/mcp.md](docs/mcp.md#connect-a-client). Regeln für mehrere Agenten in einem Space: [docs/api.md](docs/api.md#several-agents-in-one-space).

## Warum Mirabase

Mirabase tritt an die Stelle eines Erinnerungsdienstes, eines Dateispeichers und einer RAG-Pipeline, die miteinander verdrahtet werden müssen ([Vergleich](https://mirabase.io/compare)).

<details><summary>Fünf Gründe für Mirabase</summary>

- **Dateien mit Historie.** Jede Änderung erzeugt eine unveränderliche Version, die sich auflisten, vergleichen und zurücksetzen lässt – zusammen mit Branches, Snapshots und einem Papierkorb. Mirabase parst Text, Markdown, PDF, Office-Dokumente und Webseiten sowie Bilder und Audio, wenn du OCR und Transkription konfigurierst.
- **Erinnerungen, die du prüfen und korrigieren kannst.** Aus Dateien und Gesprächen extrahierte Erinnerungen verweisen auf die Version und den Satz, aus dem sie stammen, und folgen der Datei, wenn sie sich ändert; Erinnerungen, die du direkt schreibst, können Quellen mitführen. Erinnerungen aus Dateien, Texten oder Webseiten, die ein Agent über ein MCP-Tool schreibt, beginnen als Kandidaten außerhalb des Retrievals; jemand mit `memory:confirm` bestätigt sie für das Retrieval oder lehnt sie ab. Ändert sich ein Fakt ("nach Lissabon gezogen" nach "lebt in Berlin"), bleibt die alte Erinnerung mit `replaced_by` in der Historie erhalten, und Lesezugriffe liefern zuerst den aktuellen Wert. Du kannst eine Erinnerung korrigieren, vergessen (standardmäßig lässt sie sich innerhalb von 30 Tagen wiederherstellen) oder endgültig löschen.
- **Eine Ansicht für Menschen und eine für Agenten.** In der Konsole (Mirabase Cloud oder `mirabase web` auf deinem Rechner) sehen Menschen Dateien und Versionen, Erinnerungen mit ihren Quellen und das, was ein Agent zu einer Frage erhält. Agenten bekommen ein Kontextpaket innerhalb eines Token-Budgets; jedes Element verweist auf eine Dateiversion und wird erneut auf die Zugriffsrechte des Aufrufers geprüft. Eine File Card zeigt einem Agenten, was eine Datei enthält, bevor er sie liest. `POST /v2/retrieval/answer` verweist auf Dateiversionen und liefert `status: "abstained"`, wenn keine gespeicherten Inhalte eine Antwort belegen.
- **Selbst gehostet, mit Backup und Export.** Die Engine steht unter Apache-2.0 und sendet keine Nutzungstelemetrie. Betreibe sie mit demselben Image auf einem Rechner oder in deinem eigenen Cluster. Beim Starter und beim Stack für einen Rechner kopieren `./scripts/self-host.sh backup` und `restore` jedes Datenvolume (beim Starter mit `--starter`), sodass Erinnerungen und Versionshistorie enthalten sind. Ein Space-Export packt die neueste Version jeder Datei (bis zu 10.000 Dateien) in ein tar; Erinnerungen, Versionshistorie sowie über `ingest` hinzugefügte Texte und Gespräche bleiben außen vor.
- **Offen und modular.** Modelle, Embeddings, Reranker, OCR und Transkription liegen hinter typisierten Ports: Nutze einen beliebigen OpenAI-kompatiblen Endpunkt oder Ollama, oder ergänze ein Plugin. Die Dense-Suche läuft in einem Vektorindex oder bei kleinen Deployments in der Hauptdatenbank; Dateien liegen in einem Objektspeicher oder auf einer lokalen Platte; und SDKs, CLI und Framework-Integrationen sind in diesem Repository. Siehe [Mirabase erweitern](docs/architecture.md#extending-mirabase).

</details>

## Benchmarks

Zwei Messungen auf LoCoMo: mit der aktuellen API Eingabe-Tokens und Genauigkeit im Vergleich dazu, dem Modell das ganze Gespräch zu geben (das Diagramm oben); mit der älteren v1-API die Genauigkeit im Vergleich zu MemOS und Mem0: 82,21%, 80,76% und 64,20%.

<details><summary>Eingabe-Tokens</summary>

Im Vergleich zur Übergabe des gesamten Gesprächs an das Modell verwendet Mirabase 82% weniger Eingabe-Tokens und behält 96% der Genauigkeit bei (LoCoMo, Claude Haiku antwortet; das Diagramm steht am Anfang dieser README).

| Konfiguration (LoCoMo, Claude Haiku antwortet) | Genauigkeit | Eingabe-Tokens pro Frage |
| --- | --- | --- |
| Gesamtes Gespräch im Prompt | 86,10% | 31.299 |
| Mirabase-Kontext (Deep-Stufe, 4.000-Token-Budget) | 82,92% | 5.510 |

Die Eingabe-Tokens umfassen den vollständigen Antwort-Prompt: Anweisungen, Frage und Kontext. Der Token-Vergleich lief auf der `/v2`-API dieses Repositorys (2026-12-02); die erste Tabelle (1.540 Fragen) lief auf der älteren v1-API. LoCoMo hat keinen Held-out-Split, und der Harness sowie die Ausgaben pro Frage befinden sich noch nicht in diesem Repository ([Einstellungen und Einschränkungen](docs/benchmarks.md)).

</details>

<details><summary>Genauigkeit im Vergleich zu MemOS und Mem0 (ältere v1-API)</summary>

LoCoMo, 1.540 Fragen:

| System | Genauigkeit |
| --- | --- |
| Mirabase (ältere v1-API, selbst ausgeführt) | 82,21% |
| MemOS | 80,76% |
| Mem0 | 64,20% |

Alle drei Systeme liefen im selben Evaluations-Framework (EverOS) mit demselben Antwortmodell, gpt-4.1-mini, und wurden von gpt-4o-mini bewertet (bei MemOS und Mem0 gemittelt mit zwei weiteren Bewertungsmodellen). Einstellungen und Einschränkungen: [docs/benchmarks.md](docs/benchmarks.md).

</details>

## Deployment

Für echte Daten nutze den Stack für einen Rechner: die Engine mit Datenbank, Vektorindex und Objektspeicher, eingerichtet von einem Skript. Läuft der Starter, beende ihn vorher (`docker compose -f compose.quickstart.yml down` in seinem Verzeichnis behält seine Daten): beide nutzen Port 4010. Aus einem Klon oder aus dem `mirabase`-Verzeichnis, das du schon hast (dann die erste Zeile überspringen):

```bash
git clone --branch v0.11.4 --depth 1 https://github.com/mirabase/mirabase.git && cd mirabase
./scripts/self-host.sh up
./scripts/self-host.sh models
eval "$(./scripts/self-host.sh client-env)"
mirabase web --open
```

1. `./scripts/self-host.sh up` erzeugt die Geheimnisse, startet den Stack und speichert den Root-Schlüssel. Der erste Start lädt das Engine-Image und ein Embedding-Modell mit 610 MiB herunter. Für eine Domain mit automatischem HTTPS trage `MIRABASE_DOMAIN` vor diesem ersten `up` in `.env` ein (siehe Produktion unten).
2. `./scripts/self-host.sh models` richtet ein Modell für Erinnerungen und Antworten ein: exportiere vorher einen Anbieterschlüssel (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, …) oder starte Ollama. Es fragt, bevor es etwas ändert; die Suche nach Bedeutung funktioniert auch ohne.
3. `eval "$(./scripts/self-host.sh client-env)"` lädt die API-Adresse und den Root-Schlüssel in diese Shell, für die CLI und die SDKs. Der Root-Schlüssel darf alles: verwalte Mirabase in dieser Shell und gib jedem Agenten einen eigenen Schlüssel (siehe Produktion unten).
4. `mirabase web --open` startet die Konsole unter `http://127.0.0.1:4011` auf dem Rechner, auf dem du es ausführst, und öffnet sie im Browser: Dateien und ihre Versionen, Erinnerungen und ihre Quellen, was ein Agent zu einer Frage bekommt, die verbundenen Agenten mit ihren Spaces, Schlüssel, Mitglieder und die Verarbeitungswarteschlange. Installiere vorher die CLI: `brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase` oder `npm install -g @mirabase/cli`. Läuft die Engine auf einem Server, führe es auf deinem eigenen Rechner mit der API-Adresse des Servers und einem Schlüssel aus.

Nur ausprobieren? Der Starter unter [Schnellstart](#schnellstart) braucht einen Befehl, ist aber nicht für echte Daten gedacht. `./scripts/self-host.sh doctor` prüft jederzeit Voraussetzungen, Container und Modelle ([Selbst hosten](docs/self-hosting.md#docker-compose-one-machine)).

<details><summary>Produktion: Domain mit TLS, Schlüssel, Backups und Upgrades</summary>

- **Eine Domain mit automatischen Zertifikaten:** Lass den Namen auf diesen Rechner zeigen, öffne die Ports 80 und 443 und trage `MIRABASE_DOMAIN` vor dem ersten `up` in `.env` ein; ein mitgelieferter Proxy holt die Zertifikate ([wie](docs/self-hosting.md#docker-compose-one-machine)).
- **Ein Schlüssel pro Agent:** Gib nie den Root-Schlüssel an einen Agenten; gib jedem einen Schlüssel, der auf seine Spaces beschränkt ist ([docs/mcp.md](docs/mcp.md#give-the-agent-its-own-key), [Schlüssel](docs/self-hosting.md#keys)).
- **Backups und Upgrades:** `./scripts/self-host.sh backup` und `restore`; für ein Upgrade sichern, den Checkout aktualisieren und `docker compose up -d --wait` ausführen ([Backups](docs/self-hosting.md#backups), [Upgrades](docs/self-hosting.md#upgrading)).
- **Dimensionierung und Skalierung:** [Dimensionierung](docs/self-hosting.md#sizing), [Skalierung](docs/self-hosting.md#scaling).

</details>

<details><summary>Kubernetes und AWS: die vier Bereitstellungsarten im Vergleich</summary>

Alle vier Varianten nutzen dasselbe Image und dieselben Migrationen; sie unterscheiden sich nur bei Treibern und Replikatzahlen. Auf einem einzelnen Rechner richtet `./scripts/self-host.sh up` den vollständigen Stack mit Docker Compose in einem Befehl ein und startet ihn. Die Compose-Dateien, das Helm-Chart und die AWS-Vorlage starten standardmäßig das veröffentlichte Engine-Image; ein [aus diesem Checkout gebautes Image](docs/self-hosting.md#build-the-image) lässt sich ebenfalls verwenden.

| | Starter | Ein Rechner | Kubernetes | AWS |
|---|---|---|---|---|
| Geeignet für | Ausprobieren und Entwicklung; nicht für echte Daten | Kleines Team, internes Tool | Unternehmen mit Plattform-Team | Team mit eigenem Cloud-Konto |
| Betrieb | Engine, Datenbank und ein kleines Embedding-Modell; Originale auf lokalem Volume; Suche in der Datenbank | Engine, Datenbank, Vektorindex, Objektspeicher, optionaler TLS-Proxy | API- und Worker-Replikate; eigene verwaltete Datenbank und eigener Speicher | Fargate-Dienste, verwaltete Datenbank, Objektspeicher, Load Balancer |
| Start | [Ein Befehl, oder drei aus einem Klon](#schnellstart) | [`./scripts/self-host.sh up`](docs/self-hosting.md#docker-compose-one-machine) (oder schrittweise: `init`, `docker compose up -d --wait`, dann `docker compose run --rm -T bootstrap`) | [Zwei Secrets, dann `helm install`](docs/self-hosting.md#kubernetes) | [Stack bereitstellen, dann drei einmalige Schritte](docs/self-hosting.md#aws) |
| Modelle | Ein kleines lokales Embedding-Modell; das Antwortmodell wählst du mit `./scripts/setup-models.sh` | Ein kleines lokales Embedding-Modell; ein Chat-Modell fügst du mit `./scripts/self-host.sh models` hinzu | Endpunkte, die du in `config` angibst; bis dahin wortbasierte Suche | Endpunkte, die du als Stack-Parameter angibst; bis dahin wortbasierte Suche |
| Grenzen | Ein Prozess; Dense-Suche bis zu rund 50.000 Chunks pro Suchbereich, darüber hinaus reine Textsuche | Ein Rechner; weitere Worker-Prozesse zuschaltbar | API und Worker skalieren getrennt | Wie Kubernetes mit `VectorIndexUrl`; ohne diesen Parameter gilt das Dense-Suchlimit des Starters (rund 50.000 Chunks pro Bereich) |
| Anleitung | [Starter](docs/self-hosting.md#starter) | [Docker Compose](docs/self-hosting.md#docker-compose-one-machine) | [Kubernetes](docs/self-hosting.md#kubernetes) | [AWS](docs/self-hosting.md#aws) |

</details>

<details><summary>Plattformunterstützung</summary>

| Plattform | Starter und Compose | Status |
|---|---|---|
| macOS, Apple Silicon, Docker Desktop | Ja | Von Maintainern genutzt (Starter und Compose) |
| Linux x86-64 | Ja | Läuft bei jeder Änderung im CI-Quickstart-Job |
| Linux arm64 | Ja | Image wird für arm64 gebaut; nicht Ende-zu-Ende getestet |
| Windows 11 mit WSL 2 und Docker Desktop | Sollte funktionieren | Nicht getestet. Die CLI läuft in WSL 2; einen nativen Windows-Build hat sie noch nicht ([docs/sdks.md](docs/sdks.md#cli)) |
| Windows 11 mit PowerShell und Docker Desktop (nur der Starter) | Sollte funktionieren | Ein externer Bericht zum Starter; weder von den Maintainern noch in der CI ausgeführt |
| Kubernetes 1.28 oder neuer | Helm-Chart | In der CI gerendert und validiert; die CI installiert es nur mit `values-minimal.yaml` auf einem kind-Cluster |

</details>

## Mirabase Cloud

Mirabase Cloud betreibt dieselbe Engine und API als gehosteten Dienst unter [mirabase.io](https://mirabase.io). Melde dich auf [console.mirabase.io](https://console.mirabase.io) mit GitHub oder mit einem per E-Mail gesendeten Code an und erstelle einen API-Schlüssel; die API liegt unter `https://api.mirabase.io`, und MCP-Clients verbinden sich mit `https://api.mirabase.io/mcp`.

<details><summary>Standardadresse, Telemetrie und Datenumzug</summary>

- Die SDKs, die CLI und der MCP-Installer verbinden sich mit `https://api.mirabase.io`, solange du keine andere Adresse angibst.
- Die Engine sendet keine Nutzungstelemetrie. Ein selbst gehostetes Deployment ist keine Testversion: Es hat kein Speicher- und kein monatliches Schreibkontingent, solange du keines festlegst. Die Unterschiede zwischen Self-Hosting und dem gehosteten Dienst beschreibt [docs/editions.md](docs/editions.md).
- Code zieht unverändert zwischen beiden um. Daten ziehen nur als Dateien um, per Export und Import eines Space ([was umzieht](docs/editions.md#moving-data-between-deployments); [was noch nicht getestet ist](#was-noch-fehlt)).

</details>

## Integrationen

MCP für Coding-Agenten, SDKs für TypeScript, Python und Go, eine CLI und Adapter für Agenten-Frameworks in TypeScript und Python.

<details><summary>Clients, SDKs, Frameworks und Beispiele</summary>

| Kategorie | Enthalten |
|---|---|
| Agenten-Clients | MCP-Server unter `/mcp`; Konfigurationen und Installer für Claude Code, Codex, Cursor, Windsurf, VS Code, Claude Desktop und DeepSeek Harness (ab 0.11.5) ([integrations/mcp](integrations/mcp/)); ein Agenten-Plugin mit Skills und Hooks ([mirabase/skills](https://github.com/mirabase/skills)) |
| SDKs | TypeScript (`@mirabase/sdk`), Python (`mirabase`), Go sowie eine Go-CLI, die einen Space einbindet und synchronisiert ([docs/sdks.md](docs/sdks.md#cli)) |
| TypeScript-Frameworks | Vercel AI SDK, LangChain.js, LangGraph.js, OpenAI Agents SDK, Mastra |
| Python-Frameworks | LangChain, LangGraph, LlamaIndex, OpenAI Agents SDK, CrewAI, Google ADK |
| Beispiele | Chat mit eigenen Dateien, Branch-Review, nutzerbezogene Erinnerungen, Recherche-Assistent, Erinnerungen für einen Coding-Agenten ([examples](examples/README.md)) |

Wie du SDKs und CLI aus diesem Checkout baust, steht in [docs/sdks.md](docs/sdks.md). Framework-Adapter findest du in [integrations/README.md](integrations/README.md).

</details>

<details><summary>CLI installieren</summary>

Die `mirabase`-CLI bindet einen Space ein und synchronisiert ihn, und `mirabase web` stellt die Konsole auf dem eigenen Rechner bereit ([docs/sdks.md](docs/sdks.md#cli)). `mirabase sync` und ein eingebundener Space schreiben in einen Branch: Auf main und in der Suche auf main erscheinen die Änderungen erst, nachdem du den Branch mit `mirabase branch merge` zusammengeführt hast. Unter macOS und Linux lässt sich die CLI mit Homebrew oder npm installieren:

```bash
brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase
npm install -g @mirabase/cli
```

Oder lade das Archiv für deine Plattform von der [Release-Seite auf GitHub](https://github.com/mirabase/mirabase/releases) herunter.

</details>

## Mirabase erweitern

Erweitere Mirabase über die API, den MCP-Server, Skills, den Change Feed und Webhooks oder ein Plugin: einen Modellanbieter, einen Dateiparser oder einen Verarbeitungs-Hook. Um am Code selbst zu arbeiten oder einen Skill, einen Modellanbieter, ein MCP-Tool, einen Dateiparser oder einen Verarbeitungs-Hook hinzuzufügen, beginne mit [docs/develop.md](docs/develop.md).

<details><summary>Erweiterungspunkte und Anleitungen</summary>

Mirabase lässt sich erweitern über die HTTP-API (`/v2`, beschrieben durch `GET /v2/openapi.yaml` und für Agenten durch `GET /llms.txt`), den MCP-Server (`/mcp`, mit Toolsets und einer kleineren Oberfläche unter `/mcp/lean`), in einem Space abgelegte Skills, das Claude-Code-Plugin ([mirabase/skills](https://github.com/mirabase/skills), Einrichtung in [docs/mcp.md](docs/mcp.md#claude-code)), den Change Feed und Webhooks sowie Plugins für Modellanbieter ([docs/providers.md](docs/providers.md)), Dateiparser und Verarbeitungs-Hooks. [docs/architecture.md](docs/architecture.md#extending-mirabase) enthält die Anleitungen und nennt, was noch nicht erweiterbar ist.

</details>

## Was noch fehlt

Was heute fehlt oder noch nicht getestet ist, damit du es einplanen kannst.

<details><summary>Was heute noch fehlt</summary>

- **Die Konsole für selbst gehostete Deployments ist neu.** `mirabase web` stellt die Konsole von Mirabase Cloud auf deinem Rechner bereit, mit verbundenen Agenten, API-Schlüsseln, Space-Zugriff, Mitgliedern und Reviews, ohne Anmeldung und Abrechnung ([die Konsole](docs/sdks.md#the-console)). Die veröffentlichte CLI enthält sie, ob mit Homebrew, mit npm oder aus einem Release-Archiv installiert. Eine aus dem Quellcode ohne das Konsolenpaket gebaute Binärdatei (ein einfaches `go build` oder `go install`) stellt stattdessen ein kleineres Dashboard bereit.
- **Kein Backup-Befehl für Kubernetes und AWS.** `./scripts/self-host.sh backup`, `restore` und `doctor` decken den Starter und den Stack für einen Rechner ab; unter Kubernetes und AWS sicherst du mit den Snapshots deines Anbieters ([Self-Hosting](docs/self-hosting.md#backups)).
- **Ungetestete Deployment-Ziele.** Die CI installiert das Helm-Chart nur mit `values-minimal.yaml` auf einem kind-Cluster; andere Werte, etwa die Standardkonfiguration mit Objektspeicher und Vektorindex, liefen noch nicht auf einem Cluster. Zu Windows gibt es einen externen Bericht zum Starter; weder Maintainer noch die CI führen es aus.
- **Veröffentlichte Benchmarks sind frühere Messungen.** Die Zahlen in [docs/benchmarks.md](docs/benchmarks.md) erfüllen noch nicht jede Regel in [docs/measuring.md](docs/measuring.md): Die LoCoMo-Läufe haben keinen Held-out-Split, und der Evaluations-Harness sowie die Ausgaben pro Frage befinden sich noch nicht in diesem Repository. Wiederholungsläufe nach diesen Regeln werden sie ersetzen.
- **Zwischen Deployments ziehen nur Dateien um.** Der Export eines Space enthält jede Datei unter ihrem Pfad in der neuesten Version; Erinnerungen, über `ingest` hinzugefügte Texte und Gespräche sowie der Versionsverlauf bleiben zurück, zwischen Mirabase Cloud und einer selbst gehosteten Engine ebenso wie zwischen zwei selbst gehosteten. Ein Umzug zwischen Mirabase Cloud und einer selbst gehosteten Engine ist noch nicht Ende-zu-Ende getestet ([docs/editions.md](docs/editions.md#moving-data-between-deployments)).
- **Die API liegt vor Version 1.0** und kann sich zwischen Minor-Versionen ändern ([docs/versioning.md](docs/versioning.md)).

</details>

## Roadmap und Funktionswünsche

Der [Engineering-Überblick](https://mirabase.io/roadmap/overview) ordnet jeder Komponente ihren Code, ihre Anleitung und die geplanten Arbeiten zu. Sag uns, was als Nächstes kommen soll. Die öffentliche Roadmap unter [mirabase.io/roadmap](https://mirabase.io/roadmap) zeigt, woran gearbeitet wird und was geplant ist; die Abstimmung dort startet bald. Bis dahin kannst du Ideen in [Discussions > Ideas](https://github.com/mirabase/mirabase/discussions/categories/ideas) unterstützen oder eine neue Idee einbringen. Bereits beschlossene Richtungen stehen in [docs/roadmap.md](docs/roadmap.md).

<details><summary>Feature anfragen oder eine Änderung vorschlagen</summary>

- **Funktion vorschlagen:** Eröffne einen [Feature Request](https://github.com/mirabase/mirabase/issues/new?template=feature_request.yml). Beschreibe zuerst das Problem, das du lösen möchtest, und dann, was Mirabase tun sollte.
- **Noch eine offene Frage?** Starte eine Diskussion unter [Ideas](https://github.com/mirabase/mirabase/discussions/categories/ideas).
- Änderungen an der öffentlichen API oder am Datenmodell laufen über den `rfc`-Prozess in [GOVERNANCE.md](GOVERNANCE.md).

</details>

## Mitwirken

Pull Requests sind willkommen: Beginne mit [CONTRIBUTING.md](CONTRIBUTING.md).

<details><summary>Wie Beiträge geprüft werden und wo du anfangen kannst</summary>

Pull Requests sind willkommen. Vorerst übernimmt ein Maintainer einen genehmigten Pull Request und schließt ihn mit dem Label `landed`; du wirst als Co-Autor genannt ([warum](CONTRIBUTING.md#how-approved-pull-requests-reach-main-for-now)). In [CONTRIBUTING.md](CONTRIBUTING.md) findest du, [wo Hilfe am meisten gebraucht wird](CONTRIBUTING.md#where-help-is-most-wanted), was wir nicht annehmen, die Einrichtung, auszuführende Tests und den Review-Ablauf; [triage.md](docs/community/triage.md) sagt, wie schnell Issues und Pull Requests eine Antwort bekommen. Wenn du Claude Code oder Codex nutzt, liest das Tool [AGENTS.md](AGENTS.md): Beschreibe, was du umsetzen möchtest, und es arbeitet auf Basis von Struktur, Befehlen und Regeln dieses Repositorys.

</details>

## Community

- Fragen, Ideen und Projekte aus der Community: [Discussions](https://github.com/mirabase/mirabase/discussions)
- Fehlerberichte und Funktionswünsche: [Issues](https://github.com/mirabase/mirabase/issues)
- Sicherheitsmeldungen: [SECURITY.md](SECURITY.md), niemals als öffentliches Issue; was gespeicherte Inhalte bei einem Agenten bewirken können: [docs/security-model.md](docs/security-model.md)
- Design-Tokens, Komponenten und Styleguide von mirabase.io und der Konsole: [mirabase/design-system](https://github.com/mirabase/design-system)
- Mitwirken: [CONTRIBUTING.md](CONTRIBUTING.md) · [Verhaltenskodex](CODE_OF_CONDUCT.md) · [Governance](GOVERNANCE.md)
- Wenn Mirabase für dich nützlich ist, gib dem Repository einen Stern: So finden es auch andere

<a href="https://star-history.com/#mirabase/mirabase&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=mirabase/mirabase&type=Date&theme=dark">
    <img alt="Sternverlauf von mirabase/mirabase: GitHub-Sterne im Zeitverlauf" src="https://api.star-history.com/svg?repos=mirabase/mirabase&type=Date" width="600">
  </picture>
</a>

## Lizenz

[Apache License 2.0](LICENSE). Siehe auch [NOTICE](NOTICE). Name und Logo von Mirabase sind von der Lizenz nicht abgedeckt: siehe [TRADEMARKS.md](TRADEMARKS.md).
