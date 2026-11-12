import type { TimelineNavigation, TimelineViewport } from "./timelineViewport";

export const FEATHER_PX = 24;
// An animation that reaches its end wakes the main thread for its last frames, so each lasts
// longer than it shows and is cancelled.
const HOLD_MS = 2000;
// How long the timeline takes to move up by a new line.
const FOLLOW_MS = 160;
// A finished move stays until the next replaces it, which saves the frame of its removal.
const FOLLOW_KEPT_MS = 1500;
// The least the list renders past each end of the view: half its default `drawDistance`. Shorter
// motion neither shows a row the list has not mounted nor takes one in view out of its buffer.
export const SHORT_TRAVEL = 125;

export const easeOut = (t: number) => 1 - (1 - t) ** 4;
const easeOutTime = (progress: number) => 1 - (1 - progress) ** (1 / 4);

/** A device pixel. Everything glides by whole ones, since text moving by less turns blurry. */
export const pixelOf = (node: Node) => 1 / (node.ownerDocument?.defaultView?.devicePixelRatio ?? 1);
/** Describes a move over `distance` by two frames for each step it takes, so each comes on time. */
export function framesOf<T>(distance: number, pixel: number, at: (progress: number) => T) {
  const steps = Math.max(1, Math.ceil((distance / pixel) * 2));
  return Array.from({ length: steps + 1 }, (_, index) => at(index / steps));
}

/** Moves `element` vertically through `values`, given at even steps of `easeOut`'s progress. */
function move(
  element: Element,
  values: readonly number[],
  duration: number,
  property: "transform" | "translate" = "transform",
) {
  const total = duration + HOLD_MS;
  const stops: string[] = [];
  let previous: string | undefined;
  for (const [index, value] of values.entries()) {
    const next = value.toFixed(3);
    if (next === previous) continue;
    const time = ((easeOutTime(index / (values.length - 1)) * duration * 100) / total).toFixed(3);
    if (previous !== undefined) stops.push(`${previous} ${time}%`);
    stops.push(`${next} ${time}%`);
    previous = next;
  }
  if (stops.length === 1 && Number(previous) === 0) return null;
  return element.animate(
    {
      [property]:
        property === "transform" ? ["translateY(0)", "translateY(1px)"] : ["0 0", "0 1px"],
    },
    { duration: total, fill: "both", easing: `linear(${stops.join(",")},${previous} 100%)` },
  );
}

export type GlideRow = {
  /** The list's container, which clips at its top, the row in it, and the row's content. */
  container: HTMLElement;
  element: HTMLElement;
  content: HTMLElement;
  /** The height the row keeps in the layout. */
  box: number;
  /** Whether the content slides out from under the row above, or its lower edge uncovers it. */
  rolled: boolean;
};
/** How a row shows at one moment: its height, how much is hidden, and the length of its fade. */
export type GlideFrame = { height: number; hidden: number; feather: number };

/**
 * Plays rows opening and closing on the compositor, over a layout already in its final state, so
 * no frame of it reaches the main thread. `frames` holds the rows at even steps of the progress.
 */
