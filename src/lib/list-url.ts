/**
 * Where to go after a row of a list was edited or deleted from that list: the same list with its
 * search, filters and sort kept, plus the notice of `target` (e.g. "/units?saved=updated").
 * From any other page `target` is returned unchanged.
 */
export function stayOnList(
  target: string,
  current: { pathname: string; search: string },
  opts: { dropPage?: boolean } = {},
): string {
  const [path = "", query = ""] = target.split("?");
  if (path !== current.pathname) return target;
  const params = new URLSearchParams(current.search);
  // Old notices go; after a delete the page may no longer exist, so the list restarts at page 1.
  for (const stale of ["saved", "deleted", ...(opts.dropPage ? ["page"] : [])]) {
    params.delete(stale);
  }
  for (const [k, v] of new URLSearchParams(query)) params.set(k, v);
  const out = params.toString();
  return out ? `${path}?${out}` : path;
}
