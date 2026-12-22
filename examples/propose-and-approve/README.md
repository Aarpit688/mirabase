# Propose and approve a handbook edit

An agent suggests changing office hours. The handbook stays put until a person approves the diff.
A script plays both roles with two separate keys. You need no model or model key.

## Run on a local starter

Use Node 24, pnpm and a disposable [starter](../../docs/self-hosting.md#starter).
From the repository root, install the examples once and start the engine.

```sh
pnpm install --frozen-lockfile
node examples/scripts/setup.mjs
docker compose -f compose.quickstart.yml up -d --wait
```

Run this command from the same directory. The subshell keeps the owner's key out of your parent shell.

```sh
(
  eval "$(docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env)"
  pnpm -C examples/propose-and-approve start
)
```

If you already loaded the starter's `MIRABASE_API_URL` and `MIRABASE_API_KEY`, just run
`pnpm -C examples/propose-and-approve start`. Use a local test deployment. Each run creates a
new Space and agent identity. The Space, handbook and review history remain available to inspect.
The agent's key is limited to that Space, expires in ten minutes and is revoked when the script exits normally
or the review throws. Never give the agent the owner's key.

## Follow the three diffs

[main.ts](main.ts) uses the starter owner as reviewer and creates an agent with an editor
membership and `write_mode: "proposal"`. A person's own writes are direct. Agents can also create
files and edit their own files directly, so the reviewer writes `/handbook.md` first.

[review.ts](review.ts) has the agent read the file and submit each edit with the ETag it read.
The reviewer prints the diff and checks that submitting alone left the current version untouched.

| Agent suggests | Reviewer does | Published office hours |
| --- | --- | --- |
| 9 → 10 | Approves, creating a new version | 10 |
| 10 → 6 | Rejects, keeping the same version | 10 |
| 10 → 11 | Edits the same line to 8, then tries to approve | 8 |

The last approval gets `409 proposal_conflict`. The reviewer rejects the stale proposal. To try
again, the agent would read the latest file and submit a fresh edit.

Use a [proposal](../../docs/access-and-reviews.md#reviews) for a decision on one file.
Choose [branch review](../branch-review/) for several related edits that should merge together.

## Check offline

After installation, the test uses the real SDK with an in-memory transport. No starter or keys are needed.

```sh
pnpm -C examples/propose-and-approve typecheck
pnpm -C examples/propose-and-approve test
```
