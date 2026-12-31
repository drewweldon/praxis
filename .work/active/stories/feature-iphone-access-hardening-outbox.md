---
id: feature-iphone-access-hardening-outbox
kind: story
stage: implementing
tags: [ui]
parent: feature-iphone-access-hardening
depends_on: [feature-iphone-access-hardening-drafts, feature-iphone-access-hardening-resume-reply]
release_binding: null
gate_origin: null
created: 2026-12-31
updated: 2026-12-31
---

# Keep queued and undelivered messages across a reload

## Brief

Two kinds of sent message still live only in page memory: those queued behind a
running reply, and those sent while the connection is down. A reload loses both.
Hold each message on the device until the host echoes its `user_message`.
