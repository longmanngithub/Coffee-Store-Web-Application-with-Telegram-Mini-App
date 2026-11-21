import { ChevronLeft } from 'lucide-react';
import { Link, NavLink, useNavigate } from 'react-router';
import { usePlatform, usePlatformBackButton } from '../../platform/context.js';

export type LegalDocKind = 'terms' | 'privacy' | 'compliance';

const EFFECTIVE_DATE = 'November 20, 2026';

const LEGAL_TABS: Array<{ kind: LegalDocKind; to: string; label: string }> = [
  { kind: 'terms', to: '/legal/terms', label: 'Terms & Conditions' },
  { kind: 'privacy', to: '/legal/privacy', label: 'Privacy Policy' },
  { kind: 'compliance', to: '/legal/compliance', label: 'Compliance' }
];

function LegalSection({
  title,
  children
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className="space-y-3 border-t pt-7"
      style={{ borderColor: 'var(--border-subtle)' }}
    >
      <h2
        className="font-display text-[1.0625rem] font-semibold tracking-tight"
        style={{ color: 'var(--text-primary)' }}
      >
        {title}
      </h2>
      <div
        className="space-y-3 text-[0.9375rem] leading-[1.68]"
        style={{ color: 'var(--text-secondary)' }}
      >
        {children}
      </div>
    </section>
  );
}

