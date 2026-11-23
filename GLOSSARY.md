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
