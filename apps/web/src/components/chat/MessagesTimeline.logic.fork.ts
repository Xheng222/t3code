import { mSource, msg, part, plural, select } from "gt-react";
import type { ThreadRunSummary } from "@t3tools/client-runtime/state/models";
import { commandDisplayText } from "@t3tools/client-runtime/work-log/command-label";
import {
  commandlessCommandLabel,
  latestRunningWork,
  liveActivityToolStatus,
  liveThoughtLine,
  normalizeCompactToolLabel,
  resolveWorkEntryToolPresentation,
  summarizeToolGroup,
  toolGroupAction,
  toolGroupSummaryKind,
  workEntriesViewedImagePaths,
  workEntryFileAction,
  workEntryViewedImagePath,
} from "@t3tools/client-runtime/work-log/presentation";
import { searchToolLabelParts } from "@t3tools/shared/toolActivity";
import { dynamicToolTitle } from "@t3tools/shared/toolActivityCopy";
import { formatWorkspaceRelativePath } from "../../filePathDisplay";
import type { MessageResolver } from "../../i18n/messages";
import {
  workEntryDisplayIndicatesToolFailure,
  workLogEntryIsToolLike,
  type TimelineEntry,
  type WorkLogEntry,
} from "../../session-logic";
import {
  LIVE_ACTIVITY_ROW_ID,
  lastResponseBoundaryIndex,
  workEntryIsActiveTurnActivity,
  workEntryReadRawPaths,
  workEntryToolDataRecord,
  viewedImagesRows,
  workGroupId,
  type MessagesTimelineRow,
} from "./MessagesTimeline.logic";

export type WorkWaitingRow = {
  kind: "work-waiting";
  id: string;
  createdAt: string | null;
  verb: string;
  /** Shows in place of the verb. */
  providerStartingLabel: string | null;
  providerStarting: NonNullable<ThreadRunSummary["providerStarting"]> | null;
};

type WorkTimelineEntry = Extract<TimelineEntry, { kind: "work" }>;
type GroupInput = {
  readonly expandedWorkGroupIds?: ReadonlySet<string> | undefined;
  readonly locale?: string | undefined;
};

function moreLabel(path: string, count: number, resolve: MessageResolver) {
  return resolve(
    msg`${plural(
      { count },
      {
        one: part`${{ path }} +${{ count }} more`,
        other: part`${{ path }} +${{ count }} more`,
      },
    )}`,
  );
}

/** Search labels name only what was searched; the row's icon carries the verb. */
function searchTargetLabel(data: Record<string, unknown> | undefined, resolve: MessageResolver) {
  const { query, glob, target } = searchToolLabelParts(data);
  if (query && target) return resolve(msg`${{ query }} in ${{ target }}`);
  if (glob && target) return resolve(msg`files ${{ glob }} in ${{ target }}`);
  if (glob) return resolve(msg`files ${{ glob }}`);
  if (query) return query;
  if (target) return resolve(msg`in ${{ target }}`);
  return undefined;
}

