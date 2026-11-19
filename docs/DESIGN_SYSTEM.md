# Design System & UX Specification — Coffee

> Status: **Proposed (Phase 3 — Awaiting Approval)**
> Audited against: `dickwu/apple-design-skill` (installed at `.agents/skills/apple-design/`)
> Brand direction: **`Coffee`** — Natural, artisan specialty coffee experience; Brand-first Light + Dark appearance (Option A)

---

## 1. Design Thesis & Point of View

*Applied from `.agents/skills/apple-design/SKILL.md › Design improvement mode` & `references/hig/design-principles.md`:*

- **Single Job:** Help a guest move from browsing to a customized, sandbox-paid pickup order in under 30 seconds, then track cup readiness calmly until pickup at the counter.
- **Material Vernacular:** Grounded in natural coffee-bar tactile craft — **unbleached filter paper / stoneware** (`#F7F5F0`), **glazed ceramic cards** (`#FFFFFF`), **espresso-roast ink** (`#1C1915`), and **washed coffee-leaf botanical cedar green** (`#2C4A3E`). In Dark Mode, transitions to **kiln charcoal** (`#141210` base / `#1E1B18` elevated) with softened warm bone text (`#F2EDE4`) and sage-cedar accents (`#7EB89E`).
- **Template Avoidance:** Explicitly rejects the cliché AI-generated look noted in `SKILL.md › Lens 3` ("warm cream with a high-contrast serif and a terracotta accent") by pairing a warm natural stoneware neutral with botanical cedar green (`#2C4A3E`) and low-contrast organic serif display accents alongside crisp system UI sans-serif.
- **Signature Element — The Live Barista Cup Ticket:** A structured, scannable cup summary pill/ticket (`CF-1004 · Iced · Large · Oat Milk · 50% · Less Ice · +Extra Shot`) that updates live as options are toggled in the configurator and carries identical visual grammar across **Drink Configurator → Cart → Order Tracker → Staff Pickup Queue**.
- **Purposeful Motion:** One restrained, functional moment — smooth inline price/cup-ticket transition on option selection and a gentle active progress pulse on `Preparing` orders. Strictly disabled under `@media (prefers-reduced-motion: reduce)`.

---

## 2. Color Tokens & Verified WCAG Contrast

All color pairings below were mathematically computed against WCAG 2.1 thresholds referenced in `.agents/skills/apple-design/references/hig/accessibility.md › Vision` (**>= 4.5:1** for body/small text <= 17 pt, **>= 3.0:1** for >= 18 pt or bold). Every text token exceeds **6.2:1**.

### Light Mode (Unbleached Stoneware)

| CSS Token | Hex | Role | Verified Contrast |
|---|---|---|---|
| `--bg-canvas` | `#F7F5F0` | Primary page canvas | — |
| `--bg-surface` | `#FFFFFF` | Cards, configurator panel, ticket surfaces | — |
| `--bg-subtle` | `#EDE9E0` | Chips (unselected), image placeholder frames, table headers | — |
| `--border-subtle` | `#DDD7CB` | Hairline dividers & card borders | — |
| `--text-primary` | `#1C1915` | Headings, drink titles, primary copy, prices | **16.07:1** on canvas · **17.51:1** on surface |
| `--text-secondary` | `#595247` | Descriptions, modifier summaries, captions | **7.08:1** on canvas · **7.71:1** on surface · **6.37:1** on subtle |
| `--accent-primary` | `#2C4A3E` | Primary CTAs, active tabs, selected option border/fill | **8.94:1** on canvas · **9.74:1** on surface |
| `--on-accent` | `#FAF9F6` | Text/icons on `--accent-primary` | **9.25:1** on `#2C4A3E` |
| `--accent-hover` | `#223A30` | Pointer hover/pressed primary CTA | — |
| `--signal-ready` | `#235C42` | `Paid` / `Ready for Pickup` / `Open` status text | **7.83:1** on surface |
| `--signal-preparing` | `#824F12` | `Preparing` / Sandbox notice text | **6.83:1** on surface |
| `--signal-danger` | `#A63229` | Destructive actions, `Sold Out`, `Closed`, validation errors | **6.75:1** on surface |

