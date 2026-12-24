// Run against a local source build. Each run creates two sample Spaces and leaves the files for inspection.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Mirabase } from "../sdk/dist/index.js";

const { MIRABASE_API_URL: baseUrl, MIRABASE_API_KEY: apiKey } = process.env;
if (!baseUrl || !apiKey || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(baseUrl).hostname)) {
  throw new Error("Load MIRABASE_API_URL and MIRABASE_API_KEY from the local starter first.");
}
const mb = new Mirabase({ baseUrl, apiKey });
const run = randomUUID().slice(0, 8);
const release = await mb.spaces.create({ name: `Release demo ${run}` });
const ops = await mb.spaces.create({ name: `Operations demo ${run}` });
const spaces = [release.id, ops.id];
console.log("Sample Spaces", release.id, ops.id);

const write = (space, path, text) => mb.files.write(path, text, { space, contentType: "text/markdown", createOnly: true });
const cities = ["Lisbon", "Quito", "Seoul", "Cairo", "Manila", "Accra", "Hanoi", "Lagos", "Sydney", "Oslo", "Tokyo", "Paris", "Lima", "Nairobi"];
const reports = [];
for (const [index, city] of cities.entries()) {
  reports.push(await write(release.id, `/regions/${city}.md`,
    `The Quokka regional deployment launch date is Monday for ${city} at ${index + 7} UTC. ` +
    "Check local staffing, monitor the first batch, and confirm all customer notices before the maintenance window."));
}
const first = await write(ops.id, "/oncall.md", "Dana owns rollback approval for this release.");
const alert = await write(ops.id, "/paging.md", "The paging threshold is 840 errors per hour.");
await mb.processing.waitAll([...reports, first, alert], { until: "searchable" });

// The next agent should see the replacement and be able to open the version it came from.
const updated = await mb.files.write("/oncall.md", "Rina owns rollback approval for this release.", {
  space: ops.id, contentType: "text/markdown", ifMatch: `"${first.version_id}"`,
});
await mb.processing.wait(updated, { until: "searchable" });
console.log("Approval change", first.version_id, "→", updated.version_id);

const task = "What is the Quokka regional deployment launch date? Who owns rollback approval? What is the paging threshold?";
const reader = new Mirabase({ baseUrl, apiKey });
const compile = (scope) => reader.context(task, { spaces: scope, tier: "fast", render: "compact", budget_tokens: 500 });
const pack = await compile(spaces);
const prompt = pack.rendered.text;
assert.equal(pack.rendered.tokens, pack.tokens_used);
assert.ok(pack.tokens_used <= pack.budget_tokens);
assert.ok(!prompt.includes("Dana"), "The superseded owner is still visible");
for (const [answer, sources] of [["Monday", reports], ["Rina", [updated]], ["840", [alert]]]) {
  const item = pack.items.find((row) => row.text.includes(answer) && sources.some((file) => file.version_id === row.version_id));
  assert.ok(item && prompt.includes(answer) && prompt.includes(`[${item.citation_id}]`),
    `Missing current evidence for ${answer}. Check the source build and indexing status.`);
  console.log(`[${item.citation_id}] ${answer}  ${item.path} @ ${item.version_id}`);
}
console.log(`${pack.tokens_used} of ${pack.budget_tokens} tokens used. Pass pack.rendered.text to the agent.`);

// Narrowing a query is useful for relevance. In a real deployment give each agent its own scoped key as well.
const limited = await compile([release.id]);
assert.ok(limited.rendered.text.includes("Monday"));
assert.ok(limited.items.every((item) => item.space_id === release.id));
assert.doesNotMatch(limited.rendered.text, /Dana|Rina|840/u);
console.log("Release Space alone confirms Monday. It has no approval owner or paging threshold.");
