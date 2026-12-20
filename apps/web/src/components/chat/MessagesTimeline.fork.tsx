import {
  type LegendListProps,
  type LegendListRef,
  type MaintainScrollAtEndOnOptions,
  type MaintainScrollAtEndOptions,
} from "@legendapp/list/react";
import type { MessageId } from "@t3tools/contracts/baseSchemas";
import {
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { observeResize } from "~/lib/observeResize";
import { useClientSettings } from "../../hooks/useSettings";
import { type PendingApproval, type TimelineEntry } from "../../session-logic";
import {
  messageIsSteer,
  type MessagesTimelineRow,
  type MessagesTimelineRowsInput,
  type TimelineLatestRun,
  withoutSupersededBlankReplies,
} from "./MessagesTimeline.logic";
import { processRowHooks, type WorkWaitingRow } from "./MessagesTimeline.logic.fork";
import {
  deriveProcessGroupRows,
  isUnreadSteer,
  usePacedActivityRows,
  useWrittenEntries,
  waitingResponseVerb,
} from "./activityPresentation.fork";
import { attachTimelineEntryScroll } from "./timelineEntryScroll.fork";
import { TimelineMotionRow, useTimelineMotionRows } from "./timelineMotion.fork";
import {
  ForkTimelineRowCtx,
  type ForkTimelineRowState,
  type WorkEntryToggle,
} from "./timelineRowContext.fork";
import type { WorkGroupViewState } from "./timelineRowContext";
import { CHAT_TIMELINE_ANCHOR_OFFSET } from "./timelineScrollAnchoring";
import { type TimelineViewport } from "./timelineViewport";
import { useRevealingRows, useTurnPresentation } from "./turnPresentation.fork";
import { useStableRows } from "./useTimelineRows";

// Rows measured or resized above the viewport keep the reading position; row changes do not.
const KEEP_READING_POSITION_ON_RESIZE = { size: true, data: false } as const;

// Optional, so TypeScript accepts the spreads as overriding upstream's values.
type ForkRowsInput = Partial<
  Pick<
    MessagesTimelineRowsInput,
    "timelineEntries" | "sourceTimelineEntries" | "presentingRunIds" | "processRows"
  >
>;
type ForkListProps = Partial<
  Pick<
    LegendListProps<MessagesTimelineRow>,
    "onItemSizeChanged" | "maintainScrollAtEnd" | "maintainVisibleContentPosition"
  >
>;

/** Turn presentation, ahead of row derivation: the timeline derives rows from presented entries. */
export function useForkTimelinePresentation(input: {
  identity: string;
  timelineEntries: ReadonlyArray<TimelineEntry>;
  latestRun: TimelineLatestRun | null;
  isWorking: boolean;
  paused: boolean;
  synced: boolean;
  findExpanded: boolean;
  citationPositioning: boolean;
}) {
  const { identity, timelineEntries, paused, synced } = input;
  const toolCallVisibility = useClientSettings((settings) => settings.toolCallVisibility);
  // Opening a thread settles until a frame after its first synced layout; nothing animates
  // or paces before, so rows that arrive with the sync appear as they are.
  const [settledIdentity, setSettledIdentity] = useState<string | null>(null);
  const settling = settledIdentity !== identity;
  const immediate = input.findExpanded || input.citationPositioning || toolCallVisibility === "zen";
  // Rows never show a superseded blank reply, so presentation must not wait on its reveal.
  const sourceEntries = useWrittenEntries(withoutSupersededBlankReplies(timelineEntries));
  const { visit, entries, presentingRunIds, onPendingChange } = useTurnPresentation({
    identity,
    entries: sourceEntries,
    latestRunId: input.latestRun?.runId ?? null,
    isWorking: input.isWorking,
    paused,
    immediate,
    synced,
  });
  const rowsInput: ForkRowsInput = {
    timelineEntries: entries,
    sourceTimelineEntries: sourceEntries,
    presentingRunIds,
    processRows: processRowHooks,
  };
  // Upstream's disclosure toggles are declared before the fork's rows; useForkTimeline fills this.
  const disclosureCaptureRef = useRef<(anchorKey: string, opening: boolean) => boolean>(
    () => false,
  );
  return {
    ...input,
    disclosureCaptureRef,
    /**
     * Replaces upstream's disclosure anchoring and reveal: motion keeps the toggled row in place,
     * and entry scroll reveals what it opens.
     */
    captureDisclosure: (anchorKey: string, opening: boolean) =>
      disclosureCaptureRef.current(anchorKey, opening),
    toolCallVisibility,
    settling,
    setSettledIdentity,
    immediate,
    visit,
    presentedEntries: entries,
    onPresentationPendingChange: onPendingChange,
    /** Spread last into the derivation input. */
    rowsInput,
  };
}

type ForkTimelinePresentation = ReturnType<typeof useForkTimelinePresentation>;

/**
 * Paced and process rows, work group auto-collapse, motion rows, the end gap and entry scroll,
 * from the derived rows. Returns the rows the list shows and the fork's list hooks.
 */
export function useForkTimeline(
  presentation: ForkTimelinePresentation,
  derivedRows: MessagesTimelineRow[],
  input: {
    expandedWorkGroupIds: ReadonlySet<string>;
    setExpandedWorkGroupIds: Dispatch<SetStateAction<ReadonlySet<string>>>;
    workGroupViewState: WorkGroupViewState;
    restoringThreadPosition: boolean;
    prefersReducedMotion: boolean;
    anchorMessageId: MessageId | null;
    onAnchorReady: (messageId: MessageId, anchorIndex: number) => void;
    activeTurnStartedAt: string | null;
    isPreparingWorktree: boolean;
    isCompacting: boolean;
    providerStartingLabel: WorkWaitingRow["providerStartingLabel"];
    providerStarting: WorkWaitingRow["providerStarting"];
    awaitingUser: "approval" | "input" | null;
    pendingApprovals: ReadonlyArray<PendingApproval>;
    liveFollowEnabled: boolean;
    contentInsetEndAdjustment: number;
    listRef: RefObject<LegendListRef | null>;
    navigateTimeline: () => void;
  },
) {
  const {
    identity,
    timelineEntries,
    presentedEntries,
    latestRun,
    isWorking,
    paused,
    findExpanded,
    citationPositioning,
    toolCallVisibility,
    settling,
    immediate,
    visit,
  } = presentation;
  const {
    expandedWorkGroupIds,
    setExpandedWorkGroupIds,
    anchorMessageId,
    activeTurnStartedAt,
    listRef,
    navigateTimeline,
  } = input;
  const pacedRows = usePacedActivityRows(derivedRows, identity, immediate || settling, paused);
  const turnPrompt = timelineEntries.findLast(
    (entry) =>
      entry.kind === "message" && entry.message.role === "user" && !messageIsSteer(entry.message),
  );
  const tailEntry = presentedEntries.findLast((entry) => !isUnreadSteer(entry));
  const presentingProse =
    tailEntry?.kind === "message" &&
    tailEntry.message.role === "assistant" &&
    (tailEntry.message.streaming ||
      visit.pending.has(tailEntry.message.id) ||
      (visit.completed.get(tailEntry.message.id) ?? 0) < tailEntry.message.text.length);
  const canWait =
    (isWorking || anchorMessageId !== null) &&
    (anchorMessageId !== null || latestRun?.turnEnded !== true) &&
    !presentingProse &&
    !input.isPreparingWorktree &&
    !input.isCompacting &&
    input.awaitingUser === null &&
    input.pendingApprovals.length === 0 &&
    toolCallVisibility !== "zen";
  const rawRows = deriveProcessGroupRows(
    pacedRows,
    canWait
      ? {
          verb: waitingResponseVerb(
            `${identity}:${turnPrompt?.id ?? latestRun?.runId ?? activeTurnStartedAt ?? "start"}`,
          ),
          createdAt: activeTurnStartedAt ?? latestRun?.startedAt ?? null,
          providerStartingLabel: input.providerStartingLabel,
          providerStarting: input.providerStarting,
        }
      : null,
    anchorMessageId,
  );
  const activeWorkGroups = new Set(
    rawRows.flatMap((row) => (row.kind === "work-live" ? [row.groupId] : [])),
  );
  const [workGroupActivity, setWorkGroupActivity] = useState({
    identity,
    groups: activeWorkGroups,
  });
  if (
    workGroupActivity.identity !== identity ||
    workGroupActivity.groups.size !== activeWorkGroups.size ||
    [...workGroupActivity.groups].some((id) => !activeWorkGroups.has(id))
  ) {
    setWorkGroupActivity({ identity, groups: activeWorkGroups });
    if (workGroupActivity.identity === identity) {
      const completedGroups = [...workGroupActivity.groups].filter(
        (id) => !activeWorkGroups.has(id),
      );
      if (completedGroups.some((id) => expandedWorkGroupIds.has(id))) {
        const nextExpanded = new Set(expandedWorkGroupIds);
        for (const id of completedGroups) nextExpanded.delete(id);
        setExpandedWorkGroupIds(nextExpanded);
      }
    }
  }
  const stableRows = useRevealingRows(useStableRows(rawRows, identity), visit.pending);
  const { rows, exits, motion, pins, prepended } = useTimelineMotionRows(
    stableRows,
    identity,
    !input.prefersReducedMotion &&
      !paused &&
      !findExpanded &&
      !citationPositioning &&
      !input.restoringThreadPosition &&
      !settling,
  );
  const entryScrollRef = useRef<ReturnType<typeof attachTimelineEntryScroll> | null>(null);
  const [holdingEntryLine, setHoldingEntryLine] = useState(false);
  const readComposerInset = useStableCallback(() => input.contentInsetEndAdjustment);
  // The last row of an opened group, `null` past the rendered rows and `undefined` until it renders.
  const groupEnd = useStableCallback((groupId: string, node: HTMLElement) => {
    const last = rows.findLast(
      (row) =>
        row.kind === "work" &&
        row.groupId === groupId &&
        row.isExpandedToolGroup &&
        !exits.has(row.id),
    );
    const state = listRef.current?.getState();
    const index = last ? state?.indexByKey(last.id) : undefined;
    if (!last || !state || index === undefined) return undefined;
    const element = node.querySelector<HTMLElement>(
      `[data-timeline-motion-row="${CSS.escape(last.id)}"]`,
    );
    return element ?? (index > state.endBuffered ? null : undefined);
  });
  // Turn folds share `turn-status:*` ids with the working row; upstream anchors them by run.
  const captureDisclosure = (anchorKey: string, opening = false) => {
    const header = rows.find(
      (row) => row.kind === "turn-fold" && `turn-fold:${row.runId}` === anchorKey,
    );
    navigateTimeline();
    motion.capture(header?.id ?? anchorKey);
    const node = opening ? listRef.current?.getScrollableNode() : undefined;
    const head = node?.querySelector<HTMLElement>(
      `[data-timeline-motion-row="${CSS.escape(anchorKey)}"]`,
    );
    // An opened group reveals through its last entry row; any other row reveals itself.
    if (node && head) {
      const anchor = rows.find((row) => row.id === anchorKey);
      const groupId = anchor && "groupId" in anchor ? anchor.groupId : undefined;
      entryScrollRef.current?.revealRows(head, () =>
        groupId === undefined ? head : groupEnd(groupId, node),
      );
    }
    return true;
  };
  const { disclosureCaptureRef } = presentation;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the row-aware capture to upstream's toggles, declared before the rows
  useLayoutEffect(() => {
    disclosureCaptureRef.current = captureDisclosure;
  });
  // The current turn starts at the latest prompt; steers continue it.
  const turnStartId = rows.findLast(
    (row) => row.kind === "message" && row.message.role === "user" && !messageIsSteer(row.message),
  )?.id;
  // The end gap lets the current turn fill the viewport, so its prompt can rest at the top. It
  // grows before the list commits shorter content, so the end cannot clamp, and shrinks after
  // taller content commits. Resize observers keep the viewport and footer heights, so applying
  // it on motion frames reads no layout.
  const endGapRef = useRef<HTMLDivElement | null>(null);
  const endGapLayout = useRef({ viewport: 0, footer: 0 });
  const applyEndGap = useStableCallback((shrink: boolean) => {
    const gap = endGapRef.current;
    const state = listRef.current?.getState();
    if (!gap || !state) return;
    const start = turnStartId === undefined ? undefined : state.indexByKey(turnStartId);
    let room = 0;
    if (start !== undefined) {
      room =
        endGapLayout.current.viewport - CHAT_TIMELINE_ANCHOR_OFFSET - endGapLayout.current.footer;
      for (let index = start; index < state.data.length && room > 0; index += 1) {
        room -= state.sizeAtIndex(index) || 0;
      }
    }
    const extra = Math.max(0, Math.round(room));
    const current = Number.parseFloat(gap.style.minHeight) || 0;
    if (extra === current || (extra < current && !shrink)) return;
    gap.style.minHeight = extra > 0 ? `${extra}px` : "";
  });
  // The footer resizes with its content and with the gap; what sits above the gap counts.
  const attachEndGap = useStableCallback((gap: HTMLDivElement) => {
    endGapRef.current = gap;
    const footer = gap.parentElement;
    const stop = footer
      ? observeResize(footer, () => {
          endGapLayout.current.footer = footer.offsetHeight - gap.offsetHeight;
          applyEndGap(true);
        })
      : undefined;
    return () => {
      stop?.();
      if (endGapRef.current === gap) endGapRef.current = null;
    };
  });
  const onWorkEntryToggle = useStableCallback((anchorKey: string, toggle: WorkEntryToggle) => {
    // A live tail entry toggled while following stays in follow, which keeps its growing end in view.
    const following = toggle.live && input.liveFollowEnabled;
    entryScrollRef.current?.stop();
    if (following) motion.capture(anchorKey);
    else captureDisclosure(anchorKey);
    if (toggle.expanding) entryScrollRef.current?.reveal(toggle.entry, { scrolls: !following });
    else if (!following && toggle.line.dataset.stuck !== undefined)
      entryScrollRef.current?.hold(toggle.entry, toggle.line);
  });
  const windowRowId = (element: HTMLElement) =>
    element.closest<HTMLElement>("[data-timeline-motion-row]")?.dataset.timelineMotionRow;
  const onWindowToggle = useStableCallback((element: HTMLElement, opening: boolean) => {
    const id = windowRowId(element);
    if (id === undefined) return;
    // As for an entry, a window in live activity toggled while following stays in follow.
    const following = input.liveFollowEnabled && element.closest("[data-live-tail]") !== null;
    entryScrollRef.current?.stop();
    if (!following) navigateTimeline();
    motion.toggleWindow(id, element);
    if (opening && !following) entryScrollRef.current?.revealWindow(element);
  });
  const onWindowRelease = useStableCallback((element: HTMLElement) => {
    const id = windowRowId(element);
    if (id !== undefined) motion.toggleWindow(id, element);
  });
  const pendingPromptIndex =
    anchorMessageId === null
      ? -1
      : rows.findIndex((row) => row.kind === "message" && row.message.id === anchorMessageId);
  // Follow positions a send once the rows from it down are measured and the end gap fits them. A
  // prompt without a row of its own, such as a compaction, positions the end directly.
  const reportAnchorReady = useStableCallback(() => {
    const state = listRef.current?.getState();
    if (anchorMessageId === null || state?.data !== rows) return;
    const measured =
      pendingPromptIndex < 0 ||
      rows.slice(pendingPromptIndex).every((row) => {
        const index = state.indexByKey(row.id);
        return index !== undefined && state.sizeAtIndex(index) !== undefined;
      });
    if (!measured) return;
    applyEndGap(true);
    input.onAnchorReady(
      anchorMessageId,
      pendingPromptIndex < 0 ? rows.length - 1 : pendingPromptIndex,
    );
  });
  const rowState: ForkTimelineRowState = {
    seenAssistantMessages: visit.seen,
    onPresentationPendingChange: presentation.onPresentationPendingChange,
    presentationPaused: paused,
    onWorkEntryToggle,
    onWindowToggle,
    onWindowRelease,
    workGroupViewState: input.workGroupViewState,
  };
  const fork = {
    exits,
    /**
     * What every row reads beyond its row: the list renders all of them when it changes. State of
     * one row, such as exiting or still revealing, comes with a new identity for that row instead.
     */
    frameState: rowState,
    /** Kept mounted ahead of upstream's: motion's pinned rows, and a send's rows while it positions. */
    alwaysRenderKeys: [
      ...pins,
      ...(pendingPromptIndex >= 0 ? rows.slice(pendingPromptIndex).map((row) => row.id) : []),
    ],
    /** Each thread mounts its own end gap, so a switch never shows the previous thread's space. */
    endGap: <div key={identity} ref={attachEndGap} aria-hidden />,
    withRowFrame:
      <Info extends { item: MessagesTimelineRow }>(render: (info: Info) => ReactNode) =>
      (info: Info) => {
        const { item } = info;
        return (
          <ForkTimelineRowCtx value={rowState}>
            <TimelineMotionRow
              key={`${identity}:${item.id}`}
              entry={item}
              motion={motion}
              exiting={exits.has(item.id)}
              presentationPending={item.kind === "message" && visit.pending.has(item.message.id)}
            >
              {render(info)}
            </TimelineMotionRow>
          </ForkTimelineRowCtx>
        );
      },
    /** Spread last on the list. */
    listProps: (upstream: {
      onItemSizeChanged: () => void;
      maintainScrollAtEnd:
        | false
        | (MaintainScrollAtEndOptions & { on: MaintainScrollAtEndOnOptions });
    }): ForkListProps => ({
      onItemSizeChanged: () => {
        motion.layoutChanged();
        upstream.onItemSizeChanged();
      },
      // Follow owns the end once LegendList restores the opening position. Until then LegendList
      // keeps it, except on a resize: it measures the end before the end gap fits the viewport.
      maintainScrollAtEnd:
        input.restoringThreadPosition && upstream.maintainScrollAtEnd
          ? {
              ...upstream.maintainScrollAtEnd,
              on: { ...upstream.maintainScrollAtEnd.on, layout: false },
            }
          : false,
      maintainVisibleContentPosition:
        findExpanded || citationPositioning || input.restoringThreadPosition || holdingEntryLine
          ? false
          : prepended
            ? true
            : KEEP_READING_POSITION_ON_RESIZE,
    }),
    /** Motion and the end gap; attach before follow, whose layout step measures the gap. */
    attach: (viewport: TimelineViewport | null, list: LegendListRef | null) => {
      if (!viewport || !list) return () => {};
      const detachMotion = motion.attach(viewport, list);
      // Resizing the viewport moves the end without changing any content size; follow keeps up
      // without a tween, as during motion.
      let height = viewport.scrollNode.clientHeight;
      // The window caps the gap's viewport, so a list whose height follows its content does not
      // grow with its own gap.
      endGapLayout.current.viewport = Math.min(height, window.innerHeight);
      const stopResize = observeResize(viewport.scrollNode, () => {
        if (viewport.scrollNode.clientHeight === height) return;
        height = viewport.scrollNode.clientHeight;
        endGapLayout.current.viewport = Math.min(height, window.innerHeight);
        viewport.layoutChanged(true);
      });
      const stopEndGap = viewport.onLayoutChanged(() => queueMicrotask(() => applyEndGap(true)));
      return () => {
        stopEndGap();
        stopResize();
        detachMotion();
      };
    },
    /**
     * Entry scroll and the content size schedule, which replaces upstream's; attach after
     * follow, whose layout step entry scroll follows.
     */
    attachAfterFollow: (
      viewport: TimelineViewport | null,
      list: LegendListRef | null,
      onContentSizeChanged: (laidOutData: unknown) => void,
    ) => {
      const entryScroll = viewport
        ? attachTimelineEntryScroll(viewport, {
            composerInset: readComposerInset,
            // The footer box before the gap holds the composer inset and the end padding below it.
            endClearance: () => {
              const statusBox = endGapRef.current?.previousElementSibling;
              return statusBox instanceof HTMLElement
                ? Math.max(0, statusBox.offsetHeight - readComposerInset())
                : 0;
            },
            isAnimating: motion.isAnimating,
            trimClosing: motion.trimClosing,
            trimOpening: motion.trimOpening,
            onHold: setHoldingEntryLine,
          })
        : null;
      entryScrollRef.current = entryScroll;
      let contentSizeFrame: number | null = null;
      // LegendList lays rows out from layout effects; the next frame sees them settled.
      let scheduledData: unknown = null;
      const scheduleContentSizeChanged = () => {
        if (!list) return;
        motion.layoutChanged();
        const laidOutData = list.getState().data;
        if (contentSizeFrame !== null) {
          if (scheduledData === laidOutData) return;
          cancelAnimationFrame(contentSizeFrame);
        }
        scheduledData = laidOutData;
        contentSizeFrame = requestAnimationFrame(() => {
          contentSizeFrame = null;
          reportAnchorReady();
          viewport?.layoutChanged(motion.isAnimating());
          onContentSizeChanged(laidOutData);
        });
      };
      const stopListeningToContentSize = list?.getState().listen("totalSize", () => {
        applyEndGap(false);
        scheduleContentSizeChanged();
      });
      const stopListeningToFooterSize = list
        ?.getState()
        .listen("footerSize", scheduleContentSizeChanged);
      scheduleContentSizeChanged();
      return () => {
        stopListeningToContentSize?.();
        stopListeningToFooterSize?.();
        entryScroll?.dispose();
        if (entryScrollRef.current === entryScroll) entryScrollRef.current = null;
        if (contentSizeFrame !== null) cancelAnimationFrame(contentSizeFrame);
      };
    },
  };
  return [rows, fork] as const;
}

type AlwaysRender = { indices?: number[]; keys?: string[] } | undefined;

function createEqualAlwaysRender() {
  let last: { json: string | undefined; value: AlwaysRender } | null = null;
  return (next: AlwaysRender) => {
    const json = JSON.stringify(next);
    if (!last || last.json !== json) last = { json, value: next };
    return last.value;
  };
}

/** Keeps the list's always-rendered rows while they hold, since a new object renders the list. */
export function useEqualAlwaysRender(next: AlwaysRender) {
  const [keep] = useState(createEqualAlwaysRender);
  return keep(next);
}

/** Ends the opening settle a frame after the list lays out the shown thread's first synced rows. */
export function useForkTimelineSettle(
  presentation: ForkTimelinePresentation,
  showsEmptyState: boolean,
) {
  const { identity, setSettledIdentity } = presentation;
  const settleReady = presentation.settling && presentation.synced && !showsEmptyState;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ends the opening settle a frame after LegendList lays out the shown thread's first synced rows
  useLayoutEffect(() => {
    if (!settleReady) return;
    const frame = requestAnimationFrame(() => setSettledIdentity(identity));
    return () => cancelAnimationFrame(frame);
  }, [identity, settleReady, setSettledIdentity]);
}

/** LegendList item types for the fork's rows; `undefined` leaves the row to upstream. */
export function forkTimelineItemType(item: MessagesTimelineRow): string | undefined {
  if (item.kind === "working" || item.kind === "turn-fold") return "turn-status";
  if (item.kind === "work-live" || item.kind === "work-toggle" || item.kind === "work-waiting")
    return "process-group";
  if (item.kind === "work" && item.groupedEntries[0]?.itemType === "reasoning") {
    const length = item.groupedEntries[0].detail?.length ?? 0;
    return `work:reasoning:${Math.max(0, Math.floor(Math.log2(length / 1000)))}`;
  }
  return undefined;
}
