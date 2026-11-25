import { ShieldCheck, FileText, Lock, ArrowLeft, Scale } from 'lucide-react';
import { Link, useLocation, useParams } from 'react-router';
import { PageTransition, StaggerItem, StaggerList } from '../../design-system/MotionPrimitives.js';
import { useI18n } from '../../lib/i18n.js';
import { buildMerchantPath } from '../../lib/tenantPath.js';

export type LegalDocKind = 'terms' | 'privacy' | 'compliance';

interface LegalSection {
  title: string;
  body: string[];
}

interface BilingualLegalCopy {
  updatedLabel: string;
  effectiveDate: string;
  backLabel: string;
  footerLinks: {
    terms: string;
    privacy: string;
    compliance: string;
  };
  docs: Record<
    LegalDocKind,
    {
      title: string;
      subtitle: string;
      sections: LegalSection[];
    }
  >;
}

const LEGAL_COPY: Record<'en' | 'kh', BilingualLegalCopy> = {
  en: {
    updatedLabel: 'Effective Date:',
    effectiveDate: 'November 25, 2026',
    backLabel: 'Back to Account & Storefront',
    footerLinks: {
      terms: 'Terms of Service',
      privacy: 'Privacy Policy',
      compliance: 'Legal & Compliance'
    },
    docs: {
      terms: {
        title: 'Terms of Service',
        subtitle:
          'Ordering, Combo Presets, Delivery & Cash on Delivery, Loyalty Passes, and Payment Settlement Terms for Kampot Coffee across Phnom Penh.',
        sections: [
          {
            title: '1. Scope & 55 Phnom Penh Branch Storefronts',
            body: [
              'These Terms govern customer pickup and delivery orders placed via the Kampot Coffee web app, the Telegram Mini App, or in-store Counter POS across our 55 participating Phnom Penh branches.',
              'Branch operating hours, drink/pastry availability, and live preparation capacity are managed per location. An order is accepted once settlement or Cash-on-Delivery verification completes.'
            ]
          },
          {
            title: '2. Menu Pricing, Combo Presets & Custom Modifiers',
            body: [
              'Displayed prices include base preparation in USD with optional KHR checkout equivalents calculated from the current merchant exchange rate snapshot.',
              'Promotional Combo Deals may bundle curated drinks and bakery items with locked preset sizes or modifiers (such as temperature or sweetness) to preserve promotional pricing. Locked options cannot be altered outside the configured combo slots.'
            ]
          },
          {
            title: '3. Pickup, Delivery Coverage & Cash on Delivery (COD)',
            body: [
              'Branch pickup orders generate a verification code/PIN after preparation. Delivery orders are validated against active branch delivery zones using straight-line (Haversine) distance quotes prior to checkout confirmation.',
              'Cash on Delivery (COD) orders require accurate phone contact details and customer handoff PIN confirmation upon rider arrival.'
            ]
          },
          {
            title: '4. Payment Channels, CutLuy Bakong KHQR & Sandbox Test Notices',
            body: [
              'Accepted real payment methods include CutLuy Bakong KHQR / ABA Pay, verified POS Cash, and eligible COD settlements. Unverified KHQR webhook proofs require staff verification before final settlement confirmation.',
              'Where Stripe Sandbox (test mode) is explicitly enabled for staging or testing, transactions are clearly labeled as simulated and carry zero real financial charge or loyalty accrual.'
            ]
          },
          {
            title: '5. Loyalty Points, Stamps & Prepaid Drink Passes',
            body: [
              'Earned points, drink stamps, and prepaid Drink Passes are governed by published merchant tier thresholds and pass validity windows. Stamp redemptions and pass drink credits apply within the configured per-drink price cap; size or topping upgrades are itemized separately.',
              'Canceled or refunded orders reverse pending or associated point accruals in accordance with our anti-abuse ledger policy.'
            ]
          }
        ]
      },
      privacy: {
        title: 'Privacy Policy',
        subtitle:
          'How Kampot Coffee collects, encrypts, retains, and protects customer, delivery courier, and staff portal records.',
        sections: [
          {
            title: '1. Customer Identity & Linked Channels',
            body: [
              'When you sign in via email/password, Email OTP, or Telegram Mini App, we store your display name, email or verified phone number, encrypted password digest, preferred language (KH/EN), and linked Telegram ID strictly to authenticate and sync orders, favorites, and loyalty balances.'
            ]
          },
          {
            title: '2. Delivery Addresses, OpenFreeMap & Courier GPS Telemetry',
            body: [
              'Store maps and distance calculations use OpenFreeMap, OpenStreetMap, and geolocation coordinates strictly when requested. Saved delivery pins, street landmarks, and instructions are used exclusively for distance quoting and courier dispatch.',
              'Live driver GPS fixes submitted via paired OwnTracks devices expire automatically under short-lived TTL retention windows once handoff completes.'
            ]
          },
          {
            title: '3. Staff Portal, Attendance Kiosks & Private Verification Media',
            body: [
              'Staff accounts record coarse/fine role assignments, branch scope locks, clock-in/clock-out kiosk punches, shift schedules, and immutable audit trails for payment verification, inventory adjustments, and role changes.',
              'Private courier compliance documents and expense receipts are stored in restricted private storage buckets accessible only to authorized branch or fleet managers.'
            ]
          },
          {
            title: '4. Security Controls, TOTP MFA & Data Rights',
            body: [
              'Sessions use HTTP-only secure cookies, CSRF/origin validation, and optional TOTP Two-Factor Authentication. Customers can view active sessions, export their structured account JSON, update marketing consent preferences, or submit an account anonymization request directly from Account Privacy & Security.'
            ]
          }
        ]
      },
      compliance: {
        title: 'Compliance, Cookies & Allergens',
        subtitle:
          'Regulatory alignment under Kingdom of Cambodia commercial, consumer, food safety, browser storage, and payment verification standards.',
        sections: [
          {
            title: '1. Cambodia Electronic Commerce & Consumer Protection Alignment',
            body: [
              'Kampot Coffee operates digital storefronts in alignment with the Kingdom of Cambodia Law on Electronic Commerce (2019) and Law on Consumer Protection (2019), providing transparent pre-checkout itemized pricing in USD/KHR, clear merchant exchange rates, and explicit separation between live settlements and sandbox test modes.'
            ]
          },
          {
            title: '2. Cookie & Storage Notice',
            body: [
              'Essential HTTP-only session cookies, CSRF origin tokens, locale preferences (KH/EN), and local shopping bag caches maintain authenticated continuity and active branch selections without third-party advertising trackers.'
            ]
          },
          {
            title: '3. Allergen & Dietary Notice',
            body: [
              'Catalog drinks, dairy/oat milk modifiers, and bakery items surface declared allergens (dairy, tree nuts, gluten, soy) and dietary metadata prior to ordering.',
              'Branch stockrooms enforce First-Expired-First-Out (FEFO) batch tracking, quarantine controls, and versioned daily opening/cleaning SOP checklists.'
            ]
          },
          {
            title: '4. Tax, Canonical Verification, RBAC & Map Attributions',
            body: [
              'All live revenue reports, Z-report cash drawer reconciliations, KHQR verifications, and COD handovers follow single-counted canonical ledger rules in Asia/Phnom_Penh (ICT, UTC+7), protected by OPA WebAssembly coarse/fine RBAC and PostgreSQL tenant isolation policies.'
            ]
          }
        ]
      }
    }
  },
  kh: {
    updatedLabel: 'កាលបរិច្ឆេទមានប្រសិទ្ធភាព៖',
    effectiveDate: '២៥ វិច្ឆិកា ២០២៦',
    backLabel: 'ត្រឡប់ទៅគណនី និងហាង',
    footerLinks: {
      terms: 'លក្ខខណ្ឌសេវាកម្ម',
      privacy: 'គោលការណ៍ឯកជនភាព',
      compliance: 'ច្បាប់ និងអនុលោមភាព'
    },
    docs: {
      terms: {
        title: 'លក្ខខណ្ឌនៃការប្រើប្រាស់សេវាកម្ម',
        subtitle:
          'លក្ខខណ្ឌសម្រាប់ការកម្ម៉ង់ ឈុតប្រូម៉ូសិន Combo ការដឹកជញ្ជូន & COD កញ្ចប់ Pass និងការទូទាត់ប្រាក់របស់ Kampot Coffee នៅរាជធានីភ្នំពេញ។',
        sections: [
          {
            title: '១. វិសាលភាព និងសាខាទាំង ៥៥ នៅភ្នំពេញ',
            body: [
              'លក្ខខណ្ឌទាំងនេះអនុវត្តចំពោះការកម្ម៉ង់ទទួលនៅសាខា និងការដឹកជញ្ជូនតាមរយៈគេហទំព័រ Kampot Coffee, Telegram Mini App ឬ POS បញ្ជរនៅទូទាំងសាខាទាំង ៥៥ ក្នុងរាជធានីភ្នំពេញ។',
              'ម៉ោងបើកដំណើរការ ភាពមាននៃភេសជ្ជៈ/នំ និងសមត្ថភាពរៀបចំត្រូវបានគ្រប់គ្រងតាមសាខានីមួយៗ។ ការកម្ម៉ង់ត្រូវបានបញ្ជាក់បន្ទាប់ពីផ្ទៀងផ្ទាត់ការទូទាត់ ឬការកម្ម៉ង់ទូទាត់ពេលទទួលទំនិញ (COD)។'
            ]
          },
          {
            title: '២. តម្លៃម៉ឺនុយ ឈុត Combo និងការកំណត់ជម្រើស',
            body: [
              'តម្លៃបង្ហាញជាប្រាក់ដុល្លារអាមេរិក (USD) ជាមួយការគណនាសមមូលជាប្រាក់រៀល (KHR) តាមអត្រាប្តូរប្រាក់ផ្លូវការរបស់ហាងនៅពេលទូទាត់។',
              'ឈុតប្រូម៉ូសិន Combo អាចភ្ជាប់ជម្រើសកំណត់ទុកជាមុន (ដូចជា កម្រិតផ្អែម ឬទឹកកកដែលបានចាក់សោ) ដើម្បីរក្សាតម្លៃពិសេស ហើយមិនអាចកែប្រែជម្រើសដែលបានចាក់សោក្រៅពីលក្ខខណ្ឌឈុតឡើយ។'
            ]
          },
          {
            title: '៣. ការមកទទួលនៅសាខា ការដឹកជញ្ជូន និង COD',
            body: [
              'ការកម្ម៉ង់មកទទួលនៅសាខានឹងចេញលេខកូដ PIN/QR សម្រាប់ផ្ទៀងផ្ទាត់នៅបញ្ជរ។ សម្រាប់ការដឹកជញ្ជូន ប្រព័ន្ធគណនាថ្លៃដឹកជញ្ជូនតាមតំបន់ និងចម្ងាយបន្ទាត់ត្រង់ (Haversine) មុនពេលបញ្ជាក់ការកម្ម៉ង់។',
              'ការកម្ម៉ង់ប្រភេទទូទាត់ពេលដឹកដល់ទីតាំង (COD) តម្រូវឱ្យផ្តល់លេខទូរស័ព្ទត្រឹមត្រូវ និងលេខកូដ PIN ផ្ទៀងផ្ទាត់ជាមួយអ្នកដឹកជញ្ជូន។'
            ]
          },
          {
            title: '៤. បណ្តាញទូទាត់ CutLuy KHQR និងការសាកល្បង Sandbox',
            body: [
              'វិធីសាស្ត្រទូទាត់ពិតប្រាកដរួមមាន CutLuy KHQR / ABA Pay សាច់ប្រាក់នៅបញ្ជរ POS និង COD។ ភស្តុតាង Webhook KHQR ដែលមិនទាន់ផ្ទៀងផ្ទាត់តម្រូវឱ្យបុគ្គលិកផ្ទៀងផ្ទាត់មុនពេលចាត់ទុកជាការលក់ពិត។',
              'ប្រតិបត្តិការក្នុងម៉ូដ Stripe Sandbox ត្រូវបានសម្គាល់យ៉ាងច្បាស់ថាជាការសាកល្បង — គ្មានការកាត់ប្រាក់ពិត ឬបន្ថែមពិន្ទុរង្វាន់ឡើយ។'
            ]
          },
          {
            title: '៥. ពិន្ទុរង្វាន់ ត្រា និងកញ្ចប់ Pass ភេសជ្ជៈ',
            body: [
              'ពិន្ទុ ត្រា និងកញ្ចប់ Drink Pass បង់ប្រាក់ជាមុនអនុវត្តតាមលក្ខខណ្ឌកម្រិតសមាជិក និងសុពលភាពដែលបានកំណត់។ ថ្លៃបន្ថែមទំហំ ឬគ្រឿងបន្ថែមលើសពីដែនកំណត់ត្រូវបង្ហាញដាច់ដោយឡែក។',
              'ការលុបចោល ឬសងប្រាក់វិញនឹងដកពិន្ទុដែលពាក់ព័ន្ធចេញពីបញ្ជីដោយស្វ័យប្រវត្តិ។'
            ]
          }
        ]
      },
      privacy: {
        title: 'គោលការណ៍ឯកជនភាព',
        subtitle:
          'របៀបដែល Kampot Coffee ប្រមូល អ៊ិនគ្រីប រក្សាទុក និងការពារទិន្នន័យអតិថិជន អ្នកដឹកជញ្ជូន និងបុគ្គលិក។',
        sections: [
          {
            title: '១. អត្តសញ្ញាណអតិថិជន និងការតភ្ជាប់បណ្តាញ',
            body: [
              'នៅពេលចូលគណនីតាមអ៊ីមែល OTP ឬ Telegram Mini App យើងរក្សាទុកឈ្មោះ អ៊ីមែល ឬលេខទូរស័ព្ទ ពាក្យសម្ងាត់អ៊ិនគ្រីប ភាសាដែលពេញចិត្ត (KH/EN) និងលេខសម្គាល់ Telegram ដើម្បីធ្វើសមកាលកម្មការកម្ម៉ង់ និងពិន្ទុរង្វាន់។'
            ]
          },
          {
            title: '២. អាសយដ្ឋានដឹកជញ្ជូន និងទិន្នន័យ GPS អ្នកដឹកជញ្ជូន',
            body: [
              'ទីតាំងដឹកជញ្ជូន និងចំណាំផ្លូវត្រូវបានប្រើសម្រាប់គណនាថ្លៃដឹក និងចាត់ចែងអ្នកដឹកជញ្ជូនតែប៉ុណ្ណោះ។ ទីតាំង GPS របស់អ្នកដឹកជញ្ជូន (OwnTracks) ត្រូវបានលុបដោយស្វ័យប្រវត្តិតាមរយៈ TTL បន្ទាប់ពីបញ្ចប់ការប្រគល់ទំនិញ។'
            ]
          },
          {
            title: '៣. ប្រព័ន្ធបុគ្គលិក Kiosk និងឯកសារឯកជន',
            body: [
              'គណនីបុគ្គលិករក្សាទុកតួនាទី RBAC (Coarse & Fine) វិសាលភាពសាខា ការចុះវត្តមាន Kiosk កាលវិភាគវេន និងកំណត់ត្រា Audit មិនអាចកែប្រែបានសម្រាប់ការផ្ទៀងផ្ទាត់ប្រាក់ និងស្តុក។',
              'ឯកសារអត្តសញ្ញាណអ្នកដឹកជញ្ជូន និងវិក្កយបត្រចំណាយត្រូវបានរក្សាទុកក្នុងកន្លែងផ្ទុកឯកជនដែលអនុញ្ញាតសម្រាប់តែអ្នកគ្រប់គ្រងដែលមានសិទ្ធិ។'
            ]
          },
          {
            title: '៤. សុវត្ថិភាព TOTP MFA និងសិទ្ធិលើទិន្នន័យផ្ទាល់ខ្លួន',
            body: [
              'សម័យចូលប្រើប្រាស់ប្រើ Cookie សុវត្ថិភាព HTTP-only ការការពារ CSRF និងជម្រើសផ្ទៀងផ្ទាត់ ២ ជំហាន (TOTP)។ អតិថិជនអាចពិនិត្យឧបករណ៍ ទាញយកទិន្នន័យជា JSON ឬស្នើលុប/បិទបាំងព័ត៌មានផ្ទាល់ខ្លួននៅក្នុងទំព័រគណនី។'
            ]
          }
        ]
      },
      compliance: {
        title: 'ច្បាប់ និងអនុលោមភាព',
        subtitle:
          'ការអនុលោមតាមបទប្បញ្ញត្តិពាណិជ្ជកម្មអេឡិចត្រូនិក ការការពារអ្នកប្រើប្រាស់ សុវត្ថិភាពចំណីអាហារ និងសវនកម្មនៅព្រះរាជាណាចក្រកម្ពុជា។',
        sections: [
          {
            title: '១. ច្បាប់ពាណិជ្ជកម្មអេឡិចត្រូនិក និងការការពារអ្នកប្រើប្រាស់កម្ពុជា',
            body: [
              'Kampot Coffee ដំណើរការប្រព័ន្ធលក់ឌីជីថលស្របតាមច្បាប់ស្តីពីពាណិជ្ជកម្មតាមប្រព័ន្ធអេឡិចត្រូនិក (២០១៩) និងច្បាប់ស្តីពីកិច្ចការពារអ្នកប្រើប្រាស់ (២០១៩) ដោយបង្ហាញតម្លៃលម្អិតជា USD/KHR អត្រាប្តូរប្រាក់ និងញែកដាច់រវាងការទូទាត់ពិត និងម៉ូដសាកល្បង Sandbox។'
            ]
          },
          {
            title: '២. គណនេយ្យ ពន្ធដារ និងការផ្ទៀងផ្ទាត់ប្រាក់តែមួយគត់',
            body: [
              'របាយការណ៍លក់ ការបិទបញ្ជីប្រាក់ POS (Z-report) ការផ្ទៀងផ្ទាត់ KHQR និង COD ប្រើប្រាស់ម៉ោងផ្លូវការ Asia/Phnom_Penh (ICT, UTC+7) ដោយរាប់ប្រតិបត្តិការត្រឹមត្រូវតែម្តងគត់។',
              'រាល់ការកែសម្រួលប្រាក់ សេចក្តីសម្រេចបែងចែកប្រាក់ធីប និងការសងប្រាក់វិញត្រូវបានកត់ត្រាទុកក្នុង Audit Log ជាមួយអ្នកអនុវត្ត និងពេលវេលា។'
            ]
          },
          {
            title: '៣. អនាម័យចំណីអាហារ សារធាតុបង្កអាឡែហ្ស៊ី និង FEFO',
            body: [
              'ភេសជ្ជៈ និងនំដុតបង្ហាញព័ត៌មានសារធាតុបង្កអាឡែហ្ស៊ី (ទឹកដោះគោ គ្រាប់ធញ្ញជាតិ ស្រូវសាលី សណ្តែកសៀង) និងរបបអាហារយ៉ាងច្បាស់មុនពេលកម្ម៉ង់។',
              'ឃ្លាំងសាខាអនុវត្តគោលការណ៍ FEFO (ផុតកំណត់មុនប្រើមុន) ការដាក់ឡែកស្តុកខូចគុណភាព និងបញ្ជីត្រួតពិនិត្យអនាម័យ SOP ប្រចាំថ្ងៃ។'
            ]
          },
          {
            title: '៤. សុវត្ថិភាព RBAC និងការបំបែកទិន្នន័យតាមហាង/សាខា',
            body: [
              'សិទ្ធិចូលប្រើប្រាស់ API និងតារាងទិន្នន័យ PostgreSQL ត្រូវបានត្រួតពិនិត្យតាម OPA WebAssembly ដោយរួមបញ្ចូលសិទ្ធិម៉ូឌុល (Coarse) សិទ្ធិសកម្មភាពលម្អិត (Fine-Grained) ការកំណត់សាខា និងគោលការណ៍ RLS។'
            ]
          }
        ]
      }
    }
  }
};

