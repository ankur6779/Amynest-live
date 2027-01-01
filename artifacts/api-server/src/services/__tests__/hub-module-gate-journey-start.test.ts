import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

function readSrc(rel: string): string {
  return readFileSync(join(__dirname, rel), "utf8");
}

describe("hub module gate — start journey on first gated access", () => {
  it("ensures a journey row before falling through to legacy tile quota", () => {
    const hub = readSrc("../hubModuleGateService.ts");

    // Missing-row path must create/start the journey so FREE direct API
    // callers cannot keep useCount=0 forever by skipping hub-journey status
    // and feature-usage track.
    assert.match(hub, /ensureHubJourney\s*\(/);
    assert.match(
      hub,
      /if\s*\(\s*!existingJourney\s*\)\s*\{[\s\S]*ensureHubJourney[\s\S]*getExistingHubJourneyForAuth/,
    );

    // Legacy tile-quota fallthrough remains only after ensure + re-read.
    // Prefer call sites inside assertHubModuleAccess (avoid matching imports).
    const fnStart = hub.indexOf("export async function assertHubModuleAccess");
    assert.ok(fnStart >= 0, "expected assertHubModuleAccess");
    const fnBody = hub.slice(fnStart);
    const ensureCallIdx = fnBody.search(/await\s+ensureHubJourney\s*\(/);
    const statusesCallIdx = fnBody.search(/await\s+getUserFeatureStatus\s*\(/);
    assert.ok(ensureCallIdx >= 0, "expected await ensureHubJourney(...)");
    assert.ok(statusesCallIdx >= 0, "expected await getUserFeatureStatus(...)");
    assert.ok(
      ensureCallIdx < statusesCallIdx,
      "ensureHubJourney must run before legacy tile-quota fallthrough",
    );

    // Keep the read-only auth lookup; do not pull in Today's Path builders.
    assert.match(hub, /getExistingHubJourneyForAuth/);
    assert.doesNotMatch(hub, /getHubJourneyStatus/);
  });

  it("passes childId into ensureHubJourney when provided", () => {
    const hub = readSrc("../hubModuleGateService.ts");
    assert.match(
      hub,
      /ensureHubJourney\(\s*userId,\s*[\s\S]*childId[\s\S]*\)/,
    );
  });
});
