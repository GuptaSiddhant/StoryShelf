import type { UIConfig } from "@storyshelf/core/config";
import type { FC } from "hono/jsx";
import { DocumentLayout, type RenderedContent } from "../shell/document.tsx";
import { InlineScript } from "../shell/inline-script.tsx";
import { getStore } from "../store.ts";
import {
  Alert,
  Button,
  Card,
  Field,
  LiveStatus,
  Meta,
  PageHeader,
  VStack,
  Form,
} from "../ui/components.tsx";
import { passkeyLoginScript } from "./passkey-ceremony.ts";

/** One engine login widget (descriptor-driven). */
export interface EngineMethodLink {
  kind: "password" | "oauth" | "passkey" | "sso";
  id: string;
  label: string;
  url: string;
}

/** Form state for the sign-in page (engine widgets and error message). */
export interface LoginPageState {
  error?: string;
  /** Engine login widgets (descriptor-driven). */
  engineMethods?: EngineMethodLink[];
  /** Pre-filled email for the password form (e.g. after failed login). */
  email?: string;
  /** The same-site page to land on after signing in; the home page when absent. */
  returnTo?: string;
  /**
   * The engine refused the address this page was opened at (#1431): `configuredOrigin` is the one
   * it accepts, when known. Shown instead of `error`, as text: never a link.
   */
  wrongAddress?: { configuredOrigin: string | undefined };
}

/** Resolve auth UI text with defaults. */
function authUi(): NonNullable<UIConfig["auth"]> {
  try {
    return getStore().ui.auth ?? {};
  } catch {
    return {};
  }
}

function ssoLabel(template: string | undefined, label: string): string {
  const raw = template ?? "Sign in with {label}";
  return raw.includes("{label}") ? raw.replaceAll("{label}", label) : `${raw} ${label}`;
}

/** Why the sign-in was refused: the wrong address names the configured origin, anything else is `error`. */
const LoginError: FC<{ state: LoginPageState }> = ({ state }) => {
  if (state.wrongAddress) {
    const origin = state.wrongAddress.configuredOrigin;
    return (
      <Alert tone="warning" title="This is not the address the server is configured for">
        {origin === undefined ? (
          <>Open the server at its configured address, </>
        ) : (
          <>
            This server is configured for <code>{origin}</code>. Open it there,{" "}
          </>
        )}
        or change <code>SHELF_PUBLIC_BASE_URL</code> to the address you use and restart it.
      </Alert>
    );
  }
  return state.error ? (
    <Alert tone="danger" title="Could not sign in">
      {state.error}
    </Alert>
  ) : null;
};

/** The email and password form, shown only when the engine offers a password method. */
const PasswordLogin: FC<{ state: LoginPageState; ui: ReturnType<typeof authUi> }> = ({
  state,
  ui,
}) => {
  if (!state.engineMethods?.some((method) => method.kind === "password")) return null;
  const passwordLabel = ui.passwordLabel ?? "Password";
  const submitLabel = ui.submitLabel ?? "Sign in";
  return (
    <Form method="post" action="/auth/engine/login" novalidate>
      {state.returnTo && state.returnTo !== "/" ? (
        <input type="hidden" name="return_to" value={state.returnTo} />
      ) : null}
      <VStack>
        <Field
          label="Email"
          name="email"
          type="email"
          required
          value={state.email}
          autocomplete="email"
        />
        <Field
          label={passwordLabel}
          name="password"
          type="password"
          required
          autocomplete="current-password"
          placeholder={ui.passwordPlaceholder}
        />
        <Button variant="primary" type="submit">
          {submitLabel}
        </Button>
      </VStack>
    </Form>
  );
};

/** Sign-in page with engine login widgets. */
// oxlint-disable-next-line eslint/max-lines-per-function -- page composes a few sections, still one concern
export function renderLoginPage(state: LoginPageState = {}): RenderedContent {
  const ui = authUi();
  const title = ui.title ?? "Sign in";
  const subtitle = ui.subtitle;
  return (
    <DocumentLayout title={title} layout="bare">
      <Card>
        <VStack gap="lg">
          <PageHeader title={title} description={subtitle} />

          <LoginError state={state} />

          <PasswordLogin state={state} ui={ui} />

          {state.engineMethods
            ?.filter((method) => method.kind === "oauth" || method.kind === "sso")
            .map(
              // oxlint-disable-next-line typescript/promise-function-async -- JSX map is sync
              (provider) => (
                <Button variant="secondary" href={provider.url} key={provider.id}>
                  {ssoLabel(ui.ssoLabelTemplate, provider.label)}
                </Button>
              ),
            )}

          {state.engineMethods?.some((method) => method.kind === "passkey") ? (
            <>
              <VStack>
                <Meta center>or</Meta>
                <Button
                  variant="secondary"
                  type="button"
                  data-passkey-login="true"
                  data-return-to={state.returnTo ?? "/"}
                >
                  Sign in with a passkey
                </Button>
                <LiveStatus hook="passkey-login-status" />
              </VStack>
              <InlineScript source={passkeyLoginScript()} />
            </>
          ) : null}

          {ui.publicLink ? (
            <Button variant="secondary" href={ui.publicLink.href}>
              {ui.publicLink.label}
            </Button>
          ) : null}

          {ui.helpText ? (
            <p class="login__help">
              <Meta>{ui.helpText}</Meta>
            </p>
          ) : null}

          {ui.footerText ? (
            <p class="login__footer">
              <Meta>{ui.footerText}</Meta>
            </p>
          ) : null}
        </VStack>
      </Card>
    </DocumentLayout>
  );
}
