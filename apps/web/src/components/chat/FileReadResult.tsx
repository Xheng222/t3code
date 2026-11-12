import type { FileReadExcerpt } from "@t3tools/client-runtime/work-log/item-detail";
import { useGT } from "gt-react";
import { memo } from "react";

import { cn } from "../../lib/utils";
import {
  fileToolResultGridClassName,
  fileToolResultLineNumberClassName,
  fileToolResultTextClassName,
} from "./FileToolResult";
import { HangingCodeLine, TimelineWindow } from "./TimelineWindow.fork";
import {
  FILE_READ_HIGHLIGHT_CHUNK_SIZE,
  useFileReadHighlighting,
  type FileReadHighlightedChunk,
} from "./useFileReadHighlighting";

const FileReadCodeChunk = memo(function FileReadCodeChunk({
  source,
  start,
  lineStart,
  highlighted,
}: {
  readonly source: ReadonlyArray<string>;
  readonly start: number;
  readonly lineStart: number | null;
  readonly highlighted: FileReadHighlightedChunk | undefined;
}) {
  const end = Math.min(source.length, start + FILE_READ_HIGHLIGHT_CHUNK_SIZE);
  return (
    <div data-file-read-chunk-end={end} className="col-span-full grid grid-cols-subgrid">
      {source.slice(start, end).map((text, index) => {
        const line = start + index;
        const tokens = highlighted?.[index];
        return (
          <div key={line} className="contents">
            {lineStart !== null ? (
              <span
                aria-hidden
                className={cn(fileToolResultLineNumberClassName, "text-muted-foreground/80")}
              >
                {lineStart + line}
              </span>
            ) : null}
            <HangingCodeLine
              text={text}
              tokens={tokens}
              className="block min-h-[1lh] font-mono whitespace-pre-wrap wrap-anywhere text-foreground/90"
            />
          </div>
        );
      })}
    </div>
  );
});

export function FileReadResult({
  excerpt,
  windowKey,
}: {
  readonly excerpt: FileReadExcerpt;
  readonly windowKey: string;
}) {
  const gt = useGT();
  const { attachViewport, highlighted } = useFileReadHighlighting(excerpt);
  const lineStart = excerpt.startLine;
  const chunkSize = FILE_READ_HIGHLIGHT_CHUNK_SIZE;
  const chunkCount = Math.ceil(excerpt.lines.length / chunkSize);
  return (
    <section aria-label={gt`File contents`} className={fileToolResultTextClassName}>
      <TimelineWindow viewportRef={attachViewport} openKey={windowKey}>
        <div
          dir="ltr"
          className={lineStart === null ? "grid grid-cols-1" : fileToolResultGridClassName}
        >
          {Array.from({ length: chunkCount }, (_, index) => (
            <FileReadCodeChunk
              key={index}
              source={excerpt.lines}
              start={index * chunkSize}
              lineStart={lineStart}
              highlighted={highlighted?.[index]}
            />
          ))}
        </div>
      </TimelineWindow>
      {excerpt.note ? (
        <p className="mt-1 wrap-anywhere whitespace-pre-wrap text-muted-foreground">
          {excerpt.note}
        </p>
      ) : null}
    </section>
  );
}
