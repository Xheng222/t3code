import { observeResize } from "../../lib/observeResize";

export type Rect = { left: number; top: number; right: number; bottom: number };
/** Text on one visual line, in the order it appears. */
export type LinePiece = {
  node: Text;
  rect: Rect;
  /** Whether nothing on the line shows before it. */
  startsLine: boolean;
  /** Milliseconds from the step's start until its first character starts to appear. */
  delay: number;
  duration: number;
};
type Veil = {
  box: HTMLElement;
  node: Text;
  /** Where `node`'s element was, to notice the text under the veil moving. */
  at: { left: number; top: number };
  sweep: Animation;
  rest: number;
};

export const STREAMING_FADE_DURATION_MS = 180;
// How much of the page still covers a character, from the moment it appears until it is clear.
const COVER = [0.92, 0.78, 0.61, 0.44, 0.3, 0.2, 0.12, 0.06, 0.02, 0];
// A sweep that reaches its end wakes the main thread for its last frames, so it lasts longer and is
// removed with the next step or the cleanup.
const HOLD_MS = 2000;
// Inline code's padding and border reach this far around its text.
const PADDING = { x: 6, y: 3 };

const isInline = (css: CSSStyleDeclaration) => css.display.startsWith("inline");

/**
 * Fades text in under veils of the page's color. Each covers one line and slides off it at the
 * pace of the text, behind a soft edge, on the compositor: between lines, no frame reaches the
 * main thread. The text itself keeps its layer, and with it its subpixel rendering.
 */