/** Components pass `useMessages()` so the label follows a language switch. */
export function processEntryLabel(
  entry: WorkLogEntry,
  workspaceRoot: string | undefined,
  resolve: MessageResolver,
) {
  if (entry.itemType === "system_notice") return entry.label;
  if (entry.itemType === "reasoning" || entry.tone === "thinking") {
    const thought = entry.detail?.trim().replace(/\s+/g, " ");
    return thought || entry.label;
  }
  const action = toolGroupAction(entry);
  const paths =
    action === "read" || action === "edit"
      ? workEntryReadRawPaths(entry).map((path) => formatWorkspaceRelativePath(path, workspaceRoot))
      : [];
  if (paths[0]) {
    return paths.length === 1 ? paths[0] : moreLabel(paths[0], paths.length - 1, resolve);
  }
  const toolPresentation = resolveWorkEntryToolPresentation(entry, undefined, resolve);
  if (toolPresentation) return toolPresentation.displayName;
  const item = entry.structuredPayload;
  // The provider's account of a command; status shows in the header and the command when opened.
  const description = item?.type === "command_execution" ? item.description?.trim() : undefined;
  if (description) return description;
  if (entry.command?.trim()) return commandDisplayText(entry.command);
  const status = liveActivityToolStatus(entry.toolLifecycleStatus, false);
  // A failed call reads like a finished one.
  const commandless = commandlessCommandLabel(
    entry,
    status === "failed" ? "completed" : status,
    resolve,
  );
  if (commandless) return commandless;
  if (action === "file-search" || action === "code-search" || action === "search") {
    const title = entry.label.trim();
    const searchLabel =
      entry.itemType === "file_search" && title && title.toLowerCase() !== "tool"
        ? title.replace(/^search(?:ed|ing)?\s+/i, "")
        : searchTargetLabel(workEntryToolDataRecord(entry), resolve);
    return searchLabel || resolve(msg("Search"));
  }
  const providerRetry =
    entry.projectedItem?.item.type === "error" && entry.projectedItem.item.retry !== undefined;
  const title =
    item?.type === "dynamic_tool"
      ? dynamicToolTitle(item.toolName, item.input, item.title, resolve)
      : null;
  if (title) return title;
  const compactDetail = entry.detail?.trim();
  if (compactDetail && !providerRetry && action !== "read") {
    return compactDetail;
  }
  const [firstPath] = entry.changedFiles ?? [];
  if (firstPath) {
    const path = formatWorkspaceRelativePath(firstPath, workspaceRoot);
    return entry.changedFiles!.length === 1
      ? path
      : moreLabel(path, entry.changedFiles!.length - 1, resolve);
  }
  if (action === "read" && !entry.viewedImagePath) {
    return resolve(msg("File"));
  }
  const heading = normalizeCompactToolLabel(entry.toolTitle || entry.label);
  return `${heading.charAt(0).toUpperCase()}${heading.slice(1)}`;
}

/** Whether the agent is still writing a call, so its entry could only show a stand-in. */
export function workEntryIsPlaceholder(entry: WorkLogEntry): boolean {
  const item = entry.structuredPayload;
  if (entry.toolLifecycleStatus !== "inProgress" || item?.title !== null) return false;
  switch (item.type) {
    case "command_execution":
      return item.input === "";
    case "file_change":
      return item.fileName === "file";
    case "dynamic_tool": {
      const action = toolGroupAction(entry);
      return (
        (action === "read" || action === "file-search" || action === "code-search") &&
        typeof item.input === "object" &&
        item.input !== null &&
        Object.keys(item.input).length === 0
      );
    }
    default:
      return false;
  }
}

type ProcessActivity = {
  action:
    | "read"
    | "edit"
    | "create"
    | "command"
    | "search"
    | "browser"
    | "device"
    | "update"
    | "tool";
  tool: string;
};

function workEntryActivity(entry: WorkLogEntry): ProcessActivity {
  const action = toolGroupAction(entry);
  switch (action) {
    case "edit":
      return { action: workEntryFileAction(entry) === "create" ? "create" : "edit", tool: "" };
    case "read":
    case "command":
    case "search":
    case "browser":
    case "device":
    case "update":
      return { action, tool: "" };
    case "file-search":
    case "code-search":
      return { action: "search", tool: "" };
    default: {
      const item = entry.projectedItem?.item ?? entry.structuredPayload;
      const data = workEntryToolDataRecord(entry);
      const toolName =
        item?.type === "dynamic_tool"
          ? item.toolName
          : typeof data?.toolName === "string"
            ? data.toolName
            : null;
      return { action: "tool", tool: toolName?.trim() ?? "" };
    }
  }
}

