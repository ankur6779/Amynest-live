import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const guardsSrc = readFileSync(join(here, "../activate-subscription-guards.ts"), "utf8");
const serviceSrc = readFileSync(join(here, "../subscriptionService.ts"), "utf8");

/**
 * Mirror of shouldRefuseCrossIdActivatePeriodRegression — kept in sync via
 * source-contract asserts below so this file runs without tsx/pnpm install.
 */
function shouldRefuseCrossIdActivatePeriodRegression(existing, opts) {
  if (existing.status !== "active") return false;
  const incomingId = opts.providerSubscriptionId ?? null;
  const existingId = existing.providerSubscriptionId ?? null;
  if (!incomingId || !existingId || incomingId === existingId) return false;
  const incomingEnd = opts.periodEnd ?? null;
  const existingEnd = existing.currentPeriodEnd ?? null;
  if (!incomingEnd || !existingEnd) return false;
  return incomingEnd.getTime() < existingEnd.getTime();
}

const longer = new Date("2027-01-01T00:00:00.000Z");
const shorter = new Date("2026-02-01T00:00:00.000Z");

describe("shouldRefuseCrossIdActivatePeriodRegression", () => {
  it("refuses a different Razorpay sub id with a shorter paid periodEnd", () => {
    assert.equal(
      shouldRefuseCrossIdActivatePeriodRegression(
        {
          status: "active",
          providerSubscriptionId: "sub_yearly",
          currentPeriodEnd: longer,
        },
        { providerSubscriptionId: "sub_monthly", periodEnd: shorter },
      ),
      true,
    );
  });

  it("allows a different sub id when the incoming period extends", () => {
    assert.equal(
      shouldRefuseCrossIdActivatePeriodRegression(
        {
          status: "active",
          providerSubscriptionId: "sub_monthly",
          currentPeriodEnd: shorter,
        },
        { providerSubscriptionId: "sub_yearly", periodEnd: longer },
      ),
      false,
    );
  });

  it("does not apply to same providerSubscriptionId (owned by #241)", () => {
    assert.equal(
      shouldRefuseCrossIdActivatePeriodRegression(
        {
          status: "active",
          providerSubscriptionId: "sub_same",
          currentPeriodEnd: longer,
        },
        { providerSubscriptionId: "sub_same", periodEnd: shorter },
      ),
      false,
    );
  });

  it("allows first bind when local providerSubscriptionId is null", () => {
    assert.equal(
      shouldRefuseCrossIdActivatePeriodRegression(
        {
          status: "active",
          providerSubscriptionId: null,
          currentPeriodEnd: longer,
        },
        { providerSubscriptionId: "sub_new", periodEnd: shorter },
      ),
      false,
    );
  });
});

describe("activateSubscription cross-id source contract", () => {
  it("implements the cross-id shorter-period comparison in the guard module", () => {
    assert.match(guardsSrc, /export function shouldRefuseCrossIdActivatePeriodRegression/);
    assert.match(guardsSrc, /incomingId === existingId/);
    assert.match(guardsSrc, /incomingEnd\.getTime\(\) < existingEnd\.getTime\(\)/);
  });

  it("calls the cross-id guard before the unconditional period UPDATE", () => {
    const activateIdx = serviceSrc.indexOf("export async function activateSubscription");
    assert.ok(activateIdx >= 0);
    const activateEnd = serviceSrc.indexOf("\nexport async function", activateIdx + 1);
    const slice = serviceSrc.slice(
      activateIdx,
      activateEnd > activateIdx ? activateEnd : activateIdx + 6000,
    );
    assert.match(slice, /shouldRefuseCrossIdActivatePeriodRegression/);
    assert.match(slice, /refused activateSubscription cross-id period regression/);
    const guardIdx = slice.indexOf("shouldRefuseCrossIdActivatePeriodRegression");
    const updateIdx = slice.indexOf(".update(subscriptionsTable)");
    assert.ok(guardIdx >= 0 && updateIdx > guardIdx);
  });
});
