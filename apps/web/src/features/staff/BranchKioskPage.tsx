import { TabletSmartphone } from 'lucide-react';
import { useEffect } from 'react';
import { useParams } from 'react-router';
import { BrandMark } from '../../design-system/BrandMark.js';
import { setExplicitMerchantSlug } from '../../lib/apiClient.js';
import { useI18n } from '../../lib/i18n.js';
import { BranchKioskPunchPanel } from './ops/BranchKioskPunchPanel.js';

export function BranchKioskPage() {
  const { locale, toggleLocale, t } = useI18n();
  const { merchantSlug = null } = useParams<{ merchantSlug?: string }>();

  useEffect(() => {
    setExplicitMerchantSlug(merchantSlug);
  }, [merchantSlug]);

  return (
    <div
      className="min-h-dvh px-4 py-6 sm:px-6"
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
    >
      <div className="mx-auto max-w-2xl space-y-5">
        <header
          className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-3xl border px-5 py-4"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-3">
            <BrandMark storeName="Kampot Coffee" compact />
            <div>
              <div className="flex items-center gap-1.5 text-[0.75rem] font-bold uppercase tracking-wider" style={{ color: 'var(--accent-primary)' }}>
                <TabletSmartphone className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t('ops.kiosk.paired_tablet')}</span>
              </div>
              <h1 className="font-display text-[1.25rem] font-semibold">
                {t('ops.kiosk.standalone_title')}
              </h1>
            </div>
          </div>

          <button
            type="button"
            onClick={toggleLocale}
            className="min-h-[40px] rounded-xl border px-3 text-[0.8125rem] font-semibold cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
          >
            {locale === 'en' ? 'ភាសាខ្មែរ (KM)' : 'English (EN)'}
          </button>
        </header>

        <p className="px-1 text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
          {t('ops.kiosk.standalone_subtitle')}
        </p>

        <section className="surface-card rounded-3xl p-5 sm:p-6">
          <BranchKioskPunchPanel active />
        </section>
      </div>
    </div>
  );
}
