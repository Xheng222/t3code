# Tests to skip on Windows

These tests fail a run on Windows, on plain upstream too, so leave them out instead of comparing both sides. Confirmed at upstream `4318f1ec309433575592159a0c645d218e1c940e`.

## Run without them

```bash
export XDG_CONFIG_HOME=<empty temporary folder>
vp test run <files> -t '^(?!.*(?:forks a session from its original directory after the workspace root changes|restarts after a Claude Code binary update only when the model changes|keeps the newer MCP catalog across sessions|answers cold provisional reads from the persisted summary snapshot|prepared targeted restore updates only changed paths and cleans empty dirs safely|checkpoint bulk staging cleans operation-owned packs|during working tree removes the Git LFS temp files|updates Linux \.deb installs and leaves other non-AppImage installs off|checks an extracted AppImage without allowing a local or remote install|marks the backend stop for an install as an update restart|keeps the installed macOS app name when installing an update))'
```

`XDG_CONFIG_HOME` hides the user's global Git ignore, which excludes `AGENTS.md` and `CLAUDE.md`. Tests that commit those files, such as `CheckpointRollbackService.taskFolder.test.ts`, fail with it and pass without it.

## The tests

| File                                                              | Test                                                                                                                                         | Why it fails                                                                                         |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.test.ts` | forks a session from its original directory after the workspace root changes                                                                 | Expects `/workspace`, which resolves to a path with a drive letter.                                  |
| `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.test.ts` | restarts after a Claude Code binary update only when the model changes                                                                       | Its program has no extension, so Windows does not resolve it as an executable.                       |
| `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.test.ts` | keeps the newer MCP catalog across sessions and excludes echoed credentials                                                                  | Removes a temporary folder while a child process still runs in it (`EBUSY`).                         |
| `apps/server/src/usage/UsageService.test.ts`                      | answers cold provisional reads from the persisted summary snapshot, …                                                                        | Looks for a raw path in JSON, where backslashes are escaped.                                         |
| `apps/server/src/vcs/GitVcsDriver.test.ts`                        | prepared targeted restore updates only changed paths and cleans empty dirs safely                                                            | Its files have `* text=auto`, so Git writes them with CRLF; it expects LF.                           |
| `apps/server/src/vcs/GitVcsDriver.test.ts`                        | checkpoint bulk staging cleans operation-owned packs after … (3 cases)                                                                       | Pass, but ending the filter process resets its socket, and the unhandled `ECONNRESET` fails the run. |
| `apps/server/src/vcs/GitVcsDriver.test.ts`                        | status scan … during working tree removes the Git LFS temp files its clean filters wrote (2 cases)                                           | The same unhandled `ECONNRESET`.                                                                     |
| `apps/desktop/src/updates/DesktopUpdates.test.ts`                 | updates Linux .deb installs …, checks an extracted AppImage …, marks the backend stop for an install …, keeps the installed macOS app name … | Its harness matches paths written with `/`; the code joins them with a backslash.                    |

## Keep the list current

Compare each listed file with `jj diff --from <confirmed commit> --to main@origin <file>`. Changed imports do not count.

- A listed test or a helper it uses changed: run that test. Remove its entry when it passes; update the cause when it fails for another one.
- A test outside the list fails here and on `main@origin`: find the cause, and add it to the table and the pattern only when Windows is the cause. A cause in this machine's settings gets a setting that avoids it, as `XDG_CONFIG_HOME` does.

Then set the confirmed commit to the new base.
