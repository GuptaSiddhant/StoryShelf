---
"@storyshelf/app": minor
"@storyshelf/auth": minor
"@storyshelf/core": minor
---

Added: System → People tab lists users, how they sign in and open invites

A site admin sees each user's name, email, role, sign-in methods, last sign-in, disabled state and project count, filtered to disabled or never-signed-in users and paged, plus the invites still open. The Overview gains a People tile. Sign-in now records `last_login_at` on every successful sign-in, not only when the account is created; a refused sign-in writes nothing.
