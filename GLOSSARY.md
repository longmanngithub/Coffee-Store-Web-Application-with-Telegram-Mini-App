# Platform & Coffee Ordering Domain

Ubiquitous language for the multi-merchant specialty coffee and bistro pickup platform, anchored in Cambodia-first operations and preserving Kampot Coffee's existing order and branch history.

## Tenancy & Platform Administration

**Platform Operator**:
An operator authorized at the global SaaS level to review merchant applications, manage business activation and suspension, and assign SaaS subscriptions.
_Avoid_: Store Admin, Super Staff, Global Barista

**Merchant**:
An independent coffee or bistro business operating its own storefront, branches, catalog, staff memberships, and customer relationships.
_Avoid_: Store, Tenant, Account

**Branch**:
A physical pickup location operated by a merchant where orders are prepared and collected.
_Avoid_: Store, Outlet, Venue

**Merchant Application**:
A formal request submitted by a prospective business to onboard onto the platform, subject to approval or rejection by a Platform Operator.
_Avoid_: Signup Form, Onboarding Ticket

**SaaS Plan**:
A platform-level subscription tier defining branch, catalog, staff, and feature entitlements assigned manually to a merchant without automatic billing.
_Avoid_: Customer Pass, Coffee Membership

**Entitlement**:
The active capability limits and grace-period rules governing what a merchant may operate under its manually assigned SaaS Plan.
_Avoid_: Permission, Role

**Customer Pass**:
A customer-facing prepaid drink pass or membership issued by a merchant (Checkpoints 106–107), distinct from a merchant's SaaS Plan.
_Avoid_: SaaS Plan, Subscription

## Identity & Access Control

**Membership**:
A user's authorization link to a specific merchant under a business role and branch scope, enabling one account to belong to multiple businesses.
_Avoid_: User Account, Global Role

**Branch Scope**:
The set of branches (`ALL_BRANCHES` or selected branches) within a merchant that a staff membership is permitted to view or operate.
_Avoid_: Store Permission, Location Filter

**Merchant Customer**:
A customer's merchant-specific relationship, storing preferences, locale, and marketing consent independently per business.
_Avoid_: Global User, Auth User

**Marketing Consent**:
An explicit opt-in or opt-out decision recorded for a Merchant Customer, initialized as unasked (`not_asked`) for legacy customers and never inferred.
_Avoid_: Transactional Alert Flag, Bot Write Access

## Payments & Verification

**Simulated Sandbox Payment**:
A test-mode payment processed via Stripe Sandbox (`sk_test_`) that can drive order preparation in test flows but never counts as real revenue, verifies a real payment, or grants real-value credit or entitlements.
_Avoid_: Real Payment, Paid Revenue

**Provider Payment Evidence**:
Cryptographically verified external gateway proof (such as a signed CutLuy KHQR completion webhook) attached to an order while awaiting manual staff verification.
_Avoid_: Staff Verification, Settled Revenue

**Staff-Verified Payment**:
A real cash, external bank/QR, or CutLuy KHQR payment explicitly verified and recorded by an authorized staff member in the verification ledger.
_Avoid_: Sandbox Payment, Auto-Paid

## Catalog & Branch Menus

**Branch Menu Override**:
A merchant's branch-specific rule that offers, hides, or reprices an existing catalog product at a designated branch without duplicating the underlying product.
_Avoid_: Duplicate Product, Cloned Menu Item

**Availability Window (Daypart & Seasonal)**:
Optional daily operating hours (`HH:MM` Cambodia time, ICT/UTC+7) and/or seasonal date range governing when a catalog product is actively orderable across storefronts and carts.
_Avoid_: Permanent Archive, Stock Out

**Multi-Quantity Modifier**:
A configurable multi-select modifier option (such as `Extra Espresso Shot`) allowing a customer to select `1×` up to a product-option cap (`maxQuantity`) per cup with linear price multiplication.
_Avoid_: Duplicate Modifier Options, Free-Text Quantity

**Allergen & Dietary Profile**:
Structured bilingual metadata attached to base products and modifier choices (e.g., `dairy`, `soy`, `nuts`, `vegan`) dynamically combined to reflect each customized drink cup.
_Avoid_: Unstructured Warning Prose Only

**Recipe BOM (`product_recipe_items`)**:
Structured ingredient bill of materials linking base products or optional modifiers to measurable ingredient quantities and units (`g`, `ml`, `shot`, `pump`) for downstream inventory tracking.
_Avoid_: Unstructured Prep Note, Inventory Ledger

## Pricing, Bundles, Availability & Commerce Suite

**Allergen Claim Status**:
Explicit provenance badge (`unreviewed` vs `merchant_verified`) separating unreviewed imported metadata from staff-confirmed dietary and allergen claims.
_Avoid_: Guaranteed Medical Safety Claim

**Scheduled Price Change**:
Time-bounded price override targeting either an entire merchant or a single branch, automatically taking precedence over static base prices during checkout and cart revalidation.
_Avoid_: Ad-Hoc Discount, Permanent Price Edit

**Synthetic Staging Tax Category**:
Configurable inclusive or exclusive tax rate (marked `isSyntheticStaging: true`, defaulting to `0 bps` until formally approved) used to exercise Cambodia/multi-rate pricing math cleanly without fabricating statutory tax policy.
_Avoid_: Live Statutory Tax Filing

**Product Bundle**:
A fixed or configurable multi-slot combo deal offering eligible product substitutions, per-slot surcharges, branch availability validation for every component, and proportional item-level price allocation.
_Avoid_: Unvalidated Free-Text Package

**Unified Availability Engine**:
Single server-side evaluator combining merchant/branch visibility, operating hours, daypart/seasonal windows, manual staff restrictions, branch equipment readiness, and pilot ingredient stock/reservations across storefront, cart, bundles, and checkout.
_Avoid_: Duplicated Client-Only Sold-Out Checks

**Storefront Collection & Custom Domain**:
Merchant-owned CMS content blocks with draft/scheduled/published status, XML sitemaps, URL redirects, and verified custom hostname mapping enforcing HTTPS in controlled hosting environments.
_Avoid_: Unverified Host Header Spoofing
