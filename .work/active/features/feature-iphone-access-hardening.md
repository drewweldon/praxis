---
id: feature-iphone-access-hardening
kind: feature
stage: implementing
tags: [ui]
parent: null
depends_on: []
release_binding: null
gate_origin: null
created: 2026-12-31
updated: 2026-12-31
---

# Harden Praxis for use from an iPhone

## Brief

Praxis runs on the owner's computer and an iPhone reaches it through
`tailscale serve`. The phone layouts and the replaying WebSocket transport are
in place, but were only exercised in Chromium at iPhone size with a fake model.
Reading the code surfaced gaps a phone hits in ordinary use: iOS discards
background pages and the host drops a client's state after ten minutes, and
either one reloads the UI.

## Simplification opportunity

None identified. Resuming a turn replaces the service's `turnsInFlight` set
rather than adding a second record of the same fact.

## Design

- **Host owns the turn.** `SessionService.resume(sessionId)` streams the running
  turn from its first event, then live, and ends at once when none is running.
  Cancelling a resumed stream cancels the turn, as cancelling `send` does.
- **Drafts are per device.** Unsent text lives in `localStorage`, keyed by
  session, like the saved scroll position.
- No mockups: existing surfaces keep their appearance.