export function createStreamingFade(root: HTMLElement) {
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const pixel = document.createElement("canvas");
  pixel.width = pixel.height = 1;
  const parser = pixel.getContext("2d", { willReadFrequently: true });
  const colors = new Map<string, { alpha: number; rgb: string }>();
  let veils: Veil[] = [];
  let overlay: HTMLElement | null = null;
  let cleanup: ReturnType<typeof setTimeout> | undefined;
  let width = 0;

  const sample = (...fills: string[]) => {
    parser!.clearRect(0, 0, 1, 1);
    for (const fill of fills) {
      parser!.fillStyle = fill;
      parser!.fillRect(0, 0, 1, 1);
    }
    return parser!.getImageData(0, 0, 1, 1).data;
  };

  function parse(color: string) {
    const cached = colors.get(color);
    if (cached) return cached;
    const [r, g, b, alpha] = sample(color);
    const value = { alpha: alpha!, rgb: `rgb(${r} ${g} ${b})` };
    if (colors.size >= 32) colors.clear();
    colors.set(color, value);
    return value;
  }

  const placeOf = (node: Text, bounds: Rect) => {
    const { left, top } = node.parentElement!.getBoundingClientRect();
    return { left: left - bounds.left, top: top - bounds.top };
  };
  const stale = (veil: Veil, bounds: Rect) => {
    if (!root.contains(veil.node) || remaining(veil) <= 0) return true;
    const { left, top } = placeOf(veil.node, bounds);
    return Math.abs(left - veil.at.left) > 1 || Math.abs(top - veil.at.top) > 1;
  };
  const remaining = (veil: Veil) =>
    (veil.rest - Number(veil.sweep.currentTime ?? 0)) / veil.sweep.playbackRate;

  function drop(leaving: (veil: Veil) => boolean) {
    veils = veils.filter((veil) => {
      if (!leaving(veil)) return true;
      veil.sweep.cancel();
      veil.box.remove();
      return false;
    });
  }

  function clear() {
    clearTimeout(cleanup);
    drop(() => true);
  }

  function scheduleCleanup() {
    clearTimeout(cleanup);
    if (veils.length === 0) return;
    cleanup = setTimeout(clear, Math.max(0, ...veils.map(remaining)) + 20);
  }

  /** Reads styles once per step. Text is covered only over a color the page shows plainly. */
  function measureStyles() {
    const bounds = root.getBoundingClientRect();
    const styles = new Map<Element, CSSStyleDeclaration>();
    const backgrounds = new Map<Element, string | undefined>();
    const clips = new Map<Element, Rect | undefined>();
    const style = (element: Element) => {
      let value = styles.get(element);
      if (!value) {
        value = getComputedStyle(element);
        styles.set(element, value);
      }
      return value;
    };
    const block = (node: Text) => {
      let element = node.parentElement;
      while (element && element !== root && isInline(style(element)))
        element = element.parentElement;
      return element;
    };
    /** Whether the page shows through what `element` paints, as at the faded edges of a table. */
    const translucent = (element: Element | null): boolean =>
      element !== null &&
      element !== root &&
      (Number(style(element).opacity) < 1 ||
        style(element).maskImage !== "none" ||
        translucent(element.parentElement));
    const background = (element: Element | null): string | undefined => {
      if (!element || !parser) return;
      if (backgrounds.has(element)) return backgrounds.get(element);
      const css = style(element);
      let value: string | undefined;
      if (css.backgroundImage === "none") {
        const own = parse(css.backgroundColor);
        if (own.alpha && root.contains(element) && translucent(element)) value = undefined;
        else if (own.alpha === 255) value = own.rgb;
        else {
          value = background(element.parentElement);
          if (value && own.alpha) {
            const [r, g, b] = sample(value, css.backgroundColor);
            value = `rgb(${r} ${g} ${b})`;
          }
        }
      }
      backgrounds.set(element, value);
      return value;
    };
    const clip = (element: HTMLElement): Rect | undefined => {
      if (clips.has(element)) return clips.get(element);
      const parent =
        element === root || !element.parentElement ? bounds : clip(element.parentElement);
      const css = style(element);
      if (
        !parent ||
        (element !== root &&
          (css.filter !== "none" ||
            css.mixBlendMode !== "normal" ||
            css.transform !== "none" ||
            css.backdropFilter !== "none"))
      ) {
        clips.set(element, undefined);
        return;
      }
      let value: Rect = parent;
      if (css.overflowX !== "visible" || css.overflowY !== "visible") {
        const box = element.getBoundingClientRect();
        value = { left: parent.left, top: parent.top, right: parent.right, bottom: parent.bottom };
        if (css.overflowX !== "visible") {
          value.left = Math.max(parent.left, box.left + element.clientLeft);
          value.right = Math.min(parent.right, box.left + element.clientLeft + element.clientWidth);
        }
        if (css.overflowY !== "visible") {
          value.top = Math.max(parent.top, box.top + element.clientTop);
          value.bottom = Math.min(
            parent.bottom,
            box.top + element.clientTop + element.clientHeight,
          );
        }
      }
      clips.set(element, value);
      return value;
    };
    const selection = window.getSelection();
    const selected =
      selection && !selection.isCollapsed && selection.rangeCount > 0
        ? selection.getRangeAt(0)
        : null;
    return {
      bounds,
      /** What covers `node`'s line, or null when it can only appear at once. */
      cover: (node: Text) => {
        const element = block(node);
        if (!element || motion.matches || selected?.intersectsNode(node)) return null;
        const color = background(element);
        const area = clip(element);
        return color && area ? { color, area, rtl: style(element).direction === "rtl" } : null;
      },
    };
  }

  /** Covers the lines a step just put in the DOM and starts to uncover them. */
  function add(pieces: readonly LinePiece[], elapsed: number) {
    const { bounds, cover } = measureStyles();
    const leaving = new Set(veils.filter((veil) => stale(veil, bounds)));
    width = bounds.width;
    // Read everything before writing, so a step lays out once.
    const covered = pieces.map((piece) => ({
      ...piece,
      covering: cover(piece.node),
      at: placeOf(piece.node, bounds),
    }));
    drop((veil) => leaving.has(veil));
    for (const { node, rect, startsLine, delay, duration, covering, at } of covered) {
      if (!covering || duration <= 0) continue;
      const { color, area, rtl } = covering;
      const before = startsLine ? PADDING.x : 0;
      const left = Math.max(rect.left - (rtl ? PADDING.x : before), area.left);
      const right = Math.min(rect.right + (rtl ? before : PADDING.x), area.right);
      const top = Math.max(rect.top - PADDING.y, area.top);
      const bottom = Math.min(rect.bottom + PADDING.y, area.bottom);
      if (right <= left || bottom <= top) continue;
      if (bottom <= 0 || top >= innerHeight) continue;
      const length = rect.right - rect.left;
      const edge = (length / duration) * STREAMING_FADE_DURATION_MS;
      const box = document.createElement("div");
      box.style.cssText = `position:absolute;overflow:hidden;left:${left - bounds.left}px;top:${top - bounds.top}px;width:${right - left}px;height:${bottom - top}px`;
      const veil = document.createElement("div");
      const stops = COVER.map(
        (cover, index) =>
          `${color.replace(")", ` / ${cover})`)} ${(1 - index / (COVER.length - 1)) * edge}px`,
      ).toReversed();
      const start = rtl ? right - rect.right : rect.left - left;
      veil.style.cssText = `position:absolute;top:0;bottom:0;${rtl ? "right" : "left"}:${start}px;width:${edge + length + PADDING.x}px;background:linear-gradient(to ${rtl ? "left" : "right"},${stops.join(",")},${color} ${edge}px)`;
      box.append(veil);
      if (!overlay) {
        overlay = document.createElement("div");
        overlay.dataset.streamingFadeOverlay = "";
        overlay.setAttribute("aria-hidden", "true");
        overlay.style.cssText = "position:absolute;inset:0;pointer-events:none;z-index:1";
      }
      overlay.append(box);
      const travel = duration + STREAMING_FADE_DURATION_MS;
      const direction = rtl ? -1 : 1;
      const end = `translateX(${length * direction}px)`;
      // Setting the animation's time instead would move it to the main thread.
      const wait = delay - elapsed;
      const sweep = veil.animate(
        [
          { transform: `translateX(${-edge * direction}px)` },
          { transform: end, offset: travel / (travel + HOLD_MS) },
          { transform: end },
        ],
        { duration: travel + HOLD_MS, delay: wait, fill: "both" },
      );
      veils.push({ box, node, at, sweep, rest: wait + travel });
    }
    if (overlay && veils.length > 0 && overlay.parentElement !== root) root.append(overlay);
    scheduleCleanup();
  }

  const onSelection = () => {
    const selection = window.getSelection();
    if (veils.length === 0 || !selection || selection.isCollapsed || selection.rangeCount === 0)
      return;
    if (selection.getRangeAt(0).intersectsNode(root)) clear();
  };
  const events = ["pointerdown", "scroll", "keydown"] as const;
  for (const event of events) root.addEventListener(event, clear, { capture: true, passive: true });
  document.addEventListener("selectionchange", onSelection);
  motion.addEventListener("change", clear);
  const theme = new MutationObserver(clear);
  theme.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style", "data-theme", "data-appearance"],
  });
  const stopResize = observeResize(root, (entries) => {
    const box = entries[0]?.borderBoxSize[0];
    if (veils.length === 0 || !box) return;
    if (Math.abs(box.inlineSize - width) > 1) return clear();
    const bounds = root.getBoundingClientRect();
    const leaving = new Set(veils.filter((veil) => stale(veil, bounds)));
    drop((veil) => leaving.has(veil));
  });
  return {
    add,
    clear,
    owns: (node: Node) => overlay !== null && (node === overlay || overlay.contains(node)),
    accelerate(factor: number) {
      for (const { sweep } of veils) sweep.updatePlaybackRate(sweep.playbackRate * factor);
      scheduleCleanup();
    },
    dispose: () => {
      clear();
      overlay?.remove();
      stopResize();
      theme.disconnect();
      for (const event of events) root.removeEventListener(event, clear, true);
      document.removeEventListener("selectionchange", onSelection);
      motion.removeEventListener("change", clear);
    },
  };
}
