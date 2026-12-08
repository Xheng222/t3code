import {
  CheckpointRef,
  MessageId,
  NodeId,
  RunAttemptId,
  RunId,
  ThreadId,
  TurnItemId,
  RuntimeRequestId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import {
  deriveTimelineEntriesFromVisibleTurnItems,
  deriveTimelineEntriesFromVisibleTurnItemsWithState,
  type TimelineEntry,
} from "../../session-logic";
import { makeStreamingTimelineFixture } from "../../test-fixtures";
import type { TurnDiffSummary } from "../../types";
import { describe, expect, it } from "vite-plus/test";
import {
  deriveMessagesTimelineRows,
  deriveMessagesTimelineRowsWithState,
  type MessagesTimelineRow,
  type MessagesTimelineRowsInput,
} from "./MessagesTimeline.logic";
import {
  processActivityLabel,
  processAnswerPreview,
  processEntryLabel,
  processRowHooks,
  reasoningParagraphs,
} from "./MessagesTimeline.logic.fork";
import { mSource } from "gt-react";
import {
  deriveProcessGroupRows,
  LIVE_TAIL_ENTRIES,
  withLiveTail,
} from "./activityPresentation.fork";

const withProcessRows = (input: MessagesTimelineRowsInput): MessagesTimelineRowsInput => ({
  ...input,
  processRows: processRowHooks,
});
// Unpaced, as when activity shows at once: a collapsed live group's tail ends at its latest entry.
const deriveProcessRows = (input: MessagesTimelineRowsInput) =>
  withLiveTail(deriveMessagesTimelineRows(withProcessRows(input)));

type WorkTimelineEntry = Extract<TimelineEntry, { kind: "work" }>;
const TURN_ID = RunId.make("turn-1");
const turnAt = (second: number) => `2026-01-01T00:00:0${second}Z`;
const turnWork = (
  id: string,
  second: number,
  fields: Omit<WorkTimelineEntry["entry"], "id" | "createdAt" | "runId" | "label">,
): WorkTimelineEntry => ({
  id: `${id}-entry`,
  kind: "work",
  createdAt: turnAt(second),
  entry: { id, createdAt: turnAt(second), runId: TURN_ID, label: id, ...fields },
});
/** Rows of a turn that started at second 0 and is still running. */
const runningTurnRows = (
  timelineEntries: ReadonlyArray<TimelineEntry>,
  input: Partial<MessagesTimelineRowsInput> = {},
) =>
  deriveProcessRows({
    timelineEntries,
    latestRun: { runId: TURN_ID, status: "running", startedAt: turnAt(0), completedAt: null },
    isWorking: true,
    activeTurnStartedAt: turnAt(0),
    turnDiffSummaries: [],
    supportsConversationRollback: false,
    ...input,
  });

describe("reasoning paragraphs", () => {
  it.each([
    [
      "paragraphs",
      "First idea.\n\nSecond idea.\r\n\r\nThird idea.",
      ["First idea.", "Second idea.", "Third idea."],
    ],
    [
      "a title with its body",
      "**Reading logs**\n\nThe cache misses.",
      ["**Reading logs**\n\nThe cache misses."],
    ],
    ["a title before its body arrives", "Done.\n\n**Next step**", ["Done.", "**Next step**"]],
    [
      "a fence with blank lines",
      "Try:\n\n```ts\na();\n\nb();\n```\n\nThen check.",
      ["Try:", "```ts\na();\n\nb();\n```", "Then check."],
    ],
    ["blank text", " \n\n ", []],
  ])("splits %s", (_, text, paragraphs) => {
    expect(reasoningParagraphs(text)).toEqual(paragraphs);
  });

  it("counts and previews each paragraph as its own thought", () => {
    const at = "2026-01-01T00:00:01Z";
    const thought: TimelineEntry = {
      kind: "work",
      id: "thought",
      createdAt: at,
      entry: {
        id: "thought",
        createdAt: at,
        label: "Thinking",
        tone: "thinking",
        itemType: "reasoning",
        detail: "**Reading logs**\n\nThe cache misses.\n\nThe key changes on every run.",
        toolLifecycleStatus: "completed",
      },
    };
    const rows = deriveProcessRows({
      timelineEntries: [thought],
      isWorking: false,
      activeTurnStartedAt: null,
      turnDiffSummaries: [],
      supportsConversationRollback: false,
    });
    expect(rows.find((row) => row.kind === "work-toggle")).toMatchObject({
      id: "work-toggle:thought",
      hiddenCount: 2,
      summary: "Thought (×2)",
    });
    expect(processAnswerPreview([thought])).toBe("The key changes on every run.");
  });

  it("lists each thought of a live entry in the tail, where only the newest shows whole", () => {
    const runId = RunId.make("thought-tail-run");
    const at = "2026-01-01T00:00:01Z";
    const rows = deriveProcessRows({
      timelineEntries: [
        {
          kind: "work",
          id: "thought",
          createdAt: at,
          entry: {
            id: "thought",
            createdAt: at,
            runId,
            label: "Thinking",
            tone: "thinking",
            itemType: "reasoning",
            // One thought more than the tail shows.
            detail: Array.from(
              { length: LIVE_TAIL_ENTRIES + 1 },
              (_, part) => `Thought ${part}.`,
            ).join("\n\n"),
            toolLifecycleStatus: "inProgress",
          },
        },
      ],
      isWorking: true,
      runningRunId: runId,
      activeTurnStartedAt: at,
      turnDiffSummaries: [],
      supportsConversationRollback: false,
    });
    const tail = rows.filter((row) => row.kind === "work");
    expect(tail.map((row) => row.kind === "work" && [row.id, row.thoughtPart, row.newest])).toEqual(
      Array.from({ length: LIVE_TAIL_ENTRIES }, (_, index) => {
        const part = index + 1;
        const newest = part === LIVE_TAIL_ENTRIES ? true : undefined;
        return [`work-group:thought:entry:thought#${part}`, part, newest];
      }),
    );
  });
});

describe("deriveMessagesTimelineRows", () => {
  it("folds the first assistant message and settled work before the terminal response", () => {
    const timelineEntries = [
      {
        id: "user-entry",
        kind: "message" as const,
        createdAt: "2026-01-01T00:00:00Z",
        message: {
          id: "user-1" as never,
          role: "user" as const,
          text: "Build it",
          runId: null,
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          streaming: false,
        },
      },
      {
        id: "assistant-first-entry",
        kind: "message" as const,
        createdAt: "2026-01-01T00:00:05Z",
        message: {
          id: "assistant-first" as never,
          role: "assistant" as const,
          text: "Synthetic deployment checklist\n1. Confirm the deployment is ready.",
          runId: "turn-1" as never,
          createdAt: "2026-01-01T00:00:05Z",
          updatedAt: "2026-01-01T00:00:06Z",
          streaming: false,
        },
      },
      {
        id: "work-entry-1",
        kind: "work" as const,
        createdAt: "2026-01-01T00:00:08Z",
        entry: {
          id: "work-1",
          createdAt: "2026-01-01T00:00:08Z",
          runId: "turn-1" as never,
          label: "Ran command",
          tone: "tool" as const,
        },
      },
      {
        id: "assistant-final-entry",
        kind: "message" as const,
        createdAt: "2026-01-01T00:00:20Z",
        message: {
          id: "assistant-final" as never,
          role: "assistant" as const,
          text: "Done",
          runId: "turn-1" as never,
          createdAt: "2026-01-01T00:00:20Z",
          updatedAt: "2026-01-01T00:00:22Z",
          streaming: false,
        },
      },
    ];

    const collapsedRows = deriveProcessRows({
      timelineEntries,
      isWorking: false,
      activeTurnStartedAt: null,
      turnDiffSummaries: [],
      supportsConversationRollback: false,
    });

    const foldRow = collapsedRows.find(
      (row): row is Extract<(typeof collapsedRows)[number], { kind: "turn-fold" }> =>
        row.kind === "turn-fold",
    );
    expect(foldRow?.runId).toBe("turn-1");
    expect(foldRow?.expanded).toBe(false);
    expect(foldRow?.label).toBe("Worked for 22s");
    expect(collapsedRows.map((row) => row.id)).toEqual([
      "user-entry",
      "turn-fold:turn-1",
      "assistant-final-entry",
    ]);

    const expandedRows = deriveProcessRows({
      timelineEntries,
      expandedRunIds: new Set(["turn-1" as never]),
      isWorking: false,
      activeTurnStartedAt: null,
      turnDiffSummaries: [],
      supportsConversationRollback: false,
    });

    expect(expandedRows.map((row) => row.id)).toEqual([
      "user-entry",
      "turn-fold:turn-1",
      "assistant-first-entry",
      "work-toggle:work-entry-1",
      "assistant-final-entry",
    ]);
    expect(
      expandedRows.find((row) => row.kind === "turn-fold" && row.expanded === true),
    ).toBeDefined();
  });

  it.each([1, 2, 3])("folds %i completed activities after the terminal response", (count) => {
    const runId = RunId.make("turn-1");
    const timelineEntries = [
      {
        id: "work-entry-before-text",
        kind: "work" as const,
        createdAt: "2026-01-01T00:00:01Z",
        entry: {
          id: "work-before-text",
          createdAt: "2026-01-01T00:00:01Z",
          runId,
          label: "Status updated",
          tone: "info" as const,
        },
      },
      {
        id: "assistant-final-entry",
        kind: "message" as const,
        createdAt: "2026-01-01T00:00:05Z",
        message: {
          id: "assistant-final" as never,
          role: "assistant" as const,
          text: "CI is re-running. Waiting.",
          runId,
          createdAt: "2026-01-01T00:00:05Z",
          updatedAt: "2026-01-01T00:00:06Z",
          streaming: false,
        },
      },
      ...Array.from({ length: count }, (_, index) => ({
        id: `work-entry-after-text-${index}`,
        kind: "work" as const,
        createdAt: `2026-01-01T00:00:0${index + 7}Z`,
        entry: {
          id: `work-after-text-${index}`,
          createdAt: `2026-01-01T00:00:0${index + 7}Z`,
          runId,
          label: "Ran command",
          tone: "tool" as const,
          itemType: "command_execution" as const,
          toolLifecycleStatus: "completed" as const,
        },
      })),
    ];

    const input = {
      latestRun: {
        runId,
        status: "completed" as const,
        startedAt: "2026-01-01T00:00:00Z",
        completedAt: "2026-01-01T00:00:10Z",
      },
      isWorking: false,
      activeTurnStartedAt: null,
      turnDiffSummaries: [],
      supportsConversationRollback: false,
    };
    const rows = deriveProcessRows({ ...input, timelineEntries });

    expect(rows.map((row) => row.id)).toEqual(["turn-fold:turn-1", "assistant-final-entry"]);
    const expanded = deriveProcessRows({
      ...input,
      timelineEntries,
      expandedRunIds: new Set([runId]),
    });
    expect(
      expanded.some(
        (row) =>
          row.id === "work-entry-after-text-0" ||
          (row.kind === "work-toggle" &&
            row.id === "work-toggle:work-entry-after-text-0" &&
            row.hiddenCount === count),
      ),
    ).toBe(true);
    expect(expanded.filter((row) => row.kind === "work")).toHaveLength(0);
    expect(expanded.find((row) => row.id === "assistant-final-entry")).toMatchObject({
      showAssistantMeta: true,
      showAssistantCopyButton: true,
    });
    expect(expanded.some((row) => row.kind === "assistant-meta")).toBe(false);
    const groupHistory = deriveProcessRows({
      ...input,
      timelineEntries,
      expandedRunIds: new Set([runId]),
      expandedWorkGroupIds: new Set(["work-group:work-entry-after-text-0"]),
    });
    expect(
      groupHistory.flatMap((row) =>
        row.kind === "work" ? row.groupedEntries.map((entry) => entry.id) : [],
      ),
    ).toEqual(Array.from({ length: count }, (_, index) => `work-after-text-${index}`));

    const failedEntries = timelineEntries.map((entry) =>
      entry.kind === "work" && entry.id === "work-entry-after-text-0"
        ? { ...entry, entry: { ...entry.entry, toolLifecycleStatus: "failed" as const } }
        : entry,
    );
    const failedRows = deriveProcessRows({ ...input, timelineEntries: failedEntries });
    expect(
      failedRows.some(
        (row) =>
          row.kind === "work-toggle" &&
          row.groupId === "work-group:work-entry-after-text-0" &&
          row.hasFailure,
      ),
    ).toBe(true);

    const pendingEntries = timelineEntries.map((entry) =>
      entry.kind === "work" && entry.id === "work-entry-after-text-0"
        ? { ...entry, entry: { ...entry.entry, toolLifecycleStatus: "inProgress" as const } }
        : entry,
    );
    const pendingRows = deriveProcessRows({
      ...input,
      timelineEntries: pendingEntries,
      latestRun: { ...input.latestRun, status: "running", completedAt: null },
      isWorking: true,
      activeTurnStartedAt: input.latestRun.startedAt,
    });
    expect(
      pendingRows.some((row) => row.kind === "work-live" && row.entry.id === "work-after-text-0"),
    ).toBe(true);
  });

  it.each(["steer", "promoted_queued_to_steer"] as const)(
    "keeps the duration header at the initiating prompt when %s arrives before output",
    (inputIntent) => {
      const runId = RunId.make("steered-run");
      const time = (second: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString();
      const prompt = (id: string, second: number, intent: "turn_start" | typeof inputIntent) => ({
        kind: "message" as const,
        id,
        createdAt: time(second),
        message: {
          id: MessageId.make(id),
          role: "user" as const,
          text: id,
          runId,
          inputIntent: intent,
          createdAt: time(second),
          updatedAt: time(second),
          streaming: false,
        },
      });
      const entries = [prompt("initial-prompt", 0, "turn_start"), prompt("steer", 5, inputIntent)];
      const work = {
        kind: "work" as const,
        id: "work",
        createdAt: time(8),
        entry: {
          id: "work",
          createdAt: time(8),
          runId,
          label: "Ran command",
          tone: "tool" as const,
        },
      };
      const final = {
        kind: "message" as const,
        id: "final",
        createdAt: time(20),
        message: {
          id: MessageId.make("final"),
          role: "assistant" as const,
          text: "Done",
          runId,
          createdAt: time(20),
          updatedAt: time(20),
          streaming: false,
        },
      };
      for (const phase of ["working", "presenting", "settled"] as const) {
        const isWorking = phase === "working";
        const isPresenting = phase === "presenting";
        const showWorking = isWorking || isPresenting;
        for (const expanded of [true, false]) {
          const rows = deriveProcessRows({
            timelineEntries: [...entries, work, final],
            latestRun: {
              runId,
              status: isWorking ? "running" : "completed",
              startedAt: time(0),
              completedAt: isWorking ? null : time(20),
            },
            isWorking,
            presentingRunIds: new Set(isPresenting ? [runId] : []),
            activeTurnStartedAt: time(0),
            expandedRunIds: expanded ? new Set([runId]) : new Set(),
            turnDiffSummaries: [],
            supportsConversationRollback: false,
          });
          expect(rows.slice(0, 3).map((row) => row.id)).toEqual([
            "initial-prompt",
            showWorking ? "working-indicator-row" : `turn-fold:${runId}`,
            "steer",
          ]);
          expect(rows[1]?.createdAt).toBe(time(0));
          if (isPresenting)
            expect(rows[1]).toMatchObject({ kind: "working", completedAt: time(20) });
          if (!showWorking) expect(rows[1]).toMatchObject({ label: "Worked for 20s", expanded });
          expect(rows.some((row) => row.id === "final")).toBe(true);
          expect(
            rows.some((row) => row.kind === "work-toggle" && row.groupId === "work-group:work"),
          ).toBe(showWorking || expanded);
        }
      }
    },
  );

  it("shows the current tool and retains earlier thoughts in the group history", () => {
    const rows = runningTurnRows([
      turnWork("old-thought", 1, {
        itemType: "reasoning",
        detail: "First idea.",
        tone: "thinking",
        toolLifecycleStatus: "completed",
      }),
      turnWork("new-thought", 2, {
        itemType: "reasoning",
        detail: "Found the cause.",
        tone: "thinking",
        toolLifecycleStatus: "completed",
      }),
      turnWork("running-command", 3, {
        command: "rg cause",
        requestKind: "command",
        tone: "tool",
        toolLifecycleStatus: "inProgress",
      }),
    ]);

    expect(rows.find((row) => row.kind === "work-live")).toMatchObject({
      entry: { id: "running-command" },
      groupedEntries: [{ id: "old-thought" }, { id: "new-thought" }, { id: "running-command" }],
    });
    expect(
      rows.flatMap((row) => (row.kind === "work" ? row.groupedEntries.map(({ id }) => id) : [])),
    ).toEqual(["old-thought", "new-thought", "running-command"]);
  });

  it("names the tool still running in the current process group, though later ones finished or a read waits for it", () => {
    const rows = runningTurnRows([
      turnWork("running-command", 5, {
        command: "rg toolCall",
        requestKind: "command",
        tone: "tool",
        toolLifecycleStatus: "inProgress",
      }),
      turnWork("completed-edit", 6, {
        requestKind: "file-change",
        changedFiles: ["src/one.ts", "src/two.ts"],
        tone: "tool",
        toolLifecycleStatus: "completed",
      }),
      turnWork("completed-command", 7, {
        command: "vp test run",
        requestKind: "command",
        tone: "tool",
        toolLifecycleStatus: "completed",
      }),
      turnWork("queued-read", 8, {
        requestKind: "file-read",
        tone: "tool",
        toolLifecycleStatus: "inProgress",
      }),
    ]);

    expect(rows.map((row) => row.kind)).toEqual([
      "working",
      "work-live",
      ...Array.from({ length: 4 }, () => "work"),
    ]);
    expect(rows.find((row) => row.kind === "work-live")).toMatchObject({
      entry: { id: "running-command" },
      active: true,
      groupedEntries: [
        { id: "running-command" },
        { id: "completed-edit" },
        { id: "completed-command" },
        { id: "queued-read" },
      ],
    });
  });

  it("keeps the live header on the step a command completion reports on", () => {
    const at = DateTime.makeUnsafe(turnAt(6));
    const notice: OrchestrationV2TurnItem = {
      id: TurnItemId.make("command-notice"),
      threadId: ThreadId.make("thread"),
      runId: TURN_ID,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 2,
      status: "completed",
      title: null,
      startedAt: at,
      completedAt: at,
      updatedAt: at,
      type: "notification",
      source: { kind: "command" },
      outcome: "completed",
      summary: "Command finished",
    };
    const rows = runningTurnRows([
      turnWork("running-command", 5, {
        command: "vp test run",
        requestKind: "command",
        tone: "tool",
        toolLifecycleStatus: "inProgress",
      }),
      turnWork("command-notice", 6, {
        itemType: "notification",
        tone: "info",
        structuredPayload: notice,
      }),
    ]);

    expect(rows.find((row) => row.kind === "work-live")).toMatchObject({
      entry: { id: "running-command" },
      active: true,
      groupedEntries: [{ id: "running-command" }, { id: "command-notice" }],
    });
  });

  it("ends the previous process group when commentary starts even if a tool is still running", () => {
    const command = (id: string, second: number) =>
      turnWork(id, second, {
        command: `rg ${id}`,
        requestKind: "command",
        tone: "tool",
        toolLifecycleStatus: "inProgress",
      });
    const rows = runningTurnRows([
      command("first-running", 5),
      {
        id: "assistant-commentary-entry",
        kind: "message",
        createdAt: turnAt(6),
        message: {
          id: MessageId.make("assistant-commentary"),
          role: "assistant",
          text: "Starting another command.",
          runId: TURN_ID,
          createdAt: turnAt(6),
          updatedAt: turnAt(6),
          streaming: false,
        },
      },
      command("second-running", 7),
    ]);

    expect(rows.map((row) => row.kind)).toEqual([
      "working",
      "work-toggle",
      "message",
      "work-live",
      "work",
    ]);
    expect(rows.filter((row) => row.kind === "work-live").map((row) => row.entry.id)).toEqual([
      "second-running",
    ]);
  });

  it.each([
    ["inProgress", true],
    ["completed", false],
    ["failed", null],
  ] as const)(
    "respects the %s lifecycle of trailing task progress",
    (toolLifecycleStatus, active) => {
      const rows = runningTurnRows([
        turnWork("task-progress", 5, {
          tone: "thinking",
          sourceActivityKind: "task.progress",
          ...(toolLifecycleStatus ? { toolLifecycleStatus } : {}),
        }),
      ]);

      expect(rows.find((row) => row.kind === "work-live")).toMatchObject({
        active: active ?? false,
      });
    },
  );

  it("keeps one group header for actual tool states without a thinking placeholder", () => {
    const deriveRows = (
      toolLifecycleStatus: "inProgress" | "completed" | "failed" | "declined" | null,
      expandedWorkGroupIds?: ReadonlySet<string>,
    ) =>
      runningTurnRows(
        toolLifecycleStatus === null
          ? []
          : [
              turnWork("latest-command", 5, {
                command: "rg toolCall",
                requestKind: "command",
                tone: "tool",
                toolLifecycleStatus,
                ...(toolLifecycleStatus === "inProgress" ? { detail: "exit code 1" } : {}),
              }),
            ],
        expandedWorkGroupIds ? { expandedWorkGroupIds } : {},
      );

    const initialRows = deriveRows(null);
    const runningRows = deriveRows("inProgress");
    const completedRows = deriveRows("completed");
    const failedRows = deriveRows("failed");
    const declinedRows = deriveRows("declined");
    const initialActivityRow = initialRows.find((row) => row.id === "live-activity-row");
    const runningActivityRow = runningRows.find((row) => row.id === "live-activity-row");
    const completedActivityRow = completedRows.find((row) => row.id === "live-activity-row");

    expect(initialActivityRow).toBeUndefined();
    expect(runningActivityRow).toMatchObject({ kind: "work-live", active: true });
    expect(completedActivityRow).toMatchObject({ kind: "work-live", active: false });
    expect(runningRows.filter((row) => row.kind === "work")).toHaveLength(1);
    expect(completedRows.filter((row) => row.kind === "work")).toHaveLength(1);
    const failedActivity = failedRows.find((row) => row.kind === "work-live");
    expect(failedActivity).toMatchObject({ active: false });
    const failedGroupId = failedActivity?.groupId;
    expect(failedGroupId).toBeDefined();
    expect(deriveRows("failed", new Set([failedGroupId!])).slice(-2)).toMatchObject([
      { kind: "work-live", id: "live-activity-row", expanded: true, active: false },
      { kind: "work", isExpandedToolGroup: true, groupedEntries: [{ id: "latest-command" }] },
    ]);
    expect(initialRows.some((row) => row.kind === "thinking")).toBe(false);
    for (const rows of [runningRows, completedRows, failedRows, declinedRows]) {
      expect(rows.some((row) => row.kind === "thinking")).toBe(false);
      expect(rows.filter((row) => row.id === "live-activity-row")).toHaveLength(1);
    }
  });
});

describe("v2 run and attempt history", () => {
  it("hides tool calls or everything but the final answer", () => {
    const runId = RunId.make("turn-1");
    const at = (second: number) => `2026-01-01T00:00:${String(second).padStart(2, "0")}Z`;
    const message = (
      id: string,
      role: "user" | "assistant",
      second: number,
      inputIntent?: "steer",
    ): TimelineEntry => ({
      id,
      kind: "message",
      createdAt: at(second),
      message: {
        id: MessageId.make(id),
        role,
        text: id,
        runId: role === "user" ? null : runId,
        createdAt: at(second),
        updatedAt: at(second),
        streaming: false,
        ...(inputIntent ? { inputIntent } : {}),
      },
    });
    const command = (
      id: string,
      status: "completed" | "failed",
      second: number,
    ): TimelineEntry => ({
      id,
      kind: "work",
      createdAt: at(second),
      entry: {
        id,
        createdAt: at(second),
        runId,
        label: "Ran command",
        tone: "tool",
        itemType: "command_execution",
        toolLifecycleStatus: status,
      },
    });
    const [user, step, passed, failed, final] = [
      message("user", "user", 0),
      message("step", "assistant", 5),
      command("passed", "completed", 8),
      command("failed", "failed", 9),
      message("final", "assistant", 20),
    ];
    const running = { runId, status: "running" as const, startedAt: at(0), completedAt: null };
    const ended = { ...running, turnEnded: true };
    const rows = (
      timelineEntries: ReadonlyArray<TimelineEntry>,
      toolCallVisibility: "hideSuccessful" | "hideAll" | "zen",
      latestRun?: typeof ended | typeof running,
    ) =>
      deriveProcessRows({
        timelineEntries,
        expandedRunIds: new Set([runId]),
        isWorking: latestRun !== undefined,
        ...(latestRun ? { latestRun } : {}),
        turnDiffSummaries: [],
        supportsConversationRollback: false,
        toolCallVisibility,
      }).map((row) => row.id);

    const turn = [user, step, passed, failed, final];
    expect(rows(turn, "hideSuccessful")).toEqual([
      "user",
      "turn-fold:turn-1",
      "step",
      "work-toggle:failed",
      "final",
    ]);
    expect(rows([user, failed, final], "hideAll")).toEqual(["user", "final"]);
    expect(rows(turn, "zen")).toEqual(["user", "final"]);
    const [steer, answer] = [
      message("steer", "user", 4, "steer"),
      message("answer", "assistant", 7),
    ];
    expect(rows([user, steer, answer, final], "zen")).toEqual(["user", "steer", "answer", "final"]);
    expect(rows([user, steer, step, passed, final], "zen")).toEqual(["user", "steer", "final"]);
    expect(rows([user, steer, answer, step], "zen", running)).toEqual([
      "user",
      "working-indicator-row",
      "steer",
      "answer",
      "live-activity-row",
    ]);
    expect(rows([user, step, passed], "zen", running)).toEqual([
      "user",
      "working-indicator-row",
      "live-activity-row",
    ]);
    expect(processAnswerPreview([user, step, passed])).toBe("step");
    expect(rows(turn, "zen", ended)).toEqual(["user", "final"]);
    const followUp = message("follow-up", "user", 30);
    expect(rows([...turn, followUp], "zen", ended)).toEqual([
      "user",
      "final",
      "follow-up",
      "working-indicator-row",
    ]);
    const wake: TimelineEntry = {
      id: "wake",
      kind: "work",
      createdAt: at(30),
      entry: {
        id: "wake",
        createdAt: at(30),
        runId: RunId.make("wake"),
        label: "Task finished",
        tone: "info",
        itemType: "notification",
      },
    };
    expect(rows([user, final, wake], "zen", { ...running, runId: RunId.make("wake") })).toEqual([
      "user",
      "final",
      "wake",
      "working-indicator-row",
      "live-activity-row",
    ]);
  });

  it("hides the interruption request while keeping intervening work and the result", () => {
    const runId = "turn-1" as never;
    const interruptEvent = (type: "run_interrupt_request" | "run_interrupt_result") => ({
      position: type === "run_interrupt_request" ? 0 : 2,
      visibility: "local" as const,
      sourceThreadId: "thread-1" as never,
      sourceItemId: `item-${type}` as never,
      item: {
        id: `item-${type}`,
        threadId: "thread-1",
        runId,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: type === "run_interrupt_request" ? 0 : 2,
        status: "completed",
        title: null,
        startedAt: null,
        completedAt: null,
        updatedAt: {},
        type,
        message: type === "run_interrupt_request" ? "Stopping" : "Stopped",
      },
    });
    const rows = deriveProcessRows({
      timelineEntries: [
        {
          id: "interrupt-request",
          kind: "event",
          createdAt: "2026-01-01T00:00:01Z",
          projectedItem: interruptEvent("run_interrupt_request") as never,
        },
        {
          id: "work-entry",
          kind: "work",
          createdAt: "2026-01-01T00:00:02Z",
          entry: {
            id: "work-1",
            createdAt: "2026-01-01T00:00:02Z",
            runId,
            label: "Finishing tool output",
            tone: "tool",
          },
        },
        {
          id: "interrupt-result",
          kind: "event",
          createdAt: "2026-01-01T00:00:03Z",
          projectedItem: interruptEvent("run_interrupt_result") as never,
        },
      ],
      latestRun: {
        runId,
        status: "interrupted",
        startedAt: "2026-01-01T00:00:00Z",
        completedAt: "2026-01-01T00:00:03Z",
      },
      isWorking: false,
      turnDiffSummaries: [],
      supportsConversationRollback: false,
    });

    expect(rows.map((row) => row.id)).toEqual(["work-toggle:work-entry", "interrupt-result"]);
    expect(rows.some((row) => row.kind === "turn-fold")).toBe(false);

    const stoppedRows = deriveProcessRows({
      timelineEntries: [
        {
          id: "stopped-command-entry",
          kind: "work",
          createdAt: "2026-01-01T00:00:01Z",
          entry: {
            id: "stopped-command",
            createdAt: "2026-01-01T00:00:01Z",
            runId,
            label: "Ran command",
            tone: "tool",
            itemType: "command_execution",
            command: "/bin/bash -lc 'sleep 90 && echo slept'",
            toolLifecycleStatus: "stopped",
          },
        },
        {
          id: "interrupt-result",
          kind: "event",
          createdAt: "2026-01-01T00:00:03Z",
          projectedItem: interruptEvent("run_interrupt_result") as never,
        },
      ],
      latestRun: {
        runId,
        status: "interrupted",
        startedAt: "2026-01-01T00:00:00Z",
        completedAt: "2026-01-01T00:00:03Z",
      },
      isWorking: false,
      turnDiffSummaries: [],
      supportsConversationRollback: false,
      expandedWorkGroupIds: new Set(["work-group:stopped-command-entry"]),
    });
    expect(stoppedRows.map((row) => row.id)).toEqual([
      "work-toggle:stopped-command-entry",
      "work-group:stopped-command-entry:entry:stopped-command",
      "interrupt-result",
    ]);
    expect(stoppedRows.find((row) => row.kind === "work")).toMatchObject({
      groupedEntries: [{ id: "stopped-command", toolLifecycleStatus: "stopped" }],
    });
  });
});

describe("streaming v2 row projection", () => {
  function fixture(text = "") {
    const source = makeStreamingTimelineFixture(text);
    const timelineInput = { visibleTurnItems: source.visibleTurnItems, optimisticMessages: [] };
    const timeline = deriveTimelineEntriesFromVisibleTurnItemsWithState(timelineInput);
    const input = {
      timelineEntries: timeline.entries,
      latestRun: {
        runId: source.runId,
        status: "running" as const,
        startedAt: source.time(5),
        completedAt: null,
      },
      runningRunId: source.runId,
      isWorking: true,
      activeTurnStartedAt: source.time(5),
      turnDiffSummaries: [
        {
          runId: source.historyRunId,
          checkpointTurnCount: 1,
          checkpointRef: CheckpointRef.make("refs/t3/checkpoints/history"),
          status: "ready",
          files: [],
          assistantMessageId: MessageId.make("history-assistant"),
          completedAt: source.time(4),
        },
      ] satisfies ReadonlyArray<TurnDiffSummary>,
      supportsConversationRollback: true,
    } satisfies Parameters<typeof deriveMessagesTimelineRows>[0];
    return { ...source, timelineInput, timeline, input };
  }

  function updateText(items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>, text: string) {
    return items.map((row) =>
      row.item.type === "assistant_message" && row.item.streaming
        ? {
            ...row,
            item: { ...row.item, text, updatedAt: DateTime.makeUnsafe("2026-09-04T00:00:08.000Z") },
          }
        : row,
    );
  }

  it.each([
    ["", "Now visible"],
    [" \n", "Now visible"],
    ["Visible", ""],
    ["", " \t\n"],
    ["Visible", "★ Insight\nKeep these line breaks"],
  ])("keeps row parity and history identity from %j to %j", (before, after) => {
    const initial = fixture(before);
    const previous = deriveMessagesTimelineRowsWithState(
      withProcessRows({
        ...initial.input,
        sourceTimelineEntries: initial.timeline.entries,
        presentingRunIds: new Set([initial.runId]),
        availableRevertTurnCounts: new Map([[null, 0]]),
        pendingApprovalRequestIds: new Set<RuntimeRequestId>(),
      }),
    );
    Object.freeze(previous.rows);
    for (const row of previous.rows) Object.freeze(row);
    const timelineInput = {
      ...initial.timelineInput,
      visibleTurnItems: updateText(initial.visibleTurnItems, after),
    };
    const timeline = deriveTimelineEntriesFromVisibleTurnItemsWithState(
      timelineInput,
      initial.timeline,
    );
    const input = withProcessRows({
      ...initial.input,
      timelineEntries: timeline.entries,
      sourceTimelineEntries: timeline.entries,
      presentingRunIds: new Set([initial.runId]),
      latestRun: { ...initial.input.latestRun },
      turnDiffSummaries: initial.input.turnDiffSummaries.map((summary) => ({ ...summary })),
      availableRevertTurnCounts: new Map([[null, 0]]),
      pendingApprovalRequestIds: new Set<RuntimeRequestId>(),
    });
    const next = deriveMessagesTimelineRowsWithState(input, previous);
    expect(next.rows).toEqual(
      deriveProcessRows({
        ...input,
        timelineEntries: deriveTimelineEntriesFromVisibleTurnItems(timelineInput),
      }),
    );
    for (const [index, row] of previous.rows.entries()) {
      if (
        (row.kind === "message" || row.kind === "assistant-meta") &&
        row.message.id === "live-assistant"
      ) {
        expect(next.rows[index]).toMatchObject({ message: { text: after } });
        expect(next.rows[index]).toHaveProperty(
          "projectedItem",
          timelineInput.visibleTurnItems.at(-1),
        );
        expect(row.message.text).toBe(before);
      } else {
        expect(next.rows[index]).toBe(row);
      }
    }
  });
});

describe("failed turn transcript", () => {
  it.each([
    { position: "historical", failureClass: "provider_error" },
    { position: "latest", failureClass: "provider_error" },
    { position: "historical", failureClass: "usage_limit" },
    { position: "latest", failureClass: "usage_limit" },
  ] as const)(
    "keeps $position $failureClass failures visible with preceding work grouped appropriately",
    ({ position, failureClass }) => {
      const isLatest = position === "latest";
      const commands = isLatest ? ["pwd", "ls", "false"] : ["pwd"];
      const runId = RunId.make("failed-run");
      const threadId = ThreadId.make("failed-thread");
      const at = DateTime.makeUnsafe("2026-09-20T12:00:00Z");
      const base = {
        threadId,
        runId,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 0,
        title: null,
        startedAt: at,
        completedAt: at,
        updatedAt: at,
      };
      const items: OrchestrationV2ProjectedTurnItem[] = [
        {
          position: 0,
          visibility: "local",
          sourceThreadId: threadId,
          sourceItemId: TurnItemId.make("user"),
          item: {
            ...base,
            id: TurnItemId.make("user"),
            type: "user_message",
            status: "completed",
            messageId: MessageId.make("user"),
            createdBy: "user",
            creationSource: "web",
            inputIntent: "turn_start",
            text: "Build it",
            attachments: [],
          },
        },
        ...commands.map((input, index): OrchestrationV2ProjectedTurnItem => ({
          position: index + 1,
          visibility: "local",
          sourceThreadId: threadId,
          sourceItemId: TurnItemId.make(index === 0 ? "command" : `command-${index}`),
          item: {
            ...base,
            id: TurnItemId.make(index === 0 ? "command" : `command-${index}`),
            ordinal: index + 1,
            type: "command_execution",
            status: "completed",
            input,
            output: "",
            exitCode: 0,
          },
        })),
        {
          position: commands.length + 1,
          visibility: "local",
          sourceThreadId: threadId,
          sourceItemId: TurnItemId.make("failure"),
          item: {
            ...base,
            id: TurnItemId.make("failure"),
            type: "error",
            status: "failed",
            failure: {
              class: failureClass,
              message: "The provider stopped this turn.\nRetry later.",
              code: null,
              retryable: true,
            },
          },
        },
      ];
      const input = {
        timelineEntries: deriveTimelineEntriesFromVisibleTurnItems({
          visibleTurnItems: items,
          optimisticMessages: [],
        }).map((entry) =>
          isLatest
            ? entry
            : {
                ...entry,
                attempt: {
                  id: RunAttemptId.make("superseded-attempt"),
                  runId,
                  attemptOrdinal: 1,
                  rootNodeId: NodeId.make("superseded-root"),
                  status: "superseded" as const,
                  completedAt: null,
                },
              },
        ),
        latestRun: {
          runId: isLatest ? runId : RunId.make("newer-run"),
          status: isLatest ? ("failed" as const) : ("completed" as const),
          startedAt: DateTime.formatIso(at),
          completedAt: DateTime.formatIso(at),
        },
        isWorking: false,
        turnDiffSummaries: [],
        supportsConversationRollback: false,
      };
      const workIds = (rows: ReturnType<typeof deriveProcessRows>) =>
        rows.flatMap((row) => (row.kind === "work" ? row.groupedEntries : [])).map(({ id }) => id);
      const rows = deriveProcessRows(input);
      expect(rows.find((row) => row.kind === "turn-fold")).toMatchObject({
        runId,
        expanded: false,
      });
      expect(rows.some((row) => row.kind === "attempt-fold")).toBe(false);
      expect(rows.find((row) => row.kind === "work-toggle")).toBeUndefined();
      expect(workIds(rows)).toEqual(["failure"]);
      const failure = rows.findLast((row) => row.kind === "work")?.groupedEntries.at(-1);
      expect(failure?.detail).toBe("The provider stopped this turn.\nRetry later.");
      expect(failure?.createdAt).toBe("2026-09-20T12:00:00.000Z");

      const unfoldedRows = deriveProcessRows({ ...input, expandedRunIds: new Set([runId]) });
      const workToggle = unfoldedRows.find((row) => row.kind === "work-toggle");
      expect(workToggle).toEqual(
        expect.objectContaining({ hiddenCount: commands.length, expanded: false }),
      );
      expect(workIds(unfoldedRows)).toEqual(["failure"]);
      const openedRows = deriveProcessRows({
        ...input,
        expandedRunIds: new Set([runId]),
        expandedWorkGroupIds: new Set(
          workToggle?.kind === "work-toggle" ? [workToggle.groupId] : [],
        ),
      });
      expect(workIds(openedRows)).toEqual([
        ...commands.map((_, index) => (index === 0 ? "command" : `command-${index}`)),
        "failure",
      ]);
      if (isLatest) return;
      const entriesWithoutTools = deriveTimelineEntriesFromVisibleTurnItems({
        visibleTurnItems: items.filter((row) => row.item.type !== "command_execution"),
        optimisticMessages: [],
      });
      entriesWithoutTools.splice(1, 0, {
        kind: "message",
        id: "assistant-before-failure",
        createdAt: DateTime.formatIso(at),
        message: {
          id: MessageId.make("assistant-before-failure"),
          role: "assistant",
          runId,
          text: "Checking the workspace.",
          createdAt: DateTime.formatIso(at),
          updatedAt: DateTime.formatIso(at),
          streaming: false,
        },
      });
      const compactRows = deriveProcessRows({
        timelineEntries: entriesWithoutTools,
        isWorking: false,
        turnDiffSummaries: [],
        supportsConversationRollback: false,
      });
      expect(compactRows.map((row) => row.kind)).toEqual(["message", "message", "work"]);
      expect(compactRows[1]).toMatchObject({
        kind: "message",
        showAssistantMeta: true,
        showAssistantCopyButton: true,
        message: { id: "assistant-before-failure" },
      });
    },
  );
});

describe("long active tool groups", () => {
  it.each([false, true])(
    "preserves chronological order and the latest activity, expanded=%s",
    (expanded) => {
      const runId = RunId.make("long-active-run");
      const createdAt = "2026-10-12T00:00:00Z";
      const timelineEntries = Array.from({ length: 1_000 }, (_, index) => ({
        id: `work-entry-${index}`,
        kind: "work" as const,
        createdAt,
        entry: {
          id: `work-${index}`,
          createdAt,
          runId,
          label: `Tool ${index}`,
          tone: index % 2 === 0 ? ("thinking" as const) : ("tool" as const),
          itemType: index % 2 === 0 ? ("reasoning" as const) : ("command_execution" as const),
          ...(index % 2 === 0 ? { detail: `Thought ${index}` } : {}),
          toolLifecycleStatus: index === 999 ? ("inProgress" as const) : ("completed" as const),
        },
      }));
      const rows = deriveProcessRows({
        timelineEntries,
        isWorking: true,
        runningRunId: runId,
        activeTurnStartedAt: createdAt,
        turnDiffSummaries: [],
        supportsConversationRollback: false,
        expandedWorkGroupIds: new Set(expanded ? ["work-group:work-entry-0"] : []),
      });
      const live = rows.find((row) => row.kind === "work-live");
      expect(live).toBeDefined();
      expect(live?.entry.id).toBe("work-999");
      expect(live && processActivityLabel(live.entry)).toBe("Running command");
      expect(live?.groupedEntries.map(({ id }) => id)).toEqual(
        timelineEntries.map(({ entry }) => entry.id),
      );
      expect(live?.groupId).toBe("work-group:work-entry-0");
      const details = rows.filter((row) => row.kind === "work");
      const shown = expanded ? timelineEntries : timelineEntries.slice(-LIVE_TAIL_ENTRIES);
      expect(details.flatMap((row) => row.groupedEntries.map(({ id }) => id))).toEqual(
        shown.map(({ entry }) => entry.id),
      );
      expect(details.every((row) => row.groupedEntries.length === 1)).toBe(true);
    },
  );
});

describe("process group details", () => {
  it("names the step that ended last in the live header when none runs", () => {
    const step = (id: string, second: number, endedAt: number) =>
      turnWork(id, second, {
        itemType: "command_execution",
        tone: "tool",
        toolLifecycleStatus: "completed",
        projectedItem: {
          item: { type: "command_execution", completedAt: DateTime.makeUnsafe(turnAt(endedAt)) },
        } as OrchestrationV2ProjectedTurnItem,
      });
    const header = (...entries: WorkTimelineEntry[]) =>
      runningTurnRows(entries).find((row) => row.kind === "work-live");
    const steps = [step("slow", 1, 4), step("quick", 2, 3)];

    expect(header(...steps)).toMatchObject({ entry: { id: "slow" }, active: false });
    expect(header(...steps, step("next", 5, 6))).toMatchObject({ entry: { id: "next" } });
  });

  it("shows viewed images only in their entries, each opening among the group's", () => {
    const entries = ["first.png", "second.png"].map((name, index) =>
      turnWork(`read-${name}`, index + 1, {
        itemType: "dynamic_tool",
        tone: "tool",
        toolLifecycleStatus: "completed",
        viewedImagePath: `/repo/${name}`,
      }),
    );
    const paths = ["/repo/first.png", "/repo/second.png"];
    const strip = (rows: MessagesTimelineRow[]) =>
      deriveProcessGroupRows(rows, null, null).some((row) => row.kind === "viewed-images");
    const collapsed = runningTurnRows(entries);
    const live = collapsed.find((row) => row.kind === "work-live");
    if (live?.kind !== "work-live") throw new Error("Expected the live group");
    expect(strip(collapsed)).toBe(false);

    const expanded = runningTurnRows(entries, { expandedWorkGroupIds: new Set([live.groupId]) });
    expect(
      expanded.flatMap((row) => (row.kind === "work" ? [row.groupViewedImagePaths] : [])),
    ).toEqual([paths, paths]);
    expect(strip(expanded)).toBe(false);
  });
});

describe("process entry labels", () => {
  it("names a file glob by what it searched", () => {
    const at = DateTime.makeUnsafe(turnAt(1));
    const title = "Searched files **/*.ts in src";
    const search: OrchestrationV2TurnItem = {
      id: TurnItemId.make("glob"),
      threadId: ThreadId.make("thread"),
      runId: TURN_ID,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      status: "running",
      title,
      startedAt: at,
      completedAt: null,
      updatedAt: at,
      type: "file_search",
      pattern: "**/*.ts",
    };
    const entry = {
      ...turnWork("glob", 1, {
        itemType: "file_search",
        tone: "tool",
        toolLifecycleStatus: "inProgress",
        structuredPayload: search,
      }).entry,
      label: title,
    };
    expect(processEntryLabel(entry, undefined, mSource)).toBe("files **/*.ts in src");
    expect(processActivityLabel(entry)).toBe("Searching");
  });

  const itemBase = (id: string) => {
    const at = DateTime.makeUnsafe(turnAt(1));
    return {
      id: TurnItemId.make(id),
      threadId: ThreadId.make("thread"),
      runId: TURN_ID,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      status: "completed" as const,
      title: null,
      startedAt: at,
      completedAt: at,
      updatedAt: at,
    };
  };

  it("names a command by the provider's description, without its status", () => {
    const input = "vp test run src/cache.test.ts";
    const command = (description?: string): OrchestrationV2TurnItem => ({
      ...itemBase("command"),
      type: "command_execution",
      input,
      ...(description === undefined ? {} : { description }),
    });
    const entry = (
      structuredPayload: OrchestrationV2TurnItem,
      toolLifecycleStatus: "inProgress" | "completed" | "failed",
    ) =>
      turnWork("command", 1, {
        itemType: "command_execution",
        requestKind: "command",
        command: input,
        tone: "tool",
        toolLifecycleStatus,
        structuredPayload,
      }).entry;

    for (const status of ["inProgress", "completed", "failed"] as const) {
      expect(
        processEntryLabel(entry(command("Run the cache tests"), status), undefined, mSource),
      ).toBe("Run the cache tests");
    }
    expect(processEntryLabel(entry(command(), "completed"), undefined, mSource)).toBe(input);
  });

  it("names the step that creates a file in the header, and only its path in the entry", () => {
    const entry = (operation: string) =>
      turnWork(`change-${operation}`, 1, {
        itemType: "file_change",
        requestKind: "file-change",
        changedFiles: ["src/cache.ts"],
        tone: "tool",
        toolLifecycleStatus: "inProgress",
        structuredPayload: {
          ...itemBase(`change-${operation}`),
          type: "file_change",
          fileName: "src/cache.ts",
          changes: [{ operation, path: "src/cache.ts" }],
        },
      }).entry;

    expect(processActivityLabel(entry("add"))).toBe("Creating file");
    expect(processActivityLabel(entry("update"))).toBe("Editing files");
    expect(processEntryLabel(entry("add"), undefined, mSource)).toBe("src/cache.ts");
  });
});
