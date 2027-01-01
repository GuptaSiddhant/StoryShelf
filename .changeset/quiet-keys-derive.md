---
"@storyshelf/core": minor
---

Security: stored credentials are now encrypted with a key derived by HKDF (#1696).

Rows written earlier stay readable, under the current or the previous secret, and move to the new
key the next time they are written. 0.23.0 is the oldest release that can read the new rows: do not
roll back further than 0.23.0.