export function LegalPage({ kind }: { kind: LegalDocKind }) {
  const { merchantSlug = null } = useParams<{ merchantSlug?: string }>();
  const location = useLocation();
  const { locale, toggleLocale } = useI18n();
  const copy = LEGAL_COPY[locale === 'kh' ? 'kh' : 'en'];
  const doc = copy.docs[kind];
  const isStaff = location.pathname.includes('/staff');
  const Icon =
    kind === 'terms' ? FileText : kind === 'privacy' ? Lock : ShieldCheck;

  const toTenant = (sub: string) => buildMerchantPath(sub, merchantSlug);
  const backPath = isStaff ? toTenant('/staff/dashboard') : toTenant('/auth');

  return (
    <PageTransition className="mx-auto max-w-3xl space-y-6 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          to={backPath}
          className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[0.8125rem] font-semibold transition-colors hover:bg-black/5 dark:hover:bg-white/5"
          style={{ color: 'var(--text-secondary)' }}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>{copy.backLabel}</span>
        </Link>

        <button
          type="button"
          onClick={toggleLocale}
          aria-label="Switch language"
          className="rounded-full border px-3 py-1 text-[0.75rem] font-semibold transition-colors cursor-pointer"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-subtle)',
            color: 'var(--text-primary)'
          }}
        >
          {locale === 'en' ? 'KH · ខ្មែរ' : 'EN'}
        </button>
      </div>

      <header className="space-y-3 border-b pb-5" style={{ borderColor: 'var(--border-subtle)' }}>
        <div
          className="inline-flex h-11 w-11 items-center justify-center rounded-2xl"
          style={{
            backgroundColor: 'var(--accent-tint)',
            color: 'var(--accent-primary)'
          }}
        >
          <Icon className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="font-display text-[1.75rem] font-bold tracking-tight">{doc.title}</h1>
        <p className="text-[0.9375rem]" style={{ color: 'var(--text-secondary)' }}>
          {doc.subtitle}
        </p>
        <div
          className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[0.75rem] font-medium"
          style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
        >
          <Scale className="h-3.5 w-3.5" aria-hidden="true" />
          <span>
            {copy.updatedLabel} {copy.effectiveDate}
          </span>
        </div>
      </header>

      <StaggerList className="space-y-6">
        {doc.sections.map((section) => (
          <StaggerItem key={section.title}>
            <section className="space-y-2">
              <h2 className="text-[1.0625rem] font-semibold tracking-tight">{section.title}</h2>
              {section.body.map((paragraph, idx) => (
                <p
                  key={idx}
                  className="text-[0.9375rem] leading-relaxed"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {paragraph}
                </p>
              ))}
            </section>
          </StaggerItem>
        ))}
      </StaggerList>

      {kind === 'compliance' ? (
        <div
          className="flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-3 text-[0.8125rem]"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
        >
          <span>Map data &amp; rendering:</span>
          <a
            href="https://openfreemap.org"
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold underline"
            style={{ color: 'var(--accent-primary)' }}
          >
            OpenFreeMap
          </a>
          <span>·</span>
          <a
            href="https://maplibre.org"
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold underline"
            style={{ color: 'var(--accent-primary)' }}
          >
            MapLibre GL JS
          </a>
        </div>
      ) : null}

      <footer
        className="flex flex-wrap items-center gap-2 border-t pt-5 text-[0.8125rem]"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        {(
          [
            { kindKey: 'terms' as const, path: '/legal/terms', label: copy.footerLinks.terms },
            { kindKey: 'privacy' as const, path: '/legal/privacy', label: copy.footerLinks.privacy },
            { kindKey: 'compliance' as const, path: '/legal/compliance', label: copy.footerLinks.compliance }
          ] as const
        ).map((item) => {
          const active = kind === item.kindKey;
          return (
            <Link
              key={item.kindKey}
              to={toTenant(item.path)}
              className="rounded-full px-3.5 py-1.5 font-semibold transition-colors"
              style={{
                backgroundColor: active ? 'var(--accent-tint)' : 'var(--bg-subtle)',
                color: active ? 'var(--accent-primary)' : 'var(--text-secondary)'
              }}
            >
              {item.label}
            </Link>
          );
        })}
      </footer>
    </PageTransition>
  );
}
