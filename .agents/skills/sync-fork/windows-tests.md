# Tests to skip on Windows

These tests fail a run on Windows, on plain upstream too, so leave them out instead of comparing both sides. Confirmed at upstream `07972e481983581b43f4036485981a8e95c46e80`.

## Run without them

```bash
export XDG_CONFIG_HOME=<empty temporary folder>
vp test run <files> -t '^(?!.*(?:forks a session from its original directory after the workspace root changes|restarts after a Claude Code binary update only when the model changes|keeps the newer MCP catalog across sessions|answers cold provisional reads from the persisted summary snapshot|restores empty checkpoints without changing paths outside the workspace|checkpoint bulk staging cleans operation-owned packs|during working tree removes the Git LFS temp files))'
```

`XDG_CONFIG_HOME` hides the user's global Git ignore, which excludes `AGENTS.md` and `CLAUDE.md`. Tests that commit those files, such as `CheckpointRollbackService.taskFolder.test.ts`, fail with it and pass without it.

## The tests

Paths are under `apps/server/src`.

| File                                              | Test                                                                                               | Why it fails                                                                                                                                            |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `orchestration-v2/Adapters/ClaudeAdapter.test.ts` | forks a session from its original directory after the workspace root changes                       | Expects `/workspace`, which resolves to a path with a drive letter.                                                                                     |
| `orchestration-v2/Adapters/ClaudeAdapter.test.ts` | restarts after a Claude Code binary update only when the model changes                             | Its program has no extension, so Windows does not resolve it as an executable.                                                                          |
| `orchestration-v2/Adapters/ClaudeAdapter.test.ts` | keeps the newer MCP catalog across sessions and excludes echoed credentials                        | Removes a temporary folder while a child process still runs in it (`EBUSY`).                                                                            |
| `usage/UsageService.test.ts`                      | answers cold provisional reads from the persisted summary snapshot, …                              | Looks for a raw path in JSON, where backslashes are escaped.                                                                                            |
| `vcs/GitVcsDriver.test.ts`                        | restores empty checkpoints without changing paths outside the workspace                            | A defect in `GitVcsDriver.ts`: `git clean` removes the emptied workspace folder, T3 Code recreates it, and `restoreCheckpoint` reports files remaining. |
| `vcs/GitVcsDriver.test.ts`                        | checkpoint bulk staging cleans operation-owned packs after … (3 cases)                             | Pass, but ending the filter process resets its socket, and the unhandled `ECONNRESET` fails the run.                                                    |
| `vcs/GitVcsDriver.test.ts`                        | status scan … during working tree removes the Git LFS temp files its clean filters wrote (2 cases) | The same unhandled `ECONNRESET`.                                                                                                                        |

## Keep the list current

Compare each listed file, and `vcs/GitVcsDriver.ts` for the test that names it, with `jj diff --from <confirmed commit> --to main@origin <file>`. Changed imports do not count.

- A listed test, a helper it uses, or `restoreCheckpoint` changed: run that test. Remove its entry when it passes; update the cause when it fails for another one.
- A test outside the list fails here and on `main@origin`: find the cause, and add it to the table and the pattern only when Windows is the cause. A cause in this machine's settings gets a setting that avoids it, as `XDG_CONFIG_HOME` does.

Then set the confirmed commit to the new base.
