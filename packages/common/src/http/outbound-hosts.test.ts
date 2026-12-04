import { describe, expect, it } from "vitest";
import { isMetadataHost, matchesOutboundHost, parseOutboundHost } from "./outbound-hosts.ts";

describe("parseOutboundHost", () => {
  it.each([
    ["gitlab.internal.example", { host: "gitlab.internal.example" }],
    ["GitLab.Internal.Example", { host: "gitlab.internal.example" }],
    ["  gitlab.internal  ", { host: "gitlab.internal" }],
    ["gitlab.internal:8443", { host: "gitlab.internal", port: 8443 }],
    ["host.docker.internal:8929", { host: "host.docker.internal", port: 8929 }],
    ["localhost", { host: "localhost" }],
    ["10.0.0.5", { host: "10.0.0.5" }],
    ["10.0.0.5:80", { host: "10.0.0.5", port: 80 }],
    ["fd00::5", { host: "fd00::5" }],
    ["[fd00::5]", { host: "fd00::5" }],
    ["[fd00::5]:443", { host: "fd00::5", port: 443 }],
    ["[fd00:0:0:0:0:0:0:5]:8443", { host: "fd00::5", port: 8443 }],
    ["FD00:0000::0005", { host: "fd00::5" }],
  ])("accepts %s", (raw, entry) => {
    expect(parseOutboundHost(raw)).toEqual({ ok: true, entry });
  });

  it.each([
    ["", "is empty"],
    ["https://gitlab.internal", "has a scheme"],
    ["user:pass@gitlab.internal", "username or password"],
    ["*.internal.example", "wildcard"],
    ["gitlab.*", "wildcard"],
    ["10.0.0.0/8", "CIDR range"],
    ["fd00::/8", "CIDR range"],
    ["gitlab.internal/api", "path"],
    ["gitlab.internal?x=1", "path"],
    ["git lab", "path"],
    ["gitlab.internal:0", "port"],
    ["gitlab.internal:65536", "port"],
    ["gitlab.internal:http", "port"],
    ["gitlab.internal:", "port"],
    ["a:b:c", "not a host name"],
    ["-bad.example", "not a host name"],
    ["under_score.example", "not a host name"],
    ["[not-ip]:80", "not a host name"],
    ["gitlab..internal", "not a host name"],
  ])("refuses %j", (raw, problem) => {
    const parsed = parseOutboundHost(raw);
    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? "" : parsed.problem).toContain(problem);
  });

  it.each([
    "169.254.169.254",
    "169.254.169.254:80",
    "fd00:ec2::254",
    "[fd00:ec2::254]:80",
    "metadata.google.internal",
    "Metadata.Google.Internal:80",
  ])("refuses the metadata host %s even though it parses", (raw) => {
    expect(parseOutboundHost(raw)).toEqual({
      ok: false,
      problem: "is a cloud metadata address, which is never allowed",
    });
  });

  it("never repeats the entry in its problem", () => {
    const parsed = parseOutboundHost("https://secret-host.example/path");
    expect(parsed.ok ? "" : parsed.problem).not.toContain("secret-host");
  });
});

describe("isMetadataHost", () => {
  it.each([
    "169.254.169.254",
    "169.254.170.2",
    "::ffff:169.254.169.254",
    "fd00:ec2::254",
    "[fd00:ec2::254]",
    "100.100.100.200",
    "metadata.google.internal",
    "metadata.google.internal.",
    "metadata.goog",
  ])("is true for %s", (host) => {
    expect(isMetadataHost(host)).toBe(true);
  });

  it.each(["10.0.0.5", "fd00::5", "gitlab.internal", "8.8.8.8", "google.internal"])(
    "is false for %s",
    (host) => {
      expect(isMetadataHost(host)).toBe(false);
    },
  );
});

describe("matchesOutboundHost", () => {
  const entries = [
    { host: "any.example" },
    { host: "one.example", port: 8443 },
    { host: "fd00::5" },
  ];

  it("matches a host on any port, or only its listed port", () => {
    expect(matchesOutboundHost(entries, new URL("https://ANY.example:9000/x"))).toBe(true);
    expect(matchesOutboundHost(entries, new URL("https://one.example:8443/x"))).toBe(true);
    expect(matchesOutboundHost(entries, new URL("https://one.example/x"))).toBe(false);
    expect(matchesOutboundHost(entries, new URL("http://[fd00::5]/x"))).toBe(true);
    expect(matchesOutboundHost(entries, new URL("https://sub.any.example/x"))).toBe(false);
  });

  it("uses the scheme's default port when the URL names none", () => {
    const https = [{ host: "a.example", port: 443 }];
    expect(matchesOutboundHost(https, new URL("https://a.example/"))).toBe(true);
    expect(matchesOutboundHost(https, new URL("http://a.example/"))).toBe(false);
    expect(
      matchesOutboundHost([{ host: "a.example", port: 80 }], new URL("http://a.example/")),
    ).toBe(true);
  });
});
