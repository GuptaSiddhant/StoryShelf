// oxlint-disable typescript/promise-function-async -- story factories return Hono JSX
import type { Meta } from "@storybook/html-vite";
import { jsxStory } from "../../.storybook/render.tsx";
import { VStack } from "./components.tsx";
import { StatTile } from "./stat-tile.tsx";

const meta: Meta = { title: "UI/StatTile" };
export default meta;

export const Tones = jsxStory(() => (
  <VStack>
    <StatTile
      title="Server"
      status={{ label: "Ok", tone: "success" }}
      stat={{ label: "Up", value: "3d" }}
      href="/admin/server"
      linkLabel="Open Server"
    />
    <StatTile
      title="Git"
      status={{ label: "Needs a move", tone: "warning" }}
      stat={{ label: "Channels to move", value: 2 }}
      href="/admin/git"
      linkLabel="Open Git"
    />
    <StatTile
      title="Capture"
      stat={{ label: "Builds at once", value: null }}
      href="/admin/capture"
      linkLabel="Open Capture"
    />
  </VStack>
));
