import { randomUUID } from "crypto";
import { eq, and, desc, sql } from "drizzle-orm";
import {
  db,
  aiCacheTable,
  userCoachSessionsTable,
  coachWinGenerationsTable,
} from "@workspace/db";
import { logger } from "../lib/logger.js";
import { startCoachPerfSpan, withCoachPerf } from "../lib/coach-performance.js";
import {
  buildAntiRepetitionPromptBlock,
  buildDiversityPromptBlock,
  buildFeedbackPromptBlock,
  isWinTooSimilar,
  type CoachWinFeedbackEntry,
} from "./coachWinAntiRepetition.js";
import { buildGoalSpecificInitialFallback, buildGoalSpecificFallbackWin } from "./coachGoalFallbackLibrary.js";
import { recordCoachObservabilityEvent } from "./coachObservabilityService.js";
import { COACH_OPENAI_TIMEOUT_MS } from "@workspace/coach-journey";
import { resolveOpenAiChatModel } from "./openai-model-catalog.js";

export const COACH_TOTAL_WINS = 12;
export const COACH_INITIAL_WINS = 2;
export const COACH_REMAINING_WINS = 10;
export const COACH_SOURCE = "amy_coach";
const NAMESPACE = "ai_coach_v4";
const DB_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** @deprecated Use COACH_OPENAI_TIMEOUT_MS from @workspace/coach-journey */
export const INITIAL_AI_TIMEOUT_MS = COACH_OPENAI_TIMEOUT_MS;
/** @deprecated Use COACH_OPENAI_TIMEOUT_MS from @workspace/coach-journey */
export const NEXT_WIN_AI_TIMEOUT_MS = COACH_OPENAI_TIMEOUT_MS;

/** Fast static 2-win plan when AI times out or fails — goal-family specific. */
export function staticInitialWinsFallback(goalLabel: string, input: CoachInput): CoachPlan {
  return buildGoalSpecificInitialFallback(input.goal ?? "generic", goalLabel, input);
}

export interface CoachWin {
  win: number;
  title: string;
  objective: string;
  deep_explanation: string;
  actions: string[];
  example: string;
  mistake_to_avoid: string;
  micro_task: string;
  duration: string;
  science_reference: string;
}

export interface CoachPlan {
  title: string;
  root_cause: string;
  summary: string;
  wins: CoachWin[];
}

export interface CoachInput {
  goal?: string;
  ageGroup?: string;
  severity?: string;
  triggers?: string[];
  routine?: string;
  topicAnswers?: Record<string, string | string[]>;
}

export type CoachGenerationStatus = "partial" | "complete";

const inFlightBackground = new Set<string>();

const isStr = (v: unknown): v is string =>
  typeof v === "string" && v.trim().length > 0;

export function validateWin(w: unknown): w is CoachWin {
  if (!w || typeof w !== "object") return false;
  const o = w as Record<string, unknown>;
  return (
    typeof o.win === "number" &&
    isStr(o.title) &&
    isStr(o.objective) &&
    isStr(o.deep_explanation) &&
    Array.isArray(o.actions) && o.actions.length >= 3 && o.actions.length <= 6 &&
    o.actions.every(isStr) &&
    isStr(o.example) &&
    isStr(o.mistake_to_avoid) &&
    isStr(o.micro_task) &&
    isStr(o.duration) &&
    isStr(o.science_reference)
  );
}

export function validatePartialPlan(p: unknown): p is CoachPlan {
  if (!p || typeof p !== "object") return false;
  const o = p as Record<string, unknown>;
  if (!isStr(o.title) || !isStr(o.root_cause) || !isStr(o.summary)) return false;
  if (!Array.isArray(o.wins) || o.wins.length !== COACH_INITIAL_WINS) return false;
  if (!o.wins.every(validateWin)) return false;
  return o.wins.every((w, i) => (w as CoachWin).win === i + 1);
}

