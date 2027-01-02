---
"@storyshelf/core": patch
---

Fixed: fill the missing environment fingerprint of an approved feature-branch baseline

A baseline approved from a first capture on a feature branch stored the environment hash but no
fingerprint, so a later environment change against it was not labelled. A capture on the same branch
with the same hash now records the fingerprint. The image, source build and statuses do not change.
