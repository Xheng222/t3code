---
change: qxzxlyqu
retention: permanent
summary: "Web/desktop timeline renders: reply text appears in whole lines that fade in on the compositor, short motion resizes the list once and plays there too, and a row that arrives, leaves, or finishes revealing renders alone."
watch:
  - apps/web/src/components/chat/MessagesTimeline.tsx
  - patches/@legendapp__list@3.9.0.patch
---

# Timeline renders

## Behavior

While a reply streams, the timeline renders about as much as upstream's. The list renders every mounted row when its extra data changes, so the extra data holds only what every row reads; state of one row, such as leaving or still revealing, gives that row a new identity instead. A reply that starts revealing while its source streams changes no state.

Short motion that starts in view gives the list each moving row's largest size once. Where it only rolls whole rows, the layout takes its final state at once and the compositor plays the rows into it; a row that mounts, new motion, or scrolling away hands it back to the frames from where it shows. Other short motion writes row heights, `translate` on the list's row containers, and `max-height` on its content box, which React never sets. The list handle's `getState` then reports rows where they show, so follow, the end gap, and the minimap read what is on screen, or where the compositor is taking it. Longer motion, and motion that starts past the top of the view, resizes the list on every frame, so the list mounts the rows that come into view and keeps the reading position.

## Upstream files

- `apps/web/src/components/chat/MessagesTimeline.tsx`: when upstream changes the extra data or `renderItem`, check that what every row reads is in the extra data, and that nothing there changes as rows come and go. `useEqualAlwaysRender` keeps `alwaysRender` while its rows hold, since a new object renders the list. A size change refreshes the minimap in the frame that reports it, not in one more.
- `patches/@legendapp__list@3.9.0.patch`: the motion relies on the list placing row containers with `top` in a content box sized with `height`, measuring rows through those containers, and rendering at least half its draw distance past each end of the view. When upstream updates the list, check these and `SHORT_TRAVEL` in `timelineGlide.fork.ts`.
