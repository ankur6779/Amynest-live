/** @vitest-environment node */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const hubSource = readFileSync(join(here, "parenting-hub.tsx"), "utf8");
const prepSource = readFileSync(
  join(here, "../components/ptm-prep.tsx"),
  "utf8",
);

/**
 * Parent Hub sibling chips update effectiveChild in place. PTM Prep used to
 * rewrite session.childId/childName onto the newly selected child, then
 * auto-persist/sync A's notes under B. Remount + no relabel + child-scoped
 * draft load/persist stops that silent re-attribution.
 */
describe("PTM Prep remounts and refuses sibling draft relabel", () => {
  it("Parent Hub remounts PtmPrepAssistant when the active child changes", () => {
    expect(hubSource).toMatch(
      /<PtmPrepAssistant\s+key=\{effectiveChild\.id\}/,
    );
  });

  it("does not rewrite open session childId/childName on hub child change", () => {
    expect(prepSource).not.toMatch(
      /session\.childId\s*!==\s*child\.id[\s\S]*?setMeta\(\s*s\s*,\s*\{\s*childId:\s*child\.id/,
    );
    expect(prepSource).toMatch(/resolveDraftForPersist/);
    expect(prepSource).toMatch(/loadDraftForChild/);
  });
});
