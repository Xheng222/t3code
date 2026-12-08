import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { WorkLogIcon } from "./WorkLog";

export type HeaderLine = { text: string; icon?: ReactNode };

// The motion of a tail entry's height, which moves on the timeline's own clock.
const ROLL = {
  duration: 250,
  easing: "cubic-bezier(0.25, 1, 0.5, 1)",
  fill: "both",
} satisfies KeyframeAnimationOptions;

const words = new Intl.Segmenter(undefined, { granularity: "word" });

function changedWords(from: string, to: string) {
  const before = Array.from(words.segment(from), (word) => word.segment);
  const after = Array.from(words.segment(to), (word) => word.segment);
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before[start] === after[start]) start += 1;
  let end = 0;
  while (end < shorter - start && before.at(-1 - end) === after.at(-1 - end)) end += 1;
  return {
    start: after.slice(0, start).join(""),
    leaving: before.slice(start, before.length - end).join(""),
    arriving: after.slice(start, after.length - end).join(""),
    end: after.slice(after.length - end).join(""),
  };
}

/**
 * Rolls a changed label up a line, as entries move in the tail under it. Words both labels open or
 * close with stay, and the indicator follows the label's end. `replaces` is a line shown before
 * the first.
 */
export function useLabelRoll({ text, icon }: HeaderLine, replaces: HeaderLine | null) {
  const [shown, setShown] = useState({ text, icon, from: replaces });
  if (shown.text !== text) setShown({ text, icon, from: { text: shown.text, icon: shown.icon } });
  const { from } = shown;
  const labelRef = useRef<HTMLSpanElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures both labels before paint, then plays web animations over them
  useLayoutEffect(() => {
    const label = labelRef.current;
    if (from === null || !label) return;
    const parts = (name: string) => [
      ...label.querySelectorAll<HTMLElement>(`[data-label-roll="${name}"]`),
    ];
    const rest = () => setShown((current) => ({ ...current, from: null }));
    const width = (name: string) => parts(name)[0]!.getBoundingClientRect().width;
    const shift = width("leaving") - width("arriving");
    const right = parts("end")[0]!.getBoundingClientRect().right;
    const room = label.closest("[data-timeline-root]")!.getBoundingClientRect().right;
    // A label too long for its line shows an ellipsis, which the parts cannot.
    const cut = right > label.getBoundingClientRect().right + 1 || right + shift > room;
    if (cut || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return rest();
    const slide = { translate: [`${shift}px 0`, "0 0"] };
    const play = (elements: (HTMLElement | null)[], frames: PropertyIndexedKeyframes) =>
      elements.flatMap((element) => element?.animate(frames, ROLL) ?? []);
    const animations = [
      ...play(parts("leaving"), { translate: ["0 0", "0 -100%"], opacity: [1, 0] }),
      ...play(parts("arriving"), { translate: ["0 100%", "0 0"], opacity: [0, 1] }),
      ...play(parts("end"), slide),
      ...play([indicatorRef.current], slide),
    ];
    animations[0]!.addEventListener("finish", rest);
    return () => {
      for (const animation of animations) animation.cancel();
    };
  }, [from]);
  return { from, labelRef, indicatorRef };
}

function LineIcon({ icon }: { icon: ReactNode }) {
  return icon ? (
    <span className="-ms-0.5 me-2">
      <WorkLogIcon>{icon}</WorkLogIcon>
    </span>
  ) : null;
}

/** The line at rest, or while it rolls in place of `from`, the parts that move. */
export function RollingLine({ text, icon, from }: HeaderLine & { from: HeaderLine | null }) {
  if (from === null)
    return (
      <>
        <LineIcon icon={icon} />
        {text}
      </>
    );
  // An icon that comes or goes moves every word, so the whole line rolls with it.
  const iconStays = Boolean(icon) === Boolean(from.icon);
  const { start, leaving, arriving, end } = iconStays
    ? changedWords(from.text, text)
    : { start: "", leaving: from.text, arriving: text, end: "" };
  return (
    <>
      {iconStays ? <LineIcon icon={icon} /> : null}
      {start}
      <span className="relative inline-block whitespace-pre">
        <span data-label-roll="arriving" className="inline-block">
          {iconStays ? null : <LineIcon icon={icon} />}
          {arriving}
        </span>
        <span data-label-roll="leaving" className="absolute start-0 top-0">
          {iconStays ? null : <LineIcon icon={from.icon} />}
          {leaving}
        </span>
      </span>
      <span data-label-roll="end" className="inline-block whitespace-pre">
        {end}
      </span>
    </>
  );
}
