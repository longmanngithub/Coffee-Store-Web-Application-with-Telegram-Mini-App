import { Clock, TabletSmartphone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { BrandMark } from '../../design-system/BrandMark.js';
import { PageTransition } from '../../design-system/MotionPrimitives.js';
import { useToast } from '../../design-system/ToastContext.js';
import { setExplicitMerchantSlug } from '../../lib/apiClient.js';
import { useI18n } from '../../lib/i18n.js';
import { BranchKioskPunchPanel } from './ops/BranchKioskPunchPanel.js';
import { PAIRED_KIOSK_STORAGE_KEY } from './ops/SchedulesTab.js';

function consumeInitialPairParam(): string | null {
  if (typeof window === 'undefined') return null;
  const url = new URL(window.location.href);
  let raw = '';
  let fromHash = false;
  if (url.hash && url.hash.includes('pair=')) {
    const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
    raw = hashParams.get('pair')?.trim() ?? '';
    fromHash = Boolean(raw);
    hashParams.delete('pair');
    const nextHash = hashParams.toString();
    url.hash = nextHash ? `#${nextHash}` : '';
  }
  if (!raw) {
    raw = url.searchParams.get('pair')?.trim() ?? '';
  }
  if (!raw) return null;
  try {
    window.localStorage.setItem(PAIRED_KIOSK_STORAGE_KEY, raw);
  } catch {
    // ignore storage quota errors
  }
  if (!fromHash) {
    url.searchParams.delete('pair');
  }
  const nextUrl = `${url.pathname}${url.search ? url.search : ''}${url.hash}`;
  window.history.replaceState({}, '', nextUrl);
  return raw;
}

function useIctClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const timeText = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Phnom_Penh',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true
  }).format(now);
  const dateText = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Phnom_Penh',
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  }).format(now);
  return { timeText, dateText };
}

export function BranchKioskPage() {
  const { locale, toggleLocale, t } = useI18n();
  const { showToast } = useToast();
  const { merchantSlug = null } = useParams<{ merchantSlug?: string }>();
  const { timeText, dateText } = useIctClock();
  const [autoPairedToken] = useState<string | null>(() => consumeInitialPairParam());

  useEffect(() => {
    setExplicitMerchantSlug(merchantSlug);
  }, [merchantSlug]);

  useEffect(() => {
    if (autoPairedToken) {
      showToast('Branch kiosk paired automatically from setup link.');
    }
  }, [autoPairedToken, showToast]);

  return (
    <div
      className="min-h-dvh px-4 py-6 sm:px-8 sm:py-8"
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
    >
      <PageTransition className="mx-auto max-w-4xl">
        <div
          className="surface-card overflow-hidden rounded-[28px] border shadow-sm"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <header
            className="flex flex-wrap items-center justify-between gap-4 border-b px-6 py-5"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
          >
            <div className="flex items-center gap-3.5">
              <BrandMark storeName="Kampot Coffee" compact />
              <div>
                <div
                  className="flex items-center gap-1.5 text-[0.75rem] font-bold uppercase tracking-wider"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  <TabletSmartphone className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t('ops.kiosk.paired_tablet')}</span>
                </div>
                <h1 className="font-display text-[1.375rem] font-bold tracking-tight">
                  {t('ops.kiosk.standalone_title')}
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-4">
              <div className="text-right">
                <div className="flex items-center justify-end gap-1.5 font-mono-ticket text-[1.375rem] font-extrabold tabular-nums leading-none">
                  <Clock className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                  <span>{timeText}</span>
                </div>
                <div className="mt-1 text-[0.75rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
                  {dateText} (ICT)
                </div>
              </div>

              <button
                type="button"
                onClick={toggleLocale}
                className="min-h-[42px] rounded-full border px-3.5 text-[0.8125rem] font-semibold transition-colors cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
              >
                {locale === 'en' ? 'ភាសាខ្មែរ (KH)' : 'English (EN)'}
              </button>
            </div>
          </header>

          <div className="p-5 sm:p-7">
            <BranchKioskPunchPanel active />
          </div>
        </div>
      </PageTransition>
    </div>
  );
}
