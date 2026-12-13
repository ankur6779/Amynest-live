import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import {
  normalizeAnalyticsEventId,
  rememberAnalyticsEventId,
  resetAnalyticsEventIdClaims,
  wasAnalyticsEventIdClaimed,
} from "./analytics-event-id.js";

describe("analytics event id", () => {
  beforeEach(() => {
    resetAnalyticsEventIdClaims();
  });

  it("accepts a client id and rejects blanks and unsafe characters", () => {
    assert.equal(normalizeAnalyticsEventId("ae_12345678"), "ae_12345678");
    assert.equal(normalizeAnalyticsEventId("  short "), null);
    assert.equal(normalizeAnalyticsEventId("ae_bad id"), null);
  });

  it("treats a repeated id as already accepted", () => {
    const id = "ae_12345678";
    assert.equal(wasAnalyticsEventIdClaimed(id), false);
    rememberAnalyticsEventId(id);
    assert.equal(wasAnalyticsEventIdClaimed(id), true);
    rememberAnalyticsEventId(id);
    assert.equal(wasAnalyticsEventIdClaimed(id), true);
  });

  it("does not claim an event that has no id", () => {
    rememberAnalyticsEventId(null);
    assert.equal(wasAnalyticsEventIdClaimed(null), false);
  });
});
