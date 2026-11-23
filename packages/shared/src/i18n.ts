import type { SupportedLocale } from './enums.js';

export type LocalizedTranslations = Partial<Record<SupportedLocale, Record<string, string>>>;

export const UI_DICTIONARIES: Record<SupportedLocale, Record<string, string>> = {
  en: {
    'nav.menu': 'Menu',
    'nav.map': 'Branches',
    'nav.cart': 'Cart',
    'nav.orders': 'Orders',
    'nav.account': 'Account',
    'nav.staff': 'Staff Portal',
    'nav.platform': 'Platform Admin',
    'locale.switch_to_km': 'ខ្មែរ',
    'locale.switch_to_en': 'EN',
    'store.pickup_branch': 'Pickup branch',
    'store.select_branch': 'Select pickup branch',
    'store.choose_branch_prompt': 'Choose a Phnom Penh or local branch for pickup',
    'checkout.title': 'Checkout',
    'checkout.currency': 'Checkout currency',
    'checkout.exchange_rate': 'Rate',
    'checkout.guest_cta': 'Continue as Guest',
    'checkout.guest_hint': 'Place a pickup order now without creating a password.',
    'checkout.place_order': 'Place order',
    'checkout.pay_stripe_sandbox': 'Stripe Sandbox (Test Only)',
    'checkout.pay_cutluy': 'Pay with KHQR / ABA (CutLuy)',
    'checkout.sandbox_warning': 'Test simulation only — does not charge real money or count as real revenue.',
    'payment.classification.simulated_sandbox': 'Sandbox Test',
    'payment.classification.real_external': 'Real Payment',
    'payment.verification.simulated_not_real': 'Simulated — Not Real Revenue',
    'payment.verification.unverified': 'Unverified',
    'payment.verification.provider_evidence_received': 'KHQR Evidence Received (Needs Staff Verify)',
    'payment.verification.staff_verified': 'Staff Verified',
    'payment.verification.rejected': 'Verification Rejected',
    'payment.verification.reversed': 'Reversed / Refunded',
    'auth.sign_in': 'Sign in',
    'auth.sign_up': 'Create account',
    'auth.email_otp': 'Email OTP',
    'auth.send_otp': 'Send 6-digit code',
    'auth.verify_otp': 'Verify OTP code',
    'auth.mfa_title': 'Two-Factor Authentication (TOTP)',
    'auth.mfa_setup': 'Set up authenticator app',
    'auth.sessions_title': 'Active Sessions & Devices',
    'auth.businesses_title': 'My Businesses',
    'privacy.title': 'Privacy, Consent & Data',
    'privacy.marketing_opt_in': 'Receive menu updates & promos from this merchant',
    'privacy.export_data': 'Export My Data (JSON)',
    'privacy.delete_account': 'Request Account Anonymization',
    'staff.verify_payment': 'Verify Real Payment',
    'staff.record_manual': 'Record Cash / External KHQR',
    'staff.correct_verification': 'Correct Verification',
    'staff.real_revenue_kpi': 'Verified Real Revenue',
    'staff.awaiting_verification_kpi': 'Provider Evidence Awaiting Verify',
    'staff.sandbox_kpi': 'Sandbox Test Orders (Excluded)',
    'platform.title': 'Platform Administration',
    'platform.applications': 'Merchant Applications',
    'platform.merchants': 'Merchants & Subscriptions',
    'platform.plans': 'SaaS Plans',
    'platform.audit': 'Audit Log'
  },
  km: {
    'nav.menu': 'ម៉ឺនុយ',
    'nav.map': 'សាខា',
    'nav.cart': 'កន្ត្រក',
    'nav.orders': 'ការកម្ម៉ង់',
    'nav.account': 'គណនី',
    'nav.staff': 'ផ្ទាំងបុគ្គលិក',
    'nav.platform': 'គ្រប់គ្រងប្រព័ន្ធ',
    'locale.switch_to_km': 'ខ្មែរ',
    'locale.switch_to_en': 'EN',
    'store.pickup_branch': 'សាខាទទួល',
    'store.select_branch': 'ជ្រើសរើសសាខា',
    'store.choose_branch_prompt': 'ជ្រើសរើសសាខាដើម្បីមកទទួលភេសជ្ជៈ',
    'checkout.title': 'ទូទាត់ប្រាក់',
    'checkout.currency': 'រូបិយប័ណ្ណទូទាត់',
    'checkout.exchange_rate': 'អត្រាប្តូរប្រាក់',
    'checkout.guest_cta': 'កម្ម៉ង់ជាភ្ញៀវ (Guest)',
    'checkout.guest_hint': 'អាចកម្ម៉ង់ដោយមិនចាំបាច់បង្កើតពាក្យសម្ងាត់ជាមុន។',
    'checkout.place_order': 'បញ្ជាក់ការកម្ម៉ង់',
    'checkout.pay_stripe_sandbox': 'Stripe Sandbox (សាកល្បងប៉ុណ្ណោះ)',
    'checkout.pay_cutluy': 'ទូទាត់តាម KHQR / ABA (CutLuy)',
    'checkout.sandbox_warning': 'សម្រាប់តែការសាកល្បង — មិនមែនជាប្រាក់ចំណូលពិត ឬគណនាបន្ថែមសិទ្ធិឡើយ។',
    'payment.classification.simulated_sandbox': 'ការសាកល្បង Sandbox',
    'payment.classification.real_external': 'ការទូទាត់ពិត',
    'payment.verification.simulated_not_real': 'ការសាកល្បង — មិនមែនចំណូលពិត',
    'payment.verification.unverified': 'មិនទាន់ផ្ទៀងផ្ទាត់',
    'payment.verification.provider_evidence_received': 'បានទទួលភស្តុតាង KHQR (រង់ចាំបុគ្គលិកផ្ទៀងផ្ទាត់)',
    'payment.verification.staff_verified': 'បុគ្គលិកបានផ្ទៀងផ្ទាត់',
    'payment.verification.rejected': 'បានបដិសេធការផ្ទៀងផ្ទាត់',
    'payment.verification.reversed': 'បានត្រឡប់ប្រាក់វិញ',
    'auth.sign_in': 'ចូលគណនី',
    'auth.sign_up': 'បង្កើតគណនី',
    'auth.email_otp': 'លេខកូដ OTP តាមអ៊ីមែល',
    'auth.send_otp': 'ផ្ញើលេខកូដ ៦ ខ្ទង់',
    'auth.verify_otp': 'ផ្ទៀងផ្ទាត់លេខកូដ OTP',
    'auth.mfa_title': 'ការផ្ទៀងផ្ទាត់ ២ ជំហាន (TOTP)',
    'auth.mfa_setup': 'ដំឡើងកម្មវិធី Authenticator',
    'auth.sessions_title': 'ឧបករណ៍ និងសម័យកំពុងប្រើ',
    'auth.businesses_title': 'អាជីវកម្មរបស់ខ្ញុំ',
    'privacy.title': 'ឯកជនភាព ការយល់ព្រម និងទិន្នន័យ',
    'privacy.marketing_opt_in': 'ទទួលដំណឹងម៉ឺនុយថ្មី និងប្រូម៉ូសិនពីហាងនេះ',
    'privacy.export_data': 'ទាញយកទិន្នន័យរបស់ខ្ញុំ (JSON)',
    'privacy.delete_account': 'ស្នើសុំលុបព័ត៌មានផ្ទាល់ខ្លួន',
    'staff.verify_payment': 'ផ្ទៀងផ្ទាត់ប្រាក់ពិត',
    'staff.record_manual': 'កត់ត្រាសាច់ប្រាក់ / KHQR ផ្ទាល់',
    'staff.correct_verification': 'កែសម្រួលការផ្ទៀងផ្ទាត់',
    'staff.real_revenue_kpi': 'ចំណូលពិតដែលបានផ្ទៀងផ្ទាត់',
    'staff.awaiting_verification_kpi': 'ភស្តុតាង KHQR រង់ចាំផ្ទៀងផ្ទាត់',
    'staff.sandbox_kpi': 'ការកម្ម៉ង់សាកល្បង Sandbox (មិនរាប់បញ្ចូល)',
    'platform.title': 'ការគ្រប់គ្រងប្រព័ន្ធ Platform',
    'platform.applications': 'ពាក្យស្នើសុំបើកហាង',
    'platform.merchants': 'ហាង និងកញ្ចប់ SaaS',
    'platform.plans': 'កញ្ចប់សេវាកម្ម SaaS',
    'platform.audit': 'កំណត់ត្រាសកម្មភាព (Audit Log)'
  }
};

