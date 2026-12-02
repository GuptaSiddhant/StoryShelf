---
title: Modes
description: Capture a story under different themes, locales and viewports with Chromatic-compatible `modes` parameters.
---

A **mode** is a named set of Storybook [globals](https://storybook.js.org/docs/essentials/toolbars-and-globals) (theme, locale, backgrounds, …) and an optional viewport. Every story is captured once per mode, and each mode keeps its own baseline and approval.

## Declare modes

Modes live in story parameters, at project, component or story level. Levels stack, so a story captures every mode declared above it. Both parameter keys work and are merged per mode name; `storyshelf` wins over `chromatic` for the same name.

```ts
// .storybook/preview.ts — every story
export default {
  parameters: {
    chromatic: {
      modes: {
        light: { theme: "light" },
        dark: { theme: "dark" },
      },
    },
  },
};

// Button.stories.ts — this component adds a narrow viewport
export default {
  parameters: {
    storyshelf: { modes: { mobile: { viewport: "mobile1", theme: "dark" } } },
  },
};
```

A mode value is:

| Key             | Meaning                                                                                                                                                                     |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `viewport`      | A width in px, a Storybook viewport name (`mobile1`, `tablet`, or one from `parameters.viewport.viewports`), or `{ width, height }`. Omitted: the project's first viewport. |
| `disable: true` | Skip an inherited mode (or viewport of the same name) for this story.                                                                                                       |
| anything else   | A Storybook global, passed on the iframe URL as `globals=…`. Nested objects flatten (`backgrounds: { value: "#fff" }` → `backgrounds.value:!hex(fff)`).                     |

:::note
Storybook only applies globals declared in your `globalTypes` / `initialGlobals`; undeclared ones are ignored. StoryShelf encodes colors, booleans and nested objects for the URL for you (verified on Storybook 8.6, 10 and 11). Keep other string values to letters, digits, spaces, `_` and `-` for portability.
:::

## A story's own viewport

Without a mode, a story is captured at the project's viewports plus the viewport Storybook gives it. StoryShelf reads that viewport from the first of these that is set:

1. the story's `globals.viewport.value`;
2. the project's `initialGlobals.viewport.value` in `.storybook/preview`;
3. `parameters.viewport.defaultViewport` (Storybook 8.6 to 10; Storybook 11 removed it).

```ts
// .storybook/preview.ts — every story, Storybook 9 and later
export default {
  initialGlobals: { viewport: { value: "desktop", isRotated: false } },
};

// Button.stories.ts — this story is captured at mobile1 (320 px wide)
export const Narrow = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
```

The name is looked up in `parameters.viewport.viewports` first, then in Storybook's built-in set (`mobile1`, `mobile2`, `tablet`, `desktop`). A name that matches neither adds no capture.

## Identity

A mode's baseline is keyed by the **slug of its name** (`Dark Desktop` → `dark-desktop`), not its values. Changing what a mode does keeps comparing against the same baseline; renaming it creates a new one, like renaming a story. A mode named like a project viewport (for example `desktop`) replaces that viewport's capture.

## Limits and settings

- At most **8** captures per story (project viewports + default viewport + modes). A story over the cap fails the build before anything renders.
- `modesAllowlist` on the project (a JSON list of mode names) restricts which declared modes run. Unset runs all of them.
- The Playwright runner reads modes from the running preview, so project-level and component-level modes are picked up without any index parameters.

## Multiple browsers

Modes combine with the project's `browsers` list: each story × mode is captured on every listed engine, one engine at a time, and each engine keeps its own baseline. Engines are never compared with each other.
