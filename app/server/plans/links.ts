import { posix } from "node:path";

import type { LinkTarget } from "../../shared/plan.ts";

const FOLDER = "docs/plans";

/** Where a link in `docs/plans/<plan>` leads. Only `https` addresses, plans and headings can be followed. */
export function linkTarget(href: string, plan: string): LinkTarget {
  if (href.startsWith("#")) return { to: "plan", plan, anchor: decoded(href.slice(1)) };
  if (/^https:\/\//i.test(href)) {
    const url = URL.parse(href);
    return url === null ? { to: "nowhere" } : { to: "web", url: url.href, host: url.host };
  }
  // Another scheme, or an address with no scheme at all.
  if (/^[\\/]{2}|^[^/?#]*:/.test(href)) return { to: "nowhere" };

  const [, path = "", anchor] = /^([^?#]*)(?:\?[^#]*)?(?:#(.*))?$/.exec(href) ?? [];
  const target = posix.normalize(posix.join(FOLDER, decoded(path)));
  const [, name] = /^docs\/plans\/([^/\\\p{Cc}]+\.md)$/u.exec(target) ?? [];
  if (name !== undefined) return { to: "plan", plan: name, anchor: anchor === undefined || anchor === "" ? null : decoded(anchor) };
  return { to: "file", name: target.startsWith("../") ? posix.basename(target) : target };
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
