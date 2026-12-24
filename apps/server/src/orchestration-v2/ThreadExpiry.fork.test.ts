import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import { ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as EventSink from "./EventSink.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ThreadExpiry from "./ThreadExpiry.fork.ts";
import {
  makeRun,
  makeThread,
  runEvent,
  threadCreatedEvent,
} from "../../testkit/PersistenceFixtures.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";

const layerTest = ThreadExpiry.layer.pipe(
  Layer.provideMerge(
    ProviderReplayHarness.layerWithRegistry(
      { name: "thread-expiry" },
      ProviderAdapterRegistry.layerFromAdapters([]),
      { databaseLayer: SqlitePersistence.layerMemory, runEffectWorker: false },
    ),
  ),
  Layer.provideMerge(ServerSettings.layerTest({ deleteArchivedThreadsAfterDays: 30 })),
  Layer.provideMerge(Layer.merge(SqlitePersistence.layerMemory, NodeCrypto.layer)),
);

const id = (name: string) => ThreadId.make(`thread:${name}`);
const child = (
  parent: string,
  relationshipToParent: "subagent" | "fork" = "subagent",
): Pick<OrchestrationV2AppThread, "lineage"> => ({
  lineage: { parentThreadId: id(parent), relationshipToParent, rootThreadId: id(parent) },
});

/** Each thread by name, with one run when `run` is set. */
const seed = Effect.fn("seed")(function* (
  threads: Readonly<
    Record<string, Partial<OrchestrationV2AppThread> & { readonly run?: "completed" | "running" }>
  >,
) {
  const events = yield* EventSink.EventSinkV2;
  const now = yield* DateTime.now;
  for (const [name, { run, ...overrides }] of Object.entries(threads)) {
    const thread = makeThread(id(name), now, {
      projectId: ProjectId.make("project:thread-expiry"),
      ...overrides,
    });
    yield* events.write({
      events: [
        threadCreatedEvent(`event:${name}`, thread),
        ...(run === undefined
          ? []
          : [
              runEvent(
                `event:${name}:run`,
                "run.created",
                makeRun(thread.id, RunId.make(`run:${name}`), now, { status: run }),
              ),
            ]),
      ],
    });
  }
});

const liveThreads = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly thread_id: string }>`
    SELECT thread_id FROM orchestration_v2_projection_threads
    WHERE deleted_at IS NULL ORDER BY thread_id`;
  return rows.map((row) => row.thread_id.replace("thread:", ""));
});

const daysAgo = (days: number) =>
  Effect.map(DateTime.now, (now) => DateTime.subtract(now, { days }));

const deleteExpired = Effect.gen(function* () {
  let rests = 0;
  const deleteExpiredThreads = yield* ThreadExpiry.DeleteExpiredThreads;
  yield* deleteExpiredThreads(Effect.sync(() => void rests++));
  return rests;
});

it.effect("deletes expired archived threads and the children deleted threads left behind", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* seed({
      "archived-old": { archivedAt: yield* daysAgo(31), run: "completed" },
      "archived-old-child": child("archived-old"),
      "archived-recently": { archivedAt: yield* daysAgo(29) },
      open: { run: "completed" },
      "open-child": child("open"),
      deleted: { deletedAt: yield* daysAgo(1) },
      "deleted-child": child("deleted"),
      "deleted-fork": child("deleted", "fork"),
    });
    assert.equal(yield* deleteExpired, 2);
    assert.deepEqual(yield* liveThreads, [
      "archived-recently",
      "deleted-fork",
      "open",
      "open-child",
    ]);
    // The storage pass that calls this clears the content, so none is purged at full speed.
    const effects = yield* sql<{ readonly effect_type: string }>`
      SELECT DISTINCT effect_type FROM orchestration_v2_effect_outbox ORDER BY effect_type`;
    assert.deepEqual(
      effects.map((row) => row.effect_type),
      ["preview.cleanup", "scheduled-tasks.cleanup", "terminal.cleanup"],
    );
    assert.equal(yield* deleteExpired, 0);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("keeps an expired thread while it or a subagent still works", () =>
  Effect.gen(function* () {
    const events = yield* EventSink.EventSinkV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    yield* seed({
      archived: { archivedAt: yield* daysAgo(31) },
      "archived-child": { ...child("archived"), run: "running" },
      deleted: { deletedAt: yield* daysAgo(1) },
      "deleted-child": { ...child("deleted"), run: "running" },
    });
    yield* deleteExpired;
    assert.deepEqual(yield* liveThreads, ["archived", "archived-child", "deleted-child"]);

    for (const name of ["archived-child", "deleted-child"]) {
      const [run] = (yield* projections.getThreadRecords(id(name), ["runs"])).runs;
      yield* events.write({
        events: [
          runEvent(`event:${name}:done`, "run.updated", {
            ...run!,
            status: "completed",
            completedAt: yield* DateTime.now,
          }),
        ],
      });
    }
    yield* deleteExpired;
    assert.deepEqual(yield* liveThreads, []);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("deletes nothing while the setting is off, and stops when it is turned off", () =>
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    const deleteExpiredThreads = yield* ThreadExpiry.DeleteExpiredThreads;
    yield* seed({
      first: { archivedAt: yield* daysAgo(40) },
      second: { archivedAt: yield* daysAgo(35) },
    });
    const turnOff = settings.updateSettings({ deleteArchivedThreadsAfterDays: null });
    yield* deleteExpiredThreads(turnOff.pipe(Effect.orDie, Effect.asVoid));
    assert.deepEqual(yield* liveThreads, ["second"]);
    yield* deleteExpired;
    assert.deepEqual(yield* liveThreads, ["second"]);
  }).pipe(Effect.provide(layerTest)),
);
