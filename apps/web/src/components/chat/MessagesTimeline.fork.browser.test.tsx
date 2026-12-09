import { EnvironmentId, MessageId, RunId } from "@t3tools/contracts/baseSchemas";
import { type LegendListRef } from "@legendapp/list/react";
import { createRef, useState, type ComponentProps, type ReactElement } from "react";
import * as DateTime from "effect/DateTime";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { act, fakeTimers, render, type Screen } from "../../../test/render";
import { MessagesTimeline } from "./MessagesTimeline";
import { LIVE_TAIL_ENTRIES } from "./activityPresentation.fork";
import { CHAT_TIMELINE_ANCHOR_OFFSET } from "./timelineScrollAnchoring";
import { useTimelineFollow } from "./useTimelineFollow";

const environmentQuery = vi.hoisted(() => ({
  error: "Pull request not found",
  data: { tasks: [] } as unknown,
}));
vi.mock(import("~/state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: (() => ({
    data: environmentQuery.data,
    dataUpdatedAt: 0,
    error: environmentQuery.error,
    failure: null,
    isPending: false,
    isSuccess: false,
    refresh: () => {},
  })) as never,
}));

const ENVIRONMENT_ID = EnvironmentId.make("environment-local");
const CREATED_AT = "2026-03-17T19:12:28.000Z";

type TimelineProps = ComponentProps<typeof MessagesTimeline>;
type Entry = TimelineProps["timelineEntries"][number];

// The timeline remembers scroll position and open disclosures per thread key,
// so every render gets a fresh thread.
function baseProps(): Omit<TimelineProps, "timelineEntries"> {
  return {
    isWorking: false,
    listRef: createRef<LegendListRef | null>(),
    latestRun: null,
    turnDiffSummaries: [],
    runs: [],
    routeThreadKey: `environment-local:thread-${Math.random().toString(36).slice(2)}`,
    onOpenThread: () => {},
    onForkFromRun: async () => {},
    supportsConversationRollback: false,
    onRevertToTurnCount: () => {},
    isRevertingCheckpoint: false,
    onImageExpand: () => {},
    activeThreadEnvironmentId: ENVIRONMENT_ID,
    markdownCwd: undefined,
    resolvedTheme: "light",
    timestampFormat: "locale",
    workspaceRoot: undefined,
    anchorMessageId: null,
    onAnchorReady: () => {},
    onAnchorSizeChanged: () => {},
    contentInsetEndAdjustment: 0,
    emptyPlaceholderInset: 0,
    liveFollowEnabled: true,
    onIsAtEndChange: () => {},
  };
}

function message(
  text: string,
  overrides: Partial<Extract<Entry, { kind: "message" }>["message"]> = {},
  id = "message-1",
): Entry {
  return {
    id: `entry-${id}`,
    kind: "message",
    createdAt: CREATED_AT,
    message: {
      id: MessageId.make(id),
      role: "user",
      text,
      runId: null,
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
      streaming: false,
      ...overrides,
    },
  };
}

function work(id: string, entry: Record<string, unknown>): Entry {
  return {
    id,
    kind: "work",
    createdAt: CREATED_AT,
    entry: { id, createdAt: CREATED_AT, ...entry },
  } as Entry;
}

/** Ids `a`, `b`, … */
const letters = (count: number) =>
  Array.from({ length: count }, (_, index) => String.fromCharCode(97 + index));

function v2Item(type: string, fields: Record<string, unknown>) {
  const id = (fields.id as string | undefined) ?? type;
  return {
    position: 0,
    visibility: "local",
    sourceThreadId: "thread-1",
    sourceItemId: id,
    item: {
      id,
      threadId: "thread-1",
      runId: "run-1",
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 0,
      status: "completed",
      title: null,
      startedAt: null,
      completedAt: null,
      updatedAt: {},
      type,
      ...fields,
    },
  } as never;
}

async function click(element: HTMLElement) {
  await act(async () => element.click());
}

function stubEnvironmentQuery(error: string, data: unknown): Disposable {
  const previous = { ...environmentQuery };
  Object.assign(environmentQuery, { error, data });
  return { [Symbol.dispose]: () => Object.assign(environmentQuery, previous) };
}

function timelineContainer(height: string, width = 800) {
  const container = document.createElement("div");
  container.style.cssText = `height: ${height}; width: ${width}px; display: flex; flex-direction: column;`;
  return container;
}

function command(runId: RunId, id: string, detail = `${id} output`) {
  return work(id, {
    runId,
    itemType: "command_execution",
    tone: "tool",
    label: "Command",
    command: `echo ${id}`,
    detail,
    toolLifecycleStatus: "completed",
  });
}

function runningProps(runId: RunId, props: Partial<TimelineProps> = {}) {
  return {
    ...baseProps(),
    isWorking: true,
    latestRun: { runId, status: "running", startedAt: CREATED_AT, completedAt: null },
    ...props,
  } satisfies Omit<TimelineProps, "timelineEntries">;
}

type FoldTimeline = (key: string, entries: Entry[], synced?: boolean) => ReactElement;

/** Context rows, then a finished turn whose progress folds under "Worked for". */
function foldThread(name: string): Entry[] {
  const runId = RunId.make(`${name}-run`);
  return [
    ...Array.from({ length: 12 }, (_, index) =>
      message(`${name} context ${index}`, {}, `${name}-context-${index}`),
    ),
    message(`${name} progress\n\n`.repeat(20), { role: "assistant", runId }, `${name}-progress`),
    work(`${name}-step`, { runId, label: "Ran check", tone: "tool" }),
    message(`${name} done`, { role: "assistant", runId }, `${name}-final`),
  ];
}

async function foldSettled(screen: Screen) {
  const heading = screen.getByRole("button", { name: /^Worked for/ });
  // LegendList keeps rows click-through until its initial scroll settles on animation frames.
  await expect.element(heading).toHaveStyle({ pointerEvents: "auto" });
  await vi.waitFor(() =>
    expect(heading.element().checkVisibility({ opacityProperty: true })).toBe(true),
  );
}

async function motionSettled(screen: Screen) {
  await vi.waitFor(() => {
    expect(screen.container.querySelector("[data-timeline-motion-row][style*=height]")).toBe(null);
    expect(screen.container.querySelector("[data-timeline-motion-row][inert]")).toBe(null);
  });
}

const PROCESS_RUN_ID = RunId.make("process-run");

/** Context rows, then a running turn of `commands` commands, `a` onwards, printing `lines` lines each. */
function processThread(lines: number, commands = 3): Entry[] {
  const output = (id: string) =>
    Array.from({ length: lines }, (_, index) => `${id} output ${index}`).join("\n");
  return [
    ...Array.from({ length: 12 }, (_, index) =>
      message(`Context ${index}\n\n${"Conversation details. ".repeat(12)}`, {}, `context-${index}`),
    ),
    message("Run the commands", { runId: PROCESS_RUN_ID }, "process-prompt"),
    ...Array.from({ length: commands }, (_, index) => {
      const id = String.fromCharCode(97 + index);
      return command(PROCESS_RUN_ID, id, output(id));
    }),
  ];
}

