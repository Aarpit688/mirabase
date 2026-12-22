import { createHmac } from "node:crypto";
import { describe, expect, test } from "vitest";
import { verifyStandardWebhook, verifyWebhookSignature } from "./webhooks.js";

describe("verifyWebhookSignature guards", () => {
  const secret = "whsec_test";
  const body = '{"type":"space.changes"}';
  const timestamp = "1700000000";
  const sig = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  const validHeader = `t=${timestamp},v1=${sig}`;

  test("rejects duplicate t= timestamps", async () => {
    for (const header of [
      `t=${timestamp},t=${timestamp},v1=${sig}`,
      `t=${timestamp},t=1700000001,v1=${sig}`,
      `t=1700000001,t=${timestamp},v1=${sig}`,
    ]) {
      expect(await verifyWebhookSignature({ secret, header, body, nowSeconds: 1_700_000_100 })).toBe(false);
    }
  });

  test("rejects trailing = junk and whitespace around = on t= and v1= parts", async () => {
    for (const header of [
      `t=${timestamp}=junk,v1=${sig}`,
      `t=${timestamp},v1=${sig}=junk`,
      `t= ${timestamp},v1=${sig}`,
      `t =${timestamp},v1=${sig}`,
      `t=${timestamp},v1= ${sig}`,
      `t=${timestamp},v1 =${sig}`,
    ]) {
      expect(await verifyWebhookSignature({ secret, header, body, nowSeconds: 1_700_000_100 })).toBe(false);
    }
    expect(
      await verifyWebhookSignature({
        secret,
        header: ` t=${timestamp} , v1=${sig} `,
        body,
        nowSeconds: 1_700_000_100,
      }),
    ).toBe(true);
  });

  test("fails closed on non-finite or negative toleranceSeconds and non-finite nowSeconds", async () => {
    for (const toleranceSeconds of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1]) {
      expect(
        await verifyWebhookSignature({ secret, header: validHeader, body, nowSeconds: 1_700_000_999, toleranceSeconds }),
      ).toBe(false);
      expect(
        await verifyWebhookSignature({ secret, header: validHeader, body, nowSeconds: 1_700_000_000, toleranceSeconds }),
      ).toBe(false);
    }
    for (const nowSeconds of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(await verifyWebhookSignature({ secret, header: validHeader, body, nowSeconds })).toBe(false);
    }
    expect(await verifyWebhookSignature({ secret, header: validHeader, body, nowSeconds: 1_700_000_010, toleranceSeconds: 10 })).toBe(true);
    expect(await verifyWebhookSignature({ secret, header: validHeader, body, nowSeconds: 1_700_000_011, toleranceSeconds: 10 })).toBe(false);
  });

  test("still accepts a valid single-timestamp signature including rotated v1 entries", async () => {
    expect(await verifyWebhookSignature({ secret, header: validHeader, body, nowSeconds: 1_700_000_100 })).toBe(true);
    expect(
      await verifyWebhookSignature({
        secret,
        header: `t=${timestamp},v1=${"0".repeat(64)},v1=${sig}`,
        body,
        nowSeconds: 1_700_000_100,
      }),
    ).toBe(true);
    expect(
      await verifyWebhookSignature({
        secret,
        header: `t=${timestamp},v1=${sig},v1=${"0".repeat(64)}`,
        body,
        nowSeconds: 1_700_000_100,
      }),
    ).toBe(true);
  });
});

describe("verifyStandardWebhook guards", () => {
  const keyBytes = Buffer.alloc(32, 7);
  const secret = `whsec_${keyBytes.toString("base64")}`;
  const body = '{"type":"billing.alert"}';
  const timestamp = "1700000000";
  const sig = createHmac("sha256", keyBytes).update(`bal_1.${timestamp}.${body}`).digest("base64");
  const validHeaders = {
    "webhook-id": "bal_1",
    "webhook-timestamp": timestamp,
    "webhook-signature": `v1,${sig}`,
  };

  test("rejects trailing comma tokens in webhook-signature", async () => {
    const headers = { ...validHeaders, "webhook-signature": `v1,${sig},extra` };
    expect(await verifyStandardWebhook({ secret, headers, body, nowSeconds: 1_700_000_100 })).toBe(false);
  });

  test("rejects empty webhook-id even when signed with an empty prefix", async () => {
    const emptyIdSig = createHmac("sha256", keyBytes).update(`.${timestamp}.${body}`).digest("base64");
    const headers = {
      "webhook-id": "",
      "webhook-timestamp": timestamp,
      "webhook-signature": `v1,${emptyIdSig}`,
    };
    expect(await verifyStandardWebhook({ secret, headers, body, nowSeconds: 1_700_000_100 })).toBe(false);
  });

  test("fails closed on non-finite or negative toleranceSeconds and non-finite nowSeconds", async () => {
    for (const toleranceSeconds of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1]) {
      expect(
        await verifyStandardWebhook({ secret, headers: validHeaders, body, nowSeconds: 1_700_000_999, toleranceSeconds }),
      ).toBe(false);
      expect(
        await verifyStandardWebhook({ secret, headers: validHeaders, body, nowSeconds: 1_700_000_000, toleranceSeconds }),
      ).toBe(false);
    }
    for (const nowSeconds of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(await verifyStandardWebhook({ secret, headers: validHeaders, body, nowSeconds })).toBe(false);
    }
    expect(await verifyStandardWebhook({ secret, headers: validHeaders, body, nowSeconds: 1_700_000_010, toleranceSeconds: 10 })).toBe(true);
    expect(await verifyStandardWebhook({ secret, headers: validHeaders, body, nowSeconds: 1_700_000_011, toleranceSeconds: 10 })).toBe(false);
  });

  test("still accepts a valid Standard Webhooks signature including rotated v1 entries", async () => {
    expect(await verifyStandardWebhook({ secret, headers: validHeaders, body, nowSeconds: 1_700_000_100 })).toBe(true);
    expect(
      await verifyStandardWebhook({
        secret,
        headers: { ...validHeaders, "webhook-signature": `v1,${sig} v1,AAAA` },
        body,
        nowSeconds: 1_700_000_100,
      }),
    ).toBe(true);
    expect(
      await verifyStandardWebhook({
        secret,
        headers: { ...validHeaders, "webhook-signature": `v1,AAAA v1,${sig}` },
        body,
        nowSeconds: 1_700_000_100,
      }),
    ).toBe(true);
  });
});
