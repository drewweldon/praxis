---
id: feature-iphone-access-hardening-resume-reply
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

## Implementation notes

- `LiveTurn` holds a running turn's events; `SessionService.resume` follows it
  over the `praxis.session.resume` channel. `loadHistory` rejoins the turn and
  drops its saved copy from history so nothing shows twice.
- Found on the way: Stop never settled a read that was already waiting in
  `transport/ipc.ts`, leaving the UI "responding" forever. Fixed here because
  Stop on a rejoined turn depends on it.
- Verified in the real Electron app with a slow fake Ollama server and Chromium
  at iPhone 14 size: reload mid-reply, finish, reload again, Stop, send again.
  Not verified in Safari or with a real model.
- Turns the tutor starts itself (`notifySession`) are not streamed to any page,
  so they cannot be rejoined.
