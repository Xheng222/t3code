import {
  WorkLogBlock,
  WorkLogButton,
  WorkLogDisclosureIndicator,
  WorkLogList,
  WorkLogRow,
} from "./WorkLog";
import type { WorktreeSetupSnapshot } from "@t3tools/contracts/worktreeSetup";
import {
  resolveViewedImageAsset,
  workEntriesViewedImagePaths,
} from "@t3tools/client-runtime/work-log/presentation";
import { useAssetUrls } from "~/assets/assetUrls";
import { tickTextContent } from "~/lib/tickTextContent";
import { observeVisibleAnimation } from "../../lib/visibleAnimation";
import { msg, T, useGT, useMessages } from "gt-react";
import { memo, use, useState, type ComponentProps, type ReactNode, type Ref } from "react";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import type { MessageResolver } from "~/i18n/messages";
import { assetMediaActionsSource } from "./ChatMarkdownMedia";
import { Minimize2Icon } from "lucide-react";
import { Button } from "../ui/button";
import { workEntryIsVisibleInGroup, type MessagesTimelineRow } from "./MessagesTimeline.logic";
import { useLiveHeaderLabel, waitingResponseLabel } from "./activityPresentation.fork";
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
import {
  ForkTimelineRowCtx,
  ForkWorkGroupViewCtx,
  type WorkEntryToggle,
} from "./timelineRowContext.fork";
import { ProviderStartingIcon } from "./ProviderStartingIcon";
import { TimelineRowTimestamp, ActivityShimmerOverlay } from "./TimelineRowParts";
import { SimpleWorkEntryRow } from "./TimelineWorkEntryRow.fork";
import { formatWorkingTimerNow } from "./TimelineWorkGroupRows.logic";
import { RollingLine, useLabelRoll, type HeaderLine } from "./useLabelRoll.fork";

export const WorkGroupSection = memo(function WorkGroupSection({
  anchorKey,
  groupedEntries,
  groupId,
  displayLabel,
  viewedImagePaths,
  live,
  thoughtPart,
  newest = false,
}: {
  anchorKey: string;
  groupedEntries: Extract<MessagesTimelineRow, { kind: "work" }>["groupedEntries"];
  groupId?: string | undefined;
  displayLabel?: string | undefined;
  /** The whole group's viewed images, when this section shows only some of its entries. */
  viewedImagePaths?: ReadonlyArray<string> | undefined;
  /** The entry shows in a collapsed live group's tail. */
  live?: boolean | undefined;
  /** The paragraph a reasoning entry's row shows. */
  thoughtPart?: number | undefined;
  /** The newest entry of a live group. */
  newest?: boolean;
}) {
  const { workspaceRoot } = use(TimelineRowCtx);
  const { onWorkEntryToggle, workGroupViewState } = use(ForkTimelineRowCtx);
  const gt = useGT();
  const onToggleEntry = (toggle: WorkEntryToggle) => onWorkEntryToggle(anchorKey, toggle);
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
      live={live}
      thoughtPart={thoughtPart}
      newest={newest}
      anchorKey={anchorKey}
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

function LiveWorkEntryTimelineRow({
  row,
  replaces,
}: {
  row: Extract<TimelineRow, { kind: "work-live" }>;
  replaces: HeaderLine | null;
}) {
  const ctx = use(TimelineRowCtx);
  const label = useLiveHeaderLabel(row.entry, row.active);
  return (
    <LiveGroupHeader
      line={{ text: label }}
      replaces={replaces}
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
  const waiting: HeaderLine | null =
    row.kind === "work-waiting"
      ? {
          text: m(row.providerStartingLabel ?? waitingResponseLabel(row.verb)),
          icon: row.providerStarting ? (
            <ProviderStartingIcon
              environmentId={ctx.activeThreadEnvironmentId ?? null}
              instanceId={row.providerStarting.instanceId}
              driver={row.providerStarting.driver}
            />
          ) : null,
        }
      : null;
  // The waiting line, kept for the live header that takes its place.
  const [waited, setWaited] = useState<HeaderLine | null>(null);
  const kept = row.kind === "work-toggle" ? null : (waiting ?? waited);
  if (kept?.text !== waited?.text) setWaited(kept);
  return (
    <WorkLogBlock layout="group-header" continues={row.continuesWorkLog}>
      {waiting ? (
        <LiveGroupHeader
          line={waiting}
          count={0}
          expanded={false}
          createdAt={row.createdAt}
          timestampFormat={ctx.timestampFormat}
        />
      ) : row.kind === "work-live" ? (
        <LiveWorkEntryTimelineRow row={row} replaces={waited} />
      ) : row.kind === "work-toggle" ? (
        <WorkGroupToggleTimelineRow row={row} />
      ) : null}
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
      name={row.summary}
      label={<span className="block min-w-0 ps-0.5">{row.summary}</span>}
      count={row.hiddenCount}
      expanded={row.expanded}
      createdAt={row.createdAt}
      timestampFormat={ctx.timestampFormat}
      onToggle={() => ctx.onToggleWorkGroup(row.groupId, row.id)}
    />
  );
}

function LiveGroupHeader({
  line,
  replaces = null,
  ...header
}: { line: HeaderLine; replaces?: HeaderLine | null } & Omit<
  ComponentProps<typeof WorkGroupHeader>,
  "name" | "label" | "indicatorRef"
>) {
  const { from, labelRef, indicatorRef } = useLabelRoll(line, replaces);
  const content = <RollingLine {...line} from={from} />;
  // Rolling, the line it replaces may run past the end of this one.
  const overflow =
    from === null ? "truncate" : "overflow-x-visible overflow-y-clip whitespace-nowrap";
  return (
    <WorkGroupHeader
      {...header}
      name={line.text}
      indicatorRef={indicatorRef}
      label={
        <span
          ref={labelRef}
          className={cn(
            "block min-w-0 ps-0.5 font-medium text-foreground motion-safe:text-secondary-label",
            overflow,
          )}
        >
          <span
            ref={observeVisibleAnimation}
            className={cn(
              "live-tool-shine relative inline-block max-w-full align-bottom",
              overflow,
              from !== null && "mask-y-from-80% mask-no-clip",
            )}
          >
            {content}
            <ActivityShimmerOverlay className="truncate">{content}</ActivityShimmerOverlay>
          </span>
        </span>
      }
    />
  );
}

function WorkGroupHeader({
  name,
  label,
  indicatorRef,
  count,
  expanded,
  createdAt,
  timestampFormat,
  onToggle,
}: {
  name: string;
  label: ReactNode;
  indicatorRef?: Ref<HTMLSpanElement>;
  count: number;
  expanded: boolean;
  createdAt: string | null;
  timestampFormat: TimestampFormat;
  onToggle?: () => void;
}) {
  const hasHistory = count > 0;
  const content = {
    label,
    wrapLabel: true,
    indicator: hasHistory ? (
      <span ref={indicatorRef} className="shrink-0">
        <WorkLogDisclosureIndicator expanded={expanded} />
      </span>
    ) : null,
    trailing: (
      <span className="flex h-6 shrink-0 items-center gap-1.5">
        {createdAt ? (
          <TimelineRowTimestamp createdAt={createdAt} timestampFormat={timestampFormat} />
        ) : null}
      </span>
    ),
  };
  return hasHistory ? (
    <WorkLogButton {...content} aria-label={name} aria-expanded={expanded} onClick={onToggle} />
  ) : (
    <WorkLogRow {...content} aria-label={name} />
  );
}
