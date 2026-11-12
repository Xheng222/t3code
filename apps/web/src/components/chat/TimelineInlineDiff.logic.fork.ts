import type { FileDiffMetadata } from "@pierre/diffs/types";

import { resolveFileDiffPath } from "../../lib/diffRendering";

/** Lines a collapsed diff shows. */
export const INLINE_DIFF_LINES = 80;
/** Rows the timeline renders; the diff panel shows the rest. */
const INLINE_DIFF_MAX_ROWS = 1000;

export type InlineDiffRow = { readonly key: string } & (
  | { readonly kind: "file"; readonly path: string; readonly first: boolean }
  | { readonly kind: "gap"; readonly context: string }
  | {
      readonly kind: "line";
      readonly change: "add" | "delete" | "context";
      /** In the new file; a deleted line has none. */
      readonly line: number | null;
      readonly text: string;
    }
);

const lineText = (line: string | undefined) => (line ?? "").replace(/\r?\n$/, "");

/** Unified rows: a heading per file when there are several, and a gap between hunks. */
export function inlineDiffRows(
  files: ReadonlyArray<FileDiffMetadata>,
  limit = INLINE_DIFF_MAX_ROWS,
): { readonly rows: ReadonlyArray<InlineDiffRow>; readonly cut: boolean } {
  const rows: InlineDiffRow[] = [];
  for (const [index, file] of files.entries()) {
    if (files.length > 1)
      rows.push({
        key: `${index}`,
        kind: "file",
        path: resolveFileDiffPath(file),
        first: index === 0,
      });
    for (const [hunkIndex, hunk] of file.hunks.entries()) {
      let row = 0;
      const key = () => `${index}:${hunkIndex}:${row++}`;
      if (hunkIndex > 0)
        rows.push({ key: key(), kind: "gap", context: hunk.hunkContext?.trim() ?? "" });
      let line = hunk.additionStart;
      for (const content of hunk.hunkContent) {
        if (content.type === "context") {
          for (let offset = 0; offset < content.lines; offset += 1)
            rows.push({
              key: key(),
              kind: "line",
              change: "context",
              line: line++,
              text: lineText(file.additionLines[content.additionLineIndex + offset]),
            });
          continue;
        }
        for (let offset = 0; offset < content.deletions; offset += 1)
          rows.push({
            key: key(),
            kind: "line",
            change: "delete",
            line: null,
            text: lineText(file.deletionLines[content.deletionLineIndex + offset]),
          });
        for (let offset = 0; offset < content.additions; offset += 1)
          rows.push({
            key: key(),
            kind: "line",
            change: "add",
            line: line++,
            text: lineText(file.additionLines[content.additionLineIndex + offset]),
          });
      }
      if (rows.length > limit) return { rows: rows.slice(0, limit), cut: true };
    }
  }
  return { rows, cut: false };
}
