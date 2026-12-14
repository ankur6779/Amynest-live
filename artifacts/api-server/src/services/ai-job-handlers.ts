import { generateOpenAiTts } from "./ttsGenerate.js";
import type { SynthesizeOptions } from "./ttsCacheService.js";
import type { ChatMessage } from "./openai-chat.js";
import { chatCompletionWithTimeout, AI_CHAT_TIMEOUT_MS } from "./openai-chat.js";
import {
  getPromptCache,
  promptCacheKey,
  setPromptCache,
} from "../utils/ai-prompt-cache.js";
import { logger } from "../lib/logger.js";

export interface OpenAiChatPayload {
  namespace: string;
  messages: ChatMessage[];
  model?: string;
  max_completion_tokens?: number;
  temperature?: number;
  json?: boolean;
}

export interface TtsSynthesizePayload {
  text: string;
  options?: SynthesizeOptions;
}

export async function runAiJobHandler(
  type: string,
  payload: unknown,
  opts?: { userId?: string },
): Promise<unknown> {
  const { unwrapJobPayload } = await import("../queue/ai-job-payload.js");
  const unwrapped = unwrapJobPayload(payload);
  const inner = unwrapped.routeName === "legacy" ? payload : unwrapped.input;
  const routeName =
    unwrapped.routeName === "legacy" ? "tts/synthesize" : unwrapped.routeName;

  switch (type) {
    case "openai.chat":
    case "openai.chat_json":
      return handleOpenAiChat(inner as OpenAiChatPayload, type === "openai.chat_json");
    case "tts.synthesize":
      return handleTtsSynthesize(inner as TtsSynthesizePayload, {
        userId: opts?.userId,
        route: routeName,
      });
    default: {
      const { dispatchAiJob } = await import("./ai-handlers/index.js");
      return dispatchAiJob(type, payload, { userId: opts?.userId });
    }
  }
}

async function handleOpenAiChat(
  payload: OpenAiChatPayload,
  jsonMode: boolean,
): Promise<{ content: string | null; timedOut: boolean; cached: boolean }> {
  const cacheKey = promptCacheKey(payload.namespace, {
    messages: payload.messages,
    model: payload.model,
    json: jsonMode,
  });
  const cached = getPromptCache<{ content: string | null }>(cacheKey);
  if (cached) {
    return { content: cached.content, timedOut: false, cached: true };
  }

  const outcome = await chatCompletionWithTimeout(
    {
      model: payload.model,
      messages: payload.messages,
      max_completion_tokens: payload.max_completion_tokens,
      temperature: payload.temperature,
      ...(jsonMode ? { response_format: { type: "json_object" as const } } : {}),
    },
    AI_CHAT_TIMEOUT_MS,
  );

  if (outcome.content && !outcome.timedOut) {
    setPromptCache(cacheKey, { content: outcome.content });
  }

  return {
    content: outcome.content,
    timedOut: outcome.timedOut,
    cached: false,
  };
}

async function handleTtsSynthesize(
  payload: TtsSynthesizePayload,
  ctx?: { userId?: string; route?: string },
): Promise<{
  cacheKey: string;
  audioUrl: string;
  contentType: string;
  charCount: number;
  cached: boolean;
}> {
  const opts = payload.options ?? {};
  // Daily tts_generation quota only runs when ctx.userId is set (cache-miss path
  // inside generateOpenAiTts). Omitting it silently remints past free/premium caps.
  const generationCtx =
    ctx?.userId && ctx.userId !== "anonymous"
      ? { userId: ctx.userId, route: ctx.route ?? "tts/synthesize" }
      : undefined;
  const result = await generateOpenAiTts(
    {
      text: payload.text,
      voice: opts.voiceId,
      mode: opts.mode ?? "default",
      category: opts.mode === "phonics" ? "phonics" : "words",
    },
    generationCtx,
  );
  if (!result) throw new Error("tts_failed");
  logger.info(
    {
      evt: "ai_job.tts_done",
      cacheKey: result.cacheKey,
      cached: result.cached,
      charCount: payload.text.length,
      userId: generationCtx?.userId,
    },
    "TTS job completed",
  );
  return {
    cacheKey: result.cacheKey,
    audioUrl: result.url,
    contentType: "audio/mpeg",
    charCount: payload.text.length,
    cached: result.cached,
  };
}
