import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  RC_WEBHOOK_STALE_PENDING_MS,
  decideDuplicateRevenueCatWebhook,
} from "./revenueCatWebhookClaim.js";

describe("decideDuplicateRevenueCatWebhook", () => {
  const nowMs = 1_700_000_000_000;

  it("ACKs only terminal processed/ignored rows as duplicates", () => {
    assert.equal(
      decideDuplicateRevenueCatWebhook({
        processingStatus: "processed",
        receivedAtMs: nowMs - 60_000,
        nowMs,
      }),
      "duplicate",
    );
    assert.equal(
      decideDuplicateRevenueCatWebhook({
        processingStatus: "ignored",
        receivedAtMs: nowMs - 60_000,
        nowMs,
      }),
      "duplicate",
    );
  });

  it("reprocesses failed claims so RC retries unlock paid periods", () => {
    assert.equal(
      decideDuplicateRevenueCatWebhook({
        processingStatus: "failed",
        receivedAtMs: nowMs - 5_000,
        nowMs,
      }),
      "reprocess",
    );
  });

  it("asks RC to retry while a fresh pending claim is in flight", () => {
    assert.equal(
      decideDuplicateRevenueCatWebhook({
        processingStatus: "pending",
        receivedAtMs: nowMs - 30_000,
        nowMs,
      }),
      "retry_later",
    );
  });

  it("reprocesses stale pending claims after a crash without status update", () => {
    assert.equal(
      decideDuplicateRevenueCatWebhook({
        processingStatus: "pending",
        receivedAtMs: nowMs - RC_WEBHOOK_STALE_PENDING_MS - 1,
        nowMs,
      }),
      "reprocess",
    );
  });
});
