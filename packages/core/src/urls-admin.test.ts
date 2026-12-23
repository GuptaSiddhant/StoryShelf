import { describe, expect, it } from "vitest";
import { createUrlBuilder } from "./urls.ts";

describe("admin URLs", () => {
  const urls = createUrlBuilder("/");

  it("names each System section, with its query", () => {
    expect(urls.admin()).toBe("/admin");
    expect(urls.admin("git")).toBe("/admin/git");
    expect(urls.admin("storage", { page: "2" })).toBe("/admin/storage?page=2");
    expect(urls.admin("server", { all: "1" })).toBe("/admin/server?all=1");
    expect(urls.admin("people", {})).toBe("/admin/people");
  });

  it("names the forms and dialogs", () => {
    expect(urls.adminInviteNew()).toBe("/admin/invites/new");
    expect(urls.adminGitConnectionNew()).toBe("/admin/git/connections/new");
    expect(urls.adminGitConnectionRemove("c1")).toBe("/admin/git/connections/c1/remove");
    expect(urls.adminGitLink("l1", "approve")).toBe("/admin/git/links/l1/approve");
    expect(urls.adminGitLink("l1", "refuse")).toBe("/admin/git/links/l1/refuse");
    expect(urls.adminGitSettings()).toBe("/admin/git/settings");
    expect(urls.adminGitChannelMove("n1")).toBe("/admin/git/channels/n1/move");
    expect(urls.adminPublicOrigin("edit")).toBe("/admin/public-origin/edit");
    expect(urls.adminPublicOrigin("clear")).toBe("/admin/public-origin/clear");
    expect(urls.adminPublicOrigin("report")).toBe("/admin/public-origin/report");
    expect(urls.adminCredentialsReencrypt()).toBe("/admin/credentials/reencrypt");
  });

  it("keeps the public root in front", () => {
    expect(createUrlBuilder("https://shelf.example.com/base/").admin("jobs")).toBe(
      "https://shelf.example.com/base/admin/jobs",
    );
  });
});
