---
name: sync-fork
description: Use when syncing this T3 Code fork with upstream, or building a local installer from the fork.
---

# Sync the fork

Rebase the local fork stack onto upstream, keeping permanent fork changes and dropping temporary fixes that upstream now covers. Fork code edits upstream files in place, except where it would rewrite most of a file: that code lives in a `.fork` file and the upstream file keeps a short hook, so conflicts land in the hook.

The stack is `vxtynpkv::fork`, oldest first: the skills, permanent changes, then temporary fixes. The `fork` bookmark marks the newest local change; the working copy is an empty commit above it. Squash every update to this skill, its shared documents, or `update-fork-changes` into `vxtynpkv`.

T3 Code runs git in this checkout while you work, so a jj command can leave git HEAD behind. If a jj command prints "Reset the working copy parent to the new Git HEAD", the working copy was recorded against a stale parent: run `jj op restore` to the operation before that import and redo the step. If a jj command fails because `.git/index.lock` exists, confirm no `git` process is running, delete the lock, then `jj op restore` to the operation before any "import git head" that followed, and redo the step. Run jj from the repository root: `jj file show` from a subdirectory fails, and a shell redirect then empties the target file.

## Change documents

Each local commit has one document in `features/`, added and updated in that commit, so it moves, splits, and goes away with the commit. Its frontmatter carries:

- `change`: the jj change ID;
- `retention`: `permanent`, kept whatever upstream does, or `temporary`, kept until upstream covers it;
- `summary`: what the change does;
- `watch`, optional: upstream paths whose changes can affect the change without a conflict.

Its body has:

- `## Behavior`: what conflict resolution must preserve, in user-visible terms;
- `## Upstream coverage`, for a temporary change: what equivalent upstream behavior looks like;
- `## Upstream files`, for a change whose upstream edits the diff does not explain, and for every change with `watch`: an entry for each upstream path the commit edits or watches, saying what the fork does there and what to keep through a conflict, and for a watched path, what to check when upstream changes it without one.

Read the metadata of all documents with `rg -H '^(change|retention|summary):' .agents/skills/sync-fork/features`, and a whole document only when a step calls for it.

## 1. Fetch upstream

Inspect the working tree with `git status --short` and the stack with `jj log -r 'main@origin..@'`. Note the current base, `vxtynpkv`'s parent, then fetch:

```powershell
jj git fetch --remote origin --branch main
```

## 2. Check temporary fixes

For each document with `retention: temporary`, read its Upstream coverage and check the fetched upstream implementation and tests for equivalent behavior.

If upstream fully covers a fix, inspect its commit for unrelated content, preserve that content separately, then run `jj abandon --retain-bookmarks <change-id>`; its document goes with it. Otherwise retain or adapt the fix.

## 3. Rebase onto main

Keep the skill as the oldest local change and rebase the stack:

```powershell
jj rebase -s vxtynpkv -d main@origin
```

Preserve the change IDs.

## 4. Resolve conflicts

List conflicts with `jj resolve --list -r <change-id>` from the oldest conflicted commit up. Scope `git status` to affected project paths while conflicts remain to avoid synthetic `.jjconflict-*` entries.

Before resolving a commit's conflicts, read its document, including the Upstream files entry of each conflicted file, and understand the upstream changes; a conflict-free rebase alone does not establish compatibility.

Where upstream now covers or changes behavior that a fork change also implements, keep the fork's behavior through the rebase, then compare both sides: user-visible behavior, edge cases, performance, code size, and future sync cost. Read both implementations and their tests, run both when behavior is in question, and bring the user each side's pros and cons with a recommendation. The user decides which to keep.

Fork catalog keys sit right after the opening `{` of each `apps/{web,mobile}/src/i18n/translations/*.json`, added by the commit that adds their text; keep both sides' lines in a conflict there.

When upstream changes how GT hashes or stores messages, give each commit's catalog lines new keys: from `apps/web` or `apps/mobile` run `node_modules/.bin/gt generate --config <file>` with a copy of the app's `gt.config.json` whose `locales` is `[]` and whose output is a temporary folder, and diff the generated `en.json` against the parent commit's. A message with values is a tree (`["Open ", ["title"]]`); convert each kept translation to the same tree. A locale's plural keeps its own branches: `other` alone in ja, ko and zh, `few` and `many` in pl and ru.

Resolve a commit's conflicts in place with `jj edit <change>`. Leaving the empty working-copy commit discards it; run `jj new fork` when done. Keep the working copy undescribed while squashing into the stack: a squash that empties a described working copy opens the editor to combine descriptions and waits.

## 5. Check what conflicts miss

