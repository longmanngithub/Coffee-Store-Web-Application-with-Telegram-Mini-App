import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Sparkles } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { StorefrontCmsSkeleton } from '../../design-system/PageSkeletons.js';
import { api } from '../../lib/apiClient.js';
import { buildMerchantPath } from '../../lib/tenantPath.js';

export function StorefrontCmsPage() {
  const { slug = '', merchantSlug = null } = useParams<{ slug?: string; merchantSlug?: string }>();
  const toTenant = (p: string) => buildMerchantPath(p, merchantSlug);

  const pageQuery = useQuery({
    queryKey: ['storefront-page', merchantSlug ?? 'kampot-coffee', slug],
    queryFn: () => api.storefront.getPage(slug),
    enabled: Boolean(slug),
    retry: false
  });

  if (pageQuery.isLoading) {
    return <StorefrontCmsSkeleton />;
  }

  if (pageQuery.isError || !pageQuery.data?.page) {
    return (
      <div className="space-y-4">
        <Link
          to={toTenant('/')}
          className="inline-flex items-center gap-1.5 text-[0.875rem] font-semibold hover:underline"
          style={{ color: 'var(--text-secondary)' }}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to Menu</span>
        </Link>
        <ErrorBanner
          title="Page unavailable"
          message={
            pageQuery.error instanceof Error
              ? pageQuery.error.message
              : 'This storefront page is not currently published.'
          }
        />
      </div>
    );
  }

  const { page } = pageQuery.data;

  return (
    <article className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-2">
        <Link
          to={toTenant('/')}
          className="inline-flex items-center gap-1.5 text-[0.875rem] font-semibold hover:underline"
          style={{ color: 'var(--text-secondary)' }}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to Menu</span>
        </Link>
        <div
          className="inline-flex items-center gap-1.5 text-[0.75rem] font-bold uppercase tracking-wider"
          style={{ color: 'var(--accent-primary)' }}
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Kampot Coffee</span>
        </div>
        <h1 className="font-display text-[1.875rem] font-extrabold tracking-tight">{page.title}</h1>
        {page.summary ? (
          <p className="text-[1rem]" style={{ color: 'var(--text-secondary)' }}>
            {page.summary}
          </p>
        ) : null}
      </div>

      <div className="space-y-4">
        {page.sections.map((section) => (
          <section
            key={section.id}
            className="surface-card space-y-3 rounded-3xl p-5 sm:p-6"
          >
            {section.imageUrl ? (
              <img
                src={section.imageUrl}
                alt={section.heading}
                className="h-52 w-full rounded-2xl object-cover"
              />
            ) : null}
            <h2 className="text-[1.125rem] font-bold tracking-tight">{section.heading}</h2>
            <p className="whitespace-pre-line text-[0.9375rem] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              {section.body}
            </p>
            {section.ctaLabel && section.ctaHref ? (
              <div>
                <Link
                  to={
                    section.ctaHref.startsWith('/') &&
                    !section.ctaHref.startsWith('//') &&
                    !section.ctaHref.startsWith('/\\')
                      ? toTenant(section.ctaHref)
                      : toTenant('/')
                  }
                  className="inline-flex items-center rounded-full px-4 py-2 text-[0.875rem] font-semibold transition-opacity hover:opacity-90"
                  style={{
                    backgroundColor: 'var(--accent-primary)',
                    color: 'var(--on-accent)'
                  }}
                >
                  {section.ctaLabel}
                </Link>
              </div>
            ) : null}
          </section>
        ))}
      </div>
    </article>
  );
}
