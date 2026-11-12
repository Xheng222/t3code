---
change: lworkqus
retention: permanent
summary: "Web/desktop Tasks panel: the thread's latest unfinished todo list shows in full in its own panel below thread details, instead of in the timeline or the card."
---

# Tasks panel

## Behavior

A panel below the Thread details card shows the thread's latest todo list that is not superseded, newest by run and then by turn item, while any step is unfinished. It lists every step with upstream's step styling and durations, and hides when every step is done or the list is empty. Drafts have no panel. The **Agent tasks** item, on by default, turns the panel on and off. Todo lists appear neither in the timeline nor inside the card, so one task display shows at a time.

## Upstream files

- `apps/web/src/components/chat/ThreadDetailsCard.tsx`, `apps/web/src/components/chat/ThreadDetailsCard.browser.test.tsx`: an `after` slot stacks content below the card, inline and in the popover. Its measured height counts toward the card's density, so a tall panel makes the card compact instead of overflowing. A height change re-measures at full density, so the canvas keeps previews clear of the panel too.
- `apps/web/src/components/chat/ThreadDetailsPanel.tsx`, `apps/web/src/components/chat/ThreadDetailsPanel.browser.test.tsx`: passes `ThreadTasksPanel` as the card's `after` content while **Agent tasks** is visible, except for drafts, and leaves the card's movable `tasks` block empty, so upstream's in-card `ThreadDetailsTasks` never renders and Agent tasks cannot be dragged within the card. The `taskList` prop stays as upstream passes it. The test checks that a thread with a task list shows one Tasks section, listing every step.
- `apps/web/src/components/chat/ThreadDetailsTasks.tsx`: `alwaysExpanded` shows every step and only the count, with no toggle; the panel renders through it. When upstream changes this component, keep that prop working.
- `apps/web/src/components/chat/threadDetailsItems.ts`: **Agent tasks** is visible by default.
- `apps/web/src/components/chat/ThreadTimeline.tsx`: filters `todo_list` turn items out before deriving entries. Filtering the derived entries instead hands the timeline a new array on every render, which the React Compiler cannot memoize there.
- `apps/web/src/i18n/translations/*.json`: the fork's translations of upstream's "Tasks" message.