function TermsDocument() {
  return (
    <article className="space-y-7">
      <p className="text-[0.9375rem] leading-[1.68]" style={{ color: 'var(--text-secondary)' }}>
        These Terms &amp; Conditions govern your use of the Kampot Coffee Web Store and Telegram
        Mini App for ordering specialty coffee pickup across our Phnom Penh branches. Payments in
        this deployment operate in Stripe Sandbox (test mode) for demonstration purposes.
      </p>

      <LegalSection title="Acceptance of Terms">
        <p>
          By accessing or using the Kampot Coffee Web Store or Telegram Mini App (collectively, the
          &ldquo;Service&rdquo;), operated by Kampot Coffee in Phnom Penh, Kingdom of Cambodia, you
          agree to these Terms &amp; Conditions and our{' '}
          <Link
            to="/legal/privacy"
            className="font-medium underline underline-offset-4"
            style={{ color: 'var(--text-primary)' }}
          >
            Privacy Policy
          </Link>
          . If you do not agree, discontinue use of the Service.
        </p>
      </LegalSection>

      <LegalSection title="Accounts & Cross-Platform Linking">
        <p>
          You may sign in with email and password, Google or Facebook OAuth, or automatically inside
          the Telegram Mini App. You are responsible for maintaining the security of your
          credentials and for all activity under your account.
        </p>
        <p>
          Linking your Web account and Telegram Mini App with a one-time link code merges your
          active bag and pickup order history into one profile. You may unlink Telegram at any time
          from your Account page.
        </p>
      </LegalSection>

      <LegalSection title="Menu, Pricing & Counter Pickup">
        <p>
          All menu prices are stated in United States Dollars (USD) and reflect any selected drink
          modifiers (size, milk alternative, extra espresso shots, and toppings). Menu availability
          and branch operating hours are subject to change without prior notice.
        </p>
        <p>
          Orders are prepared fresh for in-person counter pickup at the Phnom Penh branch you choose
          at checkout. Preparation times shown in the app are estimates and may vary during peak
          hours. Present your order ticket number (e.g., <code>#KC-…</code>) at the counter to
          collect your order.
        </p>
      </LegalSection>

      <LegalSection title="Sandbox Payments & Cancellations">
        <p>
          This deployment operates exclusively in{' '}
          <strong style={{ color: 'var(--text-primary)' }}>Stripe Sandbox (test mode)</strong>. No
          real payment cards are charged and no live financial settlement occurs. Live Stripe keys
          are blocked by design.
        </p>
        <p>
          Unpaid orders can be canceled directly from checkout before payment confirmation. Once an
          order is confirmed and enters barista preparation, cancellation or remake requests are
          handled in person by counter staff.
        </p>
      </LegalSection>

      <LegalSection title="Acceptable Use & Intellectual Property">
        <p>
          You agree not to misuse the Service, attempt unauthorized access to staff portals or APIs,
          submit fraudulent orders, or disrupt live order streams. All Kampot Coffee branding,
          copy, cup ticket layouts, and software remain the property of Kampot Coffee or their
          respective licensors.
        </p>
      </LegalSection>

      <LegalSection title="Disclaimers & Governing Law">
        <p>
          The Service is provided on an &ldquo;as is&rdquo; and &ldquo;as available&rdquo; basis.
          To the fullest extent permitted by law, Kampot Coffee is not liable for indirect or
          consequential damages arising from network outages, third-party service interruptions, or
          inaccurate location readings.
        </p>
        <p>
          These Terms are governed by the laws of the Kingdom of Cambodia. Questions may be
          directed to our Phnom Penh flagship counter or{' '}
          <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
            support@kampotcoffee.local
          </span>
          .
        </p>
      </LegalSection>
    </article>
  );
}

function PrivacyDocument() {
  return (
    <article className="space-y-7">
      <p className="text-[0.9375rem] leading-[1.68]" style={{ color: 'var(--text-secondary)' }}>
        We collect only the information required to sign you in, prepare your coffee pickup orders,
        and deliver live status updates. We do not sell personal data, store payment card numbers,
        or persist GPS coordinates on our servers.
      </p>

      <LegalSection title="Information We Collect">
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong style={{ color: 'var(--text-primary)' }}>Account &amp; Profile:</strong>{' '}
            Display name, email address, verification status, hashed password (email sign-up),
            OAuth identifiers (Google or Facebook), and Telegram user ID, username, and name when
            using the Telegram Mini App.
          </li>
          <li>
            <strong style={{ color: 'var(--text-primary)' }}>Orders &amp; Pickup:</strong> Selected
            drinks, modifiers, special instructions, pickup counter name, chosen Phnom Penh branch,
            and payment status metadata.
          </li>
          <li>
            <strong style={{ color: 'var(--text-primary)' }}>Optional Location:</strong> If you
            grant GPS permission on the Store Map, coordinates are used strictly in your browser to
            sort branches by distance and estimate walking time. Coordinates are never sent to or
            stored on Kampot Coffee servers.
          </li>
          <li>
            <strong style={{ color: 'var(--text-primary)' }}>Sessions &amp; Preferences:</strong>{' '}
            Essential HttpOnly authentication cookies (Web), an in-memory session token (Telegram
            Mini App), and your preferred pickup branch stored in browser{' '}
            <code>localStorage</code>.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="How We Use Information">
        <ul className="list-disc space-y-2 pl-5">
          <li>Authenticate your account across Web and Telegram Mini App sessions.</li>
          <li>Send your drink specifications and pickup name to baristas for preparation.</li>
          <li>
            Deliver real-time order updates via Server-Sent Events (SSE) and, only when you opt in,
            Telegram direct message notifications.
          </li>
          <li>Maintain service integrity, enforce operating hours, and prevent abuse.</li>
        </ul>
      </LegalSection>

      <LegalSection title="Third-Party Services">
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong style={{ color: 'var(--text-primary)' }}>Stripe:</strong> Hosts the embedded
            Payment Element and handles sandbox payment processing. Card details go directly to
            Stripe.
          </li>
          <li>
            <strong style={{ color: 'var(--text-primary)' }}>Telegram:</strong> Provides signed
            Mini App initialization data (<code>initData</code>) and optional bot notifications.
          </li>
          <li>
            <strong style={{ color: 'var(--text-primary)' }}>Google &amp; Meta (Facebook):</strong>{' '}
            Optional OAuth identity providers when you choose social sign-in.
          </li>
          <li>
            <strong style={{ color: 'var(--text-primary)' }}>
              OpenFreeMap, OpenStreetMap &amp; Nominatim:
            </strong>{' '}
            Provides vector map tiles (OpenFreeMap) and optional Phnom Penh address geocoding
            (Nominatim) on the Store Map.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="Security & Data Retention">
        <p>
          Web sessions rely on HttpOnly cookies; Telegram sessions are verified with HMAC-SHA256
          and held strictly in memory (never written to <code>localStorage</code>). Order records
          are retained so you can review digital receipts and past pickup tickets.
        </p>
      </LegalSection>

      <LegalSection title="Your Rights & Controls">
        <p>
          You may access, correct, or request deletion of your account data, unlink Telegram at any
          time from your{' '}
          <Link
            to="/auth"
            className="font-medium underline underline-offset-4"
            style={{ color: 'var(--text-primary)' }}
          >
            Account page
          </Link>
          , or revoke Telegram bot messaging permissions inside Telegram settings. For data export
          or deletion requests, contact{' '}
          <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
            privacy@kampotcoffee.local
          </span>
          .
        </p>
      </LegalSection>
    </article>
  );
}

function ComplianceDocument() {
  const disclosures: Array<{ label: string; value: string }> = [
    { label: 'Cookies', value: 'Strictly essential auth session only — no ad trackers' },
    { label: 'Local Storage', value: 'Preferred pickup branch (kampot_pickup_location_id)' },
    { label: 'Payment Environment', value: 'Stripe Sandbox (pk_test_ only, PCI-DSS via Stripe)' },
    { label: 'GPS Geolocation', value: 'Optional, browser-only — never persisted to server' },
    { label: 'Map Engine', value: 'OpenFreeMap + MapLibre GL JS (OpenStreetMap ODbL)' }
  ];

  return (
    <article className="space-y-7">
      <p className="text-[0.9375rem] leading-[1.68]" style={{ color: 'var(--text-secondary)' }}>
        Summary of Kampot Coffee&rsquo;s cookie and storage practices, food allergen disclosures,
        payment security scope, Telegram messaging consent, and open-source map attributions.
      </p>

      {/* Clean At-a-Glance Disclosure Table */}
      <div
        className="surface-card overflow-hidden rounded-2xl divide-y"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        {disclosures.map((row) => (
          <div
            key={row.label}
            className="flex flex-col gap-0.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <span className="text-[0.875rem] font-medium" style={{ color: 'var(--text-primary)' }}>
              {row.label}
            </span>
            <span className="text-[0.875rem] sm:text-right" style={{ color: 'var(--text-secondary)' }}>
              {row.value}
            </span>
          </div>
        ))}
      </div>

      <LegalSection title="Cookie & Storage Notice">
        <p>
          Kampot Coffee uses strictly essential session cookies to keep you signed in on the Web
          Store and a single browser <code>localStorage</code> key (
          <code>kampot_pickup_location_id</code>) to remember your preferred Phnom Penh branch. We
          do not set advertising pixels, behavioral analytics cookies, or third-party marketing
          trackers.
        </p>
      </LegalSection>

      <LegalSection title="Allergen & Dietary Notice">
        <p>
          Our espresso bars prepare beverages with{' '}
          <strong style={{ color: 'var(--text-primary)' }}>
            dairy milk, oat, soy, tree nuts (almond and coconut), and flavored syrups
          </strong>{' '}
          using shared equipment. Although our baristas take care with plant-based and custom
          requests, we cannot guarantee an allergen-free environment. Please include allergy notes
          in Special Instructions and inform your barista at pickup.
        </p>
        <p>
          Espresso-based drinks and cold brews naturally contain caffeine. Adding extra espresso
          shots increases caffeine content per beverage.
        </p>
      </LegalSection>

      <LegalSection title="Payment Security & Sandbox Compliance">
        <p>
          Checkout fields are hosted inside Stripe Elements&rsquo; PCI-DSS Level 1 compliant
          iframe. Kampot Coffee never handles, logs, or stores raw card numbers or security codes.
          This deployment strictly enforces Stripe Sandbox test keys (<code>pk_test_</code> /{' '}
          <code>sk_test_</code>) and blocks live keys automatically.
        </p>
      </LegalSection>

      <LegalSection title="Telegram Mini App & Notification Consent">
        <p>
          Inside Telegram, authentication relies on cryptographically verified{' '}
          <code>initData</code>. Direct bot messages (such as order-ready alerts) are strictly
          opt-in and only sent after you grant write permission in Telegram.
        </p>
      </LegalSection>

      <LegalSection title="Open-Source Map & Software Attributions">
        <p>
          Interactive Phnom Penh store maps are powered by{' '}
          <a
            href="https://openfreemap.org"
            target="_blank"
            rel="noreferrer"
            className="font-medium underline underline-offset-4"
            style={{ color: 'var(--text-primary)' }}
          >
            OpenFreeMap
          </a>{' '}
          and rendered with{' '}
          <a
            href="https://maplibre.org"
            target="_blank"
            rel="noreferrer"
            className="font-medium underline underline-offset-4"
            style={{ color: 'var(--text-primary)' }}
          >
            MapLibre GL JS
          </a>{' '}
          using OpenMapTiles vector schemas and map data &copy;{' '}
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noreferrer"
            className="font-medium underline underline-offset-4"
            style={{ color: 'var(--text-primary)' }}
          >
            OpenStreetMap contributors
          </a>{' '}
          (ODbL). Optional address geocoding uses Nominatim.
        </p>
      </LegalSection>
    </article>
  );
}

export function LegalPage({ kind }: { kind: LegalDocKind }) {
  const navigate = useNavigate();
  const { isTelegram } = usePlatform();

  usePlatformBackButton(true, () => navigate(-1));

  const title =
    kind === 'terms'
      ? 'Terms & Conditions'
      : kind === 'privacy'
        ? 'Privacy Policy'
        : 'Compliance, Cookies & Allergens';

  return (
    <div className="w-full space-y-6 py-2">
      {!isTelegram ? (
        <Link
          to="/auth"
          className="inline-flex min-h-[36px] items-center gap-1 text-[0.875rem] font-medium hover:underline"
          style={{ color: 'var(--accent-primary)' }}
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          <span>Account</span>
        </Link>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* Document Switcher — Mobile pill bar / Desktop sticky sidebar */}
        <nav
          aria-label="Legal documents"
          className="grid grid-cols-3 rounded-xl p-1 lg:col-span-3 lg:sticky lg:top-20 lg:grid-cols-1 lg:gap-1 lg:rounded-2xl lg:p-1.5"
          style={{ backgroundColor: 'var(--bg-subtle)' }}
        >
          {LEGAL_TABS.map(({ kind: tabKind, to, label }) => (
            <NavLink
              key={tabKind}
              to={to}
              className="flex min-h-[38px] items-center justify-center rounded-lg px-3 py-2 text-center text-[0.8125rem] font-semibold transition-colors lg:justify-start lg:text-left"
              style={({ isActive }) => ({
                backgroundColor: isActive ? 'var(--bg-surface)' : 'transparent',
                color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)'
              })}
            >
              {label}
            </NavLink>
          ))}
        </nav>

        {/* Editorial Document Container */}
        <div className="surface-card rounded-2xl p-6 sm:p-9 space-y-6 lg:col-span-9">
          <header className="space-y-2">
            <h1 className="font-display text-[1.625rem] font-semibold tracking-tight sm:text-[1.875rem]">
              {title}
            </h1>
            <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              Effective {EFFECTIVE_DATE} · Kampot Coffee, Phnom Penh
            </p>
          </header>

          {kind === 'terms' ? (
            <TermsDocument />
          ) : kind === 'privacy' ? (
            <PrivacyDocument />
          ) : (
            <ComplianceDocument />
          )}
        </div>
      </div>
    </div>
  );
}
