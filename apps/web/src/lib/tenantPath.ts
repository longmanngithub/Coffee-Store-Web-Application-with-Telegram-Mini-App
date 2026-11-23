export function getMerchantSlugFromPathname(pathname: string): string | null {
  const match = /^\/m\/([a-z0-9-]+)(?:\/|$)/i.exec(pathname);
  return match ? match[1]!.toLowerCase() : null;
}

export function getActiveMerchantSlug(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  return getMerchantSlugFromPathname(window.location.pathname);
}

export function buildMerchantPath(path: string, merchantSlug: string | null): string {
  const clean = path.startsWith('/') ? path : `/${path}`;
  if (!merchantSlug) {
    return clean;
  }
  if (clean.startsWith(`/m/${merchantSlug}`) || clean.startsWith('/platform')) {
    return clean;
  }
  return clean === '/' ? `/m/${merchantSlug}` : `/m/${merchantSlug}${clean}`;
}
