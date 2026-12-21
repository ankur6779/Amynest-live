import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  ROUTINE_JOURNEY_FREE_DAYS,
  canGenerateRoutine,
  computeRoutineJourneyAccess,
  normaliseRoutineCompletedDays,
  normaliseRoutineGenerations,
  type RoutineGenerationRecord,
} from "@workspace/routine-journey";

const __dirname = dirname(fileURLToPath(import.meta.url));

function readSrc(rel: string): string {
  return readFileSync(join(__dirname, rel), "utf8");
}

/** In-memory mutex mirroring SELECT … FOR UPDATE serialization per user. */
class PerUserMutex {
  private tail = new Map<string, Promise<void>>();

  async run<T>(userId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tail.get(userId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.tail.set(userId, prev.then(() => gate));
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

type JourneyState = {
  completedDays: number[];
  generationsCompleted: RoutineGenerationRecord[];
  startedAt: Date;
};

/**
 * Simulates the pre-fix fire-and-forget RMW recorder vs the locked reserve path.
 */
class SimulatedRoutineJourney {
  private state: JourneyState = {
    completedDays: [],
    generationsCompleted: [],
    startedAt: new Date(),
  };
  private mutex = new PerUserMutex();

  constructor(private readonly useLock: boolean) {}

  private snapshotAccess() {
    return computeRoutineJourneyAccess({
      isPremium: false,
      completedDays: this.state.completedDays,
      startedAt: this.state.startedAt,
    });
  }

  generationsUsed(): number {
    return this.snapshotAccess().generationsUsed;
  }

  isLocked(): boolean {
    return this.snapshotAccess().isLocked;
  }

  async reserve(userId: string, childId: number, date: string): Promise<boolean> {
    if (this.useLock) {
      return this.mutex.run(userId, () => this.reserveLocked(childId, date));
    }
    return this.reserveRacy(childId, date);
  }

  /** Pre-fix: assert outside, then unlocked RMW (last write wins). */
  private async reserveRacy(childId: number, date: string): Promise<boolean> {
    const access = this.snapshotAccess();
    if (
      !canGenerateRoutine({
        isPremium: false,
        access,
      })
    ) {
      return false;
    }
    await new Promise((r) => setTimeout(r, 5));
    const completedDays = [...this.state.completedDays];
    const generationsCompleted = [...this.state.generationsCompleted];
    if (generationsCompleted.some((g) => g.childId === childId && g.date === date)) {
      return true;
    }
    const journeyDay = access.currentDay;
    generationsCompleted.push({
      childId,
      date,
      journeyDay,
      completedAt: new Date().toISOString(),
    });
    if (!completedDays.includes(journeyDay)) {
      completedDays.push(journeyDay);
      completedDays.sort((a, b) => a - b);
    }
    this.state = {
      ...this.state,
      completedDays,
      generationsCompleted,
    };
    return true;
  }

  /** Fixed: re-check + append under per-user lock. */
  private async reserveLocked(childId: number, date: string): Promise<boolean> {
    await new Promise((r) => setTimeout(r, 2));
    const access = this.snapshotAccess();
    if (this.state.generationsCompleted.some((g) => g.childId === childId && g.date === date)) {
      return true;
    }
    if (
      !canGenerateRoutine({
        isPremium: false,
        access,
      })
    ) {
      return false;
    }
    const journeyDay = access.currentDay;
    const generationsCompleted = [
      ...this.state.generationsCompleted,
      {
        childId,
        date,
        journeyDay,
        completedAt: new Date().toISOString(),
      },
    ];
    const completedDays = normaliseRoutineCompletedDays([
      ...this.state.completedDays,
      journeyDay,
    ]);
    this.state = {
      ...this.state,
      completedDays,
      generationsCompleted: normaliseRoutineGenerations(generationsCompleted),
    };
    return true;
  }
}

describe("routine journey reserve-before-act race", () => {
  it("unlocked RMW under parallel generate remints past the 3-day free lock", async () => {
    const journey = new SimulatedRoutineJourney(false);
    const attempts = Array.from({ length: 6 }, (_, i) =>
      journey.reserve("user-race", 1, `2026-12-${String(i + 1).padStart(2, "0")}`),
    );
    const results = await Promise.all(attempts);
    const successes = results.filter(Boolean).length;
    assert.ok(
      successes > ROUTINE_JOURNEY_FREE_DAYS,
      `expected over-limit successes, got ${successes}`,
    );
    assert.ok(
      journey.generationsUsed() < ROUTINE_JOURNEY_FREE_DAYS || !journey.isLocked(),
      "last-write-wins should leave journey under-counted / unlocked",
    );
  });

  it("per-user lock never exceeds 3 free generations under parallel generate", async () => {
    const journey = new SimulatedRoutineJourney(true);
    const attempts = Array.from({ length: 6 }, (_, i) =>
      journey.reserve("user-race", 1, `2026-12-${String(i + 1).padStart(2, "0")}`),
    );
    const results = await Promise.all(attempts);
    const successes = results.filter(Boolean).length;
    assert.equal(successes, ROUTINE_JOURNEY_FREE_DAYS);
    assert.equal(journey.generationsUsed(), ROUTINE_JOURNEY_FREE_DAYS);
    assert.equal(journey.isLocked(), true);
  });

  it("gate reserves before next and releases on non-2xx", () => {
    const gate = readSrc("../../middlewares/featureGate.ts");
    assert.match(gate, /reserveRoutineGeneration/);
    assert.match(gate, /releaseRoutineGeneration/);
    assert.match(gate, /reserved &&/);
    assert.match(gate, /res\.statusCode < 200 \|\| res\.statusCode >= 300/);
    assert.doesNotMatch(gate, /void recordRoutineGeneration/);
    assert.doesNotMatch(gate, /assertRoutineCanGenerate/);
  });

  it("journey service locks the row before mutating generations", () => {
    const svc = readSrc("../routineJourneyService.ts");
    assert.match(svc, /reserveRoutineGeneration/);
    assert.match(svc, /releaseRoutineGeneration/);
    assert.match(svc, /\.for\("update"\)/);
    assert.match(svc, /db\.transaction/);
    assert.match(svc, /generation_reserved/);
    assert.match(svc, /generation_released/);
  });
});
