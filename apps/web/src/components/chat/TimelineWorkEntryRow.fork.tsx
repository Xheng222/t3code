import { TimelinePendingApprovalRow } from "./TimelinePendingApprovalRow";
import { workEntryIconName } from "@t3tools/client-runtime/work-log/entry-icon";
import { WorkLogDetails, WorkLogDisclosureIndicator, WorkLogIcon, WorkLogRow } from "./WorkLog";
import { TimelineDisclosure } from "./timelineMotion.fork";
import { observeStuckLine } from "./timelineStuckLine.fork";
import {
  getQuestionAnswerHistory,
  getQuestionTextPreview,
  userInputRequestQuestions,
} from "@t3tools/client-runtime/work-log/user-input";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE,
  type OrchestrationV2ThreadReference,
} from "@t3tools/contracts/orchestrationV2";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { splitThreadNames } from "@t3tools/client-runtime/thread-origin";
import { useSyncLayout } from "@legendapp/list/react";
import { notificationChildThreadId } from "@t3tools/client-runtime/state/thread-execution";
import {
  resolveViewedImageAsset,
  toolGroupAction,
  workEntryViewedImageDimensions,
  workEntryViewedImagePath,
} from "@t3tools/client-runtime/work-log/presentation";
import {
  turnItemDetailRevision,
  turnItemNeedsDetailFetch,
} from "@t3tools/client-runtime/work-log/item-detail";
import { claudeSkillInvocation, commandNotificationLabel } from "@t3tools/shared/toolActivity";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  memo,
  use,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import {
  workEntryDisplayIndicatesToolFailure,
  workEntrySignalsSevereFailure,
  workLogEntryIsToolLike,
} from "../../session-logic";
import ChatMarkdown from "../ChatMarkdown";
import { ChatMarkdownAssetImage } from "./ChatMarkdownMedia";
import type { ExpandedImagePreview } from "./ExpandedImagePreview";
import { findRevealRef } from "./markdownFindContext";
import { workGroupImageGallery } from "./markdownImageGallery";
import { McpSignInAction } from "./McpSignInAction";
import { useMcpServerIcon } from "./McpServerIconsContext";
import { McpSignInCard } from "./McpSignInCard";
import * as DateTime from "effect/DateTime";
import { CircleAlertIcon, ExternalLinkIcon, RotateCcwIcon } from "lucide-react";
import type { SideThreadOpenIntent } from "@t3tools/client-runtime/side-thread";
import { Button, InlineButton } from "../ui/button";
import { SideThreadsOpenContext, useSideThreadTrigger } from "../../hooks/useSideThreadTrigger";
import { observeResize } from "../../lib/observeResize";
import { useTurnItemDetail } from "../../state/queries";
import { workEntryReadOutput } from "./MessagesTimeline.logic";
import { processEntryLabel, reasoningParagraphs } from "./MessagesTimeline.logic.fork";
import { cn } from "~/lib/utils";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import {
  FetchedToolOutput,
  ToolCallBody,
  TurnItemDetailStatus,
  V2ItemInspector,
} from "./V2ItemInspector";
import { ThreadNameLink } from "./ThreadNameLink";
import { SubagentNotificationLink } from "./V2LifecycleRow";
import {
  TimelineRowCtx,
  TimelineRowActivityCtx,
  type TimelineWorkEntry,
} from "./timelineRowContext";
import { ForkWorkGroupViewCtx, type WorkEntryToggle } from "./timelineRowContext.fork";
import { MESSAGE_HEADING_LEVEL, TimelineRowTimestamp } from "./TimelineRowParts";
import { TimelineWindow } from "./TimelineWindow.fork";
import { ToolActivityIconView } from "./TimelineToolActivityIcon";
import {
  QuestionAnswerHistory,
  rowRelatedThreads,
  ThreadReadLabel,
  threadReadLabel,
  useThreadReadTarget,
} from "./TimelineWorkEntryRow";
import {
  workToneIconClassName,
  workEntryRawCommand,
  buildToolCallExpandedBody,
} from "./TimelineWorkEntryRow.logic";
import { inspectorHasDetail, inspectorRepeatsLabel } from "./V2ItemInspector.logic";