export function validatePlan(p: unknown): p is CoachPlan {
  if (!p || typeof p !== "object") return false;
  const o = p as Record<string, unknown>;
  if (!isStr(o.title) || !isStr(o.root_cause) || !isStr(o.summary)) return false;
  if (!Array.isArray(o.wins) || o.wins.length !== COACH_TOTAL_WINS) return false;
  if (!o.wins.every(validateWin)) return false;
  return o.wins.every((w, i) => (w as CoachWin).win === i + 1);
}

function validateRemainingWins(wins: unknown, startWin: number): wins is CoachWin[] {
  if (!Array.isArray(wins) || wins.length !== COACH_REMAINING_WINS) return false;
  if (!wins.every(validateWin)) return false;
  return wins.every((w, i) => w.win === startWin + i);
}

export function mergeCoachPlan(
  meta: Pick<CoachPlan, "title" | "root_cause" | "summary">,
  initialWins: CoachWin[],
  remainingWins: CoachWin[],
): CoachPlan {
  return {
    ...meta,
    wins: [...initialWins, ...remainingWins].map((w, i) => ({ ...w, win: i + 1 })),
  };
}

function minimalCoachFallbackWin(winNumber: number, goalLabel: string): CoachWin {
  return {
    win: winNumber,
    title: "Try one smaller step",
    objective: `Make steady progress on ${goalLabel.toLowerCase()}`,
    deep_explanation:
      "When a strategy feels too big, shrinking the step keeps momentum without overwhelming your child. " +
      "Small wins rebuild trust and make the next attempt easier.",
    actions: [
      "Pick one tiny action for today only and write it in one sentence",
      "Practice once when everyone is calm, not during the hardest moment",
      "Use the same words each time so the cue becomes predictable",
      "Celebrate any attempt, even partial, with one specific sentence",
    ],
    example:
      "Instead of fixing the whole routine, parent says: 'Tonight we try one thing — shoes by the door before story.'",
    mistake_to_avoid: "Adding more rules when the current step still feels too hard.",
    micro_task: "Write one sticky-note reminder for today's tiny step.",
    duration: "3–5 days",
    science_reference: "Fogg, 2019 — Tiny Habits; Bandura, 1977 — self-efficacy",
  };
}

export async function loadFallbackPlan(input: CoachInput, goalLabel: string): Promise<CoachPlan> {
  const { buildGoalSpecificFullFallback } = await import("./coachGoalFallbackLibrary.js");
  return buildGoalSpecificFullFallback(input.goal ?? "generic", goalLabel, input);
}

export async function upsertCoachGeneration(params: {
  generationId: string;
  sessionId: string;
  userId: string;
  cacheKey: string;
  input: CoachInput;
  plan: CoachPlan;
  status: CoachGenerationStatus;
  errorMessage?: string;
}): Promise<void> {
  const dbStep = params.status === "complete" ? "DB_WRITE_COMPLETE" : "DB_WRITE_PARTIAL";
  try {
    await withCoachPerf(dbStep, { generationId: params.generationId, userId: params.userId }, async () =>
      db.insert(coachWinGenerationsTable)
      .values({
        generationId: params.generationId,
        sessionId: params.sessionId,
        userId: params.userId,
        cacheKey: params.cacheKey,
        input: params.input as unknown as Record<string, unknown>,
        planJson: params.plan as unknown as Record<string, unknown>,
        wins: params.plan.wins as unknown as Record<string, unknown>[],
        status: params.status,
        source: COACH_SOURCE,
        errorMessage: params.errorMessage ?? null,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: coachWinGenerationsTable.generationId,
        set: {
          planJson: params.plan as unknown as Record<string, unknown>,
          wins: params.plan.wins as unknown as Record<string, unknown>[],
          status: params.status,
          errorMessage: params.errorMessage ?? null,
          updatedAt: new Date(),
        },
      }),
    );
  } catch (err) {
    logger.warn({ err, generationId: params.generationId }, "coach win generation DB upsert failed");
  }
}

