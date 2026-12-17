# Design System & UX Specification — Kampot Coffee

> Status: **Production UI**
> Grounded in: Apple Human Interface Guidelines & Kampot Coffee Botanical Design System
> Brand direction: **`Kampot Coffee`** — Natural Kampot botanical emerald + crisp neutral canvas; Brand-first Light + Dark appearance

---

## 1. Design Thesis & Point of View

- **Single Job:** Guide a customer from browsing 160 drinks & bistro foods across 55 Phnom Penh branches to a customized, paid pickup or delivery order in seconds, then track preparation or courier transit live until verified handoff.
- **Material Vernacular:** Crisp botanical stone canvas (`#F9FAF8`), pure ceramic cards (`#FFFFFF`), muted foliage frames (`#EEF1EA`), deep espresso-charcoal ink (`#161E19`), and Kampot emerald cedar green (`#007A3D`) with warm roasted-amber price accents (`#D96B1B`). Dark mode shifts cleanly to deep kiln forest (`#0D120F` canvas, `#151C18` elevated cards, `#F2F6F3` crisp bone text, `#1FA362` accent, and `#F4974C` price accent).
- **Signature Elements:**
  - **Live Barista Cup Ticket (`CupTicket.tsx`):** Unified modifier stack carried consistently across Drink Configurator → Bag → Checkout → Order Tracker → Staff Pickup Queue / KDS.
  - **Concentric Floating Mobile Dock (`CustomerShell.tsx`):** Floating pill dock (`max-w-[344px]`) with sliding active pill indicator and a pop-out circular center **Map** button (`54×54px`).
  - **Order Tracker & Thermal Receipt Printer (`OrderDetailPage.tsx`, `ReceiptPrinter.tsx`):** Full-bleed interactive OpenFreeMap sheet (branch pickup map or live delivery tracking map) with draggable detail card, animated SVG status ring (`OrderStatusArtwork.tsx`), **Slide to Confirm Pickup** (`SlideToConfirmPickup.tsx`, recording non-completing customer acknowledgment alongside 6-digit staff PIN/QR verification), and serrated-edge animated thermal receipt popup with native `@media print` styling.
- **Purposeful Motion (`global.css`):** Smooth GPU-accelerated transitions (`cardReveal`, `tabPanelEnter`, `dropdownOpen`, `fpProgressSweep`, `receiptPaperFeed`, `skeletonShimmer`) paired with full `@media (prefers-reduced-motion: reduce)` and `@media (prefers-reduced-transparency: reduce)` overrides.

---

## 2. Color Tokens (`apps/web/src/styles/tokens.css`)

### Light Mode (Botanical Stone)

| CSS Token | Value | Role |
|---|---|---|
| `--bg-canvas` | `#F9FAF8` | Primary page canvas |
| `--bg-surface` | `#FFFFFF` | Cards, sheets, configurator panels, tickets |
| `--bg-subtle` | `#F2F4F0` | Unselected pills, input wells, segmented controls |
| `--bg-product-tile` | `#EEF1EA` | Product image container frames |
| `--border-subtle` | `rgba(24, 32, 27, 0.08)` | Hairline dividers & card borders |
| `--text-primary` | `#161E19` | Headings, product titles, primary copy |
| `--text-secondary` | `#5E6B63` | Descriptions, modifier summaries, captions |
| `--accent-primary` | `#007A3D` | Primary CTAs, active tabs, selected borders/fills |
| `--on-accent` | `#FFFFFF` | Text/icons on `--accent-primary` |
| `--accent-hover` | `#006130` | Pointer hover/pressed CTA state |
| `--accent-tint` | `rgba(0, 122, 61, 0.1)` | Active nav pill & subtle highlight fills |
| `--price-accent` | `#D96B1B` | Price tags & highlighted totals |
| `--signal-ready` | `#007A3D` | `Paid` / `Ready for Pickup` / `Open` status |
| `--signal-preparing` | `#B45309` | `Preparing` / Sandbox notice / Barista Alert |
| `--signal-danger` | `#C53030` | Destructive actions, `Sold Out`, `Closed`, errors |

