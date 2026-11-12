import { TimelinePendingApprovalRow } from "./TimelinePendingApprovalRow";
import { WorkLogBlock, WorkLogButton, WorkLogList, WorkLogRow } from "./WorkLog";
import type { WorktreeSetupSnapshot } from "@t3tools/contracts/worktreeSetup";
import {
  resolveViewedImageAsset,
  workEntriesViewedImagePaths,
} from "@t3tools/client-runtime/work-log/presentation";
import { useAssetUrls } from "~/assets/assetUrls";
import { tickTextContent } from "~/lib/tickTextContent";
import { observeVisibleAnimation } from "../../lib/visibleAnimation";
import { msg, T, useGT, useMessages } from "gt-react";
import { memo, use, type ReactNode } from "react";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import type { MessageResolver } from "~/i18n/messages";
import { workEntryDisplayIndicatesToolFailure } from "../../session-logic";
import { assetMediaActionsSource } from "./ChatMarkdownMedia";
import { Minimize2Icon } from "lucide-react";
import { Button } from "../ui/button";
import { workEntryIsVisibleInGroup, type MessagesTimelineRow } from "./MessagesTimeline.logic";
import { processActivityLabel } from "./MessagesTimeline.logic.fork";
import { waitingResponseLabel } from "./activityPresentation.fork";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Spinner } from "../ui/spinner";
import { WorktreeSetupCard } from "./WorktreeSetupCard";
import { cn } from "~/lib/utils";
import { type TimestampFormat } from "@t3tools/contracts/settings";
import {
  TimelineRowCtx,
  TimelineRowActivityCtx,
  type TimelineRow,
  type WorkGroupViewedImage,
} from "./timelineRowContext";
import { ForkTimelineRowCtx, ForkWorkGroupViewCtx } from "./timelineRowContext.fork";
import { ProviderStartingIcon } from "./ProviderStartingIcon";
import { TimelineRowTimestamp, ActivityShimmerOverlay } from "./TimelineRowParts";
import { SimpleWorkEntryRow } from "./TimelineWorkEntryRow.fork";
import { formatWorkingTimerNow } from "./TimelineWorkGroupRows.logic";
import {
  TimelineDisclosure,
  TimelineDisclosureIndicator,
  useClosingMotionChildren,
} from "./timelineMotion.fork";

export const WorkGroupSection = memo(function WorkGroupSection({
  anchorKey,
  groupedEntries,
  groupId,
  displayLabel,
  viewedImagePaths,
  preview = false,
}: {
  anchorKey: string;
  groupedEntries: Extract<MessagesTimelineRow, { kind: "work" }>["groupedEntries"];
  groupId?: string | undefined;
  displayLabel?: string | undefined;
  /** The whole group's viewed images, when this section shows only some of its entries. */
  viewedImagePaths?: ReadonlyArray<string> | undefined;
  preview?: boolean;
}) {
  const { workspaceRoot } = use(TimelineRowCtx);
  const { onWorkEntryToggle, workGroupViewState } = use(ForkTimelineRowCtx);
  const gt = useGT();
  const onToggleEntry = () => onWorkEntryToggle(anchorKey);
  // Group members are already filtered together with their current status.
  const nonEmptyEntries = groupId
    ? groupedEntries
    : groupedEntries.filter(
        (entry) => entry.itemType !== "reasoning" || workEntryIsVisibleInGroup(entry),
      );
  const viewedImages = useWorkGroupViewedImages(
    groupId ? (viewedImagePaths ?? workEntriesViewedImagePaths(groupedEntries)) : [],
  );
  if (nonEmptyEntries.length === 0) return null;
  const content = nonEmptyEntries.map((workEntry) => (
    <SimpleWorkEntryRow
      key={workEntry.id}
      workEntry={workEntry}
      workspaceRoot={workspaceRoot}
      displayLabel={displayLabel}
      onToggleEntry={onToggleEntry}
      preview={preview}
    />
  ));
  if (!groupId) return <section aria-label={gt`Activity`}>{content}</section>;
  return (
    <ForkWorkGroupViewCtx value={{ state: workGroupViewState, viewedImages, onToggleEntry }}>
      <WorkLogList>{content}</WorkLogList>
    </ForkWorkGroupViewCtx>
  );
});

