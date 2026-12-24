#!/usr/bin/env python3
"""Release guards for .github/workflows/release.yml. Standard library only; run with `python3 -I`.

  guard.py versions --tag v0.11.0
      The tag names a version, and every place that carries the release version says the same: the engine, the
      workspace packages, the API document, the MCP Registry entry, the TypeScript, Python and Go SDKs, the
      integrations (with the SDK range they accept), and both changelogs. The READMEs that say what to install (they ship in the packages) name no
      release candidate but this tag's, and for a final version no `@next`. Prints KEY=VALUE lines for $GITHUB_OUTPUT:
      version, pyversion, prerelease.

  guard.py published --dir release --version 0.11.0 [--sums-url URL]
      A published file never changes. For each built file, looks it up where it may already be: PyPI, the npm
      registry and the website's SHA256SUMS (the same bytes are served there). Absent: publish it. Present with the same
      bytes: skip it, so a release whose run failed halfway can be re-run. Present with other bytes: fail; the fix is a
      new version, never a re-upload. Prints KEY=VALUE lines: pypi=publish|skip, npm=publish|skip, npm_tag=<dist-tag>.

  guard.py published --integrations --dir release-integrations --version 0.11.0
      The same for the integration packages (scripts/publish/build-integrations.sh): every package of integrations/
      must have been built, and each file is looked up on npm or PyPI by the name it carries. Prints pypi=publish|skip,
      npm=publish|skip, npm_pending=<the tarballs not on npm yet, space-separated> and npm_tags=<name>=<dist-tag> ....

  guard.py dist-tags --version 0.11.0 NAME...
      The npm dist-tag each package publishes this version under: `latest` for a final version; for a release candidate
      `next` when the package already has a final version, else `latest`. Prints npm_tags=<name>=<dist-tag> ....

The CLI and the image have their own guards: GoReleaser refuses to upload over an existing release asset, and
release-image.yml refuses a tag that is already in the registry.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import pathlib
import re
import sys
import tarfile
import tomllib
import urllib.error
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[2]
VERSION_RE = re.compile(r"^(\d+)\.(\d+)\.(\d+)(?:-rc\.(\d+))?$")
NPM_PACKAGE = "@mirabase/sdk"
# The default of the engine image line in the Compose files; group 1 is its tag (`local` when it is built here).
ENGINE_IMAGE = r"^  image: \$\{MIRABASE_IMAGE:-(?:ghcr\.io/mirabase/)?mirabase-engine:([^@}]+)"
PYPI_PROJECT = "mirabase"
# The texts that tell a reader what to install. The package READMEs ship inside the npm and PyPI packages, so a stale
# line there is published with the version and cannot be changed afterwards.
INSTALL_TEXT = (
    "README.md",
    "docs/i18n/README.*.md",
    "docs/sdks.md",
    "sdk/README.md",
    "sdk-python/README.md",
    "sdk-go/README.md",
    "integrations/**/README.md",
    "clients/mirabase-cli/**/README.md",
)
# A release candidate in either spelling: npm's 0.11.0-rc.3 or Python's 0.11.0rc3.
CANDIDATE = re.compile(r"(?<![\d.])\d+\.\d+\.\d+(?:-rc\.\d+|rc\d+)(?!\d)")


def fail(message: str) -> None:
    print(f"release guard: {message}", file=sys.stderr)
    sys.exit(1)


def py_version(version: str) -> str:
    return re.sub(r"-rc\.(\d+)$", r"rc\1", version)


def read(path: str) -> str:
    return (ROOT / path).read_text(encoding="utf-8")


def find(pattern: str, path: str) -> str | None:
    match = re.search(pattern, read(path), re.MULTILINE)
    return match.group(1) if match else None


def integration_packages() -> tuple[list[pathlib.Path], list[pathlib.Path]]:
    """The published integrations: npm package folders and Python project folders (`_`-prefixed folders are shared code)."""
    base = ROOT / "integrations"
    npm = [path.parent for path in sorted(base.glob("js/*/package.json")) if not path.parent.name.startswith("_")]
    npm += [base / name for name in ("mcp", "migrate") if (base / name / "package.json").is_file()]
    npm = [folder for folder in npm if not json.loads((folder / "package.json").read_text(encoding="utf-8")).get("private")]
    python = [
        path.parent
        for path in sorted(base.glob("python/*/pyproject.toml"))
        if not path.parent.name.startswith("_") and released(path)
    ]
    return npm, python


def released(pyproject: pathlib.Path) -> bool:
    """False for a Python integration held back from releases: `[tool.mirabase] release = false` in its pyproject. CI
    still tests it; the release does not build, check or upload it."""
    return tomllib.loads(pyproject.read_text(encoding="utf-8")).get("tool", {}).get("mirabase", {}).get("release", True)


def integration_versions(version: str, pyver: str) -> list[str]:
    """What in the integrations does not carry the release version or take the SDK of this release."""
    major, minor = (int(part) for part in version.split(".")[:2])
    npm_range = f">={version} <{major}.{minor + 1}.0"
    py_range = f"mirabase>={pyver},<{major}.{minor + 1}"
    wrong = []
    npm, python = integration_packages()
    for folder in npm:
        path = str((folder / "package.json").relative_to(ROOT))
        pkg = json.loads(read(path))
        if pkg.get("version") != version:
            wrong.append(f"{path}: {pkg.get('version')} (want {version})")
        for field in ("peerDependencies", "dependencies"):
            have = pkg.get(field, {}).get("@mirabase/sdk")
            if have is not None and have != npm_range:
                wrong.append(f"{path}: {field} @mirabase/sdk {have} (want {npm_range})")
    for folder in python:
        path = str((folder / "pyproject.toml").relative_to(ROOT))
        have = find(r'^version = "([^"]+)"', path)
        if have != pyver:
            wrong.append(f"{path}: {have or 'no version found'} (want {pyver})")
        # Exactly one requirement names the SDK, however it is spelled (`Mirabase >= 0.11`, `mirabase[x]`), and it is
        # the range of this release.
        dependencies = tomllib.loads(read(path)).get("project", {}).get("dependencies", [])
        sdk = [item for item in dependencies if re.sub(r"[-_.]+", "-", re.match(r"\s*([A-Za-z0-9._-]*)", item).group(1)).lower() == "mirabase"]
        if sdk != [py_range]:
            wrong.append(f"{path}: SDK requirement {sdk or 'missing'} (want ['{py_range}'])")
        # PyPI refuses an upload with a Private classifier, and a License classifier next to the `license` expression.
        for classifier in re.findall(r'"((?:Private|License) :: [^"]*)"', read(path)):
            wrong.append(f"{path}: classifier {classifier!r} (PyPI refuses it)")
        for init in sorted(folder.glob("src/*/__init__.py")):
            init_path = str(init.relative_to(ROOT))
            have = find(r'^__version__ = "([^"]+)"', init_path)
            if have != pyver:
                wrong.append(f"{init_path}: {have or 'no __version__ found'} (want {pyver})")
    if not npm or not python:
        wrong.append("integrations/: no package found")
    return wrong


def stale_install_text(version: str, pyver: str) -> list[str]:
    """Install lines that are wrong for this tag: another release candidate, or `@next` in a final release.

    A final release publishes to `latest` and leaves `next` on the last candidate, so `@next` would install that.
    """
    wrong = []
    paths = sorted({path for pattern in INSTALL_TEXT for path in ROOT.glob(pattern)})
    for path in paths:
        relative = path.relative_to(ROOT)
        if not path.is_file() or {"node_modules", ".sdk", "dist", ".venv"} & set(relative.parts):
            continue
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
            for named in sorted(set(CANDIDATE.findall(line)) - {version, pyver}):
                wrong.append(f"{relative}:{number}: names {named}, a release candidate other than this tag's")
            if "-rc." not in version and "@next" in line:
                wrong.append(f"{relative}:{number}: @next, which a final release does not move (name the package alone)")
    return wrong


def changelog_entry(path: str, heading: re.Pattern[str]) -> str | None:
    lines = read(path).splitlines()
    for index, line in enumerate(lines):
        if heading.match(line):
            body = []
            for rest in lines[index + 1 :]:
                if rest.startswith("## "):
                    break
                body.append(rest)
            return "\n".join(body)
    return None


def versions(tag: str) -> None:
    if not tag.startswith("v") or not VERSION_RE.match(tag[1:]):
        fail(f"tag {tag} is not vX.Y.Z or vX.Y.Z-rc.N")
    version = tag[1:]
    pyver = py_version(version)

    expected = {
        "apps/mirabase-engine/package.json": (r'^  "version": "([^"]+)"', version),
        "apps/mirabase-engine/src/version.ts": (r'MIRABASE_ENGINE_VERSION = "([^"]+)"', version),
        "sdk/package.json": (r'^  "version": "([^"]+)"', version),
        "sdk/src/developer/version.ts": (r'SDK_VERSION = "([^"]+)"', version),
        "sdk-python/src/mirabase/_version.py": (r'^__version__ = "([^"]+)"', pyver),
        "sdk-python/pyproject.toml": (r'^version = "([^"]+)"', pyver),
        "sdk-go/version.go": (r'^const Version = "([^"]+)"', version),
        # The API document: its version is the `@info` of the TypeSpec source, and the spec package carries the same.
        "schema/package.json": (r'^  "version": "([^"]+)"', version),
        "schema/developer.tsp": (r'@info\(#\{ version: "([^"]+)" \}\)', version),
        # The MCP Registry entry of Mirabase Cloud's endpoint (.github/workflows/mcp-registry.yml publishes it).
        "server.json": (r'^  "version": "([^"]+)"', version),
        # The image tag a checkout of this tag deploys: the chart's default and the AWS template's default.
        "deploy/helm/mirabase/Chart.yaml": (r'^appVersion: "([^"]+)"', version),
        "deploy/aws/mirabase.yaml": (r"Default: ghcr\.io/mirabase/mirabase-engine:(\S+)", version),
        # The engine image of the two Compose files: built from this checkout (`local`), or this release's published
        # image by tag (docs/releasing.md, step 1). The digest is pinned on main only after the image is out, so a tag
        # still naming the previous release's image would run that engine and its migrations under this release.
        "compose.quickstart.yml": (ENGINE_IMAGE, (version, "local")),
        "docker-compose.yml": (ENGINE_IMAGE, (version, "local")),
    }
    for package in sorted((ROOT / "packages").glob("*/package.json")):
        expected[str(package.relative_to(ROOT))] = (r'^  "version": "([^"]+)"', version)

    wrong = integration_versions(version, pyver) + stale_install_text(version, pyver)
    for path, (pattern, want) in expected.items():
        if not (ROOT / path).exists():
            wrong.append(f"{path}: missing")
            continue
        have = find(pattern, path)
        accepted = want if isinstance(want, tuple) else (want,)
        if have not in accepted:
            wrong.append(f"{path}: {have or 'no version found'} (want {' or '.join(accepted)})")
    if wrong:
        fail(f"{tag} does not match the source:\n  " + "\n  ".join(wrong))

    entry = changelog_entry("CHANGELOG.md", re.compile(rf"^## \[{re.escape(version)}\]"))
    if entry is None:
        fail(f"CHANGELOG.md has no entry ## [{version}]")
    if not re.search(r"^## \[" + re.escape(version) + r"\] - \d{4}-\d{2}-\d{2}$", read("CHANGELOG.md"), re.MULTILINE):
        fail(f"CHANGELOG.md entry {version} has no release date")
    for section in ("### Breaking changes", "### Migrations"):
        if section not in entry:
            fail(f"CHANGELOG.md entry {version} has no '{section}' section (write 'None' when there is nothing)")
    # The same rule as release-go-sdk.yml (`grep -qxF "## $VERSION"`), which runs after npm and PyPI are published.
    if changelog_entry("sdk-go/CHANGELOG.md", re.compile(rf"^## {re.escape(version)}$")) is None:
        fail(f"sdk-go/CHANGELOG.md has no heading exactly '## {version}'")

    prerelease = "-rc." in version
    print(f"version={version}")
    print(f"pyversion={pyver}")
    print(f"prerelease={'true' if prerelease else 'false'}")


def fetch(url: str) -> bytes | None:
    """GET a public URL. None on 404; any other failure stops the release (a guard that cannot look must not pass)."""
    request = urllib.request.Request(url, headers={"User-Agent": "mirabase-release-guard", "Accept": "*/*"})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.read()
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return None
        fail(f"{url}: HTTP {error.code}")
    except (urllib.error.URLError, TimeoutError) as error:
        fail(f"{url}: {error}")
    return None


def digest(path: pathlib.Path, name: str) -> str:
    return hashlib.new(name, path.read_bytes()).hexdigest()


def npm_integrity(path: pathlib.Path) -> str:
    return "sha512-" + base64.b64encode(hashlib.sha512(path.read_bytes()).digest()).decode()


def npm_dist_tag(version: str, packument: dict) -> str:
    """The dist-tag to publish VERSION of a package under, given its packument ({} when it is not on npm yet).

    A final version goes to `latest`. A release candidate goes to `next` when the package already has a final version,
    so a plain `npm install` keeps that; a package with candidates only takes `latest`, or a plain install would keep
    resolving the candidate its first publish tagged, however old.
    """
    if "-rc." not in version:
        return "latest"
    return "next" if any("-" not in have for have in packument.get("versions", {})) else "latest"


def packument_of(name: str) -> dict:
    """The npm registry's document of a package; {} when it does not exist (any other failure stops the release)."""
    body = fetch(f"https://registry.npmjs.org/{urllib.parse.quote(name, safe='@')}")
    return json.loads(body) if body else {}