/** Opens the running group's history and scrolls to its end. */
async function openProcessHistory(screen: Screen, viewport: HTMLElement) {
  await click(
    screen.container.querySelector<HTMLElement>(
      '[data-timeline-row-kind="work-live"] button[aria-expanded]',
    )!,
  );
  await motionSettled(screen);
  viewport.scrollTop = viewport.scrollHeight;
  await vi.waitFor(() =>
    expect(viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop).toBeLessThan(2),
  );
}

/** Opens the windows of an open entry, which it remembers when it closes and reopens. */
async function openWindows(screen: Screen, entry: HTMLElement) {
  for (const element of entry.querySelectorAll<HTMLElement>(
    "[data-window-open=false][data-window-over]",
  ))
    await click(element);
  await motionSettled(screen);
}

/** Leaves an entry closed with its windows open, so it reopens at its full height. */
async function openWindowsClosed(screen: Screen, entry: HTMLElement) {
  await click(entry);
  await motionSettled(screen);
  await openWindows(screen, entry);
  await click(entry);
  await motionSettled(screen);
}

function processEntry(screen: Screen, id: string) {
  return screen.container.querySelector<HTMLElement>(
    `[data-timeline-row-id$=":entry:${id}"] [data-work-entry-id]`,
  )!;
}

/** Follows the end as ChatView does. */
function FollowedTimeline(props: TimelineProps) {
  const [anchor, setAnchor] = useState<{
    readonly threadKey: string | null;
    readonly messageId: MessageId | null;
  }>({ threadKey: null, messageId: null });
  const follow = useTimelineFollow({
    legendListRef: props.listRef,
    composerTimelineInset: props.contentInsetEndAdjustment,
    routeThreadKey: props.routeThreadKey,
    activeThreadKey: props.routeThreadKey,
    isServerThread: false,
    detailLoaded: false,
    conversationRows: [],
    workRows: [],
    threadStatus: "live",
    activeActivityRun: null,
    activeRunningTurnId: null,
    timelineEntries: props.timelineEntries,
    timelineAnchorMessageId: anchor.messageId,
    setTimelineAnchor: setAnchor,
  });
  return (
    <MessagesTimeline
      {...props}
      liveFollowEnabled={follow.timelineLiveFollowEnabled}
      onIsAtEndChange={follow.onIsAtEndChangeStable}
      onViewportAttach={follow.attachTimelineViewport}
    />
  );
}

