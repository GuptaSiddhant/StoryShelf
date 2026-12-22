---
"@storyshelf/core": patch
"@storyshelf/app": patch
---

Security: CSRF tokens use HMAC-SHA-256 and the credential encryption key is derived with HKDF

Stored credentials written by earlier releases stay readable, under `SHELF_SECRET` and
`SHELF_SECRET_PREVIOUS`, and move to the new key the next time they are written. An earlier release
cannot read a credential written by this one: after a downgrade, enter it again. CSRF tokens issued
before the upgrade stop verifying; reload an open page to get a new one.
