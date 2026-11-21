---
change: ssookxpr
retention: permanent
summary: "Thread details shows the API cost estimate for a thread and its local subagents."
---

# Thread API estimate

## Behavior

On web and desktop, top-level threads show **API estimate** between **Usage limits** and **Context window**. The row starts enabled in **Appearance → Thread details**.

The estimate includes the current thread and every level of its subagents in the same T3 environment. Repeated delegation to the same child counts once. Codex and Claude Code requests use the same prices and deduplication rules as **Usage**, including cache reads and writes. An asterisk marks a partial amount when some usage is missing or unpriced.

Hovering over the info icon shows the scope. For a partial estimate, the tooltip starts with the reason.

## Upstream files

- `apps/server/src/usage/UsageService.ts`: `readThreadCost` runs `scanSummary` with `collectScoped`, which scans only the thread's transcript files through `scanTranscriptDir`'s `listMatching`, in every transcript root of a source, so archived Codex sessions and prompt suggestion samples count as they do in Usage, and keeps the records of the thread's sessions. A scoped scan records no directory coverage, skips the saved-file merge, and stays out of the summary caches in memory and on disk. Its files carry no `cached` entry, so they aggregate record by record instead of as whole-file rollups that would count other sessions. Upstream lets a Claude record shared by several transcripts name another session, so a thread's records are read through `ownRecords`, which restores the file's own; its cost test covers a shared record. When upstream changes how `scanSummary` caches summaries, merges saved files, or rolls up cached files, keep these exclusions.
- `apps/server/src/ws.ts`: serves `server.getThreadUsageCost` beside `server.getUsageSummary`.