### Dark Mode (Kiln Charcoal — Base vs. Elevated)

Per `dark-mode.md › Platform considerations`, base canvas recedes (`#141210`) while elevated surfaces (`#1E1B18`) advance cleanly without pure-white glare (`#F2EDE4` softened white).

| CSS Token | Hex | Role | Verified Contrast |
|---|---|---|---|
| `--bg-canvas` | `#141210` | Base dark background | — |
| `--bg-surface` | `#1E1B18` | Elevated cards, sheets, tickets | — |
| `--bg-subtle` | `#2A2621` | Unselected chips, input wells, image frames | — |
| `--border-subtle` | `#3A342E` | Dark borders & dividers | — |
| `--text-primary` | `#F2EDE4` | Primary copy & headings | **16.03:1** on canvas · **14.70:1** on surface |
| `--text-secondary` | `#B5ACA0` | Secondary descriptions & labels | **8.34:1** on canvas · **7.65:1** on surface · **6.71:1** on subtle |
| `--accent-primary` | `#7EB89E` | Primary CTAs, active selections, links | **7.54:1** on surface |
| `--on-accent` | `#101613` | Text/icons on `--accent-primary` | **8.06:1** on `#7EB89E` |
| `--signal-ready` | `#74C69D` | `Paid` / `Ready for Pickup` / `Open` status text | **8.41:1** on surface |
| `--signal-preparing` | `#E6AC63` | `Preparing` / Sandbox notice text | **8.53:1** on surface |
| `--signal-danger` | `#EB7B72` | Destructive / `Sold Out` / `Closed` / errors | **6.21:1** on surface |

### Appearance Adaptation Rules
- **Web:** Automatically follows `@media (prefers-color-scheme: dark)` (`dark-mode.md › Best practices`: no redundant app-level theme switcher cluttering primary customer chrome).
- **Telegram Mini App:** `platform/telegram.ts` reads `WebApp.colorScheme` (`light` | `dark`), listens to `themeChanged`, applies `data-theme`, and calls `WebApp.setHeaderColor()` + `WebApp.setBackgroundColor()` with our exact canvas hex—keeping brand cohesion while syncing Telegram chrome.
- **High Contrast:** Supports `@media (prefers-contrast: more)` by tightening `--border-subtle` and pushing `--text-secondary` closer to `--text-primary`.

---

## 3. Typography & Hierarchy

Per `typography.md` & `branding.md › Best practices` ("use a custom font for headlines and subheadings while using system fonts for body copy and captions"):

- **Display Font (`--font-display`):** `"Fraunces", Georgia, serif` (soft optical cut, used strictly for the `Coffee` wordmark, page `h1`, and pickup order numbers).
- **UI & Body Font (`--font-sans`):** `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif` (optimal legibility at small sizes).
- **Ticket / Numeric Utility:** `ui-monospace, "SF Mono", monospace` for `CF-1004` ticket IDs; `font-variant-numeric: tabular-nums` on every price, delta, and counter.
- **Weights:** Only `400`, `500`, `600` (`typography.md`: avoid Ultralight, Thin, and Light weights).
- **Accessible `rem` Scale (scales cleanly at 200% zoom):**

| Role | Size | Line Height | Weight |
|---|---|---|---|
| Display / Order Code (`CF-1004`) | `1.75rem–2rem` (28–32px) | `1.15` | `600` |
| Section Heading | `1.25rem–1.375rem` (20–22px) | `1.25` | `600` |
| Drink Title / Card Heading | `1.0625rem` (17px) | `1.3` | `600` |
| Body (mobile default >= 16px) | `1rem` (16px; `0.9375rem` desktop body) | `1.5` | `400` |
| Control / Button Label | `0.9375rem–1rem` (15–16px) | `1.2` | `600` |
| Caption / Modifier Tag | `0.8125rem` (13px — never < 12px) | `1.35` | `500` |

---

## 4. Information Architecture & Screen Inventory

### Customer Storefront Routes (Shared Web + Telegram Mini App)

