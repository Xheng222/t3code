import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { isDelegatedAppThread } from "@t3tools/contracts/orchestrationV2";
import type { UsageProviderKind } from "@t3tools/contracts/usage";
import * as Effect from "effect/Effect";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";

/**
 * The native sessions of a thread and every level of its local subagents, by usage provider.
 * `partial` marks sessions of providers without usage pricing; a delegated thread has none.
 */
export const collectThreadSessions = Effect.fn("UsageService.collectThreadSessions")(function* (
  threadId: ThreadId,
) {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const sessions = new Map<UsageProviderKind, Set<string>>();
  const pending = new Set([threadId]);
  let partial = false;
  for (const id of pending) {
    const { thread, providerThreads, subagents, attempts } = yield* threads.getThreadRecords(id, [
      "providerThreads",
      "subagents",
      "attempts",
    ]);
    if (id === threadId && isDelegatedAppThread(thread)) break;
    for (const task of subagents) {
      if (task.childThreadId !== null) pending.add(task.childThreadId);
    }
    const owned = providerThreads.filter((entry) => entry.appThreadId === id);
    const drivers = new Map(owned.map((entry) => [entry.id, entry.driver]));
    for (const [driver, nativeId] of [
      ...owned.map((entry) => [entry.driver, entry.nativeThreadRef?.nativeId] as const),
      ...attempts.map(
        (attempt) => [drivers.get(attempt.providerThreadId), attempt.nativeThreadId] as const,
      ),
    ]) {
      if (!nativeId) continue;
      const provider = driver === "claudeAgent" ? "claude" : driver === "codex" ? "codex" : null;
      if (provider === null) {
        partial = true;
        continue;
      }
      const ids = sessions.get(provider) ?? new Set<string>();
      ids.add(nativeId);
      sessions.set(provider, ids);
    }
  }
  return { sessions, partial };
});