async function maybeHydrateFromCache(
  row: { cacheKey: string; status: string; planJson: unknown; generationId: string; sessionId: string },
): Promise<{
  generationId: string;
  sessionId: string;
  status: CoachGenerationStatus;
  plan: CoachPlan;
} | null> {
  const plan = row.planJson as CoachPlan;
  if (row.status === "complete" || plan.wins.length >= COACH_TOTAL_WINS) {
    return {
      generationId: row.generationId,
      sessionId: row.sessionId,
      status: "complete",
      plan,
    };
  }
  const cached = await dbGetCoachCache(row.cacheKey);
  if (cached && validatePlan(cached)) {
    return {
      generationId: row.generationId,
      sessionId: row.sessionId,
      status: "complete",
      plan: cached,
    };
  }
  return {
    generationId: row.generationId,
    sessionId: row.sessionId,
    status: "partial",
    plan,
  };
}

export async function getCoachGenerationBySession(
  userId: string,
  sessionId: string,
): Promise<{
  generationId: string;
  sessionId: string;
  status: CoachGenerationStatus;
  plan: CoachPlan;
} | null> {
  try {
    const [row] = await db
      .select()
      .from(coachWinGenerationsTable)
      .where(
        and(
          eq(coachWinGenerationsTable.userId, userId),
          eq(coachWinGenerationsTable.sessionId, sessionId),
        ),
      )
      .orderBy(desc(coachWinGenerationsTable.updatedAt))
      .limit(1);
    if (!row) return null;
    return maybeHydrateFromCache(row);
  } catch (err) {
    logger.warn({ err, userId, sessionId }, "coach win generation fetch failed");
    return null;
  }
}

export async function getCoachGenerationById(
  userId: string,
  generationId: string,
): Promise<{
  generationId: string;
  sessionId: string;
  status: CoachGenerationStatus;
  plan: CoachPlan;
} | null> {
  try {
    const [row] = await db
      .select()
      .from(coachWinGenerationsTable)
      .where(
        and(
          eq(coachWinGenerationsTable.userId, userId),
          eq(coachWinGenerationsTable.generationId, generationId),
        ),
      )
      .limit(1);
    if (!row) return null;
    return maybeHydrateFromCache(row);
  } catch (err) {
    logger.warn({ err, userId, generationId }, "coach win generation fetch by id failed");
    return null;
  }
}

export async function dbSetCoachCache(cacheKey: string, input: CoachInput, plan: CoachPlan): Promise<void> {
  try {
    await db
      .insert(aiCacheTable)
      .values({ cacheKey, namespace: NAMESPACE, input, response: plan })
      .onConflictDoUpdate({
        target: aiCacheTable.cacheKey,
        set: { input, response: plan, createdAt: new Date() },
      });
  } catch (err) {
    logger.warn({ err }, "ai-coach DB cache write failed");
  }
}

/**
 * Decide whether an incoming planJson write may replace the stored session plan.
 *
 * Generate enqueues `ai-coach.remaining_wins` (fills wins 3..12) while the client
 * can concurrently POST `/coach/next-win` with only client-held existingWins.
 * Blind UPDATEs let the shorter next-win merge truncate a completed remaining_wins
 * plan — Continue plan then restores a 3-win stump. Never shrink win count.
 */
export type CoachSessionPlanWriteDecision =
  | { action: "write"; plan: CoachPlan }
  | {
      action: "skip";
      reason: "would_truncate";
      existingWinCount: number;
      incomingWinCount: number;
    };

export function chooseCoachSessionPlanWrite(
  existingPlan: unknown | null | undefined,
  incoming: CoachPlan,
): CoachSessionPlanWriteDecision {
  const existingWins = (existingPlan as { wins?: unknown } | null | undefined)?.wins;
  const existingCount = Array.isArray(existingWins) ? existingWins.length : 0;
  const incomingCount = Array.isArray(incoming.wins) ? incoming.wins.length : 0;

  if (existingCount > 0 && incomingCount < existingCount) {
    return {
      action: "skip",
      reason: "would_truncate",
      existingWinCount: existingCount,
      incomingWinCount: incomingCount,
    };
  }
  return { action: "write", plan: incoming };
}