describe("MessagesTimeline work rows", () => {
  it.each([
    {
      opening: "the list identity changes with identical rows",
      reopen: async (screen: Screen, ui: FoldTimeline, key: string, entries: Entry[]) => {
        await screen.rerender(ui(`${key}-copy`, entries));
      },
    },
    {
      opening: "a stale copy syncs with new rows in the frame it opens",
      reopen: async (screen: Screen, ui: FoldTimeline, key: string, entries: Entry[]) => {
        await screen.rerender(ui(`${key}-other`, foldThread("other")));
        await foldSettled(screen);
        using _timers = fakeTimers();
        await screen.rerender(ui(key, entries, false));
        // Same heights, new message objects: the synced detail of the same thread.
        await screen.rerender(
          ui(
            key,
            entries.map((entry) =>
              entry.kind === "message" ? { ...entry, message: { ...entry.message } } : entry,
            ),
          ),
        );
        await act(() => vi.advanceTimersByTimeAsync(2000));
      },
    },
  ])("animates the first turn fold toggle after $opening", async ({ reopen }) => {
    const props = baseProps();
    const ui: FoldTimeline = (key, entries, synced = true) => (
      <MessagesTimeline
        {...props}
        routeThreadKey={key}
        syncing={!synced}
        timelineEntries={entries}
      />
    );
    const entries = foldThread("fold");
    await using screen = await render(ui(props.routeThreadKey, entries), {
      container: timelineContainer("min(600px, 100vh)", 900),
    });
    await foldSettled(screen);
    await reopen(screen, ui, props.routeThreadKey, entries);
    await foldSettled(screen);
    using _timers = fakeTimers();
    await screen.getByRole("button", { name: /^Worked for/ }).click();
    await act(() => vi.advanceTimersByTimeAsync(60));
    const row = screen.container.querySelector<HTMLElement>(
      '[data-timeline-motion-row="entry-fold-progress"]',
    )!;
    const natural = (row.firstElementChild as HTMLElement).offsetHeight;
    expect(natural).toBeGreaterThan(0);
    expect(Number.parseFloat(row.style.height)).toBeGreaterThan(0);
    expect(Number.parseFloat(row.style.height)).toBeLessThan(natural);
  });

  it.each([
    { size: "short", lines: 12, endInView: true },
    { size: "tall", lines: 80, endInView: false },
  ])(
    "reveals a $size history entry that opens under the composer, up to its line",
    async ({ lines, endInView }) => {
      const composerInset = 150;
      const props = runningProps(PROCESS_RUN_ID, { contentInsetEndAdjustment: composerInset });
      await using screen = await render(
        <MessagesTimeline {...props} timelineEntries={processThread(lines)} />,
        { container: timelineContainer("600px") },
      );
      const viewport = props.listRef.current!.getScrollableNode()!;
      await openProcessHistory(screen, viewport);
      const entry = processEntry(screen, "c");
      await openWindowsClosed(screen, entry);
      viewport.scrollTop = viewport.scrollHeight;
      await vi.waitFor(() =>
        expect(viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop).toBeLessThan(2),
      );
      const line = entry.firstElementChild as HTMLElement;
      const row = entry.closest<HTMLElement>("[data-timeline-motion-row]")!;
      const top = viewport.getBoundingClientRect().top;
      const visibleBottom = top + viewport.clientHeight - composerInset;
      expect(entry.getBoundingClientRect().bottom).toBeLessThan(visibleBottom);
      const closed = row.offsetHeight;
      {
        using _timers = fakeTimers();
        await click(entry);
        await act(() => vi.advanceTimersByTimeAsync(200));
        // Only the part that ends in view animates.
        expect(row.offsetHeight - closed).toBeLessThan(viewport.clientHeight - composerInset);
        await act(() => vi.advanceTimersByTimeAsync(1000));
      }
      await motionSettled(screen);
      await vi.waitFor(() => {
        expect(line.getAttribute("aria-expanded")).toBe("true");
        expect(entry.getBoundingClientRect().height).toBeGreaterThan(200);
        const lineRoom = line.getBoundingClientRect().top - (top + CHAT_TIMELINE_ANCHOR_OFFSET);
        const hiddenEnd = entry.getBoundingClientRect().bottom - visibleBottom;
        expect(lineRoom).toBeGreaterThanOrEqual(-1);
        expect(hiddenEnd <= 1).toBe(endInView);
        expect(Math.min(lineRoom, hiddenEnd)).toBeLessThanOrEqual(1);
      });
    },
  );

  it.each([
    { size: "short", commands: 3, endInView: true },
    { size: "tall", commands: 24, endInView: false },
  ])(
    "reveals a $size work group that opens under the composer, up to its header",
    async ({ commands, endInView }) => {
      const composerInset = 150;
      const props = runningProps(PROCESS_RUN_ID, { contentInsetEndAdjustment: composerInset });
      await using screen = await render(
        <MessagesTimeline {...props} timelineEntries={processThread(4, commands)} />,
        { container: timelineContainer("600px") },
      );
      const viewport = props.listRef.current!.getScrollableNode()!;
      const toggle = () =>
        screen.container.querySelector<HTMLElement>(
          '[data-timeline-row-kind="work-live"] button[aria-expanded]',
        )!;
      const header = () => toggle().closest<HTMLElement>("[data-timeline-motion-row]")!;
      const top = viewport.getBoundingClientRect().top;
      const visibleBottom = top + viewport.clientHeight - composerInset;
      await vi.waitFor(async () => {
        await act(() => {
          viewport.scrollTop += header().getBoundingClientRect().bottom - (visibleBottom - 8);
          viewport.dispatchEvent(new Event("scroll"));
        });
        expect(header().getBoundingClientRect().bottom).toBeLessThanOrEqual(visibleBottom);
        expect(header().getBoundingClientRect().bottom).toBeGreaterThan(visibleBottom - 16);
      });
      const scrollTop = viewport.scrollTop;
      await click(toggle());
      await motionSettled(screen);
      const lastId = String.fromCharCode(96 + commands);
      await vi.waitFor(() => {
        const last = screen.container.querySelector(`[data-timeline-row-id$=":entry:${lastId}"]`);
        const headerRoom =
          header().getBoundingClientRect().top - (top + CHAT_TIMELINE_ANCHOR_OFFSET);
        const hiddenEnd = (last?.getBoundingClientRect().bottom ?? Infinity) - visibleBottom;
        expect(viewport.scrollTop).toBeGreaterThan(scrollTop);
        expect(headerRoom).toBeGreaterThanOrEqual(-1);
        expect(hiddenEnd <= 1).toBe(endInView);
        expect(Math.min(headerRoom, hiddenEnd)).toBeLessThanOrEqual(1);
      });
    },
  );

  it("keeps following while a live tail entry opens and grows", async () => {
    const props = runningProps(PROCESS_RUN_ID);
    const entries = processThread(60);
    await using screen = await render(<FollowedTimeline {...props} timelineEntries={entries} />, {
      container: timelineContainer("600px"),
    });
    const viewport = props.listRef.current!.getScrollableNode()!;
    const distanceFromEnd = () =>
      viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop;
    await vi.waitFor(() => expect(distanceFromEnd()).toBeLessThan(2));
    const preview = [
      ...screen.container.querySelectorAll<HTMLElement>("[data-live-tail] [aria-expanded]"),
    ].at(-1)!;
    await openWindowsClosed(screen, preview.closest<HTMLElement>("[data-work-entry-id]")!);
    await vi.waitFor(() => expect(distanceFromEnd()).toBeLessThan(2));
    const row = preview.closest<HTMLElement>("[data-timeline-motion-row]")!;
    const closed = row.offsetHeight;
    {
      using _timers = fakeTimers();
      await click(preview);
      await act(() => vi.advanceTimersByTimeAsync(300));
      // As for an entry of an opened group, only the part that ends in view animates.
      expect(row.style.height).not.toBe("");
      expect(row.offsetHeight - closed).toBeLessThan(viewport.clientHeight);
      await act(() => vi.advanceTimersByTimeAsync(1000));
    }
    await motionSettled(screen);
    await vi.waitFor(() => expect(distanceFromEnd()).toBeLessThan(2));
    expect(row.offsetHeight - closed).toBeGreaterThan(viewport.clientHeight);
    const grown = entries.map((entry) =>
      entry.id === "c" && entry.kind === "work"
        ? {
            ...entry,
            entry: {
              ...entry.entry,
              detail: Array.from({ length: 90 }, (_, index) => `c output ${index}`).join("\n"),
            },
          }
        : entry,
    );
    const height = viewport.scrollHeight;
    await screen.rerender(<FollowedTimeline {...props} timelineEntries={grown} />);
    await motionSettled(screen);
    await vi.waitFor(() => {
      expect(viewport.scrollHeight).toBeGreaterThan(height + 200);
      expect(distanceFromEnd()).toBeLessThan(2);
    });
  });

  it("opens a file change on its patch, which the wire leaves out", async () => {
    const fields = {
      id: "edit-a",
      fileName: "src/a.ts",
      additions: 2,
      deletions: 1,
      updatedAt: DateTime.makeUnsafe(CREATED_AT),
    };
    const patch = [
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1,3 +1,4 @@",
      " one",
      "-two",
      "+TWO",
      "+three",
      " four",
      "",
    ].join("\n");
    const fetched = v2Item("file_change", { ...fields, diffStr: patch }) as { item: unknown };
    using _query = stubEnvironmentQuery("", { item: fetched.item });
    const openDiff = vi.fn();
    const props = runningProps(PROCESS_RUN_ID, { onOpenToolDiff: openDiff });
    await using screen = await render(
      <MessagesTimeline
        {...props}
        timelineEntries={[
          message("Edit the file", { runId: PROCESS_RUN_ID }, "process-prompt"),
          work("a", {
            runId: PROCESS_RUN_ID,
            itemType: "file_change",
            tone: "tool",
            label: "File change",
            changedFiles: ["src/a.ts"],
            toolLifecycleStatus: "completed",
            projectedItem: v2Item("file_change", fields),
          }),
          command(PROCESS_RUN_ID, "b"),
        ]}
      />,
      { container: timelineContainer("600px") },
    );
    await openProcessHistory(screen, props.listRef.current!.getScrollableNode()!);
    const entry = processEntry(screen, "a");
    await click(entry);
    await motionSettled(screen);
    await vi.waitFor(() => {
      const lines = [...entry.querySelectorAll("code")].map((line) => line.textContent);
      expect(lines).toEqual(["one", "two", "TWO", "three", "four"]);
    });
    await click(screen.getByRole("button", { name: "Open diff" }).element() as HTMLElement);
    expect(openDiff).toHaveBeenCalledWith(expect.objectContaining({ itemId: "edit-a" }));
  });

  it("collapses a stuck entry in place from what is visible of it", async () => {
    const props = runningProps(PROCESS_RUN_ID);
    await using screen = await render(
      <MessagesTimeline {...props} timelineEntries={processThread(80)} />,
      { container: timelineContainer("600px") },
    );
    const viewport = props.listRef.current!.getScrollableNode()!;
    await openProcessHistory(screen, viewport);
    // An open entry below leaves enough timeline under the collapsed one to hold its line.
    const entry = processEntry(screen, "a");
    await click(processEntry(screen, "c"));
    await click(entry);
    await motionSettled(screen);
    await openWindows(screen, processEntry(screen, "c"));
    await openWindows(screen, entry);
    const line = entry.firstElementChild as HTMLElement;
    const row = entry.closest<HTMLElement>("[data-timeline-motion-row]")!;
    const next = () =>
      screen.container.querySelector<HTMLElement>('[data-timeline-row-id$=":entry:b"]')!;
    const top = viewport.getBoundingClientRect().top;
    viewport.scrollTop += entry.getBoundingClientRect().top - top + 400;
    await vi.waitFor(() => expect(line.dataset.stuck).toBe(""));
    const lineTop = line.getBoundingClientRect().top;
    expect(lineTop).toBeCloseTo(top, 0);
    const hidden = lineTop - row.getBoundingClientRect().top;
    const scrollTop = viewport.scrollTop;
    {
      using _timers = fakeTimers();
      await click(line);
      expect(viewport.scrollTop).toBeCloseTo(scrollTop - hidden, 0);
      expect(row.getBoundingClientRect().top).toBeCloseTo(lineTop, 0);
      expect(row.getBoundingClientRect().bottom).toBeCloseTo(top + viewport.clientHeight, 0);
      await act(() => vi.advanceTimersByTimeAsync(1000));
    }
    await motionSettled(screen);
    await vi.waitFor(() => {
      expect(line.getAttribute("aria-expanded")).toBe("false");
      expect(line.getBoundingClientRect().top).toBeCloseTo(lineTop, 0);
      expect(next().getBoundingClientRect().top - line.getBoundingClientRect().bottom).toBeLessThan(
        20,
      );
      expect(line.dataset.stuck).toBeUndefined();
    });
  });
});

