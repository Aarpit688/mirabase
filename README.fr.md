<p align="center"><img src="docs/assets/brand/mirabase-banner-dark.webp" alt="Mirabase" width="600"></p>

<p align="center"><img alt="Le graphe des mémoires de la console Mirabase : d'abord la carte entière, puis le pointeur se place sur la mémoire « The Tern launch is on March 18. » et ses trois fichiers sources s'allument, la vue zoome autour d'elle, sa fiche s'ouvre en listant ces sources, et la vue revient à la carte entière." src="docs/assets/films/console-graph.gif" width="820"></p>
<p align="center"><sub>Le graphe des mémoires dans la console locale (<code>mirabase web</code>), avec les données d'exemple d'une équipe fictive.</sub></p>

<!-- badges:start -->
<p align="center">
  <a href="https://github.com/mirabase/mirabase/releases/latest"><img src="https://img.shields.io/github/v/release/mirabase/mirabase" alt="Dernière version"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/ci.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/codeql.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/codeql.yml/badge.svg?branch=main" alt="CodeQL · main"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/mirabase/mirabase"><img src="https://api.scorecard.dev/projects/github.com/mirabase/mirabase/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="Apache-2.0"></a>
  <a href="https://github.com/mirabase/mirabase"><img src="https://img.shields.io/github/stars/mirabase/mirabase" alt="GitHub stars"></a>
</p>

<details><summary>Paquets, connexion des agents, état des builds et communauté</summary>

<p align="center">
  <strong>CLI, SDK et API</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/cli"><img src="https://img.shields.io/npm/v/@mirabase/cli?label=npm%20CLI" alt="npm @mirabase/cli"></a>
  <a href="https://github.com/mirabase/homebrew-tap"><img src="https://img.shields.io/badge/Homebrew-CLI-FBB040.svg" alt="Homebrew mirabase/tap/mirabase"></a>
  <a href="https://www.npmjs.com/package/@mirabase/sdk"><img src="https://img.shields.io/npm/v/@mirabase/sdk?label=npm%20SDK" alt="npm @mirabase/sdk"></a>
  <a href="https://pypi.org/project/mirabase/"><img src="https://img.shields.io/pypi/v/mirabase?label=PyPI%20SDK" alt="PyPI mirabase"></a>
  <a href="https://pkg.go.dev/github.com/mirabase/mirabase/sdk-go"><img src="https://pkg.go.dev/badge/github.com/mirabase/mirabase/sdk-go.svg" alt="Go SDK · pkg.go.dev"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/schema/tsp-output/developer/openapi.public.yaml"><img src="https://img.shields.io/badge/OpenAPI-3.1-6BA539.svg" alt="OpenAPI 3.1"></a>
</p>

<p align="center">
  <strong>Téléchargements de paquets et d’images</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/cli"><img src="https://img.shields.io/npm/dm/@mirabase/cli?label=npm%20CLI" alt="npm @mirabase/cli downloads per month"></a>
  <a href="https://www.npmjs.com/package/@mirabase/sdk"><img src="https://img.shields.io/npm/dm/@mirabase/sdk?label=npm%20SDK" alt="npm @mirabase/sdk downloads per month"></a>
  <a href="https://pypi.org/project/mirabase/"><img src="https://img.shields.io/pypi/dm/mirabase?label=PyPI%20SDK" alt="PyPI mirabase downloads per month"></a>
  <a href="https://github.com/mirabase/mirabase/releases"><img src="https://img.shields.io/github/downloads/mirabase/mirabase/total?label=GitHub%20releases" alt="GitHub release asset downloads"></a>
  <a href="https://hub.docker.com/r/mirabase/mirabase-engine"><img src="https://img.shields.io/docker/pulls/mirabase/mirabase-engine?label=Docker%20Hub" alt="Docker Hub pulls · mirabase/mirabase-engine"></a>
</p>

<p align="center">
  <strong>Déploiement et vérification des versions</strong><br>
  <a href="https://github.com/mirabase/mirabase/pkgs/container/mirabase-engine"><img src="https://img.shields.io/badge/GHCR-engine-2563EB.svg" alt="ghcr.io/mirabase/mirabase-engine"></a>
  <a href="https://github.com/mirabase/mirabase/pkgs/container/charts%2Fmirabase"><img src="https://img.shields.io/badge/Helm-OCI%20chart-0F1689.svg" alt="oci://ghcr.io/mirabase/charts/mirabase"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/docs/self-hosting.md#verify-a-release"><img src="https://img.shields.io/badge/Sigstore-verify-246BCE.svg" alt="Vérifier les signatures de la version"></a>
  <a href="https://www.npmjs.com/package/@mirabase/migrate"><img src="https://img.shields.io/npm/v/@mirabase/migrate?label=npm%20migrate" alt="npm @mirabase/migrate"></a>
</p>

<p align="center">
  <strong>Intégrations TypeScript sur npm</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/langchain"><img src="https://img.shields.io/npm/v/@mirabase/langchain?label=LangChain" alt="npm @mirabase/langchain"></a>
  <a href="https://www.npmjs.com/package/@mirabase/langgraph"><img src="https://img.shields.io/npm/v/@mirabase/langgraph?label=LangGraph" alt="npm @mirabase/langgraph"></a>
  <a href="https://www.npmjs.com/package/@mirabase/mastra"><img src="https://img.shields.io/npm/v/@mirabase/mastra?label=Mastra" alt="npm @mirabase/mastra"></a>
  <a href="https://www.npmjs.com/package/@mirabase/openai-agents"><img src="https://img.shields.io/npm/v/@mirabase/openai-agents?label=OpenAI%20Agents" alt="npm @mirabase/openai-agents"></a>
  <a href="https://www.npmjs.com/package/@mirabase/vercel-ai"><img src="https://img.shields.io/npm/v/@mirabase/vercel-ai?label=Vercel%20AI%20SDK" alt="npm @mirabase/vercel-ai"></a>
</p>

<p align="center">
  <strong>Intégrations Python sur PyPI</strong><br>
  <a href="https://pypi.org/project/mirabase-langchain/"><img src="https://img.shields.io/pypi/v/mirabase-langchain?label=LangChain" alt="PyPI mirabase-langchain"></a>
  <a href="https://pypi.org/project/mirabase-langgraph/"><img src="https://img.shields.io/pypi/v/mirabase-langgraph?label=LangGraph" alt="PyPI mirabase-langgraph"></a>
  <a href="https://pypi.org/project/mirabase-crewai/"><img src="https://img.shields.io/pypi/v/mirabase-crewai?label=CrewAI" alt="PyPI mirabase-crewai"></a>
  <a href="https://pypi.org/project/mirabase-llamaindex/"><img src="https://img.shields.io/pypi/v/mirabase-llamaindex?label=LlamaIndex" alt="PyPI mirabase-llamaindex"></a>
  <a href="https://pypi.org/project/mirabase-openai-agents/"><img src="https://img.shields.io/pypi/v/mirabase-openai-agents?label=OpenAI%20Agents" alt="PyPI mirabase-openai-agents"></a>
</p>

<p align="center">
  <strong>Serveurs MCP et outils pour les agents</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/mcp"><img src="https://img.shields.io/npm/v/@mirabase/mcp?label=npm%20MCP" alt="npm @mirabase/mcp"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/server.json"><img src="https://img.shields.io/badge/MCP-server.json-30363D.svg" alt="MCP · io.github.mirabase/mirabase"></a>
  <a href="https://github.com/mirabase/skills"><img src="https://img.shields.io/badge/agent%20skills-mirabase%2Fskills-111111.svg" alt="Agent skills: mirabase/skills"></a>
  <a href="https://glama.ai/mcp/servers/mirabase/mirabase"><img src="https://glama.ai/mcp/servers/mirabase/mirabase/badges/score.svg" alt="Mirabase MCP server – quality and maintenance score on Glama"></a>
  <a href="https://mcptry.com/servers/io.github.mirabase/mirabase"><img src="https://mcptry.com/badge/io.github.mirabase/mirabase" alt="mcptry"></a>
  <a href="https://www.tensorblock.co/mcp/servers/github-mirabase-mirabase-9d96dd51"><img src="https://mcp-index.tensorblock.co/v1/servers/github-mirabase-mirabase-9d96dd51/badge.svg" alt="TensorBlock MCP Index"></a>
</p>

<p align="center">
  <strong>Connexion à Mirabase Cloud</strong><br>
  <a href="https://cursor.com/en/install-mcp?name=mirabase&amp;config=eyJ1cmwiOiJodHRwczovL2FwaS5taXJhYmFzZS5pby9tY3AifQ=="><img src="https://cursor.com/deeplink/mcp-install-dark.svg" alt="Ajouter Mirabase à Cursor"></a>
  <a href="https://insiders.vscode.dev/redirect/mcp/install?name=mirabase&amp;config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A//api.mirabase.io/mcp%22%7D"><img src="https://img.shields.io/badge/VS_Code-Install_MCP_server-0098FF?logo=visualstudiocode&amp;logoColor=white" alt="Installer Mirabase dans VS Code"></a>
</p>

<p align="center">
  <strong>Builds et contributions</strong><br>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/image-cold-build.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/image-cold-build.yml/badge.svg?branch=main" alt="Image cold build · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/helm-kind.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/helm-kind.yml/badge.svg?branch=main" alt="Helm chart on kind · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/homebrew-verify.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/homebrew-verify.yml/badge.svg?branch=main" alt="Homebrew · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/dco.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/dco.yml/badge.svg?event=pull_request" alt="DCO · pull requests"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/CONTRIBUTING.md#commits"><img src="https://img.shields.io/badge/DCO-git%20commit%20--s-238636.svg" alt="Developer Certificate of Origin · git commit -s"></a>
</p>

<p align="center">
  <strong>Communauté</strong><br>
  <a href="https://github.com/mirabase/mirabase/graphs/contributors"><img src="https://img.shields.io/github/contributors/mirabase/mirabase" alt="Contributeurs"></a>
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

<p align="center"><a href="https://mirabase.io">Site web</a> · <a href="https://mirabase.io/developers">Documentation</a> · <a href="https://mirabase.io/roadmap">Feuille de route</a> · <a href="https://mirabase.io/roadmap/overview">Vue d'ensemble technique</a></p>

