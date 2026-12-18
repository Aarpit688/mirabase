<p align="center"><img src="docs/assets/brand/mirabase-banner-dark.webp" alt="Mirabase" width="600"></p>

<p align="center"><img alt="El grafo de memorias de la consola de Mirabase: primero el mapa completo; luego el puntero pasa a la memoria 'The Tern launch is on March 18.' y se iluminan sus tres archivos fuente, la vista se amplía en torno a esa memoria, se abre su tarjeta con esas fuentes y la vista se aleja de nuevo hasta el mapa completo." src="docs/assets/films/console-graph.gif" width="820"></p>
<p align="center"><sub>El grafo de memorias en la consola local (<code>mirabase web</code>), con datos de ejemplo de un equipo inventado.</sub></p>

<!-- badges:start -->
<p align="center">
  <a href="https://github.com/mirabase/mirabase/releases/latest"><img src="https://img.shields.io/github/v/release/mirabase/mirabase" alt="Última versión"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/ci.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/codeql.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/codeql.yml/badge.svg?branch=main" alt="CodeQL · main"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/mirabase/mirabase"><img src="https://api.scorecard.dev/projects/github.com/mirabase/mirabase/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="Apache-2.0"></a>
  <a href="https://github.com/mirabase/mirabase"><img src="https://img.shields.io/github/stars/mirabase/mirabase" alt="GitHub stars"></a>
</p>

<details><summary>Paquetes, conexión de agentes, estado de las compilaciones y comunidad</summary>

<p align="center">
  <strong>CLI, SDK y API</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/cli"><img src="https://img.shields.io/npm/v/@mirabase/cli?label=npm%20CLI" alt="npm @mirabase/cli"></a>
  <a href="https://github.com/mirabase/homebrew-tap"><img src="https://img.shields.io/badge/Homebrew-CLI-FBB040.svg" alt="Homebrew mirabase/tap/mirabase"></a>
  <a href="https://www.npmjs.com/package/@mirabase/sdk"><img src="https://img.shields.io/npm/v/@mirabase/sdk?label=npm%20SDK" alt="npm @mirabase/sdk"></a>
  <a href="https://pypi.org/project/mirabase/"><img src="https://img.shields.io/pypi/v/mirabase?label=PyPI%20SDK" alt="PyPI mirabase"></a>
  <a href="https://pkg.go.dev/github.com/mirabase/mirabase/sdk-go"><img src="https://pkg.go.dev/badge/github.com/mirabase/mirabase/sdk-go.svg" alt="Go SDK · pkg.go.dev"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/schema/tsp-output/developer/openapi.public.yaml"><img src="https://img.shields.io/badge/OpenAPI-3.1-6BA539.svg" alt="OpenAPI 3.1"></a>
</p>

<p align="center">
  <strong>Descargas de paquetes e imágenes</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/cli"><img src="https://img.shields.io/npm/dm/@mirabase/cli?label=npm%20CLI" alt="npm @mirabase/cli downloads per month"></a>
  <a href="https://www.npmjs.com/package/@mirabase/sdk"><img src="https://img.shields.io/npm/dm/@mirabase/sdk?label=npm%20SDK" alt="npm @mirabase/sdk downloads per month"></a>
  <a href="https://pypi.org/project/mirabase/"><img src="https://img.shields.io/pypi/dm/mirabase?label=PyPI%20SDK" alt="PyPI mirabase downloads per month"></a>
  <a href="https://github.com/mirabase/mirabase/releases"><img src="https://img.shields.io/github/downloads/mirabase/mirabase/total?label=GitHub%20releases" alt="GitHub release asset downloads"></a>
  <a href="https://hub.docker.com/r/mirabase/mirabase-engine"><img src="https://img.shields.io/docker/pulls/mirabase/mirabase-engine?label=Docker%20Hub" alt="Docker Hub pulls · mirabase/mirabase-engine"></a>
</p>

<p align="center">
  <strong>Despliegue y verificación de versiones</strong><br>
  <a href="https://github.com/mirabase/mirabase/pkgs/container/mirabase-engine"><img src="https://img.shields.io/badge/GHCR-engine-2563EB.svg" alt="ghcr.io/mirabase/mirabase-engine"></a>
  <a href="https://github.com/mirabase/mirabase/pkgs/container/charts%2Fmirabase"><img src="https://img.shields.io/badge/Helm-OCI%20chart-0F1689.svg" alt="oci://ghcr.io/mirabase/charts/mirabase"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/docs/self-hosting.md#verify-a-release"><img src="https://img.shields.io/badge/Sigstore-verify-246BCE.svg" alt="Verificar las firmas de la versión"></a>
  <a href="https://www.npmjs.com/package/@mirabase/migrate"><img src="https://img.shields.io/npm/v/@mirabase/migrate?label=npm%20migrate" alt="npm @mirabase/migrate"></a>
</p>

<p align="center">
  <strong>Integraciones de TypeScript en npm</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/langchain"><img src="https://img.shields.io/npm/v/@mirabase/langchain?label=LangChain" alt="npm @mirabase/langchain"></a>
  <a href="https://www.npmjs.com/package/@mirabase/langgraph"><img src="https://img.shields.io/npm/v/@mirabase/langgraph?label=LangGraph" alt="npm @mirabase/langgraph"></a>
  <a href="https://www.npmjs.com/package/@mirabase/mastra"><img src="https://img.shields.io/npm/v/@mirabase/mastra?label=Mastra" alt="npm @mirabase/mastra"></a>
  <a href="https://www.npmjs.com/package/@mirabase/openai-agents"><img src="https://img.shields.io/npm/v/@mirabase/openai-agents?label=OpenAI%20Agents" alt="npm @mirabase/openai-agents"></a>
  <a href="https://www.npmjs.com/package/@mirabase/vercel-ai"><img src="https://img.shields.io/npm/v/@mirabase/vercel-ai?label=Vercel%20AI%20SDK" alt="npm @mirabase/vercel-ai"></a>
</p>

<p align="center">
  <strong>Integraciones de Python en PyPI</strong><br>
  <a href="https://pypi.org/project/mirabase-langchain/"><img src="https://img.shields.io/pypi/v/mirabase-langchain?label=LangChain" alt="PyPI mirabase-langchain"></a>
  <a href="https://pypi.org/project/mirabase-langgraph/"><img src="https://img.shields.io/pypi/v/mirabase-langgraph?label=LangGraph" alt="PyPI mirabase-langgraph"></a>
  <a href="https://pypi.org/project/mirabase-crewai/"><img src="https://img.shields.io/pypi/v/mirabase-crewai?label=CrewAI" alt="PyPI mirabase-crewai"></a>
  <a href="https://pypi.org/project/mirabase-llamaindex/"><img src="https://img.shields.io/pypi/v/mirabase-llamaindex?label=LlamaIndex" alt="PyPI mirabase-llamaindex"></a>
  <a href="https://pypi.org/project/mirabase-openai-agents/"><img src="https://img.shields.io/pypi/v/mirabase-openai-agents?label=OpenAI%20Agents" alt="PyPI mirabase-openai-agents"></a>
</p>

<p align="center">
  <strong>Servidores MCP y herramientas para agentes</strong><br>
  <a href="https://www.npmjs.com/package/@mirabase/mcp"><img src="https://img.shields.io/npm/v/@mirabase/mcp?label=npm%20MCP" alt="npm @mirabase/mcp"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/server.json"><img src="https://img.shields.io/badge/MCP-server.json-30363D.svg" alt="MCP · io.github.mirabase/mirabase"></a>
  <a href="https://github.com/mirabase/skills"><img src="https://img.shields.io/badge/agent%20skills-mirabase%2Fskills-111111.svg" alt="Agent skills: mirabase/skills"></a>
  <a href="https://glama.ai/mcp/servers/mirabase/mirabase"><img src="https://glama.ai/mcp/servers/mirabase/mirabase/badges/score.svg" alt="Mirabase MCP server – quality and maintenance score on Glama"></a>
  <a href="https://mcptry.com/servers/io.github.mirabase/mirabase"><img src="https://mcptry.com/badge/io.github.mirabase/mirabase" alt="mcptry"></a>
  <a href="https://www.tensorblock.co/mcp/servers/github-mirabase-mirabase-9d96dd51"><img src="https://mcp-index.tensorblock.co/v1/servers/github-mirabase-mirabase-9d96dd51/badge.svg" alt="TensorBlock MCP Index"></a>
</p>

<p align="center">
  <strong>Conectar con Mirabase Cloud</strong><br>
  <a href="https://cursor.com/en/install-mcp?name=mirabase&amp;config=eyJ1cmwiOiJodHRwczovL2FwaS5taXJhYmFzZS5pby9tY3AifQ=="><img src="https://cursor.com/deeplink/mcp-install-dark.svg" alt="Añadir Mirabase a Cursor"></a>
  <a href="https://insiders.vscode.dev/redirect/mcp/install?name=mirabase&amp;config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A//api.mirabase.io/mcp%22%7D"><img src="https://img.shields.io/badge/VS_Code-Install_MCP_server-0098FF?logo=visualstudiocode&amp;logoColor=white" alt="Instalar Mirabase en VS Code"></a>
</p>

<p align="center">
  <strong>Compilaciones y contribuciones</strong><br>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/image-cold-build.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/image-cold-build.yml/badge.svg?branch=main" alt="Image cold build · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/helm-kind.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/helm-kind.yml/badge.svg?branch=main" alt="Helm chart on kind · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/homebrew-verify.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/homebrew-verify.yml/badge.svg?branch=main" alt="Homebrew · main"></a>
  <a href="https://github.com/mirabase/mirabase/actions/workflows/dco.yml"><img src="https://github.com/mirabase/mirabase/actions/workflows/dco.yml/badge.svg?event=pull_request" alt="DCO · pull requests"></a>
  <a href="https://github.com/mirabase/mirabase/blob/main/CONTRIBUTING.md#commits"><img src="https://img.shields.io/badge/DCO-git%20commit%20--s-238636.svg" alt="Developer Certificate of Origin · git commit -s"></a>
