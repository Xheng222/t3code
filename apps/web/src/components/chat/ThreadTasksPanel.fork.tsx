import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useAtomValue } from "@effect/atom-react";
import { environmentThreadDetails } from "../../state/threads";
import { findLatestTodoList } from "../../session-logic.fork";
import { ThreadDetailsTasks } from "./ThreadDetailsTasks";

export function ThreadTasksPanel({
  environmentId,
  threadId,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
}) {
  const plan = useAtomValue(
    environmentThreadDetails.quietThreadAtom(scopeThreadRef(environmentId, threadId)),
    (thread) => findLatestTodoList(thread?.projection ?? null),
  );
  if (!plan || plan.steps.every((step) => step.status === "completed")) return null;
  return (
    <div className="dropdown-glass overflow-hidden rounded-2xl" data-thread-tasks-panel>
      <ThreadDetailsTasks plan={plan} compact={false} alwaysExpanded />
    </div>
  );
}
