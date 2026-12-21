import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const route = readFileSync(
  resolve(import.meta.dirname, "../../routes/subscription.ts"),
  "utf8",
);

/**
 * Regression: RevenueCat retries webhooks after 5xx. If the first attempt
 * inserts the event row then fails sync, a blind duplicate short-circuit leaves
 * the user unpaid forever.
 */
describe("RevenueCat webhook failed-event retry", () => {
  it("reclaims processing_status failed on id conflict before short-circuiting", () => {
    const insertBlock = route.indexOf("onConflictDoNothing({ target: revenuecatWebhookEventsTable.eventId })");
    assert.ok(insertBlock >= 0);
    const tail = route.slice(insertBlock, insertBlock + 1200);
    assert.match(tail, /processingStatus,\s*"failed"/);
    assert.match(tail, /reclaimed\.length === 0/);
    assert.match(tail, /duplicate:\s*true/);
  });
});