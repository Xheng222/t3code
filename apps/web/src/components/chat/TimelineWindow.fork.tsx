import { useGT } from "gt-react";
import {
  use,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { ForkTimelineRowCtx, type ForkTimelineRowState } from "./timelineRowContext.fork";

const WINDOW_LINES = 12;
const DRAG_DISTANCE = 4;
const INTERACTIVE = "a, button, input, select, textarea, summary, [role='button']";

/**
 * Shows its content up to `lines` lines, cut at the `anchor` end; a click anywhere in it shows all
 * of it, and another cuts it again. `logicalLines` decides the cut by line count instead of
 * rendered height, so a long single-line command always shows whole. A `peek` never opens.
 */
export function TimelineWindow({
  children,
  anchor = "start",
  lines = WINDOW_LINES,
  logicalLines,
  openKey,
  viewportRef,
  peek = false,
  className,
}: {
  children: ReactNode;
  anchor?: "start" | "end";
  lines?: number;
  logicalLines?: number;
  /** Remembers the window open across remounts, among the timeline's expanded entries. */
  openKey?: string | undefined;
  /** Receives the clipping element, for observers that only care about what shows. */
  viewportRef?: (element: HTMLDivElement) => (() => void) | void;
  peek?: boolean;
  className?: string | undefined;
}) {
  const gt = useGT();
  // Outside the fork's rows the context is absent, and the window toggles without motion.
  const fork: ForkTimelineRowState | null = use(ForkTimelineRowCtx);
  const remembered = fork?.workGroupViewState.expandedEntries;
  const [opened, setOpen] = useState(
    () => openKey !== undefined && remembered?.has(openKey) === true,
  );
  const open = opened && !peek;
  const [measuredOver, setMeasuredOver] = useState(false);
  const windowRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const measured = logicalLines === undefined;
  // One line past the budget shows rather than cost a click; a peek never opens, so it cuts.
  const slack = peek ? 0 : 1;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only layout knows whether the content passes the window's budget
  useLayoutEffect(() => {
    const element = windowRef.current;
    const content = contentRef.current;
    if (!measured || !element || !content) return;
    const measure = () => {
      const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight) || 0;
      setMeasuredOver(content.offsetHeight > (lines + slack) * lineHeight + 0.5);
    };
    measure();
    return observeResize(content, measure);
  }, [measured, lines, slack]);
  const over = measured ? measuredOver : logicalLines > lines + slack;
  if (!measured && !over) return children;

  const toggle = () => {
    const element = windowRef.current;
    if (!element) return;
    const next = !open;
    fork?.onWindowToggle(element, next);
    if (openKey !== undefined && remembered) {
      if (next) remembered.add(openKey);
      else remembered.delete(openKey);
    }
    // Commit before the motion reads where the new state rests.
    flushSync(() => setOpen(next));
  };
  // A click toggles; a drag, a selection made inside, or a control inside does not.
  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    const start = pointer.current;
    pointer.current = null;
    if (!over) return;
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > DRAG_DISTANCE)
      return;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode))
      return;
    const control = event.target instanceof Element ? event.target.closest(INTERACTIVE) : null;
    if (control && event.currentTarget.contains(control)) return;
    toggle();
  };
  const attach = (element: HTMLDivElement) => {
    windowRef.current = element;
    const detach = viewportRef?.(element);
    return () => {
      windowRef.current = null;
      detach?.();
    };
  };
  return (
    <div
      ref={attach}
      className={cn("timeline-window", className)}
      data-motion-window=""
      data-window-anchor={anchor}
      data-window-open={open ? "true" : "false"}
      data-window-over={over ? "" : undefined}
      data-window-lines={lines}
      data-window-peek={peek ? "" : undefined}
      style={{ "--window-lines": lines } as CSSProperties}
      onPointerDown={
        peek
          ? undefined
          : (event) => {
              pointer.current = { x: event.clientX, y: event.clientY };
            }
      }
      onClick={peek ? undefined : onClick}
    >
      {/* At the top, where focusing it never scrolls the cut content. */}
      {over && !peek ? (
        <button type="button" className="sr-only top-0" aria-expanded={open} onClick={toggle}>
          {open ? gt`Show less` : gt`Show more`}
        </button>
      ) : null}
      <div ref={contentRef} data-window-content="">
        {children}
      </div>
    </div>
  );
}

/** Code wraps just inside its own indentation; the indentation itself never wraps. */
export function HangingCodeLine({
  text,
  tokens,
  className,
}: {
  text: string;
  tokens?:
    | ReadonlyArray<{ readonly offset: number; readonly content: string; readonly color?: string }>
    | undefined;
  className?: string;
}) {
  const lead = /^[ \t]*/.exec(text)?.[0] ?? "";
  const hang = `${lead.replaceAll("\t", "    ").length + 2}ch`;
  let body: ReactNode = text.slice(lead.length);
  if (tokens) {
    const spans: ReactNode[] = [];
    let skip = lead.length;
    for (const token of tokens) {
      const content = token.content.slice(skip);
      skip = Math.max(0, skip - token.content.length);
      if (content)
        spans.push(
          <span key={token.offset} style={{ color: token.color }}>
            {content}
          </span>,
        );
    }
    body = spans;
  }
  return (
    <code
      className={cn("[tab-size:4]", className)}
      style={{ paddingInlineStart: hang, textIndent: `-${hang}` }}
    >
      {lead ? <span className="whitespace-pre">{lead}</span> : null}
      {body}
    </code>
  );
}
