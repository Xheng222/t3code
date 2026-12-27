import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { STREAMING_FADE_DURATION_MS } from "./streamingFade.fork";

/** The replies of each thread that have received text still to show. */
const reveals = new Map<string, Set<object>>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const NONE: ReadonlySet<string> = new Set();

function report(threadKey: string) {
  const reveal = {};
  const own = reveals.get(threadKey) ?? new Set();
  reveals.set(threadKey, own.add(reveal));
  for (const listener of listeners) listener();
  return () => {
    own.delete(reveal);
    if (own.size === 0 && reveals.get(threadKey) === own) reveals.delete(threadKey);
    for (const listener of listeners) listener();
  };
}

/** Reports a reply of the thread as still appearing, until its last characters have faded in. */
export function useReportReveal(threadRef: ScopedThreadRef | null | undefined, active: boolean) {
  const threadKey = threadRef ? scopedThreadKey(threadRef) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the composer, outside the timeline, about text the DOM presenter still has to show
  useLayoutEffect(() => {
    if (!active || threadKey === null) return;
    const end = report(threadKey);
    return () => void setTimeout(end, STREAMING_FADE_DURATION_MS);
  }, [active, threadKey]);
}

/**
 * Adds the requests that arrived while the thread's reply was still appearing to `held`, so their
 * card comes after the text that leads to it. A card that has shown stays.
 */
export function useRevealHold(
  threadKey: string,
  requestIds: readonly string[],
  held: ReadonlySet<string>,
): ReadonlySet<string> {
  const requestsKey = JSON.stringify(requestIds);
  const waiting = useSyncExternalStore(
    subscribe,
    () => requestIds.length > 0 && reveals.has(threadKey),
  );
  const [shown, setShown] = useState(NONE);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- text that arrives together with a request starts to appear right after it, so a card counts as shown only a moment later
  useEffect(() => {
    if (waiting) return;
    const timer = setTimeout(
      () => setShown(new Set(JSON.parse(requestsKey) as string[])),
      STREAMING_FADE_DURATION_MS,
    );
    return () => clearTimeout(timer);
  }, [waiting, requestsKey]);
  const added = waiting ? requestIds.filter((id) => !shown.has(id)) : [];
  return added.length === 0 ? held : new Set([...held, ...added]);
}
