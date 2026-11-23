import { describe, expect, it } from 'vitest';
import {
  convertUsdCentsToKhrRiel,
  formatKhrRiel,
  formatMoney,
  formatUsdCents,
  resolveLocalizedField,
  translateUi
} from '@coffee/shared';

describe('Domain 1 localization & currency helpers', () => {
  it('translates UI strings in English and Khmer with key fallback', () => {
    expect(translateUi('en', 'nav.menu')).toBe('Menu');
    expect(translateUi('km', 'nav.menu')).toBe('ម៉ឺនុយ');
    expect(translateUi('km', 'checkout.pay_cutluy')).toContain('CutLuy');
    expect(translateUi('km', 'nonexistent.key')).toBe('nonexistent.key');
  });

  it('resolves merchant localized fields with requested locale -> en -> km -> baseValue fallback', () => {
    const translations = {
      en: { name: 'Iced Kampot Pepper Latte' },
      km: { name: 'កាហ្វេទឹកដោះគោម្រេចកំពត' }
    };

    expect(resolveLocalizedField('Fallback Latte', translations, 'km', 'name')).toBe(
      'កាហ្វេទឹកដោះគោម្រេចកំពត'
    );
    expect(resolveLocalizedField('Fallback Latte', translations, 'en', 'name')).toBe(
      'Iced Kampot Pepper Latte'
    );

    const englishOnly = { en: { description: 'Rich espresso and milk.' } };
    expect(resolveLocalizedField('Base Description', englishOnly, 'km', 'description')).toBe(
      'Rich espresso and milk.'
    );

    const fieldMapStyle = { title: { km: 'ចំណងជើង' } };
    expect(resolveLocalizedField('Base Title', fieldMapStyle, 'km', 'title')).toBe('ចំណងជើង');
    expect(resolveLocalizedField('Base Title', null, 'km', 'title')).toBe('Base Title');
  });

  it('converts USD cents to KHR riel rounded to nearest 100 KHR and formats both currencies', () => {
    // $4.50 -> 450 cents * 4100 / 100 = 18,450 -> rounds to 18,500 ៛
    expect(convertUsdCentsToKhrRiel(450, 4100)).toBe(18500);
    // $4.00 -> 16,400 ៛
    expect(convertUsdCentsToKhrRiel(400, 4100)).toBe(16400);
    expect(convertUsdCentsToKhrRiel(-10, 4100)).toBe(-400);
    expect(convertUsdCentsToKhrRiel(Number.NaN, 4100)).toBe(0);
    expect(convertUsdCentsToKhrRiel(450, 0)).toBe(0);

    expect(formatUsdCents(450)).toBe('$4.50');
    expect(formatKhrRiel(18500)).toBe('18,500 ៛');
    expect(formatMoney(450, 'USD')).toBe('$4.50');
    expect(formatMoney(18500, 'KHR')).toBe('18,500 ៛');
  });
});
