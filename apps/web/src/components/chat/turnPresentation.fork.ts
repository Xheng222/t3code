import type { RunId } from "@t3tools/contracts/baseSchemas";
import { useState } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { workLogEntryIsToolLike, type TimelineEntry } from "../../session-logic";
import type { ChatMessage } from "../../types";
import { messageIsSteer, type MessagesTimelineRow } from "./MessagesTimeline.logic";

function isProcessContent(entry: TimelineEntry) {
  if (entry.kind === "message") return entry.message.role === "assistant";
  if (
    entry.kind === "proposed-plan" ||
    entry.kind === "html-render" ||
    entry.kind === "home-widget" ||
    entry.kind === "mcp-app" ||
    entry.kind === "sent-message"
  )
    return true;
  if (entry.kind === "event") return entry.projectedItem.item.type === "subagent";
  if (
    entry.kind !== "work" ||
    entry.entry.questionAnswer !== undefined ||
    entry.entry.tone === "error"
  )
    return false;
  const { itemType } = entry.entry;
  if (
    itemType === "approval_request" ||
    itemType === "user_input_request" ||
    itemType === "todo_list" ||
    itemType === "notification" ||
    itemType === "error" ||
    itemType === "system_notice"
  )
    return false;
  return itemType === "reasoning" || workLogEntryIsToolLike(entry.entry);
}

function messageIsPresenting(
  message: ChatMessage,
  completed: ReadonlyMap<string, number>,
  pending: ReadonlySet<string>,
) {
  // Source replacements display immediately; only appended text can need more reveal.
  const presented = completed.get(message.id);
  return (
    Boolean(message.streaming) ||
    pending.has(message.id) ||
    presented === undefined ||
    presented < message.text.length
  );
}

export function holdTurnContent(
  entries: ReadonlyArray<TimelineEntry>,
  held: ReadonlyArray<TimelineEntry>,
) {
  const previous = new Map(held.map((entry) => [entry.id, entry]));
  return entries.flatMap((entry) => {
    if (!isProcessContent(entry)) return [entry];
    const existing = previous.get(entry.id);
    return existing ? [existing] : [];
  });
}
export function admitTurnContent(
  entries: ReadonlyArray<TimelineEntry>,
  completed: ReadonlyMap<string, number>,
  pending: ReadonlySet<string>,
  latestRunId: RunId | null,
) {
  let blocked = false;
  let shown: TimelineEntry[] | undefined;
  for (const [index, entry] of entries.entries()) {
    if (entry.kind === "message" && entry.message.role === "user" && !messageIsSteer(entry.message))
      blocked = false;
    if (blocked && isProcessContent(entry)) {
      shown ??= entries.slice(0, index);
      continue;
    }
    shown?.push(entry);
    if (
      entry.kind === "message" &&
      entry.message.role === "assistant" &&
      (pending.has(entry.message.id) ||
        entry.message.streaming ||
        (latestRunId !== null && entry.message.runId === latestRunId))
    ) {
      blocked = messageIsPresenting(entry.message, completed, pending);
    }
  }
  return shown ?? entries;
}