### Dark Mode (Deep Kiln Forest — `@media (prefers-color-scheme: dark)` & `[data-theme='dark']`)

| CSS Token | Value | Role |
|---|---|---|
| `--bg-canvas` | `#0D120F` | Base dark background |
| `--bg-surface` | `#151C18` | Elevated cards, sheets, tickets |
| `--bg-subtle` | `#1E2822` | Unselected chips, segmented wells |
| `--bg-product-tile` | `#1B241F` | Product image tile background |
| `--border-subtle` | `rgba(242, 246, 243, 0.09)` | Dark borders & dividers |
| `--text-primary` | `#F2F6F3` | Primary copy & headings |
| `--text-secondary` | `#9FB0A5` | Secondary descriptions & labels |
| `--accent-primary` | `#1FA362` | Primary CTAs & links |
| `--on-accent` | `#071A10` | Text/icons on `--accent-primary` |
| `--accent-hover` | `#2BB872` | Pointer hover/pressed CTA state |
| `--price-accent` | `#F4974C` | Price tags in dark mode |
| `--signal-ready` | `#34D399` | `Paid` / `Ready for Pickup` / `Open` status |
| `--signal-preparing` | `#F59E0B` | `Preparing` / Sandbox notice / Barista Alert |
| `--signal-danger` | `#F87171` | Destructive / `Sold Out` / `Closed` / errors |

### Appearance & Safe-Area Rules
- **Web & TMA Theme Sync:** Follows `prefers-color-scheme` on Web and `WebApp.colorScheme` inside Telegram (`platform/telegram.ts` syncs `setHeaderColor`, `setBackgroundColor`, and `setBottomBarColor`).
- **Safe Areas:** `--safe-top`, `--safe-bottom`, `--safe-left`, `--safe-right` merge `env(safe-area-inset-*)` with Telegram's `--tg-safe-*` variables; `CustomerShell` reserves `--mobile-dock-clearance` (`calc(5.75rem + var(--safe-bottom))`).
- **High Contrast:** `@media (prefers-contrast: more)` tightens `--border-subtle` and deepens `--text-secondary`.

---

## 3. Typography, Khmer Script & System-Wide Localization

- **UI & Display Font (`--font-sans` / `--font-display`):** `'Plus Jakarta Sans', 'Kantumruy Pro', 'Noto Sans Khmer', -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif`
- **Editorial Serif Utility (`--font-serif`):** `'Fraunces', 'Kantumruy Pro', Georgia, serif`
- **Ticket / Numeric Utility (`--font-mono`):** `ui-monospace, 'SF Mono', SFMono-Regular, Menlo, monospace` with `font-variant-numeric: tabular-nums` on all prices, counters, and `#KC-1001` ticket IDs.
- **Khmer (`kh`) Readability & System-Wide Translation:** Switching to Khmer sets `:root[lang='kh']` (`line-height: 1.65` for Khmer stacked subscripts and diacritics) and layers explicit `UI_DICTIONARIES` (`packages/shared/src/i18n.ts`), a curated 2,039-phrase / 31-pattern dictionary (`packages/shared/src/khmerPhrases.ts`), and a React-safe lossless `MutationObserver` + `WeakMap` DOM/attribute translator (`apps/web/src/lib/khmerDomTranslator.ts`) wired into `I18nProvider` so every storefront, auth, legal, and staff page toggles cleanly between `EN` and `KH`.

---

## 4. Screen Inventory & Responsive Layout

### Customer Storefront (`CustomerShell.tsx`)
- **Top Bar:** `BrandMark`, desktop navigation (`Menu`, `Orders`, `Map`, `Bag` with pop badge, `Account` / `Sign In`), and `StoreOpenBadge` (`Open` / `Closed`).
- **Desktop Footer (`>=768px`, Web only, hidden on full-bleed `/map` & `/orders/:orderId`):** Store info, `View Map`, `Terms of Service` (`/legal/terms`), `Privacy Policy` (`/legal/privacy`), `Compliance & Allergens` (`/legal/compliance`), and `Staff Portal` (`/staff/dashboard`).
- **Mobile & TMA Dock (`<768px`, hidden on `/orders/:orderId`):** Concentric floating pill dock (`Home`, `Orders`, pop-out `Map`, `Bag`, `Account` / `Sign In`).

