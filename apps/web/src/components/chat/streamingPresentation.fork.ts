import { STREAMING_SPEED, streamingSpeed } from "@t3tools/shared/streamingPace";

/** Shows rendered text in the DOM. Positions are fractions of what is rendered. */
export interface StreamingPresenter {
  /** Cuts newly rendered text back to what is shown. */
  sync: () => void;
  /**
   * Starts showing the next lines at `rate` of the text per millisecond, as if begun `elapsed`
   * milliseconds ago, and returns where they end. They take at least `least` ms, if text lasts.
   */
  advance: (rate: number, least: number, elapsed: number) => number;
  /** Multiplies the speed of what is still appearing. */
  accelerate: (factor: number) => void;
  showAll: () => void;
  position: () => number;
}

// The text a step shows lasts at least this long, so short lines share one.
const STEP_MS = 100;
// How long a step waits for more text than it has, such as the rest of a word.
const STARVED_MS = 150;
// React renders received text once less than about two lines of rendered text remain.
const RENDER_AHEAD = 200;
// A smaller gain in speed waits for the next step.
const RETIME = 1.25;

/** Paces received text. Each step shows whole lines, and the presenter fades them in. */
export function createStreamingPresentation(initialText: string, initiallyVisible: boolean) {
  const listeners = new Set<() => void>();
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  let presenter: StreamingPresenter | null = null;
  let source = "";
  let received = 0;
  let lastGrapheme = 0;
  // What React has rendered, or is asked to render.
  let rendered = { text: initialText, length: 0 };
  let rendering = false;
  let visible = 0;
  let speed = STREAMING_SPEED.normal;
  let step: { from: number; to: number; startedAt: number; duration: number } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let frame: number | undefined;
  let starved = false;
  let paused = false;
  let streaming = true;
  let pending = false;

  function readText(text: string) {
    const appended = text.startsWith(source);
    const from = appended && received > 0 ? lastGrapheme : 0;
    let count = from > 0 ? received - 1 : 0;
    for (const part of segmenter.segment(text.slice(from))) {
      count += 1;
      lastGrapheme = from + part.index;
    }
    source = text;
    received = count;
    return appended;
  }

  function publish() {
    const next = visible < received;
    if (pending === next) return;
    pending = next;
    for (const listener of listeners) listener();
  }

  /** Asks React to render everything received, unless it has. */
  function render() {
    if (rendered.text === source) return false;
    rendered = { text: source, length: received };
    rendering = true;
    for (const listener of listeners) listener();
    return true;
  }

  function wait(duration: number, callback: () => void) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      callback();
    }, duration);
  }

  /** Advances in the next frame, after what the current commits lead to, such as a pause. */
  function resume() {
    frame ??= requestAnimationFrame(() => {
      frame = undefined;
      advance();
    });
  }

  function halt() {
    clearTimeout(timer);
    timer = undefined;
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    step = null;
  }

  function shownAt(now: number) {
    if (!step) return visible;
    const progress = step.duration > 0 ? Math.min(1, (now - step.startedAt) / step.duration) : 1;
    return step.from + (step.to - step.from) * progress;
  }

  const paceFor = (shown: number) => streamingSpeed(speed, received - shown, Infinity);

  function endStep() {
    const late = step ? performance.now() - step.startedAt - step.duration : 0;
    visible = step?.to ?? visible;
    step = null;
    if (visible >= received) speed = STREAMING_SPEED.normal;
    publish();
    advance(Math.min(50, Math.max(0, late)));
  }

  /** Whether the next step can start. Asks React for the text it needs, or waits for more. */
  function ready() {
    if (step || paused || rendering || !presenter) return false;
    if (visible >= received) {
      // The last grapheme can grow without another one, such as an emoji taking a modifier.
      render();
      return false;
    }
    speed = paceFor(visible);
    const short = ((received - visible) * 1000) / speed < STEP_MS;
    if (streaming && short && visible > 0 && !starved) {
      if (timer === undefined)
        wait(STARVED_MS, () => {
          starved = true;
          advance();
        });
      return false;
    }
    return rendered.length - visible >= RENDER_AHEAD || !render();
  }

  function advance(late = 0) {
    if (!ready() || !presenter) return;
    starved = false;
    const from = presenter.position() * rendered.length;
    const end = presenter.advance(speed / 1000 / Math.max(1, rendered.length), STEP_MS, late);
    const to = end >= 1 ? rendered.length : end * rendered.length;
    const duration = (Math.max(0, to - from) * 1000) / speed;
    step = { from, to, startedAt: performance.now() - late, duration };
    wait(Math.max(0, duration - late), endStep);
  }

  function retime() {
    if (!step) return;
    const now = performance.now();
    const shown = shownAt(now);
    const next = paceFor(shown);
    const factor = next / speed;
    if (shown >= step.to || factor < RETIME) return;
    speed = next;
    const duration = ((step.to - shown) * 1000) / speed;
    step = { from: shown, to: step.to, startedAt: now, duration };
    presenter?.accelerate(factor);
    wait(duration, endStep);
  }

  readText(initialText);
  rendered.length = received;
  visible = initiallyVisible ? received : 0;
  pending = visible < received;

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getPending: () => pending,
    /** The text React should render: what is received, a few lines behind while enough remains. */
    getRendered: () => rendered.text,
    getProgress: () => ({
      visible: Math.floor(shownAt(performance.now())),
      received,
      complete: visible >= received,
    }),
    /** The fraction of the rendered text that shows. */
    getShare: () => (rendered.length === 0 ? 0 : Math.min(1, visible / rendered.length)),
    attach: (next: StreamingPresenter) => {
      presenter = next;
      resume();
      return () => {
        if (presenter === next) presenter = null;
      };
    },
    /** Reports a commit: what is received, and how much of it `renderedText` renders. */
    update: (
      text: string,
      {
        renderedText = text,
        immediate = false,
        paused: nextPaused = false,
        streaming: nextStreaming = true,
      }: {
        renderedText?: string;
        immediate?: boolean;
        paused?: boolean;
        streaming?: boolean;
      } = {},
    ) => {
      const appended = text === source || readText(text);
      paused = nextPaused;
      streaming = nextStreaming;
      if (renderedText === source) rendered = { text: source, length: received };
      rendering = false;
      if (immediate || !appended) {
        halt();
        visible = received;
        speed = STREAMING_SPEED.normal;
        presenter?.showAll();
        render();
        rendering = false;
        publish();
        return;
      }
      publish();
      retime();
      if (ready()) resume();
      presenter?.sync();
    },
    dispose: halt,
  };
}
