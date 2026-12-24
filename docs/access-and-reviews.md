# Members, Space access and reviews

Who may use an engine, what each member may do in a Space, and how a change an agent proposes gets approved. The console has a page for each: **Members**, **Manage access** on the Spaces page, and **Reviews**. Everything on them is an API call you can make yourself; the calls are listed with each page.

On a self-hosted engine, open the console with `mirabase web` ([the console](sdks.md#the-console)). Members is a page of the self-hosted console; Mirabase Cloud has Team in its place, where people are invited to an account. Space access is in both. Reviews is a page of the self-hosted console; on Mirabase Cloud, proposals are reviewed with an API key ([below](#reviews)).

| Page | Where | What it does |
|---|---|---|
| Members | Self-hosted console, under Manage | Lists the people and agents of the engine, adds a person, changes capabilities, removes access |
| Manage access | Spaces page, both editions | Sets each member's role, write mode and folders in one Space |
| Reviews | Self-hosted console, under Manage | Lists the file changes that wait for a decision, shows each as a diff, approves or rejects |

## The model in four terms

- A **principal** is a person or an agent. Every API key belongs to one principal, and a request acts as that principal.
- **Capabilities** say which kinds of operation a principal may use at all: `knowledge:read`, `knowledge:answer`, `knowledge:write`, `knowledge:manage`, `memory:candidate`, `memory:confirm`. A key can hold fewer than its principal, never more.
- A **Space membership** gives a principal a role in one Space: owner, editor or viewer. It can also limit the member to a read folder and a write folder.
- The **write mode** of a membership applies to agents. `direct`: the agent's writes change files at once. `proposal`: when the agent edits a file another member wrote, the change is kept as a proposal until a reviewer decides.

The principal that the root key belongs to is the engine's Owner (role `tenant_admin`). Only the Owner's key reads and changes the list of principals.

## Members

Start the console with the root key (`eval "$(./scripts/self-host.sh client-env)"`, then `mirabase web`) and open **Members**.

Each row is a principal: its ID, whether it is a person or an agent, its capabilities, how many live API keys it has, the Spaces it is a member of, and when it was added. The Owner's row cannot be changed. Agents are listed here; where the console has a Connected agents page, their row links to it.

| Action | What the console sends |
|---|---|
| Add person | `POST /v2/principals` with `{"kind": "human", "grant_capabilities": [...]}`, then `POST /v2/api-keys` with `actor_id` set to the new principal |
| Issue key | `POST /v2/api-keys` with `actor_id` |
| Change capabilities | `PATCH /v2/principals/{id}` with `grant_capabilities` |
| Remove access | `DELETE /v2/api-keys/{id}` for each live key, `DELETE /v2/spaces/{space_id}/members/{principal_id}` for each membership in a Space the console's key owns |

The console offers only the capabilities its own key holds: you cannot grant what you do not have. A key for a member is offered only the capabilities both the member and the console's key hold. If a member holds a capability the console's key lacks, the engine refuses any change to that member's capabilities, and the form says so instead of saving. A new key is shown once; copy it and send it to the person. A change of capabilities applies to the member's existing keys from their next request.

Removing access revokes the member's keys and removes their memberships in the Spaces the console's key owns: the engine lets only a Space's owner remove a member. Memberships in Spaces the key can see but does not own are named before and after the removal and stay until that Space's owner removes them; memberships in Spaces the key cannot see are not listed and are not removed. Every key and membership is tried even when one is refused; the message afterwards names what remains. Issuing the member a new key later gives back the memberships that remain. The principal stays in the list, without keys: principals cannot be deleted, so the files and memories the member wrote keep their author. Spaces the member owns are not changed.

The same with `curl`:

```bash
# Add a person who may read, and issue their key.
curl -sS -X POST "$MIRABASE_API_URL/v2/principals" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: application/json" \
  -d '{"kind": "human", "grant_capabilities": ["knowledge:read"]}'
# => {"id": "prn_...", "kind": "human", "capabilities": ["knowledge:read"], ...}

curl -sS -X POST "$MIRABASE_API_URL/v2/api-keys" \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: application/json" \
  -d '{"actor_id": "prn_...", "name": "laptop", "grant_capabilities": ["knowledge:read"]}'
# => {"id": "...", "token": "...", ...}   The token is returned once.
```

Only a principal with `tenant_admin` can create principals or issue keys. Creating a principal needs a key of that principal that is not limited to Spaces or to a metadata scope. Issuing keys for another principal needs a key that is not narrowed in any way (Spaces, metadata scope, or fewer capabilities than its principal): the root key, or an unrestricted key of a `tenant_admin` principal. A narrowed key of a `tenant_admin` principal can issue keys only for its own principal, no wider than itself, and gets `403` for any other principal; a key limited to Spaces also gets `403` when it creates a principal; a key with a metadata scope cannot issue keys.

Request bodies say `grant_capabilities` and `actor_id`. A body that carries `capabilities` or `principal_id` is refused with `403 identity_override`.

## Space access

On the **Spaces** page, choose **Manage access** for a Space. The panel lists the members of that Space.

| Column | Meaning |
|---|---|
| Role | Owner, editor (reads and writes) or viewer (reads). A Space has one owner; the owner's row cannot be changed. |
| Agent writes | `Write directly` or `Propose changes`. Applies to agents that edit files of other members; a new file is written directly either way. |
| Read folder | The folder the member reads inside. Empty means the whole Space. |
| Write folder | The folder the member writes inside. Empty means no limit beyond the read folder. |

Changing the list takes the `knowledge:manage` capability and being the owner of the Space; the panel says which is missing instead of showing buttons that would fail. On Mirabase Cloud the action is shown to the team's Owner and Admins.

| Action | What the console sends |
|---|---|
| Add member, Edit access | `PUT /v2/spaces/{space_id}/members/{principal_id}` with `role`, `write_mode`, `read_root`, `write_root` |
| Remove member | `DELETE /v2/spaces/{space_id}/members/{principal_id}` |

A folder is a path such as `/docs/drafts`. Sending `null` clears it. The write folder must be inside the read folder: the console refuses anything else before sending, and the engine answers `422 write_root_outside_read_root`. A folder that a membership refers to cannot be deleted until the membership changes.

```bash
# An agent that may read /docs, write in /docs/drafts, and must propose changes to files of others.
curl -sS -X PUT "$MIRABASE_API_URL/v2/spaces/$SPACE_ID/members/prn_..." \
  -H "Authorization: Bearer $MIRABASE_API_KEY" -H "Content-Type: application/json" \
  -d '{"role": "editor", "write_mode": "proposal", "read_root": "/docs", "write_root": "/docs/drafts"}'
```

## Reviews

When a membership says `proposal`, an agent that edits another member's file sends the write with the header `Prefer: handling=proposal`. The engine answers `202` with a proposal ID and leaves the file as it was. Without the header the write is refused with `403 proposal_required`. The MCP file tools always send the header; the SDKs have a call that sends it.

Only a change to an existing file of someone else waits for review. A new file, and a later change to a file the agent created, is written directly: over REST, on `/mcp` and with `mira_save` on `/mcp/lean`. The same holds when the agent merges a [branch](architecture.md#an-agent-on-a-branch): it can merge its new files itself. To review new files as well, give the agent a write folder such as `/docs/drafts` and move what you accept out of it, or create the file yourself first, so that the agent's text for it becomes a proposal.

Open **Reviews** in the self-hosted console to see what is waiting. The sidebar shows the number of open proposals once it has been read. Each row is one proposed change: the file, the Space, the agent that proposed it and when. **View changes** opens the proposal with its difference from the version it was made against.

| Action | What the console sends | Result |
|---|---|---|
| List | `GET /v2/spaces/{space_id}/proposals?status=open&limit=100` | Oldest first. Other statuses: `approved`, `rejected`, `withdrawn`. The console reads the first 20 Spaces and the oldest 100 proposals of each, and says when either is cut. |
| View changes | `GET /v2/proposals/{id}` and `GET /v2/proposals/{id}/diff` | The proposal and a unified diff |
| Approve change | `POST /v2/proposals/{id}/approve` | The proposed content becomes a new version of the file |
| Reject change | `POST /v2/proposals/{id}/reject` | The file stays as it is |

Who may decide: the owner of the Space, or an editor whose own writes are not limited to proposals, with the `knowledge:write` capability. The console hides the two buttons from a key without `knowledge:write` and from the proposal's own author; anyone else who is not a reviewer sees them, and the engine refuses the decision with its own message. The agent that made a proposal can take it back with `POST /v2/proposals/{id}/withdraw`.

If someone else decided first, the engine answers `409 proposal_closed` and the console shows that sentence and reads the list again. If the file has a new version since the proposal was made, the answer is `409 proposal_conflict`, even when the two edits touch different lines: a proposal is not rebased onto the new version. Reject it and let the agent propose again from the current version.

Reading and deciding proposals takes an API key. The self-hosted console forwards every request with the key `mirabase web` holds, so Reviews works there as soon as the key can see the Space. A Mirabase Cloud console session cannot read proposals yet, so the Mirabase Cloud console does not list Reviews; review there with an API key through the API or the SDKs.

## See also

- [Concepts: access control](concepts.md#access)
- [REST API](api.md): authentication, errors and the OpenAPI document with every route named here
- [Security model](security-model.md): what a stored file can do to an agent, and the recommended settings for agents that write