export async function updateCoachSessionPlan(
  userId: string,
  sessionId: string,
  plan: CoachPlan,
): Promise<void> {
  try {
    const incomingWinCount = Array.isArray(plan.wins) ? plan.wins.length : 0;

    // Atomic guard: concurrent next-win vs remaining_wins must not shrink wins.
    const updated = await db
      .update(userCoachSessionsTable)
      .set({ planJson: plan as unknown as Record<string, unknown> })
      .where(
        and(
          eq(userCoachSessionsTable.userId, userId),
          eq(userCoachSessionsTable.sessionId, sessionId),
          sql`(
            jsonb_typeof(${userCoachSessionsTable.planJson} -> 'wins') IS DISTINCT FROM 'array'
            OR jsonb_array_length(
              COALESCE(${userCoachSessionsTable.planJson} -> 'wins', '[]'::jsonb)
            ) <= ${incomingWinCount}
          )`,
        ),
      )
      .returning({ sessionId: userCoachSessionsTable.sessionId });

    if (updated.length > 0) return;

    const [row] = await db
      .select({ planJson: userCoachSessionsTable.planJson })
      .from(userCoachSessionsTable)
      .where(
        and(
          eq(userCoachSessionsTable.userId, userId),
          eq(userCoachSessionsTable.sessionId, sessionId),
        ),
      )
      .limit(1);
    if (!row) return;

    const decision = chooseCoachSessionPlanWrite(row.planJson, plan);
    if (decision.action === "skip") {
      logger.warn(
        {
          sessionId,
          userId,
          existingWinCount: decision.existingWinCount,
          incomingWinCount: decision.incomingWinCount,
        },
        "ai-coach session plan update skipped (would truncate wins)",
      );
    }
  } catch (err) {
    logger.warn({ err, sessionId }, "ai-coach session plan update failed (non-fatal)");
  }
}

function buildPromptContext(
  input: CoachInput,
  goalLabel: string,
  goalBrief: string,
  renderTopicAnswersBlock: (ta?: Record<string, string | string[]>) => string,
): { triggers: string; topicBlock: string; ageBrief: string } {
  const triggers = (input.triggers ?? []).join(", ") || "not specified";
  const topicBlock = renderTopicAnswersBlock(input.topicAnswers);
  const ageBrief =
    input.ageGroup === "10+"
      ? `TWEEN/TEEN (10+ yrs): collaborative problem-solving, validate before guiding.`
      : input.ageGroup === "8-10"
        ? `MIDDLE CHILDHOOD (8–10 yrs): build competence and emotion-naming.`
        : input.ageGroup === "5-7"
          ? `EARLY SCHOOL AGE (5–7 yrs): visual schedules, short emotion-coaching scripts.`
          : `EARLY CHILDHOOD (2–4 yrs): co-regulation and choice within limits.`;
  void goalBrief;
  return { triggers, topicBlock, ageBrief };
}

