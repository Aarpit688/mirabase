import assert from "node:assert/strict";
import { MirabaseError, type Mirabase } from "@mirabase/sdk/developer";

export async function review(reviewer: Mirabase, proposer: Mirabase, log = console.log) {
  const path = "/handbook.md";
  // Proposal mode protects files written by someone else. The reviewer creates this one.
  await reviewer.files.write(path, "Office hours start at 9.\n", { createOnly: true });

  async function propose(text: string) {
    const base = await proposer.files.read(path);
    const receipt = await proposer.proposals.submit(path, text, { ifMatch: base.etag });
    if (!("proposal_id" in receipt)) throw new Error("The edit was applied directly. Check the agent membership.");
    const id = receipt.proposal_id;
    const diff = await reviewer.proposals.diff(id);
    assert.ok(diff.unified_diff, "Expected a text diff for the handbook");
    log(diff.unified_diff);
    assert.equal((await reviewer.files.read(path)).stat.versionId, base.stat.versionId);
    return { id, baseVersion: receipt.base_version_id };
  }

  const first = await propose("Office hours start at 10.\n");
  const approved = await reviewer.proposals.approve(first.id);
  const published = await reviewer.files.read(path);
  assert.equal(approved.status, "approved");
  assert.notEqual(published.stat.versionId, first.baseVersion);
  assert.equal(published.text(), "Office hours start at 10.\n");
  log("Approved. New version", published.stat.versionId);

  const second = await propose("Office hours start at 6.\n");
  const rejected = await reviewer.proposals.reject(second.id);
  assert.equal(rejected.status, "rejected");
  assert.equal((await reviewer.files.read(path)).stat.versionId, published.stat.versionId);
  log("Rejected. The approved version is still current.");

  // The reviewer changes the same line before deciding on the third proposal.
  const third = await propose("Office hours start at 11.\n");
  const newer = await reviewer.files.write(path, "Office hours start at 8.\n", { ifMatch: published.etag });
  try {
    await reviewer.proposals.approve(third.id);
    throw new Error("Expected a conflict after the overlapping edit.");
  } catch (error) {
    if (!(error instanceof MirabaseError && error.status === 409 && error.code === "proposal_conflict")) throw error;
    await reviewer.proposals.reject(third.id);
  }
  assert.equal((await reviewer.files.read(path)).stat.versionId, newer.version_id);
  log("Stale proposal. The reviewer's newer edit survived.");
}