describe("MessagesTimeline messages", () => {
  /** The end of a finished turn whose start lies before the loaded history. */
  const cutTurn = (name: string) => {
    const runId = RunId.make(`${name}-run`);
    return [
      work(`${name}-step`, { runId, label: "Ran check", tone: "tool" }),
      message(`${name} done`, { role: "assistant", runId }, `${name}-final`),
    ];
  };
  it.each([
    { opening: "with a message", head: [], earlierHead: [], earlierTail: [] },
    {
      // Each page opens inside a turn, whose rows re-key once the page before it loads.
      opening: "inside a turn",
      head: cutTurn("cut"),
      earlierHead: cutTurn("older"),
      earlierTail: [message("Cut prompt", { runId: RunId.make("cut-run") }, "cut-prompt")],
    },
  ])(
    "preserves the visible message when earlier history opening $opening is prepended",
    async ({ head, earlierHead, earlierTail }) => {
      const props = baseProps();
      const entries = [
        ...head,
        ...Array.from({ length: 20 }, (_, index) =>
          message(
            `Context ${index}\n\n${"Conversation details. ".repeat(12)}`,
            {},
            `context-${index}`,
          ),
        ),
      ];
      const earlier = [
        ...earlierHead,
        ...Array.from({ length: 6 }, (_, index) =>
          message(
            `Earlier ${index}\n\n${"Conversation details. ".repeat(12)}`,
            {},
            `earlier-${index}`,
          ),
        ),
        ...earlierTail,
      ];
      const timeline = (items: Entry[]) => (
        <MessagesTimeline {...props} liveFollowEnabled={false} timelineEntries={items} />
      );
      await using screen = await render(timeline(entries), {
        container: timelineContainer("400px"),
      });
      const rowTop = () => {
        const state = props.listRef.current!.getState();
        return state.elementAtIndex(state.indexByKey("entry-context-8")!)!.getBoundingClientRect()
          .top;
      };
      await act(() =>
        props.listRef.current!.scrollToIndex({
          index: props.listRef.current!.getState().indexByKey("entry-context-8")!,
          animated: false,
        }),
      );
      const top = rowTop();
      await screen.rerender(timeline([...earlier, ...entries]));
      await vi.waitFor(() => {
        const after = rowTop();
        // LegendList anchors to the browser's whole-pixel scroll offset, so a fractional row top
        // can land up to a pixel away.
        expect(Math.abs(after - top)).toBeLessThan(1);
      });
    },
  );

  it("lets the current turn fill the viewport after a send, a revisit, and a resize", async () => {
    const props = baseProps();
    const context = Array.from({ length: 12 }, (_, index) =>
      message(`Context ${index}\n\n${"Conversation details. ".repeat(12)}`, {}, `context-${index}`),
    );
    const sent = [...context, message("Next prompt", {}, "sent")];
    const replied = [
      ...sent,
      message("Reply\n\nSecond\n\nThird", { role: "assistant" }, "reply"),
      message("Also check the footer", { inputIntent: "steer" }, "steer"),
    ];
    const container = timelineContainer("600px");
    const viewport = () => props.listRef.current!.getScrollableNode()!;
    const distanceFromEnd = () =>
      viewport().scrollHeight - viewport().clientHeight - viewport().scrollTop;
    const promptTop = (id: string) => {
      const state = props.listRef.current!.getState();
      const row = state.elementAtIndex(state.indexByKey(`entry-${id}`)!) as HTMLElement;
      return row.getBoundingClientRect().top - viewport().getBoundingClientRect().top;
    };
    // The prompt rests at the top once the list sits at the end.
    const restsAtTop = (id: string) =>
      vi.waitFor(() => {
        expect(distanceFromEnd()).toBeLessThan(2);
        expect(promptTop(id)).toBeCloseTo(CHAT_TIMELINE_ANCHOR_OFFSET, 0);
      });
    // The blank space between the last row and the end of the scroll range.
    const gap = () => {
      const state = props.listRef.current!.getState();
      const last = state.elementAtIndex(state.data.length - 1)!.getBoundingClientRect().bottom;
      return (
        viewport().scrollHeight -
        viewport().scrollTop -
        (last - viewport().getBoundingClientRect().top)
      );
    };
    const gapsWhenReady: number[] = [];
    // Stands in for follow, which scrolls to the end on layout changes after the gap applies.
    let following = false;
    const timeline = (
      entries: Entry[],
      anchor: string | null = null,
      key = props.routeThreadKey,
    ) => (
      <MessagesTimeline
        {...props}
        routeThreadKey={key}
        timelineEntries={entries}
        anchorMessageId={anchor === null ? null : MessageId.make(anchor)}
        // Follow pauses presentation while it positions a send.
        presentationPaused={anchor !== null}
        onAnchorReady={() => {
          gapsWhenReady.push(gap());
          // As follow does; finishing it also ends the list's own end anchoring from opening.
          void props.listRef.current!.scrollToEnd({ animated: false });
        }}
        onViewportAttach={(attached) =>
          attached.onLayoutChanged(() =>
            queueMicrotask(() => {
              if (following) attached.scrollNode.scrollTop = attached.scrollNode.scrollHeight;
            }),
          )
        }
      />
    );
    await using screen = await render(timeline(context), { container });
    await restsAtTop("context-11");

    await screen.rerender(timeline(sent, "sent"));
    await restsAtTop("sent");
    // The send scroll already sees the room.
    expect(gapsWhenReady[0]).toBeCloseTo(gap(), 0);
    const end = viewport().scrollHeight;
    const top = viewport().scrollTop;

    await screen.rerender(timeline(replied));
    await motionSettled(screen);
    expect(viewport().scrollHeight).toBe(end);
    expect(viewport().scrollTop).toBe(top);

    const long = (id: string) =>
      message(`Long\n\n${"Detail.\n\n".repeat(30)}`, { role: "assistant" }, id);
    await screen.rerender(timeline([...replied, long("long-1"), long("long-2"), long("long-3")]));
    await motionSettled(screen);
    expect(gap()).toBeLessThanOrEqual(17);

    await screen.rerender(timeline(replied));
    await motionSettled(screen);
    expect(viewport().scrollHeight).toBe(end);

    await screen.rerender(timeline(context, null, `${props.routeThreadKey}-other`));
    await restsAtTop("context-11");
    await screen.rerender(timeline(replied));
    await restsAtTop("sent");

    // A prompt without a row of its own, such as a compaction, still positions.
    const reports = gapsWhenReady.length;
    await screen.rerender(timeline(replied, "compaction"));
    await vi.waitFor(() => expect(gapsWhenReady.length).toBeGreaterThan(reports));
    await screen.rerender(timeline(replied));

    following = true;
    container.style.height = "500px";
    await restsAtTop("sent");
    container.style.height = "600px";
    await restsAtTop("sent");
  });
});