async function callInitialCoachAi(
  input: CoachInput,
  goalLabel: string,
  goalBrief: string,
  renderTopicAnswersBlock: (ta?: Record<string, string | string[]>) => string,
  intelligenceBlock?: string,
  traceId?: string,
): Promise<CoachPlan | null> {
  const { triggers, topicBlock } = buildPromptContext(
    input,
    goalLabel,
    goalBrief,
    renderTopicAnswersBlock,
  );

  const systemPrompt =
    "Parenting coach. Generate exactly 2 evidence-backed, actionable wins tailored to the SPECIFIC goal. Valid JSON only.";

  const userPrompt = `Generate exactly 2 evidence-backed, actionable wins.

Goal: ${goalLabel}
Age: ${input.ageGroup}
Severity: ${input.severity}
Triggers: ${triggers}
Routine: ${input.routine}
${topicBlock}
JSON only:
{"title":"...","root_cause":"3-4 sentences with developmental science","summary":"2 sentences","wins":[{"win":1,"title":"...","objective":"...","deep_explanation":"5-6 lines explaining the mechanism in plain language","actions":["detailed step 1","detailed step 2","detailed step 3","detailed step 4"],"example":"2 sentences","mistake_to_avoid":"...","micro_task":"...","duration":"...","science_reference":"Named study/researcher/guideline with year when known; include 1-2 sources separated by semicolons"},{"win":2,...}]}
STRICT: each actions array should have 4-6 specific steps when possible. science_reference must name a real researcher, paper, clinical guideline, or organization (AAP, WHO, CDC, NIH, NICE, RCPCH, etc.); do not write only "research shows".
${goalBrief}
${intelligenceBlock ? `\n${intelligenceBlock}` : ""}`;

  const { chatCompletionWithTimeout } = await import("./openai-chat.js");
  const outcome = await chatCompletionWithTimeout(
    {
      model: resolveOpenAiChatModel("fast"),
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      response_format: { type: "json_object" },
      max_completion_tokens: 1600,
      temperature: 0.6,
      traceId,
    },
    COACH_OPENAI_TIMEOUT_MS,
  );
  if (outcome.timedOut) return null;
  const rawContent = outcome.content ?? "";
  if (!rawContent) return null;
  try {
    const parsed = JSON.parse(rawContent);
    if (validatePartialPlan(parsed)) return parsed;
  } catch {
    recordCoachObservabilityEvent("coach_json_parse_failed", { goal: input.goal, phase: "initial" });
  }
  return null;
}

export async function generateInitialCoachWins(
  input: CoachInput,
  goalLabel: string,
  goalBrief: string,
  renderTopicAnswersBlock: (ta?: Record<string, string | string[]>) => string,
  intelligenceBlock?: string,
  traceId?: string,
): Promise<{ plan: CoachPlan; aiOk: boolean }> {
  const aiSpan = startCoachPerfSpan("AI_CALL_INITIAL", { goal: input.goal });
  try {
    const plan = await callInitialCoachAi(
      input,
      goalLabel,
      goalBrief,
      renderTopicAnswersBlock,
      intelligenceBlock,
      traceId,
    );
    if (plan) {
      const dup = plan.wins.some((w, i) =>
        plan.wins.slice(0, i).some((prior) => isWinTooSimilar(w, [prior])),
      );
      if (!dup) {
        aiSpan.end({ aiOk: true, wins: COACH_INITIAL_WINS });
        return { plan, aiOk: true };
      }
      recordCoachObservabilityEvent("coach_semantic_duplicate_detected", { goal: input.goal, phase: "initial" });
      recordCoachObservabilityEvent("coach_duplicate_prevented", { goal: input.goal, phase: "initial" });
      aiSpan.end({ aiOk: false, reason: "duplicate_initial_wins" });
    } else {
      aiSpan.end({ aiOk: false, reason: "validation_failed" });
    }
  } catch (err) {
    aiSpan.end({ aiOk: false, error: true });
    if (err instanceof Error && err.message.includes("timeout")) {
      recordCoachObservabilityEvent("coach_ai_timeout", { goal: input.goal, phase: "initial" });
    } else {
      logger.error({ err }, "ai-coach initial wins OpenAI error");
    }
  }

  void import("./coachObservabilityService.js").then(({ recordCoachObservabilityEvent }) =>
    recordCoachObservabilityEvent("coach_fallback_used", { goal: input.goal, phase: "initial" }),
  );

  return { plan: staticInitialWinsFallback(goalLabel, input), aiOk: false };
}

export function coachWinPhaseHint(winNumber: number): string {
  if (winNumber <= 2) return "Connect & diagnose";
  if (winNumber <= 4) return "Set expectations & give autonomy";
  if (winNumber <= 7) return "Build regulation & skills";
  if (winNumber <= 9) return "Repair & track progress";
  if (winNumber <= 11) return "Consistency & setbacks";
  return "Family identity & long-term";
}

