import { describe, expect, it } from "vitest";
import { maskUrlForDisplay, redactSecrets, sanitizeErrorText } from "./redact.ts";

describe("redactSecrets", () => {
  it("redacts URL credentials", () => {
    expect(redactSecrets("connect postgres://user:s3cret@host/db")).toBe(
      "connect postgres://[redacted]@host/db",
    );
  });

  it.each([
    ["a slash", "postgres://user:pa/ss@host/db", "postgres://[redacted]@host/db"],
    ["an at sign", "postgres://user:pa@ss@host/db", "postgres://[redacted]@host/db"],
    ["a hash and a question mark", "mysql://user:p#a?ss@host/db", "mysql://[redacted]@host/db"],
    [
      "only digits before a slash",
      "postgres://user:12/ss@host/db",
      "postgres://[redacted]@host/db",
    ],
    ["a slash, in a web URL", "https://user:pa/ss@host/db", "https://[redacted]@host/db"],
    ["no user in front", "redis://:s3cret@host/0", "redis://[redacted]@host/0"],
  ])("redacts a URL password with %s", (_label, text, redacted) => {
    expect(redactSecrets(text)).toBe(redacted);
  });

  it("redacts the credentials of every URL in a text", () => {
    expect(redactSecrets("tried postgres://a:one@h/db then postgres://b:two@h/db")).toBe(
      "tried postgres://[redacted]@h/db then postgres://[redacted]@h/db",
    );
  });

  it.each([
    "at render (http://localhost:6006/node_modules/@scope/pkg/index.js:1:2)",
    "ws://localhost:3000/?user=a@example.com",
    "https://example.com/@scope/file.js",
    "file:///srv/node_modules/@scope/pkg/index.js:10:5",
  ])("leaves a URL without credentials alone: %s", (text) => {
    expect(redactSecrets(text)).toBe(text);
  });

  it("stays fast on a long text that never closes a credential", () => {
    const started = performance.now();
    redactSecrets("x://a:".repeat(5000));
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it.each([
    [
      "a JSON field",
      '{"password":"s3cret","user":"ada"}',
      '{"password":"[redacted]","user":"ada"}',
    ],
    ["an escaped JSON field", String.raw`{\"private_token\":\"s3cret\"}`, "[redacted]"],
    ["an Authorization header", "authorization: Basic czNjcmV0", "authorization: Basic [redacted]"],
    [
      "a header object",
      '{"Authorization":"Bearer s3cret"}',
      '{"Authorization":"Bearer [redacted]"}',
    ],
    ["a bearer value alone", "sent Bearer s3cret-s3cret-s3cret", "sent Bearer [redacted]"],
    [
      "an Azure account key",
      "AccountName=a;AccountKey=s3cret==;E=x",
      "AccountName=a;AccountKey=[redacted];E=x",
    ],
    [
      "an Azure SAS",
      "https://a.blob/c?sv=1&sig=s3cret&se=2",
      "https://a.blob/c?sv=1&sig=[redacted]&se=2",
    ],
    [
      "a GCS signature",
      "https://s/o?X-Goog-Signature=s3cret",
      "https://s/o?X-Goog-Signature=[redacted]",
    ],
    ["a token as the userinfo", "https://s3crets3crets3cret@host/x", "https://[redacted]@host/x"],
    ["a webhook secret", "with whsec_s3cret", "with [redacted]"],
    ["a project token", "with shelf_s3crets3crets3crets3cret", "with [redacted]"],
    ["a GitLab deploy token", "with gldt-s3crets3cret", "with [redacted]"],
  ])("redacts %s", (_label, text, redacted) => {
    expect(redactSecrets(text)).toContain(redacted);
    expect(redactSecrets(text)).not.toMatch(/s3cret|czNj/u);
  });

  it.each([
    "bearer token missing",
    "ssh://git@github.com/acme/web",
    "shelf_name is not a setting",
    "glob-pattern matched nothing",
    "global-configuration-file",
    "glob-patterns-here",
    "glossary-entries",
  ])("leaves ordinary text alone: %s", (text) => {
    expect(redactSecrets(text)).toBe(text);
  });

  it.each([
    "glpat",
    "gloas",
    "gldt",
    "glrt",
    "glrtr",
    "glcbt",
    "glptt",
    "glft",
    "glimt",
    "glagent",
    "glsoat",
    "glffct",
    "glwt",
    "glhcat",
    "gljsrt",
  ])("redacts a GitLab %s- token", (prefix) => {
    expect(redactSecrets(`with ${prefix}-aB3_x-9Yz leaked`)).toBe("with [redacted] leaked");
  });

  it("redacts token query params", () => {
    expect(redactSecrets("https://x.test/cb?token=abc123&next=/")).toBe(
      "https://x.test/cb?token=[redacted]&next=/",
    );
  });

  it("redacts key=value assignments", () => {
    expect(redactSecrets('client_secret="hunter2" failed')).toBe(
      'client_secret="[redacted]" failed',
    );
    expect(redactSecrets("token=abc123 leaked")).toBe("token=[redacted] leaked");
  });

  it("redacts provider key prefixes", () => {
    expect(redactSecrets("key AKIAIOSFODNN7EXAMPLE leaked")).toBe("key [redacted] leaked");

    expect(redactSecrets("pat ghp_abcDEF123 leaked")).toBe("pat [redacted] leaked");
    expect(redactSecrets("pat glpat-aB3_x-9Yz leaked")).toBe("pat [redacted] leaked");
  });

  it("redacts a presigned RDS IAM auth token", () => {
    const token =
      "db.example.rds.amazonaws.com:5432/?Action=connect&DBUser=app&X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=abc%2F20261113%2Feu-west-1%2Frds-db%2Faws4_request&X-Amz-Signature=deadbeef01&X-Amz-Security-Token=tok123";
    const out = redactSecrets(`connect failed: ${token}`);
    expect(out).not.toContain("deadbeef01");
    expect(out).not.toContain("tok123");
    expect(out).not.toContain("abc%2F");
  });

  it("redacts an Anthropic API key embedded in an error", () => {
    const text = "401 from the provider for key sk-ant-api03-AbC_d-ef123SECRETSECRET (invalid)";
    const redacted = redactSecrets(text);

    expect(redacted).toBe("401 from the provider for key [redacted] (invalid)");
    expect(redacted).not.toContain("SECRET");
  });

  it("leaves clean text untouched", () => {
    expect(redactSecrets("db down")).toBe("db down");
  });
});

describe("sanitizeErrorText", () => {
  it("redacts before truncating", () => {
    const text = `db down postgres://user:s3cret@host/db ${"x".repeat(100)}`;
    const out = sanitizeErrorText(text, 20);
    expect(out).toHaveLength(20);
    expect(out).not.toContain("s3cret");
  });
});

describe("redactSecrets: app tokens", () => {
  it("scrubs a signed JWT", () => {
    const jwt = "eyJhbGciOiJSUzI1NiJ9.eyJpc3MiOiIxMjM0NTYifQ.c2lnbmF0dXJl";
    expect(redactSecrets(`bad credentials ${jwt}`)).toBe("bad credentials [redacted]");
  });
});

describe("maskUrlForDisplay", () => {
  it("keeps the origin and the last four characters of a long last segment", () => {
    expect(maskUrlForDisplay("https://hooks.slack.com/services/T000/B000/XXXXXXXXXXXXabcd")).toBe(
      "https://hooks.slack.com/…/abcd",
    );
  });

  it("shows no tail for a short last segment", () => {
    expect(maskUrlForDisplay("https://example.com/hooks/ab12")).toBe("https://example.com/…");
  });

  it("shows no tail when the secret is the only path segment", () => {
    expect(maskUrlForDisplay("https://example.com/SECRETSECRETSECRET")).toBe(
      "https://example.com/…",
    );
  });

  it("shows only the origin for a URL with no path", () => {
    expect(maskUrlForDisplay("https://example.com")).toBe("https://example.com");
  });

  it("drops userinfo, query and fragment, and keeps a port", () => {
    const masked = maskUrlForDisplay("https://user:pw@example.com:8443/a/b?token=SECRET#frag");
    expect(masked).toBe("https://example.com:8443/…");
    expect(masked).not.toMatch(/pw|SECRET|frag/u);
  });

  it("never prints the middle of the path", () => {
    expect(
      maskUrlForDisplay("https://h.example/services/T0AAA/B0BBB/SECRETPATHVALUE1234"),
    ).not.toContain("SECRETPATH");
  });

  it("does not echo an unparseable value", () => {
    expect(maskUrlForDisplay("not a url with SECRET")).toBe("[invalid url]");
  });
});
