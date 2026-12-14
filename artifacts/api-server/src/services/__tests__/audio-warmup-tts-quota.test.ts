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
 * Regression: POST /api/audio-warmup/enqueue stamps job.userId and the worker
 * must pass generationCtx into generateOpenAiTts so assertTtsCacheMissAllowed
 * enforces FREE50/PREMIUM500. Omitting ctx remints past caps (studyTexts /
 * story phrases / coach dialogue can force cache misses).
 */
describe("audio.warmup job daily quota wiring", () => {
  it("POST /audio-warmup/enqueue stamps auth userId on the job", () => {
    const route = readSrc("../../routes/audio-warmup.ts");
    assert.match(route, /enqueueAiJob\(\s*"audio\.warmup",\s*userId/);
  });

  it("runAiJobHandler forwards userId into dispatchAiJob", () => {
    const handlers = readSrc("../ai-job-handlers.ts");
    assert.match(handlers, /dispatchAiJob\(type, payload, \{ userId: opts\?\.userId \}\)/);
  });

  it("dispatchAiJob forwards job userId into runAudioWarmup", () => {
    const dispatch = readSrc("../ai-handlers/index.ts");
    assert.match(dispatch, /opts\?: \{ userId\?: string \}/);
    assert.match(dispatch, /case "audio\.warmup"/);
    assert.match(dispatch, /userId: opts\?\.userId \?\? warmupInput\.userId/);
  });

  it("runAudioWarmup builds generationCtx and passes it into static TTS", () => {
    const runner = readSrc("../domain-ai/audio-warmup-runner.ts");
    assert.match(runner, /userId\?: string/);
    assert.match(runner, /route: "audio\/warmup"/);
    assert.match(runner, /generationCtx/);
    assert.match(runner, /generateAndPersistStaticPhrase\(/);
    assert.match(runner, /generationCtx/);
    assert.match(runner, /isTtsRateLimitedError/);
  });

  it("generateAndPersistStaticPhrase forwards generationCtx to generateOpenAiTts", () => {
    const gen = readSrc("../staticAudioGeneration.ts");
    assert.match(gen, /generationCtx\?: TtsGenerationContext/);
    assert.match(gen, /generateOpenAiTts\(\s*\{[^}]*\},\s*generationCtx/);
    assert.match(gen, /TtsRateLimitedError/);
  });
});