export async function generateNextCoachWin(
  input: CoachInput,
  goalLabel: string,
  goalBrief: string,
  meta: Pick<CoachPlan, "title" | "root_cause" | "summary">,
  existingWins: CoachWin[],
  nextWinNumber: number,
  renderTopicAnswersBlock: (ta?: Record<string, string | string[]>) => string,
  intelligenceBlock?: string,
  feedbackHistory: CoachWinFeedbackEntry[] = [],
): Promise<{ win: CoachWin; aiOk: boolean }> {
  if (
    nextWinNumber < COACH_INITIAL_WINS + 1 ||
    nextWinNumber > COACH_TOTAL_WINS ||
    existingWins.length !== nextWinNumber - 1
  ) {
    throw new Error("invalid_next_win_request");
  }

  const phase = coachWinPhaseHint(nextWinNumber);
  const { triggers, topicBlock } = buildPromptContext(
    input,
    goalLabel,
    goalBrief,
    renderTopicAnswersBlock,
  );
  const existingSummary = existingWins
    .map((w) => `#${w.win} "${w.title}" — ${w.objective}`)
    .join("\n");

  const antiRepeatBlock = buildAntiRepetitionPromptBlock(existingWins);
  const feedbackBlock = buildFeedbackPromptBlock(feedbackHistory);
  const diversityBlock = buildDiversityPromptBlock(nextWinNumber);

  const systemPrompt =
    "Parenting coach. Generate exactly ONE next win in a 12-win plan. Valid JSON only. No markdown.";

  const userPrompt = `Goal: ${goalLabel}
Age: ${input.ageGroup} | Severity: ${input.severity}
Triggers: ${triggers} | Routine: ${input.routine}
${topicBlock}
Plan: ${meta.title}
Root cause: ${meta.root_cause}

Wins already done (do NOT repeat):
${existingSummary}

Write win #${nextWinNumber} of ${COACH_TOTAL_WINS}. Phase: ${phase}.
Return ONLY:
{"win":{"win":${nextWinNumber},"title":"3-6 words","objective":"one sentence","deep_explanation":"5-6 lines explaining the evidence-backed mechanism in plain parent language","actions":["detailed step 1","detailed step 2","detailed step 3","detailed step 4"],"example":"2 sentences","mistake_to_avoid":"one sentence","micro_task":"under 5 min today","duration":"e.g. 3-5 days","science_reference":"1-2 named researchers/studies/guidelines with year when known, separated by semicolons"}}
STRICT: win number must be ${nextWinNumber}; 4-6 specific actions when possible; no overlap with prior wins; science_reference must name a real paper/researcher/guideline, not a generic claim.
${goalBrief}
${antiRepeatBlock}
${feedbackBlock}
${diversityBlock}
${intelligenceBlock ? `\n${intelligenceBlock}` : ""}`;

  const aiSpan = startCoachPerfSpan("AI_CALL_NEXT_WIN", {
    goal: input.goal,
    win: nextWinNumber,
  });
  try {
    const { chatCompletionWithTimeout } = await import("./openai-chat.js");
    const outcome = await chatCompletionWithTimeout(
      {
        model: resolveOpenAiChatModel("fast"),
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        response_format: { type: "json_object" },
        max_completion_tokens: 1800,
        temperature: 0.6,
      },
      NEXT_WIN_AI_TIMEOUT_MS,
    );
    if (outcome.timedOut) {
      recordCoachObservabilityEvent("coach_ai_timeout", { goal: input.goal, win: nextWinNumber });
    }
    const rawContent = outcome.content ?? "";
    if (rawContent) {
      try {
        const parsed = JSON.parse(rawContent) as { win?: unknown };
        const w = parsed.win;
        if (validateWin(w) && (w as CoachWin).win === nextWinNumber) {
          const candidate = w as CoachWin;
          if (!isWinTooSimilar(candidate, existingWins)) {
            aiSpan.end({ aiOk: true, win: nextWinNumber });
            return { win: candidate, aiOk: true };
          }
          recordCoachObservabilityEvent("coach_semantic_duplicate_detected", {
            goal: input.goal,
            win: nextWinNumber,
            title: candidate.title,
          });
          recordCoachObservabilityEvent("coach_duplicate_prevented", {
            goal: input.goal,
            win: nextWinNumber,
          });
          aiSpan.end({ aiOk: false, reason: "duplicate_win" });
        }
      } catch {
        recordCoachObservabilityEvent("coach_json_parse_failed", {
          goal: input.goal,
          win: nextWinNumber,
        });
      }
    }
    aiSpan.end({ aiOk: false, reason: "validation_failed" });
  } catch (err) {
    aiSpan.end({ aiOk: false, error: true });
    logger.error({ err, win: nextWinNumber }, "ai-coach next win OpenAI error");
  }

  const fallbackWin = buildGoalSpecificFallbackWin(
    input.goal ?? "generic",
    goalLabel,
    input,
    nextWinNumber,
    existingWins,
    feedbackHistory,
  );
  if (validateWin(fallbackWin)) {
    recordCoachObservabilityEvent("coach_fallback_used", { goal: input.goal, win: nextWinNumber });
    return { win: fallbackWin, aiOk: false };
  }

  logger.warn({ win: nextWinNumber, goal: input.goal }, "ai-coach next win using minimal fallback");
  return {
    win: minimalCoachFallbackWin(nextWinNumber, goalLabel),
    aiOk: false,
  };
}

