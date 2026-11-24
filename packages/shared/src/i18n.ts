import type { SupportedLocale } from './enums.js';

export type LocalizedTranslations = Partial<Record<SupportedLocale, Record<string, string>>>;

export const UI_DICTIONARIES: Record<SupportedLocale, Record<string, string>> = {
  en: {
    'nav.menu': 'Menu',
    'nav.map': 'Branches',
    'nav.rewards': 'Rewards',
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
    'platform.audit': 'Audit Log',
    'loyalty.title': 'Rewards, Tiers & Drink Passes',
    'loyalty.subtitle': 'Earn Kampot Coffee points and stamps on verified purchases, unlock member tiers, or activate a prepaid drink pass.',
    'loyalty.points': 'Available Points',
    'loyalty.stamps': 'Drink Stamps',
    'loyalty.tier': 'Current Tier',
    'loyalty.next_tier': 'Points to Next Tier',
    'loyalty.passes_title': 'My Drink Passes & Memberships',
    'loyalty.plans_title': 'Available Prepaid Passes',
    'loyalty.buy_pass': 'Request Pass Purchase',
    'loyalty.renew_pass': 'Renew Pass',
    'loyalty.pending_verify': 'Pending Staff Payment Verification',
    'loyalty.history': 'Points & Pass Ledger',
    'loyalty.apply_pass': 'Apply Drink Pass',
    'loyalty.redeem_points': 'Redeem Points',
    'loyalty.upgrade_charge': 'Modifier / Size Upgrade Charge',
    'loyalty.zero_sale_ready': '$0.00 pass-covered order — no cash payment needed',
    'loyalty.staging_notice': 'Sample staging loyalty rules (pending final management sign-off).',
    'loyalty.live_gate_blocked': 'Rewards & passes are currently disabled pending policy sign-off.',
    'loyalty.claim_stamp_reward': 'Claim Stamp Reward',
    'loyalty.pass_coverage_label': 'Pass coverage',
    'loyalty.points_discount_label': 'Loyalty points discount',
    'loyalty.zero_balance_pass_paid': 'Covered by Prepaid Drink Pass · $0.00 Due',
    'loyalty.zero_balance_points_paid': 'Covered by Loyalty Points · $0.00 Due',
    'loyalty.assign_branch_required': 'Unassigned Branch — Assign Branch Required',
    'staff.loyalty': 'Loyalty & Passes'
  },
  km: {
    'nav.menu': 'ម៉ឺនុយ',
    'nav.map': 'សាខា',
    'nav.rewards': 'រង្វាន់ & Pass',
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
    'platform.audit': 'កំណត់ត្រាសកម្មភាព (Audit Log)',
    'loyalty.title': 'ពិន្ទុរង្វាន់ កម្រិតសមាជិក និង Pass ភេសជ្ជៈ',
    'loyalty.subtitle': 'សន្សំពិន្ទុ និងត្រាពីការទិញពិតដែលបានផ្ទៀងផ្ទាត់ ឬប្រើកញ្ចប់ Pass ភេសជ្ជៈបង់ប្រាក់ជាមុន។',
    'loyalty.points': 'ពិន្ទុអាចប្រើបាន',
    'loyalty.stamps': 'ត្រាភេសជ្ជៈ',
    'loyalty.tier': 'កម្រិតសមាជិកបច្ចុប្បន្ន',
    'loyalty.next_tier': 'ពិន្ទុទៅកម្រិតបន្ទាប់',
    'loyalty.passes_title': 'កញ្ចប់ Pass ភេសជ្ជៈរបស់ខ្ញុំ',
    'loyalty.plans_title': 'កញ្ចប់ Pass បង់ប្រាក់ជាមុន',
    'loyalty.buy_pass': 'ស្នើទិញ Pass',
    'loyalty.renew_pass': 'បន្តកញ្ចប់ Pass',
    'loyalty.pending_verify': 'រង់ចាំបុគ្គលិកផ្ទៀងផ្ទាត់ការទូទាត់',
    'loyalty.history': 'កំណត់ត្រាពិន្ទុ និង Pass',
    'loyalty.apply_pass': 'ប្រើប្រាស់ Pass ភេសជ្ជៈ',
    'loyalty.redeem_points': 'ប្តូរយកការបញ្ចុះតម្លៃពីពិន្ទុ',
    'loyalty.upgrade_charge': 'ថ្លៃបន្ថែមទំហំ ឬគ្រឿងបន្ថែម',
    'loyalty.zero_sale_ready': 'កម្ម៉ង់គ្របដណ្តប់ដោយ Pass ១០០% ($0.00) — មិនបាច់បង់ប្រាក់បន្ថែម',
    'loyalty.staging_notice': 'គោលការណ៍រង្វាន់គំរូសម្រាប់សាកល្បង (រង់ចាំការអនុម័តផ្លូវការ)។',
    'loyalty.live_gate_blocked': 'កម្មវិធីរង្វាន់ និង Pass ត្រូវបានបិទជាបណ្តោះអាសន្ន រង់ចាំការអនុម័តផ្លូវការ។',
    'loyalty.claim_stamp_reward': 'ប្តូរយករង្វាន់ត្រា',
    'loyalty.pass_coverage_label': 'ការគ្របដណ្តប់ដោយ Pass',
    'loyalty.points_discount_label': 'ការបញ្ចុះតម្លៃពីពិន្ទុ',
    'loyalty.zero_balance_pass_paid': 'គ្របដណ្តប់ដោយ Pass ភេសជ្ជៈបង់ប្រាក់ជាមុន · $0.00 ត្រូវបង់',
    'loyalty.zero_balance_points_paid': 'គ្របដណ្តប់ដោយពិន្ទុរង្វាន់ · $0.00 ត្រូវបង់',
    'loyalty.assign_branch_required': 'មិនទាន់កំណត់សាខា — ត្រូវកំណត់សាខាជាមុន',
    'staff.loyalty': 'រង្វាន់ & Pass'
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
