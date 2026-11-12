import type { FileDiffMetadata } from "@pierre/diffs/types";
import { useGT } from "gt-react";

import { cn } from "../../lib/utils";
import { FileToolResultPath, fileToolResultTextClassName } from "./FileToolResult";
import { HangingCodeLine, TimelineWindow } from "./TimelineWindow.fork";
import {
  INLINE_DIFF_LINES,
  inlineDiffRows,
  type InlineDiffRow,
} from "./TimelineInlineDiff.logic.fork";

const tint = {
  add: { line: "bg-diff-addition/12", number: "bg-diff-addition/18", sign: "text-diff-addition" },
  delete: {
    line: "bg-diff-deletion/11",
    number: "bg-diff-deletion/16",
    sign: "text-diff-deletion",
  },
  context: { line: "", number: "", sign: "" },
};

function DiffRow({ row }: { row: InlineDiffRow }) {
  if (row.kind === "file")
    return (
      <div className={cn("col-span-full pb-0.5", !row.first && "mt-2")}>
        <FileToolResultPath path={row.path} />
      </div>
    );
  if (row.kind === "gap")
    return (
      <div className="col-span-full grid grid-cols-subgrid py-0.5 text-muted-foreground/75">
        <span aria-hidden className="ps-1 pe-1.5 text-end select-none">
          ⋯
        </span>
        <span />
        <span className="truncate">{row.context}</span>
      </div>
    );
  const colors = tint[row.change];
  return (
    <div className="contents">
      <span
        aria-hidden
        className={cn(
          "ps-1 pe-1.5 text-end tabular-nums select-none text-muted-foreground/60",
          colors.number,
        )}
      >
        {row.line}
      </span>
      <span aria-hidden className={cn("ps-0.5 pe-1.5 select-none", colors.line, colors.sign)}>
        {row.change === "add" ? "+" : row.change === "delete" ? "−" : ""}
      </span>
      <HangingCodeLine
        text={row.text}
        className={cn(
          "block min-h-[1lh] pe-1 whitespace-pre-wrap wrap-anywhere",
          row.change === "context" ? "text-foreground/62" : "text-foreground/88",
          colors.line,
        )}
      />
    </div>
  );
}

/** A file change's patch as unified rows tinted by change, cut to a window. */
export function TimelineInlineDiff({
  files,
  truncated,
  windowKey,
}: {
  readonly files: ReadonlyArray<FileDiffMetadata>;
  /** The recorded patch was cut before it reached the client. */
  readonly truncated: boolean;
  readonly windowKey: string;
}) {
  const gt = useGT();
  const { rows, cut } = inlineDiffRows(files);
  return (
    <div className={fileToolResultTextClassName}>
      <TimelineWindow lines={INLINE_DIFF_LINES} openKey={windowKey}>
        <div dir="ltr" className="grid grid-cols-[auto_auto_minmax(0,1fr)]">
          {rows.map((row) => (
            <DiffRow key={row.key} row={row} />
          ))}
        </div>
      </TimelineWindow>
      {truncated || cut ? (
        <p className="mt-1 font-sans text-xs text-muted-foreground">
          {gt`This preview exceeds the size limit. Changes shown are incomplete.`}
        </p>
      ) : null}
    </div>
  );
}
