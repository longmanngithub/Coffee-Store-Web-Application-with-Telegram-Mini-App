export const ACTIVE_MERCHANT_SLUG = 'kampot-coffee';

export function getMerchantSlugFromPathname(pathname: string): string | null {
  const match = /^\/m\/([a-z0-9-]+)(?:\/|$)/i.exec(pathname);
  return match ? match[1]!.toLowerCase() : null;
}

export function getActiveMerchantSlug(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const slug = getMerchantSlugFromPathname(window.location.pathname);
  return slug === ACTIVE_MERCHANT_SLUG ? ACTIVE_MERCHANT_SLUG : null;
}

export function buildMerchantPath(path: string, merchantSlug: string | null): string {
  const clean = path.startsWith('/') ? path : `/${path}`;
  if (!merchantSlug || merchantSlug.toLowerCase() !== ACTIVE_MERCHANT_SLUG) {
    return clean;
  }
  if (clean.startsWith(`/m/${ACTIVE_MERCHANT_SLUG}`)) {
    return clean;
  }
  return clean === '/' ? `/m/${ACTIVE_MERCHANT_SLUG}` : `/m/${ACTIVE_MERCHANT_SLUG}${clean}`;
}
