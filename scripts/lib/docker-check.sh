# shellcheck shell=bash
# shellcheck disable=SC2034  # DOCKER_PROBLEM, DOCKER_ADVICE and DOCKER_COMPOSE_VERSION are read by the scripts that source this file
# Docker checks shared by scripts/self-host.sh and scripts/setup-models.sh, kept apart so a test can call them against a
# stand-in `docker`. scripts/install.sh runs before the rest of the repository is downloaded, so it repeats the first
# two checks in its own words, and the tests run the same failures through both.
# Bash 3.2 (macOS): no associative arrays, no ${var,,}.
#
# Each check returns 0 when all is well. Otherwise it returns 1 and sets DOCKER_PROBLEM (one word, for tests and
# callers) and DOCKER_ADVICE (one line: what is wrong and the command that fixes it).

DOCKER_MIN_COMPOSE="2.24.0"

# docker_platform: macos, wsl or linux (anything else is treated as Linux).
docker_platform() {
  case "$(uname -s 2>/dev/null)" in
    Darwin) echo macos ;;
    *) if grep -qi microsoft /proc/version 2>/dev/null; then echo wsl; else echo linux; fi ;;
  esac
}

docker_install_advice() {
  case "$(docker_platform)" in
    macos) echo "install Docker Desktop, OrbStack or Colima ('brew install colima docker docker-compose', then 'colima start')" ;;
    wsl) echo "install Docker Desktop for Windows and turn on its WSL integration for this distribution (Settings, Resources, WSL integration), or Docker Engine inside WSL: https://docs.docker.com/engine/install/" ;;
    *) echo "install Docker Engine and its Compose plugin for your distribution: https://docs.docker.com/engine/install/ (the docker-ce and docker-compose-plugin packages; Docker Desktop for Linux works too)" ;;
  esac
}

docker_start_advice() {
  case "$(docker_platform)" in
    macos) echo "start Docker Desktop, OrbStack or Colima ('colima start') and run this again" ;;
    wsl) echo "start Docker Desktop on Windows (with WSL integration on for this distribution), or 'sudo service docker start' for Docker Engine inside WSL, and run this again" ;;
    *) echo "start it with 'sudo systemctl start docker' ('sudo systemctl enable --now docker' also starts it at boot; rootless Docker: 'systemctl --user start docker') and run this again" ;;
  esac
}

# docker_info_problem <error text of `docker info`>: permission, not-running or unreachable. Kept apart from the call so
# the test can feed it the messages different Docker versions print.
docker_info_problem() {
  local text
  text=$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')
  case "$text" in
    *"permission denied"*) echo permission ;;
    *"cannot connect to the docker daemon"*|*"is the docker daemon running"*|*"connection refused"*|*"no such file or directory"*|*"the system cannot find the file specified"*) echo not-running ;;
    *) echo unreachable ;;
  esac
}