/** Components pass `useMessages()` so the label follows a language switch. */
export function processActivityLabel(entry: WorkLogEntry, resolve: MessageResolver = mSource) {
  if (entry.itemType === "reasoning") return resolve(msg("Thinking"));
  const { action: kind, tool } = workEntryActivity(entry);
  // An unnamed tool falls through to the message's `other` branch.
  const action = kind === "tool" && !tool ? "unnamed" : kind;
  return resolve(
    msg`${select(
      { action },
      {
        read: "Reading files",
        edit: "Editing files",
        create: "Creating file",
        command: "Running command",
        search: "Searching",
        browser: "Using browser",
        device: "Using device",
        update: "Updating progress",
        tool: part`Using ${{ tool }}`,
        other: "Using tool",
      },
    )}`,
  );
}

const FENCE_LINE = /^\s*(?:```|~~~)/;
const BOLD_TITLE = /^\*\*[^*\n]+\*\*$/;

/**
 * Splits reasoning text into the thoughts it presents as. Claude summarizes thinking as one item
 * of blank-line paragraphs; a lone bold title joins the paragraph after it, as Codex writes them.
 */
export function reasoningParagraphs(text: string): string[] {
  const paragraphs: string[] = [];
  let lines: string[] = [];
  let fenced = false;
  const flush = () => {
    const paragraph = lines.join("\n").trim();
    lines = [];
    if (!paragraph) return;
    const previous = paragraphs.at(-1);
    if (previous !== undefined && BOLD_TITLE.test(previous))
      paragraphs[paragraphs.length - 1] = `${previous}\n\n${paragraph}`;
    else paragraphs.push(paragraph);
  };
  for (const line of text.split(/\r?\n/)) {
    if (FENCE_LINE.test(line)) fenced = !fenced;
    if (!fenced && line.trim() === "") flush();
    else lines.push(line);
  }
  flush();
  return paragraphs;
}

/** Each reasoning paragraph counts as its own thought, matching how the group lists it. */
function presentedWorkEntries(entries: ReadonlyArray<WorkLogEntry>): WorkLogEntry[] {
  return entries.flatMap((entry) =>
    entry.itemType === "reasoning"
      ? reasoningParagraphs(entry.detail ?? "").map((detail) => ({ ...entry, detail }))
      : [entry],
  );
}

export function processAnswerPreview(entries: ReadonlyArray<TimelineEntry>): string | null {
  const boundary = lastResponseBoundaryIndex(entries);
  for (let index = entries.length - 1; index > boundary; index -= 1) {
    const entry = entries[index]!;
    const text =
      entry.kind === "message" && entry.message.role === "assistant"
        ? entry.message.text
        : entry.kind === "work" && entry.entry.itemType === "reasoning"
          ? (reasoningParagraphs(entry.entry.detail ?? "").at(-1) ?? "")
          : "";
    if (!text) continue;
    const line = liveThoughtLine(text);
    if (line !== "") return line;
  }
  return null;
}

/** A group's header text: a lone non-tool entry's own label, or a summary of what it did. */
function workGroupSummary(
  entries: ReadonlyArray<WorkLogEntry>,
  resolve: MessageResolver,
  locale: string | undefined,
) {
  const single = entries.length === 1 ? entries[0] : undefined;
  return single !== undefined && single.itemType !== "reasoning" && !workLogEntryIsToolLike(single)
    ? single.label
    : summarizeToolGroup(presentedWorkEntries(entries), resolve, locale).summary;
}

/**
 * Rows for `shown` entries of a group, one per entry and one per thought of a reasoning entry,
 * under the same id in every state. In a `live` group, the last row is the newest.
 */
export function workGroupEntryRows(
  groupId: string,
  groupedEntries: ReadonlyArray<WorkLogEntry>,
  expanded: boolean,
  shown: ReadonlyArray<WorkLogEntry> = expanded ? groupedEntries : [],
  live = false,
): Extract<MessagesTimelineRow, { kind: "work" }>[] {
  // An entry's image opens as a gallery of the whole group's viewed images.
  const viewedImagePaths = workEntriesViewedImagePaths(groupedEntries);
  const rows = shown.flatMap((entry) => {
    const id = `${groupId}:entry:${entry.id}`;
    const row = {
      kind: "work" as const,
      id,
      createdAt: entry.createdAt,
      groupedEntries: [entry],
      isExpandedToolGroup: expanded,
      groupId,
      ...(viewedImagePaths.length > 1 && workEntryViewedImagePath(entry) !== null
        ? { groupViewedImagePaths: viewedImagePaths }
        : {}),
    };
    if (entry.itemType !== "reasoning") return [row];
    const parts = Math.max(1, reasoningParagraphs(entry.detail ?? "").length);
    return Array.from({ length: parts }, (_, part) => ({
      ...row,
      // `#` stays out of entry ids, so no other entry's row takes this id.
      id: part === 0 ? id : `${id}#${part}`,
      thoughtPart: part,
    }));
  });
  return rows.map((row, index) => {
    const tail = index === rows.length - 1;
    return { ...row, groupTail: tail, ...(live && tail ? { newest: true as const } : {}) };
  });
}

