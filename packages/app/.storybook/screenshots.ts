import { baselineShot, currentShot, designShot, diffShot } from "./assets/screens.ts";

/** The fixed screenshots standing in for a snapshot's image, diff and baseline URLs. */
const SCREENSHOTS: Record<string, string> = {
  image: currentShot,
  diff: diffShot,
  baseline: baselineShot,
};

/**
 * Point every `/api/v1` image of rendered HTML at a fixed screenshot, since the API is not served
 * in Storybook: a snapshot's image, diff or baseline its own picture, any other (a design render)
 * the design one. Page and JSX stories both use it, so no story requests the API.
 */
export function withFixedScreenshots(html: string): string {
  return html
    .replaceAll(
      /(?<attribute>src|<image href)="\/api\/v1\/[^"]*\/(?<kind>image|diff|baseline)"/gu,
      (_match, attribute: string, kind: string) =>
        `${attribute}="${SCREENSHOTS[kind] ?? currentShot}"`,
    )
    .replaceAll(/src="\/api\/v1\/[^"]*"/gu, `src="${designShot}"`);
}
