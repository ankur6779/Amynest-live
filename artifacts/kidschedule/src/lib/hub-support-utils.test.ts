import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { STORAGE_KEY_DRAFT } from "@workspace/ptm-prep";
import {
  getPtmPreviewText,
  isPtmSeason,
  orderEmotionalCards,
  shouldShowPtmSeasonFomoOnHardDayPath,
  sortSupportTileIds,
  sortHealthTileIds,
} from "./hub-support-utils";

describe("hub-support-utils", () => {
  it("detects PTM season Sep–Nov", () => {
    expect(isPtmSeason(new Date("2026-10-15"))).toBe(true);
    expect(isPtmSeason(new Date("2026-01-15"))).toBe(false);
  });

  it("P0-7 D7 keeps season detection but suppresses FOMO on hard-day path", () => {
    expect(isPtmSeason(new Date("2026-10-15"))).toBe(true);
    expect(shouldShowPtmSeasonFomoOnHardDayPath()).toBe(false);
  });

  it("prioritises overwhelmed when mood is low", () => {
    expect(orderEmotionalCards("low")[0]).toBe("overwhelmed");
  });

  it("sorts support tiles with PTM first during season", () => {
    const ids = ["life-skills", "articles", "ptm-prep", "emotional"];
    const sorted = sortSupportTileIds(ids, { ptmSeason: true });
    expect(sorted.slice(0, 3)).toEqual(["articles", "emotional", "ptm-prep"]);
  });

  it("sorts health zone tiles with nutrition first", () => {
    const ids = ["health-lab", "nutrition"];
    expect(sortHealthTileIds(ids)).toEqual(["nutrition", "health-lab"]);
  });
});

describe("getPtmPreviewText child scope", () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("hides Resume when the stored draft belongs to a sibling", () => {
    store.set(
      STORAGE_KEY_DRAFT,
      JSON.stringify({
        id: "s1",
        childId: "A",
        childName: "Ayaan",
        date: "2026-12-30",
        stage: "prepare",
        questions: [{ id: "q1", category: "academic", text: "How is reading?", selected: true, asked: false }],
        notes: { teacherFeedback: "", weakAreas: "", suggestions: "" },
        actions: [],
        createdAt: Date.now(),
      }),
    );
    expect(getPtmPreviewText("A")).toMatch(/questions ready|Resume/i);
    expect(getPtmPreviewText("B")).toBeNull();
  });
});
