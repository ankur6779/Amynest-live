import { describe, it } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ??=
  "postgresql://localhost:5432/amynest_test?connect_timeout=1";

const {
  COACH_INITIAL_WINS,
  COACH_TOTAL_WINS,
  chooseCoachSessionPlanWrite,
  coachWinPhaseHint,
  mergeCoachPlan,
  validatePartialPlan,
  validatePlan,
  validateWin,
} = await import("./coachWinGenerationService.js");

const sampleWin = (n: number) => ({
  win: n,
  title: `Win ${n}`,
  objective: "objective",
  deep_explanation: "line one\nline two\nline three\nline four\nline five",
  actions: ["a", "b", "c"],
  example: "Example story with names.",
  mistake_to_avoid: "mistake",
  micro_task: "task",
  duration: "3 days",
  science_reference: "Piaget",
});

describe("coachWinGenerationService", () => {
  it("validatePartialPlan accepts exactly 2 wins", () => {
    const plan = {
      title: "Plan",
      root_cause: "cause",
      summary: "summary",
      wins: [sampleWin(1), sampleWin(2)],
    };
    assert.equal(validatePartialPlan(plan), true);
    assert.equal(validatePlan(plan), false);
  });

  it("mergeCoachPlan produces 12 numbered wins", () => {
    const initial = [sampleWin(1), sampleWin(2)];
    const remaining = Array.from({ length: 10 }, (_, i) => sampleWin(i + 3));
    const merged = mergeCoachPlan(
      { title: "T", root_cause: "R", summary: "S" },
      initial,
      remaining,
    );
    assert.equal(merged.wins.length, COACH_TOTAL_WINS);
    assert.equal(merged.wins.every(validateWin), true);
    assert.deepEqual(
      merged.wins.map((w) => w.win),
      Array.from({ length: COACH_TOTAL_WINS }, (_, i) => i + 1),
    );
    assert.equal(merged.wins[0]!.win, 1);
    assert.equal(merged.wins[COACH_INITIAL_WINS]!.win, COACH_INITIAL_WINS + 1);
  });

  it("coachWinPhaseHint covers win 3 through 12", () => {
    assert.equal(coachWinPhaseHint(3), "Set expectations & give autonomy");
    assert.equal(coachWinPhaseHint(12), "Family identity & long-term");
  });

  it("chooseCoachSessionPlanWrite skips next-win stump after remaining_wins filled the plan", () => {
    const full = {
      title: "T",
      root_cause: "R",
      summary: "S",
      wins: Array.from({ length: COACH_TOTAL_WINS }, (_, i) => sampleWin(i + 1)),
    };
    const nextWinStump = {
      title: "T",
      root_cause: "R",
      summary: "S",
      wins: [sampleWin(1), sampleWin(2), sampleWin(3)],
    };
    const decision = chooseCoachSessionPlanWrite(full, nextWinStump);
    assert.equal(decision.action, "skip");
    if (decision.action === "skip") {
      assert.equal(decision.reason, "would_truncate");
      assert.equal(decision.existingWinCount, COACH_TOTAL_WINS);
      assert.equal(decision.incomingWinCount, 3);
    }
  });

  it("chooseCoachSessionPlanWrite allows remaining_wins to extend a next-win partial", () => {
    const partial = {
      title: "T",
      root_cause: "R",
      summary: "S",
      wins: [sampleWin(1), sampleWin(2), sampleWin(3)],
    };
    const full = {
      title: "T",
      root_cause: "R",
      summary: "S",
      wins: Array.from({ length: COACH_TOTAL_WINS }, (_, i) => sampleWin(i + 1)),
    };
    const decision = chooseCoachSessionPlanWrite(partial, full);
    assert.equal(decision.action, "write");
    if (decision.action === "write") {
      assert.equal(decision.plan.wins.length, COACH_TOTAL_WINS);
    }
  });

  it("chooseCoachSessionPlanWrite allows first write when session has no wins yet", () => {
    const initial = {
      title: "T",
      root_cause: "R",
      summary: "S",
      wins: [sampleWin(1), sampleWin(2)],
    };
    assert.equal(chooseCoachSessionPlanWrite(null, initial).action, "write");
    assert.equal(chooseCoachSessionPlanWrite({ wins: [] }, initial).action, "write");
  });
});
