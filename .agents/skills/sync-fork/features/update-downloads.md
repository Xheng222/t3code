---
change: uuyvypst
retention: permanent
summary: "The desktop app downloads an update only when the user asks; its background checks just offer it."
watch:
  - apps/desktop/src/updates/DesktopUpdates.ts
---

# Update downloads

## Behavior

The desktop app still checks for updates 15 seconds after launch, every hour, and after a wake, and a newer version shows as available. Nothing downloads until the user starts it, from the sidebar, the application menu, a boot error, or an update requested by another client, whatever the network and however long the machine stays on.

The T3 Code background service keeps upstream's advance downloads. It runs the published `t3` package, never this fork.

## Upstream files

- `apps/desktop/src/updates/DesktopUpdates.ts`: the `BackgroundDownloads` reference, false unless provided, and the return in `pollForUpdates` between the check with its retry and upstream's download conditions. When upstream changes this file, check that no other path calls `downloadAvailableUpdate` or `electronUpdater.downloadUpdate` without a user's request, and that `setAutoDownload(false)` stays.
- `apps/desktop/src/updates/updatesTestHarness.ts`: provides the reference as true, so upstream's background download tests run as they are; `backgroundDownloads: false` keeps the shipped default.
- `apps/desktop/src/updates/DesktopUpdates.test.ts`: a row for the shipped default in the table of polls that offer without downloading.
