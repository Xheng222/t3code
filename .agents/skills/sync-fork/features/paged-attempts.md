---
change: ltsvqurw
retention: temporary
summary: "Work loaded through history pages keeps its run's attempt, so a Claude turn's thoughts no longer split its process groups."
watch:
  - apps/web/src/session-logic.ts
  - packages/client-runtime/src/work-log/threadFeed.ts
---

# Paged attempts

## Behavior

History pages carry turn items without their execution nodes. An item whose node is missing still belongs to its run's attempt when the run has only one, so an older Claude turn opened from history groups its tool calls and thoughts together, as it did live. Claude's thoughts hang on the run's root node and resolve their attempt directly; without the fallback, every tool call between them resolves to none, and each attempt change starts a new group.

## Upstream coverage

Covered once upstream's history pages carry the nodes of their items, or its attempt resolution keeps an item whose node is missing in its run's attempt, and an older Claude turn loaded through a history page groups its tools and thoughts in one process group.

## Upstream files

- `apps/web/src/session-logic.ts`: `deriveTimelineEntriesFromVisibleTurnItems` gives an item whose node is missing its run's only attempt. When upstream changes `resolveAttempt` without a conflict, check that a missing node still falls back.
- `apps/web/src/session-logic.test.ts`: a case resolves items without nodes to a run's only attempt and leaves a run with two attempts unresolved.
- `packages/client-runtime/src/work-log/threadFeed.ts`: `resolveAttemptId` falls back the same way for the feed mobile renders. When upstream changes it without a conflict, check the same fallback.
- `packages/client-runtime/src/work-log/threadFeed.test.ts`: the case where a row's node arrives after it gives the run a second attempt, so the fallback does not resolve the row early.
