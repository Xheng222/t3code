---
change: ywkrntyn
retention: permanent
summary: "Web/desktop tool output shows beneath its call in windows that open in place, without nested scrollers or exit codes; file changes show as inline diffs."
---

# Tool output

## Behavior

Command and tool output render beneath the call in a group marked `└─`, wrapping long lines anywhere; wrapped code hangs just inside its own indentation. A running call with no output yet shows "Waiting for output…"; a finished one with none shows "No output." Output carries no exit code, and a missing file reads in the muted text color. The background work panel keeps upstream's output, bounded and resizable by dragging. File search results list every matched file at full length.

A command, its output, tool arguments, tool output, and a file read each show in a window of 12 lines, cut with a fade; command output keeps its end in view. A click anywhere inside opens the window to full length in place and another cuts it again. A drag, a text selection, or a control inside does not toggle it, and a screen-reader button at its top does the same. A command of one logical line always shows whole, and content one line past the budget shows whole. An opened window stays open across remounts. A file read shows its numbered lines with no frame, header, or scroller of its own.

A file change shows its patch as unified rows tinted with the diff colors: new-side line numbers, a `⋯` row with the hunk's context between hunks, and a heading per file when there are several. It follows the whitespace choice of Diffs & pull requests, cuts at 80 lines in its window, and keeps a quiet Open diff below. A patch cut before it reached the client, or longer than the timeline renders, says the preview is incomplete. A patch with no lines to show, such as a rename, falls back to its paths and counts.

## Upstream files

- `apps/web/src/components/chat/V2ItemInspector.tsx`: a command keeps `ToolCallBody` in place of upstream's `ShellCommandBlock` box; it wraps the command, the arguments, and the output in windows keyed by the item, drops the exit code, and passes `CommandOutputPanel` no `resizable`. Upstream's notice for cut or missing output goes through `ToolCallBody`'s `outputNotice` and stays outside the window. `FetchedToolOutput` windows its output. `useFetchedTurnItem` also fetches a file change, since the wire omits its patch, and the file change body renders the inline diff from `toolCallDiff` through `getRenderablePatch`, with Open diff as a muted inline button.
- `apps/web/src/components/chat/FileReadResult.tsx`: the excerpt renders inside a window, with no path header, line range, frame, or scroller, and its note sits below in muted text.
- `apps/web/src/components/chat/CommandOutputPanel.tsx`: without `resizable`, which the fork passes only from upstream's `BackgroundWorkDetails`, output renders at full length for the window around it, above upstream's `CommandOutputNotice`. With `resizable` it stays as upstream has it, in every state.
- `apps/web/src/components/chat/ShellCommandBlock.tsx`: exports `ShellCommandText`, the highlighted command without upstream's box, which `ToolCallBody` shows in its command window. Upstream's `ShellCommandBlock` box stays in `BackgroundWorkDetails`.
- `apps/web/src/components/chat/FileSearchResults.tsx`: matches render at full length, without a bounded scroller.
- `apps/web/src/components/chat/WorkLog.tsx`: details drop their capped scroller and indent under the row's label.
- `apps/web/src/i18n/translations/*.json`: the waiting and output group messages, inserted after the opening `{`; upstream's exit code message goes with the code it showed.