// The gallery an expanded entry opens is built from the group's entries rather than from the
// thumbnail strip's mounted images, which form their own virtualized row.
function useWorkGroupViewedImages(
  paths: ReadonlyArray<string>,
): ReadonlyArray<WorkGroupViewedImage> {
  const { threadRef, workspaceRoot, activeThreadEnvironmentId } = use(TimelineRowCtx);
  const gt = useGT();
  const fallbackName = gt({ context: "fallback name of an image without alt text" })`image`;
  const viewed = threadRef
    ? paths.flatMap((path) => {
        const asset = resolveViewedImageAsset(path, {
          threadId: threadRef.threadId,
          workspaceRoot,
        });
        return asset ? [{ path, asset }] : [];
      })
    : [];
  const environmentId = threadRef?.environmentId ?? activeThreadEnvironmentId;
  const urls = useAssetUrls(
    environmentId,
    viewed.map(({ asset }) => asset.resource),
  );
  return viewed.map(({ path, asset }, index) => {
    const url = urls[index];
    if (!url) return { path, item: null };
    const src = url + asset.srcFragment;
    const name = asset.alt.trim() || fallbackName;
    return {
      path,
      item: {
        src,
        name,
        actionsSource: assetMediaActionsSource({
          environmentId,
          resource: asset.resource,
          kind: "image",
          name: asset.alt || fallbackName,
          src,
          workspaceRoot,
        }),
      },
    };
  });
}

function formatWorkingTimer(
  startIso: string,
  endIso: string,
  resolve: MessageResolver,
): string | null {
  const startedAtMs = Date.parse(startIso);
  const endedAtMs = Date.parse(endIso);
  if (!Number.isFinite(startedAtMs) || !Number.isFinite(endedAtMs)) {
    return null;
  }

  const elapsedSeconds = Math.max(0, Math.floor((endedAtMs - startedAtMs) / 1000));
  if (elapsedSeconds < 60) {
    return resolve(msg`${{ seconds: elapsedSeconds }}s`);
  }

  return formatDuration(elapsedSeconds * 1_000, resolve);
}

function WorkingTimer({
  createdAt,
  completedAt,
}: {
  createdAt: string;
  completedAt?: string | null;
}) {
  const { activeThreadEnvironmentId } = use(TimelineRowCtx);
  const m = useMessages();
  return (
    <span
      ref={tickTextContent(
        () =>
          completedAt
            ? (formatWorkingTimer(createdAt, completedAt, m) ?? m(msg`${{ seconds: 0 }}s`))
            : formatWorkingTimerNow(createdAt, activeThreadEnvironmentId, m),
        !completedAt,
      )}
      className="tabular-nums"
    />
  );
}

export function WorkingTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "working" }> }) {
  const { isCompacting, isPreparingWorktree, backgroundWorktreeSetup } =
    use(TimelineRowActivityCtx);
  const compacting = row.compacting === true || isCompacting;
  const shimmer = isPreparingWorktree || compacting;
  const label = isPreparingWorktree ? (
    <T>Setting up worktree…</T>
  ) : compacting ? (
    <CompactingLabel createdAt={row.createdAt} />
  ) : row.createdAt ? (
    <T>
      Working for <WorkingTimer createdAt={row.createdAt} completedAt={row.completedAt ?? null} />
    </T>
  ) : (
    <T>Working...</T>
  );
  return (
    <div className="border-b border-border/60 pb-2 pt-1 select-none">
      <div className="flex h-6 min-w-0 items-baseline gap-2 px-1 text-sm leading-relaxed text-muted-foreground tabular-nums">
        <span
          ref={shimmer ? observeVisibleAnimation : undefined}
          className="relative shrink-0 overflow-hidden whitespace-nowrap"
        >
          {label}
          {shimmer ? <ActivityShimmerOverlay>{label}</ActivityShimmerOverlay> : null}
        </span>
        {backgroundWorktreeSetup ? (
          <BackgroundWorktreeSetupChip snapshot={backgroundWorktreeSetup} />
        ) : null}
      </div>
    </div>
  );
}

function BackgroundWorktreeSetupChip({ snapshot }: { snapshot: WorktreeSetupSnapshot }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const terminalId = snapshot.setupScript?.terminalId ?? null;
  const openTerminal = ctx.onOpenWorktreeSetupTerminal;
  const onOpenTerminal = openTerminal && terminalId ? () => openTerminal(terminalId) : null;
  const scriptName = snapshot.setupScript?.name ?? gt`Setup script`;
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="ghost-muted"
            size="micro"
            className="ml-auto min-w-0 shrink-0"
            aria-label={gt`Background setup is still running: ${{ scriptName }}. Show setup progress.`}
          />
        }
      >
        <Spinner className="size-3 shrink-0" />
        <span className="truncate">
          <T>Background setup</T>
        </span>
      </PopoverTrigger>
      <PopoverPopup side="bottom" align="end" width="lg" padding="compact">
        <WorktreeSetupCard
          environmentId={ctx.activeThreadEnvironmentId}
          snapshot={snapshot}
          embedded
          onCancel={null}
          onWorkLocally={null}
          onOpenTerminal={onOpenTerminal}
        />
      </PopoverPopup>
    </Popover>
  );
}

function CompactingLabel({ createdAt }: { createdAt: string | null }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Minimize2Icon aria-hidden="true" className="size-3" />
      {createdAt ? (
        <span>
          <T>
            Compacting for <WorkingTimer createdAt={createdAt} />
          </T>
        </span>
      ) : (
        <T>Compacting…</T>
      )}
    </span>
  );
}

function LiveWorkEntryTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "work-live" }> }) {
  const ctx = use(TimelineRowCtx);
  const m = useMessages();
  const label = processActivityLabel(row.entry, m);

  const item = row.entry.projectedItem?.item;
  const pendingApproval =
    item?.type === "approval_request" ? ctx.pendingApprovals.get(item.requestId) : undefined;
  if (pendingApproval) return <TimelinePendingApprovalRow approval={pendingApproval} />;

  const failed = workEntryDisplayIndicatesToolFailure(row.entry);
  return (
    <WorkGroupHeader
      label={label}
      active
      failed={failed}
      expanded={row.expanded}
      count={row.groupedEntries.length}
      createdAt={row.createdAt}
      timestampFormat={ctx.timestampFormat}
      onToggle={() => ctx.onToggleWorkGroup(row.groupId, row.id)}
    />
  );
}

export function ProcessGroupTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "work-live" | "work-toggle" | "work-waiting" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const m = useMessages();
  const { providerStartingLabel, providerStarting } = use(TimelineRowActivityCtx);
  const closingHistory = useClosingMotionChildren();
  return (
    <WorkLogBlock layout="group-header" continues={row.continuesWorkLog}>
      {row.kind === "work-waiting" ? (
        <WorkGroupHeader
          label={m(providerStartingLabel ?? waitingResponseLabel(row.verb))}
          icon={
            providerStarting ? (
              <ProviderStartingIcon
                environmentId={ctx.activeThreadEnvironmentId ?? null}
                instanceId={providerStarting.instanceId}
                driver={providerStarting.driver}
              />
            ) : undefined
          }
          active
          count={0}
          expanded={false}
          createdAt={row.createdAt}
          timestampFormat={ctx.timestampFormat}
        />
      ) : row.kind === "work-live" ? (
        <LiveWorkEntryTimelineRow row={row} />
      ) : (
        <WorkGroupToggleTimelineRow row={row} />
      )}
      <TimelineDisclosure
        open={row.kind === "work-live" && !row.expanded}
        retainOnClose={row.kind !== "work-live" || !row.expanded}
        measureOnly={closingHistory}
      >
        {row.kind === "work-live" ? (
          <div data-activity-preview className="ml-2 border-l border-border/60 pl-2 pb-1">
            <WorkGroupSection
              anchorKey={row.id}
              groupedEntries={[row.entry]}
              groupId={row.groupId}
              preview
            />
          </div>
        ) : null}
      </TimelineDisclosure>
    </WorkLogBlock>
  );
}

function WorkGroupToggleTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "work-toggle" }>;
}) {
  const ctx = use(TimelineRowCtx);
  return (
    <WorkGroupHeader
      label={row.summary}
      count={row.hiddenCount}
      failed={row.hasFailure}
      expanded={row.expanded}
      createdAt={row.createdAt}
      timestampFormat={ctx.timestampFormat}
      onToggle={() => ctx.onToggleWorkGroup(row.groupId, row.id)}
    />
  );
}

export function WorkGroupHeader(props: {
  label: string;
  icon?: ReactNode;
  active?: boolean;
  trailing?: ReactNode;
  count: number;
  failed?: boolean | undefined;
  expanded: boolean;
  createdAt: string | null;
  timestampFormat: TimestampFormat;
  onToggle?: () => void;
}) {
  const gt = useGT();
  const hasHistory = props.count > 0;
  const content = {
    icon: props.icon,
    label: (
      <span
        className={cn(
          "block min-w-0 ps-0.5",
          props.active && "truncate font-medium text-foreground motion-safe:text-secondary-label",
        )}
      >
        <span
          ref={props.active ? observeVisibleAnimation : undefined}
          className={
            props.active
              ? "live-tool-shine relative inline-block max-w-full truncate align-bottom"
              : undefined
          }
        >
          {props.label}
          {props.active ? (
            <ActivityShimmerOverlay className="truncate">{props.label}</ActivityShimmerOverlay>
          ) : null}
        </span>
      </span>
    ),
    wrapLabel: true,
    trailing: (
      <span className="flex h-6 shrink-0 items-center gap-1.5">
        {props.trailing ??
          (props.createdAt ? (
            <TimelineRowTimestamp
              createdAt={props.createdAt}
              timestampFormat={props.timestampFormat}
            />
          ) : null)}
        {hasHistory ? (
          <TimelineDisclosureIndicator
            expanded={props.expanded}
            className="size-3 text-icon-muted"
          />
        ) : null}
      </span>
    ),
  };
  const label = props.failed ? gt`${{ label: props.label }}, tool call failed` : props.label;
  return hasHistory ? (
    <WorkLogButton
      {...content}
      aria-label={label}
      aria-expanded={props.expanded}
      onClick={props.onToggle}
    />
  ) : (
    <WorkLogRow {...content} aria-label={label} />
  );
}
