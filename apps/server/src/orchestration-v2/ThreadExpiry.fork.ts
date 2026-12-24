import { CommandId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerSettings from "../serverSettings.ts";
import * as Orchestrator from "./Orchestrator.ts";

/**
 * Deletes the threads that `deleteArchivedThreadsAfterDays` expires, resting in `betweenPages`
 * after each. Their content stays for the caller's purge of deleted threads.
 */
export const DeleteExpiredThreads = Context.Reference<
  (betweenPages: Effect.Effect<void>) => Effect.Effect<void>
>("t3/orchestration-v2/ThreadExpiry.fork/DeleteExpiredThreads", {
  defaultValue: () => () => Effect.void,
});

export const layer = Layer.effect(
  DeleteExpiredThreads,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const settings = yield* ServerSettings.ServerSettingsService;
    const random = yield* SecureRandom.SecureRandom;

    const readCutoff = Effect.gen(function* () {
      const { deleteArchivedThreadsAfterDays: days } = yield* settings.getSettings;
      return days === null ? null : DateTime.subtract(yield* DateTime.now, { days });
    });

    // The children are the ones a thread's own deletion takes, so none outlive a deleted parent.
    const listExpired = (archivedBefore: DateTime.Utc) =>
      sql<{ readonly thread_id: string }>`
        SELECT thread.thread_id
        FROM orchestration_v2_projection_threads AS thread
        WHERE thread.deleted_at IS NULL
          AND (
            thread.archived_at <= ${DateTime.formatIso(archivedBefore)}
            OR (
              (
                json_extract(thread.payload_json, '$.lineage.relationshipToParent') = 'subagent'
                OR json_extract(thread.payload_json, '$.lineage.sideChat') = 1
              )
              AND EXISTS (
                SELECT 1 FROM orchestration_v2_projection_threads AS parent
                WHERE parent.thread_id =
                    json_extract(thread.payload_json, '$.lineage.parentThreadId')
                  AND parent.deleted_at IS NOT NULL
              )
            )
          )
        ORDER BY thread.archived_at, thread.thread_id
      `.pipe(
        NodeSqliteClient.readOnly,
        Effect.map((rows) => rows.map((row) => ThreadId.make(row.thread_id))),
      );

    const deleteThread = Effect.fn("ThreadExpiry.deleteThread")(
      function* (threadId: ThreadId, archivedBefore: DateTime.Utc) {
        const { storedEvents } = yield* orchestrator.dispatch({
          type: "thread.delete",
          commandId: CommandId.make(`server:thread-expiry:${threadId}:${yield* random.uuidV4()}`),
          threadId,
          onlyIfArchivedBefore: archivedBefore,
        });
        return storedEvents.filter(({ event }) => event.type === "thread.deleted").length;
      },
      (effect, threadId) =>
        effect.pipe(
          Effect.catchCauseIf(
            (cause) => !Cause.hasInterruptsOnly(cause),
            (cause) =>
              Effect.logWarning("Could not delete an expired thread", {
                threadId,
                cause: Cause.pretty(cause),
              }).pipe(Effect.as(0)),
          ),
        ),
    );

    return Effect.fn("ThreadExpiry.deleteExpiredThreads")(
      function* (betweenPages) {
        const cutoff = yield* readCutoff;
        if (cutoff === null) return;
        let deletedThreadCount = 0;
        for (const threadId of yield* listExpired(cutoff)) {
          // Read again, so turning the setting off or raising it applies to the threads still left.
          const archivedBefore = yield* readCutoff;
          if (archivedBefore === null) break;
          deletedThreadCount += yield* deleteThread(threadId, archivedBefore);
          yield* betweenPages;
        }
        if (deletedThreadCount > 0) {
          yield* Effect.logInfo("Deleted expired threads", { deletedThreadCount });
        }
      },
      Effect.catch((cause) => Effect.logWarning("Expired thread deletion failed", { cause })),
    );
  }),
);
