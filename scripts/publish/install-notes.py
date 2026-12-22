#!/usr/bin/env python3
"""The "Install this version" section of the release notes. Standard library only; run with `python3 -I`.

  install-notes.py --notes notes.md --version 0.11.0 --pyversion 0.11.0 --prerelease false \\
      --repository mirabase/mirabase --assets assets.txt --refs refs.txt [--installer] [--homebrew]

Run from the repository root (the package names and Go module paths are read from the checkout). Rewrites the notes
file: an earlier "## Install this version" section is removed and a new one is appended, so a re-run replaces it.

A line is written only for what can be installed now. npm and PyPI are asked for each package at this version: 200 is
there, 404 is not (asked once more a minute later, because a registry can answer 404 for a short while after a
publish); any other answer stops the script, so a registry outage never yields notes that silently leave a package out.
--assets lists the names of the release's files (the CLI archives are there when their SHA256SUMS is; the installer line
takes the release's install.sh when it is there), --refs the release's Go tags (refs/tags/sdk-go/vX.Y.Z,
refs/tags/clients/mirabase-cli/vX.Y.Z). --installer and --homebrew say that the release checked scripts/install.sh and
`brew install` on this version.
"""

from __future__ import annotations

import argparse
import json
import pathlib
import re
import sys
import time
import tomllib
import urllib.error
import urllib.parse
import urllib.request

HEADING = "## Install this version"
TIMEOUT = 30
RETRY_AFTER = 60


def exists(url: str) -> bool:
    """True for 200, False for 404; anything else is an error."""
    try:
        with urllib.request.urlopen(urllib.request.Request(url, method="GET"), timeout=TIMEOUT) as response:
            return response.status == 200
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return False
        raise SystemExit(f"{url}: HTTP {error.code}; not writing install lines from an answer that is not 200 or 404")
    except urllib.error.URLError as error:
        raise SystemExit(f"{url}: {error.reason}")


def npm_url(name: str, version: str) -> str:
    return f"https://registry.npmjs.org/{urllib.parse.quote(name, safe='@')}/{version}"


def pypi_url(name: str, version: str) -> str:
    return f"https://pypi.org/pypi/{name}/{version}/json"


def go_module(path: str) -> str:
    match = re.search(r"^module (\S+)$", pathlib.Path(path).read_text(), re.M)
    if not match:
        raise SystemExit(f"{path} names no module")
    return match.group(1)


def integrations() -> tuple[list[str], list[str]]:
    """The npm and PyPI names of the integration packages, as release.yml publishes them."""
    npm = []
    for path in sorted(pathlib.Path("integrations").glob("*/package.json")) + sorted(
        pathlib.Path("integrations/js").glob("*/package.json")
    ):
        package = json.loads(path.read_text())
        if not package.get("private"):
            npm.append(package["name"])
    pypi = [
        tomllib.loads(path.read_text())["project"]["name"]
        for path in sorted(pathlib.Path("integrations/python").glob("*/pyproject.toml"))
        # `[tool.mirabase] release = false` holds a package back from releases (guard.py, `released`).
        if not path.parent.name.startswith("_")
        and tomllib.loads(path.read_text())
        .get("tool", {})
        .get("mirabase", {})
        .get("release", True)
    ]
    return npm, pypi


def npm_line(name: str, version: str) -> str:
    if name == "@mirabase/mcp":
        return f"npx {name}@{version} install"
    if name == "@mirabase/migrate":
        return f"npx {name}@{version} <mem0|zep|letta|hindsight> <export file>"
    return f"npm install {name}@{version}"


