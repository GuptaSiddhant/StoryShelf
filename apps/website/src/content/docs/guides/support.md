---
title: Upgrading and support
description: What every release promises about upgrades, rollbacks, breaking changes and security fixes, which setups are supported, and where to ask for help.
---

## What a release promises

1. **Upgrades happen in place.** Every release upgrades in place from the previous minor, and rolling back one release is supported. The schema changes of a release never break the one before it ([ADR 0053](https://github.com/GuptaSiddhant/StoryShelf/blob/main/docs/adr/0053-migrations-keep-previous-release-working.md)). To skip minors, stop every copy first, then start the new release.
2. **Breaking changes ship only in a minor.** Each appears under **Breaking** in the release notes (the [changelog](/changelog/)). A patch release never breaks anything. There is no 1.0 yet, so a minor can break; read the notes before you upgrade.
3. **Security fixes go to the latest release.** Upgrade before reporting an issue you found on an older release. See the [security policy](https://github.com/GuptaSiddhant/StoryShelf/blob/main/SECURITY.md).
4. **Releases are weekly.**

## Supported at launch

| Area           | Supported                                                | Preview                                 |
| -------------- | -------------------------------------------------------- | --------------------------------------- |
| Database       | SQLite, Postgres                                         | MySQL                                   |
| How you run it | The Docker image, the npm scaffold (`create-storyshelf`) | The Terraform modules (AWS, GCP, Azure) |
| Storybook      | 8.6, 9, 10 and 11                                        |                                         |

A preview works and is documented, but may change between releases and gets fixes after the supported setups.

## Storybook versions

StoryShelf supports Storybook 8.6, 9, 10 and 11. A pull request that changes the code of StoryShelf's packages (not only their Markdown) runs the capture tests against Storybook 10, and every night they run against 8.6, 10 and 11. Storybook 9 isn't tested directly: it uses the same Storybook APIs as 10, so the Storybook 10 runs cover it indirectly.

We stop supporting a Storybook major version when **either** of these holds:

- **Few people still use it.** Its share of weekly `storybook` downloads on npm stays under 5 % for two months in a row.
- **Keeping it blocks a fix or a feature.** For example, a security fix that its dependencies can't take, or a capture feature that needs a newer Storybook API.

When a new Storybook major is released, the oldest major we support is also dropped, so we test at most three versions.

Dropping a version follows the release promise above:

1. One release ahead, the release notes announce it, and `storyshelf upload` prints a warning when it sees that version.
2. The next minor release drops it, listed under **Breaking**.
3. Your version of StoryShelf keeps working with that Storybook. Stay on it until you upgrade Storybook.

No Storybook version is dropped before February 2027.

## Upgrading

1. Read the notes for every release between yours and the latest, looking at **Breaking** first.
2. Back up the database and the storage.
3. Start the new image or run `npm update` in the scaffold, then restart. The server migrates the schema at boot.
4. Run `npx storyshelf doctor` and check the System page.

To roll back one release, start the previous image or version against the same database. Do not roll back further than one release.

## Getting help

- **Question or idea:** open a thread in [GitHub Discussions](https://github.com/GuptaSiddhant/StoryShelf/discussions) (Q&A for questions, Ideas for requests). Try [Troubleshooting & FAQ](/guides/troubleshooting/) first.
- **Bug:** file the [bug form](https://github.com/GuptaSiddhant/StoryShelf/issues/new?template=bug-report.yml). It asks for your version, install path, database and storage, host, `storyshelf doctor` output and logs. Include the `x-request-id` response header of a failing request when you have it.
- **Security vulnerability:** report it privately through the [advisory form](https://github.com/GuptaSiddhant/StoryShelf/security/advisories/new). Do not open a public issue.
