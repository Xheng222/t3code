---
change: tpsunnxl
retention: temporary
summary: "Archive settled threads directly from the web and desktop sidebar."
---

# Archive settled threads

## Behavior

Hovering over an archivable settled thread or moving keyboard focus to its row reveals **Archive thread** to the left of **Un-settle thread**. The action uses the thread menu's archive confirmation setting and offers Undo after archiving.

## Upstream coverage

The settled row offers a direct archive action alongside **Un-settle thread**, respects the archive confirmation setting, and offers Undo.

## Upstream files

- `apps/web/src/components/Sidebar.tsx`: the quick action and context menu call the same archive handler. Keep it stable across route changes, as upstream keeps the row-click and settle callbacks, so only rows whose active state changes render again.
