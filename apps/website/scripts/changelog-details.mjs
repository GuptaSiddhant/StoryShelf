// Wraps each release of CHANGELOG.md (`## x.y.z (date)`) in a collapsed <details>.
// The release heading stays a Markdown heading inside <summary>, so Starlight's
// table of contents still lists every version and its anchor is unchanged.

const RELEASE = /^## \S/u;
const FENCE = /^\s*(?:```|~~~)/u;

/** Split Markdown into the intro and one block of lines per `## ` heading (outside code fences). */
function splitReleases(markdown) {
  const intro = [];
  const releases = [];
  let fence = false;
  for (const line of markdown.split("\n")) {
    if (FENCE.test(line)) fence = !fence;
    if (!fence && RELEASE.test(line)) releases.push([line]);
    else (releases.at(-1) ?? intro).push(line);
  }
  return { intro, releases };
}

/** Opens the release a URL fragment points at, including one nested inside it. */
export const OPEN_ON_HASH = `
function openTarget() {
  var id = decodeURIComponent(location.hash.slice(1));
  var el = id ? document.getElementById(id) : null;
  for (var d = el && el.closest("details"); d; d = d.parentElement && d.parentElement.closest("details")) d.open = true;
  if (el) el.scrollIntoView();
}
openTarget();
addEventListener("hashchange", openTarget);
`;

export function collapseReleases(markdown) {
  const { intro, releases } = splitReleases(markdown);
  const blocks = releases.map(([heading, ...body]) =>
    [
      '<details class="changelog-release">',
      "<summary>",
      "",
      heading,
      "",
      "</summary>",
      "",
      ...body,
      "",
      "</details>",
      "",
    ].join("\n"),
  );
  const script = `<script is:inline>${OPEN_ON_HASH}</script>\n`;
  return `${intro.join("\n")}${blocks.join("\n")}\n${script}`;
}
