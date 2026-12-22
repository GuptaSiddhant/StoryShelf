import type { ShelfDefaults } from "@storyshelf/core/models";
import { createUrlBuilder } from "@storyshelf/core/urls";
import type { HtmlEscapedString } from "hono/utils/html";
import { csrfField } from "../shell/csrf-field.tsx";
import type { RenderedContent } from "../shell/document.tsx";
import {
  Alert,
  Button,
  Card,
  Field,
  Form,
  FormActions,
  Meta,
  SectionTitle,
  SelectField,
  TextareaField,
  VStack,
} from "../ui/components.tsx";
import { renderAdminPage } from "./admin-layout.tsx";
import {
  DEFAULT_FIELDS,
  describeDefault,
  type DefaultField,
  formText,
} from "./shelf-defaults-view.ts";

const urls = createUrlBuilder("/");

/** What the Defaults tab renders: the stored defaults, the form as typed, and the drift counts. */
export interface AdminDefaultsData {
  defaults: ShelfDefaults;
  /** The form values as typed (a refused save shows them again); defaults to the stored ones. */
  values?: Record<string, string> | undefined;
  /** How many existing projects differ from each set default. */
  counts: Partial<Record<keyof ShelfDefaults, number>>;
  /** The server captures: testing-only fields are shown only then. */
  testing: boolean;
  /** Keys that only a testing deployment uses. */
  testingOnly: ReadonlySet<string>;
  /** A refused save: the reason, naming the key. */
  error?: string | undefined;
}

const BOOLEAN_OPTIONS = [
  { value: "", label: "Not set" },
  { value: "true", label: "On" },
  { value: "false", label: "Off" },
];

/** The drift sentence of one field, as plain text. */
function driftText(field: DefaultField, data: AdminDefaultsData): string {
  const count = data.counts[field.key];
  if (count === undefined) {
    return "Not set: the database default applies to new projects.";
  }
  const stored = `Now ${describeDefault(field, data.defaults[field.key])}.`;
  const drift =
    count === 0
      ? "No existing project differs."
      : `${count} existing project${count === 1 ? "" : "s"} differ${count === 1 ? "s" : ""}.`;
  return `${stored} ${drift}`;
}

function DefaultInput(props: {
  field: DefaultField;
  data: AdminDefaultsData;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { field, data } = props;
  const value = data.values?.[field.key] ?? formText(field, data.defaults[field.key]);
  const hint = `${field.hint} ${driftText(field, data)}`.trim();
  if (field.kind === "boolean") {
    return (
      <SelectField
        label={field.label}
        name={field.key}
        value={value}
        options={BOOLEAN_OPTIONS}
        hint={hint}
      />
    );
  }
  if (field.kind === "number") {
    return (
      <Field
        label={field.label}
        name={field.key}
        type="number"
        step="any"
        value={value}
        placeholder="Not set"
        hint={hint}
      />
    );
  }
  return (
    <TextareaField
      label={field.label}
      name={field.key}
      rows={3}
      value={value}
      placeholder="Not set"
      hint={hint}
    />
  );
}

/** System → Defaults: the settings a new project copies, with how many projects differ (ADR 0055). */
export function renderAdminDefaultsPage(data: AdminDefaultsData): RenderedContent {
  const fields = DEFAULT_FIELDS.filter((field) => data.testing || !data.testingOnly.has(field.key));
  return renderAdminPage(
    "defaults",
    <VStack gap="lg">
      {data.error ? <Alert tone="danger">{data.error}</Alert> : null}
      <Card>
        <SectionTitle>Defaults for new projects</SectionTitle>
        <Meta>
          A new project copies these when it is created. Changing one later does not touch existing
          projects. Leave a field empty, or set it to Not set, to use the database default.
          {data.testing ? "" : " Capture settings are hidden while testing is off."}
        </Meta>
        <Form
          method="post"
          action={urls.admin("defaults")}
          hx-post={urls.admin("defaults")}
          hx-target="body"
          hx-swap="outerHTML"
        >
          {csrfField()}
          <VStack gap="md">
            {fields.map((field) => (
              <DefaultInput field={field} data={data} />
            ))}
          </VStack>
          <FormActions>
            <Button variant="primary" type="submit">
              Save defaults
            </Button>
          </FormActions>
        </Form>
      </Card>
    </VStack>,
    { description: "Settings new projects start with. Visible to site admins only." },
  );
}
