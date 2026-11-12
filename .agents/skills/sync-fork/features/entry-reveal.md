---
change: kkrkuvuv
retention: permanent
summary: "Web/desktop timeline: an opened work entry, work group, or subagent group rises from under the composer while its height animates; an open entry's header line sticks to the top edge and collapses it in place, and only the part of an entry visible at the end animates."
watch:
  - apps/web/src/components/chat/TimelineWorkEntryRow.tsx
---

# Entry reveal

## Behavior

Opening a work entry, a work group, a subagent group, or a window in an entry scrolls what opened up from under the composer until its end shows, with the clearance the list leaves below its last row, or until its start reaches the anchor offset below the top. A group reveals from its header through its last entry row. The scroll tracks the height animation frame by frame and lasts until navigation or the next toggle, since fetched output can grow the content later. An entry or window in a live tail toggled while following stays in follow, which shows its growing end.

An open entry's header line sticks to the top edge while its body scrolls beneath, and the timeline's top fade turns off while a line is stuck. Collapsing from a stuck line holds the line in place, with LegendList's visible-content anchoring off.

Only the part of a toggled entry visible at the end animates; the parts above or below the view change at once. Cleanup scrolls an opening's skipped top back in only when that keeps the view still, and an opening reversed midway keeps its shift without that scroll.

## Upstream files

- `apps/web/src/components/chat/MessagesTimeline.tsx`: passes `liveFollowEnabled` and `contentInsetEndAdjustment` to `useForkTimeline`, and the top fade class adds `data-[entry-stuck]:mask-none`. Upstream has no reveal: a toggle pauses live follow and anchors the toggled row so the view stays still. `preserveDisclosurePosition` tells the fork's disclosure capture whether the disclosure opens, and the capture replaces that anchoring; `onToggleWorkEntry` in `timelineRowContext.ts` carries whether the toggle opens. The reveal rule lives in `timelineEntryScroll.fork.ts`. Its end clearance is the footer box right before the end gap minus the composer inset, so when upstream restructures `TimelineListFooter`, keep that box, the composer inset and end padding, directly before the gap.
- `apps/web/src/components/chat/MessagesTimeline.browser.test.tsx`: the disclosure toggle cases, `reveals %s output and collapses it`, open the group first in every mode, since the fork shows a single tool as a group, and wait for motion to settle. Where upstream checks that the view stays still while output opens, they check that the opened output ends above the composer with its header in view; the grouped case measures its entry row, since the fork has no nested group scroller. Upstream's collapse checks hold except at the end of the list, where collapsing leaves the view at the end.
- `apps/web/src/components/chat/WorkLog.tsx`: `WorkLogRow` takes a `lineRef` for its header line. A line marked `data-sticky` sticks to the top; one marked `data-stuck` gets a fade below it and the foreground label color.
- `apps/web/src/components/chat/TimelineWorkEntryRow.tsx`: the fork's copy reports its toggles with the entry and its line, and marks the line sticky while the body shows. When upstream changes how opened content scrolls into view, compare it with the fork's reveal and bring the differences to the user; only one of them may run.
