import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));

function readSrc(rel: string): string {
  return readFileSync(join(here, rel), "utf8");
}

describe("spelling session + tutor TTS daily quota wiring", () => {
  it("spellingSessionAudio passes generationCtx into generateOpenAiTts", () => {
    const src = readSrc("../spellingSessionAudio.ts");
    assert.match(src, /generateOpenAiTts\(/);
    assert.match(src, /route: "spelling\/session-audio"/);
    assert.match(src, /userId/);
    assert.doesNotMatch(src, /synthesizeSafe/);
    assert.match(src, /isTtsRateLimitedError/);
  });

  it("public spelling audio route loads session userId and maps 429", () => {
    const src = readSrc("../../routes/spelling.ts");
    assert.match(src, /userId: spellingSessionsTable\.userId/);
    assert.match(src, /readSpellingSessionWordAudio\(/);
    assert.match(src, /session\.userId/);
    assert.match(src, /status\(429\)\.json\(ttsRateLimitResponseBody/);
  });

  it("OpenAiTtsProvider meters via ALS-bound userId", () => {
    const src = readSrc("../tutorTtsProvider.ts");
    assert.match(src, /AsyncLocalStorage/);
    assert.match(src, /runWithTutorTtsUser/);
    assert.match(src, /route: "content\/tutor\/turn"/);
    assert.match(src, /generateOpenAiTts\(/);
    assert.match(src, /generationCtx/);
    assert.match(src, /isTtsRateLimitedError/);
  });

  it("tutorService wraps handleTutorTurn / startTutorWithContent in runWithTutorTtsUser", () => {
    const src = readSrc("../../lib/tutorService.ts");
    assert.match(src, /runWithTutorTtsUser\(params\.userId/);
    assert.match(src, /processTutorTurn/);
    assert.match(src, /startTutorForContent/);
  });

  it("content tutor turn route maps TtsRateLimitedError to HTTP 429", () => {
    const src = readSrc("../../routes/content-orchestration.ts");
    assert.match(src, /handleTutorTurn\(/);
    assert.match(src, /isTtsRateLimitedError/);
    assert.match(src, /status\(429\)\.json\(ttsRateLimitResponseBody/);
  });
});
