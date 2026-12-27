import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { expect, it, vi } from "vite-plus/test";
import { act, fakeTimers, render } from "../../../test/render";
import { useReportReveal, useRevealHold } from "./replyReveal.fork";
import { STREAMING_FADE_DURATION_MS } from "./streamingFade.fork";

const threadRef = {
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("thread"),
};
const TYPING: ReadonlySet<string> = new Set();

function Harness({ appearing, requests }: { appearing: boolean; requests: string[] }) {
  useReportReveal(threadRef, appearing);
  const held = useRevealHold(scopedThreadKey(threadRef), requests, TYPING);
  return <output>{requests.filter((id) => !held.has(id)).join(" ")}</output>;
}

it("shows a request once the reply before it has appeared, and keeps it through the next text", async () => {
  await using screen = await render(<Harness appearing requests={[]} />);
  using _timers = fakeTimers();
  const cards = () => screen.container.querySelector("output")!.textContent;
  const update = (appearing: boolean, requests: string[]) =>
    screen.rerender(<Harness appearing={appearing} requests={requests} />);
  await update(true, ["first"]);
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(cards()).toBe("");
  await update(false, ["first"]);
  expect(cards()).toBe("");
  await act(() => vi.advanceTimersByTimeAsync(STREAMING_FADE_DURATION_MS));
  expect(cards()).toBe("first");
  await act(() => vi.advanceTimersByTimeAsync(STREAMING_FADE_DURATION_MS));

  await update(true, ["first", "second"]);
  expect(cards()).toBe("first");
  await update(false, ["first", "second"]);
  await act(() => vi.advanceTimersByTimeAsync(STREAMING_FADE_DURATION_MS));
  expect(cards()).toBe("first second");
});