def dist_tags(version: str, names: list[str]) -> None:
    if not VERSION_RE.match(version):
        fail(f"{version} is not X.Y.Z or X.Y.Z-rc.N")
    print("npm_tags=" + " ".join(f"{name}={npm_dist_tag(version, packument_of(name))}" for name in names))


def packed_name(path: pathlib.Path) -> tuple[str, str]:
    """The name and version an npm tarball carries in package/package.json."""
    with tarfile.open(path, "r:gz") as archive:
        member = archive.extractfile("package/package.json")
        if member is None:
            fail(f"{path.name} has no package/package.json")
        pkg = json.load(member)
    return pkg["name"], pkg["version"]


def published_integrations(directory: str, version: str) -> None:
    out = pathlib.Path(directory)
    pyver = py_version(version)
    npm, python = integration_packages()
    tarballs = sorted(out.glob("*.tgz"))
    names = {}
    for path in tarballs:
        name, have = packed_name(path)
        if have != version:
            fail(f"{path.name} carries {name}@{have} (want {version})")
        names[name] = path
    wanted = {json.loads((folder / "package.json").read_text(encoding="utf-8"))["name"] for folder in npm}
    if set(names) != wanted:
        fail(f"built npm packages {sorted(names)} are not the integrations {sorted(wanted)}")

    projects = {}
    for folder in python:
        project = find(r'^name = "([^"]+)"', str((folder / "pyproject.toml").relative_to(ROOT)))
        stem = re.sub(r"[-_.]+", "_", project or "").lower()
        files = [out / f"{stem}-{pyver}-py3-none-any.whl", out / f"{stem}-{pyver}.tar.gz"]
        for path in files:
            if not path.is_file():
                fail(f"{path} was not built")
        projects[project] = files
    # The publish steps take every wheel, sdist and tarball in the folder, so nothing else may be in it.
    built = {path.name for path in names.values()} | {path.name for files in projects.values() for path in files}
    extra = sorted(entry.name for entry in out.iterdir() if entry.name not in built | {"SHA256SUMS"})
    if extra:
        fail(f"{out} holds files that are not the integration packages of {version}: {extra}")

    conflicts: list[str] = []
    pypi_missing = False
    for project, files in projects.items():
        body = fetch(f"https://pypi.org/pypi/{urllib.parse.quote(project)}/{urllib.parse.quote(pyver)}/json")
        on_pypi = {item["filename"]: item["digests"]["sha256"] for item in json.loads(body)["urls"]} if body else {}
        for path in files:
            if path.name not in on_pypi:
                pypi_missing = True
            elif on_pypi[path.name] != digest(path, "sha256"):
                conflicts.append(f"{path.name} is already on PyPI with other bytes")

    pending = []
    tags = []
    for name, path in sorted(names.items()):
        packument = packument_of(name)
        tags.append(f"{name}={npm_dist_tag(version, packument)}")
        entry = packument.get("versions", {}).get(version)
        if entry is None:
            if version in packument.get("time", {}):
                conflicts.append(f"{name}@{version} was published and removed; npm never accepts that version again")
            pending.append(path.name)
        elif entry["dist"]["integrity"] != npm_integrity(path):
            conflicts.append(f"{name}@{version} is already on npm with other bytes")

    if conflicts:
        fail("a published file cannot change; release a new version instead:\n  " + "\n  ".join(conflicts))
    print(f"pypi={'publish' if pypi_missing else 'skip'}")
    print(f"npm={'publish' if pending else 'skip'}")
    print(f"npm_pending={' '.join(pending)}")
    print(f"npm_tags={' '.join(tags)}")


