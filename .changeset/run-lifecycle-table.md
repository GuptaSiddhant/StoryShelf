---
"@storyshelf/core": patch
---

Fixed: a run that ends while it is being superseded keeps its result

A cancel, a superseding build or a new run no longer relabels a run as `cancelled` when it ended in
the meantime. Every status write on `capture_attempts` is now one conditional update, allowed by a
transition table (ADR 0046).