/**
 * The step a live group's header names: the newest one running, where a lookup beside another
 * running tool gives way, else the one that ended last. A command completion reports on an
 * earlier step, so it is named only when the group holds nothing else.
 */
export function currentStep(entries: ReadonlyArray<WorkLogEntry>): WorkLogEntry | undefined {
  const running = latestRunningWork(entries, (entry) =>
    entry.itemType !== "notification" && workEntryIsActiveTurnActivity(entry) ? entry : null,
  );
  if (running) return running;
  let last: WorkLogEntry | undefined;
  let lastEndedAt = 0;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!;
    if (entry.itemType === "notification") continue;
    const endedAt = entry.projectedItem?.item.completedAt?.epochMilliseconds ?? 0;
    if (last !== undefined && endedAt <= lastEndedAt) continue;
    last = entry;
    lastEndedAt = endedAt;
  }
  return last ?? entries.at(-1);
}

/** A collapsed live group's tail rows come after pacing, which decides where the tail ends. */
function liveRows(
  anchor: WorkTimelineEntry,
  entries: ReadonlyArray<WorkTimelineEntry>,
  input: GroupInput,
) {
  const groupId = workGroupId(anchor.id);
  const groupedEntries = entries.map((entry) => entry.entry);
  const entry = currentStep(groupedEntries)!;
  const expanded = input.expandedWorkGroupIds?.has(groupId) ?? false;
  const active = workEntryIsActiveTurnActivity(entry);
  return {
    rows: [
      {
        kind: "work-live" as const,
        id: LIVE_ACTIVITY_ROW_ID,
        createdAt: anchor.createdAt,
        entry,
        groupedEntries,
        groupId,
        expanded,
        active,
      },
      ...workGroupEntryRows(groupId, groupedEntries, expanded, undefined, true),
      ...viewedImagesRows(groupId, anchor.createdAt, groupedEntries),
    ],
    active,
  };
}

/** Every group outside the live one, single tools and running tools included, becomes a toggle. */
function groupRows(
  anchor: WorkTimelineEntry,
  entries: WorkLogEntry[],
  input: GroupInput,
  resolve: MessageResolver,
): MessagesTimelineRow[] {
  const groupId = workGroupId(anchor.id);
  const expanded = input.expandedWorkGroupIds?.has(groupId) ?? false;
  const latestToolEntry = entries.findLast(workLogEntryIsToolLike);
  const presentedEntries = presentedWorkEntries(entries);
  return [
    {
      kind: "work-toggle",
      id: `work-toggle:${anchor.id}`,
      historyEndOrdinal: entries.at(-1)?.projectedItem?.item.ordinal,
      createdAt: anchor.createdAt,
      runId: anchor.entry.runId ?? null,
      groupId,
      hiddenCount: presentedEntries.length,
      expanded,
      summary: workGroupSummary(entries, resolve, input.locale),
      summaryKind: toolGroupSummaryKind(entries),
      hasFailure:
        latestToolEntry !== undefined && workEntryDisplayIndicatesToolFailure(latestToolEntry),
    },
    ...workGroupEntryRows(groupId, entries, expanded),
    ...viewedImagesRows(groupId, anchor.createdAt, entries),
  ];
}