def published(directory: str, version: str, sums_url: str | None) -> None:
    out = pathlib.Path(directory)
    pyver = py_version(version)
    tgz = out / f"mirabase-sdk-{version}.tgz"
    python_files = [out / f"mirabase-{pyver}-py3-none-any.whl", out / f"mirabase-{pyver}.tar.gz"]
    for path in [tgz, *python_files]:
        if not path.is_file():
            fail(f"{path} was not built")

    conflicts: list[str] = []
    present: dict[str, bool] = {}

    def compare(where: str, name: str, have: str, want: str) -> None:
        if have == want:
            present[name] = True
        else:
            conflicts.append(f"{name} is already on {where} with other bytes ({have[:16]}…, built {want[:16]}…)")

    # PyPI: the JSON API lists the files of a release with their SHA-256.
    body = fetch(f"https://pypi.org/pypi/{PYPI_PROJECT}/{urllib.parse.quote(pyver)}/json")
    on_pypi = {item["filename"]: item["digests"]["sha256"] for item in json.loads(body)["urls"]} if body else {}
    for path in python_files:
        if path.name in on_pypi:
            compare("PyPI", path.name, on_pypi[path.name], digest(path, "sha256"))
    missing_on_pypi = [path.name for path in python_files if path.name not in on_pypi]
    if on_pypi and missing_on_pypi:
        # PyPI keeps a deleted file's name reserved; a partial release is finished by uploading the rest.
        print(f"release guard: PyPI has {pyver} without {', '.join(missing_on_pypi)}; the rest will be uploaded", file=sys.stderr)

    # npm: the packument lists each version's tarball integrity (sha512).
    packument = packument_of(NPM_PACKAGE)
    entry = packument.get("versions", {}).get(version)
    if entry is not None:
        compare("npm", tgz.name, entry["dist"]["integrity"], npm_integrity(tgz))
    if version in packument.get("time", {}) and entry is None:
        conflicts.append(f"{NPM_PACKAGE}@{version} was published and removed; npm never accepts that version again")

    # The website serves the same files; its SHA256SUMS is append-only like the registries.
    if sums_url:
        body = fetch(sums_url)
        if body is None:
            fail(f"{sums_url}: not found")
        listed = {}
        for line in body.decode("utf-8").splitlines():
            parts = line.split()
            if len(parts) == 2:
                listed[parts[1].lstrip("*")] = parts[0]
        for path in [tgz, *python_files]:
            if path.name in listed:
                compare("the website", path.name, listed[path.name], digest(path, "sha256"))
    else:
        print("release guard: no website SHA256SUMS to check against (MIRABASE_SITE_SUMS_URL is empty)", file=sys.stderr)

    if conflicts:
        fail("a published file cannot change; release a new version instead:\n  " + "\n  ".join(conflicts))

    pypi_done = all(path.name in on_pypi for path in python_files)
    print(f"pypi={'skip' if pypi_done else 'publish'}")
    print(f"npm={'skip' if entry is not None else 'publish'}")
    print(f"npm_tag={npm_dist_tag(version, packument)}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    check = commands.add_parser("versions")
    check.add_argument("--tag", required=True)
    look = commands.add_parser("published")
    look.add_argument("--dir", required=True)
    look.add_argument("--version", required=True)
    look.add_argument("--sums-url", default="")
    look.add_argument("--integrations", action="store_true", help="the integration packages, not the SDKs")
    tag = commands.add_parser("dist-tags")
    tag.add_argument("--version", required=True)
    tag.add_argument("names", nargs="+")
    args = parser.parse_args()
    if args.command == "versions":
        versions(args.tag)
    elif args.command == "dist-tags":
        dist_tags(args.version, args.names)
    elif args.integrations:
        published_integrations(args.dir, args.version)
    else:
        published(args.dir, args.version, args.sums_url or None)


if __name__ == "__main__":
    main()
