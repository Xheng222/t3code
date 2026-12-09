import { msg, select } from "gt-react";
import { useLayoutEffect, useEffectEvent, useRef, useState } from "react";
import { workEntryIsActiveTurnActivity, type MessagesTimelineRow } from "./MessagesTimeline.logic";
import { workGroupEntryRows } from "./MessagesTimeline.logic.fork";
import type { WorkLogEntry } from "../../session-logic";

const MIN_ACTIVITY_DURATION_MS = 600;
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

export function usePacedActivity<T>({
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
  const timing = useRef<{
    identity: string;
    id: string | undefined;
    revision: string | undefined;
    shownAt: number;
  } | null>(null);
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
  const waiting = shown.id !== latestId;
  const advance = useEffectEvent((expectedIdentity: string, expectedId: string | undefined) => {
    if (identity !== expectedIdentity) return;
    setState((current) =>
      current.identity === expectedIdentity && current.id === expectedId
        ? { identity, id: latestId }
        : current,
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the visible interval at commit and cancels pending switches on activity or thread changes
  useLayoutEffect(() => {
    const now = performance.now();
    if (
      timing.current?.identity !== identity ||
      timing.current.id !== shown.id ||
      timing.current.revision !== revision
    ) {
      timing.current = { identity, id: shown.id, revision, shownAt: now };
    }
    if (!waiting || immediate || paused) return;
    const remaining = timing.current.shownAt + MIN_ACTIVITY_DURATION_MS - now;
    if (remaining <= 0) {
      advance(identity, shown.id);
      return;
    }
    const timer = setTimeout(() => advance(identity, shown.id), remaining);
    return () => clearTimeout(timer);
  }, [identity, shown.id, revision, waiting, immediate, paused]);

  return selected;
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

const activeSubagentGroup = (
  row: MessagesTimelineRow,
): row is Extract<MessagesTimelineRow, { kind: "event" }> =>
  row.kind === "event" && row.processGroupActive === true;

/**
 * Points the live group at `entry`, its paced entry. Collapsed, it lists the last entries up to
 * that one under its header; expanded, its rows already list them all. Only the turn's last
 * process group keeps its window, so any later process group closes the earlier one's.
 */
export function withLiveTail(rows: MessagesTimelineRow[], entry?: WorkLogEntry) {
  const last = rows.findLastIndex(
    (row) => row.kind === "work-live" || row.kind === "work-toggle" || activeSubagentGroup(row),
  );
  const current = rows.some((row, position) => position < last && activeSubagentGroup(row))
    ? rows.map((row, position) =>
        position < last && activeSubagentGroup(row) ? { ...row, processGroupActive: false } : row,
      )
    : rows;
  const index = current.findIndex((row) => row.kind === "work-live");
  const group = current[index];
  if (group?.kind !== "work-live") return current;
  const superseded = index < last;
  const shown = superseded ? group.entry : (entry ?? group.entry);
  const header = { ...group, entry: shown, active: workEntryIsActiveTurnActivity(shown) };
  if (group.expanded || superseded) {
    if (shown.id === group.entry.id && current === rows) return rows;
    return current.toSpliced(index, 1, header);
  }
  const end = group.groupedEntries.findIndex((item) => item.id === shown.id) + 1;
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
  return current.toSpliced(
    index,
    1,
    { ...header, continuesWorkLog: tail.length > 0 || group.continuesWorkLog === true },
    ...tail,
  );
}

type WaitingActivity = { verb: string; createdAt: string | null } | null;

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
    } else if (row.kind === "event" && row.projectedItem.item.type === "subagent") {
      result.push({ ...row, id: `process:${boundary}` });
      boundary = row.id;
    } else if (row.kind !== "viewed-images") {
      // A viewed image shows in its entry, not in a strip under the group.
      result.push(row);
      if (!(row.kind === "work" && row.groupId)) boundary = row.id;
    }
  }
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
  return result;
}
