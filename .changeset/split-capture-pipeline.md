---
"@storyshelf/core": patch
---

Internal: split the capture pipeline and orchestrator into one-concern modules

`capture/pipeline.ts` is now persist, baseline resolution, baseline promotion, fingerprinting and finalize modules, and `capture/orchestrator.ts` hands its phase pipeline to `capture-phases.ts`. Both files leave the legacy lint exemption, so their size, `no-await-in-loop` and void-expression rules apply. No behavior change: `capture/` keeps its exports.

Schema: none
