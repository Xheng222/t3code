import { msg, select, useMessages } from "gt-react";
import { useLayoutEffect, useEffectEvent, useRef, useState } from "react";
import type { TimelineEntry, WorkLogEntry } from "../../session-logic";
import {
  messageIsSteer,
  workEntryIsActiveTurnActivity,
  type MessagesTimelineRow,
} from "./MessagesTimeline.logic";
import {
  currentStep,
  processActivityLabel,
  workEntryIsPlaceholder,
  workGroupEntryRows,
  type WorkWaitingRow,
} from "./MessagesTimeline.logic.fork";

const MIN_ACTIVITY_DURATION_MS = 600;
const MIN_HEADER_DURATION_MS = 1000;
/** Entries a collapsed live group shows, ending at its paced entry. */
export const LIVE_TAIL_ENTRIES = 6;
const WAITING_VERBS = [
  "cogitating",
  "pondering",
  "contemplating",
  "reflecting",
  "mulling",
  "deliberating",
  "puzzling",
  "scheming",
  "brewing",
  "ideating",
  "sketching",
  "crafting",
  "distilling",
  "untangling",
  "weaving",
  "hatching",
  "fermenting",
  "simmering",
  "marinating",
  "noodling",
] as const;

/** The row keeps the verb, so the derived rows stay language-independent and comparable. */
export function waitingResponseVerb(turnKey: string): string {
  let hash = 0;
  for (let index = 0; index < turnKey.length; index += 1) {
    hash = (Math.imul(hash, 31) + turnKey.charCodeAt(index)) | 0;
  }
  return WAITING_VERBS[(hash >>> 0) % WAITING_VERBS.length]!;
}

export function waitingResponseLabel(verb: string) {
  return msg({ context: "playful status shown before the agent starts responding" })`${select(
    { verb },
    {
      cogitating: "Cogitating",
      pondering: "Pondering",
      contemplating: "Contemplating",
      reflecting: "Reflecting",
      mulling: "Mulling",
      deliberating: "Deliberating",
      puzzling: "Puzzling",
      scheming: "Scheming",
      brewing: "Brewing",
      ideating: "Ideating",
      sketching: "Sketching",
      crafting: "Crafting",
      distilling: "Distilling",
      untangling: "Untangling",
      weaving: "Weaving",
      hatching: "Hatching",
      fermenting: "Fermenting",
      simmering: "Simmering",
      marinating: "Marinating",
      other: "Noodling",
    },
  )}`;
}

/** While `waiting`, calls `advance` once `key` has been on screen for `duration`. */
function useMinimumDuration(key: string, duration: number, waiting: boolean, advance: () => void) {
  const timing = useRef<{ key: string; shownAt: number } | null>(null);
  const onElapsed = useEffectEvent(advance);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the visible interval at commit and cancels pending switches on activity or thread changes
  useLayoutEffect(() => {
    const now = performance.now();
    if (timing.current?.key !== key) timing.current = { key, shownAt: now };
    if (!waiting) return;
    const remaining = timing.current.shownAt + duration - now;
    if (remaining <= 0) {
      onElapsed();
      return;
    }
    const timer = setTimeout(onElapsed, remaining);
    return () => clearTimeout(timer);
  }, [key, duration, waiting]);
}

/**
 * Leaves out the call the agent is writing, so it shows with the text it keeps. A command's
 * description follows it, and a command that gets none shows after a short wait.
 */
export function useWrittenEntries(
  entries: ReadonlyArray<TimelineEntry>,
): ReadonlyArray<TimelineEntry> {
  const [writingId, setWritingId] = useState<string | null>(null);
  const writing = entries.findLast((entry) => {
    if (entry.kind !== "work") return false;
    if (workEntryIsPlaceholder(entry.entry)) return true;
    const item = entry.entry.structuredPayload;
    return (
      entry.id === writingId &&
      entry.entry.toolLifecycleStatus === "inProgress" &&
      item?.type === "command_execution" &&
      !item.description
    );
  });
  const placeholder = writing?.kind === "work" && workEntryIsPlaceholder(writing.entry);
  if (writing && placeholder && writing.id !== writingId) setWritingId(writing.id);
  useMinimumDuration(
    `${writing?.id ?? ""}\0${placeholder}`,
    MIN_ACTIVITY_DURATION_MS,
    writing !== undefined && !placeholder,
    () => setWritingId(null),
  );
  return writing ? entries.filter((entry) => entry !== writing) : entries;
}

function usePacedActivity<T>({
  identity,
  items,
  getId,
  getRevision,
  immediate,
  paused,
}: {
  identity: string;
  items: ReadonlyArray<T>;
  getId: (item: T) => string;
  getRevision?: (item: T) => string | undefined;
  immediate: boolean;
  paused: boolean;
}) {
  const latest = items.at(-1);
  const latestId = latest === undefined ? undefined : getId(latest);
  const [state, setState] = useState(() => ({ identity, id: latestId }));
  let shown = state;
  const missing =
    state.id !== undefined &&
    state.id !== latestId &&
    !items.some((item) => getId(item) === state.id);
  if (
    state.identity !== identity ||
    missing ||
    (state.id !== latestId && (immediate || state.id === undefined))
  ) {
    shown = { identity, id: latestId };
    setState(shown);
  }
  const selected = shown.id === latestId ? latest : items.find((item) => getId(item) === shown.id);
  const revision = selected === undefined ? undefined : getRevision?.(selected);
  useMinimumDuration(
    `${identity}\0${shown.id ?? ""}\0${revision ?? ""}`,
    MIN_ACTIVITY_DURATION_MS,
    shown.id !== latestId && !immediate && !paused,
    () => setState({ identity, id: latestId }),
  );

  return selected;
}

