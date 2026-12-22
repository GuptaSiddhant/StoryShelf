import { JSDOM, VirtualConsole } from "jsdom";

/**
 * The script hono/css opens a fragment (never a whole page) with. It has no nonce and never runs:
 * `shell/swap-scripts.ts` takes the rules out of it before HTMX swaps the fragment in.
 */
const FRAGMENT_CSS =
  /^(?:<script>document\.querySelector\('#storyshelf-css'\)\.textContent\+=[^<]*<\/script>)+/u;

/** The nonce of an answer's script policy, or undefined when it sends none. */
export function policyNonce(response: Response): string | undefined {
  const policy = response.headers.get("content-security-policy") ?? "";
  return /script-src 'nonce-(?<nonce>[^']+)' 'strict-dynamic'/u.exec(policy)?.groups?.["nonce"];
}

/**
 * What the script policy would refuse in a page's HTML: a `<script>` whose first attribute is not
 * the answer's nonce, an `on*=` handler, and a `javascript:` URL. Template contents count too.
 */
export function refusedScripts(html: string, nonce: string | undefined): string[] {
  const own = `<script nonce="${nonce ?? ""}"`;
  const scripts = [...html.replace(FRAGMENT_CSS, "").matchAll(/<script(?=[\s/>])[^>]*>/giu)]
    .map(([tag]) => tag)
    .filter((tag) => nonce === undefined || !tag.startsWith(own));
  return [
    ...scripts,
    ...handlers(new JSDOM(html, { virtualConsole: new VirtualConsole() }).window.document),
  ];
}

function handlers(root: Document | DocumentFragment): string[] {
  const found: string[] = [];
  for (const element of root.querySelectorAll("*")) {
    for (const { name, value } of element.attributes) {
      if (/^(?:data-)?(?:hx-)?on/u.test(name) || /^\s*(?:javascript|js):/iu.test(value)) {
        found.push(`<${element.localName} ${name}="${value}">`);
      }
      // An HTMX trigger filter is evaluated code.
      if (/^(?:data-)?hx-trigger$/u.test(name) && value.includes("[")) {
        found.push(`<${element.localName} ${name}="${value}">`);
      }
    }
    if (element.localName === "template") {
      found.push(...handlers((element as HTMLTemplateElement).content));
    }
  }
  return found;
}
