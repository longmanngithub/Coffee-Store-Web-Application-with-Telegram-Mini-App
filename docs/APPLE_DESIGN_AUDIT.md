# Apple Design Skill Post-Implementation Audit — Kampot Coffee

> Audited against: `.agents/skills/apple-design/SKILL.md`, `references/code-audit.md`, `references/cross-platform.md`, and `references/hig/`
> Verification basis: Source code inspection across all feature modules, automated Vitest/Testing Library suites, and live headless Chrome inspection across Desktop (`1280×800`) and Compact Mobile (`390×844`) in Light and Dark appearances.

---

## Design Review: Kampot Coffee Storefront, TMA & Staff Portal

### Summary
The Kampot Coffee SPA (`apps/web`) implements a cohesive, non-templated natural artisan aesthetic across Light (`#F9FAF8` stone canvas / `#FFFFFF` ceramic cards / `#007A3D` emerald accent) and Dark (`#0D120F` kiln forest / `#151C18` elevated surface / `#1FA362` accent) modes while respecting platform conventions across Standalone Web and Telegram Mini App.

**Design Thesis:** Guide a customer from browsing 160 drinks & bistro foods across 55 Phnom Penh locations to a customized, paid pickup order in minimal steps, anchored by the **Live Barista Cup Ticket**, **Concentric Floating Map Dock**, and **Foodpanda-Style Pickup Tracker**.

### Critical
*None remaining.* Status indicators always pair semantic icons with high-contrast text labels (`StatusBadge.tsx`), destructive actions require confirmation modals with explicit safe cancel controls, and all compact interactive controls enforce `>= 44px` hit targets.

---

## Cumulative Audit History & Improvements Resolved

### 1. Core Storefront, Navigation & Accessibility Foundations
- **Desktop vs. Mobile Navigation (`layout.md` & `tab-bars.md`):** Bottom floating dock (`CustomerShell.tsx`) renders strictly below `md:` (`<768px`), while regular desktop viewports (`>=768px`) place navigation cleanly in the top header and render a desktop footer with links to `/map`, **Terms of Service**, **Privacy Policy**, **Compliance & Allergens**, and **Staff Portal**.
- **Duplicate Back Navigation Inside Telegram (`cross-platform.md`):** `usePlatformBackButton` routes native Telegram `WebApp.BackButton` actions; in-DOM `<ChevronLeft>` back links render only when `!isTelegram`.
- **Sticky Mobile CTA Corner Overlap (`layout.md`):** Replaced floating rounded margins on mobile configurator CTA bars with edge-to-edge `--bg-canvas` sticky bars cleared above the mobile dock (`--mobile-dock-clearance`).
- **Reduced Transparency & Motion (`accessibility.md` & `code-audit.md`):** `.chrome-bar-top`, `.chrome-bar-bottom`, and `.modal-overlay-blur` in `global.css` provide `@media (prefers-reduced-transparency: reduce)` solid surface fallbacks, alongside global `@media (prefers-reduced-motion: reduce)` guards.

### 2. Sign in with Telegram, Verified Phone Collection & Barista Issue Alerts
- **Contrast Fix on Contact Chips (`color.md` & `accessibility.md` — High → Resolved):** Avoided low-contrast `#229ED9` blue label text on light surfaces in `StaffOrdersPage.tsx`; kept `@username` text in `--text-primary` and paired it with high-contrast icon tokens.
- **44px Mobile Touch Targets (`buttons.md` & `accessibility.md` — High → Resolved):** Upgraded contact chips, alert preset pills, and inline phone `Edit` / `Add` buttons to `min-h-[44px]` on mobile (`sm:min-h-[36px]` on desktop).
- **Zero-Friction Phone Sync & Alert Presets (`entering-data.md` & `modality.md`):** Exposed 1-tap `Use Telegram Phone` (`WebApp.requestContact`), `tel:` call cards, and rush-hour presets (*Out of Ingredient*, *Drink Question*, *Short Delay*) in the `Alert Customer…` modal.
- **Non-Blocking Deep-Link Telegram Login (`managing-accounts.md`):** Added an explicit `Open @<bot> in Telegram` link + `Cancel` inside the polling dialog so mobile Safari popup blockers never trap the user.

### 3. Account & Legal Hub, OpenFreeMap, Order Tracker & Receipt Printer
- **Apple Account-Style Profile & Legal Hub (`AuthPage.tsx`, `LegalPage.tsx`):** Grouped profile rows with clean separators, inline phone editing, Cross-Platform Account Linking cards, and dedicated **Terms of Service** (`/legal/terms`), **Privacy Policy** (`/legal/privacy`), and **Compliance, Cookies & Allergens** (`/legal/compliance`) routes.
- **Full-Bleed Interactive Pickup Tracker (`OrderDetailPage.tsx`, `OrderPickupMap.tsx`, `SlideToConfirmPickup.tsx`, `ReceiptPrinter.tsx`):** Replaced static detail cards with a draggable mobile sheet / desktop split panel over **MapLibre GL JS + OpenFreeMap** vector maps, custom animated `OrderStatusRing` SVG artwork, accessible slider/keyboard **Slide to Confirm Pickup**, and printable thermal receipt dialog with dedicated `@media print` rules.

### 4. Modular Configurator, Skeletons & Dual-Payment Checkout
- **Layout-Matched Skeletons (`PageSkeletons.tsx`):** Eliminated cumulative layout shift during lazy route loads and data fetches across all customer and staff routes using shimmer skeletons (`skeleton-shimmer`) matched to each page's exact card grid.
- **Smooth Animated Controls (`AnimatedSelect.tsx`, `PromoBanner.tsx`):** Added animated category dropdowns, spring-eased concentric dock indicator, accordion transitions, and reduced-motion safeguards.
- **Dual-Gateway Clarity (`CheckoutPage.tsx`):** Clearly separates optional real USD **CutLuy Bakong KHQR** (crisp inline ISO 18004 SVG QR + `scanned` state feedback + automatic fallback) from **Stripe Sandbox** (`SandboxNotice` + test-card disclosure), ensuring users always understand which environment is active.

---

## Remaining Manual Field Checks
- Physical iPhone/Android Telegram WebView verification of live `safeAreaInset` values, `WebApp.requestContact`, and live Stripe Sandbox / CutLuy KHQR webhook roundtrips in production.
