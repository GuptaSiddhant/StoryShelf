---
"@storyshelf/core": patch
"@storyshelf/runner": patch
---

Fixed: a story's viewport set through globals is captured at that size

A story that sets `globals.viewport.value`, or a project that sets `initialGlobals.viewport.value`, was captured at the default size, because only `parameters.viewport.defaultViewport` was read (Storybook 11 removed it). The runner now reads both from the preview and the story's own globals win, then the project's, then the parameter.

Schema: none
