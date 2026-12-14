import type { StaticAudioMode } from "@workspace/static-audio";
import { generateAndPersistStaticPhrase } from "../staticAudioGeneration.js";

export async function runStaticAudioGenerate(input: {
  text: string;
  mode: StaticAudioMode;
  source?: string;
  /** Job-stamped user — required for client-triggered paths (missing reports / warmup). */
  userId?: string;
}): Promise<{ hash: string; bytes: number } | null> {
  const generationCtx =
    input.userId && input.userId !== "system" && input.userId !== "anonymous"
      ? { userId: input.userId, route: "static-audio/generate" }
      : undefined;
  const buffer = await generateAndPersistStaticPhrase(
    input.text,
    input.mode,
    input.source ?? "worker",
    generationCtx,
  );
  if (!buffer?.byteLength) return null;
  const { getStaticAudioHash } = await import("@workspace/static-audio");
  return { hash: getStaticAudioHash(input.text.trim(), input.mode), bytes: buffer.byteLength };
}
