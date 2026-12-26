/** @vitest-environment node */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const hubSource = readFileSync(join(here, "index.tsx"), "utf8");

/**
 * Sibling chips on /speech-coach update `child` in place. Without remount keys,
 * PronunciationSection / GamesSection keep A's in-memory session and then
 * POST /speech/practice/log (and game rewards) under live child.id (B).
 * Match ConversationCoach: remount on child.id.
 */
describe("speech coach hub remounts practice/games on sibling switch", () => {
  it("living deepen panel remounts PronunciationSection and GamesSection", () => {
    expect(hubSource).toMatch(
      /activePath === "speech-section-practice"[\s\S]*?<PronunciationSection key=\{child\.id\}/,
    );
    expect(hubSource).toMatch(
      /activePath === "speech-section-games"[\s\S]*?<GamesSection key=\{child\.id\}/,
    );
  });

  it("legacy stacked layout remounts PronunciationSection and GamesSection", () => {
    expect(hubSource).toContain(
      "<PronunciationSection key={child.id} child={child} viewMode={viewMode} />",
    );
    expect(hubSource).toContain(
      "<GamesSection key={child.id} child={child} viewMode={viewMode} />",
    );
  });

  it("SpeechGameFlow remounts when the active child changes mid-game", () => {
    expect(hubSource).toMatch(/<SpeechGameFlow\s+key=\{child\.id\}/);
  });
});