def section(args: argparse.Namespace, available) -> str:
    """The section's text, or "" when nothing can be installed yet. available(kind, name) says whether a package is
    on its registry at this version."""
    v, py, repo = args.version, args.pyversion, args.repository
    refs = set(pathlib.Path(args.refs).read_text().split())
    assets = set(pathlib.Path(args.assets).read_text().split())
    npm_names, pypi_names = integrations()
    blocks = []

    sdk = []
    if available("npm", "@mirabase/sdk"):
        sdk.append(f"npm install @mirabase/sdk@{v}")
    if available("pypi", "mirabase"):
        sdk.append(f"pip install mirabase=={py}")
    if f"refs/tags/sdk-go/v{v}" in refs:
        sdk.append(f"go get {go_module('sdk-go/go.mod')}@v{v}")
    blocks.append(("The SDKs:", sdk))

    cli = []
    if available("npm", "@mirabase/cli"):
        cli.append(f"npm install -g @mirabase/cli@{v}")
    if args.homebrew and args.prerelease == "false":
        tap = f"{repo.split('/')[0]}/tap"
        # The line README.md documents and homebrew-verify runs: Homebrew 5.1 and later need the tap trusted.
        cli.append(f"brew tap {tap} && brew trust --tap {tap} && brew install {tap}/mirabase")
    if f"refs/tags/clients/mirabase-cli/v{v}" in refs:
        cli.append(f"go install {go_module('clients/mirabase-cli/go.mod')}/cmd/mirabase@v{v}")
    note = "The CLI:"
    if f"mirabase_{v}_SHA256SUMS" in assets:
        note = (
            f"The CLI. Its archives for macOS and Linux are attached below, with `mirabase_{v}_SHA256SUMS`; "
            f"`gh attestation verify <archive> --repo {repo}` checks where an archive was built."
        )
    blocks.append((note, cli))

    lines = [npm_line(name, v) for name in npm_names if available("npm", name)]
    lines += [f"pip install {name}=={py}" for name in pypi_names if available("pypi", name)]
    blocks.append(("The integrations:", lines))

    if args.installer:
        # The release's own copy, which `gh attestation verify` can check, or the tag's when the release has none.
        source = (
            f"https://github.com/{repo}/releases/download/v{v}/install.sh"
            if "install.sh" in assets
            else f"https://raw.githubusercontent.com/{repo}/v{v}/scripts/install.sh"
        )
        blocks.append(
            (
                "A self-hosted server, with the published engine image (Docker, curl and tar):",
                [f"curl -fsSL {source} | MIRABASE_VERSION={v} sh"],
            )
        )

    parts = [f"{HEADING}\n"]
    for text, block in blocks:
        if block or text.startswith("The CLI. "):
            fence = "\n".join(block)
            parts.append(f"{text}\n\n```sh\n{fence}\n```\n" if block else f"{text}\n")
    return "\n".join(parts) if len(parts) > 1 else ""


def replace_section(notes: str, new: str) -> str:
    """The notes without an earlier section (up to the next level-2 heading), with the new one at the end."""
    kept = re.sub(rf"\n*^{re.escape(HEADING)}\n.*?(?=^## |\Z)", "\n\n", notes, flags=re.M | re.S).strip("\n")
    if not kept:
        return new
    return f"{kept}\n\n{new}" if new else f"{kept}\n"


def registry_checker():
    """available(kind, name), with every 404 asked once more after RETRY_AFTER seconds."""
    answers: dict[tuple[str, str], bool] = {}

    def url(kind: str, name: str, version: str, pyversion: str) -> str:
        return npm_url(name, version) if kind == "npm" else pypi_url(name, pyversion)

    def check(args: argparse.Namespace) -> None:
        missing = []
        for kind, name in sorted(answers):
            answers[(kind, name)] = exists(url(kind, name, args.version, args.pyversion))
            if not answers[(kind, name)]:
                missing.append((kind, name))
        if missing:
            time.sleep(RETRY_AFTER)
            for kind, name in missing:
                answers[(kind, name)] = exists(url(kind, name, args.version, args.pyversion))

    return answers, check


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--notes", required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--pyversion", required=True)
    parser.add_argument("--prerelease", required=True, choices=["true", "false"])
    parser.add_argument("--repository", required=True)
    parser.add_argument("--assets", required=True)
    parser.add_argument("--refs", required=True)
    parser.add_argument("--installer", action="store_true")
    parser.add_argument("--homebrew", action="store_true")
    args = parser.parse_args()

    # First pass collects every package the section asks about, the second asks the registries once for all of them.
    answers, check = registry_checker()
    section(args, lambda kind, name: answers.setdefault((kind, name), False))
    check(args)
    new = section(args, lambda kind, name: answers[(kind, name)])

    path = pathlib.Path(args.notes)
    path.write_text(replace_section(path.read_text(), new))
    print(new or "nothing is installable yet; no install section", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
