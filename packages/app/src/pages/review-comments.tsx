/** Build and story comments (ADR 0013, decision 2): the build page card and the story thread. */
import type { BuildSummary } from "@storyshelf/core/models";
import type { Comment, Project } from "@storyshelf/core/schema";
import type { HtmlEscapedString } from "hono/utils/html";
import type { ReviewSectionData } from "../routers/review-section.handlers.ts";
import { csrfField } from "../shell/csrf-field.tsx";
import { Badge, Button, Card, Meta, SectionTitle, VStack } from "../ui/components.tsx";
import { CommentCard, READ_ONLY_LINE, RequestChangeField } from "./build-diff-comments.tsx";
import { CommentBodyField } from "./comment-body-field.tsx";
type Rendered = HtmlEscapedString | Promise<HtmlEscapedString>;

/** Comments on the build as a whole and on its stories, with a form for a build comment. */
export function CommentsCard(props: { data: ReviewSectionData }): Rendered {
  const { data } = props;
  const { project, build, comments, canComment, canTriage, names } = data;
  return (
    <Card>
      <SectionTitle>Comments</SectionTitle>
      {comments.length === 0 ? (
        <Meta>
          No comments yet.
          {canComment ? " Comment on the build here, or on a story from its component page." : ""}
        </Meta>
      ) : null}
      <VStack>
        {comments.map((comment): Rendered => (
          <CommentCard
            key={comment.id}
            project={project}
            build={build}
            comment={comment}
            canTriage={canTriage}
            names={names}
            anchor={
              <Badge tone="neutral">{comment.storyId ? `Story ${comment.storyId}` : "Build"}</Badge>
            }
          />
        ))}
      </VStack>
      {canComment ? (
        <CommentForm project={project} build={build} storyId={undefined} />
      ) : (
        <Meta>{READ_ONLY_LINE}</Meta>
      )}
    </Card>
  );
}

/** The comments of one story in the build a component page shows, with a form to add one. */
export function StoryComments(props: {
  project: Project;
  build: BuildSummary;
  storyId: string;
  comments: readonly Comment[];
  canComment: boolean;
  canTriage: boolean;
  names?: ReadonlyMap<string, string>;
}): Rendered {
  const { project, build, storyId, canComment, canTriage, names } = props;
  const comments = props.comments.filter((comment) => comment.storyId === storyId);
  return (
    <Card id="story-comments">
      <SectionTitle>Comments on this story</SectionTitle>
      <Meta>On build {build.gitSha.slice(0, 7)}.</Meta>
      {comments.length === 0 ? <Meta>No comments on this story yet.</Meta> : null}
      <VStack>
        {comments.map((comment): Rendered => (
          <CommentCard
            key={comment.id}
            project={project}
            build={build}
            comment={comment}
            canTriage={canTriage}
            names={names}
          />
        ))}
      </VStack>
      {canComment ? (
        <CommentForm project={project} build={build} storyId={storyId} />
      ) : (
        <Meta>{READ_ONLY_LINE}</Meta>
      )}
    </Card>
  );
}

function CommentForm(props: {
  project: Project;
  build: BuildSummary;
  storyId: string | undefined;
}): Rendered {
  const { project, build, storyId } = props;
  const url = `/projects/${project.slug}/builds/${build.id}/comments`;
  return (
    <form method="post" action={url} hx-post={url} hx-target="body" class="max-w-prose">
      {csrfField()}
      <VStack>
        {storyId ? <input type="hidden" name="storyId" value={storyId} /> : null}
        <CommentBodyField
          slug={project.slug}
          buildId={build.id}
          kind={storyId ? "story" : "build"}
        />
        <RequestChangeField id={storyId ? "story-request-change" : "build-request-change"} />
        <div>
          <Button variant="primary" type="submit">
            Comment
          </Button>
        </div>
      </VStack>
    </form>
  );
}
