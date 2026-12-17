import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { KHMER_PHRASE_MAP, translateTextToKhmer, UI_DICTIONARIES } from '@coffee/shared';
import { I18nProvider, useI18n } from '../src/lib/i18n.js';

function SampleBilingualApp() {
  const { locale, toggleLocale, t } = useI18n();
  return (
    <div>
      <button type="button" onClick={toggleLocale}>
        {locale === 'en' ? 'KH' : 'EN'}
      </button>
      <h1>{t('staff.audit.title')}</h1>
      <p>Active Credentials Registry</p>
      <p>Showing 12 of 48 events</p>
      <p>Load more (5 events left)</p>
      <input
        aria-label="Search audit logs"
        placeholder="Find branch…"
        title="Pin workspace to active branch"
      />
      <code>STRIPE_SECRET_KEY</code>
      <span data-no-translate="true">Owner</span>
    </div>
  );
}

describe('System-wide Khmer i18n coverage & React-safe DOM translator', () => {
  afterEach(() => {
    window.localStorage.clear();
    document.documentElement.lang = 'en';
  });

  it('has complete Khmer translations for every UI_DICTIONARIES key and >1,800 curated phrase entries', () => {
    const enKeys = Object.keys(UI_DICTIONARIES.en);
    const missing = enKeys.filter((k) => !UI_DICTIONARIES.kh[k]?.trim());
    expect(missing).toEqual([]);
    expect(Object.keys(KHMER_PHRASE_MAP).length).toBeGreaterThan(1800);
  });

  it('translates static phrases and dynamic templates to Khmer while skipping code, emails, URLs, and env keys', () => {
    expect(translateTextToKhmer('System Audit Logs')).toBe('កំណត់ត្រាសកម្មភាពប្រព័ន្ធ');
    expect(translateTextToKhmer('Integrations & Secrets Vault')).toBe(
      'ការភ្ជាប់ប្រព័ន្ធ និងឃ្លាំងសោសម្ងាត់'
    );
    expect(translateTextToKhmer('Save & Apply Live')).toBe('រក្សាទុក និងអនុវត្តភ្លាមៗ');
    expect(translateTextToKhmer('Showing 12 of 48 events')).toBe('បង្ហាញ 12 នៃ 48 ព្រឹត្តិការណ៍');
    expect(translateTextToKhmer('Load more (5 events left)')).toBe(
      'ផ្ទុកបន្ថែម (នៅសល់ 5 ព្រឹត្តិការណ៍)'
    );
    expect(translateTextToKhmer('2/7 ACTIVE')).toBe('សកម្ម 2/7');
    expect(translateTextToKhmer('SOURCE: VAULT')).toBe('ប្រភព៖ ឃ្លាំងសម្ងាត់ (VAULT)');
    expect(translateTextToKhmer('Configure Stripe Sandbox')).toBe(
      'កំណត់រចនាសម្ព័ន្ធ Stripe Sandbox'
    );
    expect(translateTextToKhmer('Continue to Payment · $4.50')).toBe('បន្តទៅការទូទាត់ · $4.50');

    // Technical identifiers & emails must remain untouched
    expect(translateTextToKhmer('STRIPE_SECRET_KEY')).toBe('STRIPE_SECRET_KEY');
    expect(translateTextToKhmer('admin@coffee.local')).toBe('admin@coffee.local');
    expect(translateTextToKhmer('https://kampot-coffee.vercel.app')).toBe(
      'https://kampot-coffee.vercel.app'
    );
    expect(translateTextToKhmer('KC-1042')).toBe('KC-1042');
    expect(translateTextToKhmer('integration.secret.revealed')).toBe('integration.secret.revealed');
  });

  it('translates live DOM text and attributes when toggled to KH and restores English losslessly when toggled back to EN', async () => {
    render(
      <I18nProvider>
        <SampleBilingualApp />
      </I18nProvider>
    );

    expect(screen.getByRole('heading')).toHaveTextContent('System Audit Logs');
    expect(screen.getByText('Active Credentials Registry')).toBeInTheDocument();

    // Switch to Khmer
    fireEvent.click(screen.getByRole('button', { name: 'KH' }));

    await waitFor(() => {
      expect(document.documentElement.lang).toBe('kh');
      expect(screen.getByRole('heading')).toHaveTextContent('កំណត់ត្រាសកម្មភាពប្រព័ន្ធ');
      expect(screen.getByText('បញ្ជីព័ត៌មានសម្ងាត់ដែលកំពុងប្រើ')).toBeInTheDocument();
      expect(screen.getByText('បង្ហាញ 12 នៃ 48 ព្រឹត្តិការណ៍')).toBeInTheDocument();
      expect(screen.getByText('ផ្ទុកបន្ថែម (នៅសល់ 5 ព្រឹត្តិការណ៍)')).toBeInTheDocument();
    });

    const input = screen.getByPlaceholderText('ស្វែងរកសាខា…');
    expect(input).toHaveAttribute('title', 'ចាក់សោផ្ទាំងការងារទៅសាខាបច្ចុប្បន្ន');

    // Skipped elements remain untouched
    expect(screen.getByText('STRIPE_SECRET_KEY')).toBeInTheDocument();
    expect(screen.getByText('Owner')).toBeInTheDocument();

    // Switch back to English — lossless restoration
    fireEvent.click(screen.getByRole('button', { name: 'EN' }));

    await waitFor(() => {
      expect(document.documentElement.lang).toBe('en');
      expect(screen.getByRole('heading')).toHaveTextContent('System Audit Logs');
      expect(screen.getByText('Active Credentials Registry')).toBeInTheDocument();
      expect(screen.getByText('Showing 12 of 48 events')).toBeInTheDocument();
      expect(screen.getByPlaceholderText('Find branch…')).toBeInTheDocument();
    });
  });
});
