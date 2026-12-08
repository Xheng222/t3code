import type { CommandOutputView } from "@t3tools/client-runtime/state/command-output";
import type { EnvironmentId, ThreadId, TurnItemId } from "@t3tools/contracts";
import { TERMINAL_PALETTES, terminalOutputSpans } from "@t3tools/shared/terminalOutput";

import { useTheme } from "../../hooks/useTheme";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { TimelineWindow } from "./TimelineWindow.fork";
import type { TurnItemSource } from "./timelineRowContext";

/** Lines a live tail entry shows of what it is producing. */
const LIVE_TAIL_LINES = 3;

// Enough lines to fill the peek after wrapping, so the whole output is never parsed.
function lastLines(text: string, count: number) {
  let end = text.length;
  while (end > 0 && text[end - 1] === "\n") end -= 1;
  let start = end;
  for (let line = 0; line < count && start > 0; line += 1)
    start = text.lastIndexOf("\n", start - 1);
  return text.slice(start + 1, end);
}

/** The end of a running command's output. It subscribes only while mounted. */
export function LiveCommandOutput(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly itemId: TurnItemId;
  readonly source?: TurnItemSource["commandOutput"] | undefined;
  readonly className?: string;
}) {
  const input = { threadId: props.threadId, itemId: props.itemId };
  const { data } = useEnvironmentQuery<CommandOutputView, unknown>(
    props.source
      ? props.source(input)
      : orchestrationEnvironment.v2.commandOutput({ environmentId: props.environmentId, input }),
  );
  const { resolvedTheme } = useTheme();
  const text = lastLines(data?.output.text ?? "", LIVE_TAIL_LINES * 3);
  if (text.length === 0) return null;
  const spans = terminalOutputSpans(text, TERMINAL_PALETTES[resolvedTheme]);
  return (
    <TimelineWindow peek anchor="end" lines={LIVE_TAIL_LINES} className={props.className}>
      <div className="min-w-0 whitespace-pre-wrap wrap-anywhere">
        {spans.map((span, index) =>
          span.style === null ? (
            span.text
          ) : (
            // Spans never reorder and are rebuilt on each update.
            // oxlint-disable-next-line react/no-array-index-key
            <span key={index} style={span.style}>
              {span.text}
            </span>
          ),
        )}
      </div>
    </TimelineWindow>
  );
}
