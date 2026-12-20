import type { LegendListRef } from "@legendapp/list/react";
import { flushSync } from "react-dom";
import { observeResize } from "~/lib/observeResize";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";
import {
  easeOut,
  FEATHER_PX,
  framesOf,
  glideRows,
  hasPinnedHeader,
  pixelOf,
  scrollsAway,
  SHORT_TRAVEL,
  stopFollow,
  type GlideFrame,
  type GlideRow,
} from "./timelineGlide.fork";
import type { TimelineViewport } from "./timelineViewport";

type LayoutList = {
  getState: () => Pick<
    ReturnType<LegendListRef["getState"]>,
    | "contentLength"
    | "endBuffered"
    | "indexByKey"
    | "positionAtIndex"
    | "positionByKey"
    | "sizeAtIndex"
    | "startBuffered"
  >;
  setItemSize: LegendListRef["setItemSize"];
};
type LayoutViewport = Pick<TimelineViewport, "scrollNode" | "layoutChanged" | "subscribe">;
type MountedRow = { element: HTMLElement; content: HTMLElement; shift: number };
type Indicator = { element: SVGSVGElement; angle: number; target: number };
type Slide = { id: string; height: number };
type WindowFrame = { height: number; fade: number };
/**
 * Rows that open or close together, sharing one height. A run of rows arriving or leaving whole
 * rolls: it fills from the bottom, so it unrolls from under the row above it and rolls back.
 */
type Segment = { from: number; to: number; ids: string[]; rolled: boolean };
type Region = {
  keys: string[];
  natural: Map<string, number>;
  survivors: Map<string, { from: number; to: number; heldTo: number }>;
  spaces: Map<string, { from: number; to: number }>;
  slides: Map<HTMLElement, Slide & { from: number; to: number }>;
  windows: Map<HTMLElement, { from: WindowFrame; to: WindowFrame }>;
  slideOffsets: Map<string, number>;
  collapsed: Map<string, number>;
  segments: Segment[];
  segmentOf: Map<string, number>;
  indicators: { indicator: Indicator; from: number; to: number }[];
  duration: number;
  startedAt: number | null;
};

// Content that waits for the motion starts this long after it settles, as a step of its own.
const SETTLE_BEAT_MS = 150;
// A row that changes height without rolling glides only while it hides less than a line, which
// needs no fade.
const UNFADED_PX = 12;
// The list's `estimatedItemSize`, for a row neither mounted nor measured.
const ESTIMATED_ROW_HEIGHT = 90;

function bodyHeight(content: HTMLElement, selector: string) {
  return [...content.querySelectorAll<HTMLElement>(selector)].reduce((height, body) => {
    const parent = body.parentElement?.closest(selector);
    return parent && content.contains(parent) ? height : height + body.offsetHeight;
  }, 0);
}

