---
change: uxwyopnl
retention: permanent
summary: "Settings > Threads > T3 Code instructions shows every text T3 Code adds to Claude and Codex sessions; each can be edited or turned off."
watch:
  - apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts
  - packages/provider-core/src/server/orchestrationInstructions.ts
  - packages/provider-core/src/server/runtimeInstructions.ts
---

# Agent instructions

## Behavior

T3 Code writes fixed texts into Claude's system prompt and Codex's additional context. The server setting `agentInstructions` holds a choice per text: absent sends upstream's text, `text` sends the user's in its place, and `enabled: false` sends nothing. Tools stay available either way. The pull request and repository list texts are off by default.

An unedited text follows upstream. An edited one is sent as written, with `{runtime}` standing for the harness and, on Codex, the model. The edit keeps upstream's text of that moment, so Settings can say when upstream changed it and offer the difference, Keep mine and Restore original.

Most texts are the same for both providers and share one edit. The thread, browser and device texts differ, so Codex's is kept, shown and compared on its own under `<id>.codex`, while one switch covers both. A text that starts to differ between the providers upstream joins `TEXT_PER_AGENT`.

Codex reads the choice each turn, but its history keeps the text an open thread already received. Claude's system prompt is fixed when its process starts, and an edit never restarts a live process. For the same reason a changed list of repositories inside the project no longer restarts one: only folders outside it, whose access is granted at launch, do. With the repository list off, those outside folders are still listed.

The browser and device texts have no switch of their own; their tool access settings decide whether they are sent. The feedback text is read-only and follows Agent feedback. Other providers keep upstream's texts, except that the repository list switch applies to all of them.

## Upstream files

- `packages/contracts/src/settings.ts`: `agentInstructions` in server settings and their patch.
- `apps/server/src/policy/fixtures/current.json`: an entry for `agentInstructions`, which upstream's policy coverage test requires.
- `packages/shared/src/serverSettings.ts`: a patch merges field by field, so one switch or text can go to machines whose entries differ; null clears a field.
- `packages/provider-core/package.json`: exports the two `.fork` modules, which the web app also imports.
- `packages/provider-core/src/server/ProviderAdapter.ts`: `agentInstructions`, read live, among the inputs for opening a session.
- `packages/provider-core/src/server/runtimeInstructions.ts`: `buildRuntimeInstructions` takes the choices. When upstream adds a text here, give it an id in `agentInstructions.fork.ts`, its original, and a row in Settings.
- `packages/provider-core/src/server/orchestrationInstructions.ts`: `chosenOrchestrationSections` applies the choices by position. When upstream adds, splits or reorders sections, `agentInstructions.fork.test.ts` fails; update `SECTION_IDS` and the originals.
- `packages/provider-testing/src/adapterHarness.ts`: passes `agentInstructions` to the session under test.
- `apps/server/src/provider/CodexDeveloperInstructions.ts`: builds each entry from the choices and continues a text over Codex's entry cap in further entries that keep the key order.
- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts`: the four Claude texts moved to `agentInstructionOriginals.fork.ts`, so an upstream edit to one conflicts here and belongs there. `makeClaudeQueryOptions` applies the choices, also to what native subagents get. The query policy key holds `extraRoots` in place of the folder list. When upstream appends another text to the system prompt, give it an id as above.
- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.test.ts`: the harness option and the test that keeps the process.
- `apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts`: reads the choices for each turn.
- `apps/server/src/orchestration-v2/ProviderSessionManager.ts`: resolves the setting into the live choices for the session's provider.
- `apps/server/src/orchestration-v2/RuntimePolicy.ts`: drops the repositories inside the project from the folder list while that list is off.
- `apps/server/src/orchestration-v2/RuntimePolicy.test.ts`: turns the list on where upstream's test expects it, and covers it off.
- `apps/web/src/components/settings/SettingsPanels.tsx`: the section ends the Threads page.
- `apps/web/src/components/settings/settingsSearch.ts`: the `agent-instructions` search entry.
- `apps/web/src/i18n/translations/*.json`: the section's messages, inserted after the opening `{`.
