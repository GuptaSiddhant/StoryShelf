import type { Project } from "@storyshelf/core/schema";
import type { Token } from "@storyshelf/core/schema";
import type { ProjectRole } from "@storyshelf/core/types";
import { csrfField } from "../shell/csrf-field.tsx";
import {
  Alert,
  Button,
  Card,
  CodeBlock,
  DialogLink,
  Meta,
  RelativeTime,
  SectionTitle,
  SummaryList,
  VStack,
  statusLabel,
  type SummaryItem,
} from "../ui/components.tsx";
import { FormDialog } from "./dialog-form.tsx";
import { uploadCommand } from "./get-started.tsx";
import type { SettingsMember } from "./settings-members.tsx";
import { CREATE_TOKEN_DIALOG } from "./token-forms.tsx";

/**
 * A token row for the settings page: no hash, plus the role it acts with (null when denied;
 * "unrestricted" when the instance has no auth adapter, where any project token may do anything).
 */
export type TokenSummary = Omit<Token, "hash"> & { role: ProjectRole | "unrestricted" | null };

/** A token unused for this many days is flagged as stale. */
const STALE_DAYS = 90;
const DAY_MS = 86_400_000;

/** Whether the token was last used (or, never used, created) more than 90 days before `now`. */
export function tokenIsStale(token: Pick<Token, "createdAt" | "lastUsedAt">, now: Date): boolean {
  const since = new Date(token.lastUsedAt ?? token.createdAt).getTime();
  return now.getTime() - since > STALE_DAYS * DAY_MS;
}

/** Who made a token: the member's name, else a neutral label (an ownerless token has no known creator). */
function creatorOf(token: Pick<Token, "userId">, members: readonly SettingsMember[]): string {
  if (!token.userId) {
    return "Unknown creator";
  }
  return members.find((member) => member.userId === token.userId)?.name ?? "Another user";
}

/** The role a token acts with, as words. */
function roleLabel(role: TokenSummary["role"]): string {
  if (role === "unrestricted") {
    return "Unrestricted (no sign-in configured)";
  }
  return role ? statusLabel(role) : "No access";
}

/** Creator, role, age and last use of one token; timestamps are `RelativeTime` (exact on focus). */
function tokenDetails(token: TokenSummary, members: readonly SettingsMember[]): unknown {
  return (
    <>
      By {creatorOf(token, members)} · {roleLabel(token.role)} · Created{" "}
      <RelativeTime value={token.createdAt} /> ·{" "}
      {token.lastUsedAt ? (
        <>
          Last used <RelativeTime value={token.lastUsedAt} />
        </>
      ) : (
        "Never used"
      )}
    </>
  );
}

type Rendered = ReturnType<typeof Card>;

function tokenItems(
  project: Project,
  tokens: TokenSummary[],
  isAdmin: boolean,
  members: readonly SettingsMember[],
  now: Date,
): SummaryItem[] {
  return tokens.map((token) => {
    const action = `/projects/${project.slug}/settings/tokens/${token.id}/delete`;
    return {
      id: token.id,
      name: token.name,
      ...(tokenIsStale(token, now)
        ? { state: { label: `Not used in ${STALE_DAYS} days`, tone: "warning" as const } }
        : {}),
      details: tokenDetails(token, members),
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
            origin,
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
  tokens: TokenSummary[],
  isAdmin: boolean,
  members: readonly SettingsMember[],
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
          items={tokenItems(project, tokens, isAdmin, members, new Date())}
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
