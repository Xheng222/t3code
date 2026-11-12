import { MessageId, NodeId, PlanId, RunId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { expect, it } from "vite-plus/test";

import { findLatestTodoList } from "./session-logic.fork";
import { makeThreadProjectionFixture } from "./test-fixtures";

it("picks the newest todo list by run, then by turn item, whatever the plan order", () => {
  const projection = makeThreadProjectionFixture();
  const now = projection.updatedAt;
  const run = (ordinal: number) => ({
    id: RunId.make(`run-${ordinal}`),
    threadId: projection.thread.id,
    ordinal,
    providerInstanceId: projection.thread.providerInstanceId,
    modelSelection: projection.thread.modelSelection,
    providerThreadId: null,
    userMessageId: MessageId.make(`message-${ordinal}`),
    rootNodeId: null,
    activeAttemptId: null,
    status: "completed" as const,
    requestedAt: now,
    startedAt: now,
    completedAt: now,
    checkpointId: null,
    contextHandoffId: null,
  });
  const plan = (key: string, runOrdinal: number, status: "active" | "superseded" = "active") => ({
    id: PlanId.make(`plan-${key}`),
    threadId: projection.thread.id,
    runId: RunId.make(`run-${runOrdinal}`),
    nodeId: NodeId.make(`node-${key}`),
    kind: "todo_list" as const,
    status,
    steps: [],
  });
  const item = (key: string, ordinal: number) =>
    ({
      id: TurnItemId.make(`item-${key}`),
      threadId: projection.thread.id,
      runId: RunId.make("run-2"),
      nodeId: NodeId.make(`node-${key}`),
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal,
      status: "completed",
      title: null,
      startedAt: now,
      completedAt: now,
      updatedAt: now,
      type: "todo_list",
      planId: PlanId.make(`plan-${key}`),
      steps: [],
    }) satisfies OrchestrationV2TurnItem;

  const latest = findLatestTodoList({
    ...projection,
    runs: [run(1), run(2)],
    plans: [
      plan("newest", 2),
      plan("older-run", 1),
      plan("stale", 2),
      plan("replaced", 2, "superseded"),
    ],
    turnItems: [item("newest", 20), item("stale", 10), item("replaced", 30)],
  });
  expect(latest?.id).toBe(PlanId.make("plan-newest"));
});