- List upstream's changed paths with `jj diff --from <old base> --to main@origin --name-only`. jj prints them with backslashes on Windows, so pipe them through `tr '\134' '/'` before matching `watch` paths. For each `watch` path among them, run the check in its document's Upstream files entry.
- For each entry in `apps/web/src/components/chat/copies.fork.json`, run `jj log --no-graph -r '<upstream>..main@origin' -T builtin_log_oneline <source>`. When upstream changed a copied component's source, port the copy as [copies.md](copies.md) describes.
- List upstream's client performance changes with `jj log --no-graph -r '<old base>..main@origin & subject(regex-i:"perf|render")' -T builtin_log_oneline apps/web packages/client-runtime packages/shared`. For each that changes code a fork file copies, mirrors, or replaces, as `copies.fork.json` and the change documents name them, check that the fork's path still gets the change, and port it where it does not.

## 6. Verify

Run `vp i` when dependency inputs change. Check what the sync can break, not the whole fork:

- Format, lint and type-check the files the fork changes (`jj diff --from main@origin --to @ --name-only`) with `vp run check <paths>` from the repository root, one commit's files at a time since Windows rejects a longer command line, then run `vp run check` once without paths, since a fork change to a shared signature can break upstream files the fork leaves alone. Skip `vp run check:changed`: the fork's workflow and package changes make it run the whole test suite. `vp check` skips lint and type checks when formatting fails, so format a failing file with `vp fmt <path>` in its owning commit and check again.
- Check the catalogs with `vp run i18n:check` from the repository root, which runs `gt generate --check` in web, mobile and desktop. Both apps' configs scan `packages/client-runtime` and `packages/shared`. Also scan each catalog for duplicate keys (`grep -oE '^  "[^"]+":' <file> | sort | uniq -d`); when upstream adds a key the fork also adds, keep upstream's line with the fork's translation. When upstream adds a locale, insert each commit's keys into it.
- Run the `.fork` test files of the affected changes, the tests beside each conflict resolution, and the upstream test cases the fork edits, by file or name (`vp test run <file> -t <name>`). Skip the tests in [windows-tests.md](windows-tests.md), which fail on Windows on upstream too, unless upstream changed them; it has the command and the check. Verify that the selected tests actually ran.
- Run knip from the repository root: `vp exec knip --workspace apps/web --exports --preprocessor ./scripts/knip-schemas.ts --no-config-hints`. Hooks keep bypassed upstream code referenced; knip shows when an upstream change leaves some of it unused.
- From `apps/web`, run `vp test run src/reactCompilerCoverage.test.ts`; a fork file the React Compiler skips renders unmemoized.
- Compare render counts with upstream in a checkout of `main@origin` beside this one: `jj workspace add ../t3code-upstream -r 'main@origin'` when it is missing, else `jj new main@origin` there, then `vp i` there. Keep it for the next sync. Run from this repository's root, with nothing else busy on the machine:

  ```powershell
  $env:GIT_CONFIG_COUNT='1'; $env:GIT_CONFIG_KEY_0='http.sslBackend'; $env:GIT_CONFIG_VALUE_0='openssl'
  vp run report:client ab ../t3code-upstream . --loads none --switch-rounds 2 --rounds 2 --renders --unminified --out-dir <temporary folder>
  ```

  The variables switch Git for this shell only: its default on Windows, schannel, rejects the certificate of the harness's fake GitHub. The command exits 1 when any metric is worse, so read its table. Expect up to 1.5 times upstream's commits while a reply streams, since the fork animates row heights and paces entries, with about as many renders, and two or three more commits the first time a thread opens, from the opening settle, the API estimate, and the tasks panel. Every other step, a revisited thread included, stays within about 10% of upstream. For any other gap, `run` that case alone with `--slot-diff <components>` and read `renders.ndjson` in its artifacts. Typical causes are a context value or an equal collection rebuilt on each render, and a closure the React Compiler cannot memoize, such as one over a value declared later in the component, which gives no warning.

Judge the tip against upstream at the new base, never against the fork before the sync: a test the tip fails is the fork's to fix when it passes on `main@origin`, whether or not it failed before. Run the failing tests in the `main@origin` checkout above. The Codex replays (`apps/server/replays/Codex.replay.test.ts`) all pass here, so a failure there is a regression.

## 7. Report

Report the upstream base, the retained change IDs, check results, and each divergence awaiting the user's decision. When the user asks to push, push the stack with `jj git push --remote github --bookmark fork`, then publish a release as [release.md](release.md) describes, with a [local installer](release.md#local-installer) of the same version so this machine can update without downloading one. A push that changes only documents under `.agents/` publishes no release.

## 8. Brief upstream changes

After the report, and after the installer or release that follows it, brief the user on what upstream changed since the old base. A release takes the brief as its notes, as [release.md](release.md) describes.

- List the commits with `jj log --no-graph -r '<old base>..main@origin' -T 'description.first_line() ++ "\n"'`, and open with their count by type.
- Pick the changes that matter to how the user runs T3 Code: the Windows desktop app, Codex and Claude, delegated tasks, and performance. Group them by area, give each its user-visible effect and PR number, and point out those that touch a fork change.
- Name upstream's new migrations under `apps/server/src/persistence/Migrations`, the `A` entries of `jj diff --from <old base> --to main@origin --summary`, and what they cost on first launch.
- Give mobile, other providers, and the remaining fixes a line each.