**Mirabase réunit tout ce dont vous avez besoin pour donner un meilleur contexte à vos agents : un moteur unique open source pour des fichiers versionnés, une base de connaissances, une mémoire à long terme et le Context Compiler.**

**Le problème : la fragmentation du contexte.** Le contexte d'un agent est dispersé entre les fichiers, les connaissances et la mémoire, ainsi qu'entre les agents qui se partagent le travail ; chaque élément réside dans son propre stockage et devient peu à peu obsolète. Mirabase gère le contexte en un seul endroit, en dehors des agents : les fichiers, les connaissances et la mémoire reposent sur les mêmes données, et Claude Code, Codex et tout autre client MCP lisent et écrivent dans le même Space. Quand vous changez d'agent ou passez le relais, l'agent suivant part des mêmes fichiers, connaissances et mémoire.

- **Fichiers versionnés.** Les agents écrivent des fichiers et des conversations via REST ou MCP ; chaque modification est une version que vous pouvez comparer et restaurer.
- **Connaissances extraites.** Chaque version est analysée et indexée : la recherche par le sens fonctionne tout de suite.
- **Mémoire avec provenance.** Les mémoires extraites des fichiers et des conversations citent la version et la phrase dont elles sont issues, et suivent le fichier quand il change. Les mémoires que vous écrivez directement peuvent porter des sources.
- **Compilateur de contexte.** Un seul appel renvoie, dans la limite d'un budget de tokens, les passages et les mémoires dont une tâche a besoin, avec leurs sources : lors d'un test LoCoMo, 82 % de tokens d'entrée en moins que toute la conversation, pour 96 % de son exactitude ([Benchmarks](#benchmarks)).

<img alt="Film : entre « Memory and » et « for agents. », un mot en bleu passe par files, versions, branches, permissions, Spaces et knowledge, puis s'arrête sur more. Le schéma d'architecture s'allume ensuite partie par partie sous quatre titres : Files first (Fichiers versionnés), Indexed history (Connaissances extraites), Cited memory (Mémoire avec provenance) et Compiled to fit (Compilateur de contexte). Une flèche de retour vers « Your agent or app » indique que le compilateur renvoie un pack de contexte par tâche dans la limite d'un budget de tokens, avec une source pour chaque élément. Le film se termine sur « Optimal context for your agents. » et mirabase.io." src="docs/assets/films/00-layers-compiler.gif" width="820">

## Démarrage rapide

Choisissez où faire tourner Mirabase, puis connectez votre agent ou votre code.

