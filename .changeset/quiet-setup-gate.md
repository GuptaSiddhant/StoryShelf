---
"@storyshelf/app": patch
"@storyshelf/common": patch
"@storyshelf/db": patch
---

Security: the setup gate's public answer names failing adapters only

While adapter setup has failed, the 503 lists each failing adapter's `category` and `kind`; the reason is in the server log and on the admin Server page. The Neon HTTP preset reports a failed start the way the other Postgres presets do, and log redaction recognises more forms of URL credentials.
