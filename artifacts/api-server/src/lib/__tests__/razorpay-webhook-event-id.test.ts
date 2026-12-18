import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { resolveRazorpayWebhookEventId } from "../razorpayClient.js";

const here = dirname(fileURLToPath(import.meta.url));

/**
 * Regression: live Razorpay subscription webhooks document idempotency via
 * x-razorpay-event-id and omit top-level body.id. Using only body.id 400s
 * charged/activated before activateSubscription — paid users stay FREE.
 */
describe("resolveRazorpayWebhookEventId", () => {
  it("prefers x-razorpay-event-id header over body.id", () => {
    assert.equal(
      resolveRazorpayWebhookEventId({
        headerEventId: "evt_header",
        bodyId: "evt_body",
      }),
      "evt_header",
    );
  });

  it("accepts documented header-only deliveries (no body.id)", () => {
    assert.equal(
      resolveRazorpayWebhookEventId({
        headerEventId: "  evt_from_header  ",
        bodyId: undefined,
      }),
      "evt_from_header",
    );
  });

  it("falls back to body.id for legacy/smoke payloads", () => {
    assert.equal(
      resolveRazorpayWebhookEventId({
        headerEventId: undefined,
        bodyId: "evt_body_only",
      }),
      "evt_body_only",
    );
  });

  it("returns null when neither header nor body provides an id", () => {
    assert.equal(
      resolveRazorpayWebhookEventId({
        headerEventId: "   ",
        bodyId: "",
      }),
      null,
    );
    assert.equal(resolveRazorpayWebhookEventId({}), null);
  });

  it("webhook route wires resolveRazorpayWebhookEventId before claim/activate", () => {
    const src = readFileSync(join(here, "../../routes/subscription.ts"), "utf8");
    assert.match(src, /resolveRazorpayWebhookEventId/);
    assert.match(src, /x-razorpay-event-id/);
    assert.match(
      src,
      /const eventId = resolveRazorpayWebhookEventId\(\{[\s\S]*headerEventId: req\.headers\["x-razorpay-event-id"\]/,
    );
    // Must not use body.id alone as the sole event key.
    assert.doesNotMatch(
      src,
      /const eventId:\s*string\s*\|\s*undefined\s*=\s*body\.id/,
    );
  });
});
