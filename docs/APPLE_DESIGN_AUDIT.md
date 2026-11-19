# Apple Design Skill Post-Implementation Audit — Coffee

> Audited against: `.agents/skills/apple-design/SKILL.md`, `references/code-audit.md`, `references/cross-platform.md`, and `references/hig/`
> Verification basis: Source code inspection + live headless Chrome Playwright checks & screenshot inspection at Desktop (`1280×800`, Light) and Compact Mobile (`390×844`, Light & Dark). Live Telegram WebView (`safeAreaInset`, native `BackButton`) and live Stripe Payment Element frames remain unverified until external credentials are provided.

---

## Design review: Coffee Storefront & Staff Portal

### Summary
The Coffee SPA (`apps/web`) implements a cohesive, non-templated natural artisan aesthetic across both Light (Unbleached Stoneware `#F7F5F0`) and Dark (Kiln Charcoal `#141210`) appearances while preserving familiar responsive web and mobile navigation conventions. Overall rating: **Good** (zero Critical issues remaining; all High visual and accessibility issues caught in the code and screenshot audit were resolved and re-verified in headless Chrome, with live Telegram client and Stripe Payment Element rendering still pending external keys).

**Design Thesis:** Guide a customer from browsing to a customized, sandbox-paid pickup order in minimal steps, anchored by the **Live Barista Cup Ticket** signature component carried consistently from drink configuration through bar preparation.

### Critical
*None remaining after Phase 6 fixes.* (Verified WCAG contrast ratios from `apps/web/src/styles/tokens.css`: primary text `16.07:1`–`17.51:1` Light and `14.70:1`–`16.03:1` Dark; secondary text `6.37:1`–`8.34:1` across all surfaces; accent `#2C4A3E` / `#FAF9F6` `9.25:1` Light and `#7EB89E` / `#101613` `8.06:1` Dark; status indicators always pair icon + label via `StatusBadge.tsx`.)

### Improvements *(Resolved & Remaining)*

- **Resolved (High) — Sticky mobile CTA bar corner gap:** On `390×844` mobile configurator inspection, the rounded sticky `Add to Cart` box in `apps/web/src/features/menu/DrinkDetailPage.tsx` allowed underlying option pills to peek `~2 px` behind the bottom corners above the tab bar.
  - *Why:* `layout.md › Visual hierarchy` ("Differentiate controls from content").
  - *Fix applied:* Replaced rounded floating margins with an edge-to-edge solid `--bg-canvas` sticky bar (`-mx-4 border-t px-4 py-3`, verified flush in `mobile-configurator-light.png`).
- **Resolved (Medium) — Sluggish color fade on frequent option-pill taps & mobile pickup metadata bullet wrap:** Removing `transition-colors` on `DrinkDetailPage.tsx:329` made option pills respond instantaneously, and replacing the `·` separator with a `Clock` icon in `MenuPage.tsx:108-111` removed a dangling wrapped bullet on `390px` viewports.
- **Resolved (High) — `prefers-reduced-transparency` support on translucent navigation chrome:**
  - *Why:* `SKILL.md › Lens 1` and `references/code-audit.md › Liquid Glass in code`.
  - *Fix applied:* Added `.chrome-bar-top`, `.chrome-bar-bottom`, and `.modal-overlay-blur` rules in `apps/web/src/styles/global.css` (`@media (prefers-reduced-transparency: reduce)`) disabling `backdrop-filter` and restoring solid surface fills.
- **Remaining (Low) — Brand & drink photography assets:** `apps/web/public/assets/brand/` and `apps/web/public/assets/drinks/` currently render intentional botanical fallback frames until the user adds custom SVGs/WebPs (`images.md` visual fidelity should be re-checked once final photography is dropped in).

### Craft notes
- **Point of View & Template Check (`SKILL.md › Lens 3`):** Avoids the overused "warm cream + serif + terracotta" template by pairing warm stoneware neutrals with washed botanical cedar green (`#2C4A3E` / `#7EB89E`), restrained Fraunces display typography strictly on headings/order IDs, system UI sans-serif for controls/body, and the **Live Barista Cup Ticket** across customer and staff views.
- **Content Restraint:** Branding in `MenuPage.tsx` occupies a single compact pickup bar so drinks remain immediately above the fold on both `1280×800` and `390×844` viewports (`branding.md › Best practices`).

