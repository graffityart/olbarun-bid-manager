// Each account must explicitly configure its own advertising domains.
export const AD_SITES: Readonly<Record<string, string>> = Object.freeze({});

export function siteForGroup(group: string): string | null {
  return AD_SITES[group] ?? null;
}

export function normalizeAdHost(value: string): string | null {
  try {
    const url = new URL(value.includes('://') ? value : `https://${value}`);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  } catch { return null; }
}

// Match only a verified destination/display host, never the ad tracking host.
export function matchesAdSite(destination: string, expectedHost: string): boolean {
  const expected = normalizeAdHost(expectedHost);
  return expected !== null && normalizeAdHost(destination) === expected;
}

export function siteForRow(row:{group:string;siteHost?:string|null}):string|null {
 return Object.prototype.hasOwnProperty.call(row,'siteHost')?(row.siteHost?normalizeAdHost(row.siteHost):null):siteForGroup(row.group);
}
