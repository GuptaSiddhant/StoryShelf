---
"@storyshelf/core": minor
"@storyshelf/app": minor
"@storyshelf/runner": minor
---

Added: opt-in story switching, `projects.switch_stories` (off by default), renders stories inside one loaded page (#990)

A project that turns `switch_stories` on has its captures render in sessions: the first story of a session is a fresh load, later ones are reached with Storybook's `setCurrentStory`, settled on that story's own events, then 100 ms of network quiet and fonts. Anything uncertain (a failure, a play function, `parameters.storyshelf.isolate`, paused animations or videos, a document that no longer matches the one served) ends the session and the next story loads a fresh page. Only stories that have a baseline switch, and a switched capture is kept only when its bytes equal the baseline's; every other switched story renders again on fresh pages. The operator can veto it for the whole server with `testing.switchStories: false` (`SHELF_SWITCH_STORIES_VETO` reaches a forked capture child). Remote browsers and custom story sources keep loading a fresh page for every story.

ADR 0052's measurement gate passed on a large generated Storybook (a full capture of an unchanged build 22% faster, 680 snapshots byte-identical) and on fixtures 8, 10 and 11. The runner's `render` input gains `switchStories`, `RenderedSnapshot` gains `switched`, story parameters gain `isolate`, and the ignore-region style starts with a marker comment.

Schema: none
