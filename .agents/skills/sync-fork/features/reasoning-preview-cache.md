---
change: surwmpty
retention: temporary
summary: "Cached threads keep the marker of reasoning the server clipped to a preview, so a thought opened from the cache still loads its full text."
watch:
  - packages/contracts/src/orchestrationV2.ts
---

# Reasoning preview cache

## Behavior

The server clips settled long reasoning to a one-line preview marked `textOmitted`, and clients fetch the full text when it shows. A thread restored from the client cache keeps that marker, so its long thoughts load in full instead of stopping at the preview's ellipsis. Records written before the fix are discarded rather than read without the marker.

## Upstream coverage

Covered once upstream's `OrchestrationV2TurnItemJson` reasoning member keeps `textOmitted`, or the cache stores reasoning through a schema that keeps it, and upstream retires the cache versions that dropped it.

## Upstream files

- `packages/contracts/src/orchestrationV2.ts`: the reasoning member of `OrchestrationV2TurnItemJson` gains `textOmitted: DedupedBodyMarker`. When upstream changes that union without a conflict, check that the cached reasoning member still keeps the marker.
- `packages/client-runtime/src/platform/orchestrationCache.ts`: the full thread cache version rises to 9 and reads only that version, since earlier records lost the marker.
- `packages/client-runtime/src/platform/threadCacheEncoding.ts`: the compact thread cache version rises to 10 and reads only that version. When upstream bumps either version, take the higher of both sides' numbers plus one, so no client reads a record without the marker.
- `packages/client-runtime/src/platform/threadCacheEncoding.test.ts`: the version test checks that both formats discard records from before the fix, and a case round-trips a clipped thought through both formats.
