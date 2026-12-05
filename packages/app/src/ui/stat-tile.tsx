import type { FC } from "hono/jsx";
import { Button } from "./buttons.tsx";
import { Badge, Stat } from "./feedback.tsx";
import { Card, SectionTitle } from "./layout.tsx";
import { HStack, VStack } from "./stacks.tsx";

type TileTone = "neutral" | "success" | "warning" | "danger" | "info" | "quiet";

/** One area at a glance: a title, an optional status badge, one key number and a link to the area. */
export const StatTile: FC<{
  title: string;
  stat: { label: string; value: string | number | null };
  status?: { label: string; tone: TileTone } | undefined;
  href: string;
  linkLabel: string;
}> = ({ title, stat, status, href, linkLabel }) => (
  <Card>
    <VStack>
      <HStack justify="between">
        <SectionTitle>{title}</SectionTitle>
        {status ? <Badge tone={status.tone}>{status.label}</Badge> : null}
      </HStack>
      <Stat label={stat.label} value={stat.value} />
      <div>
        <Button variant="secondary" size="sm" href={href}>
          {linkLabel}
        </Button>
      </div>
    </VStack>
  </Card>
);
