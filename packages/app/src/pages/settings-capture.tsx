/* oxlint-disable typescript/no-unnecessary-condition, typescript/no-unnecessary-boolean-literal-compare -- removed in the next commit (#1226) */
import { isCaptureTarget, type RunnerTarget } from "@storyshelf/core/adapter/capture-runner";
import { MAX_BROWSERS, parseBrowsers, parseModesAllowlist } from "@storyshelf/core/capture";
import type { ShelfDefaults } from "@storyshelf/core/models";
import type { Project } from "@storyshelf/core/schema";
import { MAX_STORYBOOK_URL_TTL, MIN_STORYBOOK_URL_TTL_OVERRIDE } from "@storyshelf/core/utils";
import type { HtmlEscapedString } from "hono/utils/html";
import { csrfField } from "../shell/csrf-field.tsx";
import {
  Alert,
  Button,
  Card,
  CheckField,
  Field,
  FormActions,
  Meta,
  SectionTitle,
  SelectField,
  TextareaField,
  Form,
  VStack,
} from "../ui/components.tsx";
import { differsNote } from "./shelf-defaults-view.ts";
import { targetChoices, type TargetChoices } from "./target-choices.ts";
type Rendered = HtmlEscapedString | Promise<HtmlEscapedString>;

/** The "Also capture on" checkboxes: every selectable target except the primary. */
export function BrowserExtras(props: {
  primary: string;
  extras: readonly string[];
  disabled: boolean;
  choices: TargetChoices["choices"];
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { primary, extras, disabled, choices } = props;
  return (
    <div id="browser-extras">
      <VStack gap="lg">
        {choices
          .filter((engine) => engine.value !== primary)
          .map((engine) => (
            <CheckField
              key={engine.value}
              label={`Also capture on ${engine.label}`}
              name={`extra_${engine.value}`}
              value={engine.value}
              checked={extras.includes(engine.value) ? true : undefined}
              disabled={disabled}
            />
          ))}
      </VStack>
    </div>
  );
}

/** Primary engine select plus one checkbox per additional engine. */
function BrowserFields(props: {
  slug: string;
  primary: string;
  extras: string[];
  disabled: boolean;
  targets: TargetChoices;
  note: string;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { slug, primary, extras, disabled, targets, note } = props;
  return (
    <>
      <SelectField
        label="Primary browser"
        name="browser"
        value={primary}
        disabled={disabled}
        options={targets.choices}
        hint={`Used for the published preview and to bootstrap other engines.${note}`}
        hx={{
          "hx-get": `/projects/${slug}/settings/capture/extras`,
          "hx-trigger": "change",
          "hx-target": "#browser-extras",
          "hx-swap": "outerHTML",
          "hx-include": "closest form",
        }}
      />
      <BrowserExtras
        primary={primary}
        extras={extras}
        disabled={disabled}
        choices={targets.choices}
      />
      {targets.unavailable.length > 0 ? (
        <Meta>Not selectable on this server: {targets.unavailable.join("; ")}.</Meta>
      ) : null}
    </>
  );
}

/** One mode name per line; empty runs every declared mode. */
function AllowlistField(props: {
  allowlist: string[];
  note: string;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  return (
    <TextareaField
      label="Mode allowlist"
      name="modesAllowlist"
      rows={4}
      value={props.allowlist.join("\n")}
      placeholder="dark&#10;mobile"
      hint={`One mode name per line. Empty runs every mode declared in your stories' parameters.${props.note}`}
    />
  );
}

/** The project's override of the signed Storybook URL lifetime (ADR 0007, decision 5). */
function UrlLifetimeField(props: {
  project: Project;
  disabled: boolean;
  defaults?: ShelfDefaults | undefined;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { project, disabled, defaults } = props;
  return (
    <Field
      label="Signed Storybook URL lifetime (seconds)"
      name="storybookUrlTtlSeconds"
      type="number"
      step="1"
      min={String(MIN_STORYBOOK_URL_TTL_OVERRIDE)}
      max={String(MAX_STORYBOOK_URL_TTL)}
      value={project.storybookUrlTtlSeconds ? String(project.storybookUrlTtlSeconds) : ""}
      placeholder="Derived from the stories"
      disabled={disabled}
      hint={`How long the URL given to a remote browser that cannot reach this server stays valid (${MIN_STORYBOOK_URL_TTL_OVERRIDE} to ${MAX_STORYBOOK_URL_TTL}; the floor is one slice of captures plus a grace, so a render never outlives its URL). Empty derives it from the build's size: at least 2 hours, at most 24.${differsNote(project, "storybookUrlTtlSeconds", defaults)}`}
    />
  );
}

/** The cancel-superseded switch (ADR 0045): its own form, so saving it leaves the browser fields alone. */
function SupersededCard(props: {
  project: Project;
  isAdmin: boolean;
  defaults?: ShelfDefaults | undefined;
}): Rendered {
  const { project, isAdmin, defaults } = props;
  const action = `/projects/${project.slug}/settings/capture/superseded`;
  return (
    <Card>
      <SectionTitle>Superseded builds</SectionTitle>
      <Meta>A newer commit on a branch makes an older build of it unnecessary.</Meta>
      <Form method="post" action={action} hx-post={action} hx-target="body" hx-swap="outerHTML">
        {csrfField()}
        <CheckField
          label="Cancel superseded builds"
          name="cancelSuperseded"
          value="true"
          checked={project.cancelSuperseded !== false}
          disabled={!isAdmin}
          hint={`When a newer commit is pushed to a branch, an older build of it that is still capturing is cancelled. Builds that have finished capturing are never touched.${differsNote(project, "cancelSuperseded", defaults)}`}
        />
        {isAdmin ? (
          <FormActions>
            <Button variant="primary" type="submit">
              Save superseded-build setting
            </Button>
          </FormActions>
        ) : null}
      </Form>
    </Card>
  );
}

/** The environment mismatch policy (ADR 0038): its own form, so no other save can turn it off. */
function EnvironmentCard(props: { project: Project; isAdmin: boolean }): Rendered {
  const { project, isAdmin } = props;
  const action = `/projects/${project.slug}/settings/capture/environment`;
  return (
    <Card>
      <SectionTitle>Environment mismatch</SectionTitle>
      <Meta>
        A feature-branch snapshot can be compared with a baseline from another browser version, font
        set or host. The review always says so.
      </Meta>
      <Form method="post" action={action} hx-post={action} hx-target="body" hx-swap="outerHTML">
        {csrfField()}
        <CheckField
          label="Block the check on a mismatch"
          name="strictEnvironment"
          value="true"
          checked={project.strictEnvironment === true}
          disabled={!isAdmin}
          hint="The testing check of a feature branch fails while a snapshot is known to come from a different environment than its baseline, even when its changes are approved. Default-branch builds are never blocked. After a browser upgrade this blocks open pull requests until the default branch is captured again."
        />
        {isAdmin ? (
          <FormActions>
            <Button variant="primary" type="submit">
              Save environment setting
            </Button>
          </FormActions>
        ) : null}
      </Form>
    </Card>
  );
}

/** The save button for admins, a note for everyone else. */
function SaveChanges(props: { isAdmin: boolean }): HtmlEscapedString | Promise<HtmlEscapedString> {
  return props.isAdmin ? (
    <FormActions>
      <Button variant="primary" type="submit">
        Save changes
      </Button>
    </FormActions>
  ) : (
    <Meta>You need admin access to edit settings.</Meta>
  );
}

/** Capture settings tab: engines to capture on and the mode allowlist. */
export function renderSettingsCapture(
  project: Project,
  isAdmin: boolean,
  formState?: { globalError?: string },
  /** What the runner offers; omitted when it publishes no list. */
  offered?: readonly RunnerTarget[],
  defaults?: ShelfDefaults,
): unknown {
  const browsers = parseBrowsers(project.browsers) ?? [project.browser ?? "chromium"];
  const [primary = "chromium", ...extras] = browsers;
  const targets = targetChoices(
    offered,
    browsers.filter((entry) => isCaptureTarget(entry)),
  );
  const allowlist = parseModesAllowlist(project.modesAllowlist) ?? [];
  const action = `/projects/${project.slug}/settings/capture`;
  return (
    <div class="grid">
      {formState?.globalError ? <Alert tone="danger">{formState.globalError}</Alert> : null}
      <Card>
        <SectionTitle>Browsers</SectionTitle>
        <Meta>
          Every build is captured on each selected target, one after another, with a baseline per
          target. One approval covers a story and mode on all engines; use{" "}
          <em>Only this browser</em> in the review for an engine-specific decision. Up to{" "}
          {MAX_BROWSERS} targets. A newly added target starts from its first build.
        </Meta>
        <Form method="post" action={action} hx-post={action} hx-target="body" hx-swap="outerHTML">
          {csrfField()}
          <BrowserFields
            slug={project.slug}
            primary={primary}
            extras={extras}
            disabled={!isAdmin}
            targets={targets}
            note={differsNote(project, "browsers", defaults)}
          />
          <AllowlistField
            allowlist={allowlist}
            note={differsNote(project, "modesAllowlist", defaults)}
          />
          <UrlLifetimeField project={project} disabled={!isAdmin} defaults={defaults} />
          <SaveChanges isAdmin={isAdmin} />
        </Form>
      </Card>
      <SupersededCard project={project} isAdmin={isAdmin} defaults={defaults} />
      <EnvironmentCard project={project} isAdmin={isAdmin} />
    </div>
  );
}
