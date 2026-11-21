# Terms of Service — Kampot Coffee

> **Effective Date:** November 21, 2026  
> **Operator:** Kampot Coffee, Phnom Penh, Kingdom of Cambodia  
> **In-App Route:** `/legal/terms`

These Terms of Service govern your access to and use of the Kampot Coffee Web Store, Telegram Mini App, and Telegram Bot (collectively, the **"Service"**) for ordering specialty beverages and bistro food for counter pickup across our Phnom Penh branches.

---

## 1. Acceptance of Terms

By accessing or using the Service, you agree to be bound by these Terms of Service and our [Privacy Policy](./PRIVACY_POLICY.md) (and [Compliance, Cookies & Allergens](./COMPLIANCE.md)). If you do not agree to these Terms, please discontinue use of the Service immediately.

---

## 2. Accounts, Authentication & Cross-Platform Linking

- **Supported Sign-In Methods:** You may browse the menu freely as a guest, and sign in to place orders using:
  - **Email & Password** (enforcing password complexity rules, email verification, and password recovery),
  - **Google or Facebook OAuth** (when configured),
  - **Sign in with Telegram** on the Web via one-tap approval inside our Telegram bot (`t.me/<bot>?start=login_<token>`), or
  - **Automatic Telegram Mini App authentication** using cryptographically signed `initData`.
- **Account Security:** You are responsible for safeguarding your account credentials and for all activity performed under your account. Accounts are protected by brute-force login lockouts and endpoint rate limits.
- **Cross-Platform Account Linking:** You may link your Web account and Telegram Mini App account using a time-limited one-time link code or deep link (`?start=link_<code>`). Linking merges your active bag, verified phone number, and pickup order history into a unified customer profile. You may unlink Telegram at any time from the `/auth` Account page.

---

## 3. Menu, Modular Customizations, Pricing & Counter Pickup

- **Catalog & Customizations:** Our menu features **160 craft beverages and artisan bistro food items across 13 categories**, with modular customization options (temperature, cup size, milk alternatives, sweetness, ice level, add-ons, warming preferences, spreads, and barista notes up to 200 characters).
- **Authoritative USD Pricing:** All menu prices are stated in **United States Dollars (USD)** and enforced server-side in integer cents at checkout. Menu availability, item pricing, and operating hours across our **55 Phnom Penh pickup locations** are subject to change without prior notice.
- **Counter Pickup Fulfillment:** Orders are prepared fresh for in-person counter pickup at the Phnom Penh branch selected at checkout. Displayed preparation and travel times are estimates and may vary during peak hours.
- **Order Tickets & Pickup Confirmation:** Present your order ticket number (e.g., `#KC-1001`) at the branch counter to collect your order. Once your order status reaches **Ready for Pickup** (`ready_for_pickup`), you may confirm collection using the in-app **Slide to Confirm Pickup** control (`POST /api/orders/:orderId/confirm-pickup`) or ask baristas to mark it complete.

---

## 4. Payments (CutLuy Bakong KHQR & Stripe Sandbox) & Cancellations

- **Payment Methods:**
  - **CutLuy Bakong KHQR (USD):** Where configured on the server, you may pay using real Cambodian Bakong KHQR USD QR codes generated via CutLuy (`POST /api/orders/:orderId/cutluy-payment`).
  - **Stripe Sandbox (Test Mode):** Card checkout runs strictly in **Stripe Sandbox (`sk_test_` / `pk_test_`)** for test/demonstration checkout. Live Stripe keys are blocked by design at startup; no real payment cards are charged and no live Stripe settlement occurs in Sandbox mode.
- **Authoritative Webhook Confirmation:** Orders transition from `pending_payment` to `paid` only after cryptographic verification of the payment gateway webhook (`Stripe-Signature` or `X-CutLuy-Signature`).
- **Cancellations & Refunds:** Unpaid orders in `pending_payment` status may be canceled directly from the checkout flow (`POST /api/orders/:orderId/cancel-unpaid`), returning your items to your bag. Once payment succeeds and the order enters the bar queue (`paid` / `preparing`), any cancellation, substitution, or remake requests are handled directly by counter staff at your selected branch.

---

## 5. Barista Communications & Order Notifications

- **Required Contact Phone Number:** At checkout, you must provide a valid contact phone number (entered manually or imported via Telegram verified contact sharing) so baristas can call you or send an in-app **Barista Issue Alert** if an ingredient sells out or clarification is required.
- **Live Updates & Receipts:** Order status changes are streamed live via Server-Sent Events (SSE) and, when enabled/opted in, delivered through a single editable Telegram receipt message (updating in place through `paid` → `preparing` → `ready_for_pickup` → `completed` / `canceled`) and transactional SMTP emails.

---

## 6. Acceptable Use & Intellectual Property

- **Prohibited Conduct:** You agree not to misuse the Service, attempt unauthorized access to `/staff/*` portals or internal APIs, submit fraudulent or automated orders, bypass authentication or rate-limiting controls, or interfere with SSE streams or webhook endpoints.
- **Intellectual Property & Open-Source License:** Kampot Coffee trademarks, branding, copy, and visual designs remain the property of Kampot Coffee. The underlying application source code in this repository is licensed under the [MIT License](../LICENSE), subject to third-party library and map data licenses documented in [Compliance, Cookies & Allergens](./COMPLIANCE.md).

---

## 7. Disclaimers, Limitation of Liability & Governing Law

- The Service is provided on an **"as is"** and **"as available"** basis without warranties of uninterrupted availability.
- To the fullest extent permitted by applicable law, Kampot Coffee shall not be liable for indirect, incidental, or consequential damages resulting from network outages, third-party payment or messaging service interruptions (Stripe, CutLuy, Telegram, OAuth, or SMTP providers), or inaccurate browser geolocation estimates.
- These Terms of Service are governed by the laws of the **Kingdom of Cambodia**. Questions regarding these Terms may be directed to our Phnom Penh **BKK1 Flagship** counter (`#28 Street 306, Boeung Keng Kang 1, Phnom Penh`) or `support@kampotcoffee.local`.
