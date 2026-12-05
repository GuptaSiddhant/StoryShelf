---
"@storyshelf/app": minor
"@storyshelf/core": minor
"@storyshelf/ai": minor
---

Added: System shows the AI package version and each AI profile's provider and model

The adapters table fills the AI row's Version column from `@storyshelf/ai` (and says "Off: no AI configured" with the installed version when AI is not wired). System → AI usage shows each profile's provider and model, its thinking setting and image setting, read from the configured profiles; a profile with usage that is no longer configured reads "not configured". No key, endpoint or header is read or shown.

Schema: none
