import starlight from "@astrojs/starlight";
import mermaid from "astro-mermaid";
import { defineConfig } from "astro/config";
import starlightImageZoom from "starlight-image-zoom";
import starlightLinksValidator from "starlight-links-validator";
import starlightOpenAPI, { openAPISidebarGroups } from "starlight-openapi";
import remarkReadmeSection from "./plugins/remark-readme-section.mjs";
import remarkReferenceLinks from "./plugins/remark-reference-links.mjs";
import { typeDocGroups, typeDocPlugins } from "./typedoc-packages.mjs";

const SITE = "https://storyshelf.js.org";
const REPO = "https://github.com/GuptaSiddhant/StoryShelf";
const OG_IMAGE = `${SITE}/og-image.png`;
const OG_ALT =
  "StoryShelf: self-hosted visual testing and review for Storybook, shown with the build review workspace";

/** A package's page, with its generated TypeScript API nested under it when it has one. */
const packageItem = (slug) => {
  const overview = { label: `@storyshelf/${slug}`, slug: `packages/${slug}` };
  const api = typeDocGroups.get(slug);
  return api
    ? { label: overview.label, collapsed: true, items: [{ ...overview, label: "Overview" }, api] }
    : overview;
};

/** Packages grouped by the adapter slot they fill. */
const packageGroup = (label, slugs) => ({ label, items: slugs.map((slug) => packageItem(slug)) });

