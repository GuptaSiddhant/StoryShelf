import type { ShelfRouter } from "../app-types.ts";
import {
  redirectToLabelBuild,
  redirectToLatestBuild,
  redirectToShortLink,
  serveBuildStorybook,
  serveShortLink,
} from "./storybook.handlers.ts";

/** Register the published Storybook resolver and static-asset routes. */
export function registerStorybook(app: ShelfRouter): void {
  app.get("/_", (c) => c.redirect("/", 302));
  app.get("/_/", (c) => c.redirect("/", 302));

  app.get("/projects/:slug/storybook", async (c) => await redirectToLatestBuild(c));

  // Short link canonical is /_/:id/ with trailing slash (so relative ./sb-manager/... resolves).
  app.get("/_/:id", (c) => redirectToShortLink(c));
  app.get("/_/:id/*", async (c) => await serveShortLink(c));

  app.get("/projects/:slug/storybook/build/:buildId/*", async (c) => await serveBuildStorybook(c));
  app.get("/projects/:slug/storybook/:key/*", async (c) => await redirectToLabelBuild(c));
}
