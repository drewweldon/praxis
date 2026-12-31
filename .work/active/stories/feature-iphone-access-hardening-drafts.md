---
id: feature-iphone-access-hardening-drafts
kind: story
stage: review
tags: [ui]
parent: feature-iphone-access-hardening
depends_on: []
release_binding: null
gate_origin: null
created: 2026-12-31
updated: 2026-12-31
---

# Keep an unsent chat message across a reload

## Brief

Text typed in the main chat composer lives in component state, so a reload
loses it. Persist it per session and clear it on send.

## Acceptance criteria

- Reopening the page restores the text for that session only.
- Sending or emptying the composer removes the stored draft.
- Blocked storage degrades to in-memory state without an error.

## Implementation notes

`useComposerDraft` (`packages/ui/src/hooks/use-composer-draft.ts`) backs the
main chat composer. The configure and sidekick composers still use plain state.
