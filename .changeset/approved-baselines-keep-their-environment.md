---
"@storyshelf/core": patch
"@storyshelf/app": patch
---

Fixed: approving a snapshot no longer keeps the old capture environment on the baseline (#1711).

The baseline now records the approved image's own environment. `BaselineModel.upsert` stores an
omitted `infraHash` or `fingerprint` as unknown instead of keeping the replaced baseline's.
`@storyshelf/core/capture` exports `snapshotEnvironment`.
