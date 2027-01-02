/* oxlint-disable typescript/no-unnecessary-condition, typescript/no-unnecessary-boolean-literal-compare -- removed in the next commit (#1226) */
import type { ShelfDefaults } from "@storyshelf/core/models";
import type { Project } from "@storyshelf/core/schema";
import {
  Alert,
  Card,
  DialogLink,
  Meta,
  SectionTitle,
  SummaryList,
  VStack,
  type SummaryItem,
} from "../ui/components.tsx";
import { FormDialog } from "./dialog-form.tsx";
import { EDIT_REVIEW_DIALOG } from "./project-forms.tsx";
import type { SettingsFormState } from "./settings-general.tsx";
import { differsNote } from "./shelf-defaults-view.ts";

function reviewItems(
  project: Project,
  isAdmin: boolean,
  defaults: ShelfDefaults | undefined,
): SummaryItem[] {
  const on = project.reviewEnabled !== false;
  const approvals = project.reviewApprovals ?? 1;
  const note = `${differsNote(project, "reviewEnabled", defaults)}${differsNote(project, "reviewApprovals", defaults)}`;
  return [
    {
      id: "review",
      name: "Review",
      state: on ? { label: "On", tone: "success" } : { label: "Off", tone: "neutral" },
      details: `${
        on
          ? `${approvals} approval${approvals === 1 ? "" : "s"} required when screenshots are not captured`
          : "Builds are accepted without a verdict"
      }.${note}`,
      actions: isAdmin ? (
        <DialogLink
          dialogId={EDIT_REVIEW_DIALOG}
          href={`/projects/${project.slug}/settings/review/edit`}
          variant="secondary"
          size="sm"
        >
          Edit
        </DialogLink>
      ) : undefined,
    },
  ];
}

/** Review section: the review switch and the approvals a build needs, as a summary. */
export function renderSettingsReview(
  project: Project,
  formState: SettingsFormState | undefined,
  isAdmin: boolean,
  defaults?: ShelfDefaults,
): unknown {
  return (
    <VStack gap="lg">
      {formState?.globalError ? <Alert tone="danger">{formState.globalError}</Alert> : null}
      <Card>
        <SectionTitle>Review</SectionTitle>
        <Meta>
          Comments on builds and stories, and a build-level verdict from approvers and admins. The
          default branch is never held for review.
        </Meta>
        <SummaryList
          label="Review"
          items={reviewItems(project, isAdmin, defaults)}
          emptyTitle="No review"
        />
      </Card>
      {isAdmin ? (
        <FormDialog
          id={EDIT_REVIEW_DIALOG}
          title="Edit review"
          submitLabel="Save review settings"
        />
      ) : null}
    </VStack>
  );
}
