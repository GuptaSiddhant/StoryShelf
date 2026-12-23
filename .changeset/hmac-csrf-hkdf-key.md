---
"@storyshelf/core": patch
"@storyshelf/app": patch
---

Security: CSRF tokens use HMAC-SHA-256; HKDF-encrypted credentials can be read

The encryption key derivation can now read HKDF-encrypted values, ahead of switching writes in a
later release. CSRF tokens issued before the upgrade stop verifying; reload an open page to get a
new one.
