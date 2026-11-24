# Kampot Coffee Delivery Driver & OwnTracks HTTP Setup Guide

This guide covers pairing and operating **OwnTracks** in **HTTP Mode** on Kampot Coffee driver smartphones across all 55 Phnom Penh branches, along with **offline PIN handoff fallback** and **hardware verification steps** before production launch.

> **Important Privacy Policy:** OwnTracks reporting must be enabled **only while on active delivery duty** and paused at shift end or break. The Kampot Coffee server stores only your single latest location while an assignment is active, deletes those coordinates immediately when the assignment completes, reassigns, returns, cancels, or the device credential is revoked (with a bounded scheduled TTL purge for abandoned jobs), and discards queued/offline coordinates captured before your current primary stop's tracking window. No continuous off-duty history or permanent route trace is stored.

---

## 1. Pairing a Driver Device in Staff Portal

1. A branch manager or fleet administrator signs in to **Staff Portal → Delivery & Dispatch → Drivers, Devices, Vehicles & Expenses**.
2. Ensure the driver has:
   - An active **Driver** role membership scoped to the branch (`selected_branches` or `all_branches`),
   - A published shift covering the current Phnom Penh time (`Asia/Phnom_Penh`),
   - Any required assigned vehicle, non-expired verified documents (e.g. driver's license / vehicle registration), and a **pre-shift vehicle safety check**.
3. Select the driver under **OwnTracks HTTP Mode Pairing**, enter the device label (e.g., `Samsung A15 #04`), select `Android` or `iOS`, and click **Pair OwnTracks Device**.
4. Copy the one-time **Username / Device ID**, **Password (Device Secret)**, and **Endpoint URL** (`https://<your-host>/api/delivery/tracking/owntracks`). Secrets are SHA-256 hashed at rest and cannot be viewed again after closing the dialog; if lost, revoke the device and pair a replacement credential.

---

## 2. OwnTracks Configuration (Android & iOS)

Install the official **OwnTracks** app from Google Play (Android) or the Apple App Store (iOS). No MQTT broker, fleet SaaS subscription, or separate tracking host is required.

1. Open **OwnTracks → Preferences / Settings → Connection**:
   - **Mode**: Select **`HTTP`** (Private HTTP mode).
   - **URL**: `https://<your-host>/api/delivery/tracking/owntracks`
   - **Authentication**: **ON**
   - **Username**: Paste the paired `deviceCode` (e.g., `KC-DEV-...`).
   - **Password**: Paste the one-time **Device Secret**.
   - **Device ID / Tracker ID**: Leave default or set 2-character initials (server ignores client `tid` and resolves your driver identity exclusively from your HTTPS credential).
2. **Location & Battery Recommendations**:
   - **Android**: Allow Location permission **All the time** (only while OwnTracks reporting is toggled ON on duty) and disable aggressive battery optimization for OwnTracks so updates continue while Google Maps / OpenFreeMap navigation is in the foreground.
   - **iOS**: Grant Location permission **Always** when prompted and keep **Significant / Move** monitoring selected in OwnTracks (`Move` mode during active delivery runs, minimum displacement ~50m or interval ~15–20s).
   - **On-Duty / Off-Duty Discipline**:
     - Start of shift / delivery: Open OwnTracks → set Monitoring mode to **`Move`** (or `Significant`) and open **Staff Portal → Driver Workspace** (`/staff/driver`) to set Duty Availability to **`Available`**.
     - End of shift / break: Set Availability to **`Offline`** in Driver Workspace AND set OwnTracks Monitoring to **`Quiet` / `Manual`** (OFF) immediately.

---

## 3. Completing Delivery & Offline Fallback (6-Digit Customer PIN)

- As you progress through a job on **`/staff/driver`**:
  1. Tap **`collected`** when picking up drinks at the Kampot Coffee bar counter.
  2. Tap **`en route`** when departing for the customer dropoff pin.
  3. Tap **`arrived`** upon reaching the building / landmark.
  4. Ask the customer for their **6-digit single-use Delivery PIN** shown on their order page or Telegram order card, enter it, and tap **Verify PIN** to complete delivery.
- **GPS / OwnTracks Outage Fallback**:
  - If mobile location updates fail or turn stale (`Last updated` > threshold), customer tracking shows `Stale` or `Offline` cleanly, while **status buttons, dispatch tools, and 6-digit PIN handoff continue to work without GPS**.
- **PIN Lockout Recovery**: After 5 incorrect customer PIN entries (`status = 'locked'`), or if the PIN expires before handoff, contact your branch dispatcher or manager to trigger **Reissue Customer PIN** (`/staff/delivery`); the old PIN stops working immediately and a fresh 6-digit PIN is issued exclusively to the customer's order screen/notification.
- **Failed Attempt / Return to Branch**:
  - If a customer is unreachable by phone or at the landmark, record **Failed Attempt** (with a reason) or initiate **Return to Branch** so Domain 4 kitchen preparation waste and refund-pending workflows are triggered accurately.
- **Multi-Job & Offline-Buffer Tracking Privacy**:
  - Live GPS tracking shown to a customer applies only to the driver's single primary active job (`arrived` > `en_route` > `collected` > `assigned`, earliest stage timestamp). Customers waiting on queued jobs do not see your live location while you are serving another dropoff, and offline points buffered while serving a prior stop are rejected after PIN handoff using the post-lock transition timestamp (`primary_tracking_started_at`).

---

## 4. Physical Device Field-Test Protocol (Required Before Live Activation)

Automated integration tests verify OwnTracks HTTP auth, timestamp-window filtering, speed-jump rejection, concurrent multi-job isolation, and device revocation on PostgreSQL, **but physical handset OS background behavior has NOT been verified locally**. Execute the following test matrix on real Kampot Coffee driver iOS and Android devices and record observed results below before enabling `delivery_enabled = true` in production:

| # | Test Scenario | Expected Observation | Observed Field Result |
| --- | --- | --- | --- |
| 1 | Android phone locked in pocket for 3 minutes during active delivery | Location points arrive at `/api/delivery/tracking/owntracks`; measure observed median & max interval (`s`). | _Pending physical Android check_ |
| 2 | iOS phone with screen locked and Turn-by-Turn navigation open in foreground | Verify OwnTracks keeps posting coordinates every ~15–30s without iOS suspending background HTTP POSTs. | _Pending physical iOS check_ |
| 3 | Underground parking / 4G signal drop for 2 minutes | Verify OwnTracks pauses/buffers cleanly; stale timestamps beyond `MAX_STALE_INGEST_SECONDS` (600s) or prior completed assignments are safely ignored; 6-digit PIN handoff succeeds cleanly once connectivity resumes. | _Pending field connectivity check_ |
| 4 | End-of-shift toggle OFF (`Quiet` / `Offline`) | Verify zero location POSTs arrive once driver switches OwnTracks off-duty. | _Pending end-of-shift device check_ |