# docker_daemon_check: docker is installed and this user can reach its daemon.
docker_daemon_check() {
  DOCKER_PROBLEM="" DOCKER_ADVICE=""
  if ! command -v docker >/dev/null 2>&1; then
    DOCKER_PROBLEM=missing
    DOCKER_ADVICE="Docker is not installed (no 'docker' command on PATH): $(docker_install_advice)"
    return 1
  fi
  local version error socket
  # `docker info` prints the client half to standard output and the daemon error to standard error. Some builds
  # (Debian's docker.io 26) exit 0 when they cannot reach the daemon and print an empty version, so an empty version
  # is a failure too; the second call, made only then, collects the error text.
  version=$(docker info --format '{{.ServerVersion}}' 2>/dev/null </dev/null) && [ -n "$version" ] && return 0
  error=$(docker info --format '{{.ServerVersion}}' 2>&1 >/dev/null </dev/null || true)
  [ -n "$error" ] || error="it reported no server version"
  DOCKER_PROBLEM=$(docker_info_problem "$error")
  socket=$(printf '%s' "$error" | sed -n 's#.*unix://\([^ :"]*\).*#\1#p' | head -n 1)
  socket=${socket%.}   # "… at unix:///var/run/docker.sock. Is the docker daemon running?"
  case "$DOCKER_PROBLEM" in
    permission)
      DOCKER_ADVICE="Docker is running, but this user may not use its socket (permission denied on ${socket:-the Docker socket}). \
Add the user to the docker group with 'sudo usermod -aG docker \$USER', then log out and back in (or run 'newgrp docker' \
in this shell) and run this again. Membership of that group is equivalent to root; rootless Docker avoids that: \
https://docs.docker.com/engine/security/rootless/"
      ;;
    not-running)
      DOCKER_ADVICE="Docker is installed but its daemon is not running (nothing answers at ${socket:-the Docker socket}${DOCKER_HOST:+, DOCKER_HOST=$DOCKER_HOST}): $(docker_start_advice)"
      ;;
    *)
      DOCKER_ADVICE="Docker is installed but 'docker info' fails: $(printf '%s' "$error" | head -n 1)${DOCKER_HOST:+ (DOCKER_HOST=$DOCKER_HOST)}. 'docker context ls' shows which daemon it talks to"
      ;;
  esac
  return 1
}

# docker_compose_check [minimum]: the Compose plugin (`docker compose`, not the old `docker-compose`) is installed and
# new enough. Needs no daemon. Sets DOCKER_COMPOSE_VERSION when it is installed.
docker_compose_check() {
  local need=${1:-$DOCKER_MIN_COMPOSE} standalone=""
  DOCKER_PROBLEM="" DOCKER_ADVICE="" DOCKER_COMPOSE_VERSION=""
  if ! DOCKER_COMPOSE_VERSION=$(docker compose version --short 2>/dev/null </dev/null) || [ -z "$DOCKER_COMPOSE_VERSION" ]; then
    DOCKER_COMPOSE_VERSION=""
    command -v docker-compose >/dev/null 2>&1 && standalone=" ('docker-compose' is installed, but the scripts use the plugin, 'docker compose')"
    DOCKER_PROBLEM=compose-missing
    case "$(docker_platform)" in
      macos) DOCKER_ADVICE="Docker Compose v2 is not installed$standalone: Docker Desktop and OrbStack include it; with Colima, 'brew install docker-compose' and follow its note to add it to ~/.docker/config.json" ;;
      *) DOCKER_ADVICE="Docker Compose v2 is not installed$standalone: install the docker-compose-plugin package from Docker's repository (https://docs.docker.com/compose/install/linux/)" ;;
    esac
    return 1
  fi
  DOCKER_COMPOSE_VERSION=${DOCKER_COMPOSE_VERSION#v}
  if ! docker_version_at_least "$DOCKER_COMPOSE_VERSION" "$need"; then
    DOCKER_PROBLEM=compose-old
    DOCKER_ADVICE="Docker Compose $DOCKER_COMPOSE_VERSION is older than $need (optional env files, --wait): update Docker Desktop, or the docker-compose-plugin package"
    return 1
  fi
  return 0
}

# docker_version_at_least <have> <need>: compares dotted numbers; anything after the third number is ignored.
docker_version_at_least() {
  local have=${1#v} need=$2 i h n
  for i in 1 2 3; do
    h=$(printf '%s' "$have" | cut -d. -f"$i" | sed 's/[^0-9].*//'); n=$(printf '%s' "$need" | cut -d. -f"$i")
    h=${h:-0}; n=${n:-0}
    [ "$h" -gt "$n" ] && return 0
    [ "$h" -lt "$n" ] && return 1
  done
  return 0
}

# ---- container network ------------------------------------------------------------------------------------------------
#
# A host firewall can drop what containers send while the host itself is fine: a FORWARD policy of DROP in the iptables
# table that Docker does not write to (iptables-legacy next to nftables), or firewalld or ufw rules. Then the embedding
# model download times out and the engine cannot reach PostgreSQL, and the logs say only "timeout expired" and
# "engine is unhealthy". `self-host.sh doctor` runs curl in throwaway containers and compares with the host.

# probe_outcome <curl exit code>: what a curl run says about the path. In a container: 125 to 127 are Docker's own
# (the image could not be pulled or started), not curl's.
probe_outcome() {
  case "$1" in
    0) echo reached ;;
    6) echo unresolved ;;
    7) echo refused ;;
    28) echo timeout ;;
    125|126|127) echo not-run ;;
    # 52 (empty reply), 56 (connection reset) and the TLS and HTTP errors all mean the peer was reached.
    *) echo reached ;;
  esac
}