export default defineConfig({
  site: SITE,
  base: process.env.BASE_PATH || "/",
  // The API reference used to be a standalone Swagger page at /openapi/.
  redirects: {
    "/openapi": "/api/",
    "/guides/ai-insights": "/ai/",
    "/guides/ai-testing": "/ai/testing/",
    "/packages/runner-playwright": "/packages/runner/",
    "/reference/runner-playwright": "/reference/runner/",
  },
  markdown: { remarkPlugins: [remarkReferenceLinks, remarkReadmeSection] },
  integrations: [
    mermaid({ autoTheme: true }),
    starlight({
      title: "StoryShelf",
      description: "An open-source, self-hosted alternative to Chromatic.",
      logo: {
        light: "./src/assets/brand/storyshelf-logo-purple-white-rounded.svg",
        dark: "./src/assets/brand/storyshelf-logo-white-purple-rounded.svg",
        alt: "",
      },
      components: {
        Footer: "./src/components/overrides/Footer.astro",
        Hero: "./src/components/overrides/Hero.astro",
        SocialIcons: "./src/components/overrides/SocialIcons.astro",
        Sidebar: "./src/components/overrides/Sidebar.astro",
        PageTitle: "./src/components/overrides/PageTitle.astro",
      },
      customCss: ["./src/styles/custom.css"],
      // Adds the Markdown copy of each page to its <head> (see the file).
      routeMiddleware: "./src/routeData.ts",
      editLink: { baseUrl: `${REPO}/edit/main/apps/website/` },
      lastUpdated: true,
      social: [{ label: "GitHub", href: REPO, icon: "github" }],
      // Starlight emits og:title/description/url/type, the sitemap and the SVG
      // favicon itself; these add the raster icon fallbacks (Safari, older
      // browsers, home screens) plus the social image and card type.
      head: [
        { tag: "link", attrs: { rel: "icon", href: "/favicon.ico", sizes: "32x32" } },
        {
          tag: "link",
          attrs: { rel: "icon", type: "image/png", sizes: "16x16", href: "/favicon-16.png" },
        },
        {
          tag: "link",
          attrs: { rel: "icon", type: "image/png", sizes: "32x32", href: "/favicon-32.png" },
        },
        {
          tag: "link",
          attrs: { rel: "apple-touch-icon", sizes: "180x180", href: "/apple-touch-icon.png" },
        },
        { tag: "meta", attrs: { name: "theme-color", content: "#5b3fd6" } },
        // Agent discovery (#1506): the API guide, the OpenAPI document and the Markdown index.
        { tag: "link", attrs: { rel: "service-doc", href: "/guides/api/" } },
        {
          tag: "link",
          attrs: {
            rel: "service-desc",
            href: "/openapi.json",
            type: "application/vnd.oai.openapi+json",
          },
        },
        { tag: "link", attrs: { rel: "alternate", type: "text/markdown", href: "/llms.txt" } },
        {
          // Tables, and code blocks the page's own scripts left without a focus stop, that scroll
          // sideways on narrow screens must be keyboard-focusable.
          tag: "script",
          content:
            "addEventListener('DOMContentLoaded',()=>{for(const t of document.querySelectorAll('.sl-markdown-content table'))t.tabIndex=0;for(const p of document.querySelectorAll('pre'))if(p.scrollWidth>p.clientWidth&&!p.hasAttribute('tabindex'))p.tabIndex=0})",
        },
        { tag: "meta", attrs: { property: "og:image", content: OG_IMAGE } },
        { tag: "meta", attrs: { property: "og:image:width", content: "1200" } },
        { tag: "meta", attrs: { property: "og:image:height", content: "630" } },
        { tag: "meta", attrs: { property: "og:image:alt", content: OG_ALT } },
        { tag: "meta", attrs: { name: "twitter:card", content: "summary_large_image" } },
        { tag: "meta", attrs: { name: "twitter:image", content: OG_IMAGE } },
        { tag: "meta", attrs: { name: "twitter:image:alt", content: OG_ALT } },
      ],
      plugins: [
        starlightImageZoom(),
        starlightOpenAPI([
          {
            base: "api",
            label: "HTTP API",
            // Generated from the app's routes by `prebuild` / `predev` (see package.json).
            schema: "./public/openapi.json",
            // "GET Create a build" style labels instead of repeating the path per method.
            sidebar: { operations: { badges: true, labels: "summary" } },
          },
        ]),
        ...typeDocPlugins,
        // Last, so it validates the pages the other plugins generate too.
        // /api/** is generated by starlight-openapi, which the validator cannot see.
        starlightLinksValidator({
          errorOnRelativeLinks: false,
          // Generated API docs quote emulator URLs (http://localhost:9090) from doc comments.
          errorOnLocalLinks: false,
          exclude: ["/api/**"],
        }),
      ],
      sidebar: [
        {
          label: "Start here",
          items: [
            { label: "Getting started", slug: "guides/getting-started" },
            { label: "Live demo", slug: "guides/demo" },
            { label: "Set up with an AI agent", slug: "guides/ai-agent-setup" },
            { label: "How it works", slug: "concepts/how-it-works" },
            { label: "Common setups", slug: "guides/recipes" },
            { label: "Troubleshooting & FAQ", slug: "guides/troubleshooting" },
            { label: "When the browser changes", slug: "guides/browser-changes" },
            { label: "Upgrading guide", slug: "guides/upgrading" },
            { label: "Upgrading & support", slug: "guides/support" },
            {
              label: "Coming from other tools",
              collapsed: true,
              items: [
                { label: "Compare with Chromatic", slug: "guides/chromatic-comparison" },
                { label: "Migrate from Chromatic", slug: "guides/chromatic-migration" },
                { label: "Migrate from Lost Pixel", slug: "guides/lost-pixel-migration" },
              ],
            },
          ],
        },
        {
          label: "Concepts",
          collapsed: true,
          items: [
            { label: "Projects", slug: "concepts/projects" },
            { label: "Builds & snapshots", slug: "concepts/builds" },
            { label: "Capture & viewports", slug: "concepts/capture" },
            { label: "How Storybook works", slug: "concepts/how-storybook-works" },
            { label: "Affected capture", slug: "concepts/affected-capture" },
            { label: "Baselines & branches", slug: "concepts/baselines" },
            { label: "Labels", slug: "concepts/labels" },
            { label: "Retention & purge", slug: "concepts/retention" },
            { label: "Published Storybook", slug: "concepts/publishing" },
            { label: "Hosting only", slug: "concepts/hosting-only" },
          ],
        },
        {
          label: "Capture & CI",
          collapsed: true,
          items: [
            { label: "CI setup", slug: "guides/ci" },
            { label: "Without git", slug: "guides/without-git" },
            { label: "Modes", slug: "guides/modes" },
            { label: "Interaction testing", slug: "guides/interaction-testing" },
            { label: "Test app pages", slug: "guides/app-pages" },
            { label: "Image engines", slug: "guides/image-engines" },
            { label: "Remote browsers", slug: "guides/remote-browsers" },
          ],
        },
        {
          label: "Review",
          collapsed: true,
          items: [
            { label: "Reviewing changes", slug: "guides/review" },
            { label: "Merge gate", slug: "guides/merge-gate" },
            { label: "Notifications", slug: "guides/notifications" },
            { label: "Install & offline", slug: "guides/installable-app" },
            { label: "Web push", slug: "guides/web-push" },
            { label: "Project settings", slug: "guides/project-settings" },
            { label: "Baseline portability", slug: "guides/portability" },
          ],
        },
        {
          label: "Deploy & operate",
          collapsed: true,
          items: [
            { label: "Overview", slug: "guides/deployment" },
            { label: "Sizing & cost", slug: "guides/sizing" },
            { label: "Docker Compose", slug: "guides/deployment/docker-compose" },
            { label: "Kubernetes", slug: "guides/deployment/kubernetes" },
            { label: "AWS", slug: "guides/deployment/aws" },
            { label: "Azure", slug: "guides/deployment/azure" },
            { label: "GCP", slug: "guides/deployment/gcp" },
            { label: "Cloud assembly", slug: "guides/deployment/cloud" },
            { label: "Migrate a Terraform stack", slug: "guides/deployment/migrate-terraform" },
            { label: "Server configuration", slug: "guides/config" },
            { label: "Configuration reference", slug: "guides/config-reference" },
            { label: "Write your own adapter", slug: "guides/custom-adapters" },
            { label: "Secret rotation", slug: "guides/deployment/secret-rotation" },
            { label: "Observability", slug: "guides/observability" },
          ],
        },
        {
          label: "Access",
          collapsed: true,
          items: [
            { label: "Security & data handling", slug: "guides/security" },
            { label: "Authentication", slug: "guides/auth" },
            { label: "Local accounts", slug: "guides/auth/local" },
            { label: "Social login", slug: "guides/auth/social" },
            { label: "OIDC", slug: "guides/auth/oidc" },
            { label: "SAML", slug: "guides/auth/saml" },
            { label: "Passkeys", slug: "guides/auth/passkeys" },
            { label: "Auth configuration", slug: "guides/auth/configuration" },
            { label: "Roles & tokens", slug: "concepts/roles" },
            { label: "How auth works", slug: "concepts/auth" },
          ],
        },
        {
          label: "AI insights",
          collapsed: true,
          items: [
            { label: "Overview", slug: "ai" },
            { label: "Setup and providers", slug: "ai/setup" },
            { label: "Free AI for testing", slug: "ai/testing" },
            { label: "Build triage", slug: "ai/triage" },
            { label: "Project health", slug: "ai/health" },
            { label: "Privacy and safety", slug: "ai/privacy" },
            { label: "Budget and usage", slug: "ai/budget" },
            {
              label: "Agents & API",
              items: [
                { label: "MCP server", slug: "ai/mcp" },
                { label: "AI API", slug: "ai/api" },
              ],
            },
          ],
        },
        {
          label: "CLI & changelog",
          collapsed: true,
          items: [
            { label: "CLI overview", slug: "guides/cli" },
            { label: "CLI client", slug: "guides/cli/client" },
            { label: "CLI server", slug: "guides/cli/server" },
            { label: "CLI package", slug: "packages/cli" },
            { label: "Changelog", slug: "changelog" },
          ],
        },
        // The HTTP API menu: these two guides, then the generated reference below.
        // Shown on /api/**, /guides/api and /guides/webhooks only (components/overrides/sections.ts).
        {
          label: "Using the API",
          items: [
            { label: "Overview", slug: "guides/api" },
            { label: "Webhooks", slug: "guides/webhooks" },
          ],
        },
        ...openAPISidebarGroups,
        // Its own menu, shown on /packages/** and /reference/** only (components/overrides/Sidebar.astro).
        {
          label: "Packages",
          items: [
            { label: "Overview", slug: "packages" },
            packageGroup("Core", [
              "core",
              "common",
              "app",
              "affected",
              "observability",
              "auth",
              "ai",
              "mcp",
            ]),
            packageGroup("Databases", ["db"]),
            packageGroup("Storage", ["storage"]),
            packageGroup("Capture runners", ["runner"]),
            packageGroup("Storybook", ["storybook-addon"]),
          ],
        },
      ],
    }),
  ],
});