/**
 * The label of a live group's header. A step keeps its label for a while after it ends, so quick
 * steps in a row read as one activity, and then the agent is thinking. Every label stays long
 * enough to read.
 */
export function useLiveHeaderLabel(step: WorkLogEntry, running: boolean) {
  const m = useMessages();
  const thinking = m(msg("Thinking"));
  // A step that ended before the header mounted has no label left to keep.
  const [restedStepId, setRestedStepId] = useState(running ? null : step.id);
  const resting = !running && restedStepId === step.id;
  const latest = resting ? thinking : processActivityLabel(step, m);
  const [shown, setShown] = useState(latest);
  useMinimumDuration(`${step.id}\0${running}`, MIN_HEADER_DURATION_MS, !running && !resting, () =>
    setRestedStepId(step.id),
  );
  useMinimumDuration(shown, MIN_HEADER_DURATION_MS, shown !== latest, () => setShown(latest));
  return shown;
}

export function usePacedActivityRows(
  rows: MessagesTimelineRow[],
  identity: string,
  immediate: boolean,
  paused: boolean,
) {
  const group = rows.find((row) => row.kind === "work-live");
  const entry = usePacedActivity({
    identity: `${identity}\0${group?.groupId ?? ""}`,
    items: group?.groupedEntries ?? [],
    getId: (item) => item.id,
    // A thought can receive its final paragraph in the same batch as the next tool.
    getRevision: (item) => (item.itemType === "reasoning" ? item.detail : undefined),
    immediate: immediate || !group || group.expanded,
    paused,
  });
  return withLiveTail(rows, entry);
}

/**
 * Points the live group at `entry`, its paced entry. Collapsed, it lists the last entries up to
 * that one under its header; expanded, its rows already list them all. Only the turn's last
 * process group keeps its window, so any later process group closes the earlier one's.
 */
export function withLiveTail(rows: MessagesTimelineRow[], entry?: WorkLogEntry) {
  const last = rows.findLastIndex((row) => row.kind === "work-live" || row.kind === "work-toggle");
  const index = rows.findIndex((row) => row.kind === "work-live");
  const group = rows[index];
  if (group?.kind !== "work-live") return rows;
  const superseded = index < last;
  const end =
    superseded || !entry
      ? group.groupedEntries.length
      : group.groupedEntries.findIndex((item) => item.id === entry.id) + 1;
  const step = currentStep(group.groupedEntries.slice(0, end)) ?? group.entry;
  const header = { ...group, entry: step, active: workEntryIsActiveTurnActivity(step) };
  if (group.expanded || superseded) {
    if (step.id === group.entry.id) return rows;
    return rows.toSpliced(index, 1, header);
  }
  // Each entry gives at least one row, so the last entries give the last rows.
  const tail = workGroupEntryRows(
    group.groupId,
    group.groupedEntries,
    false,
    group.groupedEntries.slice(Math.max(0, end - LIVE_TAIL_ENTRIES), end),
    true,
  )
    .slice(-LIVE_TAIL_ENTRIES)
    .map((row, position, all) => ({
      ...row,
      continuesWorkLog: position < all.length - 1 || group.continuesWorkLog === true,
    }));
  return rows.toSpliced(
    index,
    1,
    { ...header, continuesWorkLog: tail.length > 0 || group.continuesWorkLog === true },
    ...tail,
  );
}

/** A steer the agent has not read, which rows keep below the work still running. */
export function isUnreadSteer(item: TimelineEntry | MessagesTimelineRow) {
  return (
    item.kind === "message" &&
    messageIsSteer(item.message) &&
    (item.projectedItem?.item.status === "pending" || "optimistic" in item)
  );
}

type WaitingActivity = Omit<WorkWaitingRow, "kind" | "id"> | null;

export function deriveProcessGroupRows(
  rows: MessagesTimelineRow[],
  waiting: WaitingActivity,
  pendingMessageId: string | null,
) {
  const result: MessagesTimelineRow[] = [];
  const statusCounts = new Map<string, number>();
  // Rows before any boundary belong to a turn the history window cut off. Keyed by the first
  // row's group, they keep their ids while it runs and never hand them to the rows earlier
  // history puts first.
  const head = rows[0];
  const headKey = head && "groupId" in head && head.groupId ? head.groupId : head?.id;
  let boundary = `start:${headKey ?? ""}`;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]!;
    if (row.kind === "working" || row.kind === "turn-fold") {
      const ordinal = statusCounts.get(boundary) ?? 0;
      statusCounts.set(boundary, ordinal + 1);
      result.push({
        ...row,
        id: `turn-status:${boundary}${ordinal === 0 ? "" : `:${ordinal}`}`,
      });
      continue;
    }
    if (row.kind === "work-live" || row.kind === "work-toggle") {
      result.push({ ...row, id: `process:${boundary}` });
      boundary = row.groupId;
    } else if (row.kind !== "viewed-images") {
      // A viewed image shows in its entry, not in a strip under the group.
      result.push(row);
      if (!(row.kind === "work" && row.groupId) && !isUnreadSteer(row)) boundary = row.id;
    }
  }
  const unreadSteers = result.splice(result.findLastIndex((row) => !isUnreadSteer(row)) + 1);
  const tail = result.at(-1);
  if (
    waiting &&
    tail?.kind === "message" &&
    tail.message.role === "user" &&
    tail.message.id === pendingMessageId
  ) {
    result.push({ kind: "working", id: `turn-status:${tail.id}`, createdAt: tail.createdAt });
  }
  if (
    waiting &&
    (!tail || tail.kind === "working" || tail.kind === "message" || tail.kind === "sent-message")
  ) {
    result.push({ kind: "work-waiting", id: `process:${boundary}`, ...waiting });
  }
  result.push(...unreadSteers);
  return result;
}