/** Translate a UI key for the given locale with fallback to English and then key. */
export function translateUi(locale: SupportedLocale | string, key: string): string {
  const normalized: SupportedLocale = locale === 'km' ? 'km' : 'en';
  return UI_DICTIONARIES[normalized]?.[key] ?? UI_DICTIONARIES.en[key] ?? key;
}

/**
 * Resolve a merchant-localized content field with explicit fallback:
 * requested locale -> 'en' -> 'km' -> baseValue.
 */
export function resolveLocalizedField(
  baseValue: string,
  translationsJson: Record<string, unknown> | null | undefined,
  locale: SupportedLocale | string,
  fieldKey: string
): string {
  const normalized: SupportedLocale = locale === 'km' ? 'km' : 'en';
  if (!translationsJson || typeof translationsJson !== 'object') {
    return baseValue;
  }

  const pick = (loc: SupportedLocale): string | undefined => {
    const locObj = translationsJson[loc];
    if (locObj && typeof locObj === 'object' && !Array.isArray(locObj)) {
      const val = (locObj as Record<string, unknown>)[fieldKey];
      if (typeof val === 'string' && val.trim().length > 0) {
        return val.trim();
      }
    }
    const fieldObj = translationsJson[fieldKey];
    if (fieldObj && typeof fieldObj === 'object' && !Array.isArray(fieldObj)) {
      const val = (fieldObj as Record<string, unknown>)[loc];
      if (typeof val === 'string' && val.trim().length > 0) {
        return val.trim();
      }
    }
    return undefined;
  };

  return pick(normalized) ?? pick('en') ?? pick('km') ?? baseValue;
}