export function createTimelineLayout({
  animate,
  onExited,
  onPins,
}: {
  animate: () => boolean;
  onExited: (ids: ReadonlySet<string>) => void;
  onPins: (ids: ReadonlySet<string>) => void;
}) {
  const mounted = new Map<string, MountedRow>();
  const heights = new Map<string, number>();
  // The size the list keeps for an animating row, at least its height on every frame, so frames
  // commit nothing. What is below it moves up over the rest.
  const boxes = new Map<string, number>();
  const measuredHeights = new Map<string, number>();
  const spaces = new Map<string, number>();
  const slides = new Map<HTMLElement, Slide & { offset: number }>();
  // Disclosures opened since the last reconcile, already hidden, waiting to roll out.
  const opened = new Set<HTMLElement>();
  const windows = new Map<HTMLElement, WindowFrame>();
  const settled = new Set<() => void>();
  const settleListeners = new Set<() => void>();
  // Parts of a row the animation skips. Content shifts up by the part above; cleanup adds an
  // opening's part above back, scrolling past it when most of the view is below it.
  const trims = new Map<
    string,
    { element: HTMLElement; cut: number; above: number; opening: boolean }
  >();
  // Parts of rows a run taller than the view leaves out of its roll. They hold until cleanup, so
  // a re-plan or a reversal continues from what shows.
  const caps = new Map<string, number>();
  const controlled = new Set<string>();
  const indicators = new Map<SVGSVGElement, Indicator>();
  let display: readonly MessagesTimelineRow[] = [];
  let desired: readonly MessagesTimelineRow[] = [];
  let desiredIds: ReadonlySet<string> = new Set();
  let entering: ReadonlySet<string> = new Set();
  let preparing: ReadonlySet<string> | null = null;
  let exits: ReadonlySet<string> = new Set();
  let viewport: LayoutViewport | null = null;
  let list: LayoutList | null = null;
  let readList: LayoutList["getState"] | null = null;
  let before: Map<string, number> | null = null;
  let region: Region | null = null;
  let frame: number | null = null;
  // Every row's, as last measured.
  let width: number | undefined;
  let glide: { elapsed: () => number; end: () => void } | null = null;
  let queued = false;
  let finishing = false;
  let initialized = false;
  let naturalDirty = true;
  let indicatorDirty = false;
  let settling = false;
  let beat: ReturnType<typeof setTimeout> | null = null;

  const publishSettling = (next: boolean) => {
    if (beat !== null) clearTimeout(beat);
    beat = null;
    if (settling === next) return;
    settling = next;
    for (const listener of settleListeners) listener();
  };
  const publishAnimating = () => {
    if (region !== null || !settling || !animate()) return publishSettling(region !== null);
    beat ??= setTimeout(() => publishSettling(false), SETTLE_BEAT_MS);
  };
  const durationOf = (job: Pick<Region, "segments" | "survivors">) =>
    250 +
    Math.min(
      100,
      Math.max(
        0,
        ...job.segments.map((segment) => Math.abs(segment.to - segment.from)),
        ...[...job.survivors.values()].map((survivor) => Math.abs(survivor.to - survivor.from)),
      ) / 5,
    );
  const shift = (element: HTMLElement, above: number) => {
    element.style.translate = above > 0 ? `0 ${-above}px` : "";
    element.style.clipPath = above > 0 ? `inset(${above}px 0 0 0)` : "";
  };
  const clearTrims = () => {
    for (const { element } of trims.values()) shift(element, 0);
    trims.clear();
  };
  const rolled = new Set<string>();
  const writeRoll = (id: string, hidden: number) => {
    const content = mounted.get(id)?.content;
    if (!content || (hidden < 0.5 && !rolled.has(id))) return;
    content.style.translate = hidden >= 0.5 ? `0 ${-hidden}px` : "";
    if (hidden >= 0.5) rolled.add(id);
    else rolled.delete(id);
  };
  const clearRolls = () => {
    for (const id of rolled) {
      const content = mounted.get(id)?.content;
      if (content) content.style.translate = "";
    }
    rolled.clear();
  };

  const progressOf = (job: Region, now: number) => {
    const elapsed = glide ? glide.elapsed() : now - (job.startedAt ?? now);
    return animate() ? easeOut(Math.min(1, elapsed / job.duration)) : 1;
  };
  /** How `job`'s rows show at `progress`, in steps of `unit` pixels. */
  const shapesOf = (job: Region, progress: number, unit = 1) => {
    const round = (value: number) => Math.round(value / unit) * unit;
    const contents = new Map<string, number>();
    for (const segment of job.segments) {
      let budget = Math.max(0, segment.from + (segment.to - segment.from) * progress);
      for (const id of segment.rolled ? segment.ids.toReversed() : segment.ids) {
        const height = Math.min(job.natural.get(id) ?? 0, budget);
        contents.set(id, height);
        budget -= height;
      }
    }
    return new Map(
      job.keys.map((id) => {
        const survivor = job.survivors.get(id);
        const content = survivor
          ? survivor.from + (survivor.heldTo - survivor.from) * progress
          : (contents.get(id) ?? 0);
        const space = job.spaces.get(id);
        const blank = space ? space.from + (space.to - space.from) * progress : 0;
        const height = Math.max(0, round(content + blank));
        return [id, { height, blank: Math.max(0, Math.min(height, round(blank))) }];
      }),
    );
  };
  const isRolled = (job: Region, id: string) =>
    job.segments[job.segmentOf.get(id) ?? -1]?.rolled === true;
  const featherOf = (id: string, visible: number) => {
    const collapsed = region?.collapsed.get(id);
    if (collapsed === undefined) return 0;
    const hidden =
      (region?.natural.get(id) ?? visible) - (region?.slideOffsets.get(id) ?? 0) - visible;
    return Math.max(0, Math.min(FEATHER_PX, visible - collapsed, hidden));
  };
  /** The heights rows show now; a glide has already given `heights` their final values. */
  const shownHeights = () => {
    const shown = new Map(heights);
    if (glide && region)
      for (const [id, { height }] of shapesOf(region, progressOf(region, performance.now())))
        shown.set(id, height);
    return shown;
  };
  const capture = (id?: string) => {
    if (!finishing && !before && initialized) before = shownHeights();
    const row = id ? mounted.get(id) : undefined;
    // A gliding row already keeps its height in the layout.
    if (!id || !row || finishing || !animate() || (glide && region?.keys.includes(id))) return;
    writeHeight(id, heights.get(id) ?? row.content.offsetHeight);
  };
  /** How far up what follows `index` shows from where the list places it. */
  const shiftAt = (index: number, indexByKey: (id: string) => number | undefined) => {
    let shift = 0;
    for (const [id, box] of boxes) {
      const at = indexByKey(id);
      if (at !== undefined && at < index) shift += (heights.get(id) ?? box) - box;
    }
    return shift;
  };
  /** The list's state with rows where they show, for what reads the list while rows animate. */
  const shownState = <State extends ReturnType<LayoutList["getState"]>>(state: State): State => {
    if (boxes.size === 0) return state;
    const { contentLength, indexByKey, positionAtIndex, positionByKey, sizeAtIndex } = state;
    const shown = new Map(
      [...boxes.keys()].flatMap((id) => {
        const index = indexByKey(id);
        return index === undefined ? [] : [[index, heights.get(id)] as const];
      }),
    );
    const shifted = (position: number | undefined, index: number | undefined) =>
      position === undefined || index === undefined
        ? position
        : position + shiftAt(index, indexByKey);
    return Object.assign(state, {
      contentLength: contentLength + shiftAt(Infinity, indexByKey),
      positionAtIndex: (index: number) => shifted(positionAtIndex(index), index),
      positionByKey: (id: string) => shifted(positionByKey(id), indexByKey(id)),
      sizeAtIndex: (index: number) => shown.get(index) ?? sizeAtIndex(index),
    });
  };
  /** Moves rows and the end of the content to where they show, over properties React never sets. */
  const writeShifts = () => {
    if (!readList) return;
    const { indexByKey } = readList();
    let content: HTMLElement | null = null;
    for (const [id, row] of mounted) {
      const container = row.element.parentElement;
      const index = indexByKey(id);
      if (!container || index === undefined) continue;
      content ??= container.parentElement;
      const shift = shiftAt(index, indexByKey);
      if (row.shift === shift) continue;
      row.shift = shift;
      container.style.translate = shift === 0 ? "" : `0 ${shift}px`;
    }
    if (!content) return;
    const shift = shiftAt(Infinity, indexByKey);
    content.style.maxHeight =
      shift === 0 ? "" : `${Number.parseFloat(content.style.height) + shift}px`;
    content.style.overflowY = shift === 0 ? "" : "clip";
  };
  const writeSize = (id: string) => {
    const state = readList?.();
    const index = state?.indexByKey(id);
    const height = Math.max(heights.get(id) ?? 0, boxes.get(id) ?? 0);
    if (index === undefined || state?.sizeAtIndex(index) === height) return;
    list?.setItemSize(id, {
      height,
      width: (width ??= viewport?.scrollNode.clientWidth ?? 0),
    });
  };
  const writeHeight = (id: string, height: number, space = spaces.get(id) ?? 0) => {
    const row = mounted.get(id);
    const rounded = Math.max(0, Math.round(height));
    const blank = Math.max(0, Math.min(rounded, Math.round(space)));
    const visible = rounded - blank;
    if (blank > 0) spaces.set(id, blank);
    else spaces.delete(id);
    if (row) {
      const fromTop = region !== null && isRolled(region, id);
      const feather = featherOf(id, visible);
      row.element.style.maskImage =
        blank > 0
          ? `linear-gradient(to bottom, black ${visible - feather}px, transparent ${visible}px)`
          : feather > 0
            ? `linear-gradient(to ${fromTop ? "top" : "bottom"}, black calc(100% - ${feather}px), transparent)`
            : "";
    }
    const rest = (boxes.get(id) ?? 0) - rounded;
    const margin = rest > 0 ? `${rest}px` : "";
    if (
      heights.get(id) === rounded &&
      (!row ||
        (row.element.style.height === `${rounded}px` && row.element.style.marginBottom === margin))
    )
      return;
    heights.set(id, rounded);
    controlled.add(id);
    if (row) {
      row.element.style.height = `${rounded}px`;
      row.element.style.marginBottom = margin;
      row.element.style.overflow = "clip";
    }
    writeSize(id);
  };
  const writeAngle = (indicator: Indicator, angle: number) => {
    indicator.angle = angle;
    indicator.element.style.transform = `rotate(${angle}deg)`;
  };
  const settleIndicators = () => {
    for (const indicator of indicators.values()) writeAngle(indicator, indicator.target);
  };
  const releaseRow = (row: MountedRow) => {
    row.element.style.height = "";
    row.element.style.marginBottom = "";
    row.element.style.overflow = "";
    row.element.style.maskImage = "";
  };
  // A disclosure rolls: its hidden part goes up under what sits above it, and what follows moves
  // up with it. Adjacent ones hide from the top, so they roll as one strip.
  const writeSlides = (
    changes: Iterable<readonly [HTMLElement, (Slide & { offset: number }) | null]>,
  ) => {
    const parents = new Set<HTMLElement>();
    for (const [root, slide] of changes) {
      if (slide && slide.offset > 0) slides.set(root, slide);
      else {
        slides.delete(root);
        root.style.maskImage = "";
      }
      if (root.parentElement) parents.add(root.parentElement);
    }
    for (const parent of parents) {
      const children = [...parent.children].filter((child) => child instanceof HTMLElement);
      let above = 0;
      for (let index = 0; index < children.length;) {
        let hidden = 0;
        let end = index;
        for (; end < children.length && slides.has(children[end]!); end += 1)
          hidden += slides.get(children[end]!)!.offset;
        if (end === index) end += 1;
        for (; index < end; index += 1) {
          const child = children[index]!;
          const slide = slides.get(child);
          const own = slide ? Math.min(slide.height, hidden) : 0;
          hidden -= own;
          above += own;
          child.style.transform = above > 0 ? `translateY(${-above}px)` : "";
          if (!slide) continue;
          const feather = Math.max(0, Math.min(24, own, slide.height - own));
          child.style.maskImage =
            own > 0
              ? `linear-gradient(to bottom, transparent ${own}px, black ${own + feather}px)`
              : "";
        }
      }
      parent.style.clipPath = above > 0 ? `inset(0 0 ${above}px)` : "";
    }
  };
  const clearSlides = () => {
    writeSlides([...slides.keys()].map((root) => [root, null] as const));
  };
  // A window holds its height and fade inline while it animates; at rest its own styles apply.
  const writeWindow = (element: HTMLElement, frame: WindowFrame | null) => {
    if (frame) {
      element.style.height = `${frame.height}px`;
      element.style.maxHeight = "none";
      element.style.setProperty("--window-fade", String(frame.fade));
      element.dataset.windowAnimating = "";
      windows.set(element, frame);
      return;
    }
    element.style.removeProperty("height");
    element.style.removeProperty("max-height");
    element.style.removeProperty("--window-fade");
    delete element.dataset.windowAnimating;
    windows.delete(element);
  };
  const clearWindows = () => {
    for (const element of windows.keys()) writeWindow(element, null);
  };
  /** Where a window rests in its current state: cut to its line budget, or the whole content. */
  const windowTarget = (element: HTMLElement): WindowFrame => {
    const content = element.querySelector<HTMLElement>(":scope > [data-window-content]");
    const full = content?.offsetHeight ?? 0;
    if (element.dataset.windowOpen === "true" || element.dataset.windowOver === undefined)
      return { height: full, fade: 0 };
    const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight) || 0;
    return { height: Number(element.dataset.windowLines) * lineHeight, fade: 1 };
  };
  const windowGrowth = (content: HTMLElement) => {
    let growth = 0;
    for (const [element, frame] of windows)
      if (content.contains(element)) growth += windowTarget(element).height - frame.height;
    return growth;
  };
  const finish = () => {
    if (finishing) return;
    finishing = true;
    const scrollTop = viewport?.scrollNode.scrollTop;
    glide?.end();
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    clearSlides();
    clearWindows();
    clearRolls();
    if (region) {
      for (const [id, survivor] of region.survivors)
        if (survivor.to > survivor.heldTo) writeHeight(id, survivor.to);
      for (const id of region.spaces.keys()) {
        const blank = spaces.get(id) ?? 0;
        if (blank > 0) writeHeight(id, (heights.get(id) ?? 0) - blank, 0);
      }
    }
    region = null;
    before = null;
    settleIndicators();
    const departing = exits;
    const boxed = [...boxes.keys()];
    flushSync(() => {
      if (departing.size > 0) onExited(departing);
      for (const callback of settled) callback();
      settled.clear();
      onPins(new Set());
    });
    writeShifts();
    const rows = [...controlled].flatMap((id) => {
      const row = mounted.get(id);
      return row ? [{ id, row }] : [];
    });
    let skippedOpening = 0;
    for (const { element, above, opening } of trims.values()) {
      if (!opening || !viewport || !element.isConnected) continue;
      // The skipped part returns at the body's layout top; the scroll keeps the larger side still.
      const { top, bottom } = viewport.scrollNode.getBoundingClientRect();
      if (element.getBoundingClientRect().top + above < (top + bottom) / 2) skippedOpening += above;
    }
    clearTrims();
    caps.clear();
    boxes.clear();
    for (const { row } of rows) releaseRow(row);
    const measured = rows.map(({ id, row }) => ({ id, height: row.content.offsetHeight }));
    for (const { id, height } of measured) {
      heights.set(id, height);
      measuredHeights.set(id, height);
    }
    for (const id of departing) heights.delete(id);
    flushSync(() => {
      for (const id of new Set([...measured.map((row) => row.id), ...boxed])) writeSize(id);
    });
    writeShifts();
    // The rows already show where these sizes put them, so the list has nothing to make up for.
    if (boxed.length > 0 && viewport && viewport.scrollNode.scrollTop !== scrollTop)
      viewport.scrollNode.scrollTop = scrollTop ?? 0;
    if (skippedOpening > 0 && viewport) viewport.scrollNode.scrollTop += skippedOpening;
    spaces.clear();
    entering = new Set();
    preparing = null;
    controlled.clear();
    viewport?.layoutChanged(false);
    finishing = false;
    publishAnimating();
  };
  const apply = (job: Region, progress: number) => {
    job.slideOffsets.clear();
    const slideFrames = [...job.slides].map(([root, slide]) => {
      const offset = Math.round(slide.from + (slide.to - slide.from) * progress);
      job.slideOffsets.set(slide.id, (job.slideOffsets.get(slide.id) ?? 0) + offset);
      return [root, { id: slide.id, height: slide.height, offset }] as const;
    });
    writeSlides(slideFrames);
    for (const [id, { height, blank }] of shapesOf(job, progress)) {
      writeHeight(id, height, blank);
      writeRoll(id, isRolled(job, id) ? (job.natural.get(id) ?? 0) - (height - blank) : 0);
    }
    for (const [element, { from, to }] of job.windows)
      writeWindow(element, {
        height: from.height + (to.height - from.height) * progress,
        fade: from.fade + (to.fade - from.fade) * progress,
      });
    for (const { indicator, from, to } of job.indicators)
      writeAngle(indicator, from + (to - from) * progress);
    writeShifts();
  };
  const paint = (now: number) => {
    const job = region;
    if (!job) return;
    job.startedAt ??= now;
    const progress = progressOf(job, now);
    apply(job, progress);
    viewport?.layoutChanged(progress < 1);
    if (progress < 1) frame = requestAnimationFrame(paint);
    else finish();
  };
  /** Gives a glide's rows back to `paint`, from where they show now. */
  const holdGlide = () => {
    if (!glide || !region) return;
    const progress = progressOf(region, performance.now());
    region.startedAt = performance.now() - glide.elapsed();
    glide.end();
    apply(region, progress);
    viewport?.layoutChanged(true);
    frame = requestAnimationFrame(paint);
  };
  /**
   * Plays a region's motion on the compositor, over rows laid out in their final state, and
   * returns whether it can: only short motion in view does. `paint` moves everything else.
   * `scrollTop` is where the view was before the layout changed.
   */
  const startGlide = (scrollTop: number) => {
    const job = region;
    const scrollNode = viewport?.scrollNode;
    const rows = job?.keys.flatMap((id): GlideRow[] => {
      const row = mounted.get(id);
      const container = row?.element.parentElement;
      const box = boxes.get(id);
      return row && container && box !== undefined
        ? [
            {
              container,
              element: row.element,
              content: row.content,
              box,
              rolled: isRolled(job, id),
            },
          ]
        : [];
    });
    const listContent = rows?.[0]?.container.parentElement;
    if (
      !job ||
      !scrollNode ||
      !rows ||
      !listContent ||
      !readList ||
      !animate() ||
      rows.length < job.keys.length ||
      job.slides.size + slides.size + windows.size + trims.size + caps.size > 0 ||
      hasPinnedHeader(scrollNode)
    )
      return false;
    const pixel = pixelOf(scrollNode);
    const distance = Math.max(
      ...[...job.segments, ...job.spaces.values()].map(({ from, to }) => Math.abs(to - from)),
      ...[...job.survivors.values()].map(({ from, heldTo }) => Math.abs(heldTo - from)),
    );
    const frames = framesOf(distance, pixel, (progress) =>
      [...shapesOf(job, progress, pixel)].map(([id, { height, blank }], at): GlideFrame => {
        const visible = height - blank;
        const whole = rows[at]!.rolled ? (job.natural.get(id) ?? 0) : rows[at]!.box;
        return { height, hidden: whole - visible, feather: featherOf(id, visible) };
      }),
    );
    if (
      rows.some(({ rolled }, at) => !rolled && frames.some((row) => row[at]!.hidden > UNFADED_PX))
    )
      return false;
    const { indexByKey } = readList();
    const end = indexByKey(job.keys.at(-1)!) ?? Infinity;
    const after = [...mounted].flatMap(([id, { element }]) =>
      (indexByKey(id) ?? -1) > end && element.parentElement ? [element.parentElement] : [],
    );
    job.startedAt = performance.now();
    clearRolls();
    for (const [id, { height, blank }] of shapesOf(job, 1)) {
      heights.set(id, height);
      controlled.add(id);
      if (blank > 0) spaces.set(id, blank);
      else spaces.delete(id);
    }
    flushSync(() => job.keys.forEach(writeSize));
    writeShifts();
    const played = glideRows({ rows, after, frames, duration: job.duration });
    for (const { indicator, from, to } of job.indicators) {
      writeAngle(indicator, to);
      played.turn(indicator.element, from, to);
    }
    listContent.style.maxHeight = "";
    listContent.style.overflowY = "";
    listContent.style.marginBottom = `${-played.hidden.last}px`;
    const timer = setTimeout(finish, job.duration);
    let stopListening: (() => void) | undefined;
    const own = {
      elapsed: played.elapsed,
      end: () => {
        glide = null;
        clearTimeout(timer);
        stopListening?.();
        played.stop();
        listContent.style.marginBottom = "";
      },
    };
    glide = own;
    viewport?.layoutChanged(true);
    // Follow has scrolled by now, or nothing keeps the end in view.
    queueMicrotask(() => {
      if (glide !== own) return;
      const moved = scrollNode.scrollTop - scrollTop;
      if (Math.abs(moved) <= 1) return;
      if (
        !viewport ||
        scrollTop <= 0 ||
        Math.abs(moved - (played.hidden.first - played.hidden.last)) > 1
      )
        return holdGlide();
      played.follow(listContent);
      stopListening = viewport.subscribe((navigation) => {
        if (!scrollsAway(navigation)) return;
        const top = scrollNode.scrollTop - played.ahead();
        holdGlide();
        scrollNode.scrollTop = top;
      });
    });
    return true;
  };
  // A disclosure closing as another opens, or before its row grew, can leave its row's height as
  // it was; it still rolls.
  const startsSlide = (id: string) => {
    const content = mounted.get(id)?.content;
    if (!content) return false;
    for (const root of opened) if (content.contains(root)) return true;
    for (const root of content.querySelectorAll<HTMLElement>("[data-motion-closing]")) {
      const outer = root.closest("[data-motion-closing-body]");
      if (outer && content.contains(outer)) continue;
      const rolling = region?.slides.get(root);
      if (!slides.has(root) || (rolling !== undefined && rolling.to < rolling.from)) return true;
    }
    return false;
  };
  const reconcile = () => {
    queued = false;
    if (finishing || !list) return;
    if (!naturalDirty && !before && !indicatorDirty) return;
    naturalDirty = false;
    const changedIndicators = indicatorDirty;
    indicatorDirty = false;
    const state = list.getState();
    const natural = new Map<string, number>();
    const target = new Map<string, number>();
    for (const item of display) {
      const row = mounted.get(item.id);
      const index = state.indexByKey(item.id);
      const height =
        (row ? row.content.offsetHeight + windowGrowth(row.content) : undefined) ??
        (entering.has(item.id) ? measuredHeights.get(item.id) : undefined) ??
        (index === undefined ? undefined : state.sizeAtIndex(index)) ??
        heights.get(item.id) ??
        ESTIMATED_ROW_HEIGHT;
      natural.set(item.id, height);
      if (row) measuredHeights.set(item.id, height);
      const disclosure =
        item.kind === "work" ||
        item.kind === "work-live" ||
        item.kind === "work-toggle" ||
        item.kind === "event";
      target.set(
        item.id,
        !desiredIds.has(item.id)
          ? 0
          : row && disclosure
            ? Math.max(0, height - bodyHeight(row.content, "[data-motion-closing-body]"))
            : height,
      );
    }
    for (const [id, trim] of trims) {
      natural.set(id, Math.max(0, (natural.get(id) ?? 0) - trim.cut));
      if (!trim.opening) continue;
      const end = (target.get(id) ?? 0) - trim.cut;
      // A row closed while it opened keeps its content's shift, but no longer skips anything.
      if (end < (heights.get(id) ?? 0) - 1) trim.opening = false;
      else target.set(id, Math.max(0, end));
    }
    for (const [id, cut] of caps) natural.set(id, Math.max(0, (natural.get(id) ?? 0) - cut));
    if (!initialized || !animate()) {
      for (const [id, height] of target) heights.set(id, height);
      initialized = true;
      entering = new Set();
      preparing = null;
      settleIndicators();
      if (region || exits.size > 0 || settled.size > 0 || controlled.size > 0 || windows.size > 0)
        finish();
      before = null;
      return;
    }
    preparing ??= new Set(
      [...entering].filter((id) => {
        if (!desiredIds.has(id) || mounted.has(id)) return false;
        const index = state.indexByKey(id);
        return index !== undefined && index >= state.startBuffered && index <= state.endBuffered;
      }),
    );
    if ([...preparing].some((id) => !mounted.has(id))) {
      before ??= shownHeights();
      holdGlide();
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      region = null;
      caps.clear();
      for (const id of preparing) writeHeight(id, before.get(id) ?? 0);
      onPins(new Set([...mounted.keys(), ...preparing]));
      publishAnimating();
      return;
    }
    if (
      region &&
      region.keys.every(
        (id) => Math.abs((region!.natural.get(id) ?? 0) - (natural.get(id) ?? 0)) < 1,
      ) &&
      !before &&
      !changedIndicators
    )
      return;
    const previous = before ?? shownHeights();
    holdGlide();
    const changed = display.flatMap((item, index) => {
      const old = previous.get(item.id) ?? 0;
      const height = target.get(item.id) ?? 0;
      if (mounted.get(item.id)?.element.dataset.timelineStreaming === "true" && !before) {
        heights.set(item.id, height);
        return [];
      }
      return Math.abs(old - height) >= 1 || startsSlide(item.id) ? [index] : [];
    });
    before = null;
    const movingIndicators = [...indicators.values()].flatMap((indicator) =>
      indicator.angle === indicator.target
        ? []
        : [{ indicator, from: indicator.angle, to: indicator.target }],
    );
    if (changed.length === 0 && movingIndicators.length === 0) {
      if (!region && (settled.size > 0 || controlled.size > 0 || windows.size > 0)) finish();
      viewport?.layoutChanged(region !== null);
      return;
    }
    const regionRows = changed.length > 0 ? display.slice(changed[0], changed.at(-1)! + 1) : [];
    const keys = regionRows.map((item) => item.id);
    const top = viewport?.scrollNode.getBoundingClientRect().top ?? 0;
    // Past the view's top, the list scrolls to keep the next row in place as it takes each size.
    const inView =
      (mounted.get(keys[0] ?? "")?.element.getBoundingClientRect().top ?? -Infinity) >= top;
    const survivors = new Map<string, { from: number; to: number; heldTo: number }>();
    const trailingSpaces = new Map<string, number>();
    const previousContentHeight = (id: string) =>
      Math.max(0, (previous.get(id) ?? 0) - (spaces.get(id) ?? 0));
    // Keep closing content stationary and transfer its trailing space back to the header at cleanup.
    // A row whose own content shrank shows it at once and closes the space it left under the clip.
    const closing = keys.some((id) => exits.has(id));
    const rolling = (id: string) =>
      region?.segments.some((segment) => segment.rolled && segment.ids.includes(id)) === true;
    for (const [index, item] of regionRows.entries()) {
      const { id } = item;
      if (exits.has(id) || !previous.has(id)) continue;
      const from = previousContentHeight(id);
      const to = target.get(id) ?? 0;
      // A row arriving whole rolls, even as others leave, and keeps rolling until it shows whole.
      if ((from < 1 || rolling(id)) && to >= 1 && Math.abs(to - from) >= 1) continue;
      // A row keeping its height only moves, so the rows opening around it keep their own pace.
      if (!closing && Math.abs(to - from) < 1) {
        survivors.set(id, { from, to, heldTo: to });
        continue;
      }
      if (!closing && to > from) continue;
      const header = item.kind === "work-live" || item.kind === "work-toggle";
      let tail: string | undefined;
      if (closing && header && to > from) {
        for (let next = index + 1; next < regionRows.length; next += 1) {
          const nextId = regionRows[next]!.id;
          if (!exits.has(nextId)) break;
          tail = nextId;
        }
      }
      if (tail !== undefined) {
        trailingSpaces.set(tail, (trailingSpaces.get(tail) ?? 0) + to - from);
      }
      survivors.set(id, { from, to, heldTo: tail === undefined ? to : from });
    }
    const regionSlides = new Map<HTMLElement, Slide & { from: number; to: number }>();
    for (const id of keys) {
      const content = mounted.get(id)?.content;
      if (!content || exits.has(id)) continue;
      for (const root of content.querySelectorAll<HTMLElement>("[data-motion-closing]")) {
        const outer = root.closest("[data-motion-closing-body]");
        if (outer && content.contains(outer)) continue;
        const height = root.offsetHeight;
        regionSlides.set(root, { id, height, from: slides.get(root)?.offset ?? 0, to: height });
      }
    }
    // Opened disclosures, and closing ones opened again, roll out from where they show.
    const staleSlides: HTMLElement[] = [];
    for (const [root, { id, offset }] of slides) {
      if (regionSlides.has(root)) continue;
      if (root.isConnected && keys.includes(id))
        regionSlides.set(root, { id, height: root.offsetHeight, from: offset, to: 0 });
      else staleSlides.push(root);
    }
    opened.clear();
    writeSlides(staleSlides.map((root) => [root, null] as const));
    // A toggled window moves from where it shows now to where its state rests, on this clock.
    const regionWindows = new Map<HTMLElement, { from: WindowFrame; to: WindowFrame }>();
    for (const [element, frame] of windows) {
      const id = element.closest<HTMLElement>("[data-timeline-motion-row]")?.dataset
        .timelineMotionRow;
      const to = windowTarget(element);
      const resting = Math.abs(to.height - frame.height) < 1 && to.fade === frame.fade;
      if (!element.isConnected || id === undefined || !keys.includes(id) || resting)
        writeWindow(element, null);
      else regionWindows.set(element, { from: frame, to });
    }
    // Adjacent rows opening, or closing, share one height. A survivor or a change of direction
    // starts another run, so arrivals never spend the height of departures or of rows between.
    // Rows arriving or leaving whole roll, as a run of their own.
    const segments: Segment[] = [];
    const segmentOf = new Map<string, number>();
    let direction: "open" | "close" | null = null;
    for (const item of regionRows) {
      const { id } = item;
      if (survivors.has(id)) {
        direction = null;
        continue;
      }
      const start = previousContentHeight(id);
      const end = target.get(id) ?? 0;
      const next = end >= start ? "open" : "close";
      const current = segments.at(-1);
      const rolls = start < 1 || end < 1 || rolling(id);
      if (next !== direction || rolls !== current?.rolled)
        segments.push({ from: 0, to: 0, ids: [], rolled: rolls });
      direction = next;
      const segment = segments.at(-1)!;
      segment.from += start;
      segment.to += end;
      segment.ids.push(id);
      segmentOf.set(id, segments.length - 1);
    }
    // A run taller than the view rolls only its first screen; the rest arrives, or leaves, at
    // once, out of view.
    const screen = viewport?.scrollNode.clientHeight ?? Infinity;
    for (const segment of segments) {
      let cut = Math.max(segment.from, segment.to) - screen;
      if (!segment.rolled || cut < 1) continue;
      if (segment.to > segment.from) segment.to -= cut;
      else segment.from -= cut;
      for (const id of segment.ids.toReversed()) {
        const height = (natural.get(id) ?? 0) + (caps.get(id) ?? 0);
        const own = Math.min(height, cut);
        natural.set(id, height - own);
        if (own > 0) caps.set(id, own);
        else caps.delete(id);
        cut -= own;
      }
    }
    const collapsed = new Map(
      keys.map((id) => {
        const start = previousContentHeight(id);
        const end = target.get(id) ?? 0;
        return [id, end < start ? end : Math.min(start, region?.collapsed.get(id) ?? start)];
      }),
    );
    const moving = region !== null || boxes.size > 0;
    region = {
      keys,
      natural,
      survivors,
      spaces: new Map(
        keys.flatMap((id) => {
          const from = spaces.get(id) ?? 0;
          const to = trailingSpaces.get(id) ?? 0;
          return from || to ? [[id, { from, to }] as const] : [];
        }),
      ),
      slides: regionSlides,
      windows: regionWindows,
      slideOffsets: new Map(),
      collapsed,
      segments,
      segmentOf,
      indicators: movingIndicators,
      duration: durationOf({ segments, survivors }),
      startedAt: null,
    };
    const travel = [...segments, ...survivors.values()].reduce(
      (sum, { from, to }) => sum + Math.abs(to - from),
      0,
    );
    const short = travel < SHORT_TRAVEL;
    if (!short) onPins(new Set(keys.filter((id) => mounted.has(id))));
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    const boxed = [...boxes.keys()];
    boxes.clear();
    if (short && inView && keys.every((id) => mounted.has(id)))
      for (const id of keys) {
        const space = region.spaces.get(id);
        const content = Math.max(previous.get(id) ?? 0, natural.get(id) ?? 0, target.get(id) ?? 0);
        boxes.set(id, Math.round(content + Math.max(space?.from ?? 0, space?.to ?? 0)));
      }
    if (moving || !startGlide(viewport?.scrollNode.scrollTop ?? 0)) {
      flushSync(() => {
        for (const id of boxed) {
          writeHeight(id, heights.get(id) ?? 0);
          writeSize(id);
        }
        for (const id of keys) writeHeight(id, previous.get(id) ?? 0);
      });
      writeShifts();
      viewport?.layoutChanged(true);
      frame = requestAnimationFrame((now) => {
        if (!startGlide(viewport?.scrollNode.scrollTop ?? 0)) paint(now);
      });
    }
    publishAnimating();
  };
  const layoutChanged = () => {
    if (queued || finishing) return;
    queued = true;
    queueMicrotask(reconcile);
  };
  return {
    capture,
    layoutChanged,
    isAnimating: () => region !== null,
    /**
     * Measures a streamed row that grew, and returns what tells the list, so follow scrolls in the
     * frame that shows the new text.
     */
    grow(id: string) {
      const row = mounted.get(id);
      if (!row || !list || !initialized || region || before || controlled.has(id)) return;
      const height = row.content.offsetHeight;
      if (heights.get(id) === height) return;
      return () => {
        heights.set(id, height);
        measuredHeights.set(id, height);
        flushSync(() => writeSize(id));
        viewport?.layoutChanged(false);
      };
    },
    /** Whether rows are animating or settled less than `SETTLE_BEAT_MS` ago. */
    isSettling: () => settling,
    subscribeSettling(listener: () => void) {
      settleListeners.add(listener);
      return () => {
        settleListeners.delete(listener);
      };
    },
    /**
     * Starts a closing row from its visible part: `above` (scrolled past) and `below` (out of
     * view) go at once, with a scroll that keeps what remains in place. Call as the animation
     * starts. `element` is what shifts up by `above`.
     */
    trimClosing(id: string, above: number, below: number, element: HTMLElement) {
      const job = region;
      const survivor = job?.survivors.get(id);
      const current = heights.get(id);
      if (!job || job.startedAt !== null || !survivor || current === undefined) return;
      const skipAbove = Math.max(0, Math.min(current, above));
      const cut = Math.min(current, skipAbove + Math.max(0, below));
      if (cut < 1) return;
      survivor.from = Math.max(survivor.to, survivor.from - cut);
      job.natural.set(id, Math.max(0, (job.natural.get(id) ?? current) - cut));
      const slide = element.parentElement && job.slides.get(element.parentElement);
      if (slide && slide.to > slide.from) {
        slide.to = Math.max(0, slide.to - cut);
        slide.height -= cut;
      }
      job.duration = durationOf(job);
      if (skipAbove < current) shift(element, skipAbove);
      trims.set(id, { element, cut, above: skipAbove, opening: false });
      // Read first: the shorter content can clamp the scroll at its end.
      const scrollTop = viewport?.scrollNode.scrollTop ?? 0;
      writeHeight(id, current - cut);
      writeShifts();
      if (skipAbove > 0 && viewport) viewport.scrollNode.scrollTop = scrollTop - skipAbove;
    },
    /**
     * Ends an opening row at its visible part: `above` will be scrolled past once it has opened,
     * so it opens with `element` shifted up by that much, and cleanup adds it back with a scroll
     * that keeps the view in place; `below` will end out of view and appears at cleanup. Call as
     * the animation starts.
     */
    trimOpening(id: string, above: number, below: number, element: HTMLElement) {
      const job = region;
      if (!job || job.startedAt !== null || !job.keys.includes(id) || job.survivors.has(id)) return;
      const natural = job.natural.get(id) ?? 0;
      const growth = natural - (heights.get(id) ?? 0);
      const skipAbove = Math.max(0, Math.min(growth, above));
      const cut = Math.min(growth, skipAbove + Math.max(0, below));
      if (cut < 1) return;
      job.natural.set(id, natural - cut);
      const segment = job.segments[job.segmentOf.get(id) ?? -1];
      if (segment) segment.to -= cut;
      // Its disclosure rolls out only the part that ends in view.
      const slide = element.parentElement && job.slides.get(element.parentElement);
      if (slide && slide.to < slide.from) {
        slide.from = Math.max(0, slide.from - cut);
        slide.height -= cut;
      }
      job.duration = durationOf(job);
      shift(element, skipAbove);
      trims.set(id, { element, cut, above: skipAbove, opening: true });
    },
    /**
     * Holds a window where it shows now, before its state changes; the next reconcile moves it to
     * where the new state rests, together with its row `id`.
     */
    toggleWindow(id: string, element: HTMLElement) {
      if (!initialized || !animate()) return;
      const fade =
        windows.get(element)?.fade ??
        (Number.parseFloat(getComputedStyle(element).getPropertyValue("--window-fade")) || 0);
      writeWindow(element, { height: element.getBoundingClientRect().height, fade });
      capture(id);
      // The held window keeps its row from resizing, so nothing else reports the change.
      layoutChanged();
    },
    /** Hides a just-opened disclosure of row `id` before it paints, so it rolls out. */
    openDisclosure(id: string, root: HTMLElement) {
      if (!initialized || !animate() || !mounted.has(id)) return;
      if (!slides.has(root)) {
        const height = root.offsetHeight;
        if (height < 1) return;
        writeSlides([[root, { id, height, offset: height }]]);
      }
      opened.add(root);
      capture(id);
      layoutChanged();
    },
    registerIndicator(element: SVGSVGElement) {
      const angle = element.dataset.expanded === "true" ? 90 : 0;
      const indicator = { element, angle, target: angle };
      indicators.set(element, indicator);
      writeAngle(indicator, angle);
      return () => {
        indicators.delete(element);
      };
    },
    setIndicatorExpanded(element: SVGSVGElement, expanded: boolean) {
      const indicator = indicators.get(element);
      const target = expanded ? 90 : 0;
      if (!indicator || indicator.target === target) return;
      indicator.target = target;
      indicatorDirty = true;
      layoutChanged();
    },
    setRows(
      rows: readonly MessagesTimelineRow[],
      source: readonly MessagesTimelineRow[],
      departing: ReadonlySet<string>,
      reset: boolean,
    ) {
      if (!reset && desired !== source) capture();
      if (reset) {
        if (viewport) stopFollow(viewport.scrollNode);
        glide?.end();
        if (frame !== null) cancelAnimationFrame(frame);
        frame = null;
        region = null;
        before = null;
        heights.clear();
        measuredHeights.clear();
        spaces.clear();
        boxes.clear();
        writeShifts();
        clearSlides();
        clearTrims();
        caps.clear();
        controlled.clear();
        settleIndicators();
        indicatorDirty = false;
        initialized = false;
        for (const row of mounted.values()) releaseRow(row);
        publishSettling(false);
      }
      display = rows;
      // A row that leaves without an exit, such as while motion is off, opens again from nothing.
      const displayIds = new Set(rows.map((row) => row.id));
      for (const id of heights.keys()) if (!displayIds.has(id)) heights.delete(id);
      const nextIds = new Set(source.map((row) => row.id));
      if (
        reset ||
        nextIds.size !== desiredIds.size ||
        [...nextIds].some((id) => !desiredIds.has(id))
      )
        preparing = null;
      entering = new Set(
        [...entering, ...nextIds].filter((id) => !desiredIds.has(id) || entering.has(id)),
      );
      desired = source;
      desiredIds = nextIds;
      exits = departing;
      naturalDirty = true;
      layoutChanged();
    },
    attach(nextViewport: LayoutViewport, nextList: LayoutList) {
      viewport = nextViewport;
      list = nextList;
      const ownState = nextList.getState;
      readList = () => ownState();
      nextList.getState = () => shownState(ownState());
      const onVisibility = () => {
        if (!document.hidden) return;
        if (region || preparing?.size) finish();
        else publishSettling(false);
      };
      document.addEventListener("visibilitychange", onVisibility);
      return () => {
        document.removeEventListener("visibilitychange", onVisibility);
        glide?.end();
        stopFollow(nextViewport.scrollNode);
        if (frame !== null) cancelAnimationFrame(frame);
        frame = null;
        publishSettling(false);
        nextList.getState = ownState;
        viewport = null;
        list = null;
        readList = null;
      };
    },
    register(id: string, element: HTMLElement, content: HTMLElement) {
      // A row that mounts below would miss the motion.
      holdGlide();
      const row: MountedRow = { element, content, shift: 0 };
      mounted.set(id, row);
      // An arriving row is measured with the others once it is in place.
      if ((!desiredIds.has(id) || entering.has(id)) && initialized && animate())
        writeHeight(id, heights.get(id) ?? 0);
      else {
        const height = content.offsetHeight;
        measuredHeights.set(id, height);
        if (!before && !region) heights.set(id, height);
      }
      if (region?.keys.includes(id)) writeHeight(id, heights.get(id) ?? 0);
      if (boxes.size > 0) writeShifts();
      const stop = observeResize(content, () => {
        width = element.offsetWidth;
        naturalDirty = true;
        layoutChanged();
      });
      naturalDirty = true;
      layoutChanged();
      return () => {
        stop();
        if (mounted.get(id) === row) mounted.delete(id);
      };
    },
    afterSettled(callback: () => void) {
      settled.add(callback);
      naturalDirty = true;
      layoutChanged();
      return () => {
        settled.delete(callback);
      };
    },
  };
}
