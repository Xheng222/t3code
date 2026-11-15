---
change: mlkwlwlo
retention: permanent
summary: "Provider sessions idle for one hour before the server releases them; the next message resumes the thread."
---

# Idle session release

## Behavior

A provider session with no running turn is released after one hour idle, and a thread on a shared runtime unloads after the same hour (`DEFAULT_IDLE_TIMEOUT_MS`). An adapter's own idle timeout, such as Pi's or Antigravity's, counts only when it is longer than the hour. A released Claude session ends its CLI process, and the next message resumes the conversation. Pending background work still defers the release under upstream's rules: work that ends with the process holds it while it runs, and other work holds it up to upstream's four hour limit.

Two upstream signals still end the hour early, both on upstream's two minute schedule: a changed Codex login, since a running app-server keeps answering with the old one, and a waiting provider update. A reconfigured provider instance, such as an edited model list, releases its sessions as upstream does, once their turns end. A session held past the hour by background work is checked again every two minutes.

## Upstream files

- `apps/server/src/orchestration-v2/ProviderSessionManager.ts`: the two idle constants, `IDLE_RECHECK_MS`, the hour as the floor of an adapter's own `idleTimeoutMs`, and the first wait of `checkWhenIdle`, which sleeps upstream's two minutes and then the rest of the hour against the session's `invalidated` signal. Upstream's longer wait for a viewed Codex or Claude session is shorter than the hour, so its loop ends at once; when upstream raises that wait above an hour, or adds another signal to the loop, the first wait needs the same change.
- `apps/server/src/orchestration-v2/ProviderSessionManager.test.ts`: the idle table's minutes, its changed login row and its rows for an adapter's own timeout below and above the hour, the one hour wait after a detach, and the hour before the background compaction test's first check. An upstream test that waits `2 minutes` for a default release needs `60 minutes` here.
- `apps/server/testkit/fixtures/*/input.ts`: replay scenarios that wait for an idle release advance the clock 61 minutes instead of 31. A new upstream scenario with `releasesProviderSession` needs the same, or it fails with `no_provider_session_release`.