</p>

<p align="center">
  <strong>Comunidad</strong><br>
  <a href="https://github.com/mirabase/mirabase/graphs/contributors"><img src="https://img.shields.io/github/contributors/mirabase/mirabase" alt="Colaboradores"></a>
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

<p align="center"><a href="https://mirabase.io/es">Sitio web</a> · <a href="https://mirabase.io/developers">Documentación</a> · <a href="https://mirabase.io/roadmap">Hoja de ruta</a> · <a href="https://mirabase.io/roadmap/overview">Visión general de ingeniería</a></p>

**Mirabase es todo lo que necesitas para dar mejor contexto a tus agentes: un único motor de código abierto para archivos versionados, una base de conocimiento, memoria a largo plazo y el Context Compiler.**

**El problema: la fragmentación del contexto.** El contexto de un agente está disperso entre archivos, conocimiento y memoria, y entre los agentes que comparten el trabajo; cada parte se guarda en su propio almacén y se va desactualizando. Mirabase gestiona el contexto en un solo lugar, fuera de los agentes: archivos, conocimiento y memoria se construyen sobre los mismos datos, y Claude Code, Codex y cualquier otro cliente MCP leen y escriben en el mismo Space. Cuando cambias de agente o pasas el trabajo a otro, el siguiente empieza con los mismos archivos, conocimiento y memoria.

