---
change: omtpxoml
retention: permanent
summary: "Web/desktop timeline motion: expanding and collapsing rows animates their height with chevrons on the same clock, follow scrolls to the end after rows lay out, and paced reply text waits for motion to settle."
watch:
  - apps/web/src/components/chat/MessagesTimeline.tsx
  - apps/web/src/components/chat/useTimelineFollow.ts
---

# Timeline motion

## Behavior

Expanding and collapsing a row animates its height, and its disclosure chevron rotates on the same clock. Height animation stays apart from page scrolling: follow scrolls to the end once rows lay out, without a tween while rows animate or the viewport resizes. For a new line the scroll arrives at once and the rows slide into place on the compositor, over a footer that stays. Scrolling away meanwhile starts from what shows. A header pinned at the top would slide along, so then follow scrolls smoothly and rows animate frame by frame. Toggling a disclosure releases follow and keeps the toggled row in place; the end coming into view without a scroll gesture does not resume follow.

Newly exposed buffered rows are measured before they animate, including rows opening around a row that keeps its height. Collapsing content stays visible but inert until it closes, and final spacing holds through cleanup. An in-place shrink shows the new content at once and closes the trailing space. Rows that arrive or leave whole roll: they come out from under the row above, bottom first, and go back under it, and what follows moves with them. A run taller than the view rolls only its first screen; the rest changes at once, out of view. A disclosure inside a row rolls the same way from under what sits above it, and adjacent ones roll as one strip. A toggled window opens in place: its height and fade move on the same clock, and its row moves with it. The working row and the turn fold share one id per turn, so a finishing turn's status changes in place.

Rows resized above the viewport and prepended history keep the reading position. Find, citation positioning, position restore, reduced motion, and hidden pages turn motion off. Opening a thread settles until a frame after its first synced layout, and nothing animates or paces before. Paced reply text waits while rows animate and for a 150 ms beat after, including text that arrives as the turn ends.

## Upstream files

- `apps/web/src/components/chat/MessagesTimeline.tsx`: `fork.attach` and `fork.attachAfterFollow` replace the content size schedule; it still hands `handleContentSizeChanged` the laid-out data, so upstream's list settling and the history auto-load it gates keep running. `fork.listProps` leaves LegendList in charge of the end while a thread's saved position is restoring, then the fork's follow takes over. Keep upstream's text anchoring when the viewport width changes. `preserveDisclosurePosition` is declared before `fork`; closing over `fork` here leaves the callbacks, the shared row state, and every row unmemoized. Exiting rows render without their row and message IDs. The minimap treats a following list as at its end. `fork.listProps` wraps upstream's `handleItemSizeChanged`, so its resize pin still runs. When upstream changes this file, check the overridden list props, new row kinds, and disclosure toggles.
- `apps/web/src/components/chat/MessagesTimeline.browser.test.tsx`: the fork keeps the worked-for heading test, which upstream dropped, to check that the reply stays inside its row across toggle cycles and that retained rows clear; the live turn test expects expanding work to release follow and keep the heading in place; the file read test opens its window to highlight the lines past the cut, and waits for collapsed output to unmount after its close animation; the feedback keyboard test ignores the "ResizeObserver loop" notice, which motion raises by holding a growing row at its old height before paint. A test that spies on `console.error` while a row grows needs the same filter. The narrowing and shrinking test mounts `useTimelineFollow`, which owns the end in the fork, and checks that follow reaches the end once the resized rows lay out rather than before the frame paints.
- `apps/web/src/components/chat/useTimelineFollow.ts`: follow scrolls to the end on the viewport's layout changes, which also replaces scrolling to the end when the composer inset or the footer grows. `followTo` does that scroll and falls back to a smooth DOM scroll. Releasing follow also stops a smooth DOM scroll. `resumeOnScroll` decides whether reaching the end re-arms follow: a scroll gesture does, a command does not.
- `apps/web/src/components/chat/useTimelinePositionRestore.ts`: a thread that opens at its last message releases follow when the restore starts, not when it ends as upstream does, since the fork's layout follow would pull the view to the end until then. When upstream adds another opening target away from the end, release follow for it here too.
- `apps/web/src/components/chat/timelineViewport.ts`, `apps/web/src/components/chat/timelineViewport.test.ts`: the viewport carries layout change events, and `reachedEnd` can leave follow released.
- `apps/web/src/components/chat/TimelineWorkGroupRows.tsx`: `WorkDisclosure`, the turn fold's toggle, shows `TimelineDisclosureIndicator`, so its chevron turns on the motion clock.
