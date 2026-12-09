/** The library's component list: one card per title, from the catalog, with snapshots layered on. */
import { contentHostSuffix } from "@storyshelf/core/config";
import type { Build, Project } from "@storyshelf/core/schema";
import { createUrlBuilder } from "@storyshelf/core/urls";
import type { HtmlEscapedString } from "hono/utils/html";
import { getStore } from "../store.ts";
import {
  Badge,
  Button,
  Card,
  CardSection,
  HStack,
  Meta,
  SectionTitle,
  VStack,
} from "../ui/components.tsx";
import { css } from "../ui/css.ts";
import { anchorIds, type LibraryGroup } from "./library-model.ts";
import { SnapshotCards, type SnapshotLayer } from "./library-snapshots.tsx";

const anchorTarget = css`
  /* library-anchor */
  scroll-margin-top: calc(var(--topbar-height) + var(--space-4));
`;

type Rendered = HtmlEscapedString | Promise<HtmlEscapedString>;

/** The component cards of a build; `layer` is present only with `testing` and captured snapshots. */
export function LibraryGrid(props: {
  groups: LibraryGroup[];
  project: Project;
  build: Build;
  layer: SnapshotLayer | null;
}): Rendered {
  const ids = anchorIds(props.groups);
  return (
    <VStack>
      {props.groups.map((group): Rendered => (
        <LibraryCard
          key={group.title}
          id={ids.get(group.title)}
          group={group}
          project={props.project}
          build={props.build}
          layer={props.layer}
        />
      ))}
    </VStack>
  );
}

function LibraryCard(props: {
  id: string | undefined;
  group: LibraryGroup;
  project: Project;
  build: Build;
  layer: SnapshotLayer | null;
}): Rendered {
  const { group, project, build, layer } = props;
  const href = componentHref(project, group);
  return (
    <div id={props.id} class={anchorTarget}>
      <Card
        padded={false}
        data-filter-item
        data-filter-text={`${group.title} ${group.stories.map((story) => story.name).join(" ")}`}
      >
        <CardSection divider>
          <SectionTitle>{href ? <a href={href}>{group.title}</a> : group.title}</SectionTitle>
          <HStack>
            {group.tags.map((tag) => (
              <Badge key={tag} tone="neutral">
                {tag}
              </Badge>
            ))}
            <Meta as="span">
              {group.stories.length} {group.stories.length === 1 ? "story" : "stories"}
            </Meta>
            <DocsLink group={group} project={project} build={build} />
          </HStack>
        </CardSection>
        <CardBody group={group} project={project} build={build} layer={layer} href={href} />
      </Card>
    </div>
  );
}

function CardBody(props: {
  group: LibraryGroup;
  project: Project;
  build: Build;
  layer: SnapshotLayer | null;
  href: string | undefined;
}): Rendered {
  const { group, project, build, layer, href } = props;
  const captured = layer ? group.stories.flatMap((story) => layer.byStory.get(story.id) ?? []) : [];
  const plain = group.stories.filter((story) => !layer?.byStory.has(story.id));
  return (
    <CardSection>
      <VStack>
        {layer && captured.length > 0 ? (
          <SnapshotCards
            snapshots={captured}
            project={project}
            buildId={build.id}
            layer={layer}
            componentHref={href}
          />
        ) : null}
        {plain.length > 0 ? <StoryLinks stories={plain} project={project} build={build} /> : null}
      </VStack>
    </CardSection>
  );
}

/** Component page of a group (its story file), when the index names one. */
export function componentHref(project: Project, group: LibraryGroup): string | undefined {
  return group.importPath
    ? createUrlBuilder("/", contentHostSuffix(getStore().config)).component(
        project.slug,
        group.importPath,
      )
    : undefined;
}

function DocsLink(props: { group: LibraryGroup; project: Project; build: Build }): Rendered | null {
  const docs = props.group.docs[0];
  if (!docs) {
    return null;
  }
  return (
    <Button
      variant="ghost"
      size="sm"
      icon="book"
      href={`/projects/${props.project.slug}/storybook/build/${props.build.id}/?storyId=${encodeURIComponent(docs.id)}&viewMode=docs`}
      target="_blank"
      rel="noopener"
    >
      Docs
    </Button>
  );
}

/** Links into the published Storybook, one per story, for stories without a snapshot. */
function StoryLinks(props: {
  stories: LibraryGroup["stories"];
  project: Project;
  build: Build;
}): Rendered {
  const base = createUrlBuilder("/", contentHostSuffix(getStore().config)).storybookBuild(
    props.project.slug,
    props.build.id,
  );
  return (
    <HStack>
      {props.stories.map((story): Rendered => (
        <span key={story.id} data-filter-item data-filter-text={`${story.title} ${story.name}`}>
          <Button
            variant="ghost"
            size="sm"
            icon="external-link"
            href={`${base}/?storyId=${encodeURIComponent(story.id)}`}
            target="_blank"
            rel="noopener"
          >
            {story.name}
          </Button>
        </span>
      ))}
    </HStack>
  );
}
