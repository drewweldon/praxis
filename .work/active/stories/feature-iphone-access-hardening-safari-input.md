---
id: feature-iphone-access-hardening-safari-input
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

# Harden the keyboard layout and file picker for iOS Safari

## Brief

Suspected from reading `renderer/remote.ts`; confirm on a device.

- The visible height is updated on `visualViewport` resize only. Safari can also
  scroll the viewport when a field gains focus.
- The upload `<input type="file">` is never attached to the document, so Safari
  may drop its `change` event.
