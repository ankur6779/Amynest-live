/**
 * Talk-with-Amy converse metering — client elapsedSeconds must not remint
 * past daily speech_conversation_seconds caps.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MAX_TURN_SECONDS,
  MIN_TURN_SECONDS,
  resolveConverseBillableSeconds,
} from "./speech-converse.js";

const __dir = dirname(fileURLToPath(import.meta.url));

describe("resolveConverseBillableSeconds", () => {
  it("floors omitted / zero / sub-second client deltas at MIN_TURN_SECONDS", () => {
    assert.equal(resolveConverseBillableSeconds(undefined), MIN_TURN_SECONDS);
    assert.equal(resolveConverseBillableSeconds(null), MIN_TURN_SECONDS);
    assert.equal(resolveConverseBillableSeconds(0), MIN_TURN_SECONDS);
    assert.equal(resolveConverseBillableSeconds(0.4), MIN_TURN_SECONDS);
    assert.equal(resolveConverseBillableSeconds(9), MIN_TURN_SECONDS);
  });

  it("honors honest elapsed within the max turn clamp", () => {
    assert.equal(resolveConverseBillableSeconds(12), 12);
    assert.equal(resolveConverseBillableSeconds(45.6), 46);
    assert.equal(resolveConverseBillableSeconds(500), MAX_TURN_SECONDS);
  });
});

describe("speech converse route metering wiring", () => {
  it("charges via resolveConverseBillableSeconds before OpenAI job submit", () => {
    const src = readFileSync(join(__dir, "speech-converse.ts"), "utf8");
    assert.match(src, /resolveConverseBillableSeconds\(body\.elapsedSeconds\)/);
    assert.match(src, /incrementFeatureUsage\(userId, "speech_conversation_seconds", charge\)/);
    assert.doesNotMatch(
      src,
      /Kickoff = 0/,
    );
    // Former remint: charge only when client delta > 0.
    assert.doesNotMatch(
      src,
      /if \(charge > 0\) \{\s*usedAfter = await incrementFeatureUsage/,
    );
  });
});