### Customer Routes
1. **`/` (`MenuPage.tsx`):** Store pickup strip with branch switcher (`PickupLocationPickerModal`), `PromoBanner` carousel (`espresso` / `cream` themes), `ComboBannerCarousel`, scrollable 13-category tabs + animated `AnimatedSelect` filter, search box, infinite-scroll product grid (`useInfiniteScroll`).
2. **`/drink/:slug` (`DrinkDetailPage.tsx`):** Two-column desktop / sticky mobile configurator dynamically rendering bound option groups (hiding `Ice Level` and `Salted Cold Foam` when `Hot` is selected), food warming/spread options, barista note (`0/200`), live `CupTicket`, quantity stepper, and `Add to Cart · $X.XX`.
3. **`/combo/:slug` (`ComboDetailPage.tsx`):** Configurable combo bundle builder with slot-level item/modifier selection and live bundle pricing.
4. **`/cart` (`CartPage.tsx`):** Server-persisted bag with single-item and combo unit cards, modifier summaries, quantity steppers, remove action with toast, empty state, and `Continue to Checkout` (automatic guest session creation or sign-in).
5. **`/checkout` (`CheckoutPage.tsx`):** `pickup | delivery` fulfillment switcher, branch picker (`PickupLocationPickerModal`) or lazy-loaded delivery address pin picker (`DeliveryAddressPickerModal` + `DeliveryLocationMiniMap`), editable `Pickup Name` & required `Contact Phone` (with 1-tap `Use Telegram Phone` in TMA), live ETA estimate (`estimateOrderPrepMinutes`), promo codes, loyalty points & prepaid Drink Pass redemption, USD/KHR dual currency, and multi-method payment selector:
   - **CutLuy Bakong KHQR (USD):** Renders inline crisp SVG QR (`encodeQrMatrix`), `scanned` indicator, external checkout button, and live SSE auto-redirect on `payment.completed` (with graceful fallback to Stripe Sandbox if unconfigured or quota exceeded).
   - **Cash / External KHQR / COD:** Counter or delivery handover payment verified by staff (`staff_verified`).
   - **Stripe Sandbox:** `SandboxNotice` banner + expandable test cards + embedded Stripe `PaymentElement`.
6. **`/map` (`StoreMapPage.tsx`):** Full-bleed **MapLibre GL JS + OpenFreeMap** vector map across all 55 Phnom Penh branches, browser-only GPS nearest-open-branch detection, Nominatim address search, and branch selection cards.
7. **`/orders` (`OrdersPage.tsx`) & `/orders/:orderId` (`OrderDetailPage.tsx`):** Active/past order cards, reorder diff modal (`ReorderAction`), full-bleed pickup or live delivery tracking map + draggable bottom sheet / desktop left panel, animated SVG `OrderStatusArtwork`, Barista Issue Alert notice, 6-digit Pickup/Delivery PIN & QR card, **Slide to Confirm Pickup** acknowledgment (`SlideToConfirmPickup.tsx`), `ReceiptPrinter` modal, and TMA `Enable Pickup Alerts` (`requestWriteAccess()`).
8. **`/rewards` (`LoyaltyPage.tsx`):** Loyalty points, stamp cards, claimable reward vouchers, prepaid Drink Passes, and pass purchase history in EN/KH.
9. **`/pages/:slug` (`StorefrontCmsPage.tsx`):** Published CMS editorial and campaign pages.
10. **`/auth` (`AuthPage.tsx`, `ForgotPasswordPage.tsx`, `ResetPasswordPage.tsx`):**
    - Signed-out: Sign In / Create Account tabs, `PasswordStrengthMeter`, Email OTP, **Continue with Telegram** deep-link modal, **Continue with Google**, **Continue with Facebook**, and agreement links to **Terms of Service**, **Privacy Policy**, and **Compliance & Allergens**.
    - Signed-in: `Account` | `Favorites` tabs, Apple Account-style grouped list (avatar/initials, email verification banner, inline editable contact phone + `Use Telegram Phone`, TOTP MFA setup, active session management, saved delivery addresses, privacy consent/export/anonymization controls, Cross-Platform Account Linking section, and `Legal & Compliance` disclosure rows).
