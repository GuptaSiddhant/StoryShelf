/** A site-admin (System) page or form, as `UrlBuilder.admin*` names it. */
export interface AdminUrls {
  /** A System section (`/admin/<section>`, the overview without one), with an optional query. */
  admin(section?: string, query?: Record<string, string>): string;
  adminInviteNew(): string;
  adminGitConnectionNew(): string;
  adminGitConnectionRemove(connectionId: string): string;
  /** The dialog that decides on a repository link request. */
  adminGitLink(linkId: string, decision: "approve" | "refuse"): string;
  adminGitSettings(): string;
  /** The dialog that moves one per-project git channel to a connection. */
  adminGitChannelMove(channelId: string): string;
  /** The public origin: its edit dialog, the form that clears it and the browser's report. */
  adminPublicOrigin(action: "edit" | "clear" | "report"): string;
  adminCredentialsReencrypt(): string;
}

/** The System area's links under `root`. */
export function adminLinks(root: string): AdminUrls {
  const admin = `${root}/admin`;
  return {
    admin: (section, query) => {
      const page = section === undefined ? admin : `${admin}/${section}`;
      const search = new URLSearchParams(query).toString();
      return search === "" ? page : `${page}?${search}`;
    },
    adminInviteNew: () => `${admin}/invites/new`,
    adminGitConnectionNew: () => `${admin}/git/connections/new`,
    adminGitConnectionRemove: (connectionId) => `${admin}/git/connections/${connectionId}/remove`,
    adminGitLink: (linkId, decision) => `${admin}/git/links/${linkId}/${decision}`,
    adminGitSettings: () => `${admin}/git/settings`,
    adminGitChannelMove: (channelId) => `${admin}/git/channels/${channelId}/move`,
    adminPublicOrigin: (action) => `${admin}/public-origin/${action}`,
    adminCredentialsReencrypt: () => `${admin}/credentials/reencrypt`,
  };
}
