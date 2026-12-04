import type { Project } from "@storyshelf/core/schema";
import type { Token } from "@storyshelf/core/schema";
import { csrfField } from "../shell/csrf-field.tsx";
import {
  Alert,
  Button,
  Card,
  CodeBlock,
  DialogLink,
  Meta,
  SectionTitle,
  SummaryList,
  VStack,
  formatAbsolute,
  type SummaryItem,
} from "../ui/components.tsx";
import { FormDialog } from "./dialog-form.tsx";
import { uploadCommand } from "./get-started.tsx";
import { CREATE_TOKEN_DIALOG } from "./token-forms.tsx";

type Rendered = ReturnType<typeof Card>;

function tokenItems(
  project: Project,
  tokens: Omit<Token, "hash">[],
  isAdmin: boolean,
): SummaryItem[] {
  return tokens.map((token) => {
    const action = `/projects/${project.slug}/settings/tokens/${token.id}/delete`;
    return {
      id: token.id,
      name: token.name,
      details: `Created ${formatAbsolute(token.createdAt, "date")} · ${
        token.lastUsedAt ? `Last used ${formatAbsolute(token.lastUsedAt, "date")}` : "Never used"
      }`,
      actions: isAdmin ? (
        <form
          method="post"
          action={action}
          hx-post={action}
          hx-target="body"
          hx-confirm="Delete this token? CI jobs using it will stop working."
        >
          {csrfField()}
          <Button variant="danger-secondary" size="sm" type="submit">
            Revoke
          </Button>
        </form>
      ) : undefined,
    };
  });
}

function TokenSecret(props: { project: Project; secret: string; origin?: string }): Rendered {
  const { project, secret, origin } = props;
  return (
    <Alert tone="success" title="Token created">
      <div id="new-token" tabindex={-1}>
        Copy it now — it is shown once.
        <CodeBlock code={secret} label="Copy token" />
        <Meta>Then upload from CI:</Meta>
        <CodeBlock
          code={uploadCommand({
            slug: project.slug,
            origin: origin,
            token: secret,
          })}
          label="Copy upload command"
        />
      </div>
    </Alert>
  );
}

/** Tokens settings tab: project CLI tokens as a summary; creating one opens a dialog. */
export function renderSettingsTokens(
  project: Project,
  tokens: Omit<Token, "hash">[],
  isAdmin: boolean,
  formState?: { globalError?: string; secret?: string; origin?: string },
): unknown {
  const add = (primary: boolean): unknown =>
    isAdmin ? (
      <DialogLink
        dialogId={CREATE_TOKEN_DIALOG}
        href={`/projects/${project.slug}/settings/tokens/new`}
        variant={primary ? "primary" : "secondary"}
        size={primary ? "md" : "sm"}
        icon="plus"
      >
        Create token
      </DialogLink>
    ) : undefined;
  return (
    <VStack>
      {formState?.secret ? (
        <TokenSecret project={project} secret={formState.secret} origin={formState.origin} />
      ) : null}
      {formState?.globalError ? <Alert tone="danger">{formState.globalError}</Alert> : null}
      <Card>
        <SectionTitle actions={tokens.length > 0 ? add(false) : null}>API tokens</SectionTitle>
        <Meta>Tokens are used by the CLI to upload builds. They are scoped to this project.</Meta>
        <SummaryList
          label="API tokens"
          items={tokenItems(project, tokens, isAdmin)}
          emptyTitle="No tokens yet"
          emptyDescription="Create one for CI."
          add={add(true)}
        />
      </Card>
      {isAdmin ? (
        <FormDialog id={CREATE_TOKEN_DIALOG} title="Create token" submitLabel="Create token" />
      ) : null}
    </VStack>
  );
}
