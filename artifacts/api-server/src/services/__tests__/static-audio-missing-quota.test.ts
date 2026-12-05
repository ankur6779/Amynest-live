import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));

function readSrc(rel: string): string {
  return readFileSync(join(here, rel), "utf8");
}

/**
 * Regression: POST /api/static-audio/missing accepts client `mode:text` keys and
 * enqueues static-audio.generate. The job must stamp the reporting userId and
 * pass generationCtx into generateOpenAiTts so assertTtsCacheMissAllowed enforces
 * FREE50/PREMIUM500. Enqueue as "system" + omit ctx silently remints past caps.
 */
describe("static-audio.generate missing-report daily quota wiring", () => {
  it("POST /static-audio/missing passes auth userId into enqueueStaticAudioGeneration", () => {
    const route = readSrc("../../routes/static-audio.ts");
    assert.match(route, /enqueueStaticAudioGeneration\(/);
    assert.match(
      route,
      /enqueueStaticAudioGeneration\(\s*text,\s*parsedKey\.mode,\s*undefined,\s*priority,\s*userId\s*\)/,
    );
    assert.doesNotMatch(
      route,
      /enqueueStaticAudioGeneration\(\s*text,\s*parsedKey\.mode,\s*undefined,\s*priority\s*\)/,
    );
  });

  it("enqueueStaticAudioGeneration stamps job userId (not hard-coded system-only)", () => {
    const queue = readSrc("../staticAudioGenerationQueue.ts");
    assert.match(queue, /userId\?: string/);
    assert.match(queue, /const jobUserId = userId\?\.trim\(\) \|\| "system"/);
    assert.match(queue, /enqueueAiJob\(\s*"static-audio\.generate",\s*jobUserId/);
    assert.doesNotMatch(
      queue,
      /enqueueAiJob\(\s*"static-audio\.generate",\s*"system"/,
    );
  });

  it("runStaticAudioGenerate builds generationCtx from job userId before TTS", () => {
    const runner = readSrc("../domain-ai/static-audio-runners.ts");
    assert.match(runner, /generationCtx/);
    assert.match(runner, /route: "static-audio\/generate"/);
    assert.match(runner, /generateAndPersistStaticPhrase\(/);
    assert.match(runner, /generationCtx/);
  });

  it("generateAndPersistStaticPhrase forwards generationCtx to generateOpenAiTts", () => {
    const gen = readSrc("../staticAudioGeneration.ts");
    assert.match(gen, /generationCtx\?: TtsGenerationContext/);
    assert.match(gen, /generateOpenAiTts\(\s*\{[^}]*\},\s*generationCtx/);
  });

  it("dispatchAiJob forwards job userId into runStaticAudioGenerate", () => {
    const handlers = readSrc("../ai-job-handlers.ts");
    const dispatch = readSrc("../ai-handlers/index.ts");
    assert.match(handlers, /dispatchAiJob\(type, payload, \{ userId: opts\?\.userId \}\)/);
    assert.match(dispatch, /opts\?: \{ userId\?: string \}/);
    assert.match(dispatch, /userId: opts\?\.userId \?\? staticInput\.userId/);
  });
});