export function glideRows({
  rows,
  after,
  frames,
  duration,
}: {
  rows: readonly GlideRow[];
  /** The containers of mounted rows below. */
  after: readonly HTMLElement[];
  frames: readonly (readonly GlideFrame[])[];
  duration: number;
}) {
  const animations: Animation[] = [];
  const play = (
    element: Element,
    value: (frame: readonly GlideFrame[], index: number) => number,
  ) => {
    const animation = move(element, frames.map(value), duration);
    if (animation) animations.push(animation);
  };
  /** What rows before `at` hide, by which the ones below show higher than their place. */
  const hiddenAbove = frames.map((frame) => {
    let sum = 0;
    return [0, ...frame.map(({ height }, at) => (sum += rows[at]!.box - height))];
  });
  const total = hiddenAbove.map((sums) => sums.at(-1)!);
  const last = frames.length - 1;

  for (const [at, { container, element, content, box, rolled }] of rows.entries()) {
    play(container, (_, index) => hiddenAbove[last]![at]! - hiddenAbove[index]![at]!);
    element.style.overflow = rolled ? "" : "clip";
    element.style.height = `${rolled ? box + FEATHER_PX : box}px`;
    element.style.marginBottom = rolled ? `${-FEATHER_PX}px` : "";
    element.style.maskImage = rolled
      ? `linear-gradient(to bottom, transparent, black ${FEATHER_PX}px)`
      : "";
    if (rolled) {
      // The fade slides in and out above the container's edge, so its mask never changes.
      play(element, (frame) => frame[at]!.feather - FEATHER_PX);
      play(content, (frame) => FEATHER_PX - frame[at]!.feather - frame[at]!.hidden);
    } else {
      play(element, (frame) => -frame[at]!.hidden);
      play(content, (frame) => frame[at]!.hidden);
    }
  }
  for (const container of after) play(container, (_, index) => total[last]! - total[index]!);

  /** How long the rows have played, which starts with their first frame. */
  const elapsed = () => Number(animations[0]?.currentTime ?? 0);
  return {
    /** How much of the layout's height the rows hide, at first and in the end. */
    hidden: { first: total[0]!, last: total[last]! },
    /** How far the scroll, already at the end, is past what shows. */
    ahead: () => {
      const progress = easeOut(Math.min(1, elapsed() / duration));
      return total[Math.round(progress * last)]! - total[last]!;
    },
    /** Moves everything with the end of the content, which the scroll already reached. */
    follow: (content: HTMLElement) => play(content, (_, index) => total[index]! - total[last]!),
    turn: (element: SVGSVGElement, from: number, to: number) => {
      const easing = frames.map((_, index) => {
        const progress = index / last;
        return `${progress.toFixed(3)} ${(easeOutTime(progress) * 100).toFixed(2)}%`;
      });
      animations.push(
        element.animate(
          { transform: [`rotate(${from}deg)`, `rotate(${to}deg)`] },
          { duration, fill: "backwards", easing: `linear(${easing.join(",")})` },
        ),
      );
    },
    elapsed,
    stop: () => {
      for (const animation of animations) animation.cancel();
    },
  };
}

/** Whether `navigation` can take the timeline away from its end. */
export const scrollsAway = (navigation: TimelineNavigation) =>
  "direction" in navigation
    ? navigation.direction === "up"
    : navigation.source !== "pointer" || navigation.onScrollbar;

/** Whether a header stays in view above its scrolled content. It would move along with the rows. */
export const hasPinnedHeader = (node: HTMLElement) =>
  node.querySelector("[data-stuck]") !== null ||
  [...node.querySelectorAll("[data-timeline-motion-row] .sticky")].some(
    (header) =>
      header.getBoundingClientRect().top - header.parentElement!.getBoundingClientRect().top > 2,
  );

const follows = new WeakMap<HTMLElement, { left: () => number; stop: () => void }>();

/**
 * Scrolls the timeline to its end `top`. It arrives at once and the compositor plays the way
 * there, since each frame of a smooth scroll makes the list and the minimap update.
 */
export function followTo(viewport: TimelineViewport, top: number, instant: boolean) {
  const node = viewport.scrollNode;
  if (instant) return node.scrollTo({ top, behavior: "instant" });
  const row = node.querySelector("[data-timeline-motion-row]");
  const content = row?.parentElement?.parentElement;
  const playing = follows.get(node);
  const distance = top - node.scrollTop + (playing?.left() ?? 0);
  // The footer stays, so rows moving over it leave the end where it is.
  const room = content?.parentElement
    ? content.parentElement.getBoundingClientRect().bottom - content.getBoundingClientRect().bottom
    : 0;
  const smooth = distance > Math.min(SHORT_TRAVEL, room) || hasPinnedHeader(node);
  if (!content || distance <= 0 || smooth) return node.scrollTo({ top, behavior: "smooth" });
  // In this order, scrolling finds the layout as it was just read.
  node.scrollTo({ top, behavior: "instant" });
  playing?.stop();
  const pixel = pixelOf(node);
  const values = framesOf(
    distance,
    pixel,
    (progress) => Math.round((distance * (1 - progress)) / pixel) * pixel,
  );
  const startedAt = performance.now();
  const left = () =>
    distance * (1 - easeOut(Math.min(1, (performance.now() - startedAt) / FOLLOW_MS)));
  // Rows gliding at the same time move by `transform`.
  const animation = move(content, values, FOLLOW_MS, "translate");
  const stop = () => {
    animation?.cancel();
    clearTimeout(timer);
    unsubscribe();
    follows.delete(node);
  };
  const timer = setTimeout(stop, FOLLOW_KEPT_MS);
  const unsubscribe = viewport.subscribe((navigation) => {
    if (!scrollsAway(navigation)) return;
    // The way back starts from what shows.
    const rest = Math.round(left() / pixel) * pixel;
    stop();
    if (rest > 0) node.scrollTop -= rest;
  });
  follows.set(node, { left, stop });
}

/** Ends the move, such as when the timeline shows another thread. */
export const stopFollow = (node: HTMLElement) => follows.get(node)?.stop();