**Vous venez de Mem0, Zep, Letta ou Hindsight ?** [Emportez vos données en une commande](#migrate).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/quickstart-flow-fr-dark.svg">
  <img alt="Où faire tourner Mirabase ? Sur votre machine (Docker) → Starter local: Laisser Claude Code ou Codex faire l'installation / Lancer le script d'installation → Configurer un modèle pour les mémoires et les réponses (clé de fournisseur ou Ollama) → Connecter un agent via MCP, ou utiliser le SDK, la CLI ou l'API REST. Sans serveur à gérer → Mirabase Cloud: Se connecter à console.mirabase.io et créer une clé d'API → Connecter un agent via MCP, ou utiliser le SDK, la CLI ou l'API REST." src="docs/assets/quickstart-flow-fr-light.svg" width="560">
</picture>

| | Auto-hébergement | Mirabase Cloud |
| --- | --- | --- |
| Pour commencer | [Laisser votre agent faire l'installation](#laisser-votre-agent-faire-linstallation), ou [lancer le script d'installation](#lancer-le-script-dinstallation) | [Se connecter avec GitHub ou par e-mail](https://console.mirabase.io) et créer une clé API ([détails](#utiliser-mirabase-cloud)) |
| Prérequis | Docker avec 6 Gio de mémoire et 12 Go d'espace disque libre | Un compte GitHub ou une adresse e-mail |
| Modèles | La recherche fonctionne tout de suite. Les mémoires et les réponses nécessitent un modèle que vous configurez : une clé de fournisseur ou Ollama | Inclus |
| Adresse de l'API | `http://127.0.0.1:4010` | `https://api.mirabase.io` |
| Idéal pour | Essayer Mirabase sur votre machine ; pour des données réelles, voir [Déploiement](#déploiement) | Utiliser Mirabase sans faire tourner de serveur |

### Laisser votre agent faire l'installation

Ouvrez votre agent de code dans un dossier vide et collez ce prompt. Tout agent capable d'exécuter des commandes shell convient : Claude Code, Codex, Cursor, Gemini CLI et d'autres.

```text
Exécutez git clone --branch v0.11.4 --depth 1 https://github.com/mirabase/mirabase.git,
placez-vous dans le nouveau dossier mirabase et
lisez AGENTS.md. Installez Mirabase sur cette machine comme décrit dans sa section
"If you were asked to set Mirabase up for someone" : vérifiez les prérequis, démarrez la pile
starter avec Docker Compose, lancez la démo, puis chargez l'URL et la clé API.
Demandez-moi ensuite quel client MCP j'utilise et si l'agent doit uniquement pouvoir lire ou
aussi écrire. En suivant docs/mcp.md, créez une clé API dédiée avec cet accès pour le Space
par défaut et connectez mon client au serveur MCP local avec cette clé. Installez
aussi les skills officielles de mirabase/skills pour ce client, sauf si je demande les
outils seuls ; avec une clé en lecture seule, désactivez l'enregistrement des conversations.
Vérifiez ensuite que le client liste le serveur. Ne mettez jamais la clé racine dans une
configuration de client et n'affichez pas les clés en entier.
Expliquez chaque étape ; si une commande échoue, arrêtez-vous et expliquez pourquoi.
```

L'agent crée une clé distincte et limitée pour votre client MCP. Le client n'affiche Mirabase qu'après son redémarrage : quittez-le et rouvrez-le, ou démarrez une nouvelle session.

<a id="migrate"></a>
### Vous venez de Mem0, Zep, Letta ou Hindsight ?

Emportez vos données. Une seule commande lit l'export présent sur votre disque et montre exactement ce qui sera importé ; ajoutez `--apply` pour l'écrire. Elle n'appelle jamais l'autre service, n'a besoin d'aucun de ses identifiants et peut être relancée sans rien écrire deux fois.

```bash
npx @mirabase/migrate mem0 memories.json           # chaque mémoire, sous son utilisateur ou son agent
npx @mirabase/migrate zep thread.json edges.json   # les conversations avec leurs dates et les faits encore valides
npx @mirabase/migrate letta agent.af               # les blocs mémoire en fichiers, la conversation, les passages archivés
npx @mirabase/migrate hindsight bank.zip           # le texte original de chaque document, sous sa banque
```

Dans Mirabase, vos données sont plus qu'une liste de mémoires. Les documents et les conversations deviennent des fichiers versionnés, et chaque mémoire qui en est extraite cite la version du fichier et la phrase dont elle provient, puis suit le fichier quand il change. Nécessite Node.js 22 ou une version ultérieure ; l'import Hindsight arrive avec la prochaine version. Voir [ce qui est conservé pour chaque source et comment reprendre un import](integrations/migrate/), ou la [documentation](https://mirabase.io/developers/integrations).

### Lancer le script d'installation

```bash
curl -fsSL https://raw.githubusercontent.com/mirabase/mirabase/main/scripts/install.sh | sh
```

Le script d'installation télécharge la dernière version dans `./mirabase`, récupère l'image publiée du moteur et démarre le starter : le moteur, la base de données et un petit modèle d'embeddings. Il n'utilise pas `sudo`. Lorsqu'il trouve une clé de fournisseur ou Ollama, il demande quel modèle utiliser ; sinon, il n'en choisit aucun. Pour lire le script avant de l'exécuter, ouvrez [`scripts/install.sh`](scripts/install.sh).

Il termine en affichant les lignes à exécuter ensuite. Elles chargent l'URL et la clé API dans votre shell, puis lancent la démo (une écriture, une modification, le diff et une recherche) :

```bash
cd mirabase
eval "$(docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env)"
docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js demo
```

Le premier démarrage récupère l'image du moteur (environ 600 Mo à télécharger : une minute avec une connexion rapide, davantage avec une connexion lente) et télécharge une seule fois un petit modèle d'embeddings (610 Mio), si bien que la recherche classe par le sens sans aucune clé. Les démarrages suivants prennent quelques secondes. Avant de télécharger quoi que ce soit, l'installateur vérifie Docker, le port et l'espace disque libre ; si le démarrage échoue, il lance `./scripts/self-host.sh doctor --starter`, qui indique la cause et la correction. Relancez l'installateur après la correction : ce qui est déjà téléchargé est conservé.

L'image du moteur est aussi sur Docker Hub : [`mirabase/mirabase-engine`](https://hub.docker.com/r/mirabase/mirabase-engine), mais seulement pour les versions dont les notes indiquent « Also on Docker Hub » ; elle peut donc avoir une version de retard sur ghcr.io. Pour démarrer le starter avec la dernière version disponible là-bas, exécutez ce qui suit dans le répertoire `mirabase` :

```bash
echo 'MIRABASE_IMAGE=docker.io/mirabase/mirabase-engine:0.11.4' >> .env
docker compose -f compose.quickstart.yml up -d --wait
```

Connectez ensuite un agent et ouvrez la console, depuis le répertoire `mirabase` :

```bash
./scripts/self-host.sh agent --starter     # la clé propre de l'agent pour un Space, et les lignes MCP pour votre client
./scripts/self-host.sh console --starter   # la console dans le navigateur (nécessite la CLI, ci-dessous)
```

`agent` conserve la clé dans `~/.config/mirabase/agent.env`, lisible par vous seul, et ne l'affiche jamais. `--read-only` émet une clé qui ne fait que lire, `--space ext:<dépôt>` donne à l'agent son propre Space, et `--name` connecte un autre agent. La console liste chaque agent avec son Space et sa clé.

> [!IMPORTANT]
> **Aucun modèle de langage n'est choisi à votre place.** Le starter (installé par votre agent ou par le script d'installation) stocke et versionne les fichiers et y recherche par le sens avec son petit modèle d'embeddings local. Les réponses renvoient `503 answer_not_configured`, et aucune mémoire n'est extraite, tant que vous n'avez pas exporté de clé de fournisseur ou lancé Ollama, puis exécuté `./scripts/setup-models.sh` (**Configurer un modèle pour les mémoires et les réponses**, ci-dessous).
>
> **Le starter sert à essayer Mirabase, pas à héberger de vraies données.** Les mots de passe de sa base de données sont fixes et il parle HTTP en clair : gardez-le sur `127.0.0.1` et, pour de vraies données, utilisez la [pile sur une machine](docs/self-hosting.md#docker-compose-one-machine). `MIRABASE_API_KEY` fourni par la ligne `env` est la clé racine : ne la donnez jamais à un agent et ne lancez pas d'agents de code depuis ce shell.

### Lancer dans un seul conteneur

Pour essayer Mirabase en une seule commande, l'image [`mirabase/mirabase`](https://hub.docker.com/r/mirabase/mirabase) exécute le moteur, PostgreSQL et un petit modèle d'embeddings dans un seul conteneur :

```bash
docker run -d --name mirabase -p 127.0.0.1:4010:4010 -v mirabase-data:/var/lib/mirabase mirabase/mirabase:0.11.3
docker logs -f mirabase                                               # attendre "Mirabase is ready", puis Ctrl-C
docker exec mirabase node /app/dist/starter/main.js demo
eval "$(docker exec mirabase /opt/mirabase/all-in-one/start.sh env)"  # charge l'URL et la clé de l'API
```

`0.11.3` est la plus récente image tout-en-un sur Docker Hub : la version 0.11.4 est sortie sans elle. Une version qui publie l'image l'indique dans ses notes (« All-in-one image »), et cette ligne passe alors à cette version.

Le premier démarrage télécharge le modèle d'embeddings (610 Mio) dans le volume. La démo écrit et modifie `/demo/launch.md` ; l'étape 4 montre la version modifiée et « We ship the Quokka release on Monday. ». Aucun modèle de langage n'est connecté ; les étapes des mémoires et des réponses sont donc ignorées, et ces fonctions restent désactivées tant que vous n'en configurez pas un : [transmettez les réglages du modèle à `docker run`](docs/self-hosting.md#the-all-in-one-image) et réutilisez le même volume. Le conseil sur `setup-models.sh` à la fin de la démo de 0.11.3 ne vaut que pour Compose. Cette image est destinée à essayer Mirabase : pour des données réelles, utilisez votre propre service d'embeddings et votre propre modèle de langage, et exécutez la base de données séparément ([Déploiement](#déploiement)).

Arrêtez le conteneur avec `docker stop -t 90 mirabase`. Un arrêt propre peut prendre environ 30 secondes ; avec les 10 secondes par défaut de Docker, le conteneur est tué (code de sortie 137) et PostgreSQL récupère la base à partir de son journal au démarrage suivant. `--stop-timeout 90` sur `docker run` fixe la même attente pour chaque `docker stop`. Le volume de données est conservé.

### Utiliser Mirabase Cloud

[Mirabase Cloud](https://mirabase.io/?utm_source=github&utm_medium=readme&utm_campaign=oss) fournit le même moteur et la même API sous forme de service hébergé. Connectez-vous sur [console.mirabase.io](https://console.mirabase.io) avec GitHub ou avec un code reçu par e-mail, et créez une clé API. Les clients MCP se connectent à `https://api.mirabase.io/mcp` ; voir [Mirabase Cloud](#mirabase-cloud).

### Connecter votre agent ou votre code

Les clients fonctionnent avec un moteur auto-hébergé comme avec Mirabase Cloud. Sans l'adresse de votre moteur, ils se connectent à Mirabase Cloud :

| Client | Commande | Prérequis |
| --- | --- | --- |
| MCP dans vos agents de code | `npx @mirabase/mcp install` | Node.js 22 ou ultérieur. Pour Mirabase Cloud, l'installateur demande si les agents se connectent avec OAuth ou utilisent une clé d'API ; pour votre propre moteur, une clé d'API et `--api-url` ([détails](docs/mcp.md#all-clients-on-this-machine)) |
| SDK | `npm install @mirabase/sdk` · `pip install mirabase` | `MIRABASE_API_KEY` et, pour votre propre moteur, `MIRABASE_API_URL` ([Utiliser depuis le code](#utiliser-depuis-le-code)) |
| CLI | `brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase` · `npm install -g @mirabase/cli` | macOS ou Linux ; `MIRABASE_API_KEY` et, pour votre propre moteur, `MIRABASE_API_URL` ([CLI](docs/sdks.md#cli)) |

Pour parcourir fichiers, versions et mémoires dans le navigateur, installez la CLI et lancez `./scripts/self-host.sh console` dans la copie d'une pile sur une machine (`--starter` pour le starter), ou `mirabase web --open` dans le shell où vous avez chargé l'adresse et la clé de l'API ([la console](docs/sdks.md#the-console)).

<details><summary>Configurer un modèle pour les mémoires et les réponses</summary>

Exportez une clé de fournisseur (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, …) ou lancez Ollama, puis exécutez `./scripts/setup-models.sh`. Il affiche ce qu'il a trouvé, demande lequel utiliser, écrit `.env`, redémarre le moteur et vérifie chaque modèle par un appel réel ([Configuration](docs/configuration.md#models)).

Pour voir toute la boucle sans modèle, `./scripts/setup-models.sh --provider stand-in` connecte un substitut qui renvoie des phrases citées telles quelles. Ce n'est pas un modèle de langage : utilisez-le pour la démo et les exemples, pas pour vos propres fichiers.

Les fichiers stockés avant la connexion d'un modèle n'ont pas encore de mémoires (et les fichiers traités par le substitut gardent les phrases qu'il a copiées). Lorsque `./scripts/setup-models.sh` connecte un vrai modèle, il indique combien de fichiers sont concernés et propose d'extraire leurs mémoires (`docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js redistill` : un appel au modèle par fichier, en arrière-plan).

Le préréglage DashScope n'appelle que la région de Singapour (internationale), et une clé de la région Chine continentale (Pékin) y reçoit un `401` : la [configuration](docs/configuration.md#dashscope-keys-from-mainland-china) explique comment utiliser une telle clé.

Les modèles utilisés par Mirabase, ceux qui sont optionnels et ce qui est installé à quel endroit : [Modèles et éléments installés](docs/models.md).

</details>

<details><summary>Connecter un client MCP après le script d'installation, ou à la main</summary>

[Laisser votre agent faire l'installation](#laisser-votre-agent-faire-linstallation) s'en charge pour vous. Après le script d'installation, ouvrez votre agent de code dans le dossier `mirabase` et collez ce prompt :

```text
Lisez l'étape 4 de la section "If you were asked to set Mirabase up for someone" dans
AGENTS.md, ainsi que docs/mcp.md. Demandez-moi quel client MCP j'utilise et si l'agent doit
uniquement pouvoir lire ou aussi écrire, puis créez une clé API dédiée avec cet accès et
connectez le client au serveur MCP local avec cette clé. Ne mettez jamais la clé racine dans
une configuration de client et n'affichez pas les clés en entier.
```

En une commande : `./scripts/self-host.sh agent --starter` (ci-dessus). Pour le faire à la main : le moteur expose un endpoint MCP à l'adresse `$MIRABASE_API_URL/mcp`. Ne mettez jamais la clé racine dans un client persistant : elle dispose de tous les privilèges du locataire, y compris la création de clés. Attribuez à chaque agent sa propre clé limitée aux Spaces et dossiers dont il a besoin : avec la clé racine, créez un principal d'agent, émettez une clé dont l'`actor_id` est ce principal et dont `allowed_space_ids` liste ses Spaces, puis faites de l'agent un membre de chaque Space. L'accès est défini par `grant_capabilities`, à la fois sur le principal et sur la clé : `knowledge:read` avec le rôle `viewer` pour la lecture seule, `knowledge:write` avec le rôle `editor` pour l'écriture, `knowledge:answer` pour les réponses et `memory:confirm` pour le plugin et la mémoire de projet. [docs/mcp.md](docs/mcp.md#give-the-agent-its-own-key) donne les commandes. Sur Mirabase Cloud, créez la clé de l'agent dans la console. Avec la clé de l'agent dans `AGENT_KEY`, ajoutez le serveur à votre client :

**Claude Code**

```bash
claude mcp add --transport http --scope user mirabase "$MIRABASE_API_URL/mcp" \
  --header "Authorization: Bearer $AGENT_KEY"
```

Sans `--scope user`, le serveur n'est disponible que dans le dossier où vous avez exécuté la commande.

**Codex** enregistre le nom de la variable d'environnement, et non la clé ; exportez donc `AGENT_KEY` dans le shell où vous démarrez Codex. Pour conserver la clé dans les shells suivants, enregistrez-la comme décrit dans [docs/mcp.md](docs/mcp.md#keep-revoke-and-replace-the-key) et exécutez `. ~/.config/mirabase/agent.env` avant de démarrer Codex :

```bash
codex mcp add mirabase --url "$MIRABASE_API_URL/mcp" --bearer-token-env-var AGENT_KEY
```

Pour une mémoire d'une session à l'autre dans Claude Code, le plugin [mirabase/skills](https://github.com/mirabase/skills) enregistre les conversations ; utilisez-le à la place de la ligne `claude mcp add` ci-dessus, pas en plus ([configuration](docs/mcp.md#claude-code)). Le même dépôt contient une section `AGENTS.md` pour Codex.

- **Charger moins d'outils :** `/mcp?toolsets=core,memory` ne liste que les outils core et memory, ce qui réduit d'environ 40 % les définitions d'outils qu'un agent charge à chaque connexion ([Benchmarks](docs/benchmarks.md#mcp-tool-definition-tokens)).
- **Autres clients :** [docs/mcp.md](docs/mcp.md#connect-a-client) détaille les étapes pour Cursor, Claude Desktop et les autres clients, ainsi que ce que chacun nécessite d'avoir installé.
- **Connexion ou clé API :** Mirabase Cloud prend en charge la connexion OAuth pour les clients MCP, donc un client qui n'accepte qu'une URL, comme claude.ai ou ChatGPT, se connecte, et vous l'approuvez dans la console. Un moteur auto-hébergé n'accepte que les clés API, envoyées dans l'en-tête `Authorization` ([applications de chat hébergées](docs/mcp.md#hosted-chat-apps)).

</details>

<details><summary>Ce dont le starter a besoin</summary>

- `curl` et `tar` pour le script d'installation, ou Git pour partir d'un clone
- Docker Engine 20.10 ou ultérieur avec Compose 2.24 ou ultérieur (Docker Desktop, OrbStack ou Colima sur macOS ; `docker-ce` avec `docker-compose-plugin` sur Linux), avec 6 Gio de mémoire et 12 Go d'espace disque libre
- Un shell compatible Bash (sous Windows, utilisez WSL 2 avec l'intégration Docker Desktop et clonez dans WSL avec son propre `git` : [Ce qu'il vous faut](docs/self-hosting.md#what-you-need) ; non testé). Sans WSL, le starter fonctionne depuis PowerShell, mais les lignes `git clone`, `eval` et `curl` de ce README sont en Bash : [Windows sans WSL](docs/configuration.md#windows-without-wsl) indique quoi lancer à la place
- `jq` pour les commandes de gestion des clés dans [docs/mcp.md](docs/mcp.md)
- Aucune clé API de modèle ni installation locale de Node.js n'est requise pour le lancer : le starter tourne dans Docker avec un petit modèle d'embeddings local, si bien que les fichiers, les versions et la recherche fonctionnent tout de suite. Les réponses et l'extraction de mémoires demandent un modèle de langage que vous choisissez (voir la note ci-dessus ; les exemples de [Utiliser depuis le code](#utiliser-depuis-le-code) demandent Node.js 24 avec pnpm, Python ou Go). La liste complète se trouve dans [Ce qu'il vous faut](docs/self-hosting.md#what-you-need), et `./scripts/self-host.sh doctor --starter` la vérifie

</details>

<details><summary>Partir d'un clone plutôt que du script d'installation</summary>

Ou partez d'un clone : clonez la version publiée, démarrez le moteur et la base de données, chargez l'URL et la clé API dans votre shell, puis lancez la démo :

```bash
git clone --branch v0.11.4 --depth 1 https://github.com/mirabase/mirabase.git && cd mirabase
docker compose -f compose.quickstart.yml up -d --wait
eval "$(docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env)"
docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js demo
```

Le clone est celui de l'étiquette de la version, donc le starter récupère l'image publiée de cette version. Pour modifier le code, clonez plutôt `main` (sans `--branch` ni `--depth`). `main` nomme en général lui aussi l'image publiée de la dernière version ; pendant la publication d'une nouvelle version, il nomme l'image de cette version avant qu'elle n'existe, et Compose construit alors le moteur à partir de votre dépôt cloné. Pour lancer le moteur construit à partir de votre dépôt cloné, définissez `MIRABASE_IMAGE=mirabase-engine:local` et ajoutez `--build` à la ligne `up`. La construction prend environ 6 à 15 minutes, selon la machine et le réseau, et demande 12 Go de disque et 6 Gio de mémoire. Pour récupérer plutôt l'image depuis Docker Hub, définissez `MIRABASE_IMAGE=docker.io/mirabase/mirabase-engine:0.11.4` (comme indiqué plus haut), ou une version plus récente si [Docker Hub en liste une](https://hub.docker.com/r/mirabase/mirabase-engine/tags).

</details>

<details><summary>Ce que montre la démo</summary>

La démo montre une écriture, une modification, le diff et une recherche ; avec un modèle, elle se poursuit avec les mémoires extraites et une réponse sourcée :

<img alt="Enregistrement terminal : la démo écrit un fichier, le modifie avec If-Match, affiche les deux versions, liste les mémoires extraites de la version modifiée et répond à une question en citant cette version." src="docs/assets/demo.gif" width="820">

<sub>La démo remplace « Friday » par « Monday » dans un fichier ; les mémoires extraites et la réponse citent toutes la version modifiée. Enregistré avec <code>docs/assets/record-demo.sh</code> à l'aide du starter, avec le substitut choisi comme modèle (<code>./scripts/setup-models.sh --provider stand-in</code>), en vitesse doublée.</sub>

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

L'étape 4 trouve la phrase modifiée et cite la nouvelle version (`ver_b1d0…`). Après `./scripts/setup-models.sh`, l'étape 5 liste les mémoires extraites de cette version, chacune avec la phrase dont elle provient, et l'étape 6 répond en citant cette même version.

</details>

<details><summary>Journaux, conflits de port et arrêt du starter</summary>

Si une commande échoue, consultez les journaux du moteur avec `docker compose -f compose.quickstart.yml logs engine`. Si `up` s'arrête avec `port is already allocated`, un autre programme occupe le port 4010 : ajoutez `MIRABASE_PORT=4020` dans un fichier `.env` à côté de `compose.quickstart.yml` et relancez `up`. Après avoir modifié `MIRABASE_PORT`, relancez la ligne `eval` : elle affiche l'adresse avec le nouveau port. [docs/troubleshooting.md](docs/troubleshooting.md) liste d'autres erreurs et leurs solutions, notamment un premier démarrage qui semble bloqué.

Arrêtez le starter avec `docker compose -f compose.quickstart.yml down` (ajoutez `-v` pour supprimer ses données et sa clé).

</details>

## Mirabase en action

<details name="graph-layout" open>
<summary>Spirale</summary>

<img alt="Le graphe des mémoires de la console Mirabase : d'abord la carte entière, puis le pointeur se place sur la mémoire « The Tern launch is on March 18. » et ses trois fichiers sources s'allument, la vue zoome autour d'elle, sa fiche s'ouvre en listant ces sources, et la vue revient à la carte entière." src="docs/assets/films/console-graph.gif" width="820">

</details>
<details name="graph-layout">
<summary>Ruban</summary>

<img alt="Le graphe des mémoires de la console Mirabase avec la disposition « Ruban » : d'abord la carte entière, puis le pointeur se place sur la mémoire « The Tern launch is on March 18. » et ses trois fichiers sources s'allument, la vue zoome autour d'elle, sa fiche s'ouvre en listant ces sources, et la vue revient à la carte entière." src="docs/assets/films/console-graph-ribbon.gif" width="820">

</details>
<details name="graph-layout">
<summary>Grille</summary>

<img alt="Le graphe des mémoires de la console Mirabase avec la disposition « Grille » : d'abord la carte entière, puis le pointeur se place sur la mémoire « The Tern launch is on March 18. » et ses trois fichiers sources s'allument, la vue zoome autour d'elle, sa fiche s'ouvre en listant ces sources, et la vue revient à la carte entière." src="docs/assets/films/console-graph-grid.gif" width="820">

</details>

<sub>Le graphe des mémoires dans la console locale (`mirabase web`), avec les données d'exemple d'une équipe fictive.</sub>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/token-chart-dark.svg">
  <img alt="Graphique à barres des tokens d'entrée par question sur LoCoMo, réponses par Claude Haiku : toute la conversation dans le prompt, 31 299 tokens avec 86,10 % d'exactitude ; contexte Mirabase (niveau approfondi, budget de 4 000 tokens), 5 510 tokens avec 82,92 % d'exactitude." src="docs/assets/token-chart-light.svg" width="820">
</picture>

<sub>LoCoMo, réponses par Claude Haiku. Contexte Mirabase : niveau approfondi, budget de 4 000 tokens. Les tokens d'entrée comprennent le prompt de réponse complet. Paramètres et réserves : [Benchmarks](#benchmarks).</sub>

## Sommaire

- **Démarrer**
  - [Démarrage rapide](#démarrage-rapide)
    - [Laisser votre agent faire l'installation](#laisser-votre-agent-faire-linstallation)
    - [Lancer le script d'installation](#lancer-le-script-dinstallation)
    - [Lancer dans un seul conteneur](#lancer-dans-un-seul-conteneur)
    - [Utiliser Mirabase Cloud](#utiliser-mirabase-cloud)
    - [Connecter votre agent ou votre code](#connecter-votre-agent-ou-votre-code)
  - [Mirabase en action](#mirabase-en-action)
  - [Utiliser depuis le code](#utiliser-depuis-le-code)
  - [Autres points de départ](#autres-points-de-départ)
- **Comprendre**
  - [Fonctionnement](#fonctionnement)
    - [Fichiers versionnés](#1-fichiers-versionnés)
    - [Connaissances extraites](#2-connaissances-extraites)
    - [Mémoire avec provenance](#3-mémoire-avec-provenance)
    - [Compilateur de contexte](#compilateur-de-contexte)
    - [Pourquoi tout repose sur les fichiers](#pourquoi-tout-repose-sur-les-fichiers)
  - [Partager un Space entre agents](#partager-un-space-entre-agents)
  - [Pourquoi Mirabase](#pourquoi-mirabase)
  - [Benchmarks](#benchmarks)
  - [Ce qui manque encore](#ce-qui-manque-encore)
- **Déployer et étendre**
  - [Déploiement](#déploiement)
  - [Mirabase Cloud](#mirabase-cloud)
  - [Intégrations](#intégrations)
  - [Étendre Mirabase](#étendre-mirabase)
- **Participer**
  - [Feuille de route et demandes de fonctionnalités](#feuille-de-route-et-demandes-de-fonctionnalités)
  - [Contribuer](#contribuer)
  - [Communauté](#communauté)
  - [Licence](#licence)
- **Plus**
  - [Documentation](docs/README.md)
  - [Feuille de route](ROADMAP.md)
  - [Vue d'ensemble technique](https://mirabase.io/roadmap/overview)

> [!NOTE]
> **Pour les agents IA :** ce README n'est pas la référence de l'API. Pour installer Mirabase, suivez [AGENTS.md, « If you were asked to set Mirabase up for someone »](AGENTS.md#if-you-were-asked-to-set-mirabase-up-for-someone). Pour appeler l'API, lisez d'abord `GET /llms.txt` sur le moteur en cours d'exécution, et `GET /v2/openapi.yaml` uniquement pour les schémas exacts des champs ([L'API complète](#utiliser-depuis-le-code)). Mirabase n'a pas encore atteint la version 1.0 : l'API peut changer d'une version mineure à l'autre.

## Utiliser depuis le code

| Langage | Installation | Guide |
| --- | --- | --- |
| TypeScript | `npm install @mirabase/sdk` | [SDK TypeScript](docs/sdks.md#typescript) |
| Python | `pip install mirabase` | [SDK Python](docs/sdks.md#python) |
| Go | `go get github.com/mirabase/mirabase/sdk-go@v0.11.5` | [SDK Go](docs/sdks.md#go) |
| CLI (macOS, Linux) | `brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase` ou `npm install -g @mirabase/cli` | [CLI](docs/sdks.md#cli) |

Sous Debian, Ubuntu ou avec le Python de Homebrew, `pip install` refuse d'installer hors d'un environnement virtuel (PEP 668) : installez dans un environnement virtuel, `python3 -m venv .venv && . .venv/bin/activate && pip install mirabase`.

Les clients lisent l'adresse et la clé dans `MIRABASE_API_URL` et `MIRABASE_API_KEY` ; la ligne `eval` du [Démarrage rapide](#démarrage-rapide) les charge pour le starter. Sans `MIRABASE_API_URL`, ils se connectent à Mirabase Cloud et ont besoin d'une clé Mirabase Cloud.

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

Le SDK est uniquement ESM et l'extrait utilise un `await` de premier niveau : enregistrez-le dans un fichier dont le nom se termine par `.mjs` (`.mts` pour TypeScript), ou dans un projet dont le `package.json` contient `"type": "module"`, et exécutez-le avec Node.js 20.3 ou ultérieur. Enregistré comme fichier `.js` ou `.ts` dans un projet CommonJS, il échoue avec `Cannot use import statement outside a module`.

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

<details><summary>Appeler l'API REST avec curl</summary>

Avec l'URL et la clé API chargées, écrivez un fichier et recherchez-le :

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

La réponse de recherche renvoie `/notes/plan.md` avec le `version_id` issu de l'écriture. Le dernier appel est le compilateur de contexte : il prend `task` (la recherche prend `query`) et renvoie un pack pour cette tâche dans la limite de `budget_tokens`, avec `rendered.text` prêt à placer dans un prompt et des `items` qui citent le fichier et la version.

</details>

<details><summary>L'API complète</summary>

Les exemples ci-dessus montrent quelques appels. Pour toutes les autres opérations (mémoires, réponses, branches, clés), leur corps de requête et leurs erreurs, consultez ces sources plutôt que cette page :

| Source | Contenu |
| --- | --- |
| `GET /llms.txt` sur un moteur en cours d'exécution | Le guide destiné aux agents, à lire en premier. Chaque opération selon son usage, les règles des clés et des capacités, l'idempotence, l'oubli et la restauration, les branches, et les noms des outils MCP avec la syntaxe `?toolsets=` |
| `GET /v2/openapi.yaml` sur un moteur en cours d'exécution, ou [`schema/tsp-output/developer/openapi.public.yaml`](schema/tsp-output/developer/openapi.public.yaml) | Le document OpenAPI 3.1 de l'API développeur sous `/v2`, pour les schémas exacts des champs. Il fait environ 2 Mo (51 000 lignes) : ne le lisez pas en entier. Trouvez une opération avec `grep -n '^  /v2/memories' schema/tsp-output/developer/openapi.public.yaml` ou `grep -n 'operationId: Branches_merge'` sur le même fichier, et lisez ce bloc |
| [docs/api.md](docs/api.md) | Les chemins et les tags OpenAPI qui couvrent chaque ressource (fichiers, branches, récupération, mémoires, clés), puis l'authentification, les erreurs, les écritures conditionnelles, les nouvelles tentatives et la pagination |
| [docs/mcp.md](docs/mcp.md) | Les clés d'agent, la configuration des clients, la liste des outils |
| [AGENTS.md](AGENTS.md) | La procédure d'installation destinée aux agents de code, ainsi que l'organisation, les commandes et les règles de ce dépôt |

Sur le starter, l'API se trouve à l'adresse `http://127.0.0.1:4010` (`MIRABASE_PORT` la modifie) ; les deux premières sources sont donc `$MIRABASE_API_URL/llms.txt` et `$MIRABASE_API_URL/v2/openapi.yaml`.

Les corps de requête diffèrent selon l'opération : la recherche prend `query`, le compilateur de contexte prend `task` et les réponses prennent `question`. Les réponses nécessitent la capacité `knowledge:answer` et un modèle. La fusion d'une branche requiert un en-tête `Idempotency-Key` et un `message` dans le corps ([docs/api.md](docs/api.md#concurrency-and-retries)). `DELETE /v2/memories/{memory_id}` oublie une mémoire de façon réversible : `POST /v2/memories/{memory_id}/restore` la rétablit, par défaut sous 30 jours. `DELETE /v2/memories/{memory_id}?mode=erase` l'efface définitivement. Vérifiez les noms de champs dans le document OpenAPI plutôt que de les déduire d'une autre opération.

</details>

## Autres points de départ

| Vous voulez | Commencez par |
| --- | --- |
| Effectuer vos premiers appels avec TypeScript, Python ou curl | [docs/quickstart.md](docs/quickstart.md) : écrire un fichier, le retrouver par une recherche, obtenir une réponse qui le cite, connecter un agent par MCP |
| Suivre un parcours guidé plus complet | [docs/walkthrough.md](docs/walkthrough.md) : écrire un fichier, le modifier sans risque, lire son historique, travailler sur une branche, rechercher, poser une question |
| L'exécuter sur votre propre infrastructure | [Auto-hébergement](docs/self-hosting.md) |
| Migrer depuis Mem0, Zep, Letta ou Hindsight | [Une commande par source](#migrate) avec [@mirabase/migrate](integrations/migrate/) : importe l'export présent sur votre disque et conserve mémoires, conversations et documents d'origine |
| Passer de Mirabase Cloud à votre propre serveur, ou l'inverse | Les fichiers passent par un export et un import de Space ; les mémoires et l'historique des versions, non ([ce qui est transféré](docs/editions.md#moving-data-between-deployments) ; [ce qui n'est pas encore testé](#ce-qui-manque-encore)) |

## Fonctionnement

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/layers-dark.svg">
  <img alt="Les trois couches d'un Space et le compilateur de contexte : un agent écrit des fichiers et des conversations ; ils sont stockés en fichiers versionnés, analysés et indexés en connaissances, puis transformés en mémoires qui citent une version de fichier et une phrase ; le compilateur de contexte puise dans les trois couches et renvoie un pack de contexte sourcé par tâche dans la limite d'un budget de tokens." src="docs/assets/layers-light.svg" width="680">
</picture>

Un Space superpose trois couches sur les mêmes données, chacune construite sur la précédente. Le compilateur de contexte puise dans les trois et renvoie un pack sourcé par tâche.

### 1. Fichiers versionnés

<img alt="Film : trois agents partagent un Space, chacun avec sa propre clé et son propre rôle. L'agent de code écrit du code directement, la modification du plan par l'agent de recherche attend une approbation, chaque changement arrive dans le flux de changements, et un fichier revient à une version antérieure." src="docs/assets/films/01-file-system.gif" width="820">

Les agents écrivent les fichiers par chemin. Chaque modification crée une version immuable, et un Space dispose aussi de branches et d'une corbeille.

<details><summary>Ce que montre le film</summary>

Dans le film, trois agents partagent un Space, chacun avec sa propre clé et son propre rôle. L'agent de code écrit du code directement, la modification du plan par l'agent de recherche attend une approbation, chaque changement arrive dans le flux de changements, et un fichier revient à une version antérieure.

</details>

### 2. Connaissances extraites

<img alt="Film : la carte des connaissances, optionnelle, regroupe les faits d'un Space par thème, relie les fichiers qui nomment les mêmes personnes et entreprises, signale un doublon et un contrat remplacé, additionne une colonne de tableau sans modèle et renvoie un fait qui cite launch.md en version 2." src="docs/assets/films/02-knowledge-base.gif" width="820">

Chaque version, tableaux compris, est analysée, découpée en fragments et indexée pour la recherche plein texte et vectorielle.

<details><summary>Ce que montre le film</summary>

Dans le film, la carte des connaissances, optionnelle et désactivée par défaut, regroupe les faits d'un Space par thème, relie les fichiers qui nomment les mêmes personnes et entreprises, signale un fichier en double et un contrat remplacé, et additionne une colonne de tableau sans modèle.

</details>

### 3. Mémoire avec provenance

<img alt="Film : des lignes de chat deviennent des mémoires qui citent leur source. Après un déménagement de Berlin à Lisbonne, la mémoire de Berlin reste dans l'historique et les lectures renvoient Lisbonne ; une demande d'oublier un numéro de téléphone le masque, avec possibilité d'annuler ; une nouvelle session utilise les préférences enregistrées." src="docs/assets/films/03-memory.gif" width="820">

Les faits issus des fichiers et des conversations deviennent des mémoires, chacune citant une version de fichier et une phrase.

<details><summary>Ce que montre le film</summary>

Dans le film, des lignes de chat deviennent des mémoires qui citent leur source. Après un déménagement de Berlin à Lisbonne, la mémoire de Berlin reste dans l'historique et les lectures renvoient Lisbonne ; oublier un numéro de téléphone le masque, avec possibilité d'annuler ; une nouvelle session utilise les préférences enregistrées.

</details>

### Compilateur de contexte

<img alt="Film : une tâche a plus de contexte que son budget de 4 000 tokens, et POST /v2/retrieval/context compile un pack de contexte sourcé qui y tient. Sur LoCoMo (réponses par Claude Haiku), 5 510 tokens d'entrée par question au lieu de 31 299 pour toute la conversation, avec 82,92 % d'exactitude contre 86,10 %." src="docs/assets/films/04-context-compiler.gif" width="820">

Un seul appel renvoie un pack sourcé pour une tâche, puisé dans les trois couches, revérifié selon les droits de l'appelant et ajusté à un budget de tokens.

<details><summary>Ce que montre le film</summary>

Dans le film, une tâche a plus de contexte que son budget de 4 000 tokens, et `POST /v2/retrieval/context` compile un pack qui y tient. Les économies de tokens mesurées figurent dans la section [Benchmarks](#benchmarks).

</details>

### Pourquoi tout repose sur les fichiers

<img alt="Film : launch.md est écrit en version 1 et peut être recherché aussitôt ; des faits et des mémoires en sont extraits, chacun citant la version 1. Remplacer « Friday » par « Monday » fait passer la mémoire inchangée à la version 2 et remplace celle qui mentionne « Friday », si bien que la réponse à la question de la date de livraison est « Monday », en citant launch.md en version 2." src="docs/assets/films/05-files-to-memory.gif" width="820">

Mirabase traite les fichiers sources comme l'unique source de vérité et en dérive les versions, les passages de recherche et les mémoires.

<details><summary>Ce que deviennent les mémoires quand un fichier est modifié, supprimé ou purgé</summary>

Lorsque « Friday » devient « Monday » dans `launch.md`, les mémoires qui citent des phrases inchangées passent aussitôt à la nouvelle version ; celles qui dépendent de la phrase modifiée sont réextraites et remplacées en une seule transaction, ou retirées après un délai de grâce (6 heures par défaut) si aucune mise à jour n'arrive. Supprimer un fichier masque ses mémoires, le restaurer les fait réapparaître, et le purger les supprime sauf si une autre source les étaye encore.

</details>

<details><summary>Sous le capot</summary>

- **Un seul processus moteur avec des rôles.** Un unique moteur Node.js (`apps/mirabase-engine`) sert `/v2`, `/mcp` et les tâches en arrière-plan. `MIRABASE_ROLE` sélectionne n'importe quelle combinaison de `ingest` (écritures), `retriever` (lectures) et `worker` (tâches en arrière-plan), ou les trois s'il n'est pas défini.
- **PostgreSQL pour l'état et la file de tâches.** PostgreSQL stocke les fichiers, les versions, les fragments, les mémoires et la file de tâches, avec une sécurité au niveau des lignes entre locataires et sans broker de messages séparé.
- **Originaux et vecteurs.** Les fichiers originaux résident dans un stockage objet ou un dossier local. Les vecteurs denses résident dans un index vectoriel ou, dans le starter, dans PostgreSQL.
- **Des modèles en endpoints HTTP.** Les modèles d'embedding, de reranking et de chat sont des endpoints HTTP optionnels.
- **Vérification avant renvoi.** Les candidats de recherche sont revérifiés dans PostgreSQL pour contrôler les droits de l'appelant et la version courante avant de renvoyer les résultats.

Pour le cycle de vie d'une mémoire de l'écriture à l'oubli, le chemin de requête, l'organisation du dépôt et les guides d'extension, voir [docs/architecture.md](docs/architecture.md) (ou [AGENTS.md](AGENTS.md) pour les agents de code).

</details>

## Partager un Space entre agents

Chaque agent peut avoir sa propre clé et un rôle viewer ou editor, et travaille sur les mêmes fichiers, connaissances et mémoire que les autres.

- **Les mêmes données pour chaque client.** Claude Code, Codex, Cursor et tout autre client MCP se connectent au même Space sur `/mcp` ; les SDK et l'API REST accèdent aux mêmes données.
- **Vérifier avant d'écraser.** Lisez un fichier pour obtenir son `etag` (`mira.files.read` via MCP) et envoyez-le comme `If-Match` (`if_match` dans MCP) lors de l'écriture. Si une autre version a été écrite entre-temps, l'écriture échoue avec `412 precondition_failed` et rien n'est écrasé.
  Le propriétaire d'un Space peut activer `require_if_match_for_agents` : un agent qui écrase un fichier existant sans `If-Match` reçoit alors `428 precondition_required` et est invité à relire puis à réessayer.
- **Voir qui a modifié quoi.** Une nouvelle version enregistre qui l'a écrite : la connexion par laquelle elle est arrivée (une connexion MCP, une délégation ou une clé) et le nom qu'avait alors la clé de cette connexion, par exemple « Claude » ou « Cursor ». Le nom est toujours celui d'une clé, jamais ce qu'un client dit de lui-même ; une personne qui écrit dans une session ou une délégation n'en a donc pas. Une proposition approuvée garde le nom de la connexion qui l'a proposée. Quiconque peut lire le Space voit le nom dans la liste des versions et dans le reçu d'une écriture de fichier (`written_by`), ainsi que dans `mira_history` et `mira_save` via `/mcp/lean` ; les détails de la clé et du client ne sont montrés qu'aux administrateurs du locataire. La lignée et le dossier de source ne l'affichent pas encore. Les versions écrites avant que l'auteur soit enregistré affichent `written_by: null`, « auteur non enregistré ».
  Une écriture de fichier (`PUT` ou `PATCH files`, ou `mira_save`) peut porter un `message` d'une ligne et la version sur laquelle elle s'appuie (`If-Match`, ou `base_version_id`, enregistré mais non imposé) ; une écriture dont la base n'était pas la dernière version est signalée par `stale_base`. Ces écritures enregistrent aussi les lignes ajoutées et supprimées pour les fichiers texte d'au plus 1 Mio ; les téléversements, les restaurations et les écritures d'entrées n'enregistrent aucun nombre de lignes, pas plus qu'une modification trop dispersée pour être comptée.
  Le flux de changements liste les modifications, et l'activité (`mira.activity` via MCP) regroupe les modifications récentes par principal, et non par connexion : des agents connectés en tant que la même personne apparaissent comme cette personne. Les deux acceptent les filtres `actor_id`, `exclude_actor` et `session_id` et affichent le nom d'affichage du principal (`actor_display_name` dans le flux de changements). Sans `session_id`, l'activité compte aussi les écritures refusées avec 412 ou 428 (une borne inférieure).
- **Apporter le contexte dans une session.** Avec le plugin Claude Code, une session démarre avec ce dont Mirabase se souvient et ce qui a changé au cours des trois derniers jours, et sa conversation est enregistrée dans le Space.
  Dans un checkout configuré avec le script `mirabase-team` du plugin, les sessions Claude Code et Codex écrivent aussi une note de passation (tâche, dernière note, fichiers modifiés, changements non commités, points ouverts) quand elles s'arrêtent, se compactent ou se terminent, et la session suivante démarre avec la passation précédente et les passations récentes des autres agents.
  Dans ce checkout, chaque session prend un bail d'édition sur les fichiers qu'elle modifie : par défaut, la première modification d'un fichier qu'une autre session est en train de modifier est arrêtée avant toute écriture, et l'agent est invité à demander à l'utilisateur. Les baux ne s'appliquent qu'aux agents qui exécutent les hooks, pas aux personnes.

<details><summary>Différences entre clients</summary>

`npx @mirabase/mcp install` écrit la configuration pour Claude Code, Codex, Cursor, Windsurf, VS Code, Claude Desktop et DeepSeek Harness (depuis la 0.11.5). Par défaut, les hooks du plugin ne s'exécutent que dans Claude Code. Sans eux, Codex se connecte via MCP et lit une section de `AGENTS.md`, et ses conversations ne sont pas enregistrées. Cursor et les autres clients MCP seuls obtiennent les outils sans hooks, et n'ont donc ni passations ni baux d'édition.

`mirabase-team init` crée un agent par rôle (lead, worker, reviewer, reader), chacun avec sa propre clé et son nom d'affichage ; le worker modifie les fichiers des autres agents au moyen de propositions, et le reader ne fait que lire. `assign --codex` donne les mêmes hooks à un checkout Codex : ses passations et baux d'édition fonctionnent, et ses conversations sont enregistrées dans le Space comme celles de Claude Code. Les commandes se trouvent dans [mirabase/skills](https://github.com/mirabase/skills#several-agents-on-one-project).

</details>

Configuration : [docs/mcp.md](docs/mcp.md#connect-a-client). Règles pour plusieurs agents dans un Space : [docs/api.md](docs/api.md#several-agents-in-one-space).

## Pourquoi Mirabase

Mirabase remplace un service de mémoire, un stockage de fichiers et un pipeline RAG reliés entre eux ([comparatif](https://mirabase.io/compare)).

<details><summary>Cinq raisons de choisir Mirabase</summary>

- **Des fichiers avec historique.** Chaque modification crée une version immuable que vous pouvez lister, comparer et restaurer, avec prise en charge des branches, des snapshots et d'une corbeille. Mirabase analyse le texte, le Markdown, les PDF, les documents Office et les pages web, ainsi que les images et l'audio lorsque vous configurez l'OCR et la transcription.
- **Des mémoires que vous pouvez vérifier et corriger.** Les mémoires extraites des fichiers et des conversations citent la version et la phrase dont elles proviennent, et suivent le fichier quand il change ; les mémoires que vous écrivez directement peuvent porter des sources. Les mémoires tirées des fichiers, textes ou pages web qu'un agent écrit avec un outil MCP commencent comme candidates, hors de la recherche ; une personne disposant de `memory:confirm` les confirme pour la recherche ou les rejette. Quand un fait change (« a déménagé à Lisbonne » après « vit à Berlin »), l'ancienne mémoire reste dans l'historique avec `replaced_by`, et les lectures renvoient d'abord la valeur actuelle. Vous pouvez corriger une mémoire, l'oublier (par défaut, vous pouvez la restaurer sous 30 jours) ou l'effacer définitivement.
- **Une vue pour les personnes et une pour les agents.** Dans la console (Mirabase Cloud, ou `mirabase web` sur votre machine), les personnes parcourent les fichiers et les versions, les mémoires avec leurs sources, et ce qu'un agent reçoit pour une question. Les agents reçoivent un pack de contexte dans la limite d'un budget de tokens ; chaque élément cite une version de fichier et est revérifié selon les droits d'accès de l'appelant. Une File Card indique à un agent ce que contient un fichier avant qu'il le lise. `POST /v2/retrieval/answer` cite les versions de fichiers et renvoie `status: "abstained"` lorsque rien dans les données stockées ne justifie une réponse.
- **Auto-hébergé, avec sauvegarde et export.** Le moteur est sous Apache-2.0 et n'envoie aucune télémétrie d'usage. Exécutez-le sur une machine ou sur votre propre cluster avec la même image. Pour le starter et la pile sur une machine, `./scripts/self-host.sh backup` et `restore` copient chaque volume de données (ajoutez `--starter` pour le starter), donc les mémoires et l'historique des versions sont inclus. Un export de Space regroupe la dernière version de chaque fichier (jusqu'à 10 000 fichiers) dans un tar ; les mémoires, l'historique des versions et les textes et conversations ajoutés via `ingest` n'en font pas partie.
- **Ouvert et modulaire.** Les modèles, les embeddings, le reranker, l'OCR et la transcription sont derrière des ports typés : utilisez n'importe quel endpoint compatible OpenAI ou Ollama, ou ajoutez un plugin. La recherche dense s'exécute dans un index vectoriel, ou dans la base de données principale pour les petits déploiements ; les fichiers vont dans un stockage objet ou sur un disque local ; et les SDK, la CLI et les intégrations de frameworks sont dans ce dépôt. Voir [Étendre Mirabase](docs/architecture.md#extending-mirabase).

</details>

## Benchmarks

Deux mesures sur LoCoMo : avec l'API actuelle, les tokens d'entrée et l'exactitude par rapport à l'envoi de toute la conversation au modèle (le graphique en haut) ; avec l'ancienne API v1, l'exactitude par rapport à MemOS et Mem0 : 82,21 %, 80,76 % et 64,20 %.

<details><summary>Tokens d'entrée</summary>

Par rapport à l'envoi de toute la conversation au modèle, Mirabase utilise 82 % de tokens d'entrée en moins et conserve 96 % de l'exactitude (LoCoMo, réponses par Claude Haiku ; le graphique se trouve en haut de ce README).

| Configuration (LoCoMo, réponses par Claude Haiku) | Exactitude | Tokens d'entrée par question |
| --- | --- | --- |
| Toute la conversation dans le prompt | 86,10 % | 31 299 |
| Contexte Mirabase (niveau approfondi, budget de 4 000 tokens) | 82,92 % | 5 510 |

Les tokens d'entrée comptabilisent l'ensemble du prompt de réponse : instructions, question et contexte. La comparaison des tokens a été exécutée sur l'API `/v2` de ce dépôt (2026-12-02) ; le premier tableau (1 540 questions), sur l'ancienne API v1. LoCoMo ne comporte pas de jeu réservé, et le harnais ainsi que les sorties par question ne sont pas encore dans ce dépôt ([paramètres et réserves](docs/benchmarks.md)).

</details>

<details><summary>Exactitude par rapport à MemOS et Mem0 (ancienne API v1)</summary>

LoCoMo, 1 540 questions :

| Système | Exactitude |
| --- | --- |
| Mirabase (ancienne API v1, exécuté par nos soins) | 82,21 % |
| MemOS | 80,76 % |
| Mem0 | 64,20 % |

Les trois systèmes ont été exécutés dans le même framework d'évaluation (EverOS) avec le même modèle de réponse, gpt-4.1-mini, et ont été jugés par gpt-4o-mini (pour MemOS et Mem0, en faisant la moyenne avec deux autres modèles juges). Paramètres et réserves : [docs/benchmarks.md](docs/benchmarks.md).

</details>

## Déploiement

Pour des données réelles, utilisez la pile sur une seule machine : le moteur avec sa base de données, son index vectoriel et son stockage d'objets, configurés par un script. Si le starter tourne, arrêtez-le d'abord (`docker compose -f compose.quickstart.yml down` dans son répertoire conserve ses données) : les deux utilisent le port 4010. Depuis un clone, ou depuis le répertoire `mirabase` que vous avez déjà (sautez alors la première ligne) :

```bash
git clone --branch v0.11.4 --depth 1 https://github.com/mirabase/mirabase.git && cd mirabase
./scripts/self-host.sh up
./scripts/self-host.sh models
eval "$(./scripts/self-host.sh client-env)"
mirabase web --open
```

1. `./scripts/self-host.sh up` génère les secrets, démarre la pile et enregistre la clé racine. Le premier démarrage télécharge l'image du moteur et un modèle d'embeddings de 610 Mio. Pour un domaine avec HTTPS automatique, mettez `MIRABASE_DOMAIN` dans `.env` avant ce premier `up` (voir Production plus bas).
2. `./scripts/self-host.sh models` configure un modèle pour les mémoires et les réponses : exportez d'abord une clé de fournisseur (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, …) ou lancez Ollama. Il demande avant de modifier quoi que ce soit ; la recherche par le sens fonctionne sans.
3. `eval "$(./scripts/self-host.sh client-env)"` charge l'adresse de l'API et la clé racine dans ce shell, pour la CLI et les SDK. La clé racine peut tout faire : administrez Mirabase depuis ce shell et donnez à chaque agent sa propre clé (voir Production plus bas).
4. `mirabase web --open` sert la console sur `http://127.0.0.1:4011` sur la machine où vous le lancez et l'ouvre dans le navigateur : les fichiers et leurs versions, les mémoires et leurs sources, ce qu'un agent reçoit pour une question, les agents connectés avec leurs Spaces, les clés, les membres et la file de traitement. Installez d'abord la CLI : `brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase` ou `npm install -g @mirabase/cli`. Si le moteur tourne sur un serveur, lancez-le sur votre propre ordinateur avec l'adresse de l'API du serveur et une clé.

Juste pour essayer ? Le starter de [Démarrage rapide](#démarrage-rapide) démarre en une commande, mais il n'est pas fait pour des données réelles. `./scripts/self-host.sh doctor` vérifie à tout moment les prérequis, les conteneurs et les modèles ([Auto-hébergement](docs/self-hosting.md#docker-compose-one-machine)).

<details><summary>Production : domaine avec TLS, clés, sauvegardes et mises à jour</summary>

- **Un domaine avec certificats automatiques :** faites pointer le nom vers cette machine, ouvrez les ports 80 et 443 et mettez `MIRABASE_DOMAIN` dans `.env` avant le premier `up` ; un proxy fourni obtient les certificats ([comment](docs/self-hosting.md#docker-compose-one-machine)).
- **Une clé par agent :** ne donnez jamais la clé racine à un agent ; émettez pour chacun une clé limitée à ses Spaces ([docs/mcp.md](docs/mcp.md#give-the-agent-its-own-key), [Clés](docs/self-hosting.md#keys)).
- **Sauvegardes et mises à jour :** `./scripts/self-host.sh backup` et `restore` ; pour mettre à jour, sauvegardez, mettez à jour le checkout et lancez `docker compose up -d --wait` ([Sauvegardes](docs/self-hosting.md#backups), [Mises à jour](docs/self-hosting.md#upgrading)).
- **Dimensionnement et mise à l'échelle :** [Dimensionnement](docs/self-hosting.md#sizing), [Mise à l'échelle](docs/self-hosting.md#scaling).

</details>

<details><summary>Kubernetes et AWS : comparer les quatre options de déploiement</summary>

Les quatre options utilisent la même image et les mêmes migrations ; elles diffèrent par les pilotes et le nombre de réplicas. Sur une seule machine, `./scripts/self-host.sh up` configure et démarre la pile Docker Compose complète en une commande. Les fichiers Compose, le chart Helm et le modèle AWS démarrent par défaut l'image publiée du moteur ; vous pouvez aussi exécuter une image [construite depuis ce dépôt cloné](docs/self-hosting.md#build-the-image).

| | Starter | Une machine | Kubernetes | AWS |
|---|---|---|---|---|
| Pour | Essai et développement ; pas pour des données réelles | Petite équipe, outil interne | Entreprise dotée d'une équipe plateforme | Équipe souhaitant son propre compte cloud |
| Exécute | Moteur, base de données et un petit modèle d'embeddings ; originaux sur un volume local ; recherche dans la base | Moteur, base de données, index vectoriel, stockage objet, proxy TLS optionnel | Réplicas API et workers ; votre base et votre stockage managés | Services Fargate, base de données managée, stockage objet, répartiteur de charge |
| Démarrage | [Une commande, ou trois depuis un clone](#démarrage-rapide) | [`./scripts/self-host.sh up`](docs/self-hosting.md#docker-compose-one-machine) (ou étape par étape : `init`, `docker compose up -d --wait`, puis `docker compose run --rm -T bootstrap`) | [Deux Secrets, puis `helm install`](docs/self-hosting.md#kubernetes) | [Déployer la pile, puis trois tâches ponctuelles](docs/self-hosting.md#aws) |
| Modèles | Un petit modèle d'embeddings local ; le modèle de réponse que vous choisissez avec `./scripts/setup-models.sh` | Un petit modèle d'embeddings local ; un modèle de chat que vous ajoutez avec `./scripts/self-host.sh models` | Les endpoints que vous indiquez dans `config` ; recherche par mots en attendant | Les endpoints que vous indiquez en paramètres de la pile ; recherche par mots en attendant |
| Limites | Un processus ; recherche dense jusqu'à environ 50 000 fragments par périmètre de recherche, recherche textuelle uniquement au-delà | Une machine ; ajoutez des processus workers | L'API et les workers passent à l'échelle indépendamment | Identique à Kubernetes avec `VectorIndexUrl` ; sans cela, la limite de recherche dense du starter s'applique (environ 50 000 fragments par périmètre) |
| Guide | [Starter](docs/self-hosting.md#starter) | [Docker Compose](docs/self-hosting.md#docker-compose-one-machine) | [Kubernetes](docs/self-hosting.md#kubernetes) | [AWS](docs/self-hosting.md#aws) |

</details>

<details><summary>Plateformes prises en charge</summary>

| Plateforme | Starter et Compose | État |
|---|---|---|
| macOS, Apple Silicon, Docker Desktop | Oui | Exécuté par les mainteneurs (starter et Compose) |
| Linux x86-64 | Oui | Exécuté par le job CI quickstart à chaque modification |
| Linux arm64 | Oui | Image construite pour arm64 ; non testée de bout en bout |
| Windows 11 avec WSL 2 et Docker Desktop | Devrait fonctionner | Non testé. La CLI tourne dans WSL 2 ; elle n'a pas encore de build Windows natif ([docs/sdks.md](docs/sdks.md#cli)) |
| Windows 11 avec PowerShell et Docker Desktop (starter uniquement) | Devrait fonctionner | Un rapport externe pour le starter ; ni exécuté par les mainteneurs ni en CI |
| Kubernetes 1.28 ou ultérieur | Chart Helm | Généré et validé en CI ; la CI l'installe sur un cluster kind avec `values-minimal.yaml` uniquement |

</details>

## Mirabase Cloud

Mirabase Cloud exécute le même moteur et la même API en tant que service hébergé sur [mirabase.io](https://mirabase.io). Connectez-vous sur [console.mirabase.io](https://console.mirabase.io) avec GitHub ou avec un code reçu par e-mail, et créez une clé API ; l'API se trouve à l'adresse `https://api.mirabase.io`, et les clients MCP se connectent à `https://api.mirabase.io/mcp`.

<details><summary>Adresse par défaut, télémétrie et migration des données</summary>

- Les SDK, la CLI et l'installateur MCP se connectent à `https://api.mirabase.io` sauf si vous indiquez une autre adresse.
- Le moteur n'envoie aucune télémétrie d'utilisation. Un déploiement auto-hébergé n'est pas une version d'essai : il n'a aucun quota de stockage ni d'écritures mensuelles, sauf si vous en fixez un. Le document [docs/editions.md](docs/editions.md) détaille les différences entre l'auto-hébergement et le service hébergé.
- Le code passe de l'un à l'autre sans changement. Les données ne passent que sous forme de fichiers, par un export et un import de Space ([ce qui est transféré](docs/editions.md#moving-data-between-deployments) ; [ce qui n'est pas encore testé](#ce-qui-manque-encore)).

</details>

## Intégrations

MCP pour les agents de code, des SDK TypeScript, Python et Go, une CLI et des adaptateurs pour les frameworks d'agents en TypeScript et Python.

<details><summary>Clients, SDK, frameworks et exemples</summary>

| Catégorie | Inclus |
|---|---|
| Clients d'agents | Serveur MCP sur `/mcp` ; configurations et installateur pour Claude Code, Codex, Cursor, Windsurf, VS Code, Claude Desktop et DeepSeek Harness (depuis la 0.11.5) ([integrations/mcp](integrations/mcp/)) ; plugin d'agent avec skills et hooks ([mirabase/skills](https://github.com/mirabase/skills)) |
| SDK | TypeScript (`@mirabase/sdk`), Python (`mirabase`), Go et une CLI Go qui monte et synchronise un Space ([docs/sdks.md](docs/sdks.md#cli)) |
| Frameworks TypeScript | Vercel AI SDK, LangChain.js, LangGraph.js, OpenAI Agents SDK, Mastra |
| Frameworks Python | LangChain, LangGraph, LlamaIndex, OpenAI Agents SDK, CrewAI, Google ADK |
| Exemples | Discussion avec vos fichiers, revue de branche, mémoire par utilisateur, assistant de recherche, mémoire pour un agent de code ([exemples](examples/README.md)) |

Voir [docs/sdks.md](docs/sdks.md) pour compiler les SDK et la CLI depuis ce dépôt cloné, et [integrations/README.md](integrations/README.md) pour les adaptateurs de frameworks.

</details>

<details><summary>Installer la CLI</summary>

La CLI `mirabase` monte et synchronise un Space, et `mirabase web` sert la console sur votre machine ([docs/sdks.md](docs/sdks.md#cli)). `mirabase sync` et un montage écrivent dans une branche ; les modifications apparaissent dans main et dans la recherche sur main une fois cette branche fusionnée avec `mirabase branch merge`. Sous macOS et Linux, installez la CLI avec Homebrew ou npm :

```bash
brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase
npm install -g @mirabase/cli
```

Vous pouvez aussi télécharger l'archive correspondant à votre plateforme depuis la [page des versions sur GitHub](https://github.com/mirabase/mirabase/releases).

</details>

## Étendre Mirabase

Étendez Mirabase par l'API, le serveur MCP, les skills, le flux de changements et les webhooks, ou un plugin : fournisseur de modèles, analyseur de fichiers ou hook de traitement. Pour travailler sur le code lui-même, ou ajouter une skill, un fournisseur de modèles, un outil MCP, un analyseur de fichiers ou un hook de traitement, commencez par [docs/develop.md](docs/develop.md).

<details><summary>Points d'extension et recettes</summary>

Mirabase peut être étendu par l'API HTTP (`/v2`, décrite par `GET /v2/openapi.yaml` et, pour les agents, par `GET /llms.txt`), le serveur MCP (`/mcp`, avec des jeux d'outils et une surface réduite sur `/mcp/lean`), des skills stockées dans un Space, le plugin Claude Code ([mirabase/skills](https://github.com/mirabase/skills), configuration dans [docs/mcp.md](docs/mcp.md#claude-code)), le flux de changements et les webhooks, ainsi que des plugins de fournisseurs de modèles ([docs/providers.md](docs/providers.md)), d'analyseurs de fichiers et de hooks de traitement. [docs/architecture.md](docs/architecture.md#extending-mirabase) donne les recettes et indique ce qui n'est pas encore extensible.

</details>

## Ce qui manque encore

Ce qui manque ou n'est pas encore testé, pour que vous puissiez en tenir compte.

<details><summary>Ce qui manque aujourd'hui</summary>

- **La console des déploiements auto-hébergés est récente.** `mirabase web` sert sur votre machine la console de Mirabase Cloud, avec les agents connectés, les clés d'API, l'accès aux Spaces, les membres et les revues, sans connexion ni facturation ([la console](docs/sdks.md#the-console)). La CLI publiée la contient, qu'elle soit installée avec Homebrew, avec npm ou depuis une archive de la version. Un binaire compilé depuis les sources sans le paquet de la console (un simple `go build` ou `go install`) sert à la place un tableau de bord plus réduit.
- **Pas de commande de sauvegarde pour Kubernetes et AWS.** `./scripts/self-host.sh backup`, `restore` et `doctor` couvrent le starter et la pile sur une machine ; sur Kubernetes et AWS, sauvegardez avec les instantanés de votre fournisseur ([auto-hébergement](docs/self-hosting.md#backups)).
- **Cibles de déploiement non testées.** La CI installe le chart Helm sur un cluster kind avec `values-minimal.yaml` uniquement ; les autres valeurs, comme la configuration par défaut avec stockage objet et index vectoriel, n'ont pas encore été exécutées sur un cluster. Pour Windows, il n'existe qu'un rapport externe sur le starter ; ni les mainteneurs ni la CI ne l'exécutent.
- **Les benchmarks publiés sont des mesures antérieures.** Les chiffres figurant dans [docs/benchmarks.md](docs/benchmarks.md) ne respectent pas encore toutes les règles de [docs/measuring.md](docs/measuring.md) : les exécutions LoCoMo ne comportent pas de jeu réservé, et le harnais d'évaluation ainsi que les sorties par question ne sont pas encore dans ce dépôt. De nouvelles exécutions suivant ces règles les remplaceront.
- **Entre déploiements, seuls les fichiers sont transférés.** L'export d'un Space contient chaque fichier à son chemin, dans sa dernière version ; les mémoires, les textes et conversations ajoutés par `ingest` et l'historique des versions restent sur place, entre Mirabase Cloud et un moteur auto-hébergé comme entre deux déploiements auto-hébergés. Un transfert entre Mirabase Cloud et un moteur auto-hébergé n'a pas encore été testé de bout en bout ([docs/editions.md](docs/editions.md#moving-data-between-deployments)).
- **L'API est en pré-1.0** et peut changer entre versions mineures ([docs/versioning.md](docs/versioning.md)).

</details>

## Feuille de route et demandes de fonctionnalités

La [vue d'ensemble technique](https://mirabase.io/roadmap/overview) associe à chaque composant son code, son guide et ce qui est prévu pour lui. Dites-nous ce que nous devrions construire ensuite. La feuille de route publique sur [mirabase.io/roadmap](https://mirabase.io/roadmap) montre ce qui est en cours et ce qui est prévu ; le vote y ouvrira bientôt. D'ici là, soutenez une idée ou proposez-en une dans [Discussions > Ideas](https://github.com/mirabase/mirabase/discussions/categories/ideas). Les orientations déjà décidées sont dans [docs/roadmap.md](docs/roadmap.md).

<details><summary>Demander une fonctionnalité ou proposer un changement</summary>

- **Demander une fonctionnalité :** ouvrez une [demande de fonctionnalité](https://github.com/mirabase/mirabase/issues/new?template=feature_request.yml). Décrivez d'abord le problème que vous cherchez à résoudre, puis ce que vous aimeriez que Mirabase fasse.
- **Encore une question ouverte ?** Lancez une discussion dans [Ideas](https://github.com/mirabase/mirabase/discussions/categories/ideas).
- Les changements de l'API publique ou du modèle de données passent par le processus `rfc` décrit dans [GOVERNANCE.md](GOVERNANCE.md).

</details>

## Contribuer

Les pull requests sont les bienvenues : commencez par [CONTRIBUTING.md](CONTRIBUTING.md).

<details><summary>Comment les contributions sont revues, et par où commencer</summary>

Les pull requests sont les bienvenues. Pour l'instant, une pull request approuvée est appliquée par un mainteneur puis fermée avec le label `landed`, et vous êtes crédité comme co-auteur ([pourquoi](CONTRIBUTING.md#how-approved-pull-requests-reach-main-for-now)). Consultez [CONTRIBUTING.md](CONTRIBUTING.md) pour savoir [où l'aide est la plus utile](CONTRIBUTING.md#where-help-is-most-wanted), ce que nous n'acceptons pas, la configuration, les tests à exécuter et le processus de revue ; [triage.md](docs/community/triage.md) indique sous quel délai les issues et les pull requests reçoivent une réponse. Si vous utilisez Claude Code ou Codex, il lit [AGENTS.md](AGENTS.md) : indiquez-lui ce que vous voulez développer, et il partira de l'organisation, des commandes et des règles de ce dépôt.

</details>

## Communauté

- Questions, idées et retours d'expérience : [Discussions](https://github.com/mirabase/mirabase/discussions)
- Bugs et demandes de fonctionnalités : [Issues](https://github.com/mirabase/mirabase/issues)
- Signalements de sécurité : [SECURITY.md](SECURITY.md), jamais dans une issue publique ; ce que le contenu stocké peut faire à un agent : [docs/security-model.md](docs/security-model.md)
- Jetons de design, composants et guide de style de mirabase.io et de la console : [mirabase/design-system](https://github.com/mirabase/design-system)
- Contribuer : [CONTRIBUTING.md](CONTRIBUTING.md) · [Code de conduite](CODE_OF_CONDUCT.md) · [Gouvernance](GOVERNANCE.md)
- Si Mirabase vous est utile, ajoutez une étoile au dépôt : cela aide d'autres personnes à le trouver

<a href="https://star-history.com/#mirabase/mirabase&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=mirabase/mirabase&type=Date&theme=dark">
    <img alt="Historique des étoiles de mirabase/mirabase : étoiles GitHub au fil du temps" src="https://api.star-history.com/svg?repos=mirabase/mirabase&type=Date" width="600">
  </picture>
</a>

## Licence

[Apache License 2.0](LICENSE). Voir aussi [NOTICE](NOTICE). La licence ne couvre pas le nom ni le logo Mirabase : voir [TRADEMARKS.md](TRADEMARKS.md).
