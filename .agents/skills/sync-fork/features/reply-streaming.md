---
change: pxklsrno
retention: permanent
summary: "Web/desktop reply presentation: client-side pacing independent of incoming packet size, adaptive speed (80 normal / 200 maximum source graphemes per second), a 180 ms text fade, and incremental Markdown/code rendering."
watch:
  - apps/web/src/components/ChatMarkdown.tsx
  - apps/web/src/components/chat/TimelineAssistantRows.tsx
---

# Reply streaming

## Behavior

Preserve stable completed Markdown blocks and code lines. History, interrupted replies, find/citation navigation, reduced motion, and hidden pages show received text immediately; normal completion drains pending text. Reply reveal also works without the server's completion hold.

Received text appears in steps of whole visual lines, and a table's row is one step. A step puts its lines in the DOM at once under veils of the page's color, which slide off on the compositor at the pace of the text, so between steps no frame reaches the main thread. A line shows at once where no plain color lies behind it. Selecting, pressing, scrolling inside the reply, and a theme change uncover the lines. React renders the Markdown only when about two lines of rendered text remain. Text that mounts after its turn, such as code once it is highlighted, shows at once.

## Upstream files

- `apps/web/src/components/ChatMarkdown.tsx`: `StreamingMarkdown` passes every prop through, and upstream's `streamingId` keeps a finished reply's blocks so the fade does not replay. When upstream changes this file, check that new behavior still applies through the wrapper and that a finished reply keeps its DOM.
- `apps/web/src/components/chat/TimelineAssistantRows.tsx`: the assistant row renders `StreamingMarkdown`, keyed by thread and message, with the text and pacing props from `useForkAssistantText`. When upstream changes this file, check that new text rules, such as empty or suppressed replies, still apply through the hook.
- `apps/web/src/components/chat/MessagesTimeline.tsx`: `useForkTimelinePresentation` tracks the replies seen when the visit opened and those still revealing. `useForkTimeline` replaces `useStableRows`, `withRowFrame` provides the fork row context, and `forkRowState` in the list's extra data re-renders rows when it changes. The list keeps smooth follow while a reply is still revealing after its turn ends.
- `apps/web/src/components/chat/HighlightedCodeLines.tsx`: rewritten to append changed tail lines to the code element directly, so completed lines keep their DOM and selection on every frame. On conflict, keep the fork version and carry over upstream's intent.
- `packages/shared/src/markdownStreamBlocks.ts`, `apps/web/src/components/chat/markdownStreamBlocks.test.ts`: also cut after a closed top-level fence and before a fence opener, so finished code blocks stay stable while text follows. Both mobile clients prepare replies through the same cuts, so their streamed Markdown tests must still match the whole text. A checkpoint records which kind of line ended before its cut, since a line that resumes a stream may stop being a fence opener as it grows. Upstream's guards on a cut, such as never starting a block with a BOM, apply to these cuts too. A fence can cut inside a paragraph, so anything upstream settles at a paragraph's end, such as its HTML ids, must settle before the checkpoint. The test renders each split prefix through Words and compares it with the whole prefix.
- `apps/web/src/index.css`: incremental code lines lay out as block lines, which set upstream's per-line text direction for Markdown fences themselves, and inside a presentation the paced fade replaces upstream's per-block fade.
- `oxlint-plugin-t3code/legacy-mock-soup-allowlist.json`: lists `MessagesTimeline.fork.browser.test.tsx`, which mocks the same modules as upstream's timeline browser test. When upstream removes its own entry after a migration, migrate the fork test the same way.
