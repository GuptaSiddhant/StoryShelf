/** The capture-attempt pages (class `testing`): the list, one attempt and its plain-text log. */
import { CaptureAttemptModel, CaptureLogModel } from "@storyshelf/core/models";
import type { Build, Project } from "@storyshelf/core/schema";
import type { Context } from "hono";
import type { ShelfRouter } from "../app-types.ts";
import { parseLogFilter, plainTextLog } from "../pages/build-attempt-model.ts";
import { renderAttemptPage } from "../pages/build-attempt.tsx";
import { renderAttemptsPage } from "../pages/build-attempts.tsx";
import { getStore } from "../store.ts";
import { VIEW_ROLES, buildForProject } from "./builds.handlers.ts";
import { notFound, resolveAuthorizedProject } from "./helpers.ts";

const BASE = "/projects/:slug/builds/:buildId/attempts";

/** The project (viewer or better) and the build scoped to it. */
async function scoped(c: Context): Promise<{ project: Project; build: Build }> {
  const project = await resolveAuthorizedProject(c, c.req.param("slug") ?? "", ...VIEW_ROLES);
  return { project, build: await buildForProject(project.id, c.req.param("buildId") ?? "") };
}

/** The largest value of the 32-bit `attempt_no` column. */
const MAX_ATTEMPT_NO = 2_147_483_647;

/** The attempt number in the path, or a 404 when it is not a positive whole number. */
function attemptNoOf(c: Context): number {
  const text = c.req.param("attemptNo") ?? "";
  const attemptNo = /^[1-9]\d*$/u.test(text) ? Number(text) : 0;
  return attemptNo > 0 && attemptNo <= MAX_ATTEMPT_NO ? attemptNo : notFound("Attempt not found");
}

/** Register the attempt list, attempt and `log.txt` pages. */
export function registerAttemptPages(app: ShelfRouter): void {
  app.get(BASE, async (c) => {
    const { project, build } = await scoped(c);
    return c.html(await renderAttemptsPage(project, build));
  });

  app.get(`${BASE}/:attemptNo`, async (c) => {
    const { project, build } = await scoped(c);
    const html = await renderAttemptPage(
      project,
      build,
      attemptNoOf(c),
      parseLogFilter(c.req.query("level")),
    );
    return html ? c.html(html) : c.notFound();
  });

  app.get(`${BASE}/:attemptNo/log.txt`, async (c) => {
    const { build } = await scoped(c);
    const { db } = getStore();
    const attempt = await new CaptureAttemptModel(db).getByNo(build.id, attemptNoOf(c));
    if (!attempt) {
      return c.notFound();
    }
    const lines = await new CaptureLogModel(db).listByAttempt(attempt.id);
    return c.body(plainTextLog(attempt, lines), 200, {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "private, no-cache",
    });
  });
}
