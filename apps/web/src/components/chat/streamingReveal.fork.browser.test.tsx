import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { createStreamingReveal } from "./streamingReveal.fork";

const reveal = (container: HTMLElement) => {
  container.style.cssText = "position:relative;background:rgb(20 20 20);font:16px/24px monospace";
  let share = 0;
  const presenter = createStreamingReveal(container, () => share);
  return {
    ...presenter,
    /** Tells the reveal what the pacing holds as shown. */
    showed: (next: number) => {
      share = next;
    },
    [Symbol.dispose]: presenter.dispose,
  };
};
const veils = (container: HTMLElement) =>
  container.querySelectorAll("[data-streaming-fade-overlay] > *").length;

it("preserves graphemes and selection while received text grows", async () => {
  const message = (text: string) => <p>{text}</p>;
  await using screen = await render(message("A👩🏽‍💻e\u0301Z"));
  using presenter = reveal(screen.container);
  const paragraph = screen.container.querySelector("p")!;
  expect(paragraph.textContent).toBe("");
  expect(presenter.advance(0.001, 100, 0)).toBe(1);
  expect(paragraph.textContent).toBe("A👩🏽‍💻e\u0301Z");
  await screen.rerender(message("A👩🏽‍💻e\u0301ZX"));
  await vi.waitFor(() => expect(paragraph.textContent).toBe("A👩🏽‍💻e\u0301Z"));
  expect(presenter.position()).toBe(4 / 5);
  const text = paragraph.firstChild as Text;
  const selection = window.getSelection()!;
  selection.setBaseAndExtent(text, 0, text, 1);
  try {
    presenter.advance(0.001, 100, 0);
    expect(paragraph.textContent).toBe("A👩🏽‍💻e\u0301ZX");
    expect(selection.toString()).toBe("A");
    await screen.rerender(message("A👩🏽‍💻e\u0301ZXY"));
    await vi.waitFor(() => expect(paragraph.textContent).toBe("A👩🏽‍💻e\u0301ZX"));
    selection.setBaseAndExtent(text, text.data.length, text, 0);
    presenter.showAll();
    expect(paragraph.textContent).toBe("A👩🏽‍💻e\u0301ZXY");
    expect(selection.toString()).toBe("A👩🏽‍💻e\u0301ZX");
  } finally {
    selection.removeAllRanges();
  }
});

it("shows code that mounts once everything has shown", async () => {
  await using screen = await render(<p>text</p>);
  using presenter = reveal(screen.container);
  presenter.showed(presenter.advance(0.001, 100, 0));
  await screen.rerender(
    <>
      <p>text</p>
      <pre>highlighted</pre>
    </>,
  );
  const code = screen.container.querySelector("pre")!;
  await vi.waitFor(() => expect(code.checkVisibility()).toBe(true));
  expect(code.textContent).toBe("highlighted");
});

it("shows whole lines under one veil each, across the elements of a line", async () => {
  await using screen = await render(
    <div>
      <p style={{ width: "12ch" }}>
        one <strong>two</strong> three four five
      </p>
      <p>six</p>
    </div>,
  );
  using presenter = reveal(screen.container);
  const [first, second] = screen.container.querySelectorAll("p");
  const total = "one two three four fivesix".length;
  expect(second!.style.display).toBe("none");
  const shown = [];
  for (let step = 0; step < 4; step += 1) {
    const end = presenter.advance(1 / total, 1, 0);
    shown.push([first!.textContent!.trimEnd(), second!.textContent, veils(screen.container)]);
    if (end === 1) break;
  }
  expect(shown).toEqual([
    ["one two", "", 1],
    ["one two three four", "", 2],
    ["one two three four five", "", 3],
    ["one two three four five", "six", 4],
  ]);
  expect(second!.style.display).toBe("");
  screen.container.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  expect(veils(screen.container)).toBe(0);
});
