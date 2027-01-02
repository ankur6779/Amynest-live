/** @vitest-environment node */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const pageSource = readFileSync(join(here, "life-skills.tsx"), "utf8");
const hubSource = readFileSync(join(here, "parenting-hub.tsx"), "utf8");
const feedHookSource = readFileSync(
  join(here, "../hooks/use-content-bank.ts"),
  "utf8",
);

/**
 * /life-skills sibling chips only call setSelectedId. Without a remount key,
 * LifeSkillsZone kept child A's bonusTasks + ContentBankScenarios cards while
 * B loaded, then Done / scenario answer POSTed under live childId B
 * (/api/life-skills/progress, /api/learning-progress/complete-activity).
 */
describe("life-skills remounts zone on sibling switch", () => {
  it("dedicated page remounts LifeSkillsZone per effective.id", () => {
    expect(pageSource).toMatch(/<LifeSkillsZone\s+key=\{effective\.id\}/);
  });

  it("Parent Hub remounts LifeSkillsZone per effectiveChild.id", () => {
    expect(hubSource).toMatch(
      /<LifeSkillsZone\s+key=\{effectiveChild\.id\}/,
    );
  });

  it("content-bank feed clears prior data before fetching the new child", () => {
    expect(feedHookSource).toMatch(
      /setLoading\(true\);[\s\S]*?setData\(null\);[\s\S]*?authFetch\(/,
    );
  });
});
