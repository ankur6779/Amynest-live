/** @vitest-environment node */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const hubSource = readFileSync(join(here, "parenting-hub.tsx"), "utf8");
const coloringSource = readFileSync(
  join(here, "../components/coloring-books.tsx"),
  "utf8",
);

/**
 * Parent Hub sibling chips only swap effectiveChild. Without a remount key,
 * ColoringBooks kept child A's file cards while loading B (spinner only when
 * files.length === 0), so Download POSTed live childId B and charged B's
 * daily/lifetime quota + grant history for A's file.
 */
describe("coloring books remounts on sibling switch", () => {
  it("Parent Hub remounts ColoringBooks per effectiveChild.id", () => {
    expect(hubSource).toMatch(
      /<ColoringBooks\s+key=\{effectiveChild\.id\}/,
    );
  });

  it("clears the file list before fetching so stale cards cannot be downloaded", () => {
    expect(coloringSource).toMatch(/setLoading\(true\);[\s\S]*?setFiles\(\[\]\);/);
    expect(coloringSource).toMatch(/if \(loading && !listError\)/);
    expect(coloringSource).not.toMatch(
      /if \(loading && files\.length === 0 && !listError\)/,
    );
  });
});
