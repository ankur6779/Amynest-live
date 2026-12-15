import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const repoRoot = resolve(import.meta.dirname, "../../../../..");

function readRepoFile(path: string): string {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

describe("RevenueCat webhook referral paid wiring", () => {
  it("marks referral paid after webhook apply using revenueCatCountsForReferralPaid", () => {
    const route = readRepoFile("artifacts/api-server/src/routes/subscription.ts");
    const applyIdx = route.indexOf('eventName: "webhook_applied"');
    const markIdx = route.indexOf("ensureReferralPaidMarked");
    const countsIdx = route.indexOf("revenueCatCountsForReferralPaid");
    const razorpayActivateIdx = route.indexOf('provider: "razorpay"');

    assert.ok(applyIdx >= 0, "webhook should record webhook_applied");
    assert.ok(markIdx > applyIdx, "ensureReferralPaidMarked must run after webhook apply");
    assert.ok(countsIdx > applyIdx, "must gate with revenueCatCountsForReferralPaid");
    assert.match(route, /INITIAL_PURCHASE/);
    assert.match(route, /RENEWAL/);
    assert.match(route, /PRODUCT_CHANGE/);
    assert.match(route, /UNCANCELLATION/);
    assert.ok(
      razorpayActivateIdx >= 0 && route.includes("activateSubscription"),
      "Razorpay path should still activate (and mark paid via activateSubscription)",
    );
  });

  it("does not treat applyRevenueCatSnapshot alone as the referral paid hook", () => {
    const state = readRepoFile("artifacts/api-server/src/services/subscriptionStateService.ts");
    assert.doesNotMatch(state, /ensureReferralPaidMarked|markReferralPaid/);
  });
});
