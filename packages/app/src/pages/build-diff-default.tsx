import type { Build, Project } from "@storyshelf/core/schema";
import type { HtmlEscapedString } from "hono/utils/html";
import type { ListedSnapshot } from "../listed-snapshot.ts";
import type { DefaultComparison } from "../routers/baseline-reference.ts";
import { Disclosure, HStack } from "../ui/components.tsx";
import { css } from "../ui/css.ts";
import { snapshotImageUrl } from "./build-diff-model.ts";

const comparisonImage = css`
  /* default-comparison-image */
  max-width: 100%;
`;
export function DefaultComparisonView(props: {
  project: Project;
  build: Build;
  snapshot: ListedSnapshot;
  comparison: DefaultComparison;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { project, build, snapshot, comparison } = props;
  const params = new URLSearchParams({
    reference: "default",
    id: comparison.id,
    version: comparison.version,
  });
  const baseline = `${snapshotImageUrl(project, build, snapshot, "baseline")}?${params}`;
  return (
    <Disclosure
      variant="inline"
      title={`Compare with current default branch (${comparison.branch})`}
    >
      <p>
        This is a secondary comparison. Approval still uses the primary comparison above. Default
        baseline updated {comparison.version}.
      </p>
      <p>
        {comparison.environment === "different"
          ? "Recorded environment fingerprints differ; some components may be unknown and differences may be environmental."
          : comparison.environment === "unknown"
            ? "Capture environment information is unavailable."
            : "Recorded capture environment fingerprints match; some components may be unknown."}
      </p>
      {comparison.available ? (
        <HStack align="start">
          <BaselineImage src={baseline} />
          <figure>
            <figcaption>This build</figcaption>
            <img
              src={snapshotImageUrl(project, build, snapshot, "image")}
              alt="This build's screenshot"
              class={comparisonImage}
            />
          </figure>
        </HStack>
      ) : (
        <p>The current default-branch baseline image is unavailable.</p>
      )}
    </Disclosure>
  );
}

function BaselineImage(props: { src: string }): HtmlEscapedString | Promise<HtmlEscapedString> {
  return (
    <figure>
      <figcaption>Current default-branch baseline</figcaption>
      <img
        src={props.src}
        alt="Current default-branch baseline"
        loading="lazy"
        class={comparisonImage}
      />
    </figure>
  );
}
