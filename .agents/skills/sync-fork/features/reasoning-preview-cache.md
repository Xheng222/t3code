---
change: surwmpty
retention: temporary
summary: "The thread cache discards records written before it kept the marker of reasoning clipped to a preview, so a thought opened from the cache still loads its full text."
---

# Reasoning preview cache

## Behavior

The server clips settled long reasoning to a one-line preview marked `textOmitted`, and clients fetch the full text when it shows. Upstream's cache schema keeps that marker, but records written before it did were stored under the same versions and would restore long thoughts that stop at the preview's ellipsis. Both cache formats move to a version of their own and discard those records.

## Upstream coverage

Covered once upstream raises both cache versions past the ones that dropped the marker, full past 7 and compact past 8, and stops reading those.

## Upstream files

- `packages/client-runtime/src/platform/orchestrationCache.ts`: the full thread cache version rises to 9 and reads only that version.
- `packages/client-runtime/src/platform/threadCacheEncoding.ts`: the compact thread cache version rises to 10 and reads only that version. When upstream bumps either version, take the higher of both sides' numbers plus one, so no client reads a record without the marker.
- `packages/client-runtime/src/platform/threadCacheEncoding.test.ts`: the version test checks that both formats discard records from before the fix.
