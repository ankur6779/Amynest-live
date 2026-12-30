import { describe, expect, it } from "vitest";
import {
  activeReminders,
  buildRemindersFromSession,
  createSession,
  draftMatchesChild,
  formatPtmSummaryText,
  getQuestionsForAge,
  resolveAgeBand,
  resolveDraftForPersist,
  samePtmChildId,
} from "./index";

describe("ptm-prep age packs", () => {
  it("resolves preschool band for young children", () => {
    expect(resolveAgeBand(4)).toBe("preschool");
    expect(getQuestionsForAge(4).length).toBeGreaterThan(0);
  });

  it("resolves primary band for 6–8", () => {
    expect(resolveAgeBand(7)).toBe("primary");
  });

  it("creates age-appropriate sessions", () => {
    const s = createSession({ childAge: 4, childName: "Ayaan" });
    expect(s.questions.some((q) => q.selected)).toBe(true);
    expect(s.childName).toBe("Ayaan");
  });
});

describe("ptm-prep reminders and share", () => {
  it("builds reminders for open actions", () => {
    const s = createSession();
    s.actions = [{ id: "a1", text: "Daily reading", done: false }];
    s.completedAt = Date.now();
    const reminders = buildRemindersFromSession(s);
    expect(reminders.length).toBeGreaterThan(0);
  });

  it("formats a shareable summary", () => {
    const s = createSession({ childName: "Riya" });
    s.teacherName = "Mrs. Shah";
    s.notes.teacherFeedback = "Doing well in maths.";
    const text = formatPtmSummaryText(s);
    expect(text).toContain("Riya");
    expect(text).toContain("Mrs. Shah");
    expect(text).toContain("maths");
  });

  it("filters active reminders by due date", () => {
    const due = activeReminders(
      [
        {
          id: "r1",
          sessionId: "s1",
          actionText: "Practice handwriting",
          dueDate: "2020-01-01",
        },
      ],
      "2026-06-05",
    );
    expect(due).toHaveLength(1);
  });
});

describe("ptm-prep sibling draft ownership", () => {
  it("compares hub numeric ids with string session childIds", () => {
    expect(samePtmChildId("42", 42)).toBe(true);
    expect(samePtmChildId("42", "43")).toBe(false);
  });

  it("only matches unfinished drafts for the active child", () => {
    const draft = createSession({ childId: "A", childName: "Ayaan" });
    expect(draftMatchesChild(draft, "A")).toBe(true);
    expect(draftMatchesChild(draft, "B")).toBe(false);
    expect(draftMatchesChild({ ...draft, stage: "done" }, "A")).toBe(false);
  });

  it("preserves sibling draft when active child has no in-memory session", () => {
    const siblingDraft = createSession({ childId: "A", childName: "Ayaan" });
    expect(
      resolveDraftForPersist({
        session: null,
        storedDraft: siblingDraft,
        activeChildId: "B",
      }),
    ).toBe(siblingDraft);
  });

  it("clears draft when the active child discards their own session", () => {
    const ownDraft = createSession({ childId: "A", childName: "Ayaan" });
    expect(
      resolveDraftForPersist({
        session: null,
        storedDraft: ownDraft,
        activeChildId: "A",
      }),
    ).toBeNull();
  });

  it("keeps the in-memory session when present", () => {
    const live = createSession({ childId: "B", childName: "Riya" });
    const stored = createSession({ childId: "A", childName: "Ayaan" });
    expect(
      resolveDraftForPersist({
        session: live,
        storedDraft: stored,
        activeChildId: "B",
      }),
    ).toBe(live);
  });
});