### What works
- **Platform-Appropriate Navigation:** Compact mobile (`<768px`) places 3–4 single-word tabs in a bottom bar (`tab-bars.md`), while desktop (`>=768px`) moves navigation to a clean top bar and keeps the bottom edge free (`layout.md › Platform considerations › Desktop (macOS)`).
- **Delayed Sign-In (`managing-accounts.md` & `onboarding.md`):** Standalone Web visitors browse the full menu and configure drinks before being asked to sign in on `Add to Cart`.
- **Code Audit Compliance (`references/code-audit.md`):** Zero custom/hand-drawn Apple Pay marks; layout branches strictly on responsive CSS breakpoints/size classes (`md:`, `lg:`) rather than fixed device-width assumptions; `prefers-reduced-motion` and `prefers-contrast: more` are handled in CSS tokens.
- **Form Craft (`entering-data.md`):** Auth and staff forms use proper `autocomplete` hints, never prepopulate password fields, and keep choices (tappable pills) ahead of typing.

### Platform notes
- **Telegram Mini App vs. Web (`references/cross-platform.md`):** All Telegram WebApp SDK access (`BackButton`, `colorScheme`, `safeAreaInset`, `contentSafeAreaInset`, `openLink`, `requestWriteAccess`) is isolated behind `apps/web/src/platform/`, preventing duplicate web back buttons inside Telegram and avoiding Telegram-only assumptions on the standalone site.
- **Unverified in this audit:** Physical iPhone/Android Telegram WebView safe-area insets and Stripe Payment Element iframe rendering (pending real `TELEGRAM_BOT_TOKEN` and `pk_test_`/`sk_test_` keys).

---

## Pre/Post-Implementation Audit Matrix (Section 9 Format)

| 1. Issue / Risk | 2. Relevant Principle / Citation | 3. Severity | 4. Resolution Implemented | 5. Verification Method |
|---|---|---|---|---|
| Cliché generated UI template look | `SKILL.md › Lens 3` & `branding.md` | **High** | Stoneware + cedar botanical palette + **Live Barista Cup Ticket** signature component (`tokens.css`, `CupTicket.tsx`) | Desktop & Mobile Light/Dark screenshots |
| Bottom tab bar placed on desktop window | `layout.md › Desktop (macOS)` & `tab-bars.md` | **High** | `CustomerShell.tsx` hides bottom tab bar at `md:hidden`, uses top header on desktop | `store.spec.ts` (`1280×800` hidden check + `390×844` visible check) |
| Duplicate back buttons in Telegram Mini App | `SKILL.md › Review the flow` | **High** | `usePlatformBackButton` drives native `WebApp.BackButton` in TMA; in-DOM back links render only when `!isTelegram` | Code verification (`DrinkDetailPage.tsx`, `CheckoutPage.tsx`, `OrderDetailPage.tsx`) + `platform.test.ts` |
| Translucent headers without reduced-transparency fallback | `accessibility.md` & `code-audit.md` | **High** | Added `@media (prefers-reduced-transparency: reduce)` solid fallbacks in `global.css` | CSS inspection + `vite build` |
| Status conveyed by color alone | `color.md › Inclusive color` & `accessibility.md` | **Critical** | `StatusBadge.tsx` pairs Lucide icon + explicit text label + >=6.2:1 contrast on every badge | Contrast script + visual inspection of Light/Dark & Staff UI |
| Undersized touch targets & destructive cancel prominence | `buttons.md › Role` & `accessibility.md` (`44x44 pt`) | **High** | `min-h-[44px]` on mobile buttons/steppers/option pills; `Cancel Order…` opens confirmation modal with `Keep Order` and required reason | `store.spec.ts` (`addBox.height >= 44`) + `staff-orders.test.tsx` |
| Sticky mobile CTA bar overlapping/peeking controls | `layout.md › Visual hierarchy` | **High** | Full-bleed `--bg-canvas` sticky bar above `bottom-[calc(3.5rem+var(--safe-bottom))]` (`DrinkDetailPage.tsx`) | `store.spec.ts` bounding-box check (`addBox.y + height <= navBox.y + 1`) + `mobile-configurator-light.png` |
| Mobile pickup metadata bullet wrapping awkwardly | `typography.md` & `layout.md` | **Medium** | Replaced middot separator with inline `Clock` icon beside `operatingHoursText` (`MenuPage.tsx`) | `mobile-menu-light.png` & `mobile-menu-dark.png` visual re-check |
