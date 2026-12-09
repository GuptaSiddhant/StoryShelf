import { contentHostSuffix } from "@storyshelf/core/config";
import { createUrlBuilder } from "@storyshelf/core/urls";
import { getStore } from "../store.ts";
import type { Crumb } from "../ui/breadcrumbs.tsx";
import { breadcrumbs, type NavConfig } from "./nav.ts";

/** The trail for the page being rendered, resolved against the request's URL builder. */
export function pageCrumbs(nav: NavConfig | undefined): Crumb[] {
  const urls = createUrlBuilder("/", contentHostSuffix(getStore().config));
  return breadcrumbs(nav, urls).flatMap((crumb) =>
    crumb.href === undefined ? [] : [{ label: crumb.label, href: crumb.href }],
  );
}
