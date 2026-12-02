/** Resolve a pagination link while keeping the request on the listing's origin. */
export function resolveNextPageUrl(current: string, href?: string): string | undefined {
  const link = href?.trim().split("#", 1)[0];
  const origin = current.match(/^https?:\/\/[^/?#]+/i)?.[0];
  if (!link || !origin || /[\\\s]/.test(link)) return undefined;

  const currentPath = current.slice(origin.length).split(/[?#]/, 1)[0] || "/";
  let target: string;
  if (/^[a-z][a-z\d+.-]*:/i.test(link) || link.startsWith("//")) {
    target = link.startsWith("//") ? origin.split(":", 1)[0] + ":" + link : link;
  } else if (link.startsWith("?")) {
    target = origin + currentPath + link;
  } else if (link.startsWith("/")) {
    target = origin + link;
  } else {
    target = origin + currentPath.slice(0, currentPath.lastIndexOf("/") + 1) + link;
  }

  const targetOrigin = target.match(/^https?:\/\/[^/?#]+/i)?.[0];
  return targetOrigin === origin && target !== current ? target : undefined;
}
