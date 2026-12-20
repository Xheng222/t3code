import type { CSSProperties } from "react";
import { expect, it, vi } from "vite-plus/test";
import { act, fakeTimers, render, stubGlobal } from "../../../test/render";
import { createTimelineLayout } from "./timelineLayout.fork";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";
import type { TimelineNavigation, TimelineViewport } from "./timelineViewport";

/** A viewport and a layout coordinator over a list of `rows()`, without navigation or RPCs. */
async function mountLayout(
  cleanup: AsyncDisposableStack,
  options: {
    rows: () => readonly MessagesTimelineRow[];
    animate?: () => boolean;
    onExited?: () => void;
    viewportStyle?: CSSProperties;
    layoutChanged?: (viewport: HTMLElement) => void;
  },
) {
  const screen = cleanup.use(
    // Sized like the timeline's scroll node, whose height bounds how much of a run rolls.
    await render(<div data-testid="viewport" style={options.viewportStyle ?? { height: 2000 }} />, {
      router: false,
    }),
  );
  cleanup.use(stubGlobal("ResizeObserver", undefined));
  cleanup.use(fakeTimers());
  const viewport = screen.container.querySelector<HTMLDivElement>("[data-testid=viewport]")!;
  const sizes = new Map<string, number>();
  const listContent = document.createElement("div");
  viewport.append(listContent);
  const positionOf = (index: number) =>
    options
      .rows()
      .slice(0, index)
      .reduce((top, row) => top + (sizes.get(row.id) ?? 0), 0);
  const resize = () => {
    listContent.style.height = `${positionOf(options.rows().length)}px`;
  };
  const motion = createTimelineLayout({
    animate: options.animate ?? (() => true),
    onPins: () => {},
    onExited: () => {
      options.onExited?.();
      resize();
    },
  });
  const setItemSize = vi.fn((id: string, size: { height: number }) => {
    sizes.set(id, size.height);
    resize();
  });
  const list = {
    getState: () => ({
      startBuffered: 0,
      endBuffered: options.rows().length - 1,
      indexByKey: (id: string) => {
        const index = options.rows().findIndex((row) => row.id === id);
        return index < 0 ? undefined : index;
      },
      contentLength: positionOf(options.rows().length),
      positionAtIndex: positionOf,
      positionByKey: () => undefined,
      sizeAtIndex: (index: number) => sizes.get(options.rows()[index]!.id) ?? 0,
    }),
    setItemSize,
  };
  const listeners = new Set<Parameters<TimelineViewport["subscribe"]>[0]>();
  cleanup.defer(
    motion.attach(
      {
        scrollNode: viewport,
        layoutChanged: () => options.layoutChanged?.(viewport),
        subscribe: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
      list,
    ),
  );
  const makeRow = (fill: number | HTMLElement) => {
    const element = document.createElement("div");
    const content = document.createElement("div");
    if (typeof fill === "number") content.style.height = `${fill}px`;
    else content.append(fill);
    element.append(content);
    // A container of the list, which holds its margins.
    const container = document.createElement("div");
    container.style.display = "flow-root";
    container.append(element);
    listContent.append(container);
    return { element, content };
  };
  const navigate = (navigation: TimelineNavigation) => {
    for (const listener of listeners) listener(navigation);
  };
  return { viewport, motion, list, sizes, makeRow, navigate };
}

it("preserves measured sizes through collapse and a delayed remount, and reopens rows that left unanimated from nothing", async () => {
  const header: MessagesTimelineRow = { kind: "working", id: "header", createdAt: null };
  const body: MessagesTimelineRow = { kind: "working", id: "body", createdAt: null };
  const expanded = [header, body];
  const collapsed = [header];
  let data = expanded;
  let detachBody = () => {};
  const heightsAtExit: number[][] = [];
  let animating = true;
  await using cleanup = new AsyncDisposableStack();
  const { motion, sizes, makeRow } = await mountLayout(cleanup, {
    rows: () => data,
    animate: () => animating,
    onExited: () => {
      heightsAtExit.push([headerDom.element.offsetHeight, bodyDom.element.offsetHeight]);
      detachBody();
      bodyDom.element.remove();
      data = collapsed;
      motion.setRows(data, data, new Set(), false);
    },
  });
  sizes.set(header.id, 40).set(body.id, 320);
  const headerDom = makeRow(40);
  const indicator = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  indicator.dataset.expanded = "true";
  headerDom.content.append(indicator);
  const angle = () => Number(indicator.style.transform.match(/rotate\((.*)deg\)/)?.[1]);
  let bodyDom = makeRow(320);
  cleanup.defer(motion.register(header.id, headerDom.element, headerDom.content));
  cleanup.defer(motion.registerIndicator(indicator));
  await act(() => {
    detachBody = motion.register(body.id, bodyDom.element, bodyDom.content);
    motion.setRows(data, data, new Set(), false);
  });
  await act(() => {
    motion.capture(header.id);
    motion.setIndicatorExpanded(indicator, false);
    headerDom.content.style.height = "20px";
    motion.setRows(expanded, collapsed, new Set([body.id]), false);
  });
  await act(() => vi.advanceTimersByTimeAsync(400));
  expect(heightsAtExit).toEqual([[20, 0]]);
  expect(angle()).toBe(0);
  await act(() => {
    motion.capture(header.id);
    motion.setIndicatorExpanded(indicator, true);
    data = expanded;
    motion.setRows(data, data, new Set(), false);
  });
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(angle()).toBe(0);
  bodyDom = makeRow(320);
  await act(() => {
    detachBody = motion.register(body.id, bodyDom.element, bodyDom.content);
  });
  cleanup.defer(() => detachBody());
  expect(bodyDom.element.style.height).toBe("0px");
  await act(() => vi.advanceTimersByTimeAsync(80));
  expect(bodyDom.element.offsetHeight).toBeGreaterThan(0);
  expect(bodyDom.element.offsetHeight).toBeLessThan(320);
  expect(Math.abs(bodyDom.element.offsetHeight / 320 - angle() / 90)).toBeLessThan(0.01);
  const partialHeight = bodyDom.element.offsetHeight;
  const partialAngle = angle();
  await act(() => {
    motion.capture(header.id);
    motion.setIndicatorExpanded(indicator, false);
    motion.setRows(expanded, collapsed, new Set([body.id]), false);
  });
  expect(bodyDom.element.offsetHeight).toBe(partialHeight);
  expect(angle()).toBe(partialAngle);
  await act(() => vi.advanceTimersByTimeAsync(64));
  expect(bodyDom.element.offsetHeight).toBeLessThan(partialHeight);
  expect(angle()).toBeLessThan(partialAngle);
  await act(() => vi.advanceTimersByTimeAsync(300));
  expect(bodyDom.element.isConnected).toBe(false);
  expect(angle()).toBe(0);
  // A thread opening replaces rows without motion; a row it removed opens again from nothing.
  animating = false;
  bodyDom = makeRow(320);
  await act(() => {
    data = expanded;
    motion.setRows(data, data, new Set(), false);
    detachBody = motion.register(body.id, bodyDom.element, bodyDom.content);
  });
  await act(() => {
    detachBody();
    bodyDom.element.remove();
    data = collapsed;
    motion.setRows(data, data, new Set(), false);
  });
  animating = true;
  await act(() => {
    motion.capture(header.id);
    data = expanded;
    motion.setRows(data, data, new Set(), false);
  });
  bodyDom = makeRow(320);
  await act(() => {
    detachBody = motion.register(body.id, bodyDom.element, bodyDom.content);
  });
  expect(bodyDom.element.style.height).toBe("0px");
});

it("closes a shrinking row's trailing space, and unrolls a group's entry from its header", async () => {
  let rows: MessagesTimelineRow[] = [
    {
      kind: "work-toggle",
      id: "row",
      groupId: "group",
      summary: "Ran 1 command",
      summaryKind: "command",
      hiddenCount: 1,
      hasFailure: false,
      expanded: false,
      createdAt: "2026-11-10T00:00:00Z",
    },
  ];
  await using cleanup = new AsyncDisposableStack();
  const { motion, sizes, makeRow } = await mountLayout(cleanup, { rows: () => rows });
  sizes.set("row", 120);
  const { element, content } = makeRow(120);
  cleanup.defer(motion.register("row", element, content));
  await act(() => motion.setRows(rows, rows, new Set(), false));
  await act(() => {
    motion.capture("row");
    content.style.height = "40px";
    motion.layoutChanged();
  });
  await act(() => vi.advanceTimersByTimeAsync(60));
  expect(element.offsetHeight).toBeGreaterThan(40);
  expect(element.offsetHeight).toBeLessThan(120);
  expect(element.style.maskImage).toBe("");
  await act(() => vi.advanceTimersByTimeAsync(400));
  expect(element.style.height).toBe("");
  expect(sizes.get("row")).toBe(40);

  await act(() => {
    motion.capture("row");
    content.style.height = "120px";
    motion.layoutChanged();
  });
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(sizes.get("row")).toBe(120);
  const reply = makeRow(160);
  await act(() => {
    motion.capture("row");
    content.style.height = "40px";
    cleanup.defer(motion.register("reply", reply.element, reply.content));
    rows = [...rows, { kind: "working", id: "reply", createdAt: null }];
    motion.setRows(rows, rows, new Set(), false);
  });
  await act(() => vi.advanceTimersByTimeAsync(60));
  expect(element.offsetHeight).toBeGreaterThan(40);
  expect(element.offsetHeight).toBeLessThan(120);
  await act(() => vi.advanceTimersByTimeAsync(500));

  await act(() => {
    motion.capture("row");
    content.style.height = "120px";
    motion.layoutChanged();
  });
  await act(() => vi.advanceTimersByTimeAsync(500));
  const entry = makeRow(160);
  await act(() => {
    cleanup.defer(motion.register("entry", entry.element, entry.content));
    rows = [
      rows[0]!,
      {
        kind: "work",
        id: "entry",
        groupId: "group",
        groupedEntries: [],
        isExpandedToolGroup: true,
        createdAt: "2026-11-10T00:00:00Z",
      },
      ...rows.slice(1),
    ];
    motion.setRows(rows, rows, new Set(), false);
  });
  await act(() => vi.advanceTimersByTimeAsync(60));
  // It shows its bottom part first, as if coming out from under the header.
  const shown = entry.element.offsetHeight;
  expect(shown).toBeGreaterThan(0);
  expect(shown).toBeLessThan(160);
  expect(entry.content.style.translate).toBe(`0px ${shown - 160}px`);
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(entry.element.style.height).toBe("");
  expect(entry.content.style.translate).toBe("");
});

it("rolls out only the first screen of a run taller than the view", async () => {
  let rows: MessagesTimelineRow[] = [{ kind: "working", id: "header", createdAt: null }];
  await using cleanup = new AsyncDisposableStack();
  const { motion, sizes, makeRow } = await mountLayout(cleanup, {
    rows: () => rows,
    viewportStyle: { height: 200, overflow: "auto" },
  });
  sizes.set("header", 40);
  const header = makeRow(40);
  cleanup.defer(motion.register("header", header.element, header.content));
  await act(() => motion.setRows(rows, rows, new Set(), false));
  const long = makeRow(600);
  await act(() => {
    cleanup.defer(motion.register("long", long.element, long.content));
    rows = [...rows, { kind: "working", id: "long", createdAt: null }];
    motion.setRows(rows, rows, new Set(), false);
  });
  await act(() => vi.advanceTimersByTimeAsync(60));
  const shown = long.element.offsetHeight;
  expect(shown).toBeGreaterThan(0);
  expect(shown).toBeLessThan(200);
  expect(long.content.style.translate).toBe(`0px ${shown - 200}px`);
  // Measurements elsewhere leave the roll on its course.
  for (let frame = 0; frame < 4; frame += 1) {
    await act(() => motion.setRows(rows, rows, new Set(), false));
    await act(() => vi.advanceTimersByTimeAsync(16));
  }
  const opened = long.element.offsetHeight;
  expect(opened).toBeGreaterThan(shown + 20);
  expect(long.content.style.translate).toBe(`0px ${opened - 200}px`);
  // Reversed, it rolls back from what shows.
  await act(() => motion.setRows(rows, rows.slice(0, 1), new Set(["long"]), false));
  await act(() => vi.advanceTimersByTimeAsync(30));
  const closing = long.element.offsetHeight;
  expect(closing).toBeGreaterThan(0);
  expect(closing).toBeLessThan(opened);
  expect(long.content.style.translate).toBe(`0px ${closing - 200}px`);
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(long.element.style.height).toBe("");
  expect(long.content.style.translate).toBe("");
});

it("keeps a disclosure closed before its row grew from rolling open", async () => {
  const rows: MessagesTimelineRow[] = [
    {
      kind: "work",
      id: "row",
      groupId: "group",
      groupedEntries: [],
      isExpandedToolGroup: true,
      createdAt: "2026-11-10T00:00:00Z",
    },
  ];
  await using cleanup = new AsyncDisposableStack();
  const { motion, sizes, makeRow } = await mountLayout(cleanup, { rows: () => rows });
  sizes.set("row", 30);
  const header = document.createElement("div");
  header.style.height = "30px";
  const row = makeRow(header);
  cleanup.defer(motion.register("row", row.element, row.content));
  await act(() => motion.setRows(rows, rows, new Set(), false));
  const root = document.createElement("div");
  const body = document.createElement("div");
  body.style.height = "63px";
  root.append(body);
  await act(() => {
    motion.capture("row");
    row.content.append(root);
    motion.openDisclosure("row", root);
  });
  await act(() => {
    root.dataset.motionClosing = "";
    body.dataset.motionClosingBody = "";
    motion.capture("row");
    cleanup.defer(motion.afterSettled(() => root.remove()));
  });
  await act(() => vi.advanceTimersByTimeAsync(100));
  expect(row.element.offsetHeight).toBe(30);
  await act(() => vi.advanceTimersByTimeAsync(400));
  expect(sizes.get("row")).toBe(30);
});

it("preserves input and reply geometry while surrounding process rows close", async () => {
  const rows: MessagesTimelineRow[] = ["first", "input", "last", "reply"].map((id) => ({
    kind: "working",
    id,
    createdAt: null,
  }));
  let data = rows;
  const collapsed = rows.filter((row) => row.id === "input" || row.id === "reply");
  let finalGeometry:
    | { inputTop: number; inputHeight: number; replyTop: number; replyHeight: number }
    | undefined;
  await using cleanup = new AsyncDisposableStack();
  const { viewport, motion, sizes, makeRow } = await mountLayout(cleanup, {
    rows: () => data,
    onExited: () => {
      const top = viewport.getBoundingClientRect().top;
      finalGeometry = {
        inputTop: input.element.getBoundingClientRect().top - top,
        inputHeight: input.element.offsetHeight,
        replyTop: reply.element.getBoundingClientRect().top - top,
        replyHeight: reply.element.offsetHeight,
      };
      first.element.remove();
      last.element.remove();
      data = collapsed;
      motion.setRows(data, data, new Set(), false);
    },
  });
  const addRow = (id: string, height: number) => {
    sizes.set(id, height);
    return { id, ...makeRow(height) };
  };
  const first = addRow("first", 100);
  const input = addRow("input", 40);
  const last = addRow("last", 200);
  const reply = addRow("reply", 800);
  for (const row of [first, input, last, reply])
    cleanup.defer(motion.register(row.id, row.element, row.content));
  await act(() => motion.setRows(rows, rows, new Set(), false));
  await act(() => {
    motion.capture(first.id);
    reply.content.style.height = "810px";
    motion.setRows(rows, collapsed, new Set([first.id, last.id]), false);
  });
  await act(() => vi.advanceTimersByTimeAsync(80));
  expect(input.element.offsetHeight).toBe(40);
  expect(input.element.style.maskImage).toBe("");
  await act(() => vi.advanceTimersByTimeAsync(400));
  expect(finalGeometry).toEqual({ inputTop: 0, inputHeight: 40, replyTop: 40, replyHeight: 810 });
});

it("opens and closes rows on both sides of a row that keeps its height together", async () => {
  const row = (id: string): MessagesTimelineRow => ({ kind: "working", id, createdAt: null });
  const [fold, before, render, after, reply] = ["fold", "before", "render", "after", "reply"].map(
    row,
  ) as [
    MessagesTimelineRow,
    MessagesTimelineRow,
    MessagesTimelineRow,
    MessagesTimelineRow,
    MessagesTimelineRow,
  ];
  const collapsed = [fold, render, reply];
  const expanded = [fold, before, render, after, reply];
  let data = collapsed;
  await using cleanup = new AsyncDisposableStack();
  const { motion, sizes, makeRow } = await mountLayout(cleanup, {
    rows: () => data,
    onExited: () => {
      data = collapsed;
      motion.setRows(data, data, new Set(), false);
    },
  });
  const heights = { fold: 24, before: 100, render: 300, after: 200, reply: 50 };
  const dom = new Map<string, ReturnType<typeof makeRow>>();
  const mount = (id: keyof typeof heights) => {
    const created = makeRow(heights[id]);
    dom.set(id, created);
    cleanup.defer(motion.register(id, created.element, created.content));
  };
  for (const id of ["fold", "render", "reply"] as const) {
    sizes.set(id, heights[id]);
    mount(id);
  }
  await act(() => motion.setRows(data, data, new Set(), false));
  const height = (id: string) => dom.get(id)!.element.offsetHeight;
  const expectTogether = () => {
    expect(height("render")).toBe(300);
    expect(height("before")).toBeGreaterThan(0);
    expect(height("before")).toBeLessThan(100);
    expect(Math.abs(height("before") / 100 - height("after") / 200)).toBeLessThan(0.02);
  };

  await act(() => {
    motion.capture(fold.id);
    data = expanded;
    motion.setRows(data, data, new Set(), false);
  });
  await act(() => {
    mount("before");
    mount("after");
  });
  await act(() => vi.advanceTimersByTimeAsync(60));
  expectTogether();
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect([height("before"), height("render"), height("after")]).toEqual([100, 300, 200]);

  await act(() => {
    motion.capture(fold.id);
    motion.setRows(expanded, collapsed, new Set([before.id, after.id]), false);
  });
  await act(() => vi.advanceTimersByTimeAsync(60));
  expectTogether();
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(data).toBe(collapsed);
});

it("moves short motion without resizing the list on each frame, and reports rows where they show", async () => {
  const rows: MessagesTimelineRow[] = ["reply", "following"].map((id) => ({
    kind: "working",
    id,
    createdAt: null,
  }));
  await using cleanup = new AsyncDisposableStack();
  const { viewport, motion, list, sizes, makeRow } = await mountLayout(cleanup, {
    rows: () => rows,
  });
  sizes.set("reply", 40).set("following", 60);
  const reply = makeRow(40);
  const following = makeRow(60);
  cleanup.defer(motion.register("reply", reply.element, reply.content));
  cleanup.defer(motion.register("following", following.element, following.content));
  await act(() => motion.setRows(rows, rows, new Set(), false));
  const followingTop = () =>
    following.element.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
  for (const [from, to] of [
    [40, 120],
    [120, 40],
  ] as const) {
    await act(() => {
      motion.capture("reply");
      reply.content.style.height = `${to}px`;
      motion.layoutChanged();
    });
    expect(followingTop()).toBe(from);
    list.setItemSize.mockClear();
    for (let frame = 0; frame < 4; frame += 1) {
      await act(() => vi.advanceTimersByTimeAsync(32));
      const top = followingTop();
      expect(top).toBeGreaterThan(40);
      expect(top).toBeLessThan(120);
      expect(list.getState().sizeAtIndex(0)).toBe(top);
      expect(list.getState().positionAtIndex(1)).toBe(top);
      expect(list.getState().contentLength).toBe(top + 60);
      expect(viewport.firstElementChild!.getBoundingClientRect().height).toBe(top + 60);
    }
    expect(list.setItemSize).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(followingTop()).toBe(to);
    expect(sizes.get("reply")).toBe(to);
  }
});

it("rolls a short row over the final layout, and goes on from what shows when interrupted", async () => {
  const [header, tool, below] = ["header", "tool", "below"].map((id) => ({
    kind: "working" as const,
    id,
    createdAt: null,
  }));
  let rows: MessagesTimelineRow[] = [header!];
  let following = true;
  await using cleanup = new AsyncDisposableStack();
  const { viewport, motion, sizes, makeRow, navigate } = await mountLayout(cleanup, {
    rows: () => rows,
    viewportStyle: { height: 200, overflow: "auto" },
    layoutChanged: (node) => {
      if (following) queueMicrotask(() => node.scrollTo({ top: node.scrollHeight }));
    },
  });
  sizes.set("header", 300);
  const first = makeRow(300);
  cleanup.defer(motion.register("header", first.element, first.content));
  await act(() => motion.setRows(rows, rows, new Set(), false));
  viewport.scrollTop = viewport.scrollHeight;
  const top = () => first.element.getBoundingClientRect().top;
  const start = top();
  rows = [...rows, tool!];
  const second = makeRow(60);
  await act(() => {
    motion.setRows(rows, rows, new Set(), false);
    cleanup.defer(motion.register("tool", second.element, second.content));
  });
  const playing = viewport.getAnimations({ subtree: true });
  expect(playing.length).toBeGreaterThan(0);
  expect(sizes.get("tool")).toBe(60);
  expect(top()).toBe(start);
  for (const animation of playing) {
    animation.pause();
    animation.currentTime = 40;
  }
  const shown = top();
  expect(shown).toBeLessThan(start);
  expect(shown).toBeGreaterThan(start - 60);
  following = false;
  navigate({ source: "wheel", direction: "up" });
  expect(Math.abs(top() - shown)).toBeLessThanOrEqual(1);
  expect(viewport.getAnimations({ subtree: true })).toHaveLength(0);
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(Math.abs(top() - shown)).toBeLessThanOrEqual(1);
  expect(viewport.scrollHeight).toBe(360);

  // A row that mounts meanwhile ends the move, and the layout keeps its height.
  rows = [...rows, below!];
  const last = makeRow(60);
  await act(() => {
    motion.setRows(rows, rows, new Set(), false);
    cleanup.defer(motion.register("below", last.element, last.content));
  });
  expect(viewport.getAnimations({ subtree: true }).length).toBeGreaterThan(0);
  const other = makeRow(0);
  motion.register("other", other.element, other.content)();
  expect(viewport.getAnimations({ subtree: true })).toHaveLength(0);
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(viewport.scrollHeight).toBe(420);
  expect(last.element.getBoundingClientRect().height).toBe(60);
});

it("replaces a run of rows in place, the old ones rolling up as the new ones roll out", async () => {
  const row = (id: string): MessagesTimelineRow => ({ kind: "working", id, createdAt: null });
  const [header, first, second, third, fourth] = ["header", "e1", "e2", "e3", "e4"].map(row) as [
    MessagesTimelineRow,
    MessagesTimelineRow,
    MessagesTimelineRow,
    MessagesTimelineRow,
    MessagesTimelineRow,
  ];
  let data = [header, first, second];
  await using cleanup = new AsyncDisposableStack();
  const { motion, sizes, makeRow } = await mountLayout(cleanup, { rows: () => data });
  const dom = new Map<string, ReturnType<typeof makeRow>>();
  const mount = (id: string, height: number) => {
    const created = makeRow(height);
    dom.set(id, created);
    cleanup.defer(motion.register(id, created.element, created.content));
  };
  for (const [id, height] of [
    ["header", 24],
    ["e1", 40],
    ["e2", 40],
  ] as const) {
    sizes.set(id, height);
    mount(id, height);
  }
  await act(() => motion.setRows(data, data, new Set(), false));
  // New rows mount before the list reports them, as list rows do.
  await act(() => {
    mount("e3", 40);
    mount("e4", 40);
    data = [header, first, second, third, fourth];
    motion.setRows(data, [header, third, fourth], new Set([first.id, second.id]), false);
  });
  await act(() => vi.advanceTimersByTimeAsync(60));
  const height = (id: string) => dom.get(id)!.element.offsetHeight;
  const translate = (id: string) => dom.get(id)!.content.style.translate;
  expect(height("e1")).toBeLessThan(40);
  expect(height("e4")).toBeGreaterThan(0);
  expect(height("e4")).toBeLessThan(40);
  expect(height("e1") + height("e2") + height("e3") + height("e4")).toBeCloseTo(80, -1);
  expect(translate("e1")).toBe(`0px ${height("e1") - 40}px`);
  expect(translate("e4")).toBe(`0px ${height("e4") - 40}px`);
  // A row arriving midway leaves the ones still rolling on their course.
  await act(() => {
    mount("e5", 40);
    data = [...data, row("e5")];
    motion.setRows(data, [header, third, fourth, row("e5")], new Set([first.id, second.id]), false);
  });
  await act(() => vi.advanceTimersByTimeAsync(16));
  expect(height("e4")).toBeLessThan(40);
  expect(translate("e4")).toBe(`0px ${height("e4") - 40}px`);
});

it("moves a toggled window and its row together", async () => {
  const rows: MessagesTimelineRow[] = [{ kind: "working", id: "entry", createdAt: null }];
  await using cleanup = new AsyncDisposableStack();
  const style = document.createElement("style");
  style.textContent = `.timeline-window { overflow: hidden; line-height: 10px; }
    .timeline-window[data-window-open="false"] { max-height: 20px; }`;
  document.head.append(style);
  cleanup.defer(() => style.remove());
  const { motion, sizes, makeRow } = await mountLayout(cleanup, { rows: () => rows });
  const body = document.createElement("div");
  const view = document.createElement("div");
  view.className = "timeline-window";
  Object.assign(view.dataset, {
    motionWindow: "",
    windowOpen: "false",
    windowOver: "",
    windowLines: "2",
  });
  const text = document.createElement("div");
  text.dataset.windowContent = "";
  text.style.height = "100px";
  view.append(text);
  const below = document.createElement("div");
  below.style.height = "30px";
  body.append(view, below);
  const entry = makeRow(body);
  entry.element.dataset.timelineMotionRow = "entry";
  sizes.set("entry", 50);
  cleanup.defer(motion.register("entry", entry.element, entry.content));
  await act(() => motion.setRows(rows, rows, new Set(), false));
  const toggle = async (open: boolean) => {
    await act(() => {
      motion.toggleWindow("entry", view);
      view.dataset.windowOpen = String(open);
    });
    await act(() => vi.advanceTimersByTimeAsync(60));
    expect(view.offsetHeight).toBeGreaterThan(20);
    expect(view.offsetHeight).toBeLessThan(100);
    expect(Math.abs(entry.element.offsetHeight - view.offsetHeight - 30)).toBeLessThanOrEqual(1);
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(view.style.height).toBe("");
  };
  await toggle(true);
  expect(sizes.get("entry")).toBe(130);
  await toggle(false);
  expect(sizes.get("entry")).toBe(50);
});

it("preserves a closing group's trailing space through cleanup", async () => {
  const header: MessagesTimelineRow = {
    kind: "work-toggle",
    id: "header",
    groupId: "group",
    summary: "Ran 1 command",
    summaryKind: "command",
    hiddenCount: 1,
    hasFailure: false,
    expanded: false,
    createdAt: "2026-11-10T00:00:00Z",
  };
  const body: MessagesTimelineRow = { kind: "working", id: "body", createdAt: null };
  const expanded = [header, body];
  const collapsed = [header];
  let data = expanded;
  let beforeCleanup: number | undefined;
  let heightAfterRemoval: number | undefined;
  let detachBody = () => {};
  await using cleanup = new AsyncDisposableStack();
  const { viewport, motion, sizes, makeRow } = await mountLayout(cleanup, {
    rows: () => data,
    onExited: () => {
      beforeCleanup = followingTop();
      detachBody();
      bodyDom.element.remove();
      data = collapsed;
      heightAfterRemoval = data.reduce((total, row) => total + (sizes.get(row.id) ?? 0), 0);
      motion.setRows(data, data, new Set(), false);
    },
  });
  sizes.set(header.id, 24).set(body.id, 120);
  const headDom = makeRow(24);
  const bodyDom = makeRow(120);
  const following = document.createElement("p");
  following.textContent = "Following reply";
  following.style.margin = "0";
  viewport.append(following);
  const followingTop = () =>
    following.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
  cleanup.defer(motion.register(header.id, headDom.element, headDom.content));
  detachBody = motion.register(body.id, bodyDom.element, bodyDom.content);
  cleanup.defer(() => detachBody());
  await act(() => motion.setRows(expanded, expanded, new Set(), false));
  const bodyTop = bodyDom.content.getBoundingClientRect().top;
  await act(() => {
    motion.capture(header.id);
    headDom.content.style.height = "32px";
    motion.setRows(expanded, collapsed, new Set([body.id]), false);
  });
  await act(() => vi.advanceTimersByTimeAsync(80));
  // The body rolls up under its header.
  expect(bodyDom.content.getBoundingClientRect().top).toBeLessThan(bodyTop);
  expect(followingTop()).toBeGreaterThanOrEqual(32);
  const reversingTop = followingTop();
  await act(() => {
    motion.capture(header.id);
    headDom.content.style.height = "24px";
    motion.setRows(expanded, expanded, new Set(), false);
  });
  expect(followingTop()).toBe(reversingTop);
  await act(() => vi.advanceTimersByTimeAsync(400));
  expect(followingTop()).toBe(144);
  await act(() => {
    motion.capture(header.id);
    headDom.content.style.height = "32px";
    motion.setRows(expanded, collapsed, new Set([body.id]), false);
  });
  await act(() => vi.advanceTimersByTimeAsync(400));
  expect(beforeCleanup).toBe(32);
  expect(heightAfterRemoval).toBe(32);
  expect(followingTop()).toBe(32);
});

it("skips an opening's parts out of view, scrolling past a skipped top only while most of the view is below it", async () => {
  const rows: MessagesTimelineRow[] = [
    { kind: "working", id: "above", createdAt: null },
    {
      kind: "work",
      id: "entry",
      groupId: "group",
      groupedEntries: [],
      isExpandedToolGroup: true,
      createdAt: "2026-11-10T00:00:00Z",
    },
    { kind: "working", id: "below", createdAt: null },
  ];
  await using cleanup = new AsyncDisposableStack();
  const { viewport, motion, sizes, makeRow } = await mountLayout(cleanup, {
    rows: () => rows,
    viewportStyle: { height: 300, overflow: "auto" },
  });
  const block = (height: number) => {
    const element = document.createElement("div");
    element.style.height = `${height}px`;
    return element;
  };
  const dom = new Map([
    ["above", makeRow(block(1000))],
    ["entry", makeRow(block(20))],
    ["below", makeRow(block(1000))],
  ]);
  const entry = dom.get("entry")!;
  const body = block(600);
  for (const [id, row] of dom) {
    sizes.set(id, row.content.offsetHeight);
    cleanup.defer(motion.register(id, row.element, row.content));
  }
  await act(() => motion.setRows(rows, rows, new Set(), false));
  // Opens with the body's first 400px skipped, as if scrolled past by the time it has opened.
  const open = async (scrollTop: number, above = 400, below = 0) => {
    viewport.scrollTop = scrollTop;
    await act(() => {
      motion.capture("entry");
      entry.content.append(body);
      motion.layoutChanged();
    });
    motion.trimOpening("entry", above, below, body);
  };
  const close = async () => {
    await act(() => {
      motion.capture("entry");
      body.remove();
      motion.layoutChanged();
    });
    await act(() => vi.advanceTimersByTimeAsync(500));
  };

  await open(1000);
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(viewport.scrollTop).toBe(1400);
  await close();

  // The body's top is in the lower half, so scrolling would move what is above it.
  await open(770);
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(viewport.scrollTop).toBe(770);
  await close();

  // The body's last 400px end out of view, so they appear at cleanup without a scroll.
  await open(1000, 0, 400);
  await act(() => vi.advanceTimersByTimeAsync(60));
  expect(entry.element.offsetHeight).toBeGreaterThan(20);
  expect(entry.element.offsetHeight).toBeLessThan(220);
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(entry.element.offsetHeight).toBe(620);
  expect(body.style.translate).toBe("");
  expect(viewport.scrollTop).toBe(1000);
  await close();

  // Closed midway, it ends at its collapsed height with nothing to add back.
  await open(1000);
  await act(() => vi.advanceTimersByTimeAsync(60));
  let settledHeight: number | undefined;
  await act(() => {
    motion.capture("entry");
    body.dataset.motionClosingBody = "";
    motion.afterSettled(() => {
      settledHeight = entry.element.offsetHeight;
      body.remove();
    });
    motion.layoutChanged();
  });
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(settledHeight).toBe(20);
  expect(viewport.scrollTop).toBe(1000);
});
