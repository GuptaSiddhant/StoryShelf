import preview from "../.storybook/preview";
import { Button } from "./Button";

const meta = preview.meta({
  title: "Components/Viewport",
  component: Button,
  args: { label: "Viewport", variant: "primary" },
});

// Storybook 9+ sets a story's viewport through `globals`; `mobile1` is 320 px wide.
export const GlobalsMobile = meta.story({
  globals: { viewport: { value: "mobile1", isRotated: false } },
});
