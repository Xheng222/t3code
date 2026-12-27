---
change: zlrlsnxl
retention: permanent
summary: "Approval and question cards wait in the web/desktop composer until the reply that leads to them has finished appearing."
watch:
  - apps/web/src/components/chat/useComposerTypingGuard.ts
---

# Request reveal hold

## Behavior

An approval or a question that arrives while the thread's reply still appears shows its card once the last text has faded in. A card that has shown stays, also when more text starts to appear. Text and a request that arrive together count as text first. Another thread's reply holds nothing, and a reply that shows at once, as in a hidden page or with reduced motion, does not delay the card.

## Upstream files

- `apps/web/src/components/chat/ChatComposer.tsx`: `useRevealHold` adds to the requests upstream's typing guard holds, and the result keeps upstream's name `heldRequestIds`, so everything that reads it covers both. When upstream changes how it holds or shows requests, check that no card reads the typing guard's own set.
- `apps/web/src/components/chat/useComposerTypingGuard.ts`, watched only: when upstream changes what it returns, or holds requests somewhere else, check that the hold still joins there.