it("paces the live tail while keeping progress live and selecting the newest pending entry", async () => {
  const props = baseProps();
  const history = message("Earlier reply", { role: "assistant" }, "activity-history");
  const prompt = message("Run the checks", {}, "activity-prompt");
  let thought = work("activity-thought", {
    runId: null,
    itemType: "reasoning",
    tone: "thinking",
    label: "Thinking",
    detail: "This thought should remain readable.",
    toolLifecycleStatus: "inProgress",
  });
  const command = (id: string, detail = "initial output") =>
    work(id, {
      itemType: "command_execution",
      tone: "tool",
      label: "Command",
      command: `echo ${id}`,
      detail,
      toolLifecycleStatus: "inProgress",
    });
  const first = command("first");
  // With these between them, the tail fills up to `latest`, so the next entry pushes one out.
  const middle = Array.from({ length: LIVE_TAIL_ENTRIES - 3 }, (_, index) =>
    work(`activity-middle-${index}`, {
      itemType: "command_execution",
      tone: "tool",
      label: "Command",
      command: `echo middle ${index}`,
      toolLifecycleStatus: "completed",
    }),
  );
  const latest = command("latest");
  const nextThought = work("activity-next-thought", {
    runId: null,
    itemType: "reasoning",
    tone: "thinking",
    label: "Thinking",
    detail: "The next thought.",
    toolLifecycleStatus: "inProgress",
  });
  const ui = (entries: Entry[], routeThreadKey = props.routeThreadKey, findExpanded = false) => (
    <MessagesTimeline
      {...props}
      routeThreadKey={routeThreadKey}
      isWorking
      runlessWorkActive
      findExpanded={findExpanded}
      timelineEntries={[history, prompt, ...entries]}
    />
  );
  await using screen = await render(<MessagesTimeline {...props} timelineEntries={[history]} />);
  await expect.element(screen.getByText("Earlier reply")).toBeVisible();
  using _timers = fakeTimers();
  // Rows still leaving keep their content but not their id.
  const tailRows = () => [
    ...screen.container.querySelectorAll("[data-timeline-row-id] [data-live-tail]"),
  ];
  const tail = () => tailRows().map((row) => row.textContent ?? "");
  const tailEnd = () => tail().at(-1);
  await screen.rerender(ui([]));
  const waiting = screen.container.querySelector('[data-timeline-row-kind="work-waiting"]')!;
  const waitingLabel = waiting.textContent;
  expect(waitingLabel).toMatch(/^[A-Z][a-z]+ing/);
  expect(tail()).toEqual([]);
  await screen.rerender(ui([]));
  expect(waiting.textContent).toBe(waitingLabel);
  await screen.rerender(
    ui([
      {
        ...message("Also check the types", { inputIntent: "steer" }, "activity-steer"),
        optimistic: true,
      } as Entry,
    ]),
  );
  // An unread steer stays below the waiting row.
  expect(screen.container.querySelector('[data-timeline-row-kind="work-waiting"]')).toBe(waiting);
  expect(waiting.textContent).toBe(waitingLabel);
  expect(
    waiting.compareDocumentPosition(
      screen.container.querySelector('[data-timeline-row-id="entry-activity-steer"]')!,
    ),
  ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  await screen.rerender(ui([]));
  await screen.rerender(ui([thought]));
  expect(tailEnd()).toContain("This thought should remain readable.");
  const mountedGroup = screen.container.querySelector('[data-timeline-row-kind="work-live"]');
  expect(mountedGroup).toBe(waiting);
  await act(() => vi.advanceTimersByTimeAsync(3600));
  thought = work("activity-thought", {
    runId: null,
    itemType: "reasoning",
    tone: "thinking",
    label: "Thinking",
    detail: "This thought should remain readable.\n\nThe final paragraph arrived with the tool.",
    toolLifecycleStatus: "completed",
  });
  await screen.rerender(ui([thought, first]));
  // The thought's last paragraph restarts its interval, so the tail still ends at it, each
  // paragraph a thought of its own.
  expect(tail()).toHaveLength(2);
  expect(tailEnd()).toContain("The final paragraph arrived with the tool.");
  await act(() => vi.advanceTimersByTimeAsync(400));
  await screen.rerender(ui([thought, first, ...middle, latest]));
  await act(() => vi.advanceTimersByTimeAsync(199));
  expect(tailEnd()).toContain("The final paragraph arrived with the tool.");
  await act(() => vi.advanceTimersByTimeAsync(1));
  // What arrived meanwhile joins at once, up to the newest entry.
  expect(tail()).toHaveLength(LIVE_TAIL_ENTRIES);
  expect(tailEnd()).toContain("echo latest");
  await screen.getByRole("button", { name: "echo latest", exact: true }).click();
  const latestRow = tailRows().at(-1);
  await screen.rerender(ui([thought, first, ...middle, command("latest", "updated output")]));
  expect(tailEnd()).toContain("updated output");
  await act(() => vi.advanceTimersByTimeAsync(100));
  await screen.rerender(
    ui([thought, first, ...middle, command("latest", "newest output"), nextThought]),
  );
  expect(tailEnd()).toContain("newest output");
  await act(() => vi.advanceTimersByTimeAsync(500));
  // The oldest entry leaves at the top; the opened one moves up and stays open.
  expect(tail()).toHaveLength(LIVE_TAIL_ENTRIES);
  expect(tail()[0]).toContain("echo first");
  expect(tailEnd()).toContain("The next thought.");
  expect(tailRows().at(-2)).toBe(latestRow);
  expect(
    screen.getByRole("button", { name: "echo latest", exact: true }).element().ariaExpanded,
  ).toBe("true");
  const paragraph = screen.container.querySelector(
    ".process-reasoning .chat-markdown[data-streaming] > p",
  )!;
  expect(getComputedStyle(paragraph).transitionDuration).toBe("0s");
  await act(() => vi.advanceTimersByTimeAsync(700));
  await screen.rerender(
    ui([thought, first, ...middle, latest, nextThought, command("after-idle")]),
  );
  expect(tailEnd()).toContain("echo after-idle");
  await screen.rerender(
    ui(
      [
        thought,
        first,
        ...middle,
        latest,
        nextThought,
        command("after-idle"),
        message("Moving on to the next step.", { role: "assistant" }, "activity-prose"),
      ],
      props.routeThreadKey,
      true,
    ),
  );
  expect(screen.container.querySelector('[data-timeline-row-kind="work-toggle"]')).toBe(
    mountedGroup,
  );
  expect(tail()).toEqual([]);
  await screen.rerender(
    ui([thought, first, latest, nextThought, command("find")], props.routeThreadKey, true),
  );
  expect(tailEnd()).toContain("echo find");
  await screen.rerender(ui([command("another-thread")], "activity-other-thread"));
  expect(tailEnd()).toContain("echo another-thread");
});

it("keeps the live header steady through quick steps and says when the agent is thinking", async () => {
  const runId = RunId.make("header-turn");
  const step = (id: string, status: string, itemType = "command_execution") =>
    work(id, {
      runId,
      itemType,
      ...(itemType === "file_read" ? { requestKind: "file-read" } : { command: `echo ${id}` }),
      tone: "tool",
      label: id,
      toolLifecycleStatus: status,
    });
  const props = runningProps(runId);
  const prompt = message("Run the checks", { runId }, "header-prompt");
  const ui = (...entries: Entry[]) => (
    <MessagesTimeline {...props} timelineEntries={[prompt, ...entries]} />
  );
  await using screen = await render(ui());
  await expect.element(screen.getByText("Run the checks")).toBeVisible();
  using _timers = fakeTimers();
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const header = () =>
    screen.container
      .querySelector('[data-timeline-row-kind="work-live"] [aria-label]')
      ?.getAttribute("aria-label");

  await screen.rerender(ui(step("a", "inProgress")));
  expect(header()).toBe("Running command");
  // Pauses shorter than a second between commands, failed ones included, leave it alone.
  await wait(300);
  await screen.rerender(ui(step("a", "failed")));
  await wait(900);
  expect(header()).toBe("Running command");
  await screen.rerender(ui(step("a", "failed"), step("b", "inProgress")));
  await wait(300);
  await screen.rerender(ui(step("a", "failed"), step("b", "completed")));
  await wait(400);

  // A quick read shows for a full second, though the next command is already running.
  const done = [step("a", "failed"), step("b", "completed")];
  await screen.rerender(ui(...done, step("c", "inProgress", "file_read")));
  expect(header()).toBe("Reading files");
  await wait(700);
  done.push(step("c", "completed", "file_read"));
  await screen.rerender(ui(...done, step("d", "inProgress")));
  await wait(299);
  expect(header()).toBe("Reading files");
  await wait(1);
  expect(header()).toBe("Running command");

  done.push(step("d", "completed"));
  await wait(2000);
  await screen.rerender(ui(...done));
  await wait(999);
  expect(header()).toBe("Running command");
  await wait(1);
  expect(header()).toBe("Thinking");
});

it("shows a call once it is written, with the header it changes", async () => {
  const runId = RunId.make("written-turn");
  const props = runningProps(runId);
  const prompt = message("Run the checks", { runId }, "written-prompt");
  const thought = work("written-thought", {
    runId,
    itemType: "reasoning",
    tone: "thinking",
    label: "Thinking",
    detail: "The cache misses.",
    toolLifecycleStatus: "completed",
  });
  const call = (id: string, type: string, item: Record<string, unknown>) =>
    work(id, {
      runId,
      itemType: type,
      tone: "tool",
      label: "Ran command",
      command: item.input,
      toolLifecycleStatus: "inProgress",
      structuredPayload: { type, title: null, ...item },
    });
  const command = (id: string, input: string, description?: string) =>
    call(id, "command_execution", { input, description });
  const ui = (...entries: Entry[]) => (
    <MessagesTimeline {...props} timelineEntries={[prompt, ...entries]} />
  );
  await using screen = await render(ui());
  await expect.element(screen.getByText("Run the checks")).toBeVisible();
  using _timers = fakeTimers();
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const shown = () => [
    screen.container
      .querySelector('[data-timeline-row-kind="work-live"] [aria-label]')
      ?.getAttribute("aria-label"),
    ...[...screen.container.querySelectorAll("[data-timeline-row-id] [data-live-tail] p")].map(
      (row) => row.textContent,
    ),
  ];
  const before = ["Thinking", "The cache misses."];
  await screen.rerender(ui(thought));
  await wait(2000);

  await screen.rerender(ui(thought, command("described", "")));
  await wait(5000);
  expect(shown()).toEqual(before);
  await screen.rerender(ui(thought, command("described", "bun run lint.ts")));
  await wait(400);
  expect(shown()).toEqual(before);
  const described = command("described", "bun run lint.ts", "Lint the sources");
  await screen.rerender(ui(thought, described));
  await wait(0);
  expect(shown()).toEqual(["Running command", "The cache misses.", "Lint the sources"]);

  // A command the agent does not describe shows after a short wait.
  await wait(2000);
  const withDescribed = ["Running command", "The cache misses.", "Lint the sources"];
  await screen.rerender(ui(thought, described, command("plain", "")));
  await screen.rerender(ui(thought, described, command("plain", "ls dist")));
  await wait(599);
  expect(shown()).toEqual(withDescribed);
  await wait(1);
  expect(shown()).toEqual([...withDescribed, "ls dist"]);
});

it("keeps an entry's own expansion through the live tail and its opened group", async () => {
  const props = baseProps();
  const runId = RunId.make("tail-turn");
  const history = message("Earlier reply", { role: "assistant" }, "tail-history");
  const command = (id: string) =>
    work(id, {
      runId,
      itemType: "command_execution",
      tone: "tool",
      label: "Command",
      command: `echo ${id}`,
      detail: `${id} output`,
      toolLifecycleStatus: "inProgress",
    });
  const ui = (entries: Entry[]) => (
    <MessagesTimeline
      {...props}
      isWorking
      latestRun={{ runId, status: "running", startedAt: CREATED_AT, completedAt: null }}
      timelineEntries={[history, message("Start", { runId }, "tail-prompt"), ...entries]}
    />
  );
  await using screen = await render(<MessagesTimeline {...props} timelineEntries={[history]} />);
  await expect.element(screen.getByText("Earlier reply")).toBeVisible();
  using _timers = fakeTimers();
  const expanded = (id: string) =>
    screen.container
      .querySelector(`[data-timeline-row-id$=":entry:${id}"] [aria-expanded]`)
      ?.getAttribute("aria-expanded");
  const toggleGroup = () =>
    click(
      screen.container.querySelector<HTMLElement>(
        '[data-timeline-row-kind="work-live"] button[aria-expanded]',
      )!,
    );
  await screen.rerender(ui([command("a")]));
  expect(expanded("a")).toBe("false");
  await click(
    screen.container.querySelector<HTMLElement>(
      '[data-timeline-row-id$=":entry:a"] [aria-expanded]',
    )!,
  );
  await toggleGroup();
  expect(expanded("a")).toBe("true");
  await toggleGroup();
  expect(expanded("a")).toBe("true");
  // One entry more than the tail shows, so `a` leaves it.
  const ids = letters(LIVE_TAIL_ENTRIES + 1);
  await screen.rerender(ui(ids.map(command)));
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(expanded("a")).toBeUndefined();
  expect(expanded(ids.at(-1)!)).toBe("false");
  await toggleGroup();
  expect(expanded("a")).toBe("true");
});

it("shows a thought whole only while it is the newest, then as one line a click opens in place", async () => {
  const props = baseProps();
  const runId = RunId.make("thought-turn");
  const paragraph = (label: string) =>
    `${label} ${"reads every call site before it changes one. ".repeat(8)}`;
  const thought = work("thought", {
    runId,
    itemType: "reasoning",
    tone: "thinking",
    label: "Thinking",
    detail: `${paragraph("First")}\n\n${paragraph("Second")}`,
    toolLifecycleStatus: "completed",
  });
  const command = work("command", {
    runId,
    itemType: "command_execution",
    tone: "tool",
    label: "Command",
    command: "echo next",
    toolLifecycleStatus: "inProgress",
  });
  const ui = (entries: Entry[]) => (
    <MessagesTimeline
      {...props}
      isWorking
      latestRun={{ runId, status: "running", startedAt: CREATED_AT, completedAt: null }}
      timelineEntries={[message("Start", { runId }, "thought-prompt"), ...entries]}
    />
  );
  await using screen = await render(ui([thought]));
  const windows = () => [
    ...screen.container.querySelectorAll<HTMLElement>(".process-reasoning .timeline-window"),
  ];
  const settled = () =>
    vi.waitFor(() =>
      expect(
        screen.container.querySelector(
          "[data-window-animating], [data-timeline-motion-row][style*=height]",
        ),
      ).toBe(null),
    );
  await vi.waitFor(() => expect(windows()).toHaveLength(2));
  await settled();
  const lineHeight = Number.parseFloat(getComputedStyle(windows()[0]!).lineHeight);
  const height = (element: HTMLElement) => element.getBoundingClientRect().height;
  expect(windows().map((element) => element.dataset.windowOpen)).toEqual(["false", "true"]);
  expect(height(windows()[0]!)).toBeCloseTo(lineHeight, 0);
  expect(height(windows()[1]!)).toBeGreaterThan(lineHeight * 1.5);

  // Once the next entry arrives, the newest thought closes to its first line.
  const [first, second] = windows() as [HTMLElement, HTMLElement];
  await screen.rerender(ui([thought, command]));
  await vi.waitFor(() => expect(second.dataset.windowOpen).toBe("false"), { timeout: 3000 });
  await settled();
  expect(height(second)).toBeCloseTo(lineHeight, 0);
  const offset = () => second.getBoundingClientRect().top - first.getBoundingClientRect().top;
  const closedOffset = offset();
  await click(second);
  await settled();
  expect(second.dataset.windowOpen).toBe("true");
  expect(height(second)).toBeGreaterThan(lineHeight * 1.5);
  expect(offset()).toBeCloseTo(closedOffset, 0);
});

it("paces new assistant packets, drains after completion, and reveals all text for find", async () => {
  using _query = stubEnvironmentQuery("", {
    running: false,
    output: { text: "", truncated: false },
  });
  const props = baseProps();
  const history = message("Existing answer", { role: "assistant" }, "existing-answer");
  const source = `New reply 👩🏽‍💻 é ${"still streaming ".repeat(150)}`;
  const ui = (
    streaming: boolean | null,
    find = false,
    commandRunning = streaming === true,
    afterCommand = false,
  ) => (
    <MessagesTimeline
      {...props}
      isWorking={streaming === true}
      runlessWorkActive={streaming === true}
      findExpanded={find}
      timelineEntries={[
        history,
        ...(streaming === null
          ? []
          : [
              message(source, { role: "assistant", streaming }, "new-answer"),
              work("later-command", {
                command: "echo later",
                label: "Ran echo",
                tone: "tool",
                itemType: "command_execution",
                toolLifecycleStatus: commandRunning ? "inProgress" : "completed",
                projectedItem: v2Item("command_execution", {
                  input: "echo later",
                  output: "",
                  status: commandRunning ? "running" : "completed",
                }),
              }),
              ...(afterCommand
                ? [
                    message(
                      "Command finished; continuing with the reply.",
                      { role: "assistant", streaming: true },
                      "next-explanation",
                    ),
                  ]
                : []),
            ]),
      ]}
    />
  );
  await using screen = await render(<MessagesTimeline {...props} timelineEntries={[]} />);
  await screen.rerender(ui(null));
  await expect.element(screen.getByText("Existing answer")).toBeVisible();
  using _timers = fakeTimers();
  await screen.rerender(ui(true));
  const body = () =>
    screen.container.querySelector('[data-timeline-row-id="entry-new-answer"] .chat-markdown');
  await vi.waitFor(() => expect(body()).not.toBeNull());
  expect(body()!.textContent).not.toBe(source);
  expect(screen.container.textContent).not.toContain("echo later");
  await act(() => vi.advanceTimersByTimeAsync(1000));
  const prefix = body()!.textContent!;
  expect(source.startsWith(prefix)).toBe(true);
  expect(prefix.length).toBeGreaterThan(0);
  expect(prefix.length).toBeLessThan(source.length);
  await screen.rerender(ui(false));
  expect(body()!.textContent).not.toBe(source);
  expect(screen.container.textContent).not.toContain("echo later");
  await screen.rerender(ui(false, true));
  expect(body()!.textContent).toBe(source.trimEnd());
  expect(screen.container.textContent).not.toContain("echo later");
  // Live, the header names the current step; finished, it sums the group up.
  const group = screen.getByRole("button", { name: /^(Ran 1 command|Running command)$/ });
  await expect.element(group).toHaveAttribute("aria-expanded", "false");
  await act(() => vi.advanceTimersByTimeAsync(200));
  expect(screen.container.querySelector("[data-streaming-presentation]")).toBeNull();
  await screen.rerender(ui(true, true));
  expect(screen.container.querySelector("[data-live-tail]")?.textContent).toContain("echo later");
  await group.click();
  await expect.element(group).toHaveAttribute("aria-expanded", "true");
  await screen.rerender(ui(true, true, false));
  await expect.element(group).toHaveAttribute("aria-expanded", "true");
  expect(screen.container.textContent).toContain("echo later");
  await screen.rerender(ui(true, true, false, true));
  await expect.element(group).toHaveAttribute("aria-expanded", "false");
  expect(screen.container.textContent).not.toContain("echo later");
  await group.click();
  await screen.getByRole("button", { name: "echo later", exact: true }).click();
  await expect
    .element(screen.getByRole("group", { name: "Command output" }))
    .toHaveTextContent("└─No output.");
  await screen.rerender(
    <MessagesTimeline
      {...props}
      isWorking
      runlessWorkActive
      timelineEntries={[
        work("latest-thought", {
          itemType: "reasoning",
          tone: "thinking",
          label: "Thinking",
          detail: "The full latest thought remains visible.",
          toolLifecycleStatus: "completed",
        }),
      ]}
    />,
  );
  const thoughtGroup = screen.getByRole("button", { name: "Thinking", exact: true });
  await expect.element(thoughtGroup).toBeVisible();
  await expect.element(screen.getByText("The full latest thought remains visible.")).toBeVisible();
  await screen.rerender(
    <MessagesTimeline
      {...props}
      isWorking
      runlessWorkActive
      timelineEntries={[
        work("read-file", {
          itemType: "dynamic_tool",
          tone: "tool",
          toolLifecycleStatus: "completed",
          label: "Read src/filter.ts",
          structuredPayload: {
            type: "dynamic_tool",
            toolName: "Read",
            input: { path: "src/filter.ts" },
          },
        }),
        work("search", {
          itemType: "file_search",
          tone: "tool",
          toolLifecycleStatus: "completed",
          label: "Tool",
          toolData: { pattern: "filterEntries" },
          structuredPayload: { type: "file_search", pattern: "filterEntries" },
        }),
      ]}
    />,
  );
  await act(() => vi.advanceTimersByTimeAsync(1000));
  const searchGroup = screen.container.querySelector<HTMLElement>(
    '[data-timeline-row-kind="work-live"] button[aria-expanded]',
  )!;
  await click(searchGroup);
  await expect.element(screen.getByText("src/filter.ts", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("filterEntries", { exact: true })).toBeVisible();
  const drainingRun = RunId.make("draining-final-run");
  const finalText = "The final response is still being presented. ".repeat(100);
  const finalUi = (running: boolean, findExpanded = false) => (
    <MessagesTimeline
      {...props}
      isWorking={running}
      findExpanded={findExpanded}
      activeTurnStartedAt={running ? CREATED_AT : null}
      latestRun={{
        runId: drainingRun,
        status: running ? "running" : "completed",
        startedAt: CREATED_AT,
        completedAt: running ? null : "2026-03-17T19:12:48.000Z",
        turnEnded: !running,
      }}
      timelineEntries={[
        history,
        message(
          "Finish the response",
          { runId: drainingRun, inputIntent: "turn_start" },
          "draining-prompt",
        ),
        work("draining-thought", {
          runId: drainingRun,
          itemType: "reasoning",
          tone: "thinking",
          label: "Thinking",
          detail: "Preparing the final response.",
          toolLifecycleStatus: "completed",
        }),
        message(
          finalText,
          { role: "assistant", runId: drainingRun, streaming: running },
          "draining-final",
        ),
      ]}
    />
  );
  await screen.rerender(finalUi(true));
  await screen.rerender(finalUi(false));
  const durationHeader = () => screen.container.querySelector('[data-timeline-row-kind="working"]');
  expect(durationHeader()?.textContent).toBe("Working for 20s");
  const finalBody = () =>
    screen.container.querySelector('[data-timeline-row-id="entry-draining-final"] .chat-markdown');
  expect(finalBody()?.textContent).not.toBe(finalText.trimEnd());
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(durationHeader()?.textContent).toBe("Working for 20s");
  await screen.rerender(finalUi(false, true));
  await expect
    .element(screen.getByRole("button", { name: "Worked for 20s", exact: true }))
    .toBeVisible();
  expect(durationHeader()).toBeNull();
});

it("holds a new reply's paced text until a beat after the live preview collapses", async () => {
  const runId = RunId.make("collapse-run");
  const entries = [
    message("Run the commands", { runId }, "prompt"),
    command(runId, "a"),
    command(runId, "b"),
  ];
  const source = "The commands finished cleanly. ".repeat(20);
  const props = runningProps(runId);
  const ui = (reply: Entry[]) => (
    <MessagesTimeline {...props} timelineEntries={[...entries, ...reply]} />
  );
  await using screen = await render(ui([]), { container: timelineContainer("600px") });
  await vi.waitFor(() =>
    expect(
      screen.container
        .querySelector('[data-timeline-row-kind="work-live"]')!
        .checkVisibility({ opacityProperty: true }),
    ).toBe(true),
  );
  using _timers = fakeTimers();
  const reply = (streaming: boolean, text = source) => [
    message(text, { role: "assistant", runId, streaming }, "reply"),
  ];
  const body = () =>
    screen.container.querySelector('[data-timeline-row-id="entry-reply"] .chat-markdown')!;
  const animating = () =>
    screen.container.querySelector("[data-timeline-motion-row][style*=height]");
  await screen.rerender(ui(reply(true)));
  await act(() => vi.advanceTimersByTimeAsync(200));
  expect(screen.container.querySelector('[data-timeline-row-kind="work-toggle"]')).not.toBeNull();
  expect(animating()).not.toBeNull();
  expect(body().textContent).toBe("");
  await act(() => vi.advanceTimersByTimeAsync(180));
  expect(animating()).toBeNull();
  expect(body().textContent).toBe("");
  await act(() => vi.advanceTimersByTimeAsync(1000));
  const resumed = body().textContent!;
  expect(resumed.length).toBeGreaterThan(0);
  expect(source.startsWith(resumed)).toBe(true);
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(body().textContent).toBe(source.trimEnd());
  // The final chunk lands with the end of the reply while rows animate.
  await click(
    screen.container.querySelector<HTMLElement>(
      '[data-timeline-row-kind="work-toggle"] button[aria-expanded]',
    )!,
  );
  const final = `${source}Done.`;
  await screen.rerender(ui(reply(false, final)));
  await act(() => vi.advanceTimersByTimeAsync(300));
  expect(body().textContent).toBe(source.trimEnd());
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(body().textContent).toBe(final);
});

it("keeps the provider's start line as it leaves for the first reply", async () => {
  const runId = RunId.make("start-run");
  const prompt = message("Say hello", { runId }, "prompt");
  const reply = message("Hello", { role: "assistant", runId, streaming: true }, "reply");
  const props = runningProps(runId);
  const ui = (providerStartingLabel: string | null, ...entries: Entry[]) => (
    <MessagesTimeline
      {...props}
      providerStartingLabel={providerStartingLabel}
      timelineEntries={[prompt, ...entries]}
    />
  );
  await using screen = await render(ui("Starting Claude"), {
    container: timelineContainer("600px"),
  });
  // Nothing animates until the opened thread settles.
  await vi.waitFor(() =>
    expect(
      screen.getByLabelText("Starting Claude").element().checkVisibility({ opacityProperty: true }),
    ).toBe(true),
  );
  const leaving = () =>
    screen.container
      .querySelector("[data-timeline-motion-row][inert] [aria-label]")
      ?.getAttribute("aria-label");
  await screen.rerender(ui("Starting Claude", reply));
  expect(leaving()).toBe("Starting Claude");
  // The provider's start ends just after its first reply arrives.
  await screen.rerender(ui(null, reply));
  expect(leaving()).toBe("Starting Claude");
});