# container_network_verdict <host to internet> <container to internet> <container to postgres>: each a curl exit code,
# or "-" when not tried. Prints one of: ok, dropped-between-containers, refused-between-containers,
# dropped-outbound, container-dns, offline, not-run.
container_network_verdict() {
  local host=$1 out=$2 inner=$3 inner_outcome="-" out_outcome="-" host_outcome="-"
  [ "$inner" = - ] || inner_outcome=$(probe_outcome "$inner")
  [ "$out" = - ] || out_outcome=$(probe_outcome "$out")
  [ "$host" = - ] || host_outcome=$(probe_outcome "$host")
  case "$inner_outcome" in
    timeout) echo dropped-between-containers; return ;;
    refused) echo refused-between-containers; return ;;
  esac
  case "$out_outcome" in
    reached) echo ok ;;
    -|not-run) if [ "$inner_outcome" = reached ]; then echo ok; else echo not-run; fi ;;
    *)
      if [ "$host_outcome" != reached ]; then echo offline
      elif [ "$out_outcome" = unresolved ]; then echo container-dns
      else echo dropped-outbound; fi
      ;;
  esac
}

# ---- the running Compose project ---------------------------------------------------------------------------------------
#
# A stack started with `docker compose -p NAME` (or COMPOSE_PROJECT_NAME=NAME) is invisible to a later command run
# without that name: Compose looks for the default project and finds nothing. When no name is set anywhere, the scripts
# ask Docker which Mirabase projects run: those with a running `engine` service started from a Compose file of the
# given name. Exactly one is used; with none or several, nothing is chosen and -p decides.

# compose_running_projects <compose file name> [checkout directory]: the projects, one per line, sorted and unique.
# With a directory, only the projects started from it (the self-host stack keeps its key in that checkout's .self-host/);
# the directory is compared as given and with its symbolic links resolved, as Compose may record either.
compose_running_projects() {
  local file=$1 dir=${2:-} real=""
  [ -z "$dir" ] || real=$(cd "$dir" 2>/dev/null && pwd -P) || real=""
  docker ps --filter label=com.docker.compose.service=engine \
    --format '{{.Label "com.docker.compose.project"}}	{{.Label "com.docker.compose.project.config_files"}}	{{.Label "com.docker.compose.project.working_dir"}}' \
    2>/dev/null </dev/null \
    | awk -F '\t' -v file="$file" -v dir="$dir" -v real="$real" '
        $1 == "" { next }
        dir != "" && $3 != dir && $3 != real { next }
        { n = split($2, files, ","); for (i = 1; i <= n; i++) { m = split(files[i], parts, "/"); if (parts[m] == file) { print $1; break } } }' \
    | sort -u
}

# compose_published_port <project> <container port>: the host port the project's engine publishes it on, or nothing.
compose_published_port() {
  local container
  container=$(docker ps -q --filter "label=com.docker.compose.project=$1" --filter label=com.docker.compose.service=engine 2>/dev/null </dev/null | head -n 1)
  [ -n "$container" ] || return 0
  docker port "$container" "$2/tcp" 2>/dev/null </dev/null | sed -n 's/.*:\([0-9][0-9]*\)$/\1/p' | head -n 1
}
