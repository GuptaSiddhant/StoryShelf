---
title: When the browser changes
description: Why a new browser version moves pixels, how to see that the capture environment changed, and how to re-baseline a project after an upgrade.
---

A new StoryShelf image, or a new `playwright-core`, usually brings a new Chromium. The same story can then render a few pixels differently with no code change: anti-aliasing, font hinting, scrollbars and gradients all move between browser builds. This page says what StoryShelf does about it today, how to tell it happened, and what to do for one project.

:::note
Keeping a copy of the previous image after a migration ([ADR 0038](https://github.com/GuptaSiddhant/StoryShelf/blob/main/docs/adr/0038-environment-migration-and-review.md)) is accepted but not built yet. Until it is, nothing keeps the previous image once the cleanup that follows from build retention removes it. This page describes only what happens now.
:::

## What StoryShelf does today

Every capture records a **fingerprint** of the environment that rendered it: the engine, the browser build, the platform, the device scale factor and a digest of the installed fonts (for a remote browser the browser reports these itself). The baseline keeps the fingerprint of the capture it came from. When a new capture's fingerprint differs from its baseline's in any of those components, that is an **environment change**:

- **On the default branch** the snapshot is an **environment migration**. The baseline is rewritten with the new screenshot and fingerprint, and nobody has to approve anything. StoryShelf still compares the old and new images and records the difference, but the result never holds the build back. If the images cannot be compared (the old file is missing, for example), the snapshot says so and shows no figures. In the API its status is `unchanged` and its `envChange` says what changed, so read both.
- **On any other branch** the snapshot is still diffed against its baseline. A difference is `changed` and needs review as usual, with a note that it may come from the environment.

A component a capture did not report is unknown, not changed. A viewport size change always diffs, because it comes from story parameters.

The default branch only migrates the stories a build actually **captured**. With [affected capture](/concepts/affected-capture/) on (the default), a build renders only the stories your change touches, so after an upgrade most baselines stay in the old environment until each story is captured again. Until then, feature branches that compare against those stories see environment noise.

Two things this means in practice:

- A real regression that lands on the default branch in the same build as the browser change is accepted with it. The comparison shows it, but nothing asks for a review. Upgrade the browser in its own commit, and look at the largest differences of the build that migrated.
- The upgrade can look loud on feature branches, not on the default branch. That is where people re-approve many snapshots.

## See that it happened

Open a build. When any snapshot has a baseline from a different environment, the review page shows a notice above the grid:

- On a default-branch build the notice is **Environment migrated**. It says how many of the build's snapshots moved their baselines, which components changed (for example "the browser version changed (130.0 → 131.0)"), and how many differ from the previous image, are within tolerance or were not compared. It links the snapshots that differ most.
- On a feature-branch build the notice is **Environment mismatch**. It says how many snapshots were compared against a baseline from a different environment and names the same components.

The git status and the pull request comment of a feature-branch build name the mismatch too, for example "Review closed: no visual changes; environment mismatch in 12 snapshots".

Each affected snapshot repeats this above its viewer, with the old and new values. A migrated snapshot is labelled **Environment migrated**, never "Unchanged". If a component could not be compared, the notice says the environment is partly unknown and that nothing migrated because of it.

The builds list counts the environment migrations of each build. Site admins also see a notice under **System** that lists the projects that migrated in the last 14 days. Both count captured snapshots only, so a count never means that a whole project moved.

A feature-branch build is the usual place to notice it: dozens of unrelated stories show tiny diffs at once, and the notice names the browser version.

## Re-baseline one project

Do this once per project after an upgrade that changed the browser.

1. **Confirm the cause.** Open a recent build and read the **Environment migrated** or **Environment mismatch** notice. If it does not appear, the diffs are not an environment change: see [Troubleshooting](/guides/troubleshooting/#diffs-and-baselines).
2. **Capture every story on the default branch.** Run one full upload from the default branch so every baseline migrates in one build, instead of one story at a time as changes touch them:

   ```sh
   npx storyshelf upload --full
   ```

   `--full` renders every story (see [Affected capture](/concepts/affected-capture/)); `SHELF_FULL=1` does the same for a pipeline. The build is accepted without review, and its notice says how many snapshots migrated and which differ most.

3. **Refresh open feature branches.** Builds captured before the migration compare against the old baselines. When a build shows the stale-baseline banner, use **Re-diff against current baselines**: it compares the stored screenshots with the baseline that applies now, without rendering again. Otherwise push a new commit, or use **Retry capture** in the build's menu. Stories that only differed because of the browser come out `unchanged`. A branch that already **accepted** baselines in the old environment keeps comparing against them, because a branch baseline wins over the default branch; accept those snapshots once more on the branch, or merge the branch.
4. **Review what is left.** A diff that remains after steps 2 and 3 is not explained by the browser. Treat it as a real change.

To keep the surprise small, pin the browser: set the `playwright-core` version in the runner and use the matching image tag, so a change is something you choose and not something a rebuild brings. For a remote browser, pin the provider's browser version where the preset has one (see [Remote browsers](/guides/remote-browsers/)).

If the pixel differences are small noise rather than a clean one-time move, `pixel_threshold` and `max_diff_ratio` in project settings tolerate them. That also hides small real changes, so prefer steps 1 to 4.

## Block the check on a mismatch

By default a mismatch is a warning: the pixels are compared and the result counts as usual. A project that wants every merge compared in one environment can turn on **Settings → Capture & tests → Environment mismatch → Block the check on a mismatch** (project admins; `strictEnvironment` on `PATCH /api/v1/projects/:slug`).

- The `testing` check of a feature-branch build then fails while any of its snapshots is known to come from a different environment than its baseline. It fails when no pixel changed and when the changes are approved, and its text says "Blocked: environment mismatch", so it does not read as a pixel change.
- Default-branch builds always migrate and are never blocked. A component that was not measured is unknown and never blocks.
- A failed capture, play function or test, and a rejected change, fail the check in either mode.
- Only the git status is affected. The build itself stays approved, and [`storyshelf upload --wait`](/guides/cli/client/#gating-ci-with---wait) exits `0` for it.
- Saving the setting updates the check of the newest build of each feature branch, so turning it off unblocks open pull requests.

**An upgrade that changes the browser blocks every open pull request of such a project.** To clear it:

1. Upload the default branch with `--full` (step 2 above), so all its baselines move.
2. On each blocked build, use **Re-diff** in the notice. It compares the stored screenshots and the environments again, without rendering.
3. Snapshots somebody already approved or rejected keep their comparison. Use **Retry capture** in the build's menu, or push a commit.

Approving does not clear the block on that build. It does save the approved image as the branch's baseline, so the next capture of the branch compares with an image from the same environment.

If that is too much for one upgrade, turn the setting off, migrate, and turn it on again.

## How loud is it

One measurement, to set expectations. On 2026-11-20 we rendered every story of StoryShelf's own Storybook (244 stories, 1280 × 720, full page, animations off) with the Chromium that came with Playwright 1.62 (151.0.7922.34) and with the one in Playwright 1.63 (157.0.8103.78), on the same Linux host and fonts, and compared the pairs with pixelmatch (threshold 0.1).

- **21 of 244 stories (9%) differed.** None changed size, and none failed to render.
- The differences were small: at most 60 pixels in a story, about 0.007% of the page. Most were 20 pixels.
- A control run of the older Chromium against itself gave 0 differences, so the 21 come from the browser and not from timing.

With the default `max_diff_ratio` (0.01, one percent of the pixels) all of these would pass as unchanged, and the environment change itself is recorded either way. A project with `max_diff_ratio` set to 0 or close to it would see all 21. This used our own capture settings, not a StoryShelf capture, so treat the counts as an estimate. Your Storybook will differ: text-heavy or gradient-heavy stories move more. This is one pair of versions on one host, not a promise.

## See also

- [Baselines & branches](/concepts/baselines/): how a baseline is chosen.
- [Capture](/concepts/capture/): the fingerprint and its components.
- [Troubleshooting](/guides/troubleshooting/#diffs-and-baselines): other causes of tiny diffs.
- [Baseline portability](/guides/portability/): export baselines before an upgrade if you want a restorable copy.
