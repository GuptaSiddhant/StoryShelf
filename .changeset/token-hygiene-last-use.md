---
"@storyshelf/app": minor
"@storyshelf/core": minor
---

Added: project tokens show creator, age, last use and a "Not used in 90 days" badge

The project Tokens tab lists each token's creator, created date, relative last use and flags tokens
unused for 90 days. A token's last use is recorded when it authenticates, at most once an hour.

Schema: none (the nullable `tokens.last_used_at` column already exists in every dialect)