export async function generateRemainingWinsWithAi(
  input: CoachInput,
  goalLabel: string,
  goalBrief: string,
  meta: Pick<CoachPlan, "title" | "root_cause" | "summary">,
  existingWins: CoachWin[],
  renderTopicAnswersBlock: (ta?: Record<string, string | string[]>) => string,
  intelligenceBlock?: string,
): Promise<{ wins: CoachWin[]; aiOk: boolean }> {
  const startWin = COACH_INITIAL_WINS + 1;
  const { triggers, topicBlock } = buildPromptContext(
    input,
    goalLabel,
    goalBrief,
    renderTopicAnswersBlock,
  );
  const existingSummary = existingWins
    .map((w) => `#${w.win} "${w.title}" — ${w.objective}`)
    .join("\n");

  const systemPrompt = `You are a specialist child psychologist and parenting coach.
Generate 10 more personalized wins that continue an existing 12-win plan.
Do NOT repeat or rephrase the first 2 wins already written.
Return valid JSON only.`;

  const userPrompt = `Parenting goal: ${goalLabel}
Child age: ${input.ageGroup} years
Severity: ${input.severity}
Triggers: ${triggers}
Routine: ${input.routine}
${topicBlock}
Plan title: ${meta.title}
Root cause (already written): ${meta.root_cause}

Already written — DO NOT repeat these wins:
${existingSummary}

Generate 10 MORE wins numbered ${startWin} through ${COACH_TOTAL_WINS}.
Progression: expectations & autonomy → regulation & skills → repair & track → consistency → identity.

Return ONLY:
{
  "wins": [
    { "win": ${startWin}, "title": "...", "objective": "...", "deep_explanation": "5-6 lines explaining the evidence-backed mechanism in plain parent language", "actions": ["detailed step 1", "detailed step 2", "detailed step 3", "detailed step 4"], "example": "...", "mistake_to_avoid": "...", "micro_task": "...", "duration": "...", "science_reference": "1-2 named researchers/studies/guidelines with year when known, separated by semicolons" }
  ]
}

STRICT:
- EXACTLY 10 wins, numbered ${startWin} to ${COACH_TOTAL_WINS}
- No overlap with the first 2 wins above
- 4-6 specific actions each when possible; substantive deep_explanation; real science_reference on every win
- science_reference must name a real paper, researcher, theory, or guideline body, not a generic phrase like "research shows"
${goalBrief}${intelligenceBlock ? `\n\n${intelligenceBlock}` : ""}`;

  const aiSpan = startCoachPerfSpan("AI_CALL_BACKGROUND", { goal: input.goal });
  try {
    const { chatCompletionWithTimeout } = await import("./openai-chat.js");
    const outcome = await chatCompletionWithTimeout(
      {
        model: resolveOpenAiChatModel("fast"),
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        response_format: { type: "json_object" },
        max_completion_tokens: 6500,
      },
      60_000,
    );
    const rawContent = outcome.content ?? "";
    if (rawContent) {
      try {
        const parsed = JSON.parse(rawContent) as { wins?: unknown };
        if (validateRemainingWins(parsed.wins, startWin)) {
          aiSpan.end({ aiOk: true, wins: COACH_REMAINING_WINS });
          return { wins: parsed.wins, aiOk: true };
        }
      } catch {
        recordCoachObservabilityEvent("coach_json_parse_failed", { goal: input.goal, phase: "background" });
      }
    }
    aiSpan.end({ aiOk: false, reason: "validation_failed" });
  } catch (err) {
    aiSpan.end({ aiOk: false, error: true });
    logger.error({ err }, "ai-coach background wins OpenAI error");
  }

  const full = await loadFallbackPlan(input, goalLabel);
  return { wins: full.wins.slice(COACH_INITIAL_WINS), aiOk: false };
}

