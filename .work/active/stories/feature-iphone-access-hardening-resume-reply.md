---
id: feature-iphone-access-hardening-resume-reply
kind: story
stage: implementing
tags: [ui]
parent: feature-iphone-access-hardening
depends_on: []
release_binding: null
gate_origin: null
created: 2026-12-31
updated: 2026-12-31
---

# Pick a running tutor reply back up after a reload

## Brief

The host finishes and saves a turn after its client disappears, but a reloaded
page shows only what was saved when it loaded and can start a rejected second
send. Add `SessionService.resume` and rejoin the turn when history loads.

## Acceptance criteria

- A page opened mid-turn shows the whole reply so far, then the rest live,
  with no duplicated messages.
- Stop works on a rejoined turn.
- A message sent while rejoining is queued, not rejected.
- A rejoined turn survives another disconnect.
