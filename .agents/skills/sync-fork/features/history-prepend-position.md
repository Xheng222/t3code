---
change: nrluqqlq
retention: permanent
summary: "Web/desktop timeline: loading earlier history keeps the reading position when a history page starts inside a turn."
---

# History prepend position

## Behavior

Scrolling up through a long thread keeps the visible rows in place while earlier history loads, including when a history page starts in the middle of a turn. The rows of a turn cut off at the top of the list keep ids of their own, so the earlier page loaded above them never takes those ids over. A load that re-keys or folds those rows still counts as history arriving above the list and keeps the reading position instead of jumping.
