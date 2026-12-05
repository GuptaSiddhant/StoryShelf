// Shared by markdown-export.mjs (writes the files) and check-llms.mjs (checks them).

/** About four characters to a token: the budgets are in tokens, the checks measure characters. */
export const CHARS_PER_TOKEN = 4;

/**
 * The section bundles written next to `llms-full.txt`. `groups` are sidebar group labels; `pages`
 * are extra page paths; `packages` adds every page of the Packages menu; `covers` is the few words in llms.txt that say what to fetch it for; `exclude` drops pages that would not fit. `budget` is in tokens (`llms-start.txt` has to stay small enough for an
 * agent to read before it starts working).
 */
export const BUNDLES = [
  {
    file: "llms-start.txt",
    title: "StoryShelf: start here",
    about: "Start here, Concepts and the CLI: enough to set StoryShelf up in a repository.",
    covers: "set up a repository: getting started, core concepts, the CLI",
    groups: ["Start here", "Concepts", "CLI & changelog"],
    // Long or specialised pages, still one link away in llms.txt: the budget leaves no room. A new page in these groups can push the bundle over: add it here or shorten something, as check-llms.mjs says.
    exclude: [
      "/guides/chromatic-comparison/",
      "/guides/chromatic-migration/",
      "/guides/lost-pixel-migration/",
      "/concepts/capture/",
      "/concepts/affected-capture/",
      "/concepts/publishing/",
      "/concepts/how-storybook-works/",
      "/concepts/retention/",
      "/concepts/hosting-only/",
      "/concepts/labels/",
      "/guides/support/",
      "/guides/demo/",
      "/guides/upgrading/",
      "/guides/troubleshooting/",
      "/guides/browser-changes/",
    ],
    budget: 20_000,
  },
  {
    file: "llms-deploy.txt",
    title: "StoryShelf: deployment and operations",
    about: "Running a StoryShelf server: deployment, sizing, secrets, observability.",
    covers: "run a server: deployment overview, Docker Compose, sizing, observability",
    groups: ["Deploy & operate"],
    // A one-off migration guide, the three per-cloud pages and the Kubernetes page (inputs, permissions, costs) and a
    // long page for adapter authors, each one link away in llms.txt: the budget leaves no room.
    exclude: [
      "/guides/deployment/migrate-terraform/",
      "/guides/deployment/aws/",
      "/guides/deployment/gcp/",
      "/guides/deployment/azure/",
      "/guides/deployment/kubernetes/",
      "/guides/custom-adapters/",
      // The server configuration guide and the generated key reference have a bundle of their own.
      "/guides/config/",
      "/guides/config-reference/",
    ],
    budget: 25_000,
  },
  {
    file: "llms-config.txt",
    title: "StoryShelf: server configuration",
    about:
      "Configuring a server: storyshelf.server.jsonc, what stays in the environment, and every key with its type and default.",
    covers: "server configuration: the config file, the environment, every key",
    groups: [],
    pages: ["/guides/config/", "/guides/config-reference/"],
    budget: 25_000,
  },
  {
    file: "llms-api.txt",
    title: "StoryShelf: API and MCP",
    about: "The REST API guide, webhooks and the MCP server. The endpoints are in openapi.json.",
    covers: "the REST API, webhooks and the MCP server",
    groups: [],
    pages: ["/guides/api/", "/guides/webhooks/", "/ai/mcp/"],
    budget: 15_000,
  },
  {
    file: "llms-capture.txt",
    title: "StoryShelf: capture and CI",
    about:
      "Capturing stories in CI: CI setup, modes, interaction tests, app pages, image engines, remote browsers and design links.",
    covers: "capture in CI: CI setup, modes, interaction tests, image engines, remote browsers",
    groups: ["Capture & CI"],
    pages: ["/guides/design-links/"],
    budget: 25_000,
  },
  {
    file: "llms-review.txt",
    title: "StoryShelf: review",
    about:
      "Reviewing builds: approvals, the merge gate, notifications, the installable app, web push, project settings and baseline portability.",
    covers: "review: approvals, merge gate, notifications, project settings, baseline portability",
    groups: ["Review"],
    budget: 25_000,
  },
  {
    file: "llms-access.txt",
    title: "StoryShelf: access and security",
    about:
      "Who can do what: security and data handling, authentication (local, social, OIDC, SAML, passkeys), roles and tokens.",
    covers:
      "access: security, sign-in methods (local, social, OIDC, SAML, passkeys), roles and tokens",
    groups: ["Access"],
    budget: 25_000,
  },
  {
    file: "llms-ai.txt",
    title: "StoryShelf: AI insights",
    about:
      "AI insights: setup and providers, build triage, project health, privacy, budget and the AI API.",
    covers: "AI insights: providers, triage, project health, privacy, budget",
    groups: ["AI insights"],
    budget: 25_000,
  },
  {
    file: "llms-packages.txt",
    title: "StoryShelf: packages",
    about:
      "The overview page of every @storyshelf/* package. The generated TypeScript reference is not included.",
    covers: "the @storyshelf/* packages: what each one is for and how to wire it",
    groups: [],
    // Every page under the "Packages" sidebar menu; see `pagesOfBundle`.
    packages: true,
    budget: 25_000,
  },
  {
    file: "llms-cloud.txt",
    title: "StoryShelf: cloud deployment",
    about:
      "Deploying on AWS, Azure, GCP or Kubernetes (module and chart inputs, permissions, costs), migrating a Terraform stack, and backup and restore.",
    covers: "AWS, Azure, GCP and Kubernetes deployment, Terraform migration, backup and restore",
    groups: [],
    pages: [
      "/guides/deployment/aws/",
      "/guides/deployment/azure/",
      "/guides/deployment/gcp/",
      "/guides/deployment/kubernetes/",
      "/guides/deployment/migrate-terraform/",
      "/guides/backup-restore/",
    ],
    budget: 25_000,
  },
  {
    file: "llms-adapters.txt",
    title: "StoryShelf: write your own adapter",
    about: "The guide for adapter authors: the database, storage, auth and runner contracts.",
    covers: "writing a custom adapter (database, storage, auth, runner)",
    groups: [],
    pages: ["/guides/custom-adapters/"],
    budget: 25_000,
  },
  {
    file: "llms-concepts.txt",
    title: "StoryShelf: capture, baselines and publishing in depth",
    about:
      "The long concept pages that llms-start leaves out: capture, affected capture, how Storybook works, publishing, retention, hosting only and labels.",
    covers: "concepts in depth: capture, affected capture, publishing, retention, labels",
    groups: [],
    pages: [
      "/concepts/capture/",
      "/concepts/affected-capture/",
      "/concepts/how-storybook-works/",
      "/concepts/publishing/",
      "/concepts/retention/",
      "/concepts/hosting-only/",
      "/concepts/labels/",
    ],
    budget: 25_000,
  },
  {
    file: "llms-help.txt",
    title: "StoryShelf: troubleshooting, upgrading and migrating",
    about:
      "Troubleshooting and FAQ, upgrading, browser changes, support, the live demo and migrating from Chromatic or Lost Pixel.",
    covers: "troubleshooting, upgrading, browser changes, migrating from Chromatic or Lost Pixel",
    groups: [],
    pages: [
      "/guides/troubleshooting/",
      "/guides/upgrading/",
      "/guides/browser-changes/",
      "/guides/support/",
      "/guides/demo/",
      "/guides/chromatic-comparison/",
      "/guides/chromatic-migration/",
      "/guides/lost-pixel-migration/",
    ],
    budget: 25_000,
  },
];

/** The file that carries every page, and its budget in tokens. */
export const FULL = { file: "llms-full.txt", budget: 250_000 };
