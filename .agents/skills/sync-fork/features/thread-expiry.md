---
change: ykktuxsr
retention: permanent
summary: "Settings > Maintenance > Archived threads: a switch with a number of days deletes archived threads that old, and at once the children deleted threads left behind, in the database's six-hour maintenance pass."
watch:
  - apps/server/src/orchestration-v2/ProjectionMaintenance.ts
---

# Automatic deletion of archived threads

## Behavior

The server setting `deleteArchivedThreadsAfterDays` is null, off, by default; switching it on starts at 30 days. Days count from the archive time, so unarchiving a thread before its deletion keeps it.

Each six-hour maintenance pass first deletes the threads archived for that long, and every subagent or side chat whose parent is deleted, whatever its age. Forks of a deleted thread stay. The rest of the pass then clears the deleted content at its usual slow pace. There is no timer of its own, and changing the setting starts nothing.

A deletion is the one the user's own Delete makes, with its subagents, side chats, scheduled tasks, terminals, attachments and worktree rule, except that it leaves out the immediate full-speed content purge. Under the thread locks it checks again that the thread is still due and that neither it nor a thread it takes along has unfinished work or an open request; otherwise the thread waits for a later pass. Turning the setting off during a pass stops it before the next thread, and one thread's failure does not stop the others. The number deleted goes to the server log.

## Upstream files

- `packages/contracts/src/settings.ts`: adds `deleteArchivedThreadsAfterDays` to server settings and their patch.
- `packages/contracts/src/orchestrationV2.ts`: `thread.delete` takes `onlyIfArchivedBefore`, beside `onlyIfUnused`.
- `apps/server/src/orchestration-v2/Orchestrator.ts`: the `thread.delete` case checks `onlyIfArchivedBefore` after `onlyIfUnused`, with upstream's `threadHasUnfinishedWork`, and a delete that keeps the thread may produce no events. The children it accepts are those `listLiveNestedThreads` takes with their parent; keep the two rules, and the lookup in `ThreadExpiry.fork.ts`, the same.
- `apps/server/src/orchestration-v2/ThreadDeletion.ts`: plans no `thread-content.purge` effect for a deletion with `onlyIfArchivedBefore`.
- `apps/server/src/persistence/DatabaseStorage.ts`: `compact` runs `DeleteExpiredThreads` before `pruneEventStore`, sharing its `betweenPages` rests. The reference does nothing unless provided, so upstream's tests build the layer as before.
- `apps/server/src/server.ts`: provides `ThreadExpiry.layer` to the database storage layer.
- `apps/server/src/policy/fixtures/current.json`: an entry for the setting, which upstream's policy coverage test requires.
- `apps/web/src/components/settings/StorageSettings.tsx`: `ArchivedThreadsSection` after Cleanup, and `RetentionControl` takes the days it starts from.
- `apps/web/src/components/settings/settingsSearch.ts`: a search entry for the row.
- `apps/web/src/i18n/translations/*.json`: the row's three messages, inserted after the opening `{`.
- `apps/server/src/orchestration-v2/ProjectionMaintenance.ts`, watched only: when upstream changes it, check that `pruneEventStore` still ends by purging every deleted thread that has content left, since automatic deletion queues no purge of its own.
