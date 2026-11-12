import { describe, expect, it } from "vite-plus/test";

import { getRenderablePatch } from "../../lib/diffRendering";
import { inlineDiffRows } from "./TimelineInlineDiff.logic.fork";

const files = (patch: string) => {
  const parsed = getRenderablePatch(patch, "inline-diff-test");
  if (parsed?.kind !== "files") throw new Error("not a patch");
  return parsed.files;
};

const withoutKeys = (rows: ReturnType<typeof inlineDiffRows>["rows"]) =>
  rows.map(({ key: _key, ...row }) => row);

const twoFiles = `diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -1,3 +1,4 @@
 one
-two
+TWO
+three
 four
@@ -20,2 +21,2 @@ function tail()
 twenty
-x
+y
diff --git a/b.ts b/b.ts
--- a/b.ts
+++ b/b.ts
@@ -5,1 +5,1 @@
-old
+new
`;

describe("inlineDiffRows", () => {
  it("numbers new lines, joins hunks with a gap, and heads each of several files", () => {
    const { rows, cut } = inlineDiffRows(files(twoFiles));
    expect(cut).toBe(false);
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
    expect(withoutKeys(rows)).toEqual([
      { kind: "file", path: "a.ts", first: true },
      { kind: "line", change: "context", line: 1, text: "one" },
      { kind: "line", change: "delete", line: null, text: "two" },
      { kind: "line", change: "add", line: 2, text: "TWO" },
      { kind: "line", change: "add", line: 3, text: "three" },
      { kind: "line", change: "context", line: 4, text: "four" },
      { kind: "gap", context: "function tail()" },
      { kind: "line", change: "context", line: 21, text: "twenty" },
      { kind: "line", change: "delete", line: null, text: "x" },
      { kind: "line", change: "add", line: 22, text: "y" },
      { kind: "file", path: "b.ts", first: false },
      { kind: "line", change: "delete", line: null, text: "old" },
      { kind: "line", change: "add", line: 5, text: "new" },
    ]);
  });

  it("leaves the heading out for one file and stops at the row limit", () => {
    const [first] = files(twoFiles);
    expect(withoutKeys(inlineDiffRows([first!]).rows)[0]).toEqual({
      kind: "line",
      change: "context",
      line: 1,
      text: "one",
    });
    const { rows, cut } = inlineDiffRows([first!], 4);
    expect(cut).toBe(true);
    expect(rows).toHaveLength(4);
  });
});
