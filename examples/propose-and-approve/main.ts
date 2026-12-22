import { Mirabase } from "@mirabase/sdk/developer";
import { review } from "./review.ts";

const baseUrl = process.env.MIRABASE_API_URL;
if (!baseUrl || !process.env.MIRABASE_API_KEY) {
  throw new Error("Load MIRABASE_API_URL and MIRABASE_API_KEY from the local starter first (see README.md).");
}

// The starter's owner plays the reviewer. Only this setup code needs the owner's authority to issue keys.
const owner = new Mirabase({ baseUrl });
const space = await owner.spaces.create({ name: "Handbook review" });
const agent = await owner.principals.create({
  kind: "agent",
  display_name: "Handbook editor",
  grant_capabilities: ["knowledge:read", "knowledge:write"],
});
await owner.spaces.members.set(agent.id, { role: "editor", write_mode: "proposal" }, { spaceId: space.id });
const key = await owner.keys.create({
  actor_id: agent.id,
  name: "Propose a handbook edit",
  grant_capabilities: ["knowledge:read", "knowledge:write"],
  allowed_space_ids: [space.id],
  expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
  revealable: false,
});
try {
  if (!key.token) throw new Error("No new agent token was issued.");
  const proposer = new Mirabase({ baseUrl, apiKey: key.token, spaceId: space.id });
  console.log("Reviewing the handbook in Space", space.id);
  await review(owner.space(space.id), proposer);
} finally {
  await owner.keys.revoke(key.id);
}