export interface BackgroundCoachJob {
  generationId: string;
  sessionId: string;
  userId: string;
  cacheKey: string;
  input: CoachInput;
  partialPlan: CoachPlan;
  goalLabel: string;
  goalBrief: string;
  renderTopicAnswersBlock: (ta?: Record<string, string | string[]>) => string;
  onComplete?: (plan: CoachPlan) => void;
  memCacheSet?: (plan: CoachPlan) => void;
}

/**
 * Enqueue background win completion on BullMQ (replaces in-process setImmediate).
 */
export function generateRemainingCoachWins(job: BackgroundCoachJob): void {
  const { generationId } = job;
  if (inFlightBackground.has(generationId)) return;
  inFlightBackground.add(generationId);

  void (async () => {
    try {
      const { enqueueCoachRemainingWins, buildCoachGenerateApiBody } = await import(
        "../lib/coach-generate-response.js"
      );
      const body = buildCoachGenerateApiBody(null, {
        userId: job.userId,
        sessionId: job.sessionId,
        goal: job.input.goal ?? "",
        goalLabel: job.goalLabel,
        input: job.input,
        cacheKey: job.cacheKey,
      }, { skipTelemetry: true });
      body.plan = job.partialPlan;
      await enqueueCoachRemainingWins(body, {
        userId: job.userId,
        sessionId: job.sessionId,
        goal: job.input.goal ?? "",
        goalLabel: job.goalLabel,
        input: job.input,
        cacheKey: job.cacheKey,
      });
    } catch (err) {
      logger.error({ err, generationId }, "ai-coach remaining wins enqueue failed");
    } finally {
      inFlightBackground.delete(generationId);
    }
  })();
}

export function newCoachGenerationIds(): { sessionId: string; generationId: string } {
  return { sessionId: randomUUID(), generationId: randomUUID() };
}

export async function dbGetCoachCache(cacheKey: string): Promise<CoachPlan | null> {
  try {
    const rows = await db.select().from(aiCacheTable).where(eq(aiCacheTable.cacheKey, cacheKey)).limit(1);
    const row = rows[0];
    if (!row) return null;
    if (Date.now() - new Date(row.createdAt).getTime() > DB_CACHE_TTL_MS) return null;
    return row.response as CoachPlan;
  } catch (err) {
    logger.warn({ err }, "ai-coach DB cache read failed");
    return null;
  }
}