11. **`/legal/*` (`LegalPage.tsx`):** Bilingual (`EN` / `KH`) legal & compliance hub with mobile tab switcher / desktop sticky sidebar for **Terms of Service** (`/legal/terms`), **Privacy Policy** (`/legal/privacy`), and **Compliance, Cookies & Allergens** (`/legal/compliance`).

### Staff & Admin Portal (`/staff/*` — `StaffShell.tsx` & Standalone Kiosk/Onboard)
- **Auto-Collapsing Desktop Rail (`StaffShell.tsx`):** Zero-shift fixed `72px` collapsed icon rail that expands smoothly on hover/focus to a `276px` floating overlay (with a `w-[47px]` fixed left icon column across every row so icons never shift horizontally, plus `no-scrollbar` overflow). Features a single unified `h-10` flush `variant="ghost"` branch selector (stripping the repeated `Kampot Coffee — ` prefix) paired with a pin/lock toggle, and a compact 2-row footer (`Customer Storefront` pill + `h-11` profile pill keeping the rounded avatar visible when collapsed and revealing `KH`/`EN` + Sign Out via an `absolute right-1.5` overlay when expanded).
1. **`/staff/login` (`StaffLoginPage.tsx`):** Staff/Admin email/password sign-in (with TOTP MFA step when enabled).
2. **`/staff/dashboard` (`StaffDashboardPage.tsx`):** Executive/staff KPI overview, interactive charts, Web vs. Telegram vs. POS split, queue breakdown, and CutLuy KHQR quota meter.
3. **`/staff/orders` (`StaffOrdersPage.tsx`):** Live SSE pickup/delivery queue (`Paid` | `Preparing` | `Ready for Pickup` | `Exceptions`), customer contact chips (`tel:` + `@username`), **Alert Customer…** modal, atomic progression buttons, 6-digit PIN/QR handoff verification, and stage-gated cancel/refund modals.
4. **`/staff/kds` (`StaffKdsPage.tsx`):** Multi-station Kitchen Display System (`espresso_bar`, `cold_bar`, `bakery_kitchen`, `pack_handoff`) with optimistic versioned bumps and reconnect sync.
5. **`/staff/pos` (`StaffPosPage.tsx`):** Counter POS order entry, cash register session open/close/movements, and Drink vs. Prepaid Pass settlement reconciliation.
6. **`/staff/availability` (`StaffAvailabilityPage.tsx`):** Instant Sold-Out / Restock switches across all 160 items, option values, live makeable servings, and equipment telemetry/override controls.
7. **`/staff/inventory` (`StaffInventoryPage.tsx`):** FEFO stock & lots, FIFO cost layers, suppliers & purchase orders, warehouse-to-branch transfers, batch prep, physical counts, and waste logs.
8. **`/staff/menu` (`StaffMenuPage.tsx`):** Full catalog CRUD, combo bundles, recipe presets, inline modular `OptionCatalogEditor`, `StaffDiscountManagerPanel`, CMS pages, and `ImageUploadField` (uploads directly to Supabase Storage or Data URLs).
9. **`/staff/loyalty` (`StaffLoyaltyPage.tsx`):** Loyalty program configuration, pass plan management, cash/KHQR pass payment verification, and refund claims.
10. **`/staff/operations` (`StaffOperationsPage.tsx`) & `/staff/kiosk` (`BranchKioskPage.tsx`):** Scheduling, leave/swaps, attendance & external payroll exports, tip pools, training & performance reviews, versioned SOP checklists, equipment maintenance lockouts, and dedicated paired branch tablet PIN/QR punch kiosk.
11. **`/staff/delivery` (`StaffDeliveryDispatchPage.tsx`), `/staff/driver` (`StaffDriverWorkspacePage.tsx`) & `/staff/driver-onboard` (`StaffDriverOnboardPage.tsx`):** Branch delivery dispatch map & fleet management, OwnTracks device pairing, mobile driver job workspace, and one-time driver QR onboarding.
12. **`/staff/reports` (`StaffReportsPage.tsx`):** Server-side ICT sales, operations, inventory/FIFO margin, demand forecast, and delivery reports with paginated PII-redacted drilldowns and formula-safe CSV exports.
13. **`/staff/users` (`StaffUsersPage.tsx`) & `/staff/team` (`StaffTeamPage.tsx`):** Customer directory, KPI cards, platform filters, and team/membership management with first-letter `UserAvatar` fallbacks.
14. **`/staff/roles` (`StaffRolesPage.tsx`):** OPA RBAC role permissions editor structured as parent modules → indented sub-actions with `All` / `Modules` / `Actions` filters and scope tags.
15. **`/staff/settings` (`StaffSettingsPage.tsx` — Admin):** Store open/closed switch (with pause confirmation), brand settings, searchable 55-branch editor, Telegram bot command sync, CutLuy status, and exchange-rate configuration.
16. **`/staff/audit` (`StaffAuditLogsPage.tsx`):** System-wide audit trail with `SummaryCard` KPIs, 250ms debounced search, action/target/actor filters, `useInfiniteQuery` + `IntersectionObserver` lazy loading, responsive desktop table + mobile card list matching `StaffUsersPage`/`StaffTeamPage`, CSV export, and JSON metadata inspector modal.
17. **`/staff/integrations` (`StaffIntegrationsPage.tsx`):** Modular Integrations & Secrets Vault console displaying official SVG brand logos (`IntegrationBrandLogos.tsx`) across all 7 providers (`Stripe`, `CutLuy Bakong KHQR`, `Telegram Bot`, `Gmail SMTP`, `Supabase Storage`, `Social OAuth`, `Automation & Security`), masked Active Credentials Registry (`vault` vs `.env` vs `unset` source badges), 15-second auto-remasking audited reveal, live connection tests, and Send Test Email modal.

