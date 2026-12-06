export function fragmentCacheKey(url) {
  const fragment = String(url).split('#').slice(1).join('#');
  let args = {};
  try { args = JSON.parse(decodeURIComponent(fragment)); } catch {
    for (const pair of fragment.split('&')) {
      if (!pair) continue;
      const at = pair.indexOf('=');
      args[decodeURIComponent(at < 0 ? pair : pair.slice(0, at))] = at < 0 ? true : decodeURIComponent(pair.slice(at + 1));
    }
  }
  return typeof args.cacheKey === 'string' && args.cacheKey && args.cacheKey !== 'true'
    ? `#sub-store-cached-custom-${args.cacheKey}` : null;
}

export function forceRefreshUrl(url) {
  const hash = String(url).indexOf('#');
  const base = hash < 0 ? String(url) : String(url).slice(0, hash);
  const fragment = hash < 0 ? '' : String(url).slice(hash + 1);
  if (!fragment) return `${base}#noCache=true`;
  try {
    const parsed = JSON.parse(decodeURIComponent(fragment));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      parsed.noCache = true;
      return `${base}#${encodeURIComponent(JSON.stringify(parsed))}`;
    }
  } catch {}
  const pairs = fragment.split('&');
  const keyOf = pair => { try { return decodeURIComponent(pair.split('=', 1)[0]); } catch { return pair.split('=', 1)[0]; } };
  const cacheIndex = pairs.findIndex(pair => keyOf(pair) === 'cacheKey');
  if (cacheIndex > 0) pairs.unshift(...pairs.splice(cacheIndex, 1));
  const noCacheIndex = pairs.findIndex(pair => keyOf(pair) === 'noCache');
  if (noCacheIndex >= 0) pairs[noCacheIndex] = 'noCache=true'; else pairs.push('noCache=true');
  return `${base}#${pairs.join('&')}`;
}
