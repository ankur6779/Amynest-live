import { AsyncLocalStorage } from "node:async_hooks";
import { type TtsProvider, type VoiceSettings, estimateSpeechSeconds } from "@workspace/content-orchestration";
import { generateOpenAiTts } from "./ttsGenerate.js";
import { isTtsRateLimitedError } from "./ttsCostGuardService.js";

type TutorTtsStore = { userId: string };

const tutorTtsAls = new AsyncLocalStorage<TutorTtsStore>();

/** Bind the authenticated tutor caller so OpenAiTtsProvider can meter TTS. */
export function runWithTutorTtsUser<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  return tutorTtsAls.run({ userId }, fn);
}

export class OpenAiTtsProvider implements TtsProvider {
  async synthesize(
    text: string,
    settings: VoiceSettings,
  ): Promise<{ audioUrl: string; durationEstimateSec: number }> {
    const duration = estimateSpeechSeconds(text, settings);
    const userId = tutorTtsAls.getStore()?.userId;
    const generationCtx =
      userId && userId !== "anonymous"
        ? { userId, route: "content/tutor/turn" as const }
        : undefined;

    try {
      const result = await generateOpenAiTts(
        {
          text,
          speed: settings.speed,
          mode: settings.slowMode ? "phonics" : "default",
          category: "sentences",
        },
        generationCtx,
      );

      if (result && result.url) {
        return {
          audioUrl: result.url,
          durationEstimateSec: duration,
        };
      }
    } catch (err) {
      if (isTtsRateLimitedError(err)) throw err;
      /* ignore and fallback */
    }

    const params = new URLSearchParams({
      text: text.slice(0, 120),
      speed: String(settings.speed),
      slow: settings.slowMode ? "1" : "0",
      friendly: settings.childFriendly ? "1" : "0",
    });
    return {
      audioUrl: `/api/content/tutor/voice/mock?${params.toString()}`,
      durationEstimateSec: duration,
    };
  }
}
