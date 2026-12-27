/** @vitest-environment node */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const pageSource = readFileSync(join(here, "olympiad.tsx"), "utf8");

/**
 * HubModulePageShell sibling chips only call setSelectedChildId. Without a
 * remount key, OlympiadZone keeps PracticeTab/PrepTab/Daily quiz in-memory
 * session for child A, then Save & finish / onComplete writes via setStats +
 * POST /api/olympiad/score under live child.id (B) into olympiad:v2:{B}.
 */
describe("olympiad hub remounts zone on sibling switch", () => {
  it("OlympiadZone remounts when the active child changes", () => {
    expect(pageSource).toMatch(
      /<OlympiadZone\s+key=\{child\.id\}/,
    );
  });
});