---

## 5. Core Design System Primitives (`apps/web/src/design-system/`)
- **Navigation, Feedback & Placeholders:** `Button` (pill-shaped action hierarchy), `StatusBadge` (`StoreOpenBadge`, `OrderStatusBadge`, `SoldOutBadge`), `BrandMark`, `DrinkImage` (lazy loading with icon fallback), `MediaPlaceholders` (`UserAvatar` first-letter avatars & `EntityPlaceholderIcon`), `SandboxNotice`, `ReceiptPrinter`, `CupTicket`, `Feedback` (flush centered `EmptyState` with `min-h-[clamp(280px,56vh,640px)]`, `ErrorBanner`), `ErrorBoundary`, `InfiniteScrollList` (`useInfiniteScroll`, `InfiniteScrollSentinel`), and `ToastContext`.
- **Custom Cross-Browser Controls & Modals:** `AnimatedSelect` (including flush `variant="ghost"` for embedded rail pills), `SelectField` (zero native `<select>` elements), `DateTimeField` (`CustomDatePicker`, `CustomTimePicker`, `CustomDateTimePicker` — zero native `date`/`time`/`datetime-local` inputs; portaled with inline `pointerEvents: 'auto'` and `data-floating-portal="true"` isolation inside `ModalDialog`), `FormControls` (`Checkbox`, `RadioGroup`, `ToggleSwitch`), and `QuantityStepper`.
- **Motion & Skeletons:** `MotionPrimitives`, `ReactiveSkeleton` (`SkeletonScope`, `SkeletonText`, `SkeletonBlock`, `SkeletonMedia`, `ReactiveCollection`), and `PageSkeletons` (layout-matched shimmers for every customer and staff route).