const toolCallExpandedBodyClassName =
  "min-w-0 cursor-text whitespace-pre-wrap wrap-anywhere font-mono text-secondary-label text-(length:--font-size-code,var(--text-2xs)) leading-relaxed select-text";

const stopRowToggle = (e: { stopPropagation: () => void }) => e.stopPropagation();

/**
 * One thought, a paragraph of its reasoning entry. It shows whole while it is the newest entry of a
 * live group, and otherwise one line that a click opens in place. The entry's last row also lists,
 * one line each, the paragraphs its fetched full text adds to a clipped preview; in a `tail`, which
 * shows a group's last rows, only the last of them.
 */
function ReasoningTraceContent({
  entry,
  part,
  whole,
  tail,
  windowKey,
}: {
  entry: TimelineWorkEntry;
  part: number;
  whole: boolean;
  tail: boolean;
  windowKey: string;
}) {
  const ctx = use(TimelineRowCtx);
  const { isWorking, latestRunId } = use(TimelineRowActivityCtx);
  const streaming =
    isWorking && entry.runId === latestRunId && entry.toolLifecycleStatus === "inProgress";
  const projected = entry.projectedItem;
  const fetches =
    projected !== undefined &&
    projected.item.type === "reasoning" &&
    turnItemNeedsDetailFetch(projected.item);
  const detail = useTurnItemDetail(
    fetches && projected !== undefined
      ? {
          environmentId: ctx.activeThreadEnvironmentId,
          threadId: projected.sourceThreadId,
          itemId: projected.sourceItemId,
          revision: turnItemDetailRevision(projected.item),
        }
      : null,
    ctx.turnItemSource?.detail,
  );
  const fetchedItem = detail.data?.item;
  const fetchedReasoning = fetchedItem?.type === "reasoning" ? fetchedItem : null;
  const pending = fetches && fetchedReasoning === null && detail.isPending;
  const unavailable = fetches && fetchedReasoning === null && detail.data?.item === null;
  const error = fetches && fetchedReasoning === null && !unavailable ? detail.error : null;
  const last = part >= reasoningParagraphs(entry.detail ?? "").length - 1;
  const paragraphs = reasoningParagraphs(fetchedReasoning?.text ?? entry.detail ?? "");
  const thoughts = paragraphs.slice(part, last ? undefined : part + 1);
  // A full text with fewer paragraphs than streamed leaves the later rows nothing to show.
  if (part > 0 && thoughts.length === 0) return null;
  const lines = thoughts.length === 0 ? [""] : thoughts;
  const first = tail ? lines.length - 1 : 0;
  return (
    <div className="process-reasoning min-w-0 text-sm leading-relaxed text-foreground/70 italic">
      {lines.map((thought, index) => {
        if (index < first) return null;
        const final = index === lines.length - 1;
        const lineKey = index === 0 ? windowKey : `${windowKey}:${index}`;
        return (
          <div key={lineKey} className="flex min-w-0 items-baseline gap-1.5 px-0.5 py-1">
            <WorkLogIcon>
              <ToolActivityIconView
                icon={undefined}
                fallbackName="brain"
                className="block size-4 shrink-0 stroke-2 text-icon-muted"
                muted
              />
            </WorkLogIcon>
            <div className="min-w-0 flex-1">
              <TimelineWindow lines={1} ellipsis held={whole && final} openKey={lineKey}>
                <ChatMarkdown
                  text={thought}
                  cwd={ctx.markdownCwd}
                  threadRef={ctx.threadRef ?? undefined}
                  skills={ctx.skills}
                  isStreaming={streaming && last && final}
                  headingLevelOffset={MESSAGE_HEADING_LEVEL}
                  onUseArtifactTemplate={ctx.onUseArtifactTemplate}
                  onImageExpand={ctx.onImageExpand}
                  lineBreaks
                />
              </TimelineWindow>
            </div>
          </div>
        );
      })}
      {/* The streamed text stays while the full text loads. */}
      {last && (pending || error || unavailable) ? (
        <div className="pb-1 pl-7">
          <TurnItemDetailStatus pending={pending} error={error} unavailable={unavailable} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * Rendered in an entry's disclosure, so its header line sticks for as long as the body is shown,
 * including while it closes.
 */
function StickyEntryLine({ line }: { line: RefObject<HTMLDivElement | null> }) {
  const { listRef } = use(TimelineRowCtx);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- marks the line sticky before paint and observes whether it sticks in the timeline's scroll node
  useLayoutEffect(() => {
    const element = line.current;
    const root = listRef.current?.getScrollableNode();
    if (!element || !(root instanceof HTMLElement)) return;
    element.toggleAttribute("data-sticky", true);
    const stopObserving = observeStuckLine(element, root);
    return () => {
      stopObserving();
      element.removeAttribute("data-sticky");
    };
  }, [line, listRef]);
  return null;
}

type WorkEntryRowProps = {
  workEntry: TimelineWorkEntry;
  workspaceRoot: string | undefined;
  displayLabel?: string | undefined;
  onToggleEntry?: ((toggle: WorkEntryToggle) => void) | undefined;
  /** The entry shows in a collapsed live group's tail. */
  live?: boolean | undefined;
  /** The paragraph a reasoning entry's row shows. */
  thoughtPart?: number | undefined;
  /** The newest entry of a live group. */
  newest?: boolean | undefined;
  /** The row, which remembers an opened thought across remounts. */
  anchorKey?: string | undefined;
};

export const SimpleWorkEntryRow = memo(function SimpleWorkEntryRow(props: WorkEntryRowProps) {
  if (props.workEntry.itemType === "reasoning") {
    return (
      <ReasoningTraceContent
        entry={props.workEntry}
        part={props.thoughtPart ?? 0}
        whole={props.newest === true}
        tail={props.live === true}
        windowKey={`${props.anchorKey ?? props.workEntry.id}:thought`}
      />
    );
  }
  const item = props.workEntry.projectedItem?.item;
  const childThreadId =
    item?.type === "notification" ? notificationChildThreadId(item.source) : undefined;
  if (item?.type !== "notification" || childThreadId === undefined) {
    return <WorkEntryLogRow {...props} />;
  }
  const ctx = use(TimelineRowCtx);
  return (
    <SubagentNotificationLink
      parentRef={scopeThreadRef(ctx.activeThreadEnvironmentId, item.threadId)}
      childThreadId={childThreadId}
      taskIds={item.source.kind === "delegated_task" ? item.source.taskIds : undefined}
      outcome={item.outcome}
      createdAt={props.workEntry.createdAt}
      timestampFormat={ctx.timestampFormat}
      onOpenThread={ctx.onOpenThread}
      fallback={<WorkEntryLogRow {...props} />}
    />
  );
});

function WorkEntryLogRow(props: WorkEntryRowProps) {
  const { workEntry, workspaceRoot, displayLabel } = props;
  const ctx = use(TimelineRowCtx);
  const serverIcon = useMcpServerIcon(workEntry.toolSource?.key);
  const gt = useGT();
  const m = useMessages();
  const { threadRef, onImageExpand, timestampFormat } = ctx;
  const { retryableWorkspacePreparationRunIds, onRetryWorkspacePreparation } = ctx;
  const threadTarget = useThreadReadTarget(
    workEntry,
    ctx.activeThreadEnvironmentId,
    ctx.threadRef !== null,
  );
  const createdThread =
    workEntry.projectedItem?.item.type === "thread_created"
      ? workEntry.projectedItem.item
      : undefined;
  const notifiedSubagentThreadId =
    workEntry.projectedItem?.item.type === "notification"
      ? notificationChildThreadId(workEntry.projectedItem.item.source)
      : undefined;
  const canOpenThreads = use(SideThreadsOpenContext);
  const relatedThreads = canOpenThreads
    ? rowRelatedThreads(workEntry.projectedItem?.item, ctx.activeThreadEnvironmentId)
    : [];
  const groupView = use(ForkWorkGroupViewCtx);
  const expandedEntries =
    groupView?.state.expandedEntries ?? ctx.workGroupViewState.expandedEntries;
  const [expanded, setExpanded] = useState(() => expandedEntries.has(workEntry.id));
  const lineRef = useRef<HTMLDivElement>(null);
  const syncLayout = useSyncLayout();
  const labelRef = useRef<HTMLSpanElement>(null);
  const [labelCutOff, setLabelCutOff] = useState(false);
  const toggleExpanded = () => {
    const next = !expanded;
    const line = lineRef.current;
    const entry = line?.parentElement;
    const toggle =
      line && entry ? { entry, line, expanding: next, live: props.live === true } : undefined;
    if (toggle) {
      if (groupView) groupView.onToggleEntry(toggle);
      else props.onToggleEntry?.(toggle);
    }
    if (next) expandedEntries.add(workEntry.id);
    else expandedEntries.delete(workEntry.id);
    if (!next && workEntry.projectedItem?.item.type === "file_change") setLabelCutOff(false);
    setExpanded(next);
    syncLayout();
  };
  const questionHeading = workEntry.questionAnswer
    ? getQuestionTextPreview(workEntry.questionAnswer)
    : "";
  const previewText =
    questionHeading || (displayLabel ?? processEntryLabel(workEntry, workspaceRoot, m));
  const item = workEntry.projectedItem?.item;
  const labelOnly = item !== undefined && inspectorRepeatsLabel(item, previewText);
  // An opened edit row wraps a cut-off file name, since its panel no longer repeats the path.
  const opensFileName = expanded && item?.type === "file_change";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only layout knows whether the label fits on one line
  useLayoutEffect(() => {
    const label = labelRef.current;
    const measures = labelOnly ? !expanded : opensFileName && !labelCutOff;
    if (!label || !measures || !previewText) return;
    const measure = () => setLabelCutOff(label.scrollWidth > label.clientWidth);
    measure();
    return observeResize(label, measure);
  }, [labelOnly, expanded, opensFileName, labelCutOff, previewText]);
  const labelUncut = expanded && (labelOnly || (opensFileName && labelCutOff));
  // Only a notice's summary names its threads; a question can repeat a thread's title by chance.
  const threadNames =
    item?.type === "notification"
      ? splitThreadNames(previewText, relatedThreads)
      : { parts: [previewText], unnamed: relatedThreads };
  // Every name in the label is a link, so none may be cut off.
  const wrapLabel = labelUncut || threadNames.parts.length > 1;
  const selectableLabel = labelUncut || opensFileName;
  const commandNotice =
    !wrapLabel && item?.type === "notification" && item.summary === previewText
      ? commandNotificationLabel(item)
      : undefined;
  const pendingApproval =
    item?.type === "approval_request" ? ctx.pendingApprovals.get(item.requestId) : undefined;
  if (pendingApproval) return <TimelinePendingApprovalRow approval={pendingApproval} />;
  const notice = workEntry.structuredPayload;
  // The sign-in that finishes a server an agent added for the user; other notices stay rows.
  if (
    notice?.type === "system_notice" &&
    notice.mcpSignIn?.requested === true &&
    notice.providerThreadId !== null
  ) {
    return (
      <McpSignInCard
        environmentId={ctx.activeThreadEnvironmentId}
        threadId={notice.threadId}
        providerThreadId={notice.providerThreadId}
        server={notice.mcpSignIn.server}
        noticeAt={DateTime.toEpochMillis(notice.updatedAt)}
      />
    );
  }
  if (item?.type === "error" && item.status === "failed") {
    const warning = item.failure.class === "usage_limit";
    const resetAt = item.failure.resetAt;
    const verificationUrl = item.failure.verificationUrl;
    // The reset time is the viewer's local time; naming the zone keeps it
    // unambiguous. Both read the zone now, since the device's can change.
    const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    const resetTime = resetAt
      ? `${formatUpcomingTimestamp(resetAt, timestampFormat, undefined, timeZone, m)} (${timeZone})`
      : null;
    const label = warning
      ? resetTime
        ? gt`Usage limit reached. Retry after ${{ resetTime }}.`
        : gt`Usage limit reached.`
      : workEntry.label;
    const retryRunId =
      item.runId !== null &&
      retryableWorkspacePreparationRunIds.has(item.runId) &&
      item.failure.code === ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE
        ? item.runId
        : null;
    return (
      <WorkLogRow
        data-v2-item-type="error"
        data-v2-item-visibility={workEntry.projectedItem?.visibility}
        wrapLabel
        icon={
          <CircleAlertIcon
            className={cn("size-4", warning ? "text-warning" : "text-destructive")}
          />
        }
        label={
          <span
            className={cn(
              "text-sm font-medium",
              warning ? "text-warning-foreground" : "text-destructive-foreground",
            )}
          >
            {label}
          </span>
        }
        trailing={
          <TimelineRowTimestamp
            createdAt={workEntry.createdAt}
            timestampFormat={timestampFormat}
            alwaysVisible
          />
        }
      >
        {!warning ? (
          <p className="ms-7.5 whitespace-pre-wrap break-words py-1 text-sm leading-relaxed text-foreground/80">
            {item.failure.message}
          </p>
        ) : null}
        {verificationUrl !== undefined ? (
          <div className="ms-7.5 pb-1">
            <Button
              size="xs"
              variant="outline"
              render={<a href={verificationUrl} target="_blank" rel="noopener noreferrer" />}
            >
              <T>Verify Google account</T>
              <ExternalLinkIcon aria-hidden />
            </Button>
          </div>
        ) : null}
        {retryRunId !== null && onRetryWorkspacePreparation ? (
          <div className="ms-7.5 pb-1">
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => onRetryWorkspacePreparation(retryRunId)}
            >
              <RotateCcwIcon aria-hidden />
              <T>Retry</T>
            </Button>
          </div>
        ) : null}
      </WorkLogRow>
    );
  }
  const toneIconClassName = workToneIconClassName(workEntry.tone);
  const showWarningIndicator = workEntry.sourceActivityKind === "runtime.warning";
  // Only agent-level errors stand out; a failed tool call reads like any other.
  const showDestructiveRowStyle =
    !showWarningIndicator &&
    workEntryDisplayIndicatesToolFailure(workEntry) &&
    (workEntrySignalsSevereFailure(workEntry) || !workLogEntryIsToolLike(workEntry));
  const entryIconName =
    showWarningIndicator || showDestructiveRowStyle ? "circle-alert" : workEntryIconName(workEntry);
  const entryToolIcon =
    showWarningIndicator || showDestructiveRowStyle
      ? undefined
      : (workEntry.toolIcon ?? workEntry.toolSource?.icon ?? serverIcon);
  const answerPreview = workEntry.questionAnswer
    ? getQuestionAnswerHistory(
        workEntry.questionAnswer,
        userInputRequestQuestions(workEntry.structuredPayload),
        m,
      ).preview
    : null;
  const viewedImagePath = workEntryViewedImagePath(workEntry);
  const payload = workEntry.structuredPayload;
  const mcpSignIn =
    payload?.type === "system_notice" &&
    payload.mcpSignIn !== undefined &&
    payload.providerThreadId !== null ? (
      <McpSignInAction
        environmentId={ctx.activeThreadEnvironmentId}
        threadId={payload.threadId}
        providerThreadId={payload.providerThreadId}
        server={payload.mcpSignIn.server}
        noticeAt={DateTime.toEpochMillis(payload.updatedAt)}
      />
    ) : null;
  const skill =
    payload?.type === "dynamic_tool"
      ? claudeSkillInvocation(payload.toolName, payload.input)
      : undefined;
  const fileRead = toolGroupAction(workEntry) === "read";
  const plainOutput = fileRead
    ? workEntryReadOutput(workEntry, workspaceRoot)
    : skill
      ? (skill.args ?? null)
      : undefined;
  const viewedImage =
    viewedImagePath && threadRef
      ? resolveViewedImageAsset(viewedImagePath, {
          threadId: threadRef.threadId,
          workspaceRoot,
        })
      : null;
  const groupViewedImages = groupView?.viewedImages;
  // Images in this entry's expanded body page through the group's viewed images, like its strip.
  const expandImage =
    viewedImage && groupViewedImages
      ? (preview: ExpandedImagePreview) =>
          onImageExpand(workGroupImageGallery(groupViewedImages, viewedImagePath, preview))
      : onImageExpand;
  const canExpand =
    previewText.trim().length > 0 ||
    (workEntry.itemType === "dynamic_tool" && workEntry.toolData !== undefined) ||
    Boolean(
      workEntryRawCommand(workEntry) ||
      workEntry.command?.trim() ||
      workEntry.detail?.trim() ||
      workEntry.changedFiles?.length ||
      viewedImage,
    );
  const expandedBody =
    expanded && (plainOutput !== undefined || item === undefined)
      ? plainOutput !== undefined
        ? plainOutput
        : buildToolCallExpandedBody(
            workEntry,
            workspaceRoot,
            previewText,
            viewedImage ? viewedImagePath : null,
            m,
          )
      : null;
  const fallbackCommand =
    workEntry.projectedItem === undefined && plainOutput === undefined
      ? (workEntryRawCommand(workEntry) ?? workEntry.command?.trim())
      : undefined;
  const plainBody = expandedBody ? (
    <TimelineWindow openKey={`window:${workEntry.id}:body`}>
      <pre className={toolCallExpandedBodyClassName}>{expandedBody}</pre>
    </TimelineWindow>
  ) : null;
  const showsPlainToolOutput =
    plainOutput !== undefined &&
    item !== undefined &&
    (turnItemNeedsDetailFetch(item) ||
      (fileRead && item.type === "dynamic_tool" && item.output != null));
  const canExpandProjectedItem = labelOnly
    ? expanded || labelCutOff
    : plainOutput !== undefined
      ? Boolean(plainOutput || viewedImage || workEntry.questionAnswer || showsPlainToolOutput)
      : item === undefined
        ? canExpand
        : Boolean(viewedImage || workEntry.questionAnswer || inspectorHasDetail(item));
  const iconWrapperClass = cn(
    "flex size-4 items-center justify-center",
    showWarningIndicator
      ? "text-warning"
      : showDestructiveRowStyle
        ? "text-destructive"
        : workEntry.tone === "tool"
          ? "text-icon-muted"
          : toneIconClassName,
  );
  const headingClass = showWarningIndicator
    ? "font-medium text-warning-foreground"
    : showDestructiveRowStyle
      ? "font-medium text-destructive-foreground"
      : "text-inherit";
  const threadLabel = threadReadLabel(previewText, workEntry, threadTarget, m);
  const accessiblePreview = [threadLabel?.text ?? previewText, answerPreview]
    .filter(Boolean)
    .join(": ");
  const threadLink = (reference: OrchestrationV2ThreadReference) => (
    <ThreadNameLink
      key={`${reference.environmentId ?? ""}:${reference.threadId}`}
      environmentId={ctx.activeThreadEnvironmentId}
      reference={reference}
      onOpenThread={ctx.onOpenThread}
    />
  );
  const rowToggleProps = canExpandProjectedItem
    ? {
        role: "button" as const,
        tabIndex: 0 as const,
        "aria-label": accessiblePreview,
        "aria-expanded": expanded,
        onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
          if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            toggleExpanded();
          }
        },
      }
    : undefined;
  // Find searches the answer while the row is closed, so it stays mounted outside the disclosure.
  // The toggle reads refs, so the reveal listener is made when React attaches the element.
  const questionAnswer = workEntry.questionAnswer ? (
    <QuestionAnswerHistory
      answer={workEntry.questionAnswer}
      questions={userInputRequestQuestions(workEntry.structuredPayload)}
      hidden={!expanded}
      revealRef={(element) =>
        findRevealRef(() => {
          if (!expanded) toggleExpanded();
        })(element)
      }
    />
  ) : null;

  return (
    <WorkLogRow
      data-work-entry-id={workEntry.id}
      data-v2-item-type={workEntry.projectedItem?.item.type}
      data-v2-item-visibility={workEntry.projectedItem?.visibility}
      lineRef={lineRef}
      onClick={
        canExpandProjectedItem
          ? (event) => {
              const selection = selectableLabel
                ? event.currentTarget.ownerDocument.defaultView?.getSelection()
                : null;
              if (
                selection &&
                !selection.isCollapsed &&
                labelRef.current?.contains(selection.anchorNode) &&
                selection.containsNode(event.target as Node, true)
              ) {
                event.stopPropagation();
                return;
              }
              toggleExpanded();
            }
          : undefined
      }
      toggle={rowToggleProps}
      wrapLabel={wrapLabel}
      icon={
        <span className={iconWrapperClass}>
          <ToolActivityIconView
            icon={entryToolIcon}
            fallbackName={entryIconName}
            className="block size-4 shrink-0 stroke-2"
            muted
          />
        </span>
      }
      label={
        <div className="min-w-0 flex-1 overflow-hidden">
          <p className="flex min-w-0 w-full items-baseline gap-1.5 text-sm leading-relaxed">
            <span
              ref={commandNotice ? undefined : labelRef}
              className={cn(
                answerPreview || mcpSignIn ? "min-w-0" : "min-w-0 flex-1",
                wrapLabel
                  ? "whitespace-pre-wrap wrap-anywhere"
                  : commandNotice
                    ? "flex"
                    : "truncate",
                selectableLabel && "select-text!",
                headingClass,
              )}
            >
              {commandNotice ? (
                <>
                  <span ref={labelRef} className="truncate">
                    {commandNotice.label}
                  </span>
                  <span className="shrink-0">{commandNotice.suffix}</span>
                </>
              ) : threadLabel ? (
                <ThreadReadLabel label={threadLabel} linked={ctx.threadRef !== null} />
              ) : (
                threadNames.parts.map((part) =>
                  typeof part === "string" ? part : threadLink(part),
                )
              )}
            </span>
            {answerPreview ? (
              <span
                dir="auto"
                className={cn(
                  "min-w-0 truncate",
                  expanded ? "text-muted-foreground" : "text-foreground",
                )}
              >
                {answerPreview}
              </span>
            ) : null}
            {mcpSignIn}
          </p>
        </div>
      }
      indicator={canExpandProjectedItem ? <WorkLogDisclosureIndicator expanded={expanded} /> : null}
      beside={
        threadNames.unnamed.length === 0
          ? undefined
          : threadNames.unnamed.map((reference) => (
              <span
                key={`${reference.environmentId ?? ""}:${reference.threadId}`}
                className="flex max-w-full min-w-0"
              >
                {item?.type === "user_input_request" ? (
                  <span className="flex min-w-0 gap-1 text-muted-foreground">
                    <T context="the thread's name follows">
                      <span className="shrink-0">answered by</span>{" "}
                      <Var>{threadLink(reference)}</Var>
                    </T>
                  </span>
                ) : (
                  threadLink(reference)
                )}
              </span>
            ))
      }
      trailing={
        <>
          {/* Notices skip the timestamp so hovering never moves Sign in. */}
          {item?.type !== "system_notice" ? (
            <TimelineRowTimestamp
              createdAt={workEntry.createdAt}
              timestampFormat={timestampFormat}
              className="leading-6"
            />
          ) : null}
          {createdThread ? (
            <button
              type="button"
              className="shrink-0 rounded-sm text-sm text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              aria-label={
                createdThread.title != null
                  ? gt`Open ${{ title: createdThread.title }}`
                  : gt`Open created thread`
              }
              onClick={(event) => {
                event.stopPropagation();
                ctx.onOpenThread(createdThread.targetThreadId);
              }}
              onKeyDown={stopRowToggle}
            >
              <T>Open chat</T>
            </button>
          ) : null}
          {notifiedSubagentThreadId ? (
            <NotifiedSubagentOpenButton
              threadId={notifiedSubagentThreadId}
              onOpenThread={ctx.onOpenThread}
              onKeyDown={stopRowToggle}
            />
          ) : null}
        </>
      }
    >
      <TimelineDisclosure open={expanded}>
        <StickyEntryLine line={lineRef} />
        {expanded && viewedImage && threadRef ? (
          <WorkLogDetails kind="media">
            <ChatMarkdownAssetImage
              environmentId={threadRef.environmentId}
              resource={viewedImage.resource}
              alt={viewedImage.alt}
              srcFragment={viewedImage.srcFragment}
              knownSize={workEntryViewedImageDimensions(workEntry)}
              workspaceRoot={workspaceRoot}
              maxHeightRem={16}
              onImageExpand={expandImage}
            />
          </WorkLogDetails>
        ) : null}
        {expanded ? questionAnswer : null}
        {expanded &&
        !labelOnly &&
        !workEntry.questionAnswer &&
        canExpandProjectedItem &&
        (expandedBody ||
          fallbackCommand ||
          showsPlainToolOutput ||
          (workEntry.projectedItem && plainOutput === undefined)) ? (
          <WorkLogDetails kind={item?.type === "file_change" ? "compact-panel" : "panel"}>
            {fallbackCommand ? (
              <ToolCallBody
                command={fallbackCommand}
                output={workEntry.detail ?? null}
                images={[]}
                environmentId={ctx.activeThreadEnvironmentId}
                pending={false}
                unavailable={false}
                error={null}
                empty
                running={workEntry.toolLifecycleStatus === "inProgress"}
                windowKey={workEntry.id}
              />
            ) : workEntry.projectedItem && plainOutput === undefined ? (
              <V2ItemInspector
                projectedItem={workEntry.projectedItem}
                environmentId={ctx.activeThreadEnvironmentId}
                cwd={ctx.markdownCwd}
                workspaceRoot={workspaceRoot}
                onOpenToolDiff={ctx.onOpenToolDiff}
                onImageExpand={expandImage}
                source={ctx.turnItemSource}
                rowLabel={previewText}
              />
            ) : showsPlainToolOutput && workEntry.projectedItem ? (
              <FetchedToolOutput
                projectedItem={workEntry.projectedItem}
                environmentId={ctx.activeThreadEnvironmentId}
                fileRead={fileRead}
                cwd={ctx.markdownCwd ?? workspaceRoot}
                workspaceRoot={workspaceRoot}
                fallbackBody={plainBody}
                onImageExpand={expandImage}
                source={ctx.turnItemSource}
                showsViewedImage={Boolean(viewedImage)}
              />
            ) : (
              plainBody
            )}
          </WorkLogDetails>
        ) : null}
      </TimelineDisclosure>
      {!expanded && ctx.findActive ? questionAnswer : null}
    </WorkLogRow>
  );
}

function NotifiedSubagentOpenButton(props: {
  readonly threadId: ThreadId;
  readonly onOpenThread: (
    threadId: ThreadId,
    environmentId?: EnvironmentId,
    intent?: SideThreadOpenIntent,
  ) => void;
  readonly onKeyDown: (event: KeyboardEvent) => void;
}) {
  const gt = useGT();
  const trigger = useSideThreadTrigger();
  const handlers = trigger((intent) => props.onOpenThread(props.threadId, undefined, intent));
  return (
    <InlineButton
      aria-label={gt`Open subagent thread`}
      {...handlers}
      onClick={(event) => {
        event.stopPropagation();
        handlers.onClick?.(event);
      }}
      onKeyDown={(event) => {
        props.onKeyDown(event);
        handlers.onKeyDown?.(event);
      }}
    >
      <T>Open subagent</T>
    </InlineButton>
  );
}
