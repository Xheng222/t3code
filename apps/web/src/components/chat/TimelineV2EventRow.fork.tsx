import { WorkLogBlock } from "./WorkLog";
import { TimelineDisclosure } from "./timelineMotion.fork";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useAtomValue } from "@effect/atom-react";
import { environmentThreadDetails } from "../../state/threads";
import { subagentGroupSummary } from "@t3tools/client-runtime/state/subagent-display";
import { useMessages } from "gt-react";
import { memo, use, useState } from "react";
import { SubagentElapsed, V2LifecycleRow } from "./V2LifecycleRow";
import { subagentGroupTiming } from "./TimelineV2EventRow.logic";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";
import { ForkTimelineRowCtx } from "./timelineRowContext.fork";
import { WorkGroupHeader } from "./TimelineWorkGroupRows.fork";
import { LIVE_TAIL_ENTRIES, usePacedActivity } from "./activityPresentation.fork";

/**
 * Every subagent row renders as a process group, even with a single member. Members are links to
 * their threads, so the group's window shows whole members inside its one row.
 */
export const V2SubagentGroup = memo(function V2SubagentGroup({
  row,
}: {
  row: Extract<TimelineRow, { kind: "event" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const forkCtx = use(ForkTimelineRowCtx);
  const m = useMessages();
  const groupId = `subagent-group:${row.id}`;
  const [expanded, setExpanded] = useState(() =>
    ctx.workGroupViewState.expandedEntries.has(groupId),
  );
  const members = (row.subagents ?? [row.projectedItem]).flatMap(({ item }) =>
    item.type === "subagent" ? [item] : [],
  );
  const liveAgents = useAtomValue(
    environmentThreadDetails.threadAtom(
      scopeThreadRef(ctx.activeThreadEnvironmentId, row.projectedItem.item.threadId),
    ),
    (thread) => thread?.projection.subagents,
  );
  const agents = members.map((item) => {
    const live = liveAgents?.find((agent) => agent.id === item.subagentId);
    return {
      item,
      status: live?.status ?? item.status,
      startedAt: live?.startedAt ?? item.startedAt,
      completedAt: live?.completedAt ?? item.completedAt,
    };
  });
  const current = row.processGroupActive === true;
  const latest = usePacedActivity({
    identity: `${ctx.routeThreadKey}\0${groupId}`,
    items: agents,
    getId: (agent) => agent.item.id,
    immediate: !current || expanded || forkCtx.activityImmediate,
    paused: forkCtx.presentationPaused,
  });
  // A current group shows its last members up to the paced one, and counts what it has shown.
  const end = current && latest ? agents.indexOf(latest) + 1 : 0;
  const label =
    row.waitingLabel ?? subagentGroupSummary(end > 0 ? agents.slice(0, end) : agents, m).label;
  const [wasCurrent, setWasCurrent] = useState(current);
  if (wasCurrent !== current) {
    setWasCurrent(current);
    if (!current) {
      setExpanded(false);
      ctx.workGroupViewState.expandedEntries.delete(groupId);
    }
  }
  const toggle = () => {
    ctx.onToggleWorkEntry(row.id, !expanded);
    if (expanded) ctx.workGroupViewState.expandedEntries.delete(groupId);
    else ctx.workGroupViewState.expandedEntries.add(groupId);
    setExpanded(!expanded);
  };

  return (
    <div data-subagent-group>
      <WorkLogBlock layout="group-header" continues={row.continuesWorkLog}>
        <WorkGroupHeader
          label={label}
          active={row.waitingLabel !== undefined}
          trailing={
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              <SubagentElapsed agent={subagentGroupTiming(agents)} />
            </span>
          }
          count={members.length}
          expanded={expanded}
          createdAt={row.createdAt}
          timestampFormat={ctx.timestampFormat}
          onToggle={toggle}
        />
        <TimelineDisclosure open={expanded || end > 0}>
          <div className="ml-2 border-l border-border/60 pl-2 pb-1">
            {members.map((item, index) => (
              <TimelineDisclosure
                key={item.id}
                open={expanded || (index < end && index >= end - LIVE_TAIL_ENTRIES)}
              >
                <V2LifecycleRow
                  environmentId={ctx.activeThreadEnvironmentId}
                  item={item}
                  runs={ctx.runs}
                  onOpenThread={ctx.onOpenThread}
                />
              </TimelineDisclosure>
            ))}
          </div>
        </TimelineDisclosure>
      </WorkLogBlock>
    </div>
  );
});