/** Upstream lists an expanded failed group in one row under its thinking row; split per entry. */
function splitFailedGroupRow(rows: MessagesTimelineRow[]): MessagesTimelineRow[] {
  const index = rows.findIndex((row) => row.kind === "thinking" && row.expanded);
  const thinking = rows[index];
  const details = rows[index + 1];
  if (thinking?.kind !== "thinking" || !thinking.groupId || details?.kind !== "work") return rows;
  return rows.toSpliced(
    index + 1,
    1,
    ...workGroupEntryRows(thinking.groupId, details.groupedEntries, true),
  );
}

/**
 * Assistant meta follows only trailing resource summaries and the interrupt line, never the work
 * groups after a reply.
 */
function attachTrailingResourcesToAssistant(
  rows: ReadonlyArray<MessagesTimelineRow>,
): ReadonlyArray<MessagesTimelineRow> {
  const messageRowsWithoutMeta = new Set<string>();
  const metaRowsAfterIndex = new Map<
    number,
    Extract<MessagesTimelineRow, { kind: "assistant-meta" }>
  >();

  for (const [messageIndex, row] of rows.entries()) {
    const runId = row.kind === "message" ? (row.message.runId ?? null) : null;
    if (
      row.kind !== "message" ||
      row.message.role !== "assistant" ||
      !row.showAssistantMeta ||
      runId === null
    ) {
      continue;
    }

    let lastTrailingIndex = -1;
    for (let index = messageIndex + 1; index < rows.length; index += 1) {
      const candidate = rows[index];
      if (!candidate || candidate.kind === "message") {
        break;
      }
      if (
        candidate.kind === "event" &&
        (candidate.resourceSummary ||
          candidate.projectedItem.item.type === "run_interrupt_result") &&
        candidate.projectedItem.item.runId === runId
      ) {
        lastTrailingIndex = index;
      }
    }

    if (lastTrailingIndex < 0) {
      continue;
    }

    messageRowsWithoutMeta.add(row.id);
    metaRowsAfterIndex.set(lastTrailingIndex, {
      kind: "assistant-meta",
      id: `assistant-meta:${row.message.id}`,
      ...(row.projectedItem === undefined ? {} : { projectedItem: row.projectedItem }),
      createdAt: rows[lastTrailingIndex]?.createdAt ?? row.message.updatedAt,
      message: row.message,
      showAssistantCopyButton: row.showAssistantCopyButton,
      assistantCopyStreaming: row.assistantCopyStreaming,
    });
  }

  if (metaRowsAfterIndex.size === 0) return rows;

  const result: MessagesTimelineRow[] = [];
  for (const [index, row] of rows.entries()) {
    if (row.kind === "message" && messageRowsWithoutMeta.has(row.id)) {
      result.push({
        ...row,
        showAssistantMeta: false,
        showAssistantCopyButton: false,
        assistantMetaBelow: true,
      });
    } else {
      result.push(row);
    }
    const metaRow = metaRowsAfterIndex.get(index);
    if (metaRow) {
      result.push(metaRow);
    }
  }
  return result;
}

export const processRowHooks = {
  liveRows,
  groupRows,
  finishRows: (rows: MessagesTimelineRow[]) =>
    attachTrailingResourcesToAssistant(splitFailedGroupRow(rows)),
  // Turn presentation rebuilds admitted entry arrays during render.
  sameInputValue: (previous: unknown, next: unknown) =>
    Array.isArray(previous) &&
    Array.isArray(next) &&
    previous.length === next.length &&
    previous.every((item, index) => Object.is(item, next[index])),
};

export type ProcessRowHooks = typeof processRowHooks;
