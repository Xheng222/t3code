import { expect, it, vi } from "vite-plus/test";
import { STREAMING_SPEED } from "@t3tools/shared/streamingPace";
import { createStreamingPresentation, type StreamingPresenter } from "./streamingPresentation.fork";

function fakeClock() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => setTimeout(callback, 0));
  vi.stubGlobal("cancelAnimationFrame", clearTimeout);
  return {
    [Symbol.dispose]: () => {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    },
  };
}

/** Shows `line` characters of `length` a step, as if each filled a line. */
function presenter(length: () => number, line: number) {
  let shown = 0;
  return {
    sync: vi.fn(),
    accelerate: vi.fn(),
    showAll: vi.fn(() => {
      shown = length();
    }),
    position: () => shown / length(),
    advance: vi.fn(() => {
      shown = Math.min(length(), shown + line);
      return shown / length();
    }),
  } satisfies StreamingPresenter;
}

it("paces lines within the speed limit and flushes source replacements", () => {
  using _clock = fakeClock();
  const presentation = createStreamingPresentation("A", true);
  presentation.update("A👩🏽");
  presentation.update("A👩🏽‍💻e");
  const text = `A👩🏽‍💻e\u0301Z${"x".repeat(2000)}`;
  presentation.update(text);
  expect(presentation.getProgress()).toEqual({ visible: 1, received: 2004, complete: false });
  presentation.attach(presenter(() => 2004, 80));
  vi.advanceTimersByTime(2000);
  const { visible } = presentation.getProgress();
  expect(visible).toBeGreaterThanOrEqual(STREAMING_SPEED.normal * 2);
  expect(visible).toBeLessThanOrEqual(1 + STREAMING_SPEED.maximum * 2);
  expect(presentation.getPending()).toBe(true);
  presentation.update(text, { immediate: true });
  expect(presentation.getProgress()).toEqual({ visible: 2004, received: 2004, complete: true });
  expect(vi.getTimerCount()).toBe(0);
  presentation.update("replacement");
  expect(presentation.getProgress()).toEqual({ visible: 11, received: 11, complete: true });
});

it("speeds up a line that is appearing once more text waits behind it", () => {
  using _clock = fakeClock();
  const text = "x".repeat(80);
  let received = text.length;
  const presentation = createStreamingPresentation(text, false);
  const lines = presenter(() => received, 80);
  presentation.attach(lines);
  presentation.update(text);
  vi.advanceTimersByTime(500);
  expect(presentation.getProgress().visible).toBe(STREAMING_SPEED.normal / 2);
  received = 1000;
  presentation.update("x".repeat(received));
  expect(lines.accelerate).toHaveBeenCalledExactlyOnceWith(
    STREAMING_SPEED.maximum / STREAMING_SPEED.normal,
  );
  vi.advanceTimersByTime(200);
  expect(presentation.getProgress().visible).toBe(80);
});

it("renders received text a few lines ahead and waits for the rest of a word", () => {
  using _clock = fakeClock();
  const presentation = createStreamingPresentation("", false);
  let rendered = "";
  const lines = presenter(() => Math.max(1, rendered.length), 80);
  presentation.attach(lines);
  const receive = (text: string) => {
    presentation.update(text, { renderedText: rendered });
    if (rendered === presentation.getRendered()) return;
    rendered = presentation.getRendered();
    presentation.update(text, { renderedText: rendered });
  };
  receive("x".repeat(600));
  expect(rendered).toHaveLength(600);
  receive("x".repeat(700));
  expect(rendered).toHaveLength(600);
  vi.advanceTimersByTime(10_000);
  expect(presentation.getRendered()).toHaveLength(700);

  receive("x".repeat(700));
  vi.advanceTimersByTime(10_000);
  expect(presentation.getPending()).toBe(false);
  lines.advance.mockClear();
  receive("x".repeat(702));
  vi.advanceTimersByTime(100);
  expect(lines.advance).not.toHaveBeenCalled();
  vi.advanceTimersByTime(100);
  receive("x".repeat(702));
  vi.advanceTimersByTime(0);
  expect(lines.advance).toHaveBeenCalledOnce();

  // An emoji completed by a later packet keeps the count.
  receive(`${"x".repeat(702)}👩`);
  vi.advanceTimersByTime(10_000);
  receive(`${"x".repeat(702)}👩`);
  vi.advanceTimersByTime(10_000);
  expect(presentation.getPending()).toBe(false);
  receive(`${"x".repeat(702)}👩‍💻`);
  expect(presentation.getRendered()).toMatch(/👩‍💻$/u);
});

it("shows an existing snapshot at once, holds while paused, and stops on disposal", () => {
  using _clock = fakeClock();
  const presentation = createStreamingPresentation("existing reply", true);
  expect(presentation.getPending()).toBe(false);
  const text = `existing reply with ${"new content ".repeat(20)}`;
  const lines = presenter(() => text.length, 80);
  presentation.attach(lines);
  presentation.update(text, { paused: true });
  vi.advanceTimersByTime(1000);
  expect(presentation.getProgress().visible).toBe(14);
  expect(presentation.getPending()).toBe(true);
  expect(lines.advance).not.toHaveBeenCalled();
  presentation.update(text);
  vi.advanceTimersByTime(0);
  expect(lines.advance).toHaveBeenCalledOnce();
  presentation.dispose();
  expect(vi.getTimerCount()).toBe(0);
});
