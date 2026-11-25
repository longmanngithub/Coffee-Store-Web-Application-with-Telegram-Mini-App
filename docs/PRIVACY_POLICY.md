# Privacy Policy — Kampot Coffee

> **Effective Date:** November 21, 2026  
> **Operator:** Kampot Coffee, Phnom Penh, Kingdom of Cambodia  
> **In-App Route:** `/legal/privacy`

Kampot Coffee collects only the personal data strictly necessary to authenticate your account, prepare your coffee and bistro food pickup orders, notify you of order progress or ingredient issues, and protect the security of the platform. **We do not sell personal data, store raw payment card numbers, or persist GPS coordinates on our servers.**

---

## 1. Information We Collect

1. **Account & Identity Profile:**
   - **Web Accounts (Better Auth):** Display name, email address, email verification status, profile avatar URL (if supplied by OAuth), scrypt-hashed password (never stored in plaintext), and Google or Facebook OAuth account identifiers when you choose social sign-in.
   - **Telegram Accounts:** Telegram numeric user ID, Telegram username (`@handle`), display name, and `allows_write_to_pm` messaging permission flag.
   - **Contact Phone Number:** Phone number entered during registration, profile editing, checkout, or shared via Telegram's verified contact flow (`WebApp.requestContact` / `/phone`).
2. **Orders, Bag & Fulfillment Snapshots:**
   - Active cart selections, ordered items, selected modifiers, barista special instructions (up to 200 characters), pickup counter name, contact phone snapshot, chosen Phnom Penh branch snapshot, order status history (`order_status_events`), and payment metadata (`provider`, Stripe PaymentIntent ID or CutLuy KHQR payment ID, amount, and status).
3. **Optional Browser-Only Location Data:**
   - On the Store Map (`/map`) and checkout pickup picker, you may optionally grant browser GPS permission (`geolocation`). Coordinates are processed **strictly inside your browser** to compute Haversine distance to our 55 Phnom Penh branches and estimate travel time. **GPS coordinates are never transmitted to or stored on Kampot Coffee servers.**
4. **Sessions, Security Logs & Preferences:**
   - Essential `HttpOnly` session cookies (`better-auth.session_token`, `coffee_tg_web_sid`, and short-lived login nonce cookies) on Web, an in-memory Bearer token in the Telegram Mini App, SHA-256 hashed IP/account rate-limit, lockout, and replay-guard counters (stored in Redis/Valkey in shared deployments or process memory in single-node local development) for abuse prevention without storing raw tokens or credentials, and your selected pickup branch ID (`kampot_pickup_location_id`) in browser `localStorage`.

---

## 2. How We Use Information

- **Authentication & Cross-Platform Sync:** Verify Web credentials, OAuth callbacks, Telegram Mini App `initData`, and deep-link sign-in/account-linking requests.
- **Order Preparation & Fulfillment:** Display your item customizations, pickup name, and selected Phnom Penh branch to baristas in the Staff Queue (`/staff/orders`).
- **Barista Issue Outreach:** Expose your contact phone number (`tel:` link) and Telegram handle to authorized staff so they can contact you or issue a real-time **Barista Issue Alert** (`POST /api/staff/orders/:orderId/alert`) when clarification is needed.
- **Live Order Updates & Receipts:** Stream order state transitions over Server-Sent Events (SSE), edit your single live Telegram receipt message (`editMessageText`) when bot write access is granted, and send transactional SMTP emails (verification, password resets, order status receipts, and barista issue alerts).
- **Security & Fraud Prevention:** Enforce password strength checks, 5-attempt login lockouts, CORS/Origin CSRF checks, endpoint rate limits, and cryptographic webhook signature verification.

---

## 3. Third-Party Services & Subprocessors

| Service / Provider | Purpose | Data Shared |
|---|---|---|
| **Stripe (Sandbox)** | Embedded Payment Element & test-mode card processing | Payment amount, order reference (`orderId`, `orderNumber`), and card details entered directly inside Stripe's PCI-DSS Level 1 iframe |
| **CutLuy (Bakong KHQR)** | Cambodian USD Bakong QR payment generation & webhooks (when configured) | Order amount (`totalCents`), order number, and webhook status events |
| **Telegram Bot & Mini App Platform** | Cryptographic `initData` auth, deep-link login/linking, contact sharing, and opt-in order receipt DMs | Telegram user ID, username, order summary, and receipt status updates |
| **Google & Meta (Facebook)** | Optional Web OAuth sign-in | OAuth authorization tokens and basic profile (name, email, avatar) |
| **Supabase (PostgreSQL & Storage)** | Managed PostgreSQL 16 database (with RLS enabled) and `drink-images` storage bucket | All persisted application records and uploaded product/banner imagery |
| **Gmail SMTP (Nodemailer)** | Transactional email delivery (when configured) | Recipient email, display name, verification/reset links, order receipts, and barista alerts |
| **OpenFreeMap / OpenStreetMap / Nominatim** | Vector map tiles (`tiles.openfreemap.org`) and optional Phnom Penh address geocoding | Map tile requests and user-submitted address search queries (no user account identifiers) |

---

## 4. Security Controls & Data Retention

- **Credential & Token Protection:** Passwords are salted and hashed with `scrypt`; raw session tokens and link/login tokens are stored only as cryptographic hashes (`SHA-256` in `sessions`, `account_link_tokens`, and `telegram_login_tokens`).
- **Cookie & WebView Isolation:** Web authentication uses `HttpOnly`, `SameSite=Lax` cookies (`Secure` over HTTPS) paired with `Origin`/`Referer` validation on mutations. Telegram Mini App sessions avoid third-party cookie drops by keeping an in-memory Bearer token (never persisted to `localStorage`).
- **Database Isolation:** Row-Level Security (`.enableRLS()`) is enabled across all PostgreSQL application tables so direct PostgREST/anon access is denied by default.
- **Log Redaction:** Server structured logs (`pino`) automatically redact `Authorization` headers, `Cookie` headers, passwords, session tokens, and raw `initData`.
- **Retention:** Order records and status audit events are retained to provide digital receipts, order history, and operational accounting; temporary authentication/linking tokens expire automatically within 5–30 minutes.

---

## 5. Your Rights & Controls

- **Update or Correct Data:** Edit your contact phone number at any time from your `/auth` Account page or during checkout.
- **Unlink Platforms:** Disconnect your Telegram identity from your Web profile anytime via **Unlink Telegram** on `/auth`.
- **Manage Notifications:** Revoke bot messaging permissions inside Telegram settings at any time, or disable browser geolocation access in your device/browser site settings.
- **Export or Deletion Requests:** Contact `privacy@kampotcoffee.local` or speak with our management team at our Phnom Penh BKK1 Flagship counter to request access, export, or deletion of your account data.
