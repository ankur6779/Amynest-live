/**
 * Routine generate gate — free regenerations must key off journey-recorded
 * child+date, not a bare routines-table row (stub POST remint).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

function readSrc(rel: string): string {
  return readFileSync(join(__dirname, rel), "utf8");
}

describe("routineGenerateGate — journey-recorded free regen", () => {
  it("short-circuits on hasRecordedRoutineGeneration, not routinesTable existence", () => {
    const gate = readSrc("featureGate.ts");
    assert.match(gate, /hasRecordedRoutineGeneration/);
    assert.match(gate, /assertRoutineCanGenerate/);
    assert.doesNotMatch(gate, /routinesTable/);
    assert.doesNotMatch(
      gate,
      /from\(routinesTable\)[\s\S]{0,200}existing\.length\s*>\s*0/,
    );
  });

  it("generate and generate-ai mount routineGenerateGate", () => {
    const routes = readSrc("../routes/routines.ts");
    assert.match(
      routes,
      /router\.post\("\/routines\/generate", routineGenerateGate\(\)/,
    );
    assert.match(
      routes,
      /router\.post\("\/routines\/generate-ai", routineGenerateGate\(\)/,
    );
  });

  it("journey service exposes hasRecordedRoutineGeneration via isRecordedRoutineGeneration", () => {
    const svc = readSrc("../services/routineJourneyService.ts");
    assert.match(svc, /export async function hasRecordedRoutineGeneration/);
    assert.match(svc, /isRecordedRoutineGeneration/);
  });
});
