import { createStreamingFade, type LinePiece, type Rect } from "./streamingFade.fork";
import type { StreamingPresenter } from "./streamingPresentation.fork";

type Shown = {
  node: Text;
  full: string;
  start: number;
  ends: number[] | undefined;
  length: number;
};

// More text than a line usually holds; a longer line shows in several steps.
const LINE_LOOKAHEAD = 240;
const BLOCKS = "p,li,td,th,dt,dd,h1,h2,h3,h4,h5,h6,.line,pre,blockquote,div";

const union = (a: Rect, b: Rect): Rect => ({
  left: Math.min(a.left, b.left),
  top: Math.min(a.top, b.top),
  right: Math.max(a.right, b.right),
  bottom: Math.max(a.bottom, b.bottom),
});
const sameLine = (a: Rect, b: Rect) => {
  const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return overlap > Math.min(a.bottom - a.top, b.bottom - b.top) / 2;
};

/**
 * Shows a growing part of the text React renders in `root`, line by line. `share` is the fraction
 * of it that has shown.
 */
export function createStreamingReveal(
  root: HTMLElement,
  share: () => number,
  /** Called while the layout with new text is clean; what it returns runs after the DOM edits. */
  onGrowth?: () => (() => void) | undefined,
): StreamingPresenter & { dispose: () => void } {
  const fade = createStreamingFade(root);
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const originals = new WeakMap<
    Text,
    { full: string; applied: string; ends: number[] | undefined }
  >();
  const displays = new WeakMap<Element, { value: string; priority: string; hidden: boolean }>();
  let texts: Shown[] = [];
  let elements: { node: HTMLElement | SVGElement; start: number; end: number }[] = [];
  let total = 0;
  let shown = 0;
  let changed = true;

  function rebuild() {
    texts = [];
    elements = [];
    total = 0;
    const visit = (node: Node) => {
      if (node instanceof Text) {
        const previous = originals.get(node);
        const full = previous && node.data === previous.applied ? previous.full : node.data;
        const ends =
          previous?.full === full
            ? previous.ends
            : /^[\x00-\x09\x0A-\x0C\x0E-\x7F]*$/.test(full)
              ? undefined
              : [
                  0,
                  ...Array.from(
                    segmenter.segment(full),
                    (part) => part.index + part.segment.length,
                  ),
                ];
        const length = ends ? ends.length - 1 : full.length;
        texts.push({ node, full, start: total, ends, length });
        originals.set(node, { full, applied: node.data, ends });
        total += length;
        return;
      }
      if (!(node instanceof HTMLElement || node instanceof SVGElement) || fade.owns(node)) return;
      const start = total;
      const decorative =
        node.hasAttribute("data-thread-find-ignore") || node.getAttribute("aria-hidden") === "true";
      if (!decorative) {
        if (node.matches("svg,img,video,audio,canvas,iframe,math,hr,input,br")) total += 1;
        else for (const child of node.childNodes) visit(child);
      }
      if (node.tagName === "SPAN" && !node.getAttribute("class")) return;
      if (!displays.has(node))
        displays.set(node, {
          value: node.style.getPropertyValue("display"),
          priority: node.style.getPropertyPriority("display"),
          hidden: false,
        });
      elements.push({ node, start, end: total });
    };
    for (const child of root.childNodes) visit(child);
    changed = false;
  }

  function display(node: HTMLElement | SVGElement, visible: boolean) {
    const original = displays.get(node)!;
    if (original.hidden === !visible) return;
    const value = visible ? original.value : "none";
    const priority = visible ? original.priority : "important";
    if (
      node.style.getPropertyValue("display") !== value ||
      node.style.getPropertyPriority("display") !== priority
    ) {
      if (value) node.style.setProperty("display", value, priority);
      else node.style.removeProperty("display");
    }
    original.hidden = !visible;
  }

  const observer = new MutationObserver((records) => {
    note(records);
    if (changed) sync();
  });
  const note = (records: readonly MutationRecord[]) => {
    changed ||= records.some(
      ({ target, addedNodes, removedNodes }) =>
        !fade.owns(target) &&
        (addedNodes.length + removedNodes.length === 0 ||
          ![...addedNodes, ...removedNodes].every(fade.owns)),
    );
  };
  /** Runs what edits the DOM without taking the edits for new text. */
  function edit(run: () => void) {
    note(observer.takeRecords());
    observer.disconnect();
    run();
    observer.observe(root, { childList: true, characterData: true, subtree: true });
  }

  const offset = (text: Shown, count: number) => (text.ends ? text.ends[count]! : count);

  function show(count: number) {
    const complete = count >= total;
    for (const entry of elements)
      display(entry.node, count > entry.start || (complete && entry.end === entry.start));
    for (const entry of texts) {
      const end = offset(entry, Math.max(0, Math.min(entry.length, count - entry.start)));
      const original = originals.get(entry.node)!;
      const { applied } = original;
      if (applied.length === end && entry.full.startsWith(applied)) continue;
      const value = entry.full.slice(0, end);
      if (value.startsWith(applied)) entry.node.appendData(value.slice(applied.length));
      else if (applied.startsWith(value))
        entry.node.deleteData(value.length, applied.length - value.length);
      else entry.node.data = value;
      original.applied = value;
    }
  }

  function sync() {
    edit(() => {
      if (!changed) return;
      rebuild();
      // Text that mounts after its turn, such as code once it is highlighted, shows at once.
      shown = share() >= 1 ? total : Math.min(shown, total);
      show(shown);
    });
  }

  function rectsOf(text: Shown, from: number, to: number) {
    const range = document.createRange();
    range.setStart(text.node, offset(text, from));
    range.setEnd(text.node, offset(text, to));
    return [...range.getClientRects()].filter(({ width, height }) => width > 0 && height > 0);
  }

  type Part = { text: Shown; from: number; to: number };
  type Line = {
    start: number;
    end: number;
    block: Element | null;
    parts: Part[];
    startsLine: boolean;
  };

  /** The lines from `shown` on, until they hold `least` characters and end a table's row. */
  function nextLines(limit: number, least: number) {
    const lines: Line[] = [];
    let last: Rect | null = null;
    for (const text of texts) {
      if (text.start + text.length < shown) continue;
      if (text.start >= limit) break;
      let from = Math.max(0, shown - text.start);
      const until = Math.min(text.length, limit - text.start);
      if (last === null && from > 0) last = rectsOf(text, from - 1, from).at(-1) ?? null;
      while (from < until) {
        const rects = rectsOf(text, from, until);
        const first = rects[0];
        // Collapsed whitespace takes no room and goes with the text before it.
        if (!first) {
          const line = lines.at(-1);
          if (line) line.end = text.start + until;
          break;
        }
        const joins: boolean = last !== null && sameLine(last, first);
        const line = lines.at(-1);
        const block = text.node.parentElement!.closest(BLOCKS);
        const row = block?.closest("tr") ?? null;
        const inRow = row !== null && line?.block?.closest("tr") === row;
        if (!joins && !inRow && line && line.end - shown >= least) return lines;
        let to = until;
        if (rects.some((next) => !sameLine(first, next))) {
          let low = from + 1;
          while (low < to) {
            const middle = Math.ceil((low + to) / 2);
            const end = rectsOf(text, middle - 1, middle).at(-1);
            if (end && !sameLine(first, end)) to = middle - 1;
            else low = middle;
          }
        }
        const part = { text, from, to };
        if (joins && line?.block === block) {
          line.end = text.start + to;
          line.parts.push(part);
        } else
          lines.push({
            start: line?.end ?? shown,
            end: text.start + to,
            block,
            parts: [part],
            startsLine: !joins,
          });
        last = first;
        from = to;
      }
    }
    // The last line may go on past `limit`.
    if (limit < total && lines.length > 1) lines.pop();
    return lines;
  }

  edit(() => {
    rebuild();
    shown = Math.round(total * share());
    show(shown);
  });

  return {
    sync,
    position: () => {
      sync();
      return total === 0 ? 1 : shown / total;
    },
    advance(rate, least, elapsed) {
      let ended = 1;
      let grow: (() => void) | undefined;
      edit(() => {
        if (changed) {
          rebuild();
          shown = Math.min(shown, total);
        }
        const perMs = Math.max(rate * total, 1e-6);
        const count = Math.max(1, Math.ceil(perMs * least));
        const limit = Math.min(total, shown + Math.max(LINE_LOOKAHEAD, count * 2));
        show(limit);
        const lines = nextLines(limit, count);
        const next = lines.at(-1)?.end ?? limit;
        show(next);
        // Cutting the text can move it, such as in a table.
        const pieces = lines.flatMap(({ start, end, parts, startsLine }): LinePiece[] => {
          const rects = parts.flatMap(({ text, from, to }): Rect[] => rectsOf(text, from, to));
          return rects.length === 0
            ? []
            : [
                {
                  node: parts[0]!.text.node,
                  rect: rects.reduce(union),
                  startsLine,
                  delay: (start - shown) / perMs,
                  duration: (end - start) / perMs,
                },
              ];
        });
        grow = onGrowth?.();
        fade.add(pieces, elapsed);
        shown = next;
        ended = total === 0 ? 1 : shown / total;
      });
      grow?.();
      return ended;
    },
    accelerate: fade.accelerate,
    showAll() {
      edit(() => {
        if (changed) rebuild();
        fade.clear();
        shown = total;
        show(total);
      });
    },
    dispose() {
      observer.disconnect();
      fade.dispose();
      for (const entry of texts) entry.node.data = entry.full;
      for (const entry of elements) display(entry.node, true);
      texts = [];
      elements = [];
    },
  };
}