1. **`/` — Menu (Home)**
   - **Store Status Strip:** Compact single bar (`Coffee` wordmark · `Open for Pickup` badge with dot+text · `42 Artisan Lane` · `Mon–Sun 07:00–19:00`). When closed, displays a clear notice that ordering is paused while keeping the menu browsable.
   - **Controls:** Single horizontal scrollable category pills (`All`, `Espresso Classics`, `Milk & Signature`, `Cold Craft`) + clean search filter (`Search drinks…`).
   - **Content:** Drink grid (1 column compact `<640px`, 2 columns `640–1023px`, 3 columns `>=1024px`). Each card shows 4:5 drink photo (or artisan fallback frame), name, short tasting note, temperature badge (`Hot / Iced`), base price (`$4.75`), and explicit `Sold Out` badge when unavailable.
2. **`/drink/:slug` — Drink Detail & Configurator**
   - Two-column split on desktop (`>=768px`), single stack with sticky bottom action bar on mobile/TMA.
   - Displays drink imagery, description, and live **Customization Groups** (only showing valid groups/values for the drink's `temperature_mode`, dynamically hiding **Ice Level** and `Salted Cold Foam` whenever `Hot` is selected).
   - **Live Barista Cup Ticket** updates immediately above the action bar alongside quantity stepper and `Add to Cart · $X.XX` primary button.
3. **`/cart` — Cart**
   - Server-persisted cart lines displaying drink name, cup ticket modifiers, barista note, quantity stepper, remove button (with inline Undo toast), and USD subtotal.
   - Empty state (`writing.md`): clear message + `Browse Menu` primary button.
   - Primary action: `Continue to Checkout`. On standalone Web, unauthenticated visitors are redirected cleanly to `/auth?redirect=/checkout` (delayed sign-in per `managing-accounts.md`).
4. **`/checkout` — Pickup & Stripe Sandbox Checkout**
   - **Pickup Details Card:** Counter address + instructions + editable `Pickup Name` (pre-filled from Web display name or Telegram first name).
   - **Order Summary:** Itemized lines + authoritative server-calculated USD total.
   - **Simulated Payment Notice (`SandboxNotice`):** Clear amber-tinted notice banner: *"Simulated Payment (Stripe Sandbox) — No real money is charged."* with a compact toggle showing Stripe's official test cards (`4242…` success, `4000…0002` decline).
   - **Stripe Payment Element:** Rendered inline (`confirmPayment({ redirect: 'if_required' })`), themed with Light/Dark CSS token colors.
   - **Primary CTA:** `Pay $X.XX (Sandbox)` transitioning inline to `Confirming Payment…` while awaiting `payment_intent.succeeded` webhook confirmation. Failed/canceled attempts display clear inline error recovery and a `Try Payment Again` action without losing the cart or double-charging.
5. **`/orders` — Orders**
   - Active pickup orders pinned at top (`Paid`, `Preparing`, `Ready for Pickup`) + Past Orders list (`Completed`, `Canceled`).
6. **`/orders/:id` — Order Confirmation & Live Pickup Tracker**
   - Large **Barista Cup Ticket** (`CF-1004`), 4-stage visual + text status stepper (`Confirmed` → `Preparing` → `Ready for Pickup` → `Completed`, or `Canceled` with staff reason), pickup counter address, and itemized receipt.
   - In Telegram (`allows_write_to_pm === false`), displays a single contextual card: *"Get a Telegram message when your coffee is ready"* with an `Enable Pickup Alerts` button invoking `Telegram.WebApp.requestWriteAccess()`.
7. **`/auth` — Standalone Web Sign In / Sign Up** *(Web only; hidden inside Telegram)*
   - Clean single-card Email + Password Sign In / Create Account switch, proper `autocomplete` hints, dynamic inline validation, never prepopulating password fields (`entering-data.md`).

### Staff & Admin Portal (`/staff/*` — Web Browser Only, Lazy-Loaded)

1. **`/staff/login`:** Dedicated Staff/Admin authentication screen.
2. **`/staff/orders` (Staff + Admin):** Responsive 3-column bar board (`Paid` | `Preparing` | `Ready for Pickup`) on desktop / segmented tabs on tablet-mobile. Tickets emphasize **Order # (`CF-1004`)**, wait timer, customer pickup name, exact modifier stack, highlighted barista note, and one-tap forward progression (`Start Preparing`, `Mark Ready`, `Complete Pickup`). `Cancel Order…` uses secondary/destructive confirmation modal requiring a short reason.
3. **`/staff/availability` (Staff + Admin):** Fast two-list view of Drinks and Option Values (milks/add-ons) with instant Available / Sold Out switches.
4. **`/staff/menu` (Admin only):** Table + slide-over editor to create/update drinks, categories, base prices, temperature modes, and `image_path`.
5. **`/staff/settings` (Admin only):** Store `Open / Closed` switch, store name, tagline, pickup address/instructions, operating hours, and Staff/Admin account management.

---

## 5. Responsive Wireframes (Compact vs. Regular Widths)

### A. Customer Menu (`/`)
```text
COMPACT (< 768px — Mobile Web & Telegram Mini App)      REGULAR (>= 768px — Tablet & Desktop Web)
+----------------------------------------------+        +--------------------------------------------------------+
| [TMA System Header / Safe Area Top]          |        |  Coffee        [Menu]  [Orders]  [Cart (2)]  [Account] |
+----------------------------------------------+        +--------------------------------------------------------+
| Coffee                     (Open · Pickup)   |        |  Open for Pickup · 42 Artisan Lane · 07:00 – 19:00     |
| 42 Artisan Lane · 07:00 – 19:00              |        +--------------------------------------------------------+
+----------------------------------------------+        |  [All] [Espresso] [Milk & Signature] [Cold Craft]  [🔍]|
| [All] [Espresso] [Milk & Signature] [Cold]   |        +--------------------------------------------------------+
| [ Search drinks...                        🔍 ]|        |  +--------------+  +--------------+  +--------------+  |
+----------------------------------------------+        |  |   [ Photo ]  |  |   [ Photo ]  |  |   [ Photo ]  |  |
| +------------------------------------------+ |        |  |  4:5 Frame   |  |  4:5 Frame   |  |  4:5 Frame   |  |
| | [4:5  ]  Spanish Latte            $5.25  | |        |  +--------------+  +--------------+  +--------------+  |
| | [Photo]  Espresso, textured milk,        | |        |  | Caffe Latte  |  | Spanish Latte|  | Cold Brew    |  |
| |          condensed sweet finish. [H / I] | |        |  | $4.75  H / I |  | $5.25  H / I |  | $4.50  Iced  |  |
| +------------------------------------------+ |        |  +--------------+  +--------------+  +--------------+  |
| +------------------------------------------+ |        |                                                        |
| | [4:5  ]  Cold Brew                $4.50  | |        |  (No bottom tab bar on desktop — actions stay in top   |
| | [Photo]  18-hour cold-steeped craft.     | |        |   header per HIG Desktop layout guidance)              |
+----------------------------------------------+        +--------------------------------------------------------+
| [Menu]        [Cart (2)]        [Orders]     |
|     [Safe Area Bottom / Home Indicator]      |
+----------------------------------------------+
```

### B. Drink Configurator (`/drink/:slug`)
```text
COMPACT (< 768px)                                       REGULAR (>= 768px)
+----------------------------------------------+        +--------------------------------------------------------+
| (< Web Back only; TMA uses native BackButton)|        |  < Back to Menu                                        |
+----------------------------------------------+        +--------------------------+-----------------------------+
| [              4:5 Drink Image             ] |        |                          | Caffe Latte          $4.75  |
| Caffe Latte                            $4.75 |        |   [   4:5 Drink Image  ] | Double espresso & velvety   |
| Double espresso with steamed or iced milk.   |        |   [    Sticky Column   ] | steamed or iced milk.       |
|                                              |        |                          |                             |
| Temperature:  (Hot)  [Iced]                  |        |                          | Temperature: (Hot) [Iced]   |
| Cup Size:     (Regular 12oz) [Large +$0.75]  |        |                          | Cup Size:    (12oz) [16oz]  |
| Milk:         [Whole] (Oat +$0.75) [Almond]  |        |                          | Milk: [Whole] (Oat +$0.75)  |
| Sweetness:    [0%] [25%] (50%) [75%] [100%]  |        |                          | Sweetness: [0%] (50%) [100%]|
| Ice Level*:   (Less) [Regular] [Extra]       |        |                          | Ice Level*: (Less) [Reg]    |
| Add-Ons:      [x Extra Shot +$1.00]          |        |                          | Add-Ons: [x Extra Shot]     |
| Note:         [ Extra dry foam...     0/200 ]|        |                          | Note: [______________ 0/200]|
+----------------------------------------------+        |                          +-----------------------------+
| Cup Ticket: Iced · Large · Oat · 50% · +Shot |        |                          | Cup Ticket: Iced · Large... |
| [ -  1  + ]  [ Add to Cart · $7.25         ] |        |                          | [ - 1 + ] [Add to Cart $7.25|
+----------------------------------------------+        +--------------------------+-----------------------------+
* Ice Level & Salted Cold Foam render only when Iced is selected.
```

### C. Staff Live Pickup Queue (`/staff/orders`)
```text
+---------------+--------------------------------------------------------------------------+
| COFFEE STAFF  |  Live Pickup Queue         Store Status: [● Open]      [Refresh / Auto]  |
|               +------------------------+------------------------+------------------------+
| > Orders (4)  |  PAID (2)              |  PREPARING (1)         |  READY FOR PICKUP (1)  |
|   Sold Out    |  +------------------+  |  +------------------+  |  +------------------+  |
|   Menu (Admin)|  | CF-1004     2m   |  |  | CF-1003     5m   |  |  | CF-1002     9m   |  |
|   Settings    |  | Alex · Telegram  |  |  | Maya · Web       |  |  | Sam · Web        |  |
|               |  | 1x Caffe Latte   |  |  | 2x Cold Brew     |  |  | 1x Americano     |  |
|   Sign Out    |  |  Iced · Large    |  |  |  No Milk · 0%    |  |  |  Hot · Regular   |  |
|               |  |  Oat · 50%       |  |  |  Less Ice        |  |  |  No Milk · 0%    |  |
|               |  |  +Extra Shot     |  |  |                  |  |  |                  |  |
|               |  | Note: light foam |  |  |                  |  |  |                  |  |
|               |  | [Start Preparing]|  |  | [  Mark Ready  ] |  |  | [Complete Pickup]|  |
|               |  | (Cancel...)      |  |  | (Cancel...)      |  |  +------------------+  |
|               |  +------------------+  |  +------------------+  |                        |
+---------------+------------------------+------------------------+------------------------+
```

---

## 6. Component Architecture & User Asset Drop-In Guide

### Core Primitives (`apps/web/src/design-system/`)
- `Button` (`primary` | `secondary` | `ghost` | `destructive`, built-in loading label + spinner state, `>= 44x44px` hit target on compact / `>= 36px` desktop, `>= 12px` spacing)
- `Badge` (always pairs color with semantic label text + optional glyph — never color alone)
- `Card` (`--bg-surface` + `1px solid --border-subtle` + subtle shadow in light mode only)
- `OptionGroup` (accessible radio group for single-select, checkbox pills for multi-select, `>= 44px` tap height)
- `QuantityStepper` (`-` / count / `+` with explicit ARIA labels)
- `CupTicket` (signature live modifier summary strip shared by Configurator, Cart, Orders, and Staff Queue)
- `SandboxNotice` (explicit Stripe Sandbox simulated-payment disclosure)
- `ModalSheet` (Radix `Dialog` rendered as a bottom sheet on compact screens and centered dialog on desktop)
- `EmptyState` & `Toast` (`aria-live="polite"`)

### Asset Drop-In Locations (For Your Brand Logo & Drink Photos)
Once Phase 5 creates `apps/web/public/assets/`, drop your custom assets here:
- **Logos:**
  - `apps/web/public/assets/brand/logo-light.svg` *(or `.png`)* — Light mode
  - `apps/web/public/assets/brand/logo-dark.svg` *(or `.png`)* — Dark mode
- **Drinks (4:5 or 1:1 `.webp`, `.jpg`, or `.png` matching each drink slug):**
  - `apps/web/public/assets/drinks/espresso.webp`
  - `apps/web/public/assets/drinks/americano.webp`
  - `apps/web/public/assets/drinks/cappuccino.webp`
  - `apps/web/public/assets/drinks/flat-white.webp`
  - `apps/web/public/assets/drinks/caffe-latte.webp`
  - `apps/web/public/assets/drinks/caffe-mocha.webp`
  - `apps/web/public/assets/drinks/spanish-latte.webp`
  - `apps/web/public/assets/drinks/cold-brew.webp`
  - `apps/web/public/assets/drinks/iced-brown-sugar-espresso.webp`

Until provided (or if a file is missing), components render a warm stoneware/charcoal botanical SVG coffee-cup monogram frame (`branding.md` clean fallback, never misrepresented as final photography). Admins can also customize each drink's `image_path` in `/staff/menu`.

---

## 7. Apple Design Skill Pre-Implementation Audit

Audited against `.agents/skills/apple-design/SKILL.md` and `references/hig/`:

| 1. Issue Identified | 2. Relevant Principle / Citation | 3. Severity | 4. Proposed Correction | 5. Verification Method |
|---|---|---|---|---|
| **Cliché generated-UI look** (risk of generic "warm cream + serif + terracotta" template) | `SKILL.md › Lens 3: Is it a template?` & `branding.md › Best practices` | **High** | Use unbleached stoneware (`#F7F5F0`) paired with washed cedar green (`#2C4A3E` / `#7EB89E`), restrained Fraunces display headings + system sans body, and the **Live Barista Cup Ticket** signature component. | Visual & token review across Light/Dark screenshots during Phase 5/8. |
| **Desktop bottom navigation bar** (mobile tab bar stretched onto wide browser windows) | `layout.md › Platform considerations › Desktop (macOS)` ("Avoid placing controls or critical information at the bottom of a window") & `tab-bars.md` | **High** | Bottom tab bar renders ONLY on compact widths (`<768px`, including TMA mobile). Regular widths (`>=768px`) move customer nav to a clean top bar and Staff nav to a left sidebar. | Responsive layout checks at `375px`, `768px`, and `1280px` viewports. |
| **Duplicate back navigation inside Telegram Mini App** | `SKILL.md › Review process › Review the flow` + `platform/` isolation + Telegram `BackButton` | **High** | Customer views route back actions through `PlatformAdapter`: Telegram renders native `WebApp.BackButton` and hides the in-DOM web back button; standalone Web renders the in-page back link. | Manual verification in browser & live Telegram client on `/drink/:slug`, `/cart`, and `/orders/:id`. |
| **App-level Light/Dark toggle clutter** | `dark-mode.md › Best practices` ("Avoid offering an app-specific appearance setting") | **Medium** | Follow `prefers-color-scheme` on Web and `WebApp.colorScheme` in Telegram automatically, syncing Telegram header/background colors to `--bg-canvas` with zero redundant toggle in primary nav. | Test Web OS theme switching + Telegram Light/Dark theme switching. |
| **Status/availability conveyed by color alone** | `color.md › Inclusive color` ("Avoid relying solely on color to differentiate between objects") & `accessibility.md` | **Critical** | Every status pill (`Open`, `Closed`, `Sold Out`, `Paid`, `Preparing`, `Ready for Pickup`, `Canceled`) pairs distinct semantic text + icon/shape with >= 6.2:1 contrast. | Accessibility audit & grayscale visual check across Menu, Order Tracker, and Staff Queue. |
| **Destructive action prominence & undersized tap targets** | `buttons.md › Role` ("Don't assign the primary role to a button that performs a destructive action") & `accessibility.md` (`44x44 pt` mobile) | **High** | `Cancel Order…` stays a secondary/destructive control requiring a reason modal with explicit `Keep Order` cancel option; all interactive mobile controls enforce `min-height: 44px; min-width: 44px` and `>=12px` spacing. | Automated DOM/CSS measurement + keyboard/touch inspection. |
| **Viewport clipping under Dynamic Island / Telegram header / home bar** | `layout.md › Guides and safe areas` ("Respecting the safe area is essential") | **Critical** | Map CSS `--safe-top` / `--safe-bottom` from `env(safe-area-inset-*)` and Telegram `safeAreaInset` + `contentSafeAreaInset`; apply to sticky configurator CTA bar and mobile tab bar. | Real Telegram iOS/Android WebView check + mobile browser emulation. |