export function useTurnPresentation({
  identity,
  entries: source,
  latestRunId,
  isWorking,
  immediate: immediateInput,
  paused,
  synced,
}: {
  identity: string;
  entries: ReadonlyArray<TimelineEntry>;
  latestRunId: RunId | null;
  isWorking: boolean;
  immediate: boolean;
  paused: boolean;
  /** False while the entries are a copy held from before the thread's detail synced. */
  synced: boolean;
}) {
  const [held, setHeld] = useState({ identity, entries: source });
  if (held.identity !== identity || (!paused && held.entries !== source))
    setHeld({ identity, entries: source });
  const hydrated = synced && source.length > 0;
  const createVisit = () => ({
    identity,
    hydrated,
    seen: new Set<string>(
      source.flatMap((entry) =>
        entry.kind === "message" && entry.message.role === "assistant" ? [entry.message.id] : [],
      ),
    ),
    completed: new Map<string, number>(
      source.flatMap((entry) =>
        entry.kind === "message" && entry.message.role === "assistant"
          ? [[entry.message.id, entry.message.text.length] as const]
          : [],
      ),
    ),
    pending: new Set<string>(),
    // Replies revealing while their source streams. The source already marks them as presenting, so
    // joining renders nothing; they turn pending as it ends.
    live: new Set<string>(),
    startedRuns: new Set<RunId>(),
  });
  const [state, setState] = useState(createVisit);
  let visit = state;
  // The visit starts from the first synced entries; everything shown before is history.
  if (
    visit.identity !== identity ||
    (!visit.hydrated &&
      (hydrated ||
        source.some(
          (entry) =>
            entry.kind === "message" &&
            entry.message.role === "assistant" &&
            !visit.seen.has(entry.message.id),
        )))
  ) {
    visit = createVisit();
    setState(visit);
  }
  const immediate = immediateInput || !visit.hydrated;
  const entries =
    paused && held.identity === identity && !immediate
      ? holdTurnContent(source, held.entries)
      : source;
  const ended = entries.flatMap((entry) =>
    entry.kind === "message" &&
    !entry.message.streaming &&
    visit.live.has(entry.message.id) &&
    !visit.pending.has(entry.message.id)
      ? [entry.message.id]
      : [],
  );
  if (ended.length > 0) {
    visit = { ...visit, pending: new Set([...visit.pending, ...ended]) };
    setState(visit);
  }
  const onPendingChange = useStableCallback(
    (messageId: string, pending: boolean, textLength: number) => {
      const source = entries.find(
        (candidate) => candidate.kind === "message" && candidate.message.id === messageId,
      );
      const message = source?.kind === "message" ? source.message : undefined;
      if (!pending) visit.live.delete(messageId);
      else if (message?.streaming) visit.live.add(messageId);
      setState((current) => {
        if (current.identity !== identity) return current;
        if (pending && message?.streaming) {
          if (!message.runId || current.startedRuns.has(message.runId)) return current;
          return { ...current, startedRuns: new Set([...current.startedRuns, message.runId]) };
        }
        if (
          current.pending.has(messageId) === pending &&
          (pending || current.completed.get(messageId) === textLength)
        )
          return current;
        if (!message && !current.pending.has(messageId)) return current;
        const nextPending = new Set(current.pending);
        const completed = new Map(current.completed);
        const startedRuns = new Set(current.startedRuns);
        if (pending) {
          nextPending.add(messageId);
          if (message?.runId) startedRuns.add(message.runId);
        } else {
          nextPending.delete(messageId);
          completed.set(messageId, textLength);
        }
        return { ...current, pending: nextPending, completed, startedRuns };
      });
    },
  );
  const presentingRunIds = new Set<RunId>();
  if (isWorking && latestRunId !== null && visit.startedRuns.has(latestRunId)) {
    presentingRunIds.add(latestRunId);
  }
  for (const entry of entries) {
    if (entry.kind !== "message" || entry.message.role !== "assistant" || !entry.message.runId)
      continue;
    if (
      (entry.message.runId === latestRunId || visit.startedRuns.has(entry.message.runId)) &&
      messageIsPresenting(entry.message, visit.completed, visit.pending)
    ) {
      presentingRunIds.add(entry.message.runId);
    }
  }
  const startedRuns = [...visit.startedRuns].filter((runId) => presentingRunIds.has(runId));
  if (startedRuns.length !== visit.startedRuns.size) {
    setState({ ...visit, startedRuns: new Set(startedRuns) });
  }
  const admittedEntries = immediate
    ? entries
    : admitTurnContent(entries, visit.completed, visit.pending, latestRunId);
  return {
    visit,
    onPendingChange,
    entries: admittedEntries,
    presentingRunIds: immediate ? new Set<RunId>() : presentingRunIds,
  };
}

function createRevealingRowsProjector() {
  const revealing = new WeakMap<MessagesTimelineRow, MessagesTimelineRow>();
  let last: {
    source: MessagesTimelineRow[];
    pending: ReadonlySet<string>;
    rows: MessagesTimelineRow[];
  } | null = null;
  return (source: MessagesTimelineRow[], pending: ReadonlySet<string>) => {
    if (last?.source === source && last.pending === pending) return last.rows;
    const reveals = (row: MessagesTimelineRow) =>
      row.kind === "message" && pending.has(row.message.id);
    const rows = source.some(reveals)
      ? source.map((row) => {
          if (!reveals(row)) return row;
          const own = revealing.get(row) ?? { ...row };
          revealing.set(row, own);
          return own;
        })
      : source;
    last = { source, pending, rows };
    return rows;
  };
}

/** Gives the row of each pending reply an identity of its own, so only it renders for the change. */
export function useRevealingRows(source: MessagesTimelineRow[], pending: ReadonlySet<string>) {
  const [project] = useState(createRevealingRowsProjector);
  return project(source, pending);
}
