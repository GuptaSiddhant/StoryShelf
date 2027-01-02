---
"@storyshelf/core": patch
---

Internal: gate `capture_attempts` status writes with a transition table

Each status write is now one conditional update (ADR 0046).
