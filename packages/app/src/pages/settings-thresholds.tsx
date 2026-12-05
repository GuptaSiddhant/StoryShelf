import type { ShelfDefaults } from "@storyshelf/core/models";
import type { Project } from "@storyshelf/core/schema";
import type { HtmlEscapedString } from "hono/utils/html";
import { csrfField } from "../shell/csrf-field.tsx";
import {
  Alert,
  Button,
  Card,
  Field,
  FormActions,
  Meta,
  SectionTitle,
  Form,
} from "../ui/components.tsx";
import type { SettingsFormState } from "./settings-general.tsx";
import { differsNote } from "./shelf-defaults-view.ts";

/** The two threshold inputs: any precision from 0 to 1, both required. */
function ThresholdFields(props: {
  project: Project;
  defaults?: ShelfDefaults | undefined;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { project, defaults } = props;
  return (
    <div class="grid grid--2">
      <Field
        label="Pixel threshold"
        name="pixelThreshold"
        type="number"
        step="any"
        min="0"
        max="1"
        required
        value={String(project.pixelThreshold)}
        hint={`Per-pixel color distance 0–1.${differsNote(project, "pixelThreshold", defaults)}`}
      />
      <Field
        label="Max diff ratio"
        name="maxDiffRatio"
        type="number"
        step="any"
        min="0"
        max="1"
        required
        value={String(project.maxDiffRatio)}
        hint={`Allowed diff ratio 0–1.${differsNote(project, "maxDiffRatio", defaults)}`}
      />
    </div>
  );
}

/** Thresholds section: how different two captures may be before a snapshot counts as changed. */
export function renderSettingsThresholds(
  project: Project,
  formState: SettingsFormState | undefined,
  isAdmin: boolean,
  defaults?: ShelfDefaults,
): unknown {
  const action = `/projects/${project.slug}/settings/thresholds`;
  return (
    <div class="grid">
      {formState?.globalError ? <Alert tone="danger">{formState.globalError}</Alert> : null}
      <Card>
        <SectionTitle>Diff thresholds</SectionTitle>
        <Form method="post" action={action} hx-post={action} hx-target="body" hx-swap="outerHTML">
          {csrfField()}
          <ThresholdFields project={project} defaults={defaults} />
          {isAdmin ? (
            <FormActions>
              <Button variant="primary" type="submit">
                Save thresholds
              </Button>
            </FormActions>
          ) : (
            <Meta>You need admin access to edit settings.</Meta>
          )}
        </Form>
      </Card>
    </div>
  );
}