- **Archivos versionados.** Los agentes escriben archivos y conversaciones mediante REST o MCP; cada cambio es una versión que puedes comparar y revertir.
- **Conocimiento extraído.** Cada versión se analiza e indexa, así que la búsqueda por significado funciona desde el principio.
- **Memoria con procedencia.** Las memorias extraídas de archivos y conversaciones citan la versión y la frase de las que proceden, y siguen al archivo cuando cambia. Las memorias que escribes directamente pueden llevar fuentes.
- **Compilador de contexto.** Una sola llamada devuelve, dentro de un presupuesto de tokens, los pasajes y las memorias que necesita una tarea, con sus fuentes: en una prueba de LoCoMo, un 82 % menos de tokens de entrada que la conversación completa, con el 96 % de su exactitud ([Benchmarks](#benchmarks)).

<img alt="Vídeo: entre 'Memory and' y 'for agents.' aparece una palabra en azul que pasa por files, versions, branches, permissions, Spaces y knowledge, hasta quedarse en more. Después, el diagrama de arquitectura se ilumina parte por parte bajo cuatro títulos: Files first (Archivos versionados), Indexed history (Conocimiento extraído), Cited memory (Memoria con procedencia) y Compiled to fit (Compilador de contexto). Una flecha de vuelta a 'Your agent or app' indica que el compilador devuelve un paquete de contexto por tarea dentro de un presupuesto de tokens, con cada elemento citado. Termina con 'Optimal context for your agents.' y mirabase.io." src="docs/assets/films/00-layers-compiler.gif" width="820">

## Inicio rápido

Elige dónde se ejecuta Mirabase y luego conecta tu agente o tu código.

**¿Vienes de Mem0, Zep, Letta o Hindsight?** [Trae tus datos con un solo comando](#migrate).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/quickstart-flow-es-dark.svg">
  <img alt="¿Dónde se ejecuta Mirabase? En tu máquina (Docker) → Entorno inicial local: Deja que Claude Code o Codex lo configure por ti / Ejecuta el instalador → Configura un modelo para memorias y respuestas (clave de proveedor u Ollama) → Conecta un agente por MCP o usa el SDK, la CLI o la API REST. Sin servidor propio → Mirabase Cloud: Inicia sesión en console.mirabase.io y crea una clave de API → Conecta un agente por MCP o usa el SDK, la CLI o la API REST." src="docs/assets/quickstart-flow-es-light.svg" width="560">
</picture>

| | Autoalojado | Mirabase Cloud |
| --- | --- | --- |
| Cómo empezar | [Deja que tu agente lo configure](#deja-que-tu-agente-lo-configure) o [ejecuta el instalador](#ejecuta-el-instalador) | [Inicia sesión con GitHub o con tu correo](https://console.mirabase.io) y crea una clave de API ([detalles](#usa-mirabase-cloud)) |
| Requisitos | Docker con 6 GiB de memoria y 12 GB de disco libre | Una cuenta de GitHub o una dirección de correo |
| Modelos | La búsqueda funciona desde el principio. Las memorias y las respuestas necesitan un modelo que configuras tú: una clave de proveedor u Ollama | Incluidos |
| Dirección de la API | `http://127.0.0.1:4010` | `https://api.mirabase.io` |
| Ideal para | Probar Mirabase en tu máquina; para datos reales, consulta [Despliegue](#despliegue) | Usar Mirabase sin ejecutar un servidor |

### Deja que tu agente lo configure

Abre tu agente de programación en un directorio vacío y pega este prompt. Sirve cualquier agente que pueda ejecutar comandos de shell: Claude Code, Codex, Cursor, Gemini CLI y otros.

```text
Ejecuta git clone --branch v0.11.4 --depth 1 https://github.com/mirabase/mirabase.git,
entra en el nuevo directorio mirabase y lee
AGENTS.md. Configura Mirabase en esta máquina tal como describe su sección
"If you were asked to set Mirabase up for someone": comprueba los requisitos previos,
inicia el stack del entorno inicial con Docker Compose, ejecuta la demo y carga la URL y
la clave de la API.
Después pregúntame qué cliente MCP uso y si el agente solo puede leer o también escribir.
Siguiendo docs/mcp.md, crea una clave de API dedicada con ese acceso para el Space
predeterminado (default) y conecta mi cliente al servidor MCP local con ella. Instala
también las skills oficiales de mirabase/skills para ese cliente, salvo que te pida solo
las herramientas; con una clave de solo lectura, desactiva el guardado de conversaciones.
Después comprueba que el cliente lista el servidor.
Nunca pongas la clave raíz en la configuración de un cliente ni imprimas claves completas.
Explica cada paso; si un comando falla, detente y explica por qué.
```

El agente crea una clave independiente y limitada para tu cliente MCP. El cliente muestra Mirabase solo después de reiniciarse: ciérralo y vuelve a abrirlo, o inicia una sesión nueva.

<a id="migrate"></a>
### ¿Vienes de Mem0, Zep, Letta o Hindsight?

Trae tus datos contigo. Un solo comando lee la exportación que tienes en disco y muestra exactamente qué se importará; añade `--apply` para escribirlo. Nunca llama al otro servicio, no necesita sus credenciales y puede ejecutarse de nuevo sin escribir nada dos veces.

```bash
npx @mirabase/migrate mem0 memories.json           # todas las memorias, bajo su usuario o agente
npx @mirabase/migrate zep thread.json edges.json   # conversaciones con sus fechas y los hechos que siguen vigentes
npx @mirabase/migrate letta agent.af               # bloques de memoria como archivos, la conversación, pasajes de archivo
npx @mirabase/migrate hindsight bank.zip           # el texto original de cada documento, bajo su banco
```

En Mirabase tus datos son más que una lista de memorias. Los documentos y las conversaciones se convierten en archivos versionados, y cada memoria extraída de ellos cita la versión del archivo y la frase de la que procede, y sigue al archivo cuando cambia. Requiere Node.js 22 o posterior; el importador de Hindsight llega con la próxima versión. Consulta [qué se conserva de cada origen y cómo reanudar una importación](integrations/migrate/) o la [documentación](https://mirabase.io/developers/integrations).

### Ejecuta el instalador

```bash
curl -fsSL https://raw.githubusercontent.com/mirabase/mirabase/main/scripts/install.sh | sh
```

El instalador descarga la última versión en `./mirabase`, obtiene la imagen publicada del motor e inicia el entorno inicial: el motor, la base de datos y un pequeño modelo de embeddings. No usa `sudo`. Cuando encuentra una clave de proveedor u Ollama, pregunta qué modelo usar; en caso contrario, no elige ninguno. Para leer el script antes de ejecutarlo, abre [`scripts/install.sh`](scripts/install.sh).

Al terminar imprime las líneas que hay que ejecutar después. Cargan la URL y la clave de la API en tu shell y, a continuación, ejecutan la demo (una escritura, una edición, el diff y una búsqueda):

```bash
cd mirabase
eval "$(docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env)"
docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js demo
```

El primer inicio descarga la imagen del motor (unos 600 MB: un minuto con una conexión rápida, más con una lenta) y, una sola vez, un pequeño modelo de embeddings (610 MiB), de modo que la búsqueda ordena por significado sin ninguna clave. Los inicios posteriores tardan segundos. Antes de descargar nada, el instalador comprueba Docker, el puerto y el disco libre; si el arranque falla, ejecuta `./scripts/self-host.sh doctor --starter`, que indica la causa y la solución. Vuelve a ejecutar el instalador después de corregirlo: lo descargado se conserva.

La imagen del motor también está en Docker Hub: [`mirabase/mirabase-engine`](https://hub.docker.com/r/mirabase/mirabase-engine), pero solo para las versiones cuyas notas dicen "Also on Docker Hub", así que puede ir una versión por detrás de ghcr.io. Para iniciar el starter con la versión más reciente de allí, ejecuta lo siguiente en el directorio `mirabase`:

```bash
echo 'MIRABASE_IMAGE=docker.io/mirabase/mirabase-engine:0.11.4' >> .env
docker compose -f compose.quickstart.yml up -d --wait
```

Después conecta un agente y abre la consola, desde el directorio `mirabase`:

```bash
./scripts/self-host.sh agent --starter     # la clave propia del agente para un Space y las líneas MCP para tu cliente
./scripts/self-host.sh console --starter   # la consola en el navegador (necesita la CLI, abajo)
```

`agent` guarda la clave en `~/.config/mirabase/agent.env`, legible solo por ti, y nunca la muestra. `--read-only` emite una clave que solo lee, `--space ext:<repositorio>` da al agente un Space propio y `--name` conecta otro agente. La consola muestra cada agente con su Space y su clave.

> [!IMPORTANT]
> **No se elige ningún modelo de lenguaje por ti.** El entorno inicial (lo configure tu agente o el instalador) almacena y versiona archivos y los busca por significado con su pequeño modelo de embeddings local. Las respuestas devuelven `503 answer_not_configured`, y no se extraen memorias, hasta que exportes una clave de proveedor o inicies Ollama y después ejecutes `./scripts/setup-models.sh` (**Configurar un modelo para memorias y respuestas**, más abajo).
>
> **El entorno inicial sirve para probar Mirabase, no para datos reales.** Las contraseñas de la base de datos son fijas y usa HTTP sin cifrar: mantenlo en `127.0.0.1` y, para datos reales, usa el [stack de una sola máquina](docs/self-hosting.md#docker-compose-one-machine). `MIRABASE_API_KEY` de la línea `env` es la clave raíz: nunca se la des a un agente y no inicies agentes de programación desde ese shell.

### Ejecútalo en un solo contenedor

Para probar Mirabase con un solo comando, la imagen [`mirabase/mirabase`](https://hub.docker.com/r/mirabase/mirabase) ejecuta el motor, PostgreSQL y un pequeño modelo de embeddings en un único contenedor:

```bash
docker run -d --name mirabase -p 127.0.0.1:4010:4010 -v mirabase-data:/var/lib/mirabase mirabase/mirabase:0.11.3
docker logs -f mirabase                                               # espera a "Mirabase is ready" y pulsa Ctrl-C
docker exec mirabase node /app/dist/starter/main.js demo
eval "$(docker exec mirabase /opt/mirabase/all-in-one/start.sh env)"  # carga la URL y la clave de la API
```

`0.11.3` es la imagen todo en uno más reciente en Docker Hub: la versión 0.11.4 salió sin una. Una versión que publica la imagen lo indica en sus notas («All-in-one image»), y esta línea pasa entonces a esa versión.

El primer inicio descarga el modelo de embeddings (610 MiB) en el volumen. La demo escribe y edita `/demo/launch.md`; en el paso 4 aparecen la versión editada y «We ship the Quokka release on Monday.». No hay ningún modelo de lenguaje conectado, por lo que se omiten los pasos de memorias y respuestas y esas funciones permanecen desactivadas hasta que configures uno: [pasa la configuración del modelo en `docker run`](docs/self-hosting.md#the-all-in-one-image) y reutiliza el mismo volumen. La indicación de `setup-models.sh` al final de la demo de 0.11.3 es solo para Compose. Esta imagen sirve para probar Mirabase: para datos reales, usa tu propio servicio de embeddings y modelo de lenguaje, y ejecuta la base de datos por separado ([Despliegue](#despliegue)).

Detén el contenedor con `docker stop -t 90 mirabase`. Un apagado limpio puede tardar unos 30 segundos; con los 10 segundos que Docker usa por defecto, el contenedor se mata (código de salida 137) y PostgreSQL recupera la base de datos desde su registro en el siguiente inicio. `--stop-timeout 90` en `docker run` fija la misma espera para cada `docker stop`. El volumen de datos se conserva.

### Usa Mirabase Cloud

[Mirabase Cloud](https://mirabase.io/?utm_source=github&utm_medium=readme&utm_campaign=oss) ofrece el mismo motor y la misma API como servicio alojado. Inicia sesión en [console.mirabase.io](https://console.mirabase.io) con GitHub o con un código enviado a tu correo, y crea una clave de API. Los clientes MCP se conectan a `https://api.mirabase.io/mcp`; consulta [Mirabase Cloud](#mirabase-cloud).

### Conecta tu agente o tu código

Los clientes funcionan con un motor autoalojado y con Mirabase Cloud. Se conectan a Mirabase Cloud salvo que les des la dirección de tu motor:

| Cliente | Comando | Requisitos |
| --- | --- | --- |
| MCP en tus agentes de programación | `npx @mirabase/mcp install` | Node.js 22 o superior. Para Mirabase Cloud, el instalador pregunta si los agentes inician sesión con OAuth o usan una clave de API; para tu propio motor, una clave de API y `--api-url` ([detalles](docs/mcp.md#all-clients-on-this-machine)) |
| SDK | `npm install @mirabase/sdk` · `pip install mirabase` | `MIRABASE_API_KEY` y, para tu propio motor, `MIRABASE_API_URL` ([Uso desde código](#uso-desde-código)) |
| CLI | `brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase` · `npm install -g @mirabase/cli` | macOS o Linux; `MIRABASE_API_KEY` y, para tu propio motor, `MIRABASE_API_URL` ([CLI](docs/sdks.md#cli)) |

Para ver archivos, versiones y memorias en el navegador, instala la CLI y ejecuta `./scripts/self-host.sh console` en la copia de un stack de una máquina (`--starter` para el entorno inicial), o `mirabase web --open` en la shell donde cargaste la dirección y la clave de la API ([la consola](docs/sdks.md#the-console)).

<details><summary>Configurar un modelo para memorias y respuestas</summary>

Exporta una clave de proveedor (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, …) o inicia Ollama y ejecuta `./scripts/setup-models.sh`. Muestra lo que ha encontrado, pregunta cuál usar, escribe `.env`, reinicia el motor y comprueba cada modelo con una llamada real ([Configuración](docs/configuration.md#models)).

Para ver el ciclo completo sin un modelo, `./scripts/setup-models.sh --provider stand-in` conecta un sustituto que devuelve frases citadas tal cual. No es un modelo de lenguaje: úsalo para la demo y los ejemplos, no para tus propios archivos.

Los archivos almacenados antes de conectar un modelo todavía no tienen memorias (y los archivos procesados por el sustituto conservan las frases que este copió). Cuando `./scripts/setup-models.sh` conecta un modelo real, indica cuántos archivos son y ofrece extraer sus memorias (`docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js redistill`: una llamada al modelo por archivo, en segundo plano).

El preajuste de DashScope solo llama a la región de Singapur (internacional), y una clave de la región de China continental (Pekín) recibe allí un `401`: la [configuración](docs/configuration.md#dashscope-keys-from-mainland-china) explica cómo usar una clave así.

Qué modelos usa Mirabase, cuáles son opcionales y qué se instala en cada lugar: [Modelos y qué se instala](docs/models.md).

</details>

<details><summary>Conectar un cliente MCP después del instalador, o a mano</summary>

[Deja que tu agente lo configure](#deja-que-tu-agente-lo-configure) lo hace por ti. Después del instalador, abre tu agente de programación en el directorio `mirabase` y pega este prompt:

```text
Lee el paso 4 de la sección "If you were asked to set Mirabase up for someone" de
AGENTS.md, y docs/mcp.md. Pregúntame qué cliente MCP uso y si el agente solo puede leer o
también escribir; después crea una clave de API dedicada con ese acceso y conecta el
cliente al servidor MCP local con ella. Nunca pongas la clave raíz en la configuración de
un cliente ni imprimas claves completas.
```

En un comando: `./scripts/self-host.sh agent --starter` (arriba). Para hacerlo a mano: el motor expone un endpoint MCP en `$MIRABASE_API_URL/mcp`. Nunca pongas la clave raíz en un cliente de larga duración; tiene privilegios totales sobre el tenant, incluida la emisión de claves. Asigna a cada agente su propia clave con alcance limitado a los Spaces y carpetas que necesita: con la clave raíz, crea un principal de agente, emite una clave cuyo `actor_id` sea ese principal y cuyo `allowed_space_ids` enumere sus Spaces, y haz al agente miembro de cada Space. El acceso se define con `grant_capabilities` tanto en el principal como en la clave: `knowledge:read` con el rol `viewer` para solo leer, `knowledge:write` con el rol `editor` para escribir, `knowledge:answer` para las respuestas y `memory:confirm` para el plugin y la memoria del proyecto. [docs/mcp.md](docs/mcp.md#give-the-agent-its-own-key) contiene los comandos. En Mirabase Cloud, crea la clave del agente en la consola. Con la clave del agente en `AGENT_KEY`, añade el servidor a tu cliente:

**Claude Code**

```bash
claude mcp add --transport http --scope user mirabase "$MIRABASE_API_URL/mcp" \
  --header "Authorization: Bearer $AGENT_KEY"
```

Sin `--scope user`, el servidor solo está disponible en el directorio donde ejecutaste el comando.

**Codex** guarda el nombre de la variable de entorno, no la clave, así que exporta `AGENT_KEY` en el shell donde inicies Codex. Para conservar la clave en shells posteriores, guárdala como describe [docs/mcp.md](docs/mcp.md#keep-revoke-and-replace-the-key) y ejecuta `. ~/.config/mirabase/agent.env` antes de iniciar Codex:

```bash
codex mcp add mirabase --url "$MIRABASE_API_URL/mcp" --bearer-token-env-var AGENT_KEY
```

Para tener memoria entre sesiones en Claude Code, el plugin [mirabase/skills](https://github.com/mirabase/skills) guarda las conversaciones; úsalo en lugar de la línea `claude mcp add` anterior, no junto con ella ([configuración](docs/mcp.md#claude-code)). El mismo repositorio tiene una sección de `AGENTS.md` para Codex.

- **Cargar menos herramientas:** `/mcp?toolsets=core,memory` lista solo las herramientas core y memory, lo que reduce en aproximadamente un 40 % las definiciones de herramientas que un agente carga en cada conexión ([Benchmarks](docs/benchmarks.md#mcp-tool-definition-tokens)).
- **Otros clientes:** [docs/mcp.md](docs/mcp.md#connect-a-client) recoge los pasos para Cursor, Claude Desktop y otros clientes, y lo que cada uno necesita tener instalado.
- **Inicio de sesión o clave de API:** Mirabase Cloud admite el inicio de sesión con OAuth para clientes MCP, así que un cliente que solo acepta una URL, como claude.ai o ChatGPT, se conecta y tú apruebas la conexión en la consola. Un motor autoalojado solo acepta claves de API, enviadas en la cabecera `Authorization` ([aplicaciones de chat alojadas](docs/mcp.md#hosted-chat-apps)).

</details>

<details><summary>Qué necesita el entorno inicial</summary>

- `curl` y `tar` para el instalador, o Git para empezar desde un clon
- Docker Engine 20.10 o superior con Compose 2.24 o superior (Docker Desktop, OrbStack o Colima en macOS; `docker-ce` con `docker-compose-plugin` en Linux), con 6 GiB de memoria y 12 GB de disco libre
- Un shell compatible con Bash (en Windows, usa WSL 2 con integración de Docker Desktop y clona dentro de WSL con su propio `git`: [Qué necesitas](docs/self-hosting.md#what-you-need); sin probar). Sin WSL, el entorno inicial funciona desde PowerShell, pero las líneas de `git clone`, `eval` y `curl` de este README son de Bash: [Windows sin WSL](docs/configuration.md#windows-without-wsl) indica qué ejecutar en su lugar
- `jq` para los comandos de claves en [docs/mcp.md](docs/mcp.md)
- Para ejecutarlo no hace falta una clave de API de modelo ni instalar Node.js en local: el entorno inicial se ejecuta en Docker con un pequeño modelo de embeddings local, así que los archivos, las versiones y la búsqueda funcionan desde el primer momento. Las respuestas y la extracción de memorias necesitan un modelo de lenguaje que eliges tú (consulta la nota de más arriba; los ejemplos de [Uso desde código](#uso-desde-código) necesitan Node.js 24 con pnpm, Python o Go). La lista completa está en [Qué necesitas](docs/self-hosting.md#what-you-need), y `./scripts/self-host.sh doctor --starter` la comprueba

</details>

<details><summary>Empezar desde un clon en lugar del instalador</summary>

O empieza desde un clon: clona la versión publicada, inicia el motor y la base de datos, carga la URL y la clave de la API en tu shell y ejecuta la demo:

```bash
git clone --branch v0.11.4 --depth 1 https://github.com/mirabase/mirabase.git && cd mirabase
docker compose -f compose.quickstart.yml up -d --wait
eval "$(docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env)"
docker compose -f compose.quickstart.yml exec engine node dist/starter/main.js demo
```

El clon es la etiqueta de la versión, así que el entorno inicial descarga la imagen publicada de esa versión. Para modificar el código, clona `main` en su lugar (sin `--branch` ni `--depth`). `main` también suele nombrar la imagen publicada de la última versión; mientras se publica una versión nueva, nombra la imagen de esa versión antes de que exista, y Compose compila entonces el motor desde tu copia local. Para ejecutar el motor compilado desde tu copia local, define `MIRABASE_IMAGE=mirabase-engine:local` y añade `--build` a la línea `up`. La compilación tarda unos 6 a 15 minutos, según la máquina y la red, y necesita 12 GB de disco y 6 GiB de memoria. Para descargar la imagen desde Docker Hub en su lugar, define `MIRABASE_IMAGE=docker.io/mirabase/mirabase-engine:0.11.4` (como se muestra arriba), o una versión posterior si [Docker Hub la lista](https://hub.docker.com/r/mirabase/mirabase-engine/tags).

</details>

<details><summary>Qué muestra la demo</summary>

La demo muestra una escritura, una edición, el diff y una búsqueda; con un modelo continúa con las memorias extraídas y una respuesta citada:

<img alt="Grabación de terminal: la demo escribe un archivo, lo edita con If-Match, muestra ambas versiones, lista las memorias extraídas de la versión editada y responde una pregunta con una cita a esa versión." src="docs/assets/demo.gif" width="820">

<sub>La demo cambia "Friday" por "Monday" en un archivo; tanto las memorias extraídas como la respuesta citan la versión editada. Grabado con <code>docs/assets/record-demo.sh</code> usando el entorno inicial con el sustituto elegido como modelo (<code>./scripts/setup-models.sh --provider stand-in</code>), al doble de la velocidad normal.</sub>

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

El paso 4 encuentra la frase editada y cita la nueva versión (`ver_b1d0…`). Después de ejecutar `./scripts/setup-models.sh`, el paso 5 muestra las memorias extraídas de esa versión, cada una con la frase de la que procede, y el paso 6 responde citando esa misma versión.

</details>

<details><summary>Registros, conflictos de puertos y detener el entorno inicial</summary>

Si un comando falla, revisa los registros del motor con `docker compose -f compose.quickstart.yml logs engine`. Si `up` se detiene con `port is already allocated`, otro programa ocupa el puerto 4010: añade `MIRABASE_PORT=4020` a un archivo `.env` junto a `compose.quickstart.yml` y vuelve a ejecutar `up`. Después de cambiar `MIRABASE_PORT`, vuelve a ejecutar la línea `eval`: imprime la dirección con el puerto nuevo. [docs/troubleshooting.md](docs/troubleshooting.md) recoge más errores y sus soluciones, incluido un primer inicio que parece bloquearse.

Detén el entorno inicial con `docker compose -f compose.quickstart.yml down` (añade `-v` para borrar sus datos y su clave).

</details>

## Míralo en acción

<details name="graph-layout" open>
<summary>Espiral</summary>

<img alt="El grafo de memorias de la consola de Mirabase: primero el mapa completo; luego el puntero pasa a la memoria 'The Tern launch is on March 18.' y se iluminan sus tres archivos fuente, la vista se amplía en torno a esa memoria, se abre su tarjeta con esas fuentes y la vista se aleja de nuevo hasta el mapa completo." src="docs/assets/films/console-graph.gif" width="820">

</details>
<details name="graph-layout">
<summary>Cinta</summary>

<img alt="El grafo de memorias de la consola de Mirabase con la disposición «Cinta»: primero el mapa completo; luego el puntero pasa a la memoria 'The Tern launch is on March 18.' y se iluminan sus tres archivos fuente, la vista se amplía en torno a esa memoria, se abre su tarjeta con esas fuentes y la vista se aleja de nuevo hasta el mapa completo." src="docs/assets/films/console-graph-ribbon.gif" width="820">

</details>
<details name="graph-layout">
<summary>Cuadrícula</summary>

<img alt="El grafo de memorias de la consola de Mirabase con la disposición «Cuadrícula»: primero el mapa completo; luego el puntero pasa a la memoria 'The Tern launch is on March 18.' y se iluminan sus tres archivos fuente, la vista se amplía en torno a esa memoria, se abre su tarjeta con esas fuentes y la vista se aleja de nuevo hasta el mapa completo." src="docs/assets/films/console-graph-grid.gif" width="820">

</details>

<sub>El grafo de memorias en la consola local (`mirabase web`), con datos de ejemplo de un equipo inventado.</sub>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/token-chart-dark.svg">
  <img alt="Gráfico de barras de tokens de entrada por pregunta en LoCoMo, Claude Haiku respondiendo: toda la conversación en el prompt, 31 299 tokens con 86,10 % de exactitud; contexto de Mirabase (nivel profundo, presupuesto de 4 000 tokens), 5 510 tokens con 82,92 % de exactitud." src="docs/assets/token-chart-light.svg" width="820">
</picture>

<sub>LoCoMo, Claude Haiku respondiendo. Contexto de Mirabase: nivel profundo, presupuesto de 4 000 tokens. Los tokens de entrada incluyen el prompt de respuesta completo. Configuración y salvedades: [Benchmarks](#benchmarks).</sub>

## Contenido

- **Empezar**
  - [Inicio rápido](#inicio-rápido)
    - [Deja que tu agente lo configure](#deja-que-tu-agente-lo-configure)
    - [Ejecuta el instalador](#ejecuta-el-instalador)
    - [Ejecútalo en un solo contenedor](#ejecútalo-en-un-solo-contenedor)
    - [Usa Mirabase Cloud](#usa-mirabase-cloud)
    - [Conecta tu agente o tu código](#conecta-tu-agente-o-tu-código)
  - [Míralo en acción](#míralo-en-acción)
  - [Uso desde código](#uso-desde-código)
  - [Otros puntos de partida](#otros-puntos-de-partida)
- **Entender**
  - [Cómo funciona](#cómo-funciona)
    - [Archivos versionados](#1-archivos-versionados)
    - [Conocimiento extraído](#2-conocimiento-extraído)
    - [Memoria con procedencia](#3-memoria-con-procedencia)
    - [Compilador de contexto](#compilador-de-contexto)
    - [Por qué los archivos son el núcleo](#por-qué-los-archivos-son-el-núcleo)
  - [Compartir un Space entre agentes](#compartir-un-space-entre-agentes)
  - [Por qué Mirabase](#por-qué-mirabase)
  - [Benchmarks](#benchmarks)
  - [Lo que aún no está disponible](#lo-que-aún-no-está-disponible)
- **Desplegar y ampliar**
  - [Despliegue](#despliegue)
  - [Mirabase Cloud](#mirabase-cloud)
  - [Integraciones](#integraciones)
  - [Extender Mirabase](#extender-mirabase)
- **Participar**
  - [Hoja de ruta y solicitudes de funciones](#hoja-de-ruta-y-solicitudes-de-funciones)
  - [Contribuir](#contribuir)
  - [Comunidad](#comunidad)
  - [Licencia](#licencia)
- **Más**
  - [Documentación](docs/README.md)
  - [Hoja de ruta](ROADMAP.md)
  - [Visión general de ingeniería](https://mirabase.io/roadmap/overview)

> [!NOTE]
> **Para agentes de IA:** este README no es la referencia de la API. Para configurar Mirabase, sigue [AGENTS.md, "If you were asked to set Mirabase up for someone"](AGENTS.md#if-you-were-asked-to-set-mirabase-up-for-someone). Para llamar a la API, lee primero `GET /llms.txt` en el motor en ejecución, y `GET /v2/openapi.yaml` solo para los esquemas exactos de los campos ([La API completa](#uso-desde-código)). Mirabase todavía no ha llegado a la 1.0: la API puede cambiar entre versiones menores.

## Uso desde código

| Lenguaje | Instalación | Guía |
| --- | --- | --- |
| TypeScript | `npm install @mirabase/sdk` | [SDK de TypeScript](docs/sdks.md#typescript) |
| Python | `pip install mirabase` | [SDK de Python](docs/sdks.md#python) |
| Go | `go get github.com/mirabase/mirabase/sdk-go@v0.11.5` | [SDK de Go](docs/sdks.md#go) |
| CLI (macOS, Linux) | `brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase` o `npm install -g @mirabase/cli` | [CLI](docs/sdks.md#cli) |

En Debian, Ubuntu o con el Python de Homebrew, `pip install` rechaza instalar fuera de un entorno virtual (PEP 668): instala dentro de uno, `python3 -m venv .venv && . .venv/bin/activate && pip install mirabase`.

Los clientes leen la dirección y la clave de `MIRABASE_API_URL` y `MIRABASE_API_KEY`; la línea `eval` del [Inicio rápido](#inicio-rápido) las carga para el entorno inicial. Sin `MIRABASE_API_URL`, se conectan a Mirabase Cloud y necesitan una clave de Mirabase Cloud.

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

El SDK solo admite ESM y el fragmento usa `await` de nivel superior: guárdalo en un archivo cuyo nombre termine en `.mjs` (`.mts` para TypeScript), o en un proyecto cuyo `package.json` tenga `"type": "module"`, y ejecútalo con Node.js 20.3 o superior. Como archivo `.js` o `.ts` en un proyecto CommonJS, falla con `Cannot use import statement outside a module`.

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

<details><summary>Llamar a la API REST con curl</summary>

Con la URL y la clave de la API cargadas, escribe un archivo y búscalo:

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

La respuesta de búsqueda devuelve `/notes/plan.md` con el `version_id` de la escritura. La última llamada es el compilador de contexto: recibe `task` (la búsqueda recibe `query`) y devuelve un paquete para esa tarea dentro de `budget_tokens`, con `rendered.text` listo para poner en un prompt e `items` que citan el archivo y la versión.

</details>

<details><summary>La API completa</summary>

Los ejemplos anteriores muestran algunas llamadas. Para cualquier otra operación (memorias, respuestas, ramas, claves), su cuerpo de solicitud y sus errores, usa estas fuentes en lugar de esta página:

| Fuente | Qué contiene |
| --- | --- |
| `GET /llms.txt` en un motor en ejecución | La guía para agentes; léela primero. Cada operación según su propósito, las reglas de claves y capacidades, la idempotencia, el olvido y la restauración, las ramas, y los nombres de las herramientas MCP con la sintaxis `?toolsets=` |
| `GET /v2/openapi.yaml` en un motor en ejecución, o [`schema/tsp-output/developer/openapi.public.yaml`](schema/tsp-output/developer/openapi.public.yaml) | El documento OpenAPI 3.1 de la API para desarrolladores bajo `/v2`, para los esquemas exactos de los campos. Ocupa unos 2 MB (51 000 líneas): no lo leas entero. Localiza una operación con `grep -n '^  /v2/memories' schema/tsp-output/developer/openapi.public.yaml` o con `grep -n 'operationId: Branches_merge'` sobre el mismo archivo, y lee ese bloque |
| [docs/api.md](docs/api.md) | Qué rutas y etiquetas de OpenAPI cubren cada recurso (archivos, ramas, recuperación, memorias, claves) y, después, la autenticación, los errores, las escrituras condicionales, los reintentos y la paginación |
| [docs/mcp.md](docs/mcp.md) | Claves de agente, configuración de clientes, la lista de herramientas |
| [AGENTS.md](AGENTS.md) | El procedimiento de configuración para agentes de programación, y la estructura, los comandos y las reglas de este repositorio |

En el entorno inicial, la API está en `http://127.0.0.1:4010` (`MIRABASE_PORT` lo cambia), así que las dos primeras son `$MIRABASE_API_URL/llms.txt` y `$MIRABASE_API_URL/v2/openapi.yaml`.

Los cuerpos de solicitud varían según la operación: la búsqueda recibe `query`, el compilador de contexto recibe `task` y las respuestas reciben `question`. Las respuestas necesitan la capacidad `knowledge:answer` y un modelo. Fusionar una rama requiere una cabecera `Idempotency-Key` y un `message` en el cuerpo ([docs/api.md](docs/api.md#concurrency-and-retries)). `DELETE /v2/memories/{memory_id}` olvida una memoria de forma reversible: `POST /v2/memories/{memory_id}/restore` la recupera, por defecto, durante los 30 días siguientes. `DELETE /v2/memories/{memory_id}?mode=erase` la borra definitivamente. Comprueba los nombres de los campos en el documento OpenAPI en lugar de deducirlos de otra operación.

</details>

## Otros puntos de partida

| Quieres | Empieza por |
| --- | --- |
| Hacer las primeras llamadas con TypeScript, Python o curl | [docs/quickstart.md](docs/quickstart.md): escribir un archivo, encontrarlo con una búsqueda, obtener una respuesta que lo cita, conectar un agente por MCP |
| Seguir un recorrido más extenso | [docs/walkthrough.md](docs/walkthrough.md): escribir un archivo, editarlo de forma segura, leer su historial, trabajar en una rama, buscar, hacer una pregunta |
| Ejecutarlo en tu propia infraestructura | [Autoalojamiento](docs/self-hosting.md) |
| Migrar desde Mem0, Zep, Letta o Hindsight | [Un comando por origen](#migrate) con [@mirabase/migrate](integrations/migrate/): importa la exportación que tienes en disco y conserva memorias, conversaciones y documentos originales |
| Moverse entre Mirabase Cloud y tu propio servidor | Los archivos se mueven con una exportación e importación del Space; las memorias y el historial de versiones, no ([qué se mueve](docs/editions.md#moving-data-between-deployments); [qué aún no se ha probado](#lo-que-aún-no-está-disponible)) |

## Cómo funciona

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/layers-dark.svg">
  <img alt="Las tres capas de un Space y el compilador de contexto: un agente escribe archivos y conversaciones; se guardan como archivos versionados, se analizan e indexan en conocimiento y se convierten en memorias que citan una versión de archivo y una frase; el compilador de contexto toma información de las tres capas y devuelve un paquete de contexto citado por tarea dentro de un presupuesto de tokens." src="docs/assets/layers-light.svg" width="680">
</picture>

Un Space contiene tres capas sobre los mismos datos, cada una construida sobre la anterior. El compilador de contexto lee de las tres y devuelve un paquete citado por tarea.

### 1. Archivos versionados

<img alt="Vídeo: tres agentes comparten un Space, cada uno con su propia clave y su propio rol. El agente programador escribe código directamente, la edición del plan que hace el agente investigador espera aprobación, cada cambio llega al flujo de cambios y un archivo vuelve a una versión anterior." src="docs/assets/films/01-file-system.gif" width="820">

Los agentes escriben archivos por ruta. Cada cambio crea una versión inmutable, y un Space también tiene ramas y una papelera.

<details><summary>Qué muestra el vídeo</summary>

En el vídeo, tres agentes comparten un Space, cada uno con su propia clave y su propio rol. El agente programador escribe código directamente, la edición del plan que hace el agente investigador espera aprobación, cada cambio llega al flujo de cambios y un archivo vuelve a una versión anterior.

</details>

### 2. Conocimiento extraído

<img alt="Vídeo: el mapa de conocimiento opcional agrupa los hechos de un Space por tema, enlaza archivos que nombran a las mismas personas y empresas, marca un duplicado y un contrato sustituido, suma una columna de una tabla sin modelo y devuelve un hecho que cita launch.md en la versión 2." src="docs/assets/films/02-knowledge-base.gif" width="820">

Cada versión, incluidas las tablas, se analiza, se fragmenta y se indexa para búsqueda de texto completo y búsqueda vectorial.

<details><summary>Qué muestra el vídeo</summary>

En el vídeo, el mapa de conocimiento opcional (desactivado por defecto) agrupa los hechos de un Space por tema, enlaza archivos que nombran a las mismas personas y empresas, marca un archivo duplicado y un contrato sustituido, y suma una columna de una tabla sin modelo.

</details>

### 3. Memoria con procedencia

<img alt="Vídeo: las líneas de un chat se convierten en memorias que citan su fuente. Tras una mudanza de Berlín a Lisboa, la memoria de Berlín queda en el historial y las lecturas devuelven Lisboa; pedir que se olvide un número de teléfono lo oculta, con opción de deshacer; una sesión nueva usa las preferencias guardadas." src="docs/assets/films/03-memory.gif" width="820">

Los hechos de archivos y conversaciones pasan a ser memorias, y cada una cita una versión de archivo y una frase.

<details><summary>Qué muestra el vídeo</summary>

En el vídeo, las líneas de un chat se convierten en memorias que citan su fuente. Tras una mudanza de Berlín a Lisboa, la memoria de Berlín queda en el historial y las lecturas devuelven Lisboa; olvidar un número de teléfono lo oculta, con opción de deshacer; una sesión nueva usa las preferencias guardadas.

</details>

### Compilador de contexto

<img alt="Vídeo: una tarea tiene más contexto que su presupuesto de 4 000 tokens, y POST /v2/retrieval/context compila dentro de él un paquete de contexto citado. En LoCoMo, con Claude Haiku respondiendo, 5 510 tokens de entrada por pregunta en lugar de 31 299 para toda la conversación, con 82,92 % de exactitud frente a 86,10 %." src="docs/assets/films/04-context-compiler.gif" width="820">

Una sola llamada devuelve un paquete citado para una tarea, extraído de las tres capas, reverificado según el acceso del solicitante y ajustado a un presupuesto de tokens.

<details><summary>Qué muestra el vídeo</summary>

En el vídeo, una tarea tiene más contexto que su presupuesto de 4 000 tokens, y `POST /v2/retrieval/context` compila un paquete que cabe en él. El ahorro de tokens medido figura en [Benchmarks](#benchmarks).

</details>

### Por qué los archivos son el núcleo

<img alt="Vídeo: launch.md se escribe en la versión 1 y se puede buscar de inmediato; se extraen hechos y memorias, cada uno con una cita de la versión 1. Al cambiar viernes por lunes, la memoria sin cambios pasa a la versión 2 y la del viernes se sustituye, así que la respuesta a la pregunta de cuándo lanzamos es el lunes, con una cita de launch.md en la versión 2." src="docs/assets/films/05-files-to-memory.gif" width="820">

Mirabase trata los archivos fuente como la única fuente de verdad y deriva de ellos las versiones, los pasajes de búsqueda y las memorias.

<details><summary>Qué pasa con las memorias al editar, eliminar o purgar un archivo</summary>

Cuando "Friday" pasa a ser "Monday" en `launch.md`, las memorias que citan frases sin cambios pasan de inmediato a la nueva versión; las memorias ligadas a la frase editada se vuelven a extraer y se reemplazan en una sola transacción, o se retiran tras un periodo de gracia (6 horas por defecto) si no llega ninguna actualización. Eliminar un archivo oculta sus memorias, restaurarlo las recupera y purgarlo las borra salvo que otra fuente siga respaldándolas.

</details>

<details><summary>Por dentro</summary>

- **Un proceso de motor con roles.** Un único motor en Node.js (`apps/mirabase-engine`) atiende `/v2`, `/mcp` y las tareas en segundo plano. `MIRABASE_ROLE` selecciona cualquier combinación de `ingest` (escrituras), `retriever` (lecturas) y `worker` (tareas en segundo plano), o los tres si no está definido.
- **PostgreSQL para estado y tareas.** PostgreSQL almacena archivos, versiones, fragmentos, memorias y la cola de tareas, con seguridad a nivel de fila entre tenants y sin un broker de mensajes separado.
- **Originales y vectores.** Los archivos originales se guardan en un almacenamiento de objetos o en un directorio local. Los vectores densos se guardan en un índice vectorial o, en el entorno inicial, en PostgreSQL.
- **Modelos como endpoints HTTP.** Los modelos de embeddings, reranking y chat son opcionales y se conectan por HTTP.
- **Reverificación antes de devolver resultados.** Los candidatos de búsqueda se vuelven a verificar en PostgreSQL para comprobar el acceso del solicitante y la versión actual antes de devolver resultados.

Para ver el ciclo de vida de una memoria desde la escritura hasta el olvido, el flujo de solicitudes, la estructura del repositorio y las recetas de extensión, consulta [docs/architecture.md](docs/architecture.md) (o [AGENTS.md](AGENTS.md) para agentes de programación).

</details>

## Compartir un Space entre agentes

Cada agente puede tener su propia clave y un rol de viewer o editor, y trabaja con los mismos archivos, conocimiento y memoria que los demás.

- **Los mismos datos para todos los clientes.** Claude Code, Codex, Cursor y cualquier otro cliente MCP se conectan al mismo Space en `/mcp`; los SDK y la API REST acceden a los mismos datos.
- **Comprobar antes de sobrescribir.** Lee un archivo para obtener su `etag` (`mira.files.read` por MCP) y envíalo como `If-Match` (`if_match` en MCP) al escribir. Si entretanto se escribió otra versión, la escritura falla con `412 precondition_failed` y no se sobrescribe nada.
  El propietario de un Space puede activar `require_if_match_for_agents`: entonces, un agente que sobrescribe un archivo existente sin `If-Match` recibe `428 precondition_required` y se le indica que vuelva a leerlo y lo reintente.
- **Ver quién cambió qué.** Una versión nueva registra quién la escribió: la conexión por la que llegó (una conexión MCP, una delegación o una clave) y el nombre que tenía en ese momento la clave de esa conexión, como "Claude" o "Cursor". El nombre es siempre el de una clave, nunca lo que un cliente dice de sí mismo, así que una persona que escribe en una sesión o una delegación no tiene ninguno. Una propuesta aprobada conserva el nombre de la conexión que la propuso. Quien puede leer el Space ve el nombre en la lista de versiones y en el recibo de una escritura de archivo (`written_by`), y en `mira_history` y `mira_save` por `/mcp/lean`; los datos de la clave y del cliente solo los ven los administradores del tenant. El linaje y el dosier de la fuente todavía no lo muestran. Las versiones escritas antes de que se registrara quién escribe muestran `written_by: null`, "autor no registrado".
  Una escritura de archivo (`PUT` o `PATCH files`, o `mira_save`) puede llevar un `message` de una línea y la versión en la que se basó (`If-Match`, o `base_version_id`, que se registra pero no se exige); una escritura cuya base no era la última versión se marca con `stale_base`. Estas escrituras también registran las líneas añadidas y eliminadas en archivos de texto de hasta 1 MiB; las subidas, las restauraciones y las escrituras de entradas no registran recuento de líneas, ni tampoco un cambio demasiado disperso para contarlo.
  El flujo de cambios lista los cambios, y la actividad (`mira.activity` por MCP) agrupa los cambios recientes por principal, no por conexión: los agentes conectados como la misma persona aparecen como esa persona. Ambos admiten los filtros `actor_id`, `exclude_actor` y `session_id` y muestran el nombre visible del principal (`actor_display_name` en el flujo de cambios). Sin `session_id`, la actividad también cuenta las escrituras rechazadas con 412 o 428 (como cota inferior).
- **Llevar el contexto a una sesión.** Con el plugin de Claude Code, una sesión empieza con lo que Mirabase recuerda y lo que cambió en los últimos tres días, y su conversación se guarda en el Space.
  En un checkout configurado con el script `mirabase-team` del plugin, las sesiones de Claude Code y Codex también escriben un traspaso (tarea, última nota, archivos editados, cambios sin confirmar, puntos pendientes) cuando se detienen, se compactan o terminan, y la siguiente sesión empieza con el traspaso anterior y los recientes de otros agentes.
  Allí, cada sesión toma una concesión de edición sobre los archivos que cambia: por defecto, el primer cambio en un archivo que otra sesión está editando se detiene antes de escribir nada, y se indica al agente que pregunte al usuario. Las concesiones solo afectan a los agentes que ejecutan los hooks, no a las personas.

<details><summary>Diferencias entre clientes</summary>

`npx @mirabase/mcp install` escribe la configuración para Claude Code, Codex, Cursor, Windsurf, VS Code, Claude Desktop y DeepSeek Harness (desde la 0.11.5). Por defecto, los hooks del plugin solo se ejecutan en Claude Code. Sin ellos, Codex se conecta por MCP y lee una sección de `AGENTS.md`, y sus conversaciones no se guardan. Cursor y otros clientes que solo usan MCP obtienen las herramientas sin hooks, así que no tienen traspasos ni concesiones de edición.

`mirabase-team init` crea un agente por rol (lead, worker, reviewer, reader), cada uno con su propia clave y nombre visible; el worker cambia los archivos de otros agentes mediante propuestas, y el reader solo lee. `assign --codex` da a un checkout de Codex los mismos hooks: sus traspasos y concesiones de edición funcionan, y sus conversaciones se guardan en el Space como las de Claude Code. Los comandos están en [mirabase/skills](https://github.com/mirabase/skills#several-agents-on-one-project).

</details>

Configuración: [docs/mcp.md](docs/mcp.md#connect-a-client). Reglas para varios agentes en un Space: [docs/api.md](docs/api.md#several-agents-in-one-space).

## Por qué Mirabase

Mirabase sustituye a un servicio de memoria, un almacenamiento de archivos y un pipeline de RAG conectados entre sí ([comparativa](https://mirabase.io/es/compare)).

<details><summary>Cinco motivos para elegir Mirabase</summary>

- **Archivos con historial.** Cada cambio crea una versión inmutable que puedes listar, comparar y revertir, junto con ramas, instantáneas y una papelera. Mirabase analiza texto, Markdown, PDF, documentos de Office y páginas web, además de imágenes y audio cuando configuras OCR y transcripción.
- **Memorias que puedes comprobar y corregir.** Las memorias extraídas de archivos y conversaciones citan la versión y la frase de las que provienen, y siguen al archivo cuando cambia; las memorias que escribes directamente pueden llevar fuentes. Las memorias extraídas de archivos, textos o páginas web que un agente escribe con una herramienta MCP empiezan como candidatas, fuera de la recuperación; alguien con `memory:confirm` las confirma para la recuperación o las rechaza. Cuando cambia un hecho ("se mudó a Lisboa" después de "vive en Berlín"), la memoria anterior permanece en el historial con `replaced_by`, y las lecturas devuelven primero el valor actual. Puedes corregir una memoria, olvidarla (por defecto puedes restaurarla durante 30 días) o borrarla de forma definitiva.
- **Una vista para las personas y otra para los agentes.** En la consola (Mirabase Cloud, o `mirabase web` en tu máquina), las personas exploran archivos y versiones, memorias con sus fuentes y lo que recibe un agente para una pregunta. Los agentes reciben un paquete de contexto dentro de un presupuesto de tokens; cada elemento cita una versión de archivo y se vuelve a comprobar según el acceso de quien llama. Una File Card indica a un agente qué contiene un archivo antes de leerlo. `POST /v2/retrieval/answer` cita versiones de archivos y devuelve `status: "abstained"` cuando nada de lo almacenado respalda una respuesta.
- **Autoalojado, con copias de seguridad y exportación.** El motor es Apache-2.0 y no envía telemetría de uso. Ejecútalo en una máquina o en tu propio clúster con la misma imagen. En el entorno inicial y el stack de una máquina, `./scripts/self-host.sh backup` y `restore` copian todos los volúmenes de datos (en el entorno inicial, añade `--starter`), así que se incluyen las memorias y el historial de versiones. Una exportación de Space empaqueta la última versión de cada archivo (hasta 10 000 archivos) en un tar; las memorias, el historial de versiones y los textos y conversaciones añadidos con `ingest` no se incluyen.
- **Abierto y modular.** Los modelos, los embeddings, el reranker, el OCR y la transcripción están detrás de puertos tipados: usa cualquier endpoint compatible con OpenAI u Ollama, o añade un plugin. La búsqueda densa se ejecuta en un índice vectorial, o dentro de la base de datos principal en despliegues pequeños; los archivos van a un almacenamiento de objetos o a un disco local; y los SDK, la CLI y las integraciones con frameworks están en este repositorio. Consulta [Extender Mirabase](docs/architecture.md#extending-mirabase).

</details>

## Benchmarks

Dos mediciones en LoCoMo: con la API actual, tokens de entrada y exactitud frente a dar al modelo la conversación completa (el gráfico de arriba); con la API v1 anterior, exactitud frente a MemOS y Mem0: 82,21 %, 80,76 % y 64,20 %.

<details><summary>Tokens de entrada</summary>

En comparación con darle toda la conversación al modelo, Mirabase usa un 82 % menos de tokens de entrada y conserva el 96 % de la exactitud (LoCoMo, Claude Haiku respondiendo; el gráfico está al principio de este README).

| Configuración (LoCoMo, Claude Haiku respondiendo) | Exactitud | Tokens de entrada por pregunta |
| --- | --- | --- |
| Toda la conversación en el prompt | 86,10 % | 31 299 |
| Contexto de Mirabase (nivel profundo, presupuesto de 4 000 tokens) | 82,92 % | 5 510 |

Los tokens de entrada cuentan el prompt completo de respuesta: instrucciones, pregunta y contexto. La comparación de tokens se ejecutó sobre la API `/v2` de este repositorio (2026-12-02); la primera tabla (1 540 preguntas), sobre la API v1 anterior. LoCoMo no tiene una partición de reserva, y el arnés y las salidas por pregunta todavía no están en este repositorio ([configuración y salvedades](docs/benchmarks.md)).

</details>

<details><summary>Exactitud frente a MemOS y Mem0 (API v1 anterior)</summary>

LoCoMo, 1 540 preguntas:

| Sistema | Exactitud |
| --- | --- |
| Mirabase (API v1 anterior, ejecución propia) | 82,21 % |
| MemOS | 80,76 % |
| Mem0 | 64,20 % |

Los tres sistemas se ejecutaron en el mismo marco de evaluación (EverOS) con el mismo modelo de respuesta, gpt-4.1-mini, y fueron evaluados por gpt-4o-mini (para MemOS y Mem0, promediado con otros dos modelos juez). Configuración y salvedades: [docs/benchmarks.md](docs/benchmarks.md).

</details>

## Despliegue

Para datos reales, usa el stack de una máquina: el motor con su base de datos, su índice vectorial y su almacén de objetos, configurado por un script. Si el entorno inicial está en marcha, detenlo antes (`docker compose -f compose.quickstart.yml down` en su directorio conserva sus datos): ambos usan el puerto 4010. Desde un clon, o desde el directorio `mirabase` que ya tengas (entonces omite la primera línea):

```bash
git clone --branch v0.11.4 --depth 1 https://github.com/mirabase/mirabase.git && cd mirabase
./scripts/self-host.sh up
./scripts/self-host.sh models
eval "$(./scripts/self-host.sh client-env)"
mirabase web --open
```

1. `./scripts/self-host.sh up` genera los secretos, levanta el stack y guarda la clave raíz. El primer arranque descarga la imagen del motor y un modelo de embeddings de 610 MiB. Para un dominio con HTTPS automático, pon `MIRABASE_DOMAIN` en `.env` antes de este primer `up` (ver Producción más abajo).
2. `./scripts/self-host.sh models` configura un modelo para memorias y respuestas: antes, exporta una clave de proveedor (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, …) o inicia Ollama. Pregunta antes de cambiar nada; la búsqueda por significado funciona sin él.
3. `eval "$(./scripts/self-host.sh client-env)"` carga la dirección de la API y la clave raíz en esta shell, para la CLI y los SDK. La clave raíz lo puede todo: usa esta shell para administrar Mirabase y da a cada agente su propia clave (ver Producción más abajo).
4. `mirabase web --open` sirve la consola en `http://127.0.0.1:4011` en la máquina donde lo ejecutas y la abre en el navegador: archivos y sus versiones, memorias y sus fuentes, lo que recibe un agente para una pregunta, los agentes conectados con sus Spaces, claves, miembros y la cola de procesamiento. Instala antes la CLI: `brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase` o `npm install -g @mirabase/cli`. Si el motor está en un servidor, ejecútalo en tu propio ordenador con la dirección de la API del servidor y una clave.

¿Solo quieres probarlo? El entorno inicial de [Inicio rápido](#inicio-rápido) se levanta con un comando, pero no es para datos reales. `./scripts/self-host.sh doctor` comprueba en cualquier momento los requisitos, los contenedores y los modelos ([Autoalojamiento](docs/self-hosting.md#docker-compose-one-machine)).

<details><summary>Producción: dominio con TLS, claves, copias de seguridad y actualizaciones</summary>

- **Un dominio con certificados automáticos:** apunta el nombre a esta máquina, abre los puertos 80 y 443 y pon `MIRABASE_DOMAIN` en `.env` antes del primer `up`; un proxy incluido obtiene los certificados ([cómo](docs/self-hosting.md#docker-compose-one-machine)).
- **Una clave por agente:** nunca des la clave raíz a un agente; emite para cada uno una clave limitada a sus Spaces ([docs/mcp.md](docs/mcp.md#give-the-agent-its-own-key), [Claves](docs/self-hosting.md#keys)).
- **Copias de seguridad y actualizaciones:** `./scripts/self-host.sh backup` y `restore`; para actualizar, haz una copia, actualiza el checkout y ejecuta `docker compose up -d --wait` ([Copias de seguridad](docs/self-hosting.md#backups), [Actualizar](docs/self-hosting.md#upgrading)).
- **Dimensionamiento y escalado:** [Dimensionamiento](docs/self-hosting.md#sizing), [Escalado](docs/self-hosting.md#scaling).

</details>

<details><summary>Kubernetes y AWS: comparar las cuatro opciones de despliegue</summary>

Las cuatro opciones de despliegue usan la misma imagen y las mismas migraciones; solo se diferencian en los controladores y el número de réplicas. En una sola máquina, `./scripts/self-host.sh up` configura y levanta todo el stack de Docker Compose en un comando. Los archivos de Compose, el chart de Helm y la plantilla de AWS inician por defecto la imagen publicada del motor; también puedes ejecutar una imagen [compilada desde esta copia local](docs/self-hosting.md#build-the-image).

| | Entorno inicial | Una máquina | Kubernetes | AWS |
|---|---|---|---|---|
| Para | Pruebas y desarrollo; no para datos reales | Un equipo pequeño, una herramienta interna | Una empresa con equipo de plataforma | Un equipo que quiere su propia cuenta en la nube |
| Ejecuta | Motor, base de datos y un pequeño modelo de embeddings; originales en un volumen local; búsqueda dentro de la base de datos | Motor, base de datos, índice vectorial, almacenamiento de objetos, proxy TLS opcional | Réplicas de API y workers; tu base de datos y almacenamiento gestionados | Servicios Fargate, base de datos gestionada, almacenamiento de objetos, balanceador de carga |
| Inicio | [Un comando, o tres desde un clon](#inicio-rápido) | [`./scripts/self-host.sh up`](docs/self-hosting.md#docker-compose-one-machine) (o paso a paso: `init`, `docker compose up -d --wait` y luego `docker compose run --rm -T bootstrap`) | [Dos Secrets y luego `helm install`](docs/self-hosting.md#kubernetes) | [Despliega el stack y ejecuta tres tareas que se realizan una sola vez](docs/self-hosting.md#aws) |
| Modelos | Un pequeño modelo de embeddings local; el modelo de respuestas que eliges con `./scripts/setup-models.sh` | Un pequeño modelo de embeddings local; un modelo de chat que añades con `./scripts/self-host.sh models` | Endpoints que indicas en `config`; hasta entonces, búsqueda por palabras | Endpoints que indicas como parámetros del stack; hasta entonces, búsqueda por palabras |
| Límites | Un proceso; búsqueda densa hasta unos 50 000 fragmentos por ámbito de búsqueda, búsqueda solo de texto a partir de ahí | Una máquina; añade procesos worker | La API y los workers escalan por separado | Como Kubernetes con `VectorIndexUrl`; sin él, se aplica el límite de búsqueda densa del entorno inicial (unos 50 000 fragmentos por ámbito) |
| Guía | [Entorno inicial](docs/self-hosting.md#starter) | [Docker Compose](docs/self-hosting.md#docker-compose-one-machine) | [Kubernetes](docs/self-hosting.md#kubernetes) | [AWS](docs/self-hosting.md#aws) |

</details>

<details><summary>Soporte de plataformas</summary>

| Plataforma | Entorno inicial y Compose | Estado |
|---|---|---|
| macOS, Apple silicon, Docker Desktop | Sí | Ejecutado por los mantenedores (entorno inicial y Compose) |
| Linux x86-64 | Sí | Ejecutado por el job de inicio rápido en CI en cada cambio |
| Linux arm64 | Sí | La imagen se compila para arm64; sin pruebas de extremo a extremo |
| Windows 11 con WSL 2 y Docker Desktop | Debería funcionar | Sin probar. La CLI funciona en WSL 2; aún no tiene compilación nativa para Windows ([docs/sdks.md](docs/sdks.md#cli)) |
| Windows 11 con PowerShell y Docker Desktop (solo el entorno inicial) | Debería funcionar | Un informe externo sobre el entorno inicial; no lo han ejecutado los mantenedores ni la CI |
| Kubernetes 1.28 o superior | Chart de Helm | Renderizado y validado en CI; la CI lo instala en un clúster kind solo con `values-minimal.yaml` |

</details>

## Mirabase Cloud

Mirabase Cloud ejecuta el mismo motor y la misma API como servicio alojado en [mirabase.io](https://mirabase.io). Inicia sesión en [console.mirabase.io](https://console.mirabase.io) con GitHub o con un código enviado a tu correo, y crea una clave de API; la API está en `https://api.mirabase.io`, y los clientes MCP se conectan a `https://api.mirabase.io/mcp`.

<details><summary>Dirección predeterminada, telemetría y migración de datos</summary>

- Los SDK, la CLI y el instalador de MCP se conectan a `https://api.mirabase.io` salvo que les indiques otra dirección.
- El motor no envía telemetría de uso. Un despliegue autoalojado no es una versión de prueba: no tiene cuota de almacenamiento ni de escrituras mensuales a menos que la configures. [docs/editions.md](docs/editions.md) detalla las diferencias entre el autoalojamiento y el servicio alojado.
- El código pasa de uno a otro sin cambios. Los datos solo pasan como archivos, mediante una exportación e importación del Space ([qué se mueve](docs/editions.md#moving-data-between-deployments); [qué aún no se ha probado](#lo-que-aún-no-está-disponible)).

</details>

## Integraciones

MCP para agentes de programación, SDK para TypeScript, Python y Go, una CLI y adaptadores para frameworks de agentes en TypeScript y Python.

<details><summary>Clientes, SDK, frameworks y ejemplos</summary>

| Categoría | Incluido |
|---|---|
| Clientes de agentes | Servidor MCP en `/mcp`; configuraciones y un instalador para Claude Code, Codex, Cursor, Windsurf, VS Code, Claude Desktop y DeepSeek Harness (desde la 0.11.5) ([integrations/mcp](integrations/mcp/)); un plugin de agente con skills y hooks ([mirabase/skills](https://github.com/mirabase/skills)) |
| SDK | TypeScript (`@mirabase/sdk`), Python (`mirabase`), Go y una CLI en Go que monta y sincroniza un Space ([docs/sdks.md](docs/sdks.md#cli)) |
| Frameworks de TypeScript | Vercel AI SDK, LangChain.js, LangGraph.js, OpenAI Agents SDK, Mastra |
| Frameworks de Python | LangChain, LangGraph, LlamaIndex, OpenAI Agents SDK, CrewAI, Google ADK |
| Ejemplos | Chat con tus archivos, revisión de ramas, memoria por usuario, asistente de investigación, memoria para un agente de programación ([ejemplos](examples/README.md)) |

Consulta [docs/sdks.md](docs/sdks.md) para compilar los SDK y la CLI desde esta copia local, e [integrations/README.md](integrations/README.md) para los adaptadores de frameworks.

</details>

<details><summary>Instalar la CLI</summary>

La CLI `mirabase` monta y sincroniza un Space, y `mirabase web` sirve la consola en tu máquina ([docs/sdks.md](docs/sdks.md#cli)). `mirabase sync` y un montaje escriben en una rama; los cambios aparecen en main y en la búsqueda en main después de fusionar esa rama con `mirabase branch merge`. En macOS y Linux se instala con Homebrew o con npm:

```bash
brew tap mirabase/tap && brew trust --tap mirabase/tap && brew install mirabase/tap/mirabase
npm install -g @mirabase/cli
```

También puedes descargar el archivo comprimido para tu plataforma desde la [página de versiones de GitHub](https://github.com/mirabase/mirabase/releases).

</details>

## Extender Mirabase

Amplía Mirabase con la API, el servidor MCP, las skills, el flujo de cambios y los webhooks, o un plugin: un proveedor de modelos, un parser de archivos o un hook de procesamiento. Para trabajar en el propio código, o para añadir una skill, un proveedor de modelos, una herramienta MCP, un parser de archivos o un hook de procesamiento, empieza por [docs/develop.md](docs/develop.md).

<details><summary>Puntos de extensión y guías</summary>

Mirabase se puede extender mediante la API HTTP (`/v2`, descrita por `GET /v2/openapi.yaml` y, para agentes, por `GET /llms.txt`), el servidor MCP (`/mcp`, con conjuntos de herramientas y una superficie más pequeña en `/mcp/lean`), skills guardadas en un Space, el plugin de Claude Code ([mirabase/skills](https://github.com/mirabase/skills), configuración en [docs/mcp.md](docs/mcp.md#claude-code)), el flujo de cambios y los webhooks, y plugins de proveedores de modelos ([docs/providers.md](docs/providers.md)), parsers de archivos y hooks de procesamiento. [docs/architecture.md](docs/architecture.md#extending-mirabase) contiene las recetas e indica lo que aún no es extensible.

</details>

## Lo que aún no está disponible

Lo que aún falta o no se ha probado, para que puedas planificarlo.

<details><summary>Lo que falta hoy</summary>

- **La consola para despliegues autoalojados es nueva.** `mirabase web` sirve en tu máquina la consola de Mirabase Cloud, con agentes conectados, claves de API, acceso a los Spaces, miembros y revisiones, sin inicio de sesión ni facturación ([la consola](docs/sdks.md#the-console)). La CLI publicada la incluye, tanto si se instala con Homebrew o npm como desde un archivo comprimido de la versión. Un binario compilado desde el código fuente sin el paquete de la consola (un simple `go build` o `go install`) sirve en su lugar un panel más pequeño.
- **Sin comando de respaldo para Kubernetes y AWS.** `./scripts/self-host.sh backup`, `restore` y `doctor` cubren el entorno inicial y el stack de una máquina; en Kubernetes y AWS, haz las copias con las instantáneas de tu proveedor ([autoalojamiento](docs/self-hosting.md#backups)).
- **Destinos de despliegue sin probar.** La CI instala el chart de Helm en un clúster kind solo con `values-minimal.yaml`; otros valores, como la configuración por defecto con almacenamiento de objetos e índice vectorial, aún no se han ejecutado en un clúster. Windows solo tiene un informe externo del entorno inicial; no lo ejecutan los mantenedores ni la CI.
- **Los benchmarks publicados son mediciones anteriores.** Los números en [docs/benchmarks.md](docs/benchmarks.md) todavía no cumplen todas las reglas de [docs/measuring.md](docs/measuring.md): las ejecuciones de LoCoMo no tienen una partición de reserva, y el arnés de evaluación y las salidas por pregunta todavía no están en este repositorio. Las nuevas ejecuciones que sigan esas reglas los reemplazarán.
- **Entre despliegues solo se mueven los archivos.** La exportación de un Space incluye cada archivo en su ruta, en su última versión; las memorias, los textos y conversaciones añadidos con `ingest` y el historial de versiones se quedan atrás, tanto entre Mirabase Cloud y un motor autoalojado como entre dos autoalojados. Un traslado entre Mirabase Cloud y un motor autoalojado aún no se ha probado de extremo a extremo ([docs/editions.md](docs/editions.md#moving-data-between-deployments)).
- **La API es anterior a la 1.0** y puede cambiar entre versiones menores ([docs/versioning.md](docs/versioning.md)).

</details>

## Hoja de ruta y solicitudes de funciones

La [visión general de ingeniería](https://mirabase.io/roadmap/overview) relaciona cada componente con su código, su guía y lo que está planificado para él. Cuéntanos qué construir a continuación. La hoja de ruta pública en [mirabase.io/roadmap](https://mirabase.io/roadmap) muestra lo que está en curso y lo planificado; la votación abrirá allí pronto. Hasta entonces, vota a favor de una idea o propón una nueva en [Discussions > Ideas](https://github.com/mirabase/mirabase/discussions/categories/ideas). [docs/roadmap.md](docs/roadmap.md) recoge las direcciones ya decididas.

<details><summary>Solicitar una función o proponer un cambio</summary>

- **Solicitar una función:** abre una [solicitud de función](https://github.com/mirabase/mirabase/issues/new?template=feature_request.yml). Describe primero el problema que intentas resolver y después lo que te gustaría que hiciera Mirabase.
- **¿Todavía es una pregunta abierta?** Inicia una discusión en [Ideas](https://github.com/mirabase/mirabase/discussions/categories/ideas).
- Los cambios en la API pública o en el modelo de datos pasan por el proceso `rfc` de [GOVERNANCE.md](GOVERNANCE.md).

</details>

## Contribuir

Los pull requests son bienvenidos: empieza por [CONTRIBUTING.md](CONTRIBUTING.md).

<details><summary>Cómo se revisan las contribuciones y por dónde empezar</summary>

Los pull requests son bienvenidos. Por ahora, un mantenedor aplica cada pull request aprobado y lo cierra con la etiqueta `landed`, y tú figuras como coautor ([por qué](CONTRIBUTING.md#how-approved-pull-requests-reach-main-for-now)). Lee [CONTRIBUTING.md](CONTRIBUTING.md) para ver [dónde más se necesita ayuda](CONTRIBUTING.md#where-help-is-most-wanted), qué no aceptamos, la configuración, las pruebas que debes ejecutar y cómo se revisan los cambios; [triage.md](docs/community/triage.md) indica en cuánto tiempo suelen recibir respuesta los issues y los pull requests. Si usas Claude Code o Codex, leerá [AGENTS.md](AGENTS.md): dile qué quieres construir y partirá de la estructura, los comandos y las reglas de este repositorio.

</details>

## Comunidad

- Preguntas, ideas y proyectos para compartir: [Discussions](https://github.com/mirabase/mirabase/discussions)
- Errores y solicitudes de funciones: [Issues](https://github.com/mirabase/mirabase/issues)
- Reportes de seguridad: [SECURITY.md](SECURITY.md), nunca en un issue público; lo que el contenido almacenado puede hacerle a un agente: [docs/security-model.md](docs/security-model.md)
- Tokens de diseño, componentes y guía de estilo de mirabase.io y de la consola: [mirabase/design-system](https://github.com/mirabase/design-system)
- Contribución: [CONTRIBUTING.md](CONTRIBUTING.md) · [Código de conducta](CODE_OF_CONDUCT.md) · [Gobernanza](GOVERNANCE.md)
- Si Mirabase te resulta útil, dale una estrella al repositorio: ayuda a que otras personas lo encuentren

<a href="https://star-history.com/#mirabase/mirabase&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=mirabase/mirabase&type=Date&theme=dark">
    <img alt="Historial de estrellas de mirabase/mirabase: estrellas de GitHub a lo largo del tiempo" src="https://api.star-history.com/svg?repos=mirabase/mirabase&type=Date" width="600">
  </picture>
</a>

## Licencia

[Apache License 2.0](LICENSE). Consulta también [NOTICE](NOTICE). La licencia no cubre el nombre ni el logotipo de Mirabase: consulta [TRADEMARKS.md](TRADEMARKS.md).
