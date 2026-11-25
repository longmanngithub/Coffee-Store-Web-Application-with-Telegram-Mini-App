CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
SET search_path TO public;
--
-- PostgreSQL database dump
--


-- Dumped from database version 16.14
-- Dumped by pg_dump version 16.14

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
--



SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: account_link_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.account_link_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code_hash text NOT NULL,
    initiator_customer_id uuid NOT NULL,
    initiator_platform text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT account_link_tokens_platform_check CHECK ((initiator_platform = ANY (ARRAY['web'::text, 'telegram'::text])))
);


--
-- Name: audit_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid,
    branch_id uuid,
    actor_user_id text,
    actor_type text NOT NULL,
    action text NOT NULL,
    target_type text NOT NULL,
    target_id text,
    metadata_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: auth_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_accounts (
    id text NOT NULL,
    account_id text NOT NULL,
    provider_id text NOT NULL,
    user_id text NOT NULL,
    access_token text,
    refresh_token text,
    id_token text,
    access_token_expires_at timestamp with time zone,
    refresh_token_expires_at timestamp with time zone,
    scope text,
    password text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: auth_identities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_identities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_id uuid NOT NULL,
    provider text NOT NULL,
    provider_user_id text NOT NULL,
    password_hash text,
    telegram_username text,
    allows_write_to_pm boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT auth_identities_provider_check CHECK ((provider = ANY (ARRAY['email_password'::text, 'telegram'::text])))
);


--
-- Name: auth_rate_limits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_rate_limits (
    bucket_key text NOT NULL,
    hit_count integer DEFAULT 1 NOT NULL,
    window_reset_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: auth_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_sessions (
    id text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    token text NOT NULL,
    ip_address text,
    user_agent text,
    user_id text NOT NULL,
    impersonated_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    mfa_verified_at timestamp with time zone
);


--
-- Name: auth_users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_users (
    id text NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    email_verified boolean DEFAULT false NOT NULL,
    image text,
    phone text,
    role text DEFAULT 'customer'::text NOT NULL,
    banned boolean DEFAULT false NOT NULL,
    ban_reason text,
    ban_expires timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: auth_verifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_verifications (
    id text NOT NULL,
    identifier text NOT NULL,
    value text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: branch_capacity_configs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.branch_capacity_configs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    branch_id uuid NOT NULL,
    max_concurrent_orders integer DEFAULT 15 NOT NULL,
    max_active_cups_per_window integer DEFAULT 40 NOT NULL,
    window_minutes integer DEFAULT 15 NOT NULL,
    base_lead_time_minutes integer DEFAULT 5 NOT NULL,
    throttle_threshold_pct integer DEFAULT 80 NOT NULL,
    throttle_extra_minutes integer DEFAULT 5 NOT NULL,
    is_paused boolean DEFAULT false NOT NULL,
    pause_reason text,
    paused_until_at timestamp with time zone,
    disruption_mode text DEFAULT 'none'::text NOT NULL,
    updated_by_user_id text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT branch_capacity_configs_max_active_cups_per_window_check CHECK ((max_active_cups_per_window >= 1)),
    CONSTRAINT branch_capacity_configs_max_concurrent_orders_check CHECK ((max_concurrent_orders >= 1)),
    CONSTRAINT branch_capacity_configs_throttle_threshold_pct_check CHECK (((throttle_threshold_pct >= 10) AND (throttle_threshold_pct <= 100))),
    CONSTRAINT branch_capacity_configs_window_minutes_check CHECK ((window_minutes >= 5))
);


--
-- Name: branch_delivery_configs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.branch_delivery_configs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    branch_id uuid NOT NULL,
    delivery_enabled boolean DEFAULT false NOT NULL,
    fee_type_override text,
    flat_fee_cents_override integer,
    distance_tiers_override_json jsonb,
    min_order_cents_override integer,
    free_delivery_threshold_cents_override integer,
    max_active_deliveries_override integer,
    hours_override_json jsonb,
    readiness_handoff_checked_at timestamp with time zone,
    readiness_handoff_checked_by_user_id text,
    updated_by_user_id text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT branch_delivery_configs_fee_type_override_check CHECK (((fee_type_override IS NULL) OR (fee_type_override = ANY (ARRAY['flat'::text, 'distance_tiered'::text]))))
);


--
-- Name: branch_delivery_zones; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.branch_delivery_zones (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    branch_id uuid NOT NULL,
    name text NOT NULL,
    zone_type text NOT NULL,
    radius_km double precision,
    polygon_json jsonb,
    priority integer DEFAULT 0 NOT NULL,
    fee_override_type text,
    flat_fee_cents_override integer,
    distance_tiers_override_json jsonb,
    min_order_cents_override integer,
    free_delivery_threshold_cents_override integer,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT branch_delivery_zones_zone_type_check CHECK ((zone_type = ANY (ARRAY['radius_km'::text, 'polygon'::text])))
);


--
-- Name: branch_equipment_status; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.branch_equipment_status (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    branch_id uuid NOT NULL,
    equipment_code text NOT NULL,
    equipment_name text NOT NULL,
    is_operational boolean DEFAULT true NOT NULL,
    note text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    operational_status text DEFAULT 'operational'::text NOT NULL,
    readiness_source text DEFAULT 'manual_override'::text NOT NULL,
    manual_override_active boolean DEFAULT false NOT NULL,
    manual_override_operational boolean,
    manual_override_reason text,
    manual_override_by_user_id text,
    manual_override_at timestamp with time zone,
    last_telemetry_status text,
    last_telemetry_at timestamp with time zone,
    last_telemetry_event_id text,
    last_sequence_num integer DEFAULT 0 NOT NULL,
    stale_after_seconds integer DEFAULT 300 NOT NULL,
    telemetry_metadata_json jsonb,
    asset_tag text,
    serial_number text,
    model_name text,
    maintenance_restriction_active boolean DEFAULT false NOT NULL,
    maintenance_restriction_reason text,
    active_maintenance_ticket_id uuid,
    maintenance_restricted_by_user_id text,
    maintenance_restricted_at timestamp with time zone
);


--
-- Name: branch_ingredient_stocks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.branch_ingredient_stocks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    branch_id uuid NOT NULL,
    ingredient_code text NOT NULL,
    ingredient_name text NOT NULL,
    unit text DEFAULT 'g'::text NOT NULL,
    on_hand_quantity double precision DEFAULT 0 NOT NULL,
    reserved_quantity double precision DEFAULT 0 NOT NULL,
    is_tracking_enabled boolean DEFAULT true NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: branch_product_overrides; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.branch_product_overrides (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    branch_id uuid NOT NULL,
    product_id uuid NOT NULL,
    is_available boolean,
    price_override_cents integer,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: cart_item_options; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cart_item_options (
    cart_item_id uuid NOT NULL,
    option_value_id uuid NOT NULL,
    quantity integer DEFAULT 1 NOT NULL
);


--
-- Name: cart_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cart_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cart_id uuid NOT NULL,
    product_id uuid NOT NULL,
    quantity integer NOT NULL,
    special_instructions character varying(200),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    bundle_id uuid,
    bundle_instance_key text,
    bundle_name_snapshot text,
    bundle_slot_name_snapshot text,
    allocated_unit_price_cents integer,
    CONSTRAINT cart_items_quantity_check CHECK (((quantity >= 1) AND (quantity <= 20)))
);


--
-- Name: carts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.carts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_id uuid NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL
);


--
-- Name: categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.categories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    translations_json jsonb
);


--
-- Name: checklist_run_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.checklist_run_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    run_id uuid NOT NULL,
    item_key text NOT NULL,
    label_snapshot text NOT NULL,
    label_kh_snapshot text,
    requires_evidence boolean DEFAULT false NOT NULL,
    is_completed boolean DEFAULT false NOT NULL,
    completed_by_user_id text,
    completed_at timestamp with time zone,
    evidence_media_asset_id uuid,
    evidence_url text,
    note text,
    sort_order integer DEFAULT 0 NOT NULL
);


--
-- Name: checklist_run_reviews; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.checklist_run_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    run_id uuid NOT NULL,
    review_action text NOT NULL,
    previous_status text NOT NULL,
    next_status text NOT NULL,
    actor_user_id text NOT NULL,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT checklist_run_reviews_review_action_check CHECK ((review_action = ANY (ARRAY['approve'::text, 'flag'::text, 'reopen'::text])))
);


--
-- Name: checklist_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.checklist_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    branch_id uuid NOT NULL,
    template_id uuid NOT NULL,
    template_version_id uuid NOT NULL,
    template_version_number integer NOT NULL,
    sop_body_en_snapshot text NOT NULL,
    sop_body_kh_snapshot text,
    shift_id uuid,
    assigned_membership_id uuid,
    local_run_date text NOT NULL,
    due_at timestamp with time zone NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    acknowledged_by_user_id text,
    acknowledged_at timestamp with time zone,
    completed_by_user_id text,
    completed_at timestamp with time zone,
    reviewed_by_user_id text,
    reviewed_at timestamp with time zone,
    review_note text,
    missed_alert_sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    recurrence_slot_key text,
    reopen_count integer DEFAULT 0 NOT NULL,
    last_reopened_by_user_id text,
    last_reopened_at timestamp with time zone,
    last_reopen_reason text,
    CONSTRAINT checklist_runs_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'acknowledged'::text, 'in_progress'::text, 'completed'::text, 'missed'::text, 'reviewed_approved'::text, 'reviewed_flagged'::text])))
);


--
-- Name: checklist_template_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.checklist_template_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    template_id uuid NOT NULL,
    version_number integer NOT NULL,
    sop_body_en text NOT NULL,
    sop_body_kh text,
    items_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    published_by_user_id text,
    published_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: checklist_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.checklist_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    branch_id uuid,
    code text NOT NULL,
    title text NOT NULL,
    title_kh text,
    checklist_type text NOT NULL,
    recurrence_rule text DEFAULT 'daily_open'::text NOT NULL,
    due_time_local text DEFAULT '07:30'::text NOT NULL,
    requires_acknowledgment boolean DEFAULT true NOT NULL,
    requires_manager_review boolean DEFAULT true NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: customer_consent_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.customer_consent_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    channel text NOT NULL,
    status text NOT NULL,
    source text DEFAULT 'self_service'::text NOT NULL,
    actor_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: customer_delivery_addresses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.customer_delivery_addresses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    customer_id uuid NOT NULL,
    label text NOT NULL,
    recipient_name text,
    contact_phone text,
    address_line text NOT NULL,
    landmark text,
    delivery_instructions text,
    latitude double precision,
    longitude double precision,
    is_default boolean DEFAULT false NOT NULL,
    last_used_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: customer_favorites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.customer_favorites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    customer_id uuid NOT NULL,
    product_id uuid NOT NULL,
    label text NOT NULL,
    selected_options_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    special_instructions character varying(200),
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: customer_loyalty_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.customer_loyalty_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    customer_id uuid NOT NULL,
    points_balance integer DEFAULT 0 NOT NULL,
    reserved_points integer DEFAULT 0 NOT NULL,
    lifetime_points_earned integer DEFAULT 0 NOT NULL,
    stamps_balance integer DEFAULT 0 NOT NULL,
    lifetime_stamps_earned integer DEFAULT 0 NOT NULL,
    current_tier_id uuid,
    points_expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT customer_loyalty_accounts_points_balance_check CHECK ((points_balance >= 0)),
    CONSTRAINT customer_loyalty_accounts_reserved_points_check CHECK ((reserved_points >= 0)),
    CONSTRAINT customer_loyalty_accounts_stamps_balance_check CHECK ((stamps_balance >= 0)),
    CONSTRAINT customer_loyalty_reserved_le_bal CHECK ((reserved_points <= points_balance))
);


--
-- Name: customer_pass_purchases; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.customer_pass_purchases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    customer_id uuid NOT NULL,
    plan_id uuid NOT NULL,
    branch_id uuid,
    renewed_from_pass_id uuid,
    payment_method text NOT NULL,
    payment_classification text DEFAULT 'real_external'::text NOT NULL,
    verification_status text DEFAULT 'unverified'::text NOT NULL,
    provider_evidence_status text DEFAULT 'none'::text NOT NULL,
    amount_cents integer NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    external_reference text,
    verified_by_user_id text,
    verified_at timestamp with time zone,
    refunded_by_user_id text,
    refunded_at timestamp with time zone,
    refund_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    settlement_key text,
    terms_snapshot_json jsonb,
    settlement_review_status text DEFAULT 'ok'::text NOT NULL,
    settlement_review_reason text,
    refund_method text,
    refund_external_reference text,
    refund_idempotency_key text,
    refund_settlement_key text,
    refund_review_status text DEFAULT 'ok'::text NOT NULL,
    refund_review_reason text,
    CONSTRAINT customer_pass_purchases_payment_classification_check CHECK ((payment_classification = 'real_external'::text)),
    CONSTRAINT customer_pass_purchases_payment_method_check CHECK ((payment_method = ANY (ARRAY['cash'::text, 'external_khqr'::text, 'cutluy_khqr'::text]))),
    CONSTRAINT customer_pass_purchases_refund_method_check CHECK (((refund_method IS NULL) OR (refund_method = ANY (ARRAY['cash'::text, 'external_khqr'::text, 'cutluy_khqr'::text])))),
    CONSTRAINT customer_pass_purchases_refund_review_check CHECK ((refund_review_status = ANY (ARRAY['ok'::text, 'ambiguous_legacy_review_required'::text]))),
    CONSTRAINT customer_pass_purchases_review_status_check CHECK ((settlement_review_status = ANY (ARRAY['ok'::text, 'ambiguous_legacy_review_required'::text])))
);


--
-- Name: customer_passes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.customer_passes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    customer_id uuid NOT NULL,
    plan_id uuid,
    purchase_id uuid,
    plan_name_snapshot text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    total_drinks integer NOT NULL,
    reserved_drinks integer DEFAULT 0 NOT NULL,
    redeemed_drinks integer DEFAULT 0 NOT NULL,
    carryover_drinks integer DEFAULT 0 NOT NULL,
    terms_snapshot_json jsonb NOT NULL,
    issued_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    source_type text DEFAULT 'pass_purchase'::text NOT NULL,
    settlement_key text,
    CONSTRAINT customer_passes_redeemed_drinks_check CHECK ((redeemed_drinks >= 0)),
    CONSTRAINT customer_passes_reserved_drinks_check CHECK ((reserved_drinks >= 0)),
    CONSTRAINT customer_passes_source_type_check CHECK ((source_type = ANY (ARRAY['pass_purchase'::text, 'stamp_reward'::text]))),
    CONSTRAINT customer_passes_status_check CHECK ((status = ANY (ARRAY['active'::text, 'exhausted'::text, 'expired'::text, 'revoked_refunded'::text, 'carried_over'::text]))),
    CONSTRAINT customer_passes_usage_bounds_check CHECK (((reserved_drinks + redeemed_drinks) <= total_drinks))
);


--
-- Name: customers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.customers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    display_name text NOT NULL,
    phone text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    better_auth_user_id text,
    is_guest boolean DEFAULT false NOT NULL,
    preferred_locale text DEFAULT 'en'::text NOT NULL,
    avatar_url text
);


--
-- Name: cutluy_webhook_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cutluy_webhook_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cutluy_payment_id text NOT NULL,
    event_type text NOT NULL,
    event_id text,
    processed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: delivery_assignment_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.delivery_assignment_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    assignment_id uuid NOT NULL,
    order_id uuid NOT NULL,
    event_type text NOT NULL,
    from_status text,
    to_status text NOT NULL,
    actor_user_id text,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: delivery_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.delivery_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    order_id uuid NOT NULL,
    branch_id uuid NOT NULL,
    assigned_membership_id uuid,
    vehicle_id uuid,
    status text DEFAULT 'pending_dispatch'::text NOT NULL,
    attempt_number integer DEFAULT 1 NOT NULL,
    assigned_at timestamp with time zone,
    collected_at timestamp with time zone,
    en_route_at timestamp with time zone,
    arrived_at timestamp with time zone,
    delivered_at timestamp with time zone,
    failed_at timestamp with time zone,
    returned_at timestamp with time zone,
    failure_reason text,
    return_note text,
    assigned_by_user_id text,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    primary_tracking_started_at timestamp with time zone,
    is_cod boolean DEFAULT false NOT NULL,
    cod_amount_cents integer DEFAULT 0 NOT NULL,
    cod_status text DEFAULT 'not_applicable'::text NOT NULL,
    cod_collected_at timestamp with time zone,
    cod_collected_by_membership_id uuid,
    cod_collected_amount_cents integer,
    cod_settled_at timestamp with time zone,
    cod_settled_by_user_id text,
    cod_register_session_id uuid,
    cod_notes text,
    CONSTRAINT delivery_assignments_cod_status_check CHECK ((cod_status = ANY (ARRAY['not_applicable'::text, 'pending_collection'::text, 'collected_by_driver'::text, 'handed_over_verified'::text, 'discrepancy'::text, 'waived_canceled'::text]))),
    CONSTRAINT delivery_assignments_status_check CHECK ((status = ANY (ARRAY['pending_dispatch'::text, 'assigned'::text, 'collected'::text, 'en_route'::text, 'arrived'::text, 'delivered'::text, 'failed_attempt'::text, 'redelivery_scheduled'::text, 'returning_to_branch'::text, 'returned_to_branch'::text, 'canceled'::text])))
);


--
-- Name: delivery_handoff_credentials; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.delivery_handoff_credentials (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    order_id uuid NOT NULL,
    assignment_id uuid,
    pin_code text NOT NULL,
    pin_hash text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    failed_attempts integer DEFAULT 0 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    consumed_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_handoff_credentials_status_check CHECK ((status = ANY (ARRAY['active'::text, 'consumed'::text, 'expired'::text, 'superseded'::text, 'locked'::text])))
);


--
-- Name: delivery_vehicles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.delivery_vehicles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    branch_id uuid NOT NULL,
    plate_number text NOT NULL,
    vehicle_type text NOT NULL,
    make_model text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    assigned_membership_id uuid,
    registration_expires_at timestamp with time zone,
    insurance_expires_at timestamp with time zone,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_vehicles_status_check CHECK ((status = ANY (ARRAY['active'::text, 'maintenance'::text, 'inactive'::text]))),
    CONSTRAINT delivery_vehicles_vehicle_type_check CHECK ((vehicle_type = ANY (ARRAY['motorbike'::text, 'ebike'::text, 'bicycle'::text, 'car'::text, 'van'::text])))
);


--
-- Name: driver_documents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.driver_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    membership_id uuid NOT NULL,
    branch_id uuid NOT NULL,
    document_type text NOT NULL,
    document_number_masked text NOT NULL,
    expires_at timestamp with time zone,
    private_media_id uuid,
    verification_status text DEFAULT 'verified'::text NOT NULL,
    verified_by_user_id text,
    verified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT driver_documents_document_type_check CHECK ((document_type = ANY (ARRAY['drivers_license'::text, 'national_id'::text, 'vehicle_registration'::text, 'insurance'::text, 'other'::text])))
);


--
-- Name: driver_expenses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.driver_expenses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    membership_id uuid NOT NULL,
    branch_id uuid NOT NULL,
    vehicle_id uuid,
    category text NOT NULL,
    amount_cents integer NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    expense_date text NOT NULL,
    description text NOT NULL,
    receipt_private_media_id uuid,
    status text DEFAULT 'pending'::text NOT NULL,
    reviewed_by_user_id text,
    reviewed_at timestamp with time zone,
    review_note text,
    external_payout_reference text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT driver_expenses_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT driver_expenses_category_check CHECK ((category = ANY (ARRAY['fuel'::text, 'parking'::text, 'toll'::text, 'maintenance_minor'::text, 'phone_data'::text, 'other'::text]))),
    CONSTRAINT driver_expenses_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])))
);


--
-- Name: driver_latest_locations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.driver_latest_locations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    membership_id uuid NOT NULL,
    assignment_id uuid,
    device_id uuid,
    latitude double precision NOT NULL,
    longitude double precision NOT NULL,
    accuracy_m double precision,
    velocity_kmh double precision,
    battery_pct integer,
    fix_timestamp timestamp with time zone NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL
);


--
-- Name: driver_onboarding_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.driver_onboarding_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    membership_id uuid NOT NULL,
    user_id text NOT NULL,
    issued_by_user_id text,
    token_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: driver_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.driver_profiles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    membership_id uuid NOT NULL,
    availability_status text DEFAULT 'offline'::text NOT NULL,
    max_active_jobs integer DEFAULT 2 NOT NULL,
    default_vehicle_id uuid,
    is_delivery_eligible boolean DEFAULT true NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT driver_profiles_availability_status_check CHECK ((availability_status = ANY (ARRAY['offline'::text, 'available'::text, 'busy'::text, 'on_break'::text]))),
    CONSTRAINT driver_profiles_max_active_jobs_check CHECK (((max_active_jobs >= 1) AND (max_active_jobs <= 10)))
);


--
-- Name: driver_safety_checks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.driver_safety_checks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    membership_id uuid NOT NULL,
    branch_id uuid NOT NULL,
    vehicle_id uuid,
    local_shift_date text NOT NULL,
    passed boolean NOT NULL,
    checklist_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    notes text,
    checked_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: driver_tracking_devices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.driver_tracking_devices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    membership_id uuid NOT NULL,
    device_code text NOT NULL,
    device_label text NOT NULL,
    platform text DEFAULT 'android'::text NOT NULL,
    token_hash text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    revoked_at timestamp with time zone,
    revoked_reason text,
    last_seen_at timestamp with time zone,
    last_battery_pct integer,
    paired_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    last_accepted_fix_at timestamp with time zone
);


--
-- Name: email_otp_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_otp_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text NOT NULL,
    purpose text NOT NULL,
    code_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    attempt_count integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: equipment_inspection_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.equipment_inspection_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    branch_id uuid NOT NULL,
    equipment_code text NOT NULL,
    equipment_name text NOT NULL,
    schedule_id uuid,
    ticket_id uuid,
    outcome text NOT NULL,
    checklist_summary text NOT NULL,
    technician_notes text,
    service_cost_cents integer DEFAULT 0 NOT NULL,
    inspected_by_user_id text,
    inspected_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT equipment_inspection_logs_outcome_check CHECK ((outcome = ANY (ARRAY['pass'::text, 'conditional_pass'::text, 'fail_out_of_service'::text])))
);


--
-- Name: equipment_maintenance_schedules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.equipment_maintenance_schedules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    branch_id uuid NOT NULL,
    equipment_code text NOT NULL,
    equipment_name text NOT NULL,
    task_type text NOT NULL,
    title text NOT NULL,
    interval_days integer DEFAULT 7 NOT NULL,
    last_completed_at timestamp with time zone,
    next_due_at timestamp with time zone NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    instructions text,
    created_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: equipment_repair_tickets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.equipment_repair_tickets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    branch_id uuid NOT NULL,
    ticket_number text NOT NULL,
    equipment_code text NOT NULL,
    equipment_name text NOT NULL,
    priority text DEFAULT 'high'::text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    takes_equipment_out_of_service boolean DEFAULT true NOT NULL,
    issue_summary text NOT NULL,
    technician_name text,
    technician_notes text,
    parts_cost_cents integer DEFAULT 0 NOT NULL,
    labor_cost_cents integer DEFAULT 0 NOT NULL,
    total_service_cost_cents integer DEFAULT 0 NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    reported_by_user_id text,
    closed_by_user_id text,
    closed_at timestamp with time zone,
    resolution_summary text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT equipment_repair_tickets_status_check CHECK ((status = ANY (ARRAY['open'::text, 'in_progress'::text, 'awaiting_parts'::text, 'resolved'::text, 'closed'::text])))
);


--
-- Name: equipment_telemetry_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.equipment_telemetry_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    branch_id uuid NOT NULL,
    equipment_code text NOT NULL,
    event_id text NOT NULL,
    source text DEFAULT 'telemetry'::text NOT NULL,
    operational_status text NOT NULL,
    sequence_num integer DEFAULT 0 NOT NULL,
    observed_at timestamp with time zone NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    processing_outcome text DEFAULT 'applied'::text NOT NULL,
    metrics_json jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: inventory_batch_inputs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_batch_inputs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    batch_id uuid NOT NULL,
    item_id uuid NOT NULL,
    item_code text NOT NULL,
    item_name_snapshot text NOT NULL,
    lot_id uuid NOT NULL,
    lot_number_snapshot text NOT NULL,
    unit text DEFAULT 'g'::text NOT NULL,
    quantity_used double precision NOT NULL,
    unit_cost_micro_cents_snapshot integer DEFAULT 0 NOT NULL,
    total_cost_cents integer DEFAULT 0 NOT NULL
);


--
-- Name: inventory_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_batches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    batch_number text NOT NULL,
    location_id uuid NOT NULL,
    branch_id uuid,
    output_item_id uuid NOT NULL,
    output_item_code text NOT NULL,
    output_item_name text NOT NULL,
    output_unit text DEFAULT 'ml'::text NOT NULL,
    output_lot_id uuid,
    output_lot_number text NOT NULL,
    expected_output_quantity double precision NOT NULL,
    actual_output_quantity double precision NOT NULL,
    yield_pct double precision DEFAULT 100 NOT NULL,
    total_input_cost_cents integer DEFAULT 0 NOT NULL,
    output_unit_cost_micro_cents integer DEFAULT 0 NOT NULL,
    valuation_method text DEFAULT 'fifo'::text NOT NULL,
    expires_at timestamp with time zone,
    notes text,
    produced_by_user_id text,
    produced_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: inventory_cost_adjustments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_cost_adjustments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    location_id uuid,
    item_id uuid NOT NULL,
    item_code text NOT NULL,
    lot_id uuid,
    previous_unit_cost_micro_cents integer DEFAULT 0 NOT NULL,
    new_unit_cost_micro_cents integer DEFAULT 0 NOT NULL,
    reason text NOT NULL,
    actor_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: inventory_cost_layer_consumptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_cost_layer_consumptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    layer_id uuid NOT NULL,
    movement_id uuid,
    location_id uuid NOT NULL,
    item_code text NOT NULL,
    quantity_consumed double precision NOT NULL,
    unit_cost_micro_cents integer DEFAULT 0 NOT NULL,
    total_cost_cents integer DEFAULT 0 NOT NULL,
    idempotency_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT inventory_cost_layer_consumptions_quantity_consumed_check CHECK ((quantity_consumed > (0)::double precision))
);


--
-- Name: inventory_cost_layers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_cost_layers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    location_id uuid NOT NULL,
    branch_id uuid,
    item_id uuid NOT NULL,
    item_code text NOT NULL,
    lot_id uuid,
    source_movement_id uuid,
    source_type text DEFAULT 'manual_receipt'::text NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    initial_quantity double precision NOT NULL,
    remaining_quantity double precision NOT NULL,
    unit_cost_micro_cents integer DEFAULT 0 NOT NULL,
    cost_status text DEFAULT 'unresolved_opening_cost'::text NOT NULL,
    ambiguous_opening_balance boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT inventory_cost_layers_cost_status_check CHECK ((cost_status = ANY (ARRAY['resolved'::text, 'unresolved_opening_cost'::text]))),
    CONSTRAINT inventory_cost_layers_initial_quantity_check CHECK ((initial_quantity >= (0)::double precision)),
    CONSTRAINT inventory_cost_layers_remaining_quantity_check CHECK ((remaining_quantity >= (0)::double precision))
);


--
-- Name: inventory_count_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_count_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    count_id uuid NOT NULL,
    item_id uuid NOT NULL,
    item_code text NOT NULL,
    item_name text NOT NULL,
    lot_id uuid,
    lot_number text,
    unit text DEFAULT 'g'::text NOT NULL,
    expected_quantity double precision NOT NULL,
    counted_quantity double precision NOT NULL,
    variance_quantity double precision NOT NULL,
    unit_cost_micro_cents integer DEFAULT 0 NOT NULL,
    variance_cost_cents integer DEFAULT 0 NOT NULL,
    note text
);


--
-- Name: inventory_counts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_counts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    count_number text NOT NULL,
    location_id uuid NOT NULL,
    branch_id uuid,
    status text DEFAULT 'submitted'::text NOT NULL,
    notes text,
    counted_by_user_id text,
    approved_by_user_id text,
    approved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: inventory_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    item_code text NOT NULL,
    name text NOT NULL,
    name_kh text,
    item_type text DEFAULT 'ingredient'::text NOT NULL,
    base_unit text DEFAULT 'g'::text NOT NULL,
    reorder_point double precision DEFAULT 0 NOT NULL,
    par_level double precision DEFAULT 0 NOT NULL,
    default_unit_cost_micro_cents integer DEFAULT 0 NOT NULL,
    weighted_avg_cost_micro_cents integer DEFAULT 0 NOT NULL,
    cost_status text DEFAULT 'unresolved_opening_cost'::text NOT NULL,
    is_lot_tracked boolean DEFAULT true NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    image_path text,
    notes text DEFAULT ''::text NOT NULL,
    allergen_tags_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT inventory_items_item_type_check CHECK ((item_type = ANY (ARRAY['ingredient'::text, 'packaging'::text, 'prepared_item'::text])))
);


--
-- Name: inventory_locations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_locations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    branch_id uuid,
    location_code text NOT NULL,
    name text NOT NULL,
    location_type text DEFAULT 'branch_stockroom'::text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT inventory_locations_location_type_check CHECK ((location_type = ANY (ARRAY['branch_stockroom'::text, 'central_warehouse'::text])))
);


--
-- Name: inventory_lots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_lots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    location_id uuid NOT NULL,
    branch_id uuid,
    item_id uuid NOT NULL,
    item_code text NOT NULL,
    lot_number text NOT NULL,
    source_type text DEFAULT 'manual_receipt'::text NOT NULL,
    source_reference_id text,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    manufactured_at timestamp with time zone,
    expires_at timestamp with time zone,
    status text DEFAULT 'available'::text NOT NULL,
    initial_quantity double precision DEFAULT 0 NOT NULL,
    quantity_on_hand double precision DEFAULT 0 NOT NULL,
    quantity_reserved double precision DEFAULT 0 NOT NULL,
    unit_cost_micro_cents integer DEFAULT 0 NOT NULL,
    cost_status text DEFAULT 'unresolved_opening_cost'::text NOT NULL,
    notes text,
    created_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT inventory_lots_quantity_on_hand_check CHECK ((quantity_on_hand >= (0)::double precision)),
    CONSTRAINT inventory_lots_quantity_reserved_check CHECK ((quantity_reserved >= (0)::double precision)),
    CONSTRAINT inventory_lots_status_check CHECK ((status = ANY (ARRAY['available'::text, 'quarantined'::text, 'expired'::text, 'depleted'::text])))
);


--
-- Name: inventory_movements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_movements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    location_id uuid NOT NULL,
    branch_id uuid,
    item_id uuid NOT NULL,
    item_code text NOT NULL,
    lot_id uuid,
    order_id uuid,
    movement_type text NOT NULL,
    quantity_delta double precision DEFAULT 0 NOT NULL,
    reserved_delta double precision DEFAULT 0 NOT NULL,
    resulting_on_hand double precision DEFAULT 0 NOT NULL,
    resulting_reserved double precision DEFAULT 0 NOT NULL,
    unit_cost_micro_cents integer DEFAULT 0 NOT NULL,
    total_cost_cents integer DEFAULT 0 NOT NULL,
    valuation_method text DEFAULT 'fifo'::text NOT NULL,
    reference_type text NOT NULL,
    reference_id text NOT NULL,
    idempotency_key text NOT NULL,
    reason text,
    metadata_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    actor_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: inventory_purchase_order_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_purchase_order_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    purchase_order_id uuid NOT NULL,
    item_id uuid NOT NULL,
    item_code text NOT NULL,
    item_name_snapshot text NOT NULL,
    unit text DEFAULT 'g'::text NOT NULL,
    ordered_quantity double precision NOT NULL,
    received_quantity double precision DEFAULT 0 NOT NULL,
    rejected_quantity double precision DEFAULT 0 NOT NULL,
    unit_cost_micro_cents integer DEFAULT 0 NOT NULL,
    line_total_cents integer DEFAULT 0 NOT NULL
);


--
-- Name: inventory_purchase_orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_purchase_orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    po_number text NOT NULL,
    supplier_id uuid NOT NULL,
    destination_location_id uuid NOT NULL,
    branch_id uuid,
    status text DEFAULT 'draft'::text NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    subtotal_cents integer DEFAULT 0 NOT NULL,
    notes text,
    requested_by_user_id text,
    approved_by_user_id text,
    approved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT inventory_purchase_orders_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'submitted'::text, 'approved'::text, 'partially_received'::text, 'received'::text, 'canceled'::text])))
);


--
-- Name: inventory_purchase_receipt_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_purchase_receipt_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    receipt_id uuid NOT NULL,
    po_line_id uuid NOT NULL,
    item_code text NOT NULL,
    received_quantity double precision NOT NULL,
    rejected_quantity double precision DEFAULT 0 NOT NULL,
    quality_status text DEFAULT 'accepted'::text NOT NULL,
    discrepancy_reason text,
    lot_number text NOT NULL,
    lot_id uuid,
    expires_at timestamp with time zone,
    unit_cost_micro_cents integer DEFAULT 0 NOT NULL
);


--
-- Name: inventory_purchase_receipts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_purchase_receipts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    purchase_order_id uuid NOT NULL,
    receipt_number text NOT NULL,
    idempotency_key text NOT NULL,
    supplier_invoice_ref text,
    notes text,
    received_by_user_id text,
    received_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: inventory_supplier_price_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_supplier_price_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    supplier_id uuid NOT NULL,
    item_id uuid NOT NULL,
    item_code text NOT NULL,
    unit text DEFAULT 'g'::text NOT NULL,
    unit_cost_micro_cents integer DEFAULT 0 NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    min_order_qty double precision DEFAULT 1 NOT NULL,
    effective_from timestamp with time zone DEFAULT now() NOT NULL,
    recorded_by_user_id text,
    source_po_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: inventory_suppliers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_suppliers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    contact_name text,
    email text,
    phone text,
    address text,
    lead_time_days integer DEFAULT 2 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: inventory_transfer_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_transfer_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    transfer_id uuid NOT NULL,
    item_id uuid NOT NULL,
    item_code text NOT NULL,
    item_name_snapshot text NOT NULL,
    unit text DEFAULT 'g'::text NOT NULL,
    source_lot_id uuid NOT NULL,
    lot_number_snapshot text NOT NULL,
    expires_at_snapshot timestamp with time zone,
    unit_cost_micro_cents_snapshot integer DEFAULT 0 NOT NULL,
    requested_quantity double precision NOT NULL,
    approved_quantity double precision DEFAULT 0 NOT NULL,
    dispatched_quantity double precision DEFAULT 0 NOT NULL,
    in_transit_quantity double precision DEFAULT 0 NOT NULL,
    received_quantity double precision DEFAULT 0 NOT NULL,
    discrepancy_quantity double precision DEFAULT 0 NOT NULL,
    discrepancy_reason text,
    destination_lot_id uuid
);


--
-- Name: inventory_transfers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_transfers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    transfer_number text NOT NULL,
    source_location_id uuid NOT NULL,
    source_branch_id uuid,
    destination_location_id uuid NOT NULL,
    destination_branch_id uuid,
    status text DEFAULT 'requested'::text NOT NULL,
    notes text,
    requested_by_user_id text,
    approved_by_user_id text,
    dispatched_by_user_id text,
    received_by_user_id text,
    approved_at timestamp with time zone,
    dispatched_at timestamp with time zone,
    received_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT inventory_transfers_status_check CHECK ((status = ANY (ARRAY['requested'::text, 'approved'::text, 'in_transit'::text, 'partially_received'::text, 'received'::text, 'canceled'::text])))
);


--
-- Name: inventory_waste_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_waste_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    location_id uuid NOT NULL,
    branch_id uuid,
    item_id uuid NOT NULL,
    item_code text NOT NULL,
    item_name text NOT NULL,
    lot_id uuid,
    order_id uuid,
    batch_id uuid,
    reason text NOT NULL,
    quantity double precision NOT NULL,
    unit text DEFAULT 'g'::text NOT NULL,
    unit_cost_micro_cents integer DEFAULT 0 NOT NULL,
    total_cost_cents integer DEFAULT 0 NOT NULL,
    already_deducted_from_stock boolean DEFAULT false NOT NULL,
    notes text,
    actor_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT inventory_waste_records_reason_check CHECK ((reason = ANY (ARRAY['expired'::text, 'damaged'::text, 'preparation_waste'::text, 'spoilage'::text, 'count_variance'::text, 'transit_discrepancy'::text])))
);


--
-- Name: kds_order_item_tickets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.kds_order_item_tickets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    order_id uuid NOT NULL,
    order_item_id uuid NOT NULL,
    branch_id uuid,
    station_code text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    priority_level text DEFAULT 'standard'::text NOT NULL,
    sequence_num integer DEFAULT 0 NOT NULL,
    sla_target_seconds integer DEFAULT 240 NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    last_mutation_key text,
    started_at timestamp with time zone,
    ready_at timestamp with time zone,
    packed_at timestamp with time zone,
    bumped_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kds_order_item_tickets_station_code_check CHECK ((station_code = ANY (ARRAY['espresso_bar'::text, 'cold_bar'::text, 'bakery_kitchen'::text, 'pack_handoff'::text]))),
    CONSTRAINT kds_order_item_tickets_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'in_progress'::text, 'ready'::text, 'packed'::text, 'canceled'::text])))
);


--
-- Name: loyalty_ledger_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.loyalty_ledger_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    customer_id uuid NOT NULL,
    order_id uuid,
    payment_id uuid,
    refund_id uuid,
    branch_id uuid,
    actor_user_id text,
    entry_type text NOT NULL,
    points_delta integer DEFAULT 0 NOT NULL,
    stamps_delta integer DEFAULT 0 NOT NULL,
    balance_after_points integer DEFAULT 0 NOT NULL,
    balance_after_stamps integer DEFAULT 0 NOT NULL,
    reason text NOT NULL,
    idempotency_key text NOT NULL,
    metadata_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: loyalty_program_configs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.loyalty_program_configs (
    merchant_id uuid NOT NULL,
    policy_approval_status text DEFAULT 'configured_staging_pending_approval'::text NOT NULL,
    is_enabled boolean DEFAULT true NOT NULL,
    points_per_dollar integer DEFAULT 10 NOT NULL,
    stamps_per_eligible_drink integer DEFAULT 1 NOT NULL,
    stamps_for_reward integer DEFAULT 10 NOT NULL,
    point_value_cents integer DEFAULT 1 NOT NULL,
    min_redeem_points integer DEFAULT 100 NOT NULL,
    max_redeem_pct_bps integer DEFAULT 10000 NOT NULL,
    points_expiry_days integer DEFAULT 365,
    earn_milestone text DEFAULT 'verified_pickup'::text NOT NULL,
    pass_finalize_milestone text DEFAULT 'preparing'::text NOT NULL,
    no_show_policy text DEFAULT 'forfeit'::text NOT NULL,
    allow_pass_carryover boolean DEFAULT false NOT NULL,
    max_carryover_drinks integer DEFAULT 3 NOT NULL,
    already_redeemed_pass_refund_policy text DEFAULT 'block_pending_approval'::text NOT NULL,
    eligible_category_slugs_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    eligible_branch_ids_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    updated_by_user_id text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    stamp_reward_type text DEFAULT 'single_drink_pass'::text NOT NULL,
    stamp_reward_label text DEFAULT 'Free Regular Kampot Drink (Staging Fixture)'::text NOT NULL,
    stamp_reward_label_kh text DEFAULT 'ភេសជ្ជៈឥតគិតថ្លៃ ១ កែវ (សាកល្បង)'::text,
    stamp_reward_cap_cents integer DEFAULT 450 NOT NULL,
    stamp_reward_validity_days integer DEFAULT 30 NOT NULL,
    stamp_reward_bonus_points integer DEFAULT 500 NOT NULL,
    CONSTRAINT loyalty_cfg_stamp_cap_pos CHECK (((stamp_reward_cap_cents > 0) AND (stamp_reward_validity_days > 0) AND (stamp_reward_bonus_points > 0))),
    CONSTRAINT loyalty_cfg_stamp_reward_type_check CHECK ((stamp_reward_type = ANY (ARRAY['single_drink_pass'::text, 'bonus_points'::text]))),
    CONSTRAINT loyalty_program_configs_already_redeemed_pass_refund_poli_check CHECK ((already_redeemed_pass_refund_policy = ANY (ARRAY['block_pending_approval'::text, 'pro_rata_credit'::text, 'full_refund_revoke'::text]))),
    CONSTRAINT loyalty_program_configs_earn_milestone_check CHECK ((earn_milestone = ANY (ARRAY['verified_pickup'::text, 'paid'::text]))),
    CONSTRAINT loyalty_program_configs_no_show_policy_check CHECK ((no_show_policy = ANY (ARRAY['forfeit'::text, 'release'::text]))),
    CONSTRAINT loyalty_program_configs_pass_finalize_milestone_check CHECK ((pass_finalize_milestone = ANY (ARRAY['preparing'::text, 'verified_pickup'::text]))),
    CONSTRAINT loyalty_program_configs_policy_approval_status_check CHECK ((policy_approval_status = ANY (ARRAY['configured_staging_pending_approval'::text, 'approved_live'::text])))
);


--
-- Name: loyalty_tiers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.loyalty_tiers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    name_kh text,
    min_lifetime_points integer DEFAULT 0 NOT NULL,
    earn_multiplier_bps integer DEFAULT 10000 NOT NULL,
    perks_summary text,
    perks_summary_kh text,
    sort_order integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: media_assets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.media_assets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    folder text DEFAULT 'drinks'::text NOT NULL,
    title text NOT NULL,
    alt_text text NOT NULL,
    alt_text_kh text,
    tags_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    original_url text NOT NULL,
    variants_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    mime_type text DEFAULT 'image/webp'::text NOT NULL,
    width integer,
    height integer,
    byte_size integer,
    is_archived boolean DEFAULT false NOT NULL,
    uploaded_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: membership_branch_scopes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.membership_branch_scopes (
    membership_id uuid NOT NULL,
    branch_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: menu_discount_redemptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.menu_discount_redemptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    discount_id uuid NOT NULL,
    order_id uuid NOT NULL,
    customer_id uuid,
    discount_cents integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT menu_discount_redemptions_discount_cents_check CHECK ((discount_cents >= 0))
);


--
-- Name: menu_discounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.menu_discounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    code text,
    name text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    discount_type text NOT NULL,
    scope_type text NOT NULL,
    target_category_ids_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    target_product_ids_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    branch_ids_json jsonb,
    value_bps integer DEFAULT 0 NOT NULL,
    value_cents integer DEFAULT 0 NOT NULL,
    buy_quantity integer,
    get_quantity integer,
    get_discount_bps integer,
    min_order_cents integer DEFAULT 0 NOT NULL,
    max_discount_cents integer,
    priority integer DEFAULT 100 NOT NULL,
    is_stackable boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    days_of_week_json jsonb,
    daily_start_time text,
    daily_end_time text,
    max_redemptions integer,
    max_per_customer integer,
    redemption_count integer DEFAULT 0 NOT NULL,
    created_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT menu_discounts_buy_quantity_check CHECK (((buy_quantity IS NULL) OR (buy_quantity >= 1))),
    CONSTRAINT menu_discounts_discount_type_check CHECK ((discount_type = ANY (ARRAY['percentage'::text, 'fixed_amount'::text, 'buy_x_get_y'::text]))),
    CONSTRAINT menu_discounts_get_discount_bps_check CHECK (((get_discount_bps IS NULL) OR ((get_discount_bps >= 1) AND (get_discount_bps <= 10000)))),
    CONSTRAINT menu_discounts_get_quantity_check CHECK (((get_quantity IS NULL) OR (get_quantity >= 1))),
    CONSTRAINT menu_discounts_max_discount_cents_check CHECK (((max_discount_cents IS NULL) OR (max_discount_cents >= 0))),
    CONSTRAINT menu_discounts_max_per_customer_check CHECK (((max_per_customer IS NULL) OR (max_per_customer >= 1))),
    CONSTRAINT menu_discounts_max_redemptions_check CHECK (((max_redemptions IS NULL) OR (max_redemptions >= 1))),
    CONSTRAINT menu_discounts_min_order_cents_check CHECK ((min_order_cents >= 0)),
    CONSTRAINT menu_discounts_redemption_count_check CHECK ((redemption_count >= 0)),
    CONSTRAINT menu_discounts_scope_type_check CHECK ((scope_type = ANY (ARRAY['all_menu'::text, 'category'::text, 'product_batch'::text, 'order_subtotal'::text]))),
    CONSTRAINT menu_discounts_value_bps_check CHECK (((value_bps >= 0) AND (value_bps <= 10000))),
    CONSTRAINT menu_discounts_value_cents_check CHECK ((value_cents >= 0))
);


--
-- Name: merchant_applications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.merchant_applications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_name text NOT NULL,
    requested_slug text NOT NULL,
    owner_email text NOT NULL,
    owner_name text NOT NULL,
    contact_phone text,
    country_code character(2) DEFAULT 'KH'::bpchar NOT NULL,
    base_currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    notes text,
    status text DEFAULT 'pending'::text NOT NULL,
    reviewed_by_user_id text,
    reviewed_at timestamp with time zone,
    decision_note text,
    created_merchant_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: merchant_custom_domains; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.merchant_custom_domains (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    hostname text NOT NULL,
    verification_token text NOT NULL,
    verification_status text DEFAULT 'pending_dns'::text NOT NULL,
    https_status text DEFAULT 'pending'::text NOT NULL,
    is_primary boolean DEFAULT false NOT NULL,
    verified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT merchant_custom_domains_https_status_check CHECK ((https_status = ANY (ARRAY['pending'::text, 'provisioned'::text]))),
    CONSTRAINT merchant_custom_domains_verification_status_check CHECK ((verification_status = ANY (ARRAY['pending_dns'::text, 'verified'::text, 'failed'::text])))
);


--
-- Name: merchant_customers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.merchant_customers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    is_guest boolean DEFAULT false NOT NULL,
    preferred_locale text DEFAULT 'en'::text NOT NULL,
    marketing_consent_status text DEFAULT 'not_asked'::text NOT NULL,
    marketing_consented_at timestamp with time zone,
    anonymized_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: merchant_delivery_defaults; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.merchant_delivery_defaults (
    merchant_id uuid NOT NULL,
    delivery_enabled_default boolean DEFAULT false NOT NULL,
    fee_type text DEFAULT 'distance_tiered'::text NOT NULL,
    flat_fee_cents integer DEFAULT 150 NOT NULL,
    distance_tiers_json jsonb DEFAULT '[{"upToKm": 2, "feeCents": 100}, {"upToKm": 5, "feeCents": 150}, {"upToKm": 10, "feeCents": 250}]'::jsonb NOT NULL,
    min_order_cents integer DEFAULT 300 NOT NULL,
    free_delivery_threshold_cents integer DEFAULT 1500,
    max_active_deliveries_per_branch integer DEFAULT 20 NOT NULL,
    default_hours_json jsonb DEFAULT '{"open": "07:00", "close": "20:00", "enabled": true}'::jsonb NOT NULL,
    default_radius_km double precision DEFAULT 5 NOT NULL,
    require_vehicle boolean DEFAULT true NOT NULL,
    require_valid_documents boolean DEFAULT true NOT NULL,
    require_preshift_safety_check boolean DEFAULT true NOT NULL,
    pin_expiry_minutes integer DEFAULT 120 NOT NULL,
    location_ttl_minutes integer DEFAULT 30 NOT NULL,
    stale_threshold_seconds integer DEFAULT 90 NOT NULL,
    updated_by_user_id text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT merchant_delivery_defaults_fee_type_check CHECK ((fee_type = ANY (ARRAY['flat'::text, 'distance_tiered'::text]))),
    CONSTRAINT merchant_delivery_defaults_flat_fee_cents_check CHECK ((flat_fee_cents >= 0)),
    CONSTRAINT merchant_delivery_defaults_max_active_deliveries_per_bran_check CHECK ((max_active_deliveries_per_branch >= 1)),
    CONSTRAINT merchant_delivery_defaults_min_order_cents_check CHECK ((min_order_cents >= 0))
);


--
-- Name: merchant_exchange_rates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.merchant_exchange_rates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    from_currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    to_currency character(3) DEFAULT 'KHR'::bpchar NOT NULL,
    rate integer NOT NULL,
    rounding_step integer DEFAULT 100 NOT NULL,
    effective_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: merchant_inventory_policies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.merchant_inventory_policies (
    merchant_id uuid NOT NULL,
    valuation_method text DEFAULT 'fifo'::text NOT NULL,
    valuation_policy_status text DEFAULT 'configured_staging_pending_finance_signoff'::text NOT NULL,
    unpaid_order_expiry_minutes integer DEFAULT 30,
    default_telemetry_stale_seconds integer DEFAULT 300 NOT NULL,
    fail_closed_on_stale_telemetry boolean DEFAULT true NOT NULL,
    updated_by_user_id text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT merchant_inventory_policies_unpaid_order_expiry_minutes_check CHECK (((unpaid_order_expiry_minutes IS NULL) OR (unpaid_order_expiry_minutes >= 1))),
    CONSTRAINT merchant_inventory_policies_valuation_method_check CHECK ((valuation_method = ANY (ARRAY['fifo'::text, 'weighted_average'::text])))
);


--
-- Name: merchant_memberships; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.merchant_memberships (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    auth_user_id text,
    staff_user_id uuid,
    email text NOT NULL,
    display_name text NOT NULL,
    role_id uuid,
    branch_scope_mode text DEFAULT 'all_branches'::text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    invited_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: merchant_pricing_policies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.merchant_pricing_policies (
    merchant_id uuid NOT NULL,
    default_tax_category_code text,
    service_charge_bps integer DEFAULT 0 NOT NULL,
    service_charge_label text DEFAULT 'Service Charge'::text NOT NULL,
    allow_tips boolean DEFAULT true NOT NULL,
    max_discount_bps_without_approval integer DEFAULT 1000 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT merchant_pricing_policies_max_discount_bps_without_approv_check CHECK (((max_discount_bps_without_approval >= 0) AND (max_discount_bps_without_approval <= 10000))),
    CONSTRAINT merchant_pricing_policies_service_charge_bps_check CHECK (((service_charge_bps >= 0) AND (service_charge_bps <= 3000)))
);


--
-- Name: merchant_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.merchant_roles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    role_key text NOT NULL,
    name text NOT NULL,
    is_system boolean DEFAULT false NOT NULL,
    permissions_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    color text DEFAULT '#3B82F6'::text NOT NULL
);


--
-- Name: merchant_subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.merchant_subscriptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    plan_id uuid NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    effective_from timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone,
    grace_until timestamp with time zone,
    branch_limit_override integer,
    staff_limit_override integer,
    feature_overrides_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    assigned_by_user_id text,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: merchants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.merchants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    status text DEFAULT 'pending_review'::text NOT NULL,
    country_code character(2) DEFAULT 'KH'::bpchar NOT NULL,
    base_currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    checkout_currencies jsonb DEFAULT '["USD", "KHR"]'::jsonb NOT NULL,
    default_locale text DEFAULT 'en'::text NOT NULL,
    translations_json jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    ops_signoff_status text DEFAULT 'staging'::text NOT NULL,
    ops_signed_off_at timestamp with time zone,
    ops_signed_off_by text,
    CONSTRAINT merchants_currency_check CHECK ((base_currency = ANY (ARRAY['USD'::bpchar, 'KHR'::bpchar]))),
    CONSTRAINT merchants_locale_check CHECK ((default_locale = ANY (ARRAY['kh'::text, 'en'::text]))),
    CONSTRAINT merchants_ops_signoff_status_check CHECK ((ops_signoff_status = ANY (ARRAY['staging'::text, 'approved'::text]))),
    CONSTRAINT merchants_status_check CHECK ((status = ANY (ARRAY['pending_review'::text, 'approved'::text, 'active'::text, 'suspended'::text, 'rejected'::text])))
);


--
-- Name: notification_deliveries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_deliveries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    order_id uuid,
    customer_id uuid,
    channel text NOT NULL,
    template_key text NOT NULL,
    locale text DEFAULT 'en'::text NOT NULL,
    recipient text,
    payload_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempt_count integer DEFAULT 0 NOT NULL,
    last_error text,
    sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    dedupe_key text,
    job_kind text DEFAULT 'tracked_notification'::text NOT NULL,
    category text DEFAULT 'transactional'::text NOT NULL,
    event_sequence integer,
    target_status text,
    max_attempts integer DEFAULT 5 NOT NULL,
    available_at timestamp with time zone DEFAULT now() NOT NULL,
    locked_at timestamp with time zone,
    locked_by text,
    lease_expires_at timestamp with time zone,
    provider_message_id text,
    provider_status text,
    failed_permanently_at timestamp with time zone,
    superseded_by_id uuid,
    claim_token text
);


--
-- Name: notification_event_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.notification_event_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: option_groups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.option_groups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    selection_type text NOT NULL,
    is_required boolean DEFAULT true NOT NULL,
    only_when_iced boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    translations_json jsonb,
    CONSTRAINT option_groups_selection_type_check CHECK ((selection_type = ANY (ARRAY['single'::text, 'multi'::text])))
);


--
-- Name: option_values; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.option_values (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    option_group_id uuid NOT NULL,
    code text NOT NULL,
    label text NOT NULL,
    price_delta_cents integer DEFAULT 0 NOT NULL,
    only_when_iced boolean DEFAULT false NOT NULL,
    is_available boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    translations_json jsonb,
    max_quantity integer DEFAULT 1 NOT NULL,
    allergens_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    dietary_tags_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    allergen_claim_status text DEFAULT 'unreviewed'::text NOT NULL,
    CONSTRAINT option_values_price_non_neg_check CHECK ((price_delta_cents >= 0))
);


--
-- Name: order_exceptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_exceptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    order_id uuid NOT NULL,
    branch_id uuid,
    exception_type text NOT NULL,
    stage_at_exception text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    reason text NOT NULL,
    details_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    requires_manager_approval boolean DEFAULT false NOT NULL,
    requested_by_user_id text,
    approved_by_user_id text,
    resolved_at timestamp with time zone,
    customer_notified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_exceptions_exception_type_check CHECK ((exception_type = ANY (ARRAY['modification'::text, 'cancellation'::text, 'no_show'::text, 'branch_disruption'::text, 'pickup_extension'::text]))),
    CONSTRAINT order_exceptions_status_check CHECK ((status = ANY (ARRAY['open'::text, 'approved'::text, 'resolved'::text, 'rejected'::text])))
);


--
-- Name: order_inventory_allocations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_inventory_allocations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    order_id uuid NOT NULL,
    branch_id uuid,
    requirement_id uuid,
    item_code text NOT NULL,
    lot_id uuid,
    source_kind text NOT NULL,
    reserved_quantity double precision DEFAULT 0 NOT NULL,
    consumed_quantity double precision DEFAULT 0 NOT NULL,
    wasted_quantity double precision DEFAULT 0 NOT NULL,
    unit_cost_micro_cents_snapshot integer DEFAULT 0 NOT NULL,
    valuation_method_snapshot text DEFAULT 'fifo'::text NOT NULL,
    reconciled_from_prototype boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: order_inventory_requirements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_inventory_requirements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    order_id uuid NOT NULL,
    order_item_id uuid,
    product_id uuid,
    recipe_item_id uuid,
    option_value_id uuid,
    item_id uuid,
    item_code text NOT NULL,
    item_name_snapshot text NOT NULL,
    source_kind text NOT NULL,
    unit text DEFAULT 'g'::text NOT NULL,
    required_quantity double precision NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: order_item_options; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_item_options (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_item_id uuid NOT NULL,
    group_name_snapshot text NOT NULL,
    option_label_snapshot text NOT NULL,
    price_delta_cents_snapshot integer NOT NULL,
    quantity integer DEFAULT 1 NOT NULL,
    option_value_id uuid,
    option_code_snapshot text,
    CONSTRAINT order_item_options_delta_non_neg_check CHECK ((price_delta_cents_snapshot >= 0))
);


--
-- Name: order_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    product_id uuid,
    product_name_snapshot text NOT NULL,
    base_price_cents_snapshot integer NOT NULL,
    quantity integer NOT NULL,
    unit_total_cents_snapshot integer NOT NULL,
    line_total_cents_snapshot integer NOT NULL,
    special_instructions character varying(200),
    bundle_id uuid,
    bundle_instance_key text,
    bundle_name_snapshot text,
    bundle_slot_name_snapshot text,
    allocated_discount_cents_snapshot integer DEFAULT 0 NOT NULL,
    CONSTRAINT order_items_base_non_neg_check CHECK ((base_price_cents_snapshot >= 0)),
    CONSTRAINT order_items_line_non_neg_check CHECK ((line_total_cents_snapshot >= 0)),
    CONSTRAINT order_items_qty_pos_check CHECK ((quantity > 0)),
    CONSTRAINT order_items_unit_non_neg_check CHECK ((unit_total_cents_snapshot >= 0))
);


--
-- Name: order_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.order_number_seq
    START WITH 1001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: order_packaging_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_packaging_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    order_id uuid NOT NULL,
    packaging_code text NOT NULL,
    packaging_name text NOT NULL,
    required_qty integer DEFAULT 1 NOT NULL,
    packed_qty integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    substitute_packaging_code text,
    substitute_packaging_name text,
    note text,
    verified_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_packaging_items_packed_qty_check CHECK ((packed_qty >= 0)),
    CONSTRAINT order_packaging_items_required_qty_check CHECK ((required_qty >= 1)),
    CONSTRAINT order_packaging_items_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'packed'::text, 'shortage'::text, 'substituted'::text])))
);


--
-- Name: order_pickup_credentials; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_pickup_credentials (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    order_id uuid NOT NULL,
    branch_id uuid,
    pin_code text NOT NULL,
    qr_token text NOT NULL,
    token_hash text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    customer_acknowledged_at timestamp with time zone,
    expires_at timestamp with time zone NOT NULL,
    extended_until_at timestamp with time zone,
    extension_reason text,
    extended_by_user_id text,
    reminder_sent_at timestamp with time zone,
    consumed_at timestamp with time zone,
    consumed_by_user_id text,
    consumed_branch_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_pickup_credentials_status_check CHECK ((status = ANY (ARRAY['active'::text, 'acknowledged'::text, 'consumed'::text, 'expired'::text, 'superseded'::text])))
);


--
-- Name: order_receipts_invoices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_receipts_invoices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    order_id uuid NOT NULL,
    receipt_number text NOT NULL,
    invoice_number text NOT NULL,
    document_type text DEFAULT 'receipt'::text NOT NULL,
    customer_tax_name text,
    customer_tax_id text,
    payment_classification text DEFAULT 'real_external'::text NOT NULL,
    verification_status text DEFAULT 'unverified'::text NOT NULL,
    total_cents integer NOT NULL,
    checkout_currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    checkout_total_minor integer DEFAULT 0 NOT NULL,
    snapshot_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    issued_by_user_id text,
    issued_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_receipts_invoices_document_type_check CHECK ((document_type = ANY (ARRAY['receipt'::text, 'tax_invoice'::text, 'credit_note'::text])))
);


--
-- Name: order_refunds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_refunds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    order_id uuid NOT NULL,
    payment_id uuid,
    exception_id uuid,
    refund_number text NOT NULL,
    amount_cents integer NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    refund_method text NOT NULL,
    classification text DEFAULT 'real_external'::text NOT NULL,
    status text DEFAULT 'pending_approval'::text NOT NULL,
    external_reference text,
    reason text NOT NULL,
    requested_by_user_id text,
    approved_by_user_id text,
    verified_by_user_id text,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_refunds_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT order_refunds_status_check CHECK ((status = ANY (ARRAY['pending_approval'::text, 'completed'::text, 'rejected'::text])))
);


--
-- Name: order_status_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_status_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    from_status text,
    to_status text NOT NULL,
    actor_type text NOT NULL,
    actor_id text,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    CONSTRAINT order_status_events_actor_type_check CHECK ((actor_type = ANY (ARRAY['customer'::text, 'staff'::text, 'stripe_webhook'::text, 'cutluy_webhook'::text, 'system'::text])))
);


--
-- Name: orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_number text NOT NULL,
    customer_id uuid NOT NULL,
    source_platform text NOT NULL,
    pickup_name text NOT NULL,
    status text NOT NULL,
    cancel_reason text,
    subtotal_cents integer NOT NULL,
    total_cents integer NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    paid_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    pickup_location_id uuid,
    pickup_location_name_snapshot text,
    pickup_location_address_snapshot text,
    telegram_chat_id text,
    telegram_message_id integer,
    contact_phone text,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    payment_classification text DEFAULT 'real_external'::text NOT NULL,
    verification_status text DEFAULT 'unverified'::text NOT NULL,
    provider_evidence_status text DEFAULT 'none'::text NOT NULL,
    provider_evidence_at timestamp with time zone,
    verified_by_user_id text,
    verified_at timestamp with time zone,
    checkout_currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    checkout_total_minor integer DEFAULT 0 NOT NULL,
    exchange_rate_khr_per_usd integer,
    is_guest_order boolean DEFAULT false NOT NULL,
    discount_cents integer DEFAULT 0 NOT NULL,
    service_charge_cents integer DEFAULT 0 NOT NULL,
    exclusive_tax_cents integer DEFAULT 0 NOT NULL,
    inclusive_tax_cents integer DEFAULT 0 NOT NULL,
    tip_cents integer DEFAULT 0 NOT NULL,
    pricing_breakdown_json jsonb,
    acceptance_status text DEFAULT 'accepted'::text NOT NULL,
    preparation_status text DEFAULT 'queued'::text NOT NULL,
    handoff_status text DEFAULT 'not_ready'::text NOT NULL,
    exception_status text DEFAULT 'none'::text NOT NULL,
    priority_level text DEFAULT 'standard'::text NOT NULL,
    accepted_at timestamp with time zone,
    accepted_by_user_id text,
    ready_at timestamp with time zone,
    handoff_completed_at timestamp with time zone,
    handoff_verified_by_user_id text,
    pickup_deadline_at timestamp with time zone,
    no_show_at timestamp with time zone,
    pos_register_session_id uuid,
    packaging_completed_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    unpaid_expires_at timestamp with time zone,
    pass_covered_cents integer DEFAULT 0 NOT NULL,
    loyalty_discount_cents integer DEFAULT 0 NOT NULL,
    fulfillment_mode text DEFAULT 'pickup'::text NOT NULL,
    delivery_fee_cents integer DEFAULT 0 NOT NULL,
    delivery_distance_km double precision,
    delivery_zone_id uuid,
    delivery_zone_name_snapshot text,
    delivery_address_snapshot_json jsonb,
    delivery_status text,
    telegram_receipt_sequence integer DEFAULT 0 NOT NULL,
    telegram_receipt_lock_token text,
    telegram_receipt_lock_expires_at timestamp with time zone,
    telegram_receipt_ambiguous_at timestamp with time zone,
    is_cod boolean DEFAULT false NOT NULL,
    cod_amount_cents integer DEFAULT 0 NOT NULL,
    cod_status text DEFAULT 'not_applicable'::text NOT NULL,
    cod_collected_at timestamp with time zone,
    cod_collected_by_membership_id uuid,
    cod_collected_amount_cents integer,
    cod_settled_at timestamp with time zone,
    cod_settled_by_user_id text,
    cod_register_session_id uuid,
    cod_notes text,
    CONSTRAINT orders_cod_amount_non_neg_check CHECK ((cod_amount_cents >= 0)),
    CONSTRAINT orders_cod_status_check CHECK ((cod_status = ANY (ARRAY['not_applicable'::text, 'pending_collection'::text, 'collected_by_driver'::text, 'handed_over_verified'::text, 'discrepancy'::text, 'waived_canceled'::text]))),
    CONSTRAINT orders_delivery_fee_non_neg_check CHECK ((delivery_fee_cents >= 0)),
    CONSTRAINT orders_fulfillment_mode_check CHECK ((fulfillment_mode = ANY (ARRAY['pickup'::text, 'delivery'::text]))),
    CONSTRAINT orders_source_platform_check CHECK ((source_platform = ANY (ARRAY['web'::text, 'telegram'::text, 'pos'::text]))),
    CONSTRAINT orders_status_check CHECK ((status = ANY (ARRAY['pending_payment'::text, 'paid'::text, 'preparing'::text, 'ready_for_pickup'::text, 'completed'::text, 'canceled'::text]))),
    CONSTRAINT orders_subtotal_non_neg_check CHECK ((subtotal_cents >= 0)),
    CONSTRAINT orders_total_non_neg_check CHECK ((total_cents >= 0))
);


--
-- Name: pass_plans; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pass_plans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    name_kh text,
    description text,
    description_kh text,
    plan_type text DEFAULT 'drink_pass'::text NOT NULL,
    price_cents integer NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    total_drinks integer NOT NULL,
    max_drinks_per_day integer,
    max_drinks_per_order integer,
    validity_days integer DEFAULT 30 NOT NULL,
    covered_unit_cap_cents integer DEFAULT 500 NOT NULL,
    eligible_category_slugs_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    eligible_product_ids_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    eligible_branch_ids_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pass_plans_plan_type_check CHECK ((plan_type = ANY (ARRAY['drink_pass'::text, 'membership'::text]))),
    CONSTRAINT pass_plans_price_cents_check CHECK ((price_cents > 0)),
    CONSTRAINT pass_plans_total_drinks_check CHECK ((total_drinks > 0))
);


--
-- Name: pass_redemptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pass_redemptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    pass_id uuid NOT NULL,
    order_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    branch_id uuid,
    drinks_count integer NOT NULL,
    covered_amount_cents integer DEFAULT 0 NOT NULL,
    upgrade_charge_cents integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'reserved'::text NOT NULL,
    idempotency_key text NOT NULL,
    actor_user_id text,
    reserved_at timestamp with time zone DEFAULT now() NOT NULL,
    finalized_at timestamp with time zone,
    released_at timestamp with time zone,
    forfeited_at timestamp with time zone,
    notes text,
    reversed_at timestamp with time zone,
    CONSTRAINT pass_redemptions_drinks_count_check CHECK ((drinks_count > 0)),
    CONSTRAINT pass_redemptions_status_check CHECK ((status = ANY (ARRAY['reserved'::text, 'finalized'::text, 'released'::text, 'forfeited'::text, 'reversed'::text])))
);


--
-- Name: pass_refund_claims; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pass_refund_claims (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    pass_purchase_id uuid NOT NULL,
    canonical_provider text NOT NULL,
    normalized_reference text NOT NULL,
    display_reference text NOT NULL,
    refund_settlement_key text NOT NULL,
    amount_cents integer NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    actor_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pass_refund_claims_canonical_provider_check CHECK ((canonical_provider = ANY (ARRAY['external_khqr'::text, 'cutluy'::text, 'bank_transfer'::text])))
);


--
-- Name: payment_settlement_claims; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payment_settlement_claims (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    settlement_key text NOT NULL,
    canonical_provider text NOT NULL,
    normalized_reference text NOT NULL,
    display_reference text NOT NULL,
    amount_cents integer NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    claim_source_type text NOT NULL,
    order_id uuid,
    payment_verification_id uuid,
    pass_purchase_id uuid,
    actor_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payment_settlement_claims_canonical_provider_check CHECK ((canonical_provider = ANY (ARRAY['cash'::text, 'external_khqr'::text, 'cutluy'::text, 'bank_transfer'::text]))),
    CONSTRAINT payment_settlement_claims_claim_source_type_check CHECK ((claim_source_type = ANY (ARRAY['order_payment'::text, 'pass_purchase'::text])))
);


--
-- Name: payment_verifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payment_verifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    order_id uuid NOT NULL,
    payment_id uuid,
    action text NOT NULL,
    method text,
    classification text NOT NULL,
    verification_status text NOT NULL,
    amount_cents integer NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    external_reference text,
    note text,
    actor_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: payments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    stripe_payment_intent_id text,
    idempotency_key text NOT NULL,
    amount_cents integer NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    status text NOT NULL,
    last_error_code text,
    last_error_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    provider text DEFAULT 'stripe'::text NOT NULL,
    cutluy_payment_id text,
    checkout_url text,
    qr_string text,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    payment_classification text DEFAULT 'real_external'::text NOT NULL,
    verification_status text DEFAULT 'unverified'::text NOT NULL,
    provider_evidence_status text DEFAULT 'none'::text NOT NULL,
    provider_evidence_at timestamp with time zone,
    verified_by_user_id text,
    verified_at timestamp with time zone,
    external_reference text,
    CONSTRAINT payments_amount_pos_check CHECK ((amount_cents > 0)),
    CONSTRAINT payments_provider_check CHECK ((provider = ANY (ARRAY['stripe'::text, 'cutluy'::text, 'cash'::text, 'external_khqr'::text, 'cod'::text]))),
    CONSTRAINT payments_status_check CHECK ((status = ANY (ARRAY['created'::text, 'requires_action'::text, 'processing'::text, 'scanned'::text, 'succeeded'::text, 'failed'::text, 'expired'::text, 'canceled'::text])))
);


--
-- Name: pickup_locations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pickup_locations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    district text NOT NULL,
    address text NOT NULL,
    pickup_instructions text NOT NULL,
    operating_hours_text text NOT NULL,
    latitude double precision NOT NULL,
    longitude double precision NOT NULL,
    is_open boolean DEFAULT true NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    translations_json jsonb
);


--
-- Name: platform_role_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.platform_role_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    auth_user_id text NOT NULL,
    role text NOT NULL,
    granted_by_user_id text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: pos_cash_movements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pos_cash_movements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    session_id uuid NOT NULL,
    branch_id uuid NOT NULL,
    order_id uuid,
    payment_verification_id uuid,
    refund_id uuid,
    movement_type text NOT NULL,
    amount_cents integer NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    reason text,
    actor_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    pass_purchase_id uuid,
    CONSTRAINT pos_cash_movements_type_check CHECK ((movement_type = ANY (ARRAY['opening_float'::text, 'cash_sale'::text, 'cash_refund'::text, 'paid_in'::text, 'paid_out'::text, 'drop_to_safe'::text, 'cod_driver_handover'::text])))
);


--
-- Name: pos_register_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pos_register_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    branch_id uuid NOT NULL,
    register_code text DEFAULT 'REG-1'::text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    opened_by_user_id text,
    opened_at timestamp with time zone DEFAULT now() NOT NULL,
    opening_float_cents integer DEFAULT 0 NOT NULL,
    expected_cash_cents integer DEFAULT 0 NOT NULL,
    counted_cash_cents integer,
    discrepancy_cents integer,
    closed_by_user_id text,
    closed_at timestamp with time zone,
    close_note text,
    approved_by_user_id text,
    approved_at timestamp with time zone,
    approval_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pos_register_sessions_opening_float_cents_check CHECK ((opening_float_cents >= 0)),
    CONSTRAINT pos_register_sessions_status_check CHECK ((status = ANY (ARRAY['open'::text, 'closed_balanced'::text, 'closed_discrepancy_pending'::text, 'closed_approved'::text])))
);


--
-- Name: pricing_adjustment_approvals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pricing_adjustment_approvals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    code text NOT NULL,
    discount_cents integer NOT NULL,
    reason text NOT NULL,
    approved_by_user_id text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_order_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pricing_adjustment_approvals_discount_cents_check CHECK ((discount_cents > 0))
);


--
-- Name: privacy_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.privacy_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    request_type text NOT NULL,
    status text DEFAULT 'requested'::text NOT NULL,
    reason text,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: product_availability_restrictions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_availability_restrictions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    product_id uuid NOT NULL,
    branch_id uuid,
    reason_code text DEFAULT 'manual_sold_out'::text NOT NULL,
    note text,
    until_at timestamp with time zone,
    is_active boolean DEFAULT true NOT NULL,
    created_by_user_id text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: product_bundle_slot_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_bundle_slot_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    slot_id uuid NOT NULL,
    product_id uuid NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    surcharge_cents integer DEFAULT 0 NOT NULL,
    allow_modifiers boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    default_option_value_ids_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    unlocked_option_group_ids_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT product_bundle_slot_items_surcharge_cents_check CHECK ((surcharge_cents >= 0))
);


--
-- Name: product_bundle_slots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_bundle_slots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    bundle_id uuid NOT NULL,
    slot_code text NOT NULL,
    slot_name text NOT NULL,
    min_select integer DEFAULT 1 NOT NULL,
    max_select integer DEFAULT 1 NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL
);


--
-- Name: product_bundles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_bundles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    image_path text,
    bundle_type text DEFAULT 'configurable'::text NOT NULL,
    bundle_price_cents integer NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    available_from_time text,
    available_until_time text,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    translations_json jsonb,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT product_bundles_bundle_price_cents_check CHECK ((bundle_price_cents >= 0)),
    CONSTRAINT product_bundles_bundle_type_check CHECK ((bundle_type = ANY (ARRAY['fixed'::text, 'configurable'::text])))
);


--
-- Name: product_option_groups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_option_groups (
    product_id uuid NOT NULL,
    option_group_id uuid NOT NULL,
    is_required boolean DEFAULT true NOT NULL,
    default_option_value_id uuid,
    sort_order integer DEFAULT 0 NOT NULL
);


--
-- Name: product_recipe_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_recipe_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    product_id uuid NOT NULL,
    option_value_id uuid,
    ingredient_code text NOT NULL,
    ingredient_name text NOT NULL,
    unit text NOT NULL,
    quantity_per_unit double precision NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    rule_type text DEFAULT 'add'::text NOT NULL,
    ingredient_slot text,
    scale_factor double precision,
    CONSTRAINT product_recipe_items_qty_non_neg_check CHECK ((quantity_per_unit >= (0)::double precision)),
    CONSTRAINT product_recipe_items_rule_type_check CHECK ((rule_type = ANY (ARRAY['add'::text, 'replace'::text, 'scale_group'::text, 'omit'::text])))
);


--
-- Name: products; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.products (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    category_id uuid NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    description text NOT NULL,
    image_path text,
    base_price_cents integer NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    temperature_mode text NOT NULL,
    is_available boolean DEFAULT true NOT NULL,
    is_archived boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    translations_json jsonb,
    allergens_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    dietary_tags_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    available_from_time text,
    available_until_time text,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    allergen_claim_status text DEFAULT 'unreviewed'::text NOT NULL,
    required_equipment_codes_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    tax_category_code text,
    CONSTRAINT products_price_non_neg_check CHECK ((base_price_cents >= 0)),
    CONSTRAINT products_temperature_mode_check CHECK ((temperature_mode = ANY (ARRAY['hot_only'::text, 'iced_only'::text, 'hot_and_iced'::text])))
);


--
-- Name: promo_banners; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.promo_banners (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    image_path text,
    alt text NOT NULL,
    cta_label text NOT NULL,
    cta_aria_label text NOT NULL,
    theme text DEFAULT 'espresso'::text NOT NULL,
    action_type text DEFAULT 'category'::text NOT NULL,
    action_target text DEFAULT 'all'::text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    translations_json jsonb,
    subtitle text,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    CONSTRAINT promo_banners_action_type_check CHECK ((action_type = ANY (ARRAY['category'::text, 'link'::text]))),
    CONSTRAINT promo_banners_theme_check CHECK ((theme = ANY (ARRAY['espresso'::text, 'cream'::text])))
);


--
-- Name: saas_plans; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.saas_plans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    monthly_price_usd_cents integer DEFAULT 0 NOT NULL,
    max_branches integer,
    max_staff integer,
    features_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: scheduled_price_changes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.scheduled_price_changes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    product_id uuid NOT NULL,
    branch_id uuid,
    price_cents integer NOT NULL,
    label text NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT scheduled_price_changes_price_cents_check CHECK ((price_cents >= 0))
);


--
-- Name: scheduler_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.scheduler_runs (
    job_name text NOT NULL,
    last_started_at timestamp with time zone,
    last_finished_at timestamp with time zone,
    last_status text DEFAULT 'never_run'::text NOT NULL,
    last_duration_ms integer,
    last_processed_count integer DEFAULT 0 NOT NULL,
    last_error_code text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    token_hash text NOT NULL,
    customer_id uuid,
    staff_user_id uuid,
    platform text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT sessions_actor_xor_check CHECK ((((customer_id IS NOT NULL) AND (staff_user_id IS NULL)) OR ((customer_id IS NULL) AND (staff_user_id IS NOT NULL)))),
    CONSTRAINT sessions_platform_check CHECK ((platform = ANY (ARRAY['web'::text, 'telegram'::text, 'staff_web'::text])))
);


--
-- Name: staff_goals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_goals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    membership_id uuid NOT NULL,
    title text NOT NULL,
    description text,
    target_date text,
    status text DEFAULT 'active'::text NOT NULL,
    progress_notes text,
    created_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_goals_status_check CHECK ((status = ANY (ARRAY['active'::text, 'achieved'::text, 'archived'::text])))
);


--
-- Name: staff_kiosk_credentials; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_kiosk_credentials (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    membership_id uuid NOT NULL,
    pin_hash text,
    qr_token_hash text,
    failed_pin_attempts integer DEFAULT 0 NOT NULL,
    locked_until_at timestamp with time zone,
    is_active boolean DEFAULT true NOT NULL,
    updated_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    staff_short_code text
);


--
-- Name: staff_kiosk_terminals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_kiosk_terminals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    branch_id uuid NOT NULL,
    terminal_code text NOT NULL,
    name text NOT NULL,
    token_hash text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    last_used_at timestamp with time zone,
    created_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: staff_leave_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_leave_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    membership_id uuid NOT NULL,
    branch_id uuid NOT NULL,
    leave_type text NOT NULL,
    start_date text NOT NULL,
    end_date text NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    reviewed_by_user_id text,
    reviewed_at timestamp with time zone,
    review_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_leave_requests_leave_type_check CHECK ((leave_type = ANY (ARRAY['annual'::text, 'sick'::text, 'unpaid'::text, 'emergency'::text, 'other'::text]))),
    CONSTRAINT staff_leave_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'canceled'::text])))
);


--
-- Name: staff_operational_alerts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_operational_alerts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    branch_id uuid NOT NULL,
    alert_type text NOT NULL,
    source_type text NOT NULL,
    source_id uuid NOT NULL,
    recipient_membership_id uuid NOT NULL,
    title text NOT NULL,
    message text NOT NULL,
    message_kh text,
    dedupe_key text NOT NULL,
    notification_delivery_id uuid,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_operational_alerts_alert_type_check CHECK ((alert_type = ANY (ARRAY['checklist_missed'::text, 'leave_overlap'::text, 'payroll_overlap'::text, 'maintenance'::text])))
);


--
-- Name: staff_ops_policy_configs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_ops_policy_configs (
    merchant_id uuid NOT NULL,
    policy_approval_status text DEFAULT 'configured_staging_pending_approval'::text NOT NULL,
    branch_timezone text DEFAULT 'Asia/Phnom_Penh'::text NOT NULL,
    late_grace_minutes integer DEFAULT 10 NOT NULL,
    paid_break_threshold_minutes integer DEFAULT 15 NOT NULL,
    deduct_unpaid_break_minutes boolean DEFAULT true NOT NULL,
    expected_break_minutes_per_shift integer DEFAULT 30 NOT NULL,
    daily_overtime_threshold_minutes integer DEFAULT 480 NOT NULL,
    weekly_overtime_threshold_minutes integer DEFAULT 2880 NOT NULL,
    missed_punch_alert_after_minutes integer DEFAULT 60 NOT NULL,
    duplicate_punch_window_seconds integer DEFAULT 60 NOT NULL,
    default_tip_allocation_method text DEFAULT 'hours_worked'::text NOT NULL,
    tip_eligible_role_keys_json jsonb DEFAULT '["barista", "cashier"]'::jsonb NOT NULL,
    service_charge_included_in_tips boolean DEFAULT false NOT NULL,
    cert_expiry_warning_days integer DEFAULT 30 NOT NULL,
    mandatory_training_grace_days integer DEFAULT 14 NOT NULL,
    updated_by_user_id text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_ops_policy_configs_default_tip_allocation_method_check CHECK ((default_tip_allocation_method = ANY (ARRAY['hours_worked'::text, 'equal_split'::text, 'individual'::text]))),
    CONSTRAINT staff_ops_policy_configs_policy_approval_status_check CHECK ((policy_approval_status = ANY (ARRAY['configured_staging_pending_approval'::text, 'approved_live'::text]))),
    CONSTRAINT staff_ops_policy_configs_service_charge_included_in_tips_check CHECK ((service_charge_included_in_tips = false))
);


--
-- Name: staff_performance_reviews; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_performance_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    membership_id uuid NOT NULL,
    branch_id uuid,
    review_type text NOT NULL,
    visibility text DEFAULT 'manager_only_confidential'::text NOT NULL,
    period_start text,
    period_end text,
    summary text NOT NULL,
    strengths text,
    coaching_notes text,
    operational_context_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    author_user_id text NOT NULL,
    acknowledged_by_staff_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_performance_reviews_visibility_check CHECK ((visibility = ANY (ARRAY['shared_with_staff'::text, 'manager_only_confidential'::text])))
);


--
-- Name: staff_private_media_files; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_private_media_files (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    asset_id uuid NOT NULL,
    branch_id uuid,
    storage_mode text DEFAULT 'db_private'::text NOT NULL,
    private_object_key text,
    mime_type text DEFAULT 'image/webp'::text NOT NULL,
    byte_size integer DEFAULT 0 NOT NULL,
    content_base64 text,
    legacy_public_url text,
    public_access_revoked boolean DEFAULT true NOT NULL,
    revoked_at timestamp with time zone,
    migrated_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    branch_ownership_status text DEFAULT 'verified'::text NOT NULL,
    migration_step text DEFAULT 'complete'::text NOT NULL,
    migration_error text,
    last_migration_attempt_at timestamp with time zone,
    private_verified_at timestamp with time zone,
    revocation_verified_at timestamp with time zone,
    candidate_branch_ids_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    private_bucket text,
    shared_references_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT staff_private_media_branch_ownership_check CHECK ((branch_ownership_status = ANY (ARRAY['verified'::text, 'missing_branch'::text, 'ambiguous_branch'::text]))),
    CONSTRAINT staff_private_media_files_storage_mode_check CHECK ((storage_mode = ANY (ARRAY['db_private'::text, 'supabase_private'::text, 'legacy_public_revoked'::text]))),
    CONSTRAINT staff_private_media_migration_step_check CHECK ((migration_step = ANY (ARRAY['pending'::text, 'copied_to_private'::text, 'verified_private_read'::text, 'reference_updated'::text, 'public_revocation_verified'::text, 'shared_reference_review_required'::text, 'complete'::text, 'failed'::text, 'branch_review_required'::text])))
);


--
-- Name: staff_shift_swap_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_shift_swap_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    branch_id uuid NOT NULL,
    shift_id uuid NOT NULL,
    requester_membership_id uuid NOT NULL,
    target_membership_id uuid,
    reason text NOT NULL,
    status text DEFAULT 'pending_manager_approval'::text NOT NULL,
    reviewed_by_user_id text,
    reviewed_at timestamp with time zone,
    review_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_shift_swap_requests_status_check CHECK ((status = ANY (ARRAY['pending_manager_approval'::text, 'approved'::text, 'rejected'::text, 'canceled'::text])))
);


--
-- Name: staff_shifts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_shifts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    branch_id uuid NOT NULL,
    membership_id uuid NOT NULL,
    station_code text,
    title text NOT NULL,
    local_shift_date text NOT NULL,
    end_local_shift_date text NOT NULL,
    is_overnight boolean DEFAULT false NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    expected_break_minutes integer DEFAULT 30 NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    notes text,
    published_at timestamp with time zone,
    published_by_user_id text,
    created_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_shifts_end_after_start CHECK ((ends_at > starts_at)),
    CONSTRAINT staff_shifts_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text, 'completed'::text, 'canceled'::text])))
);


--
-- Name: staff_skills; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_skills (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    membership_id uuid NOT NULL,
    skill_code text NOT NULL,
    skill_name text NOT NULL,
    proficiency text DEFAULT 'trainee'::text NOT NULL,
    certified_at timestamp with time zone,
    expires_at timestamp with time zone,
    assessed_by_user_id text,
    note text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_skills_proficiency_check CHECK ((proficiency = ANY (ARRAY['trainee'::text, 'competent'::text, 'proficient'::text, 'trainer_certified'::text])))
);


--
-- Name: staff_time_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_time_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    branch_id uuid NOT NULL,
    membership_id uuid NOT NULL,
    shift_id uuid,
    linked_register_session_id uuid,
    local_shift_date text NOT NULL,
    end_local_shift_date text,
    is_overnight boolean DEFAULT false NOT NULL,
    status text DEFAULT 'clocked_in'::text NOT NULL,
    clock_in_at timestamp with time zone NOT NULL,
    clock_out_at timestamp with time zone,
    active_break_started_at timestamp with time zone,
    break_minutes integer DEFAULT 0 NOT NULL,
    paid_break_minutes integer DEFAULT 0 NOT NULL,
    unpaid_break_minutes integer DEFAULT 0 NOT NULL,
    total_worked_minutes integer DEFAULT 0 NOT NULL,
    regular_minutes integer DEFAULT 0 NOT NULL,
    overtime_minutes integer DEFAULT 0 NOT NULL,
    late_minutes integer DEFAULT 0 NOT NULL,
    missed_clock_out_flag boolean DEFAULT false NOT NULL,
    correction_count integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    assigned_timesheet_id uuid,
    legacy_overlap_flagged boolean DEFAULT false NOT NULL,
    legacy_overlap_note text,
    CONSTRAINT staff_time_entries_status_check CHECK ((status = ANY (ARRAY['clocked_in'::text, 'on_break'::text, 'clocked_out'::text, 'missed_clock_out'::text, 'corrected'::text])))
);


--
-- Name: staff_time_entry_corrections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_time_entry_corrections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    time_entry_id uuid NOT NULL,
    corrected_by_user_id text NOT NULL,
    corrected_by_name text,
    reason text NOT NULL,
    previous_state_json jsonb NOT NULL,
    new_state_json jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: staff_time_punches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_time_punches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    branch_id uuid NOT NULL,
    membership_id uuid NOT NULL,
    time_entry_id uuid NOT NULL,
    punch_type text NOT NULL,
    punch_source text NOT NULL,
    kiosk_terminal_id uuid,
    recorded_at timestamp with time zone NOT NULL,
    idempotency_key text NOT NULL,
    is_immutable_original boolean DEFAULT true NOT NULL,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_time_punches_punch_source_check CHECK ((punch_source = ANY (ARRAY['staff_portal'::text, 'branch_kiosk_pin'::text, 'branch_kiosk_qr'::text]))),
    CONSTRAINT staff_time_punches_punch_type_check CHECK ((punch_type = ANY (ARRAY['clock_in'::text, 'break_start'::text, 'break_end'::text, 'clock_out'::text])))
);


--
-- Name: staff_timesheet_export_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_timesheet_export_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    export_id uuid NOT NULL,
    timesheet_id uuid NOT NULL,
    membership_id uuid NOT NULL,
    period_start text NOT NULL,
    period_end text NOT NULL,
    revision_number integer NOT NULL,
    status_snapshot text NOT NULL,
    regular_minutes integer DEFAULT 0 NOT NULL,
    overtime_minutes integer DEFAULT 0 NOT NULL,
    approved_tip_cents integer DEFAULT 0 NOT NULL,
    snapshot_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    export_kind text DEFAULT 'payout_initial'::text NOT NULL,
    is_repeat_export boolean DEFAULT false NOT NULL,
    prior_export_id uuid,
    replaces_revision_number integer,
    replaced_export_id uuid,
    CONSTRAINT staff_timesheet_export_items_kind_check CHECK ((export_kind = ANY (ARRAY['payout_initial'::text, 'payout_repeat'::text, 'preview_draft'::text])))
);


--
-- Name: staff_timesheet_exports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_timesheet_exports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    branch_id uuid,
    period_start text,
    period_end text,
    format text NOT NULL,
    include_unapproved boolean DEFAULT false NOT NULL,
    export_fingerprint text NOT NULL,
    is_repeat_export boolean DEFAULT false NOT NULL,
    prior_export_id uuid,
    timesheet_count integer DEFAULT 0 NOT NULL,
    exported_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    batch_composition text DEFAULT 'initial'::text NOT NULL,
    initial_export_count integer DEFAULT 0 NOT NULL,
    repeat_export_count integer DEFAULT 0 NOT NULL,
    preview_count integer DEFAULT 0 NOT NULL,
    CONSTRAINT staff_timesheet_exports_composition_check CHECK ((batch_composition = ANY (ARRAY['initial'::text, 'repeat'::text, 'mixed'::text, 'preview'::text]))),
    CONSTRAINT staff_timesheet_exports_format_check CHECK ((format = ANY (ARRAY['csv'::text, 'json'::text])))
);


--
-- Name: staff_timesheets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_timesheets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    branch_id uuid NOT NULL,
    membership_id uuid NOT NULL,
    period_start text NOT NULL,
    period_end text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    regular_minutes integer DEFAULT 0 NOT NULL,
    overtime_minutes integer DEFAULT 0 NOT NULL,
    paid_break_minutes integer DEFAULT 0 NOT NULL,
    unpaid_break_minutes integer DEFAULT 0 NOT NULL,
    late_minutes integer DEFAULT 0 NOT NULL,
    shift_count integer DEFAULT 0 NOT NULL,
    missed_punch_count integer DEFAULT 0 NOT NULL,
    correction_count integer DEFAULT 0 NOT NULL,
    linked_register_sessions_count integer DEFAULT 0 NOT NULL,
    register_discrepancy_count integer DEFAULT 0 NOT NULL,
    approved_tip_cents integer DEFAULT 0 NOT NULL,
    revision_number integer DEFAULT 1 NOT NULL,
    approved_by_user_id text,
    approved_at timestamp with time zone,
    exported_at timestamp with time zone,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    export_count integer DEFAULT 0 NOT NULL,
    last_export_batch_id uuid,
    overlap_review_status text DEFAULT 'clean'::text NOT NULL,
    overlap_review_note text,
    CONSTRAINT staff_timesheets_overlap_review_status_check CHECK ((overlap_review_status = ANY (ARRAY['clean'::text, 'ambiguous_overlap_review_required'::text, 'resolved'::text]))),
    CONSTRAINT staff_timesheets_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'approved'::text, 'exported'::text, 'needs_reapproval'::text])))
);


--
-- Name: staff_training_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_training_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    membership_id uuid NOT NULL,
    branch_id uuid,
    module_id uuid NOT NULL,
    status text DEFAULT 'assigned'::text NOT NULL,
    assigned_by_user_id text,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL,
    due_at timestamp with time zone,
    completed_at timestamp with time zone,
    certified_at timestamp with time zone,
    expires_at timestamp with time zone,
    verified_by_user_id text,
    note text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_training_assignments_status_check CHECK ((status = ANY (ARRAY['assigned'::text, 'in_progress'::text, 'completed'::text, 'expired'::text, 'waived'::text])))
);


--
-- Name: staff_users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text NOT NULL,
    display_name text NOT NULL,
    role text NOT NULL,
    password_hash text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    avatar_url text,
    CONSTRAINT staff_users_role_check CHECK ((role = ANY (ARRAY['staff'::text, 'admin'::text])))
);


--
-- Name: store_settings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.store_settings_id_seq
    START WITH 2
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: store_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.store_settings (
    id integer DEFAULT nextval('public.store_settings_id_seq'::regclass) NOT NULL,
    store_name text NOT NULL,
    tagline text NOT NULL,
    pickup_address text NOT NULL,
    pickup_instructions text NOT NULL,
    operating_hours_text text NOT NULL,
    is_open boolean DEFAULT true NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    base_currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    checkout_currencies jsonb DEFAULT '["USD", "KHR"]'::jsonb NOT NULL,
    default_locale text DEFAULT 'en'::text NOT NULL,
    translations_json jsonb
);


--
-- Name: storefront_collections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.storefront_collections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    slug text NOT NULL,
    title text NOT NULL,
    subtitle text,
    description text,
    hero_media_asset_id uuid,
    hero_image_path text,
    product_ids_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    status text DEFAULT 'published'::text NOT NULL,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    seo_meta_json jsonb,
    translations_json jsonb,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT storefront_collections_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'scheduled'::text, 'published'::text])))
);


--
-- Name: storefront_pages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.storefront_pages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    slug text NOT NULL,
    title text NOT NULL,
    summary text,
    sections_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    status text DEFAULT 'published'::text NOT NULL,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    seo_meta_json jsonb,
    translations_json jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT storefront_pages_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'scheduled'::text, 'published'::text])))
);


--
-- Name: storefront_redirects; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.storefront_redirects (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    from_path text NOT NULL,
    to_path text NOT NULL,
    status_code integer DEFAULT 301 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT storefront_redirects_status_code_check CHECK ((status_code = ANY (ARRAY[301, 302])))
);


--
-- Name: stripe_webhook_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stripe_webhook_events (
    stripe_event_id text NOT NULL,
    event_type text NOT NULL,
    processed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: tax_categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tax_categories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    rate_bps integer DEFAULT 0 NOT NULL,
    treatment text DEFAULT 'exclusive'::text NOT NULL,
    is_synthetic_staging boolean DEFAULT true NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tax_categories_rate_bps_check CHECK (((rate_bps >= 0) AND (rate_bps <= 5000))),
    CONSTRAINT tax_categories_treatment_check CHECK ((treatment = ANY (ARRAY['inclusive'::text, 'exclusive'::text])))
);


--
-- Name: telegram_login_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.telegram_login_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    token_hash text NOT NULL,
    customer_id uuid,
    expires_at timestamp with time zone NOT NULL,
    approved_at timestamp with time zone,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: tip_adjustments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tip_adjustments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    pool_id uuid NOT NULL,
    membership_id uuid NOT NULL,
    staff_name_snapshot text NOT NULL,
    delta_cents integer NOT NULL,
    reason text NOT NULL,
    actor_user_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: tip_pool_allocations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tip_pool_allocations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    pool_id uuid NOT NULL,
    membership_id uuid NOT NULL,
    staff_name_snapshot text DEFAULT ''::text NOT NULL,
    role_key_snapshot text NOT NULL,
    eligible_worked_minutes integer DEFAULT 0 NOT NULL,
    share_bps integer DEFAULT 0 NOT NULL,
    base_allocated_cents integer DEFAULT 0 NOT NULL,
    adjustment_cents integer DEFAULT 0 NOT NULL,
    final_allocated_cents integer DEFAULT 0 NOT NULL,
    assigned_timesheet_id uuid,
    overlap_review_flagged boolean DEFAULT false NOT NULL,
    overlap_review_note text
);


--
-- Name: tip_pool_source_orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tip_pool_source_orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    pool_id uuid NOT NULL,
    order_id uuid NOT NULL,
    order_number text NOT NULL,
    branch_id uuid,
    payment_method text NOT NULL,
    tip_cents integer DEFAULT 0 NOT NULL,
    service_charge_cents_excluded integer DEFAULT 0 NOT NULL,
    total_cents integer DEFAULT 0 NOT NULL,
    verified_at timestamp with time zone,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: tip_pools; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tip_pools (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    branch_id uuid NOT NULL,
    period_start text NOT NULL,
    period_end text NOT NULL,
    allocation_method text DEFAULT 'hours_worked'::text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    gross_verified_tip_cents integer DEFAULT 0 NOT NULL,
    excluded_sandbox_tip_cents integer DEFAULT 0 NOT NULL,
    excluded_service_charge_cents integer DEFAULT 0 NOT NULL,
    net_distributable_tip_cents integer DEFAULT 0 NOT NULL,
    source_order_count integer DEFAULT 0 NOT NULL,
    payout_status text DEFAULT 'external_payroll_export_only'::text NOT NULL,
    note text,
    created_by_user_id text,
    approved_by_user_id text,
    approved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tip_pools_allocation_method_check CHECK ((allocation_method = ANY (ARRAY['hours_worked'::text, 'equal_split'::text, 'individual'::text]))),
    CONSTRAINT tip_pools_payout_status_check CHECK ((payout_status = 'external_payroll_export_only'::text)),
    CONSTRAINT tip_pools_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'approved'::text, 'voided'::text])))
);


--
-- Name: training_modules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.training_modules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid DEFAULT '00000000-0000-4000-8000-000000000001'::uuid NOT NULL,
    code text NOT NULL,
    title text NOT NULL,
    title_kh text,
    category text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    description_kh text,
    is_mandatory boolean DEFAULT false NOT NULL,
    validity_days integer,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: user_mfa_configs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_mfa_configs (
    auth_user_id text NOT NULL,
    totp_secret_encrypted text NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    recovery_code_hashes_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    verified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: account_link_tokens account_link_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_link_tokens
    ADD CONSTRAINT account_link_tokens_pkey PRIMARY KEY (id);


--
-- Name: audit_logs audit_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_pkey PRIMARY KEY (id);


--
-- Name: auth_accounts auth_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_accounts
    ADD CONSTRAINT auth_accounts_pkey PRIMARY KEY (id);


--
-- Name: auth_identities auth_identities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_identities
    ADD CONSTRAINT auth_identities_pkey PRIMARY KEY (id);


--
-- Name: auth_rate_limits auth_rate_limits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_rate_limits
    ADD CONSTRAINT auth_rate_limits_pkey PRIMARY KEY (bucket_key);


--
-- Name: auth_sessions auth_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_pkey PRIMARY KEY (id);


--
-- Name: auth_users auth_users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_users
    ADD CONSTRAINT auth_users_pkey PRIMARY KEY (id);


--
-- Name: auth_verifications auth_verifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_verifications
    ADD CONSTRAINT auth_verifications_pkey PRIMARY KEY (id);


--
-- Name: branch_capacity_configs branch_capacity_configs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_capacity_configs
    ADD CONSTRAINT branch_capacity_configs_pkey PRIMARY KEY (id);


--
-- Name: branch_delivery_configs branch_delivery_configs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_delivery_configs
    ADD CONSTRAINT branch_delivery_configs_pkey PRIMARY KEY (id);


--
-- Name: branch_delivery_zones branch_delivery_zones_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_delivery_zones
    ADD CONSTRAINT branch_delivery_zones_pkey PRIMARY KEY (id);


--
-- Name: branch_equipment_status branch_equipment_status_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_equipment_status
    ADD CONSTRAINT branch_equipment_status_pkey PRIMARY KEY (id);


--
-- Name: branch_ingredient_stocks branch_ingredient_stocks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_ingredient_stocks
    ADD CONSTRAINT branch_ingredient_stocks_pkey PRIMARY KEY (id);


--
-- Name: branch_product_overrides branch_product_overrides_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_product_overrides
    ADD CONSTRAINT branch_product_overrides_pkey PRIMARY KEY (id);


--
-- Name: cart_item_options cart_item_options_cart_item_id_option_value_id_pk; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cart_item_options
    ADD CONSTRAINT cart_item_options_cart_item_id_option_value_id_pk PRIMARY KEY (cart_item_id, option_value_id);


--
-- Name: cart_items cart_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cart_items
    ADD CONSTRAINT cart_items_pkey PRIMARY KEY (id);


--
-- Name: carts carts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.carts
    ADD CONSTRAINT carts_pkey PRIMARY KEY (id);


--
-- Name: categories categories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.categories
    ADD CONSTRAINT categories_pkey PRIMARY KEY (id);


--
-- Name: checklist_run_items checklist_run_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_run_items
    ADD CONSTRAINT checklist_run_items_pkey PRIMARY KEY (id);


--
-- Name: checklist_run_reviews checklist_run_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_run_reviews
    ADD CONSTRAINT checklist_run_reviews_pkey PRIMARY KEY (id);


--
-- Name: checklist_runs checklist_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_runs
    ADD CONSTRAINT checklist_runs_pkey PRIMARY KEY (id);


--
-- Name: checklist_template_versions checklist_template_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_template_versions
    ADD CONSTRAINT checklist_template_versions_pkey PRIMARY KEY (id);


--
-- Name: checklist_templates checklist_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_templates
    ADD CONSTRAINT checklist_templates_pkey PRIMARY KEY (id);


--
-- Name: customer_consent_events customer_consent_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_consent_events
    ADD CONSTRAINT customer_consent_events_pkey PRIMARY KEY (id);


--
-- Name: customer_delivery_addresses customer_delivery_addresses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_delivery_addresses
    ADD CONSTRAINT customer_delivery_addresses_pkey PRIMARY KEY (id);


--
-- Name: customer_favorites customer_favorites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_favorites
    ADD CONSTRAINT customer_favorites_pkey PRIMARY KEY (id);


--
-- Name: customer_loyalty_accounts customer_loyalty_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_loyalty_accounts
    ADD CONSTRAINT customer_loyalty_accounts_pkey PRIMARY KEY (id);


--
-- Name: customer_pass_purchases customer_pass_purchases_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_pass_purchases
    ADD CONSTRAINT customer_pass_purchases_pkey PRIMARY KEY (id);


--
-- Name: customer_passes customer_passes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_passes
    ADD CONSTRAINT customer_passes_pkey PRIMARY KEY (id);


--
-- Name: customers customers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customers
    ADD CONSTRAINT customers_pkey PRIMARY KEY (id);


--
-- Name: cutluy_webhook_events cutluy_webhook_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cutluy_webhook_events
    ADD CONSTRAINT cutluy_webhook_events_pkey PRIMARY KEY (id);


--
-- Name: delivery_assignment_events delivery_assignment_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.delivery_assignment_events
    ADD CONSTRAINT delivery_assignment_events_pkey PRIMARY KEY (id);


--
-- Name: delivery_assignments delivery_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.delivery_assignments
    ADD CONSTRAINT delivery_assignments_pkey PRIMARY KEY (id);


--
-- Name: delivery_handoff_credentials delivery_handoff_credentials_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.delivery_handoff_credentials
    ADD CONSTRAINT delivery_handoff_credentials_pkey PRIMARY KEY (id);


--
-- Name: delivery_vehicles delivery_vehicles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.delivery_vehicles
    ADD CONSTRAINT delivery_vehicles_pkey PRIMARY KEY (id);


--
-- Name: driver_documents driver_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_documents
    ADD CONSTRAINT driver_documents_pkey PRIMARY KEY (id);


--
-- Name: driver_expenses driver_expenses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_expenses
    ADD CONSTRAINT driver_expenses_pkey PRIMARY KEY (id);


--
-- Name: driver_latest_locations driver_latest_locations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_latest_locations
    ADD CONSTRAINT driver_latest_locations_pkey PRIMARY KEY (id);


--
-- Name: driver_onboarding_tokens driver_onboarding_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_onboarding_tokens
    ADD CONSTRAINT driver_onboarding_tokens_pkey PRIMARY KEY (id);


--
-- Name: driver_profiles driver_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_profiles
    ADD CONSTRAINT driver_profiles_pkey PRIMARY KEY (id);


--
-- Name: driver_safety_checks driver_safety_checks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_safety_checks
    ADD CONSTRAINT driver_safety_checks_pkey PRIMARY KEY (id);


--
-- Name: driver_tracking_devices driver_tracking_devices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_tracking_devices
    ADD CONSTRAINT driver_tracking_devices_pkey PRIMARY KEY (id);


--
-- Name: email_otp_tokens email_otp_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_otp_tokens
    ADD CONSTRAINT email_otp_tokens_pkey PRIMARY KEY (id);


--
-- Name: equipment_inspection_logs equipment_inspection_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.equipment_inspection_logs
    ADD CONSTRAINT equipment_inspection_logs_pkey PRIMARY KEY (id);


--
-- Name: equipment_maintenance_schedules equipment_maintenance_schedules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.equipment_maintenance_schedules
    ADD CONSTRAINT equipment_maintenance_schedules_pkey PRIMARY KEY (id);


--
-- Name: equipment_repair_tickets equipment_repair_tickets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.equipment_repair_tickets
    ADD CONSTRAINT equipment_repair_tickets_pkey PRIMARY KEY (id);


--
-- Name: equipment_telemetry_events equipment_telemetry_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.equipment_telemetry_events
    ADD CONSTRAINT equipment_telemetry_events_pkey PRIMARY KEY (id);


--
-- Name: inventory_batch_inputs inventory_batch_inputs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_batch_inputs
    ADD CONSTRAINT inventory_batch_inputs_pkey PRIMARY KEY (id);


--
-- Name: inventory_batches inventory_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_batches
    ADD CONSTRAINT inventory_batches_pkey PRIMARY KEY (id);


--
-- Name: inventory_cost_adjustments inventory_cost_adjustments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_cost_adjustments
    ADD CONSTRAINT inventory_cost_adjustments_pkey PRIMARY KEY (id);


--
-- Name: inventory_cost_layer_consumptions inventory_cost_layer_consumptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_cost_layer_consumptions
    ADD CONSTRAINT inventory_cost_layer_consumptions_pkey PRIMARY KEY (id);


--
-- Name: inventory_cost_layers inventory_cost_layers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_cost_layers
    ADD CONSTRAINT inventory_cost_layers_pkey PRIMARY KEY (id);


--
-- Name: inventory_count_lines inventory_count_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_count_lines
    ADD CONSTRAINT inventory_count_lines_pkey PRIMARY KEY (id);


--
-- Name: inventory_counts inventory_counts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_counts
    ADD CONSTRAINT inventory_counts_pkey PRIMARY KEY (id);


--
-- Name: inventory_items inventory_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_items
    ADD CONSTRAINT inventory_items_pkey PRIMARY KEY (id);


--
-- Name: inventory_locations inventory_locations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_locations
    ADD CONSTRAINT inventory_locations_pkey PRIMARY KEY (id);


--
-- Name: inventory_lots inventory_lots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_lots
    ADD CONSTRAINT inventory_lots_pkey PRIMARY KEY (id);


--
-- Name: inventory_movements inventory_movements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_movements
    ADD CONSTRAINT inventory_movements_pkey PRIMARY KEY (id);


--
-- Name: inventory_purchase_order_lines inventory_purchase_order_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_purchase_order_lines
    ADD CONSTRAINT inventory_purchase_order_lines_pkey PRIMARY KEY (id);


--
-- Name: inventory_purchase_orders inventory_purchase_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_purchase_orders
    ADD CONSTRAINT inventory_purchase_orders_pkey PRIMARY KEY (id);


--
-- Name: inventory_purchase_receipt_lines inventory_purchase_receipt_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_purchase_receipt_lines
    ADD CONSTRAINT inventory_purchase_receipt_lines_pkey PRIMARY KEY (id);


--
-- Name: inventory_purchase_receipts inventory_purchase_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_purchase_receipts
    ADD CONSTRAINT inventory_purchase_receipts_pkey PRIMARY KEY (id);


--
-- Name: inventory_supplier_price_history inventory_supplier_price_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_supplier_price_history
    ADD CONSTRAINT inventory_supplier_price_history_pkey PRIMARY KEY (id);


--
-- Name: inventory_suppliers inventory_suppliers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_suppliers
    ADD CONSTRAINT inventory_suppliers_pkey PRIMARY KEY (id);


--
-- Name: inventory_transfer_lines inventory_transfer_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfer_lines
    ADD CONSTRAINT inventory_transfer_lines_pkey PRIMARY KEY (id);


--
-- Name: inventory_transfers inventory_transfers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfers
    ADD CONSTRAINT inventory_transfers_pkey PRIMARY KEY (id);


--
-- Name: inventory_waste_records inventory_waste_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_waste_records
    ADD CONSTRAINT inventory_waste_records_pkey PRIMARY KEY (id);


--
-- Name: kds_order_item_tickets kds_order_item_tickets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kds_order_item_tickets
    ADD CONSTRAINT kds_order_item_tickets_pkey PRIMARY KEY (id);


--
-- Name: loyalty_ledger_entries loyalty_ledger_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.loyalty_ledger_entries
    ADD CONSTRAINT loyalty_ledger_entries_pkey PRIMARY KEY (id);


--
-- Name: loyalty_program_configs loyalty_program_configs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.loyalty_program_configs
    ADD CONSTRAINT loyalty_program_configs_pkey PRIMARY KEY (merchant_id);


--
-- Name: loyalty_tiers loyalty_tiers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.loyalty_tiers
    ADD CONSTRAINT loyalty_tiers_pkey PRIMARY KEY (id);


--
-- Name: media_assets media_assets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_assets
    ADD CONSTRAINT media_assets_pkey PRIMARY KEY (id);


--
-- Name: membership_branch_scopes membership_branch_scopes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.membership_branch_scopes
    ADD CONSTRAINT membership_branch_scopes_pkey PRIMARY KEY (membership_id, branch_id);


--
-- Name: menu_discount_redemptions menu_discount_redemptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.menu_discount_redemptions
    ADD CONSTRAINT menu_discount_redemptions_pkey PRIMARY KEY (id);


--
-- Name: menu_discounts menu_discounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.menu_discounts
    ADD CONSTRAINT menu_discounts_pkey PRIMARY KEY (id);


--
-- Name: merchant_applications merchant_applications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_applications
    ADD CONSTRAINT merchant_applications_pkey PRIMARY KEY (id);


--
-- Name: merchant_custom_domains merchant_custom_domains_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_custom_domains
    ADD CONSTRAINT merchant_custom_domains_pkey PRIMARY KEY (id);


--
-- Name: merchant_customers merchant_customers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_customers
    ADD CONSTRAINT merchant_customers_pkey PRIMARY KEY (id);


--
-- Name: merchant_delivery_defaults merchant_delivery_defaults_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_delivery_defaults
    ADD CONSTRAINT merchant_delivery_defaults_pkey PRIMARY KEY (merchant_id);


--
-- Name: merchant_exchange_rates merchant_exchange_rates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_exchange_rates
    ADD CONSTRAINT merchant_exchange_rates_pkey PRIMARY KEY (id);


--
-- Name: merchant_inventory_policies merchant_inventory_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_inventory_policies
    ADD CONSTRAINT merchant_inventory_policies_pkey PRIMARY KEY (merchant_id);


--
-- Name: merchant_memberships merchant_memberships_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_memberships
    ADD CONSTRAINT merchant_memberships_pkey PRIMARY KEY (id);


--
-- Name: merchant_pricing_policies merchant_pricing_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_pricing_policies
    ADD CONSTRAINT merchant_pricing_policies_pkey PRIMARY KEY (merchant_id);


--
-- Name: merchant_roles merchant_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_roles
    ADD CONSTRAINT merchant_roles_pkey PRIMARY KEY (id);


--
-- Name: merchant_subscriptions merchant_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_subscriptions
    ADD CONSTRAINT merchant_subscriptions_pkey PRIMARY KEY (id);


--
-- Name: merchants merchants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchants
    ADD CONSTRAINT merchants_pkey PRIMARY KEY (id);


--
-- Name: notification_deliveries notification_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_deliveries
    ADD CONSTRAINT notification_deliveries_pkey PRIMARY KEY (id);


--
-- Name: option_groups option_groups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.option_groups
    ADD CONSTRAINT option_groups_pkey PRIMARY KEY (id);


--
-- Name: option_values option_values_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.option_values
    ADD CONSTRAINT option_values_pkey PRIMARY KEY (id);


--
-- Name: order_exceptions order_exceptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_exceptions
    ADD CONSTRAINT order_exceptions_pkey PRIMARY KEY (id);


--
-- Name: order_inventory_allocations order_inventory_allocations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_inventory_allocations
    ADD CONSTRAINT order_inventory_allocations_pkey PRIMARY KEY (id);


--
-- Name: order_inventory_requirements order_inventory_requirements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_inventory_requirements
    ADD CONSTRAINT order_inventory_requirements_pkey PRIMARY KEY (id);


--
-- Name: order_item_options order_item_options_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_item_options
    ADD CONSTRAINT order_item_options_pkey PRIMARY KEY (id);


--
-- Name: order_items order_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_pkey PRIMARY KEY (id);


--
-- Name: order_packaging_items order_packaging_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_packaging_items
    ADD CONSTRAINT order_packaging_items_pkey PRIMARY KEY (id);


--
-- Name: order_pickup_credentials order_pickup_credentials_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_pickup_credentials
    ADD CONSTRAINT order_pickup_credentials_pkey PRIMARY KEY (id);


--
-- Name: order_receipts_invoices order_receipts_invoices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_receipts_invoices
    ADD CONSTRAINT order_receipts_invoices_pkey PRIMARY KEY (id);


--
-- Name: order_refunds order_refunds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_refunds
    ADD CONSTRAINT order_refunds_pkey PRIMARY KEY (id);


--
-- Name: order_status_events order_status_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_status_events
    ADD CONSTRAINT order_status_events_pkey PRIMARY KEY (id);


--
-- Name: orders orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_pkey PRIMARY KEY (id);


--
-- Name: pass_plans pass_plans_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pass_plans
    ADD CONSTRAINT pass_plans_pkey PRIMARY KEY (id);


--
-- Name: pass_redemptions pass_redemptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pass_redemptions
    ADD CONSTRAINT pass_redemptions_pkey PRIMARY KEY (id);


--
-- Name: pass_refund_claims pass_refund_claims_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pass_refund_claims
    ADD CONSTRAINT pass_refund_claims_pkey PRIMARY KEY (id);


--
-- Name: payment_settlement_claims payment_settlement_claims_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_settlement_claims
    ADD CONSTRAINT payment_settlement_claims_pkey PRIMARY KEY (id);


--
-- Name: payment_verifications payment_verifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_verifications
    ADD CONSTRAINT payment_verifications_pkey PRIMARY KEY (id);


--
-- Name: payments payments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_pkey PRIMARY KEY (id);


--
-- Name: pickup_locations pickup_locations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pickup_locations
    ADD CONSTRAINT pickup_locations_pkey PRIMARY KEY (id);


--
-- Name: platform_role_assignments platform_role_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_role_assignments
    ADD CONSTRAINT platform_role_assignments_pkey PRIMARY KEY (id);


--
-- Name: pos_cash_movements pos_cash_movements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_cash_movements
    ADD CONSTRAINT pos_cash_movements_pkey PRIMARY KEY (id);


--
-- Name: pos_register_sessions pos_register_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_register_sessions
    ADD CONSTRAINT pos_register_sessions_pkey PRIMARY KEY (id);


--
-- Name: pricing_adjustment_approvals pricing_adjustment_approvals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pricing_adjustment_approvals
    ADD CONSTRAINT pricing_adjustment_approvals_pkey PRIMARY KEY (id);


--
-- Name: privacy_requests privacy_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.privacy_requests
    ADD CONSTRAINT privacy_requests_pkey PRIMARY KEY (id);


--
-- Name: product_availability_restrictions product_availability_restrictions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_availability_restrictions
    ADD CONSTRAINT product_availability_restrictions_pkey PRIMARY KEY (id);


--
-- Name: product_bundle_slot_items product_bundle_slot_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_bundle_slot_items
    ADD CONSTRAINT product_bundle_slot_items_pkey PRIMARY KEY (id);


--
-- Name: product_bundle_slots product_bundle_slots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_bundle_slots
    ADD CONSTRAINT product_bundle_slots_pkey PRIMARY KEY (id);


--
-- Name: product_bundles product_bundles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_bundles
    ADD CONSTRAINT product_bundles_pkey PRIMARY KEY (id);


--
-- Name: product_option_groups product_option_groups_product_id_option_group_id_pk; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_option_groups
    ADD CONSTRAINT product_option_groups_product_id_option_group_id_pk PRIMARY KEY (product_id, option_group_id);


--
-- Name: product_recipe_items product_recipe_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_recipe_items
    ADD CONSTRAINT product_recipe_items_pkey PRIMARY KEY (id);


--
-- Name: products products_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_pkey PRIMARY KEY (id);


--
-- Name: promo_banners promo_banners_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promo_banners
    ADD CONSTRAINT promo_banners_pkey PRIMARY KEY (id);


--
-- Name: saas_plans saas_plans_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saas_plans
    ADD CONSTRAINT saas_plans_pkey PRIMARY KEY (id);


--
-- Name: scheduled_price_changes scheduled_price_changes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scheduled_price_changes
    ADD CONSTRAINT scheduled_price_changes_pkey PRIMARY KEY (id);


--
-- Name: scheduler_runs scheduler_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scheduler_runs
    ADD CONSTRAINT scheduler_runs_pkey PRIMARY KEY (job_name);


--
-- Name: sessions sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_pkey PRIMARY KEY (id);


--
-- Name: staff_goals staff_goals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_goals
    ADD CONSTRAINT staff_goals_pkey PRIMARY KEY (id);


--
-- Name: staff_kiosk_credentials staff_kiosk_credentials_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_kiosk_credentials
    ADD CONSTRAINT staff_kiosk_credentials_pkey PRIMARY KEY (id);


--
-- Name: staff_kiosk_terminals staff_kiosk_terminals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_kiosk_terminals
    ADD CONSTRAINT staff_kiosk_terminals_pkey PRIMARY KEY (id);


--
-- Name: staff_leave_requests staff_leave_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_leave_requests
    ADD CONSTRAINT staff_leave_requests_pkey PRIMARY KEY (id);


--
-- Name: staff_operational_alerts staff_operational_alerts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_operational_alerts
    ADD CONSTRAINT staff_operational_alerts_pkey PRIMARY KEY (id);


--
-- Name: staff_ops_policy_configs staff_ops_policy_configs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_ops_policy_configs
    ADD CONSTRAINT staff_ops_policy_configs_pkey PRIMARY KEY (merchant_id);


--
-- Name: staff_performance_reviews staff_performance_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_performance_reviews
    ADD CONSTRAINT staff_performance_reviews_pkey PRIMARY KEY (id);


--
-- Name: staff_private_media_files staff_private_media_files_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_private_media_files
    ADD CONSTRAINT staff_private_media_files_pkey PRIMARY KEY (id);


--
-- Name: staff_shift_swap_requests staff_shift_swap_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_shift_swap_requests
    ADD CONSTRAINT staff_shift_swap_requests_pkey PRIMARY KEY (id);


--
-- Name: staff_shifts staff_shifts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_shifts
    ADD CONSTRAINT staff_shifts_pkey PRIMARY KEY (id);


--
-- Name: staff_skills staff_skills_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_skills
    ADD CONSTRAINT staff_skills_pkey PRIMARY KEY (id);


--
-- Name: staff_time_entries staff_time_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_time_entries
    ADD CONSTRAINT staff_time_entries_pkey PRIMARY KEY (id);


--
-- Name: staff_time_entry_corrections staff_time_entry_corrections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_time_entry_corrections
    ADD CONSTRAINT staff_time_entry_corrections_pkey PRIMARY KEY (id);


--
-- Name: staff_time_punches staff_time_punches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_time_punches
    ADD CONSTRAINT staff_time_punches_pkey PRIMARY KEY (id);


--
-- Name: staff_timesheet_export_items staff_timesheet_export_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_timesheet_export_items
    ADD CONSTRAINT staff_timesheet_export_items_pkey PRIMARY KEY (id);


--
-- Name: staff_timesheet_exports staff_timesheet_exports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_timesheet_exports
    ADD CONSTRAINT staff_timesheet_exports_pkey PRIMARY KEY (id);


--
-- Name: staff_timesheets staff_timesheets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_timesheets
    ADD CONSTRAINT staff_timesheets_pkey PRIMARY KEY (id);


--
-- Name: staff_training_assignments staff_training_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_training_assignments
    ADD CONSTRAINT staff_training_assignments_pkey PRIMARY KEY (id);


--
-- Name: staff_users staff_users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_users
    ADD CONSTRAINT staff_users_pkey PRIMARY KEY (id);


--
-- Name: store_settings store_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.store_settings
    ADD CONSTRAINT store_settings_pkey PRIMARY KEY (id);


--
-- Name: storefront_collections storefront_collections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.storefront_collections
    ADD CONSTRAINT storefront_collections_pkey PRIMARY KEY (id);


--
-- Name: storefront_pages storefront_pages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.storefront_pages
    ADD CONSTRAINT storefront_pages_pkey PRIMARY KEY (id);


--
-- Name: storefront_redirects storefront_redirects_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.storefront_redirects
    ADD CONSTRAINT storefront_redirects_pkey PRIMARY KEY (id);


--
-- Name: stripe_webhook_events stripe_webhook_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stripe_webhook_events
    ADD CONSTRAINT stripe_webhook_events_pkey PRIMARY KEY (stripe_event_id);


--
-- Name: tax_categories tax_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tax_categories
    ADD CONSTRAINT tax_categories_pkey PRIMARY KEY (id);


--
-- Name: telegram_login_tokens telegram_login_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.telegram_login_tokens
    ADD CONSTRAINT telegram_login_tokens_pkey PRIMARY KEY (id);


--
-- Name: tip_adjustments tip_adjustments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tip_adjustments
    ADD CONSTRAINT tip_adjustments_pkey PRIMARY KEY (id);


--
-- Name: tip_pool_allocations tip_pool_allocations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tip_pool_allocations
    ADD CONSTRAINT tip_pool_allocations_pkey PRIMARY KEY (id);


--
-- Name: tip_pool_source_orders tip_pool_source_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tip_pool_source_orders
    ADD CONSTRAINT tip_pool_source_orders_pkey PRIMARY KEY (id);


--
-- Name: tip_pools tip_pools_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tip_pools
    ADD CONSTRAINT tip_pools_pkey PRIMARY KEY (id);


--
-- Name: training_modules training_modules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.training_modules
    ADD CONSTRAINT training_modules_pkey PRIMARY KEY (id);


--
-- Name: user_mfa_configs user_mfa_configs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_mfa_configs
    ADD CONSTRAINT user_mfa_configs_pkey PRIMARY KEY (auth_user_id);


--
-- Name: account_link_tokens_code_hash_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX account_link_tokens_code_hash_uq ON public.account_link_tokens USING btree (code_hash);


--
-- Name: account_link_tokens_customer_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX account_link_tokens_customer_idx ON public.account_link_tokens USING btree (initiator_customer_id);


--
-- Name: account_link_tokens_expires_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX account_link_tokens_expires_at_idx ON public.account_link_tokens USING btree (expires_at);


--
-- Name: audit_logs_merchant_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_logs_merchant_created_idx ON public.audit_logs USING btree (merchant_id, created_at);


--
-- Name: auth_accounts_provider_account_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX auth_accounts_provider_account_uq ON public.auth_accounts USING btree (provider_id, account_id);


--
-- Name: auth_accounts_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_accounts_user_idx ON public.auth_accounts USING btree (user_id);


--
-- Name: auth_identities_customer_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_identities_customer_idx ON public.auth_identities USING btree (customer_id);


--
-- Name: auth_identities_provider_uid_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX auth_identities_provider_uid_uq ON public.auth_identities USING btree (provider, provider_user_id);


--
-- Name: auth_sessions_expires_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_sessions_expires_at_idx ON public.auth_sessions USING btree (expires_at);


--
-- Name: auth_sessions_token_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX auth_sessions_token_uq ON public.auth_sessions USING btree (token);


--
-- Name: auth_sessions_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_sessions_user_idx ON public.auth_sessions USING btree (user_id);


--
-- Name: auth_users_email_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX auth_users_email_uq ON public.auth_users USING btree (email);


--
-- Name: auth_users_role_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_users_role_idx ON public.auth_users USING btree (role);


--
-- Name: auth_verifications_expires_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_verifications_expires_at_idx ON public.auth_verifications USING btree (expires_at);


--
-- Name: auth_verifications_identifier_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_verifications_identifier_idx ON public.auth_verifications USING btree (identifier);


--
-- Name: branch_capacity_configs_branch_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX branch_capacity_configs_branch_uq ON public.branch_capacity_configs USING btree (branch_id);


--
-- Name: branch_capacity_configs_merchant_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX branch_capacity_configs_merchant_idx ON public.branch_capacity_configs USING btree (merchant_id);


--
-- Name: branch_delivery_configs_branch_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX branch_delivery_configs_branch_uq ON public.branch_delivery_configs USING btree (branch_id);


--
-- Name: branch_delivery_configs_merchant_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX branch_delivery_configs_merchant_idx ON public.branch_delivery_configs USING btree (merchant_id, delivery_enabled);


--
-- Name: branch_delivery_zones_branch_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX branch_delivery_zones_branch_idx ON public.branch_delivery_zones USING btree (merchant_id, branch_id, is_active, priority);


--
-- Name: branch_equipment_status_branch_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX branch_equipment_status_branch_code_uq ON public.branch_equipment_status USING btree (branch_id, equipment_code);


--
-- Name: branch_ingredient_stocks_branch_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX branch_ingredient_stocks_branch_code_uq ON public.branch_ingredient_stocks USING btree (branch_id, ingredient_code);


--
-- Name: branch_product_overrides_branch_product_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX branch_product_overrides_branch_product_uq ON public.branch_product_overrides USING btree (branch_id, product_id);


--
-- Name: cart_item_options_option_value_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cart_item_options_option_value_idx ON public.cart_item_options USING btree (option_value_id);


--
-- Name: cart_items_cart_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cart_items_cart_idx ON public.cart_items USING btree (cart_id);


--
-- Name: cart_items_product_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cart_items_product_idx ON public.cart_items USING btree (product_id);


--
-- Name: carts_merchant_customer_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX carts_merchant_customer_uq ON public.carts USING btree (merchant_id, customer_id);


--
-- Name: categories_merchant_slug_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX categories_merchant_slug_uq ON public.categories USING btree (merchant_id, slug);


--
-- Name: checklist_run_items_run_key_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX checklist_run_items_run_key_uq ON public.checklist_run_items USING btree (run_id, item_key);


--
-- Name: checklist_run_reviews_run_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX checklist_run_reviews_run_idx ON public.checklist_run_reviews USING btree (run_id, created_at);


--
-- Name: checklist_runs_branch_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX checklist_runs_branch_date_idx ON public.checklist_runs USING btree (merchant_id, branch_id, local_run_date, status);


--
-- Name: checklist_runs_merchant_branch_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX checklist_runs_merchant_branch_date_idx ON public.checklist_runs USING btree (merchant_id, branch_id, local_run_date);


--
-- Name: checklist_runs_recurring_slot_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX checklist_runs_recurring_slot_uq ON public.checklist_runs USING btree (merchant_id, branch_id, template_id, local_run_date, recurrence_slot_key) WHERE (recurrence_slot_key IS NOT NULL);


--
-- Name: checklist_template_versions_tpl_ver_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX checklist_template_versions_tpl_ver_uq ON public.checklist_template_versions USING btree (template_id, version_number);


--
-- Name: checklist_templates_merchant_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX checklist_templates_merchant_code_uq ON public.checklist_templates USING btree (merchant_id, code);


--
-- Name: customer_consent_events_mc_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX customer_consent_events_mc_idx ON public.customer_consent_events USING btree (merchant_id, customer_id, created_at);


--
-- Name: customer_delivery_addresses_customer_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX customer_delivery_addresses_customer_idx ON public.customer_delivery_addresses USING btree (merchant_id, customer_id, is_default, updated_at);


--
-- Name: customer_favorites_mc_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX customer_favorites_mc_idx ON public.customer_favorites USING btree (merchant_id, customer_id, created_at);


--
-- Name: customer_loyalty_accounts_merchant_cust_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX customer_loyalty_accounts_merchant_cust_uq ON public.customer_loyalty_accounts USING btree (merchant_id, customer_id);


--
-- Name: customer_pass_purchases_cust_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX customer_pass_purchases_cust_idx ON public.customer_pass_purchases USING btree (merchant_id, customer_id, created_at);


--
-- Name: customer_pass_purchases_merchant_settlement_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX customer_pass_purchases_merchant_settlement_uq ON public.customer_pass_purchases USING btree (merchant_id, settlement_key) WHERE ((settlement_key IS NOT NULL) AND (verification_status = ANY (ARRAY['staff_verified'::text, 'refunded'::text])));


--
-- Name: customer_pass_purchases_refund_idem_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX customer_pass_purchases_refund_idem_uq ON public.customer_pass_purchases USING btree (merchant_id, refund_idempotency_key) WHERE (refund_idempotency_key IS NOT NULL);


--
-- Name: customer_pass_purchases_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX customer_pass_purchases_status_idx ON public.customer_pass_purchases USING btree (merchant_id, verification_status, created_at);


--
-- Name: customer_passes_cust_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX customer_passes_cust_status_idx ON public.customer_passes USING btree (merchant_id, customer_id, status, expires_at);


--
-- Name: customer_passes_merchant_settlement_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX customer_passes_merchant_settlement_uq ON public.customer_passes USING btree (merchant_id, settlement_key) WHERE (settlement_key IS NOT NULL);


--
-- Name: customer_passes_purchase_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX customer_passes_purchase_uq ON public.customer_passes USING btree (purchase_id);


--
-- Name: customers_better_auth_user_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX customers_better_auth_user_uq ON public.customers USING btree (better_auth_user_id);


--
-- Name: cutluy_webhook_events_payment_event_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX cutluy_webhook_events_payment_event_uq ON public.cutluy_webhook_events USING btree (cutluy_payment_id, event_type);


--
-- Name: delivery_assignment_events_assignment_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX delivery_assignment_events_assignment_idx ON public.delivery_assignment_events USING btree (assignment_id, created_at);


--
-- Name: delivery_assignment_events_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX delivery_assignment_events_order_idx ON public.delivery_assignment_events USING btree (order_id, created_at);


--
-- Name: delivery_assignments_active_driver_stage_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX delivery_assignments_active_driver_stage_idx ON public.delivery_assignments USING btree (merchant_id, assigned_membership_id, status, assigned_at);


--
-- Name: delivery_assignments_active_order_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX delivery_assignments_active_order_uq ON public.delivery_assignments USING btree (order_id) WHERE (status = ANY (ARRAY['pending_dispatch'::text, 'assigned'::text, 'collected'::text, 'en_route'::text, 'arrived'::text, 'redelivery_scheduled'::text, 'returning_to_branch'::text]));


--
-- Name: delivery_assignments_branch_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX delivery_assignments_branch_status_idx ON public.delivery_assignments USING btree (merchant_id, branch_id, status, created_at);


--
-- Name: delivery_assignments_driver_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX delivery_assignments_driver_status_idx ON public.delivery_assignments USING btree (merchant_id, assigned_membership_id, status);


--
-- Name: delivery_handoff_credentials_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX delivery_handoff_credentials_order_idx ON public.delivery_handoff_credentials USING btree (order_id, status, created_at);


--
-- Name: delivery_vehicles_branch_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX delivery_vehicles_branch_idx ON public.delivery_vehicles USING btree (merchant_id, branch_id, status);


--
-- Name: delivery_vehicles_merchant_plate_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX delivery_vehicles_merchant_plate_uq ON public.delivery_vehicles USING btree (merchant_id, plate_number);


--
-- Name: driver_documents_member_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX driver_documents_member_idx ON public.driver_documents USING btree (merchant_id, membership_id, expires_at);


--
-- Name: driver_expenses_branch_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX driver_expenses_branch_status_idx ON public.driver_expenses USING btree (merchant_id, branch_id, status, created_at);


--
-- Name: driver_expenses_member_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX driver_expenses_member_idx ON public.driver_expenses USING btree (merchant_id, membership_id, created_at);


--
-- Name: driver_latest_locations_assignment_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX driver_latest_locations_assignment_idx ON public.driver_latest_locations USING btree (assignment_id, expires_at);


--
-- Name: driver_latest_locations_expires_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX driver_latest_locations_expires_at_idx ON public.driver_latest_locations USING btree (expires_at);


--
-- Name: driver_latest_locations_merchant_member_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX driver_latest_locations_merchant_member_uq ON public.driver_latest_locations USING btree (merchant_id, membership_id);


--
-- Name: driver_onboarding_tokens_hash_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX driver_onboarding_tokens_hash_uq ON public.driver_onboarding_tokens USING btree (token_hash);


--
-- Name: driver_onboarding_tokens_member_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX driver_onboarding_tokens_member_idx ON public.driver_onboarding_tokens USING btree (membership_id, expires_at);


--
-- Name: driver_profiles_membership_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX driver_profiles_membership_uq ON public.driver_profiles USING btree (membership_id);


--
-- Name: driver_profiles_merchant_avail_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX driver_profiles_merchant_avail_idx ON public.driver_profiles USING btree (merchant_id, availability_status);


--
-- Name: driver_safety_checks_member_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX driver_safety_checks_member_date_idx ON public.driver_safety_checks USING btree (merchant_id, membership_id, local_shift_date, checked_at);


--
-- Name: driver_tracking_devices_member_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX driver_tracking_devices_member_idx ON public.driver_tracking_devices USING btree (merchant_id, membership_id, is_active);


--
-- Name: driver_tracking_devices_merchant_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX driver_tracking_devices_merchant_code_uq ON public.driver_tracking_devices USING btree (merchant_id, device_code);


--
-- Name: driver_tracking_devices_token_hash_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX driver_tracking_devices_token_hash_uq ON public.driver_tracking_devices USING btree (token_hash);


--
-- Name: email_otp_tokens_email_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX email_otp_tokens_email_idx ON public.email_otp_tokens USING btree (email, expires_at);


--
-- Name: equipment_inspection_logs_branch_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX equipment_inspection_logs_branch_idx ON public.equipment_inspection_logs USING btree (merchant_id, branch_id, equipment_code, inspected_at);


--
-- Name: equipment_pm_schedules_branch_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX equipment_pm_schedules_branch_idx ON public.equipment_maintenance_schedules USING btree (merchant_id, branch_id, equipment_code, next_due_at);


--
-- Name: equipment_repair_tickets_branch_eq_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX equipment_repair_tickets_branch_eq_idx ON public.equipment_repair_tickets USING btree (merchant_id, branch_id, equipment_code, status);


--
-- Name: equipment_repair_tickets_merchant_num_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX equipment_repair_tickets_merchant_num_uq ON public.equipment_repair_tickets USING btree (merchant_id, ticket_number);


--
-- Name: equipment_telemetry_branch_eq_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX equipment_telemetry_branch_eq_idx ON public.equipment_telemetry_events USING btree (branch_id, equipment_code, received_at);


--
-- Name: equipment_telemetry_merchant_event_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX equipment_telemetry_merchant_event_uq ON public.equipment_telemetry_events USING btree (merchant_id, event_id);


--
-- Name: inventory_batch_inputs_batch_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_batch_inputs_batch_idx ON public.inventory_batch_inputs USING btree (batch_id);


--
-- Name: inventory_batches_loc_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_batches_loc_idx ON public.inventory_batches USING btree (merchant_id, location_id, produced_at);


--
-- Name: inventory_batches_merchant_number_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventory_batches_merchant_number_uq ON public.inventory_batches USING btree (merchant_id, batch_number);


--
-- Name: inventory_cost_adjustments_item_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_cost_adjustments_item_idx ON public.inventory_cost_adjustments USING btree (merchant_id, item_code, created_at);


--
-- Name: inventory_cost_layer_consumptions_idem_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventory_cost_layer_consumptions_idem_uq ON public.inventory_cost_layer_consumptions USING btree (merchant_id, idempotency_key);


--
-- Name: inventory_cost_layer_consumptions_layer_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_cost_layer_consumptions_layer_idx ON public.inventory_cost_layer_consumptions USING btree (layer_id);


--
-- Name: inventory_cost_layer_consumptions_move_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_cost_layer_consumptions_move_idx ON public.inventory_cost_layer_consumptions USING btree (movement_id);


--
-- Name: inventory_cost_layers_fifo_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_cost_layers_fifo_idx ON public.inventory_cost_layers USING btree (merchant_id, location_id, item_code, received_at, created_at, id) WHERE (remaining_quantity > (0)::double precision);


--
-- Name: inventory_cost_layers_source_move_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventory_cost_layers_source_move_uq ON public.inventory_cost_layers USING btree (source_movement_id) WHERE (source_movement_id IS NOT NULL);


--
-- Name: inventory_count_lines_count_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_count_lines_count_idx ON public.inventory_count_lines USING btree (count_id);


--
-- Name: inventory_counts_loc_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_counts_loc_idx ON public.inventory_counts USING btree (merchant_id, location_id, created_at);


--
-- Name: inventory_counts_merchant_number_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventory_counts_merchant_number_uq ON public.inventory_counts USING btree (merchant_id, count_number);


--
-- Name: inventory_items_merchant_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventory_items_merchant_code_uq ON public.inventory_items USING btree (merchant_id, item_code);


--
-- Name: inventory_items_merchant_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_items_merchant_type_idx ON public.inventory_items USING btree (merchant_id, item_type);


--
-- Name: inventory_locations_branch_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventory_locations_branch_uq ON public.inventory_locations USING btree (branch_id);


--
-- Name: inventory_locations_merchant_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventory_locations_merchant_code_uq ON public.inventory_locations USING btree (merchant_id, location_code);


--
-- Name: inventory_lots_fefo_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_lots_fefo_idx ON public.inventory_lots USING btree (merchant_id, location_id, item_code, status, expires_at, received_at);


--
-- Name: inventory_lots_loc_item_lot_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventory_lots_loc_item_lot_uq ON public.inventory_lots USING btree (location_id, item_id, lot_number);


--
-- Name: inventory_movements_loc_item_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_movements_loc_item_idx ON public.inventory_movements USING btree (location_id, item_code, created_at);


--
-- Name: inventory_movements_lot_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_movements_lot_idx ON public.inventory_movements USING btree (lot_id);


--
-- Name: inventory_movements_merchant_branch_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_movements_merchant_branch_created_idx ON public.inventory_movements USING btree (merchant_id, branch_id, created_at);


--
-- Name: inventory_movements_merchant_idem_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventory_movements_merchant_idem_uq ON public.inventory_movements USING btree (merchant_id, idempotency_key);


--
-- Name: inventory_movements_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_movements_order_idx ON public.inventory_movements USING btree (order_id);


--
-- Name: inventory_po_lines_po_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_po_lines_po_idx ON public.inventory_purchase_order_lines USING btree (purchase_order_id);


--
-- Name: inventory_po_merchant_number_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventory_po_merchant_number_uq ON public.inventory_purchase_orders USING btree (merchant_id, po_number);


--
-- Name: inventory_po_merchant_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_po_merchant_status_idx ON public.inventory_purchase_orders USING btree (merchant_id, status, created_at);


--
-- Name: inventory_po_receipt_lines_rcpt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_po_receipt_lines_rcpt_idx ON public.inventory_purchase_receipt_lines USING btree (receipt_id);


--
-- Name: inventory_po_receipts_idem_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventory_po_receipts_idem_uq ON public.inventory_purchase_receipts USING btree (purchase_order_id, idempotency_key);


--
-- Name: inventory_po_receipts_po_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_po_receipts_po_idx ON public.inventory_purchase_receipts USING btree (purchase_order_id);


--
-- Name: inventory_supplier_prices_lookup_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_supplier_prices_lookup_idx ON public.inventory_supplier_price_history USING btree (merchant_id, supplier_id, item_id, effective_from);


--
-- Name: inventory_suppliers_merchant_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventory_suppliers_merchant_code_uq ON public.inventory_suppliers USING btree (merchant_id, code);


--
-- Name: inventory_transfer_lines_tr_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_transfer_lines_tr_idx ON public.inventory_transfer_lines USING btree (transfer_id);


--
-- Name: inventory_transfers_merchant_number_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventory_transfers_merchant_number_uq ON public.inventory_transfers USING btree (merchant_id, transfer_number);


--
-- Name: inventory_transfers_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_transfers_status_idx ON public.inventory_transfers USING btree (merchant_id, status, created_at);


--
-- Name: inventory_waste_loc_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_waste_loc_idx ON public.inventory_waste_records USING btree (merchant_id, location_id, created_at);


--
-- Name: inventory_waste_merchant_branch_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_waste_merchant_branch_created_idx ON public.inventory_waste_records USING btree (merchant_id, branch_id, created_at);


--
-- Name: kds_tickets_branch_station_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX kds_tickets_branch_station_status_idx ON public.kds_order_item_tickets USING btree (merchant_id, branch_id, station_code, status);


--
-- Name: kds_tickets_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX kds_tickets_order_idx ON public.kds_order_item_tickets USING btree (order_id);


--
-- Name: kds_tickets_order_item_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX kds_tickets_order_item_uq ON public.kds_order_item_tickets USING btree (order_item_id);


--
-- Name: loyalty_ledger_customer_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX loyalty_ledger_customer_idx ON public.loyalty_ledger_entries USING btree (merchant_id, customer_id, created_at);


--
-- Name: loyalty_ledger_merchant_branch_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX loyalty_ledger_merchant_branch_created_idx ON public.loyalty_ledger_entries USING btree (merchant_id, branch_id, created_at);


--
-- Name: loyalty_ledger_merchant_idem_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX loyalty_ledger_merchant_idem_uq ON public.loyalty_ledger_entries USING btree (merchant_id, idempotency_key);


--
-- Name: loyalty_ledger_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX loyalty_ledger_order_idx ON public.loyalty_ledger_entries USING btree (order_id);


--
-- Name: loyalty_tiers_merchant_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX loyalty_tiers_merchant_code_uq ON public.loyalty_tiers USING btree (merchant_id, code);


--
-- Name: loyalty_tiers_merchant_sort_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX loyalty_tiers_merchant_sort_idx ON public.loyalty_tiers USING btree (merchant_id, min_lifetime_points, sort_order);


--
-- Name: media_assets_merchant_folder_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX media_assets_merchant_folder_idx ON public.media_assets USING btree (merchant_id, folder, created_at);


--
-- Name: menu_discount_redemptions_customer_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX menu_discount_redemptions_customer_idx ON public.menu_discount_redemptions USING btree (discount_id, customer_id);


--
-- Name: menu_discount_redemptions_order_discount_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX menu_discount_redemptions_order_discount_uq ON public.menu_discount_redemptions USING btree (order_id, discount_id);


--
-- Name: menu_discounts_merchant_active_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX menu_discounts_merchant_active_idx ON public.menu_discounts USING btree (merchant_id, is_active, priority);


--
-- Name: menu_discounts_merchant_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX menu_discounts_merchant_code_uq ON public.menu_discounts USING btree (merchant_id, upper(code)) WHERE (code IS NOT NULL);


--
-- Name: merchant_applications_slug_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX merchant_applications_slug_idx ON public.merchant_applications USING btree (requested_slug);


--
-- Name: merchant_applications_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX merchant_applications_status_idx ON public.merchant_applications USING btree (status, created_at);


--
-- Name: merchant_custom_domains_hostname_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX merchant_custom_domains_hostname_uq ON public.merchant_custom_domains USING btree (hostname);


--
-- Name: merchant_customers_merchant_customer_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX merchant_customers_merchant_customer_uq ON public.merchant_customers USING btree (merchant_id, customer_id);


--
-- Name: merchant_exchange_rates_merchant_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX merchant_exchange_rates_merchant_idx ON public.merchant_exchange_rates USING btree (merchant_id, effective_at);


--
-- Name: merchant_memberships_merchant_email_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX merchant_memberships_merchant_email_uq ON public.merchant_memberships USING btree (merchant_id, email);


--
-- Name: merchant_memberships_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX merchant_memberships_user_idx ON public.merchant_memberships USING btree (auth_user_id);


--
-- Name: merchant_roles_merchant_key_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX merchant_roles_merchant_key_uq ON public.merchant_roles USING btree (merchant_id, role_key);


--
-- Name: merchant_subscriptions_merchant_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX merchant_subscriptions_merchant_idx ON public.merchant_subscriptions USING btree (merchant_id, effective_from);


--
-- Name: merchants_slug_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX merchants_slug_uq ON public.merchants USING btree (slug);


--
-- Name: notification_deliveries_claimable_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notification_deliveries_claimable_idx ON public.notification_deliveries USING btree (available_at, created_at) WHERE (status = ANY (ARRAY['pending'::text, 'processing'::text]));


--
-- Name: notification_deliveries_dedupe_key_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX notification_deliveries_dedupe_key_uq ON public.notification_deliveries USING btree (dedupe_key);


--
-- Name: notification_deliveries_merchant_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notification_deliveries_merchant_idx ON public.notification_deliveries USING btree (merchant_id, status, created_at);


--
-- Name: notification_deliveries_order_channel_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notification_deliveries_order_channel_idx ON public.notification_deliveries USING btree (order_id, channel, created_at) WHERE (order_id IS NOT NULL);


--
-- Name: notification_deliveries_status_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notification_deliveries_status_created_idx ON public.notification_deliveries USING btree (status, created_at);


--
-- Name: option_groups_merchant_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX option_groups_merchant_code_uq ON public.option_groups USING btree (merchant_id, code);


--
-- Name: option_values_group_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX option_values_group_code_uq ON public.option_values USING btree (option_group_id, code);


--
-- Name: order_exceptions_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_exceptions_order_idx ON public.order_exceptions USING btree (merchant_id, order_id, created_at);


--
-- Name: order_exceptions_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_exceptions_status_idx ON public.order_exceptions USING btree (merchant_id, status, created_at);


--
-- Name: order_inv_alloc_lot_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_inv_alloc_lot_idx ON public.order_inventory_allocations USING btree (lot_id);


--
-- Name: order_inv_alloc_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_inv_alloc_order_idx ON public.order_inventory_allocations USING btree (order_id, item_code);


--
-- Name: order_inv_req_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_inv_req_order_idx ON public.order_inventory_requirements USING btree (order_id);


--
-- Name: order_inv_req_order_kind_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX order_inv_req_order_kind_code_uq ON public.order_inventory_requirements USING btree (order_id, source_kind, item_code);


--
-- Name: order_item_options_item_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_item_options_item_idx ON public.order_item_options USING btree (order_item_id);


--
-- Name: order_items_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_items_order_idx ON public.order_items USING btree (order_id);


--
-- Name: order_items_product_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_items_product_idx ON public.order_items USING btree (product_id);


--
-- Name: order_packaging_items_order_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX order_packaging_items_order_code_uq ON public.order_packaging_items USING btree (order_id, packaging_code);


--
-- Name: order_packaging_items_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_packaging_items_order_idx ON public.order_packaging_items USING btree (order_id);


--
-- Name: order_pickup_credentials_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_pickup_credentials_order_idx ON public.order_pickup_credentials USING btree (order_id, created_at);


--
-- Name: order_pickup_credentials_pin_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_pickup_credentials_pin_idx ON public.order_pickup_credentials USING btree (merchant_id, pin_code, status);


--
-- Name: order_pickup_credentials_token_hash_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX order_pickup_credentials_token_hash_uq ON public.order_pickup_credentials USING btree (token_hash);


--
-- Name: order_receipts_invoices_merchant_invoice_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX order_receipts_invoices_merchant_invoice_uq ON public.order_receipts_invoices USING btree (merchant_id, invoice_number);


--
-- Name: order_receipts_invoices_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_receipts_invoices_order_idx ON public.order_receipts_invoices USING btree (order_id, issued_at);


--
-- Name: order_refunds_merchant_number_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX order_refunds_merchant_number_uq ON public.order_refunds USING btree (merchant_id, refund_number);


--
-- Name: order_refunds_merchant_status_completed_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_refunds_merchant_status_completed_idx ON public.order_refunds USING btree (merchant_id, status, completed_at);


--
-- Name: order_refunds_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_refunds_order_idx ON public.order_refunds USING btree (merchant_id, order_id, created_at);


--
-- Name: order_status_events_order_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_status_events_order_created_idx ON public.order_status_events USING btree (order_id, created_at);


--
-- Name: orders_customer_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_customer_created_idx ON public.orders USING btree (customer_id, created_at);


--
-- Name: orders_merchant_branch_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_merchant_branch_created_idx ON public.orders USING btree (merchant_id, pickup_location_id, created_at);


--
-- Name: orders_merchant_fulfillment_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_merchant_fulfillment_created_idx ON public.orders USING btree (merchant_id, fulfillment_mode, created_at);


--
-- Name: orders_merchant_order_number_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX orders_merchant_order_number_uq ON public.orders USING btree (merchant_id, order_number);


--
-- Name: orders_merchant_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_merchant_status_idx ON public.orders USING btree (merchant_id, status, created_at);


--
-- Name: orders_pickup_location_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_pickup_location_idx ON public.orders USING btree (pickup_location_id);


--
-- Name: orders_status_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_status_created_idx ON public.orders USING btree (status, created_at);


--
-- Name: pass_plans_merchant_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX pass_plans_merchant_code_uq ON public.pass_plans USING btree (merchant_id, code);


--
-- Name: pass_redemptions_merchant_branch_reserved_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pass_redemptions_merchant_branch_reserved_idx ON public.pass_redemptions USING btree (merchant_id, branch_id, reserved_at);


--
-- Name: pass_redemptions_merchant_idem_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX pass_redemptions_merchant_idem_uq ON public.pass_redemptions USING btree (merchant_id, idempotency_key);


--
-- Name: pass_redemptions_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pass_redemptions_order_idx ON public.pass_redemptions USING btree (order_id);


--
-- Name: pass_redemptions_pass_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pass_redemptions_pass_idx ON public.pass_redemptions USING btree (pass_id, reserved_at);


--
-- Name: pass_refund_claims_merchant_provider_ref_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX pass_refund_claims_merchant_provider_ref_uq ON public.pass_refund_claims USING btree (merchant_id, canonical_provider, normalized_reference);


--
-- Name: pass_refund_claims_purchase_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX pass_refund_claims_purchase_uq ON public.pass_refund_claims USING btree (pass_purchase_id);


--
-- Name: payment_settlement_claims_merchant_key_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX payment_settlement_claims_merchant_key_uq ON public.payment_settlement_claims USING btree (merchant_id, settlement_key);


--
-- Name: payment_settlement_claims_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payment_settlement_claims_order_idx ON public.payment_settlement_claims USING btree (order_id);


--
-- Name: payment_settlement_claims_pass_purchase_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payment_settlement_claims_pass_purchase_idx ON public.payment_settlement_claims USING btree (pass_purchase_id);


--
-- Name: payment_verifications_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payment_verifications_order_idx ON public.payment_verifications USING btree (merchant_id, order_id, created_at);


--
-- Name: payments_cutluy_id_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX payments_cutluy_id_uq ON public.payments USING btree (cutluy_payment_id);


--
-- Name: payments_idempotency_key_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX payments_idempotency_key_uq ON public.payments USING btree (idempotency_key);


--
-- Name: payments_order_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payments_order_created_idx ON public.payments USING btree (order_id, created_at);


--
-- Name: payments_stripe_pi_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX payments_stripe_pi_uq ON public.payments USING btree (stripe_payment_intent_id);


--
-- Name: pickup_locations_merchant_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pickup_locations_merchant_idx ON public.pickup_locations USING btree (merchant_id);


--
-- Name: pickup_locations_merchant_slug_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX pickup_locations_merchant_slug_uq ON public.pickup_locations USING btree (merchant_id, slug);


--
-- Name: pickup_locations_name_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pickup_locations_name_trgm_idx ON public.pickup_locations USING gin (name public.gin_trgm_ops);


--
-- Name: pickup_locations_sort_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pickup_locations_sort_idx ON public.pickup_locations USING btree (sort_order);


--
-- Name: platform_role_assignments_user_role_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX platform_role_assignments_user_role_uq ON public.platform_role_assignments USING btree (auth_user_id, role);


--
-- Name: pos_cash_movements_pass_refund_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX pos_cash_movements_pass_refund_uq ON public.pos_cash_movements USING btree (pass_purchase_id) WHERE ((pass_purchase_id IS NOT NULL) AND (movement_type = 'cash_refund'::text));


--
-- Name: pos_cash_movements_pass_sale_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX pos_cash_movements_pass_sale_uq ON public.pos_cash_movements USING btree (pass_purchase_id) WHERE ((pass_purchase_id IS NOT NULL) AND (movement_type = 'cash_sale'::text));


--
-- Name: pos_cash_movements_payment_verif_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX pos_cash_movements_payment_verif_uq ON public.pos_cash_movements USING btree (payment_verification_id) WHERE (payment_verification_id IS NOT NULL);


--
-- Name: pos_cash_movements_refund_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX pos_cash_movements_refund_uq ON public.pos_cash_movements USING btree (refund_id) WHERE (refund_id IS NOT NULL);


--
-- Name: pos_cash_movements_session_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pos_cash_movements_session_idx ON public.pos_cash_movements USING btree (session_id, created_at);


--
-- Name: pos_register_sessions_branch_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pos_register_sessions_branch_idx ON public.pos_register_sessions USING btree (merchant_id, branch_id, status, opened_at);


--
-- Name: pricing_adjustment_approvals_merchant_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX pricing_adjustment_approvals_merchant_code_uq ON public.pricing_adjustment_approvals USING btree (merchant_id, code);


--
-- Name: privacy_requests_mc_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX privacy_requests_mc_idx ON public.privacy_requests USING btree (merchant_id, customer_id, created_at);


--
-- Name: product_avail_restrictions_lookup_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX product_avail_restrictions_lookup_idx ON public.product_availability_restrictions USING btree (merchant_id, product_id, branch_id, is_active);


--
-- Name: product_bundle_slot_items_slot_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX product_bundle_slot_items_slot_idx ON public.product_bundle_slot_items USING btree (slot_id, sort_order);


--
-- Name: product_bundle_slots_bundle_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX product_bundle_slots_bundle_idx ON public.product_bundle_slots USING btree (bundle_id, sort_order);


--
-- Name: product_bundles_merchant_slug_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX product_bundles_merchant_slug_uq ON public.product_bundles USING btree (merchant_id, slug);


--
-- Name: product_option_groups_default_value_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX product_option_groups_default_value_idx ON public.product_option_groups USING btree (default_option_value_id);


--
-- Name: product_option_groups_option_group_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX product_option_groups_option_group_idx ON public.product_option_groups USING btree (option_group_id);


--
-- Name: product_recipe_items_merchant_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX product_recipe_items_merchant_idx ON public.product_recipe_items USING btree (merchant_id);


--
-- Name: product_recipe_items_option_value_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX product_recipe_items_option_value_idx ON public.product_recipe_items USING btree (option_value_id);


--
-- Name: product_recipe_items_product_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX product_recipe_items_product_idx ON public.product_recipe_items USING btree (product_id, sort_order);


--
-- Name: products_category_sort_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX products_category_sort_idx ON public.products USING btree (category_id, sort_order);


--
-- Name: products_merchant_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX products_merchant_idx ON public.products USING btree (merchant_id);


--
-- Name: products_merchant_slug_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX products_merchant_slug_uq ON public.products USING btree (merchant_id, slug);


--
-- Name: products_name_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX products_name_trgm_idx ON public.products USING gin (name public.gin_trgm_ops);


--
-- Name: promo_banners_merchant_slug_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX promo_banners_merchant_slug_uq ON public.promo_banners USING btree (merchant_id, slug);


--
-- Name: promo_banners_sort_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX promo_banners_sort_idx ON public.promo_banners USING btree (sort_order);


--
-- Name: saas_plans_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX saas_plans_code_uq ON public.saas_plans USING btree (code);


--
-- Name: scheduled_price_changes_lookup_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX scheduled_price_changes_lookup_idx ON public.scheduled_price_changes USING btree (merchant_id, product_id, is_active, starts_at, ends_at);


--
-- Name: sessions_customer_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sessions_customer_idx ON public.sessions USING btree (customer_id);


--
-- Name: sessions_expires_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sessions_expires_at_idx ON public.sessions USING btree (expires_at);


--
-- Name: sessions_staff_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sessions_staff_user_idx ON public.sessions USING btree (staff_user_id);


--
-- Name: sessions_token_hash_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX sessions_token_hash_uq ON public.sessions USING btree (token_hash);


--
-- Name: staff_goals_member_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_goals_member_idx ON public.staff_goals USING btree (merchant_id, membership_id, status);


--
-- Name: staff_kiosk_creds_merchant_member_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX staff_kiosk_creds_merchant_member_uq ON public.staff_kiosk_credentials USING btree (merchant_id, membership_id);


--
-- Name: staff_kiosk_creds_qr_hash_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX staff_kiosk_creds_qr_hash_uq ON public.staff_kiosk_credentials USING btree (merchant_id, qr_token_hash) WHERE (qr_token_hash IS NOT NULL);


--
-- Name: staff_kiosk_creds_short_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX staff_kiosk_creds_short_code_uq ON public.staff_kiosk_credentials USING btree (merchant_id, staff_short_code) WHERE (staff_short_code IS NOT NULL);


--
-- Name: staff_kiosk_terminals_branch_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX staff_kiosk_terminals_branch_code_uq ON public.staff_kiosk_terminals USING btree (branch_id, terminal_code);


--
-- Name: staff_kiosk_terminals_token_hash_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX staff_kiosk_terminals_token_hash_uq ON public.staff_kiosk_terminals USING btree (merchant_id, token_hash);


--
-- Name: staff_leave_requests_branch_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_leave_requests_branch_idx ON public.staff_leave_requests USING btree (merchant_id, branch_id, status, start_date);


--
-- Name: staff_leave_requests_member_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_leave_requests_member_idx ON public.staff_leave_requests USING btree (merchant_id, membership_id, start_date);


--
-- Name: staff_operational_alerts_dedupe_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX staff_operational_alerts_dedupe_uq ON public.staff_operational_alerts USING btree (merchant_id, dedupe_key);


--
-- Name: staff_operational_alerts_recipient_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_operational_alerts_recipient_idx ON public.staff_operational_alerts USING btree (merchant_id, recipient_membership_id, read_at, created_at);


--
-- Name: staff_performance_reviews_member_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_performance_reviews_member_idx ON public.staff_performance_reviews USING btree (merchant_id, membership_id, created_at);


--
-- Name: staff_private_media_files_asset_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX staff_private_media_files_asset_uq ON public.staff_private_media_files USING btree (asset_id);


--
-- Name: staff_private_media_files_branch_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_private_media_files_branch_idx ON public.staff_private_media_files USING btree (merchant_id, branch_id, created_at);


--
-- Name: staff_shift_swaps_branch_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_shift_swaps_branch_idx ON public.staff_shift_swap_requests USING btree (merchant_id, branch_id, status, created_at);


--
-- Name: staff_shifts_branch_start_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_shifts_branch_start_idx ON public.staff_shifts USING btree (merchant_id, branch_id, starts_at);


--
-- Name: staff_shifts_member_start_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_shifts_member_start_idx ON public.staff_shifts USING btree (merchant_id, membership_id, starts_at);


--
-- Name: staff_skills_merchant_member_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX staff_skills_merchant_member_code_uq ON public.staff_skills USING btree (merchant_id, membership_id, skill_code);


--
-- Name: staff_time_corrections_entry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_time_corrections_entry_idx ON public.staff_time_entry_corrections USING btree (time_entry_id, created_at);


--
-- Name: staff_time_entries_branch_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_time_entries_branch_date_idx ON public.staff_time_entries USING btree (merchant_id, branch_id, local_shift_date, clock_in_at);


--
-- Name: staff_time_entries_member_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_time_entries_member_date_idx ON public.staff_time_entries USING btree (merchant_id, membership_id, local_shift_date);


--
-- Name: staff_time_entries_one_active_per_member_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX staff_time_entries_one_active_per_member_uq ON public.staff_time_entries USING btree (merchant_id, membership_id) WHERE (status = ANY (ARRAY['clocked_in'::text, 'on_break'::text]));


--
-- Name: staff_time_entries_timesheet_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_time_entries_timesheet_idx ON public.staff_time_entries USING btree (assigned_timesheet_id);


--
-- Name: staff_time_punches_entry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_time_punches_entry_idx ON public.staff_time_punches USING btree (time_entry_id, recorded_at);


--
-- Name: staff_time_punches_merchant_idem_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX staff_time_punches_merchant_idem_uq ON public.staff_time_punches USING btree (merchant_id, idempotency_key);


--
-- Name: staff_timesheet_export_items_export_ts_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX staff_timesheet_export_items_export_ts_uq ON public.staff_timesheet_export_items USING btree (export_id, timesheet_id);


--
-- Name: staff_timesheet_export_items_payout_initial_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX staff_timesheet_export_items_payout_initial_uq ON public.staff_timesheet_export_items USING btree (timesheet_id, revision_number) WHERE (export_kind = 'payout_initial'::text);


--
-- Name: staff_timesheet_export_items_ts_rev_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_timesheet_export_items_ts_rev_idx ON public.staff_timesheet_export_items USING btree (timesheet_id, revision_number);


--
-- Name: staff_timesheet_exports_fp_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_timesheet_exports_fp_idx ON public.staff_timesheet_exports USING btree (merchant_id, export_fingerprint, created_at);


--
-- Name: staff_timesheet_exports_period_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_timesheet_exports_period_idx ON public.staff_timesheet_exports USING btree (merchant_id, branch_id, period_start, period_end, created_at);


--
-- Name: staff_timesheets_branch_period_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_timesheets_branch_period_idx ON public.staff_timesheets USING btree (merchant_id, branch_id, period_start);


--
-- Name: staff_timesheets_period_member_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX staff_timesheets_period_member_uq ON public.staff_timesheets USING btree (merchant_id, branch_id, membership_id, period_start, period_end);


--
-- Name: staff_training_assignments_expiry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_training_assignments_expiry_idx ON public.staff_training_assignments USING btree (merchant_id, expires_at);


--
-- Name: staff_training_assignments_member_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_training_assignments_member_idx ON public.staff_training_assignments USING btree (merchant_id, membership_id, status);


--
-- Name: staff_users_email_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX staff_users_email_uq ON public.staff_users USING btree (email);


--
-- Name: store_settings_merchant_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX store_settings_merchant_uq ON public.store_settings USING btree (merchant_id);


--
-- Name: storefront_collections_merchant_slug_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX storefront_collections_merchant_slug_uq ON public.storefront_collections USING btree (merchant_id, slug);


--
-- Name: storefront_pages_merchant_slug_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX storefront_pages_merchant_slug_uq ON public.storefront_pages USING btree (merchant_id, slug);


--
-- Name: storefront_redirects_merchant_from_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX storefront_redirects_merchant_from_uq ON public.storefront_redirects USING btree (merchant_id, from_path);


--
-- Name: tax_categories_merchant_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX tax_categories_merchant_code_uq ON public.tax_categories USING btree (merchant_id, code);


--
-- Name: telegram_login_tokens_customer_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX telegram_login_tokens_customer_idx ON public.telegram_login_tokens USING btree (customer_id);


--
-- Name: telegram_login_tokens_expires_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX telegram_login_tokens_expires_at_idx ON public.telegram_login_tokens USING btree (expires_at);


--
-- Name: telegram_login_tokens_token_hash_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX telegram_login_tokens_token_hash_uq ON public.telegram_login_tokens USING btree (token_hash);


--
-- Name: tip_adjustments_pool_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tip_adjustments_pool_idx ON public.tip_adjustments USING btree (pool_id, created_at);


--
-- Name: tip_pool_allocations_member_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tip_pool_allocations_member_idx ON public.tip_pool_allocations USING btree (merchant_id, membership_id);


--
-- Name: tip_pool_allocations_pool_member_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX tip_pool_allocations_pool_member_uq ON public.tip_pool_allocations USING btree (pool_id, membership_id);


--
-- Name: tip_pool_allocations_timesheet_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tip_pool_allocations_timesheet_idx ON public.tip_pool_allocations USING btree (assigned_timesheet_id);


--
-- Name: tip_pool_source_orders_active_order_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX tip_pool_source_orders_active_order_uq ON public.tip_pool_source_orders USING btree (merchant_id, order_id) WHERE (is_active = true);


--
-- Name: tip_pool_source_orders_pool_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tip_pool_source_orders_pool_idx ON public.tip_pool_source_orders USING btree (pool_id);


--
-- Name: tip_pools_branch_period_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tip_pools_branch_period_idx ON public.tip_pools USING btree (merchant_id, branch_id, period_start);


--
-- Name: training_modules_merchant_code_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX training_modules_merchant_code_uq ON public.training_modules USING btree (merchant_id, code);


--
-- Name: account_link_tokens account_link_tokens_initiator_customer_id_customers_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_link_tokens
    ADD CONSTRAINT account_link_tokens_initiator_customer_id_customers_id_fk FOREIGN KEY (initiator_customer_id) REFERENCES public.customers(id) ON DELETE CASCADE;


--
-- Name: audit_logs audit_logs_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.auth_users(id) ON DELETE SET NULL;


--
-- Name: audit_logs audit_logs_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE SET NULL;


--
-- Name: audit_logs audit_logs_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE SET NULL;


--
-- Name: auth_accounts auth_accounts_user_id_auth_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_accounts
    ADD CONSTRAINT auth_accounts_user_id_auth_users_id_fk FOREIGN KEY (user_id) REFERENCES public.auth_users(id) ON DELETE CASCADE;


--
-- Name: auth_identities auth_identities_customer_id_customers_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_identities
    ADD CONSTRAINT auth_identities_customer_id_customers_id_fk FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE CASCADE;


--
-- Name: auth_sessions auth_sessions_user_id_auth_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_user_id_auth_users_id_fk FOREIGN KEY (user_id) REFERENCES public.auth_users(id) ON DELETE CASCADE;


--
-- Name: branch_capacity_configs branch_capacity_configs_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_capacity_configs
    ADD CONSTRAINT branch_capacity_configs_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: branch_capacity_configs branch_capacity_configs_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_capacity_configs
    ADD CONSTRAINT branch_capacity_configs_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: branch_delivery_configs branch_delivery_configs_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_delivery_configs
    ADD CONSTRAINT branch_delivery_configs_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: branch_delivery_configs branch_delivery_configs_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_delivery_configs
    ADD CONSTRAINT branch_delivery_configs_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: branch_delivery_zones branch_delivery_zones_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_delivery_zones
    ADD CONSTRAINT branch_delivery_zones_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: branch_delivery_zones branch_delivery_zones_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_delivery_zones
    ADD CONSTRAINT branch_delivery_zones_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: branch_equipment_status branch_equipment_status_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_equipment_status
    ADD CONSTRAINT branch_equipment_status_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: branch_equipment_status branch_equipment_status_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_equipment_status
    ADD CONSTRAINT branch_equipment_status_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: branch_ingredient_stocks branch_ingredient_stocks_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_ingredient_stocks
    ADD CONSTRAINT branch_ingredient_stocks_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: branch_ingredient_stocks branch_ingredient_stocks_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_ingredient_stocks
    ADD CONSTRAINT branch_ingredient_stocks_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: branch_product_overrides branch_product_overrides_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_product_overrides
    ADD CONSTRAINT branch_product_overrides_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: branch_product_overrides branch_product_overrides_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_product_overrides
    ADD CONSTRAINT branch_product_overrides_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: branch_product_overrides branch_product_overrides_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_product_overrides
    ADD CONSTRAINT branch_product_overrides_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: cart_item_options cart_item_options_cart_item_id_cart_items_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cart_item_options
    ADD CONSTRAINT cart_item_options_cart_item_id_cart_items_id_fk FOREIGN KEY (cart_item_id) REFERENCES public.cart_items(id) ON DELETE CASCADE;


--
-- Name: cart_item_options cart_item_options_option_value_id_option_values_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cart_item_options
    ADD CONSTRAINT cart_item_options_option_value_id_option_values_id_fk FOREIGN KEY (option_value_id) REFERENCES public.option_values(id) ON DELETE CASCADE;


--
-- Name: cart_items cart_items_bundle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cart_items
    ADD CONSTRAINT cart_items_bundle_id_fkey FOREIGN KEY (bundle_id) REFERENCES public.product_bundles(id) ON DELETE SET NULL;


--
-- Name: cart_items cart_items_cart_id_carts_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cart_items
    ADD CONSTRAINT cart_items_cart_id_carts_id_fk FOREIGN KEY (cart_id) REFERENCES public.carts(id) ON DELETE CASCADE;


--
-- Name: cart_items cart_items_product_id_products_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cart_items
    ADD CONSTRAINT cart_items_product_id_products_id_fk FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: carts carts_customer_id_customers_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.carts
    ADD CONSTRAINT carts_customer_id_customers_id_fk FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE CASCADE;


--
-- Name: carts carts_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.carts
    ADD CONSTRAINT carts_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: categories categories_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.categories
    ADD CONSTRAINT categories_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: checklist_run_items checklist_run_items_evidence_media_asset_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_run_items
    ADD CONSTRAINT checklist_run_items_evidence_media_asset_id_fkey FOREIGN KEY (evidence_media_asset_id) REFERENCES public.media_assets(id) ON DELETE SET NULL;


--
-- Name: checklist_run_items checklist_run_items_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_run_items
    ADD CONSTRAINT checklist_run_items_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: checklist_run_items checklist_run_items_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_run_items
    ADD CONSTRAINT checklist_run_items_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.checklist_runs(id) ON DELETE CASCADE;


--
-- Name: checklist_run_reviews checklist_run_reviews_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_run_reviews
    ADD CONSTRAINT checklist_run_reviews_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: checklist_run_reviews checklist_run_reviews_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_run_reviews
    ADD CONSTRAINT checklist_run_reviews_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.checklist_runs(id) ON DELETE CASCADE;


--
-- Name: checklist_runs checklist_runs_assigned_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_runs
    ADD CONSTRAINT checklist_runs_assigned_membership_id_fkey FOREIGN KEY (assigned_membership_id) REFERENCES public.merchant_memberships(id) ON DELETE SET NULL;


--
-- Name: checklist_runs checklist_runs_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_runs
    ADD CONSTRAINT checklist_runs_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: checklist_runs checklist_runs_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_runs
    ADD CONSTRAINT checklist_runs_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: checklist_runs checklist_runs_shift_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_runs
    ADD CONSTRAINT checklist_runs_shift_id_fkey FOREIGN KEY (shift_id) REFERENCES public.staff_shifts(id) ON DELETE SET NULL;


--
-- Name: checklist_runs checklist_runs_template_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_runs
    ADD CONSTRAINT checklist_runs_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.checklist_templates(id) ON DELETE RESTRICT;


--
-- Name: checklist_runs checklist_runs_template_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_runs
    ADD CONSTRAINT checklist_runs_template_version_id_fkey FOREIGN KEY (template_version_id) REFERENCES public.checklist_template_versions(id) ON DELETE RESTRICT;


--
-- Name: checklist_template_versions checklist_template_versions_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_template_versions
    ADD CONSTRAINT checklist_template_versions_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: checklist_template_versions checklist_template_versions_template_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_template_versions
    ADD CONSTRAINT checklist_template_versions_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.checklist_templates(id) ON DELETE CASCADE;


--
-- Name: checklist_templates checklist_templates_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_templates
    ADD CONSTRAINT checklist_templates_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE SET NULL;


--
-- Name: checklist_templates checklist_templates_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_templates
    ADD CONSTRAINT checklist_templates_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: customer_consent_events customer_consent_events_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_consent_events
    ADD CONSTRAINT customer_consent_events_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE CASCADE;


--
-- Name: customer_consent_events customer_consent_events_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_consent_events
    ADD CONSTRAINT customer_consent_events_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: customer_delivery_addresses customer_delivery_addresses_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_delivery_addresses
    ADD CONSTRAINT customer_delivery_addresses_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE CASCADE;


--
-- Name: customer_delivery_addresses customer_delivery_addresses_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_delivery_addresses
    ADD CONSTRAINT customer_delivery_addresses_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: customer_favorites customer_favorites_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_favorites
    ADD CONSTRAINT customer_favorites_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE CASCADE;


--
-- Name: customer_favorites customer_favorites_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_favorites
    ADD CONSTRAINT customer_favorites_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: customer_favorites customer_favorites_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_favorites
    ADD CONSTRAINT customer_favorites_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: customer_loyalty_accounts customer_loyalty_accounts_current_tier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_loyalty_accounts
    ADD CONSTRAINT customer_loyalty_accounts_current_tier_id_fkey FOREIGN KEY (current_tier_id) REFERENCES public.loyalty_tiers(id) ON DELETE SET NULL;


--
-- Name: customer_loyalty_accounts customer_loyalty_accounts_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_loyalty_accounts
    ADD CONSTRAINT customer_loyalty_accounts_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE CASCADE;


--
-- Name: customer_loyalty_accounts customer_loyalty_accounts_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_loyalty_accounts
    ADD CONSTRAINT customer_loyalty_accounts_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: customer_pass_purchases customer_pass_purchases_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_pass_purchases
    ADD CONSTRAINT customer_pass_purchases_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE SET NULL;


--
-- Name: customer_pass_purchases customer_pass_purchases_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_pass_purchases
    ADD CONSTRAINT customer_pass_purchases_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE CASCADE;


--
-- Name: customer_pass_purchases customer_pass_purchases_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_pass_purchases
    ADD CONSTRAINT customer_pass_purchases_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: customer_pass_purchases customer_pass_purchases_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_pass_purchases
    ADD CONSTRAINT customer_pass_purchases_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.pass_plans(id) ON DELETE RESTRICT;


--
-- Name: customer_passes customer_passes_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_passes
    ADD CONSTRAINT customer_passes_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE CASCADE;


--
-- Name: customer_passes customer_passes_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_passes
    ADD CONSTRAINT customer_passes_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: customer_passes customer_passes_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_passes
    ADD CONSTRAINT customer_passes_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.pass_plans(id) ON DELETE RESTRICT;


--
-- Name: customer_passes customer_passes_purchase_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_passes
    ADD CONSTRAINT customer_passes_purchase_id_fkey FOREIGN KEY (purchase_id) REFERENCES public.customer_pass_purchases(id) ON DELETE RESTRICT;


--
-- Name: customers customers_better_auth_user_id_auth_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customers
    ADD CONSTRAINT customers_better_auth_user_id_auth_users_id_fk FOREIGN KEY (better_auth_user_id) REFERENCES public.auth_users(id) ON DELETE SET NULL;


--
-- Name: delivery_assignment_events delivery_assignment_events_assignment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.delivery_assignment_events
    ADD CONSTRAINT delivery_assignment_events_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.delivery_assignments(id) ON DELETE CASCADE;


--
-- Name: delivery_assignment_events delivery_assignment_events_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.delivery_assignment_events
    ADD CONSTRAINT delivery_assignment_events_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: delivery_assignment_events delivery_assignment_events_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.delivery_assignment_events
    ADD CONSTRAINT delivery_assignment_events_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: delivery_assignments delivery_assignments_assigned_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.delivery_assignments
    ADD CONSTRAINT delivery_assignments_assigned_membership_id_fkey FOREIGN KEY (assigned_membership_id) REFERENCES public.merchant_memberships(id) ON DELETE SET NULL;


--
-- Name: delivery_assignments delivery_assignments_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.delivery_assignments
    ADD CONSTRAINT delivery_assignments_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: delivery_assignments delivery_assignments_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.delivery_assignments
    ADD CONSTRAINT delivery_assignments_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: delivery_assignments delivery_assignments_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.delivery_assignments
    ADD CONSTRAINT delivery_assignments_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: delivery_assignments delivery_assignments_vehicle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.delivery_assignments
    ADD CONSTRAINT delivery_assignments_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.delivery_vehicles(id) ON DELETE SET NULL;


--
-- Name: delivery_handoff_credentials delivery_handoff_credentials_assignment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.delivery_handoff_credentials
    ADD CONSTRAINT delivery_handoff_credentials_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.delivery_assignments(id) ON DELETE SET NULL;


--
-- Name: delivery_handoff_credentials delivery_handoff_credentials_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.delivery_handoff_credentials
    ADD CONSTRAINT delivery_handoff_credentials_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: delivery_handoff_credentials delivery_handoff_credentials_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.delivery_handoff_credentials
    ADD CONSTRAINT delivery_handoff_credentials_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: delivery_vehicles delivery_vehicles_assigned_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.delivery_vehicles
    ADD CONSTRAINT delivery_vehicles_assigned_membership_id_fkey FOREIGN KEY (assigned_membership_id) REFERENCES public.merchant_memberships(id) ON DELETE SET NULL;


--
-- Name: delivery_vehicles delivery_vehicles_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.delivery_vehicles
    ADD CONSTRAINT delivery_vehicles_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: delivery_vehicles delivery_vehicles_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.delivery_vehicles
    ADD CONSTRAINT delivery_vehicles_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: driver_documents driver_documents_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_documents
    ADD CONSTRAINT driver_documents_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: driver_documents driver_documents_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_documents
    ADD CONSTRAINT driver_documents_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.merchant_memberships(id) ON DELETE CASCADE;


--
-- Name: driver_documents driver_documents_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_documents
    ADD CONSTRAINT driver_documents_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: driver_documents driver_documents_private_media_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_documents
    ADD CONSTRAINT driver_documents_private_media_id_fkey FOREIGN KEY (private_media_id) REFERENCES public.staff_private_media_files(id) ON DELETE SET NULL;


--
-- Name: driver_documents driver_documents_verified_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_documents
    ADD CONSTRAINT driver_documents_verified_by_user_id_fkey FOREIGN KEY (verified_by_user_id) REFERENCES public.auth_users(id) ON DELETE SET NULL;


--
-- Name: driver_expenses driver_expenses_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_expenses
    ADD CONSTRAINT driver_expenses_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: driver_expenses driver_expenses_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_expenses
    ADD CONSTRAINT driver_expenses_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.merchant_memberships(id) ON DELETE CASCADE;


--
-- Name: driver_expenses driver_expenses_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_expenses
    ADD CONSTRAINT driver_expenses_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: driver_expenses driver_expenses_receipt_private_media_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_expenses
    ADD CONSTRAINT driver_expenses_receipt_private_media_id_fkey FOREIGN KEY (receipt_private_media_id) REFERENCES public.staff_private_media_files(id) ON DELETE SET NULL;


--
-- Name: driver_expenses driver_expenses_vehicle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_expenses
    ADD CONSTRAINT driver_expenses_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.delivery_vehicles(id) ON DELETE SET NULL;


--
-- Name: driver_latest_locations driver_latest_locations_assignment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_latest_locations
    ADD CONSTRAINT driver_latest_locations_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.delivery_assignments(id) ON DELETE SET NULL;


--
-- Name: driver_latest_locations driver_latest_locations_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_latest_locations
    ADD CONSTRAINT driver_latest_locations_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.driver_tracking_devices(id) ON DELETE SET NULL;


--
-- Name: driver_latest_locations driver_latest_locations_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_latest_locations
    ADD CONSTRAINT driver_latest_locations_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.merchant_memberships(id) ON DELETE CASCADE;


--
-- Name: driver_latest_locations driver_latest_locations_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_latest_locations
    ADD CONSTRAINT driver_latest_locations_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: driver_onboarding_tokens driver_onboarding_tokens_issued_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_onboarding_tokens
    ADD CONSTRAINT driver_onboarding_tokens_issued_by_user_id_fkey FOREIGN KEY (issued_by_user_id) REFERENCES public.auth_users(id) ON DELETE SET NULL;


--
-- Name: driver_onboarding_tokens driver_onboarding_tokens_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_onboarding_tokens
    ADD CONSTRAINT driver_onboarding_tokens_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.merchant_memberships(id) ON DELETE CASCADE;


--
-- Name: driver_onboarding_tokens driver_onboarding_tokens_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_onboarding_tokens
    ADD CONSTRAINT driver_onboarding_tokens_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: driver_onboarding_tokens driver_onboarding_tokens_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_onboarding_tokens
    ADD CONSTRAINT driver_onboarding_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.auth_users(id) ON DELETE CASCADE;


--
-- Name: driver_profiles driver_profiles_default_vehicle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_profiles
    ADD CONSTRAINT driver_profiles_default_vehicle_id_fkey FOREIGN KEY (default_vehicle_id) REFERENCES public.delivery_vehicles(id) ON DELETE SET NULL;


--
-- Name: driver_profiles driver_profiles_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_profiles
    ADD CONSTRAINT driver_profiles_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.merchant_memberships(id) ON DELETE CASCADE;


--
-- Name: driver_profiles driver_profiles_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_profiles
    ADD CONSTRAINT driver_profiles_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: driver_safety_checks driver_safety_checks_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_safety_checks
    ADD CONSTRAINT driver_safety_checks_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: driver_safety_checks driver_safety_checks_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_safety_checks
    ADD CONSTRAINT driver_safety_checks_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.merchant_memberships(id) ON DELETE CASCADE;


--
-- Name: driver_safety_checks driver_safety_checks_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_safety_checks
    ADD CONSTRAINT driver_safety_checks_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: driver_safety_checks driver_safety_checks_vehicle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_safety_checks
    ADD CONSTRAINT driver_safety_checks_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.delivery_vehicles(id) ON DELETE SET NULL;


--
-- Name: driver_tracking_devices driver_tracking_devices_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_tracking_devices
    ADD CONSTRAINT driver_tracking_devices_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.merchant_memberships(id) ON DELETE CASCADE;


--
-- Name: driver_tracking_devices driver_tracking_devices_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.driver_tracking_devices
    ADD CONSTRAINT driver_tracking_devices_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: equipment_inspection_logs equipment_inspection_logs_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.equipment_inspection_logs
    ADD CONSTRAINT equipment_inspection_logs_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: equipment_inspection_logs equipment_inspection_logs_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.equipment_inspection_logs
    ADD CONSTRAINT equipment_inspection_logs_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: equipment_inspection_logs equipment_inspection_logs_schedule_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.equipment_inspection_logs
    ADD CONSTRAINT equipment_inspection_logs_schedule_id_fkey FOREIGN KEY (schedule_id) REFERENCES public.equipment_maintenance_schedules(id) ON DELETE SET NULL;


--
-- Name: equipment_inspection_logs equipment_inspection_logs_ticket_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.equipment_inspection_logs
    ADD CONSTRAINT equipment_inspection_logs_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES public.equipment_repair_tickets(id) ON DELETE SET NULL;


--
-- Name: equipment_maintenance_schedules equipment_maintenance_schedules_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.equipment_maintenance_schedules
    ADD CONSTRAINT equipment_maintenance_schedules_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: equipment_maintenance_schedules equipment_maintenance_schedules_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.equipment_maintenance_schedules
    ADD CONSTRAINT equipment_maintenance_schedules_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: equipment_repair_tickets equipment_repair_tickets_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.equipment_repair_tickets
    ADD CONSTRAINT equipment_repair_tickets_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: equipment_repair_tickets equipment_repair_tickets_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.equipment_repair_tickets
    ADD CONSTRAINT equipment_repair_tickets_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: equipment_telemetry_events equipment_telemetry_events_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.equipment_telemetry_events
    ADD CONSTRAINT equipment_telemetry_events_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: equipment_telemetry_events equipment_telemetry_events_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.equipment_telemetry_events
    ADD CONSTRAINT equipment_telemetry_events_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: inventory_batch_inputs inventory_batch_inputs_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_batch_inputs
    ADD CONSTRAINT inventory_batch_inputs_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.inventory_batches(id) ON DELETE CASCADE;


--
-- Name: inventory_batch_inputs inventory_batch_inputs_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_batch_inputs
    ADD CONSTRAINT inventory_batch_inputs_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.inventory_items(id) ON DELETE RESTRICT;


--
-- Name: inventory_batch_inputs inventory_batch_inputs_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_batch_inputs
    ADD CONSTRAINT inventory_batch_inputs_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.inventory_lots(id) ON DELETE RESTRICT;


--
-- Name: inventory_batch_inputs inventory_batch_inputs_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_batch_inputs
    ADD CONSTRAINT inventory_batch_inputs_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: inventory_batches inventory_batches_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_batches
    ADD CONSTRAINT inventory_batches_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE SET NULL;


--
-- Name: inventory_batches inventory_batches_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_batches
    ADD CONSTRAINT inventory_batches_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id) ON DELETE CASCADE;


--
-- Name: inventory_batches inventory_batches_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_batches
    ADD CONSTRAINT inventory_batches_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: inventory_batches inventory_batches_output_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_batches
    ADD CONSTRAINT inventory_batches_output_item_id_fkey FOREIGN KEY (output_item_id) REFERENCES public.inventory_items(id) ON DELETE RESTRICT;


--
-- Name: inventory_batches inventory_batches_output_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_batches
    ADD CONSTRAINT inventory_batches_output_lot_id_fkey FOREIGN KEY (output_lot_id) REFERENCES public.inventory_lots(id) ON DELETE SET NULL;


--
-- Name: inventory_cost_adjustments inventory_cost_adjustments_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_cost_adjustments
    ADD CONSTRAINT inventory_cost_adjustments_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.inventory_items(id) ON DELETE CASCADE;


--
-- Name: inventory_cost_adjustments inventory_cost_adjustments_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_cost_adjustments
    ADD CONSTRAINT inventory_cost_adjustments_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id) ON DELETE SET NULL;


--
-- Name: inventory_cost_adjustments inventory_cost_adjustments_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_cost_adjustments
    ADD CONSTRAINT inventory_cost_adjustments_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.inventory_lots(id) ON DELETE SET NULL;


--
-- Name: inventory_cost_adjustments inventory_cost_adjustments_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_cost_adjustments
    ADD CONSTRAINT inventory_cost_adjustments_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: inventory_cost_layer_consumptions inventory_cost_layer_consumptions_layer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_cost_layer_consumptions
    ADD CONSTRAINT inventory_cost_layer_consumptions_layer_id_fkey FOREIGN KEY (layer_id) REFERENCES public.inventory_cost_layers(id) ON DELETE CASCADE;


--
-- Name: inventory_cost_layer_consumptions inventory_cost_layer_consumptions_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_cost_layer_consumptions
    ADD CONSTRAINT inventory_cost_layer_consumptions_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id) ON DELETE CASCADE;


--
-- Name: inventory_cost_layer_consumptions inventory_cost_layer_consumptions_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_cost_layer_consumptions
    ADD CONSTRAINT inventory_cost_layer_consumptions_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: inventory_cost_layer_consumptions inventory_cost_layer_consumptions_movement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_cost_layer_consumptions
    ADD CONSTRAINT inventory_cost_layer_consumptions_movement_id_fkey FOREIGN KEY (movement_id) REFERENCES public.inventory_movements(id) ON DELETE SET NULL;


--
-- Name: inventory_cost_layers inventory_cost_layers_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_cost_layers
    ADD CONSTRAINT inventory_cost_layers_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: inventory_cost_layers inventory_cost_layers_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_cost_layers
    ADD CONSTRAINT inventory_cost_layers_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.inventory_items(id) ON DELETE CASCADE;


--
-- Name: inventory_cost_layers inventory_cost_layers_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_cost_layers
    ADD CONSTRAINT inventory_cost_layers_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id) ON DELETE CASCADE;


--
-- Name: inventory_cost_layers inventory_cost_layers_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_cost_layers
    ADD CONSTRAINT inventory_cost_layers_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.inventory_lots(id) ON DELETE SET NULL;


--
-- Name: inventory_cost_layers inventory_cost_layers_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_cost_layers
    ADD CONSTRAINT inventory_cost_layers_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: inventory_cost_layers inventory_cost_layers_source_movement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_cost_layers
    ADD CONSTRAINT inventory_cost_layers_source_movement_id_fkey FOREIGN KEY (source_movement_id) REFERENCES public.inventory_movements(id) ON DELETE SET NULL;


--
-- Name: inventory_count_lines inventory_count_lines_count_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_count_lines
    ADD CONSTRAINT inventory_count_lines_count_id_fkey FOREIGN KEY (count_id) REFERENCES public.inventory_counts(id) ON DELETE CASCADE;


--
-- Name: inventory_count_lines inventory_count_lines_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_count_lines
    ADD CONSTRAINT inventory_count_lines_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.inventory_items(id) ON DELETE RESTRICT;


--
-- Name: inventory_count_lines inventory_count_lines_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_count_lines
    ADD CONSTRAINT inventory_count_lines_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.inventory_lots(id) ON DELETE SET NULL;


--
-- Name: inventory_count_lines inventory_count_lines_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_count_lines
    ADD CONSTRAINT inventory_count_lines_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: inventory_counts inventory_counts_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_counts
    ADD CONSTRAINT inventory_counts_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE SET NULL;


--
-- Name: inventory_counts inventory_counts_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_counts
    ADD CONSTRAINT inventory_counts_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id) ON DELETE CASCADE;


--
-- Name: inventory_counts inventory_counts_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_counts
    ADD CONSTRAINT inventory_counts_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: inventory_items inventory_items_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_items
    ADD CONSTRAINT inventory_items_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: inventory_locations inventory_locations_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_locations
    ADD CONSTRAINT inventory_locations_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: inventory_locations inventory_locations_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_locations
    ADD CONSTRAINT inventory_locations_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: inventory_lots inventory_lots_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_lots
    ADD CONSTRAINT inventory_lots_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: inventory_lots inventory_lots_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_lots
    ADD CONSTRAINT inventory_lots_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.inventory_items(id) ON DELETE CASCADE;


--
-- Name: inventory_lots inventory_lots_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_lots
    ADD CONSTRAINT inventory_lots_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id) ON DELETE CASCADE;


--
-- Name: inventory_lots inventory_lots_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_lots
    ADD CONSTRAINT inventory_lots_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: inventory_movements inventory_movements_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_movements
    ADD CONSTRAINT inventory_movements_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE SET NULL;


--
-- Name: inventory_movements inventory_movements_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_movements
    ADD CONSTRAINT inventory_movements_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.inventory_items(id) ON DELETE CASCADE;


--
-- Name: inventory_movements inventory_movements_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_movements
    ADD CONSTRAINT inventory_movements_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id) ON DELETE CASCADE;


--
-- Name: inventory_movements inventory_movements_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_movements
    ADD CONSTRAINT inventory_movements_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.inventory_lots(id) ON DELETE SET NULL;


--
-- Name: inventory_movements inventory_movements_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_movements
    ADD CONSTRAINT inventory_movements_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: inventory_movements inventory_movements_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_movements
    ADD CONSTRAINT inventory_movements_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE SET NULL;


--
-- Name: inventory_purchase_order_lines inventory_purchase_order_lines_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_purchase_order_lines
    ADD CONSTRAINT inventory_purchase_order_lines_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.inventory_items(id) ON DELETE RESTRICT;


--
-- Name: inventory_purchase_order_lines inventory_purchase_order_lines_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_purchase_order_lines
    ADD CONSTRAINT inventory_purchase_order_lines_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: inventory_purchase_order_lines inventory_purchase_order_lines_purchase_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_purchase_order_lines
    ADD CONSTRAINT inventory_purchase_order_lines_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES public.inventory_purchase_orders(id) ON DELETE CASCADE;


--
-- Name: inventory_purchase_orders inventory_purchase_orders_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_purchase_orders
    ADD CONSTRAINT inventory_purchase_orders_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE SET NULL;


--
-- Name: inventory_purchase_orders inventory_purchase_orders_destination_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_purchase_orders
    ADD CONSTRAINT inventory_purchase_orders_destination_location_id_fkey FOREIGN KEY (destination_location_id) REFERENCES public.inventory_locations(id) ON DELETE RESTRICT;


--
-- Name: inventory_purchase_orders inventory_purchase_orders_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_purchase_orders
    ADD CONSTRAINT inventory_purchase_orders_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: inventory_purchase_orders inventory_purchase_orders_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_purchase_orders
    ADD CONSTRAINT inventory_purchase_orders_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.inventory_suppliers(id) ON DELETE RESTRICT;


--
-- Name: inventory_purchase_receipt_lines inventory_purchase_receipt_lines_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_purchase_receipt_lines
    ADD CONSTRAINT inventory_purchase_receipt_lines_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.inventory_lots(id) ON DELETE SET NULL;


--
-- Name: inventory_purchase_receipt_lines inventory_purchase_receipt_lines_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_purchase_receipt_lines
    ADD CONSTRAINT inventory_purchase_receipt_lines_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: inventory_purchase_receipt_lines inventory_purchase_receipt_lines_po_line_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_purchase_receipt_lines
    ADD CONSTRAINT inventory_purchase_receipt_lines_po_line_id_fkey FOREIGN KEY (po_line_id) REFERENCES public.inventory_purchase_order_lines(id) ON DELETE CASCADE;


--
-- Name: inventory_purchase_receipt_lines inventory_purchase_receipt_lines_receipt_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_purchase_receipt_lines
    ADD CONSTRAINT inventory_purchase_receipt_lines_receipt_id_fkey FOREIGN KEY (receipt_id) REFERENCES public.inventory_purchase_receipts(id) ON DELETE CASCADE;


--
-- Name: inventory_purchase_receipts inventory_purchase_receipts_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_purchase_receipts
    ADD CONSTRAINT inventory_purchase_receipts_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: inventory_purchase_receipts inventory_purchase_receipts_purchase_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_purchase_receipts
    ADD CONSTRAINT inventory_purchase_receipts_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES public.inventory_purchase_orders(id) ON DELETE CASCADE;


--
-- Name: inventory_supplier_price_history inventory_supplier_price_history_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_supplier_price_history
    ADD CONSTRAINT inventory_supplier_price_history_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.inventory_items(id) ON DELETE CASCADE;


--
-- Name: inventory_supplier_price_history inventory_supplier_price_history_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_supplier_price_history
    ADD CONSTRAINT inventory_supplier_price_history_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: inventory_supplier_price_history inventory_supplier_price_history_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_supplier_price_history
    ADD CONSTRAINT inventory_supplier_price_history_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.inventory_suppliers(id) ON DELETE CASCADE;


--
-- Name: inventory_suppliers inventory_suppliers_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_suppliers
    ADD CONSTRAINT inventory_suppliers_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: inventory_transfer_lines inventory_transfer_lines_destination_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfer_lines
    ADD CONSTRAINT inventory_transfer_lines_destination_lot_id_fkey FOREIGN KEY (destination_lot_id) REFERENCES public.inventory_lots(id) ON DELETE SET NULL;


--
-- Name: inventory_transfer_lines inventory_transfer_lines_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfer_lines
    ADD CONSTRAINT inventory_transfer_lines_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.inventory_items(id) ON DELETE RESTRICT;


--
-- Name: inventory_transfer_lines inventory_transfer_lines_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfer_lines
    ADD CONSTRAINT inventory_transfer_lines_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: inventory_transfer_lines inventory_transfer_lines_source_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfer_lines
    ADD CONSTRAINT inventory_transfer_lines_source_lot_id_fkey FOREIGN KEY (source_lot_id) REFERENCES public.inventory_lots(id) ON DELETE RESTRICT;


--
-- Name: inventory_transfer_lines inventory_transfer_lines_transfer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfer_lines
    ADD CONSTRAINT inventory_transfer_lines_transfer_id_fkey FOREIGN KEY (transfer_id) REFERENCES public.inventory_transfers(id) ON DELETE CASCADE;


--
-- Name: inventory_transfers inventory_transfers_destination_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfers
    ADD CONSTRAINT inventory_transfers_destination_branch_id_fkey FOREIGN KEY (destination_branch_id) REFERENCES public.pickup_locations(id) ON DELETE SET NULL;


--
-- Name: inventory_transfers inventory_transfers_destination_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfers
    ADD CONSTRAINT inventory_transfers_destination_location_id_fkey FOREIGN KEY (destination_location_id) REFERENCES public.inventory_locations(id) ON DELETE RESTRICT;


--
-- Name: inventory_transfers inventory_transfers_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfers
    ADD CONSTRAINT inventory_transfers_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: inventory_transfers inventory_transfers_source_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfers
    ADD CONSTRAINT inventory_transfers_source_branch_id_fkey FOREIGN KEY (source_branch_id) REFERENCES public.pickup_locations(id) ON DELETE SET NULL;


--
-- Name: inventory_transfers inventory_transfers_source_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfers
    ADD CONSTRAINT inventory_transfers_source_location_id_fkey FOREIGN KEY (source_location_id) REFERENCES public.inventory_locations(id) ON DELETE RESTRICT;


--
-- Name: inventory_waste_records inventory_waste_records_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_waste_records
    ADD CONSTRAINT inventory_waste_records_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.inventory_batches(id) ON DELETE SET NULL;


--
-- Name: inventory_waste_records inventory_waste_records_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_waste_records
    ADD CONSTRAINT inventory_waste_records_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE SET NULL;


--
-- Name: inventory_waste_records inventory_waste_records_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_waste_records
    ADD CONSTRAINT inventory_waste_records_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.inventory_items(id) ON DELETE RESTRICT;


--
-- Name: inventory_waste_records inventory_waste_records_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_waste_records
    ADD CONSTRAINT inventory_waste_records_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id) ON DELETE CASCADE;


--
-- Name: inventory_waste_records inventory_waste_records_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_waste_records
    ADD CONSTRAINT inventory_waste_records_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.inventory_lots(id) ON DELETE SET NULL;


--
-- Name: inventory_waste_records inventory_waste_records_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_waste_records
    ADD CONSTRAINT inventory_waste_records_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: inventory_waste_records inventory_waste_records_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_waste_records
    ADD CONSTRAINT inventory_waste_records_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE SET NULL;


--
-- Name: kds_order_item_tickets kds_order_item_tickets_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kds_order_item_tickets
    ADD CONSTRAINT kds_order_item_tickets_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE SET NULL;


--
-- Name: kds_order_item_tickets kds_order_item_tickets_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kds_order_item_tickets
    ADD CONSTRAINT kds_order_item_tickets_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: kds_order_item_tickets kds_order_item_tickets_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kds_order_item_tickets
    ADD CONSTRAINT kds_order_item_tickets_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: kds_order_item_tickets kds_order_item_tickets_order_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kds_order_item_tickets
    ADD CONSTRAINT kds_order_item_tickets_order_item_id_fkey FOREIGN KEY (order_item_id) REFERENCES public.order_items(id) ON DELETE CASCADE;


--
-- Name: loyalty_ledger_entries loyalty_ledger_entries_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.loyalty_ledger_entries
    ADD CONSTRAINT loyalty_ledger_entries_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE SET NULL;


--
-- Name: loyalty_ledger_entries loyalty_ledger_entries_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.loyalty_ledger_entries
    ADD CONSTRAINT loyalty_ledger_entries_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE CASCADE;


--
-- Name: loyalty_ledger_entries loyalty_ledger_entries_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.loyalty_ledger_entries
    ADD CONSTRAINT loyalty_ledger_entries_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: loyalty_ledger_entries loyalty_ledger_entries_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.loyalty_ledger_entries
    ADD CONSTRAINT loyalty_ledger_entries_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE SET NULL;


--
-- Name: loyalty_ledger_entries loyalty_ledger_entries_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.loyalty_ledger_entries
    ADD CONSTRAINT loyalty_ledger_entries_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.payments(id) ON DELETE SET NULL;


--
-- Name: loyalty_program_configs loyalty_program_configs_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.loyalty_program_configs
    ADD CONSTRAINT loyalty_program_configs_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: loyalty_tiers loyalty_tiers_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.loyalty_tiers
    ADD CONSTRAINT loyalty_tiers_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: media_assets media_assets_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_assets
    ADD CONSTRAINT media_assets_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: membership_branch_scopes membership_branch_scopes_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.membership_branch_scopes
    ADD CONSTRAINT membership_branch_scopes_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: membership_branch_scopes membership_branch_scopes_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.membership_branch_scopes
    ADD CONSTRAINT membership_branch_scopes_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.merchant_memberships(id) ON DELETE CASCADE;


--
-- Name: menu_discount_redemptions menu_discount_redemptions_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.menu_discount_redemptions
    ADD CONSTRAINT menu_discount_redemptions_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE SET NULL;


--
-- Name: menu_discount_redemptions menu_discount_redemptions_discount_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.menu_discount_redemptions
    ADD CONSTRAINT menu_discount_redemptions_discount_id_fkey FOREIGN KEY (discount_id) REFERENCES public.menu_discounts(id) ON DELETE CASCADE;


--
-- Name: menu_discount_redemptions menu_discount_redemptions_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.menu_discount_redemptions
    ADD CONSTRAINT menu_discount_redemptions_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: menu_discount_redemptions menu_discount_redemptions_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.menu_discount_redemptions
    ADD CONSTRAINT menu_discount_redemptions_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: menu_discounts menu_discounts_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.menu_discounts
    ADD CONSTRAINT menu_discounts_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: merchant_applications merchant_applications_created_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_applications
    ADD CONSTRAINT merchant_applications_created_merchant_id_fkey FOREIGN KEY (created_merchant_id) REFERENCES public.merchants(id) ON DELETE SET NULL;


--
-- Name: merchant_applications merchant_applications_reviewed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_applications
    ADD CONSTRAINT merchant_applications_reviewed_by_user_id_fkey FOREIGN KEY (reviewed_by_user_id) REFERENCES public.auth_users(id) ON DELETE SET NULL;


--
-- Name: merchant_custom_domains merchant_custom_domains_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_custom_domains
    ADD CONSTRAINT merchant_custom_domains_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: merchant_customers merchant_customers_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_customers
    ADD CONSTRAINT merchant_customers_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE CASCADE;


--
-- Name: merchant_customers merchant_customers_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_customers
    ADD CONSTRAINT merchant_customers_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: merchant_delivery_defaults merchant_delivery_defaults_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_delivery_defaults
    ADD CONSTRAINT merchant_delivery_defaults_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: merchant_exchange_rates merchant_exchange_rates_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_exchange_rates
    ADD CONSTRAINT merchant_exchange_rates_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.auth_users(id) ON DELETE SET NULL;


--
-- Name: merchant_exchange_rates merchant_exchange_rates_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_exchange_rates
    ADD CONSTRAINT merchant_exchange_rates_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: merchant_inventory_policies merchant_inventory_policies_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_inventory_policies
    ADD CONSTRAINT merchant_inventory_policies_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: merchant_memberships merchant_memberships_auth_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_memberships
    ADD CONSTRAINT merchant_memberships_auth_user_id_fkey FOREIGN KEY (auth_user_id) REFERENCES public.auth_users(id) ON DELETE CASCADE;


--
-- Name: merchant_memberships merchant_memberships_invited_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_memberships
    ADD CONSTRAINT merchant_memberships_invited_by_user_id_fkey FOREIGN KEY (invited_by_user_id) REFERENCES public.auth_users(id) ON DELETE SET NULL;


--
-- Name: merchant_memberships merchant_memberships_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_memberships
    ADD CONSTRAINT merchant_memberships_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: merchant_memberships merchant_memberships_role_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_memberships
    ADD CONSTRAINT merchant_memberships_role_id_fkey FOREIGN KEY (role_id) REFERENCES public.merchant_roles(id) ON DELETE RESTRICT;


--
-- Name: merchant_memberships merchant_memberships_staff_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_memberships
    ADD CONSTRAINT merchant_memberships_staff_user_id_fkey FOREIGN KEY (staff_user_id) REFERENCES public.staff_users(id) ON DELETE SET NULL;


--
-- Name: merchant_pricing_policies merchant_pricing_policies_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_pricing_policies
    ADD CONSTRAINT merchant_pricing_policies_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: merchant_roles merchant_roles_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_roles
    ADD CONSTRAINT merchant_roles_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: merchant_subscriptions merchant_subscriptions_assigned_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_subscriptions
    ADD CONSTRAINT merchant_subscriptions_assigned_by_user_id_fkey FOREIGN KEY (assigned_by_user_id) REFERENCES public.auth_users(id) ON DELETE SET NULL;


--
-- Name: merchant_subscriptions merchant_subscriptions_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_subscriptions
    ADD CONSTRAINT merchant_subscriptions_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: merchant_subscriptions merchant_subscriptions_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.merchant_subscriptions
    ADD CONSTRAINT merchant_subscriptions_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.saas_plans(id) ON DELETE RESTRICT;


--
-- Name: notification_deliveries notification_deliveries_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_deliveries
    ADD CONSTRAINT notification_deliveries_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE SET NULL;


--
-- Name: notification_deliveries notification_deliveries_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_deliveries
    ADD CONSTRAINT notification_deliveries_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: notification_deliveries notification_deliveries_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_deliveries
    ADD CONSTRAINT notification_deliveries_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE SET NULL;


--
-- Name: option_groups option_groups_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.option_groups
    ADD CONSTRAINT option_groups_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: option_values option_values_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.option_values
    ADD CONSTRAINT option_values_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: option_values option_values_option_group_id_option_groups_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.option_values
    ADD CONSTRAINT option_values_option_group_id_option_groups_id_fk FOREIGN KEY (option_group_id) REFERENCES public.option_groups(id) ON DELETE CASCADE;


--
-- Name: order_exceptions order_exceptions_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_exceptions
    ADD CONSTRAINT order_exceptions_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE SET NULL;


--
-- Name: order_exceptions order_exceptions_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_exceptions
    ADD CONSTRAINT order_exceptions_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: order_exceptions order_exceptions_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_exceptions
    ADD CONSTRAINT order_exceptions_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: order_inventory_allocations order_inventory_allocations_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_inventory_allocations
    ADD CONSTRAINT order_inventory_allocations_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE SET NULL;


--
-- Name: order_inventory_allocations order_inventory_allocations_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_inventory_allocations
    ADD CONSTRAINT order_inventory_allocations_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.inventory_lots(id) ON DELETE SET NULL;


--
-- Name: order_inventory_allocations order_inventory_allocations_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_inventory_allocations
    ADD CONSTRAINT order_inventory_allocations_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: order_inventory_allocations order_inventory_allocations_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_inventory_allocations
    ADD CONSTRAINT order_inventory_allocations_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: order_inventory_allocations order_inventory_allocations_requirement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_inventory_allocations
    ADD CONSTRAINT order_inventory_allocations_requirement_id_fkey FOREIGN KEY (requirement_id) REFERENCES public.order_inventory_requirements(id) ON DELETE SET NULL;


--
-- Name: order_inventory_requirements order_inventory_requirements_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_inventory_requirements
    ADD CONSTRAINT order_inventory_requirements_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.inventory_items(id) ON DELETE SET NULL;


--
-- Name: order_inventory_requirements order_inventory_requirements_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_inventory_requirements
    ADD CONSTRAINT order_inventory_requirements_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: order_inventory_requirements order_inventory_requirements_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_inventory_requirements
    ADD CONSTRAINT order_inventory_requirements_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: order_inventory_requirements order_inventory_requirements_order_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_inventory_requirements
    ADD CONSTRAINT order_inventory_requirements_order_item_id_fkey FOREIGN KEY (order_item_id) REFERENCES public.order_items(id) ON DELETE SET NULL;


--
-- Name: order_inventory_requirements order_inventory_requirements_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_inventory_requirements
    ADD CONSTRAINT order_inventory_requirements_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE SET NULL;


--
-- Name: order_item_options order_item_options_option_value_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_item_options
    ADD CONSTRAINT order_item_options_option_value_id_fkey FOREIGN KEY (option_value_id) REFERENCES public.option_values(id) ON DELETE SET NULL;


--
-- Name: order_item_options order_item_options_order_item_id_order_items_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_item_options
    ADD CONSTRAINT order_item_options_order_item_id_order_items_id_fk FOREIGN KEY (order_item_id) REFERENCES public.order_items(id) ON DELETE CASCADE;


--
-- Name: order_items order_items_bundle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_bundle_id_fkey FOREIGN KEY (bundle_id) REFERENCES public.product_bundles(id) ON DELETE SET NULL;


--
-- Name: order_items order_items_order_id_orders_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_order_id_orders_id_fk FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: order_items order_items_product_id_products_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_product_id_products_id_fk FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE SET NULL;


--
-- Name: order_packaging_items order_packaging_items_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_packaging_items
    ADD CONSTRAINT order_packaging_items_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: order_packaging_items order_packaging_items_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_packaging_items
    ADD CONSTRAINT order_packaging_items_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: order_pickup_credentials order_pickup_credentials_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_pickup_credentials
    ADD CONSTRAINT order_pickup_credentials_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE SET NULL;


--
-- Name: order_pickup_credentials order_pickup_credentials_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_pickup_credentials
    ADD CONSTRAINT order_pickup_credentials_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: order_pickup_credentials order_pickup_credentials_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_pickup_credentials
    ADD CONSTRAINT order_pickup_credentials_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: order_receipts_invoices order_receipts_invoices_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_receipts_invoices
    ADD CONSTRAINT order_receipts_invoices_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: order_receipts_invoices order_receipts_invoices_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_receipts_invoices
    ADD CONSTRAINT order_receipts_invoices_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: order_refunds order_refunds_exception_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_refunds
    ADD CONSTRAINT order_refunds_exception_id_fkey FOREIGN KEY (exception_id) REFERENCES public.order_exceptions(id) ON DELETE SET NULL;


--
-- Name: order_refunds order_refunds_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_refunds
    ADD CONSTRAINT order_refunds_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: order_refunds order_refunds_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_refunds
    ADD CONSTRAINT order_refunds_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: order_refunds order_refunds_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_refunds
    ADD CONSTRAINT order_refunds_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.payments(id) ON DELETE SET NULL;


--
-- Name: order_status_events order_status_events_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_status_events
    ADD CONSTRAINT order_status_events_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: order_status_events order_status_events_order_id_orders_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_status_events
    ADD CONSTRAINT order_status_events_order_id_orders_id_fk FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: orders orders_customer_id_customers_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_customer_id_customers_id_fk FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE RESTRICT;


--
-- Name: orders orders_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: orders orders_pickup_location_id_pickup_locations_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_pickup_location_id_pickup_locations_id_fk FOREIGN KEY (pickup_location_id) REFERENCES public.pickup_locations(id) ON DELETE SET NULL;


--
-- Name: orders orders_verified_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_verified_by_user_id_fkey FOREIGN KEY (verified_by_user_id) REFERENCES public.auth_users(id) ON DELETE SET NULL;


--
-- Name: pass_plans pass_plans_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pass_plans
    ADD CONSTRAINT pass_plans_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: pass_redemptions pass_redemptions_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pass_redemptions
    ADD CONSTRAINT pass_redemptions_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE SET NULL;


--
-- Name: pass_redemptions pass_redemptions_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pass_redemptions
    ADD CONSTRAINT pass_redemptions_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE CASCADE;


--
-- Name: pass_redemptions pass_redemptions_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pass_redemptions
    ADD CONSTRAINT pass_redemptions_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: pass_redemptions pass_redemptions_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pass_redemptions
    ADD CONSTRAINT pass_redemptions_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: pass_redemptions pass_redemptions_pass_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pass_redemptions
    ADD CONSTRAINT pass_redemptions_pass_id_fkey FOREIGN KEY (pass_id) REFERENCES public.customer_passes(id) ON DELETE CASCADE;


--
-- Name: pass_refund_claims pass_refund_claims_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pass_refund_claims
    ADD CONSTRAINT pass_refund_claims_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: pass_refund_claims pass_refund_claims_pass_purchase_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pass_refund_claims
    ADD CONSTRAINT pass_refund_claims_pass_purchase_id_fkey FOREIGN KEY (pass_purchase_id) REFERENCES public.customer_pass_purchases(id) ON DELETE CASCADE;


--
-- Name: payment_settlement_claims payment_settlement_claims_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_settlement_claims
    ADD CONSTRAINT payment_settlement_claims_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: payment_settlement_claims payment_settlement_claims_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_settlement_claims
    ADD CONSTRAINT payment_settlement_claims_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE SET NULL;


--
-- Name: payment_settlement_claims payment_settlement_claims_pass_purchase_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_settlement_claims
    ADD CONSTRAINT payment_settlement_claims_pass_purchase_id_fkey FOREIGN KEY (pass_purchase_id) REFERENCES public.customer_pass_purchases(id) ON DELETE SET NULL;


--
-- Name: payment_settlement_claims payment_settlement_claims_payment_verification_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_settlement_claims
    ADD CONSTRAINT payment_settlement_claims_payment_verification_id_fkey FOREIGN KEY (payment_verification_id) REFERENCES public.payment_verifications(id) ON DELETE SET NULL;


--
-- Name: payment_verifications payment_verifications_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_verifications
    ADD CONSTRAINT payment_verifications_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.auth_users(id) ON DELETE SET NULL;


--
-- Name: payment_verifications payment_verifications_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_verifications
    ADD CONSTRAINT payment_verifications_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: payment_verifications payment_verifications_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_verifications
    ADD CONSTRAINT payment_verifications_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: payment_verifications payment_verifications_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_verifications
    ADD CONSTRAINT payment_verifications_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.payments(id) ON DELETE SET NULL;


--
-- Name: payments payments_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: payments payments_order_id_orders_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_order_id_orders_id_fk FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;


--
-- Name: payments payments_verified_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_verified_by_user_id_fkey FOREIGN KEY (verified_by_user_id) REFERENCES public.auth_users(id) ON DELETE SET NULL;


--
-- Name: pickup_locations pickup_locations_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pickup_locations
    ADD CONSTRAINT pickup_locations_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: platform_role_assignments platform_role_assignments_auth_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_role_assignments
    ADD CONSTRAINT platform_role_assignments_auth_user_id_fkey FOREIGN KEY (auth_user_id) REFERENCES public.auth_users(id) ON DELETE CASCADE;


--
-- Name: platform_role_assignments platform_role_assignments_granted_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_role_assignments
    ADD CONSTRAINT platform_role_assignments_granted_by_user_id_fkey FOREIGN KEY (granted_by_user_id) REFERENCES public.auth_users(id) ON DELETE SET NULL;


--
-- Name: pos_cash_movements pos_cash_movements_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_cash_movements
    ADD CONSTRAINT pos_cash_movements_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: pos_cash_movements pos_cash_movements_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_cash_movements
    ADD CONSTRAINT pos_cash_movements_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: pos_cash_movements pos_cash_movements_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_cash_movements
    ADD CONSTRAINT pos_cash_movements_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE SET NULL;


--
-- Name: pos_cash_movements pos_cash_movements_pass_purchase_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_cash_movements
    ADD CONSTRAINT pos_cash_movements_pass_purchase_id_fkey FOREIGN KEY (pass_purchase_id) REFERENCES public.customer_pass_purchases(id) ON DELETE SET NULL;


--
-- Name: pos_cash_movements pos_cash_movements_payment_verification_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_cash_movements
    ADD CONSTRAINT pos_cash_movements_payment_verification_id_fkey FOREIGN KEY (payment_verification_id) REFERENCES public.payment_verifications(id) ON DELETE SET NULL;


--
-- Name: pos_cash_movements pos_cash_movements_refund_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_cash_movements
    ADD CONSTRAINT pos_cash_movements_refund_id_fkey FOREIGN KEY (refund_id) REFERENCES public.order_refunds(id) ON DELETE SET NULL;


--
-- Name: pos_cash_movements pos_cash_movements_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_cash_movements
    ADD CONSTRAINT pos_cash_movements_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.pos_register_sessions(id) ON DELETE CASCADE;


--
-- Name: pos_register_sessions pos_register_sessions_approved_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_register_sessions
    ADD CONSTRAINT pos_register_sessions_approved_by_user_id_fkey FOREIGN KEY (approved_by_user_id) REFERENCES public.auth_users(id) ON DELETE SET NULL;


--
-- Name: pos_register_sessions pos_register_sessions_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_register_sessions
    ADD CONSTRAINT pos_register_sessions_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: pos_register_sessions pos_register_sessions_closed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_register_sessions
    ADD CONSTRAINT pos_register_sessions_closed_by_user_id_fkey FOREIGN KEY (closed_by_user_id) REFERENCES public.auth_users(id) ON DELETE SET NULL;


--
-- Name: pos_register_sessions pos_register_sessions_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_register_sessions
    ADD CONSTRAINT pos_register_sessions_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: pos_register_sessions pos_register_sessions_opened_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_register_sessions
    ADD CONSTRAINT pos_register_sessions_opened_by_user_id_fkey FOREIGN KEY (opened_by_user_id) REFERENCES public.auth_users(id) ON DELETE SET NULL;


--
-- Name: pricing_adjustment_approvals pricing_adjustment_approvals_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pricing_adjustment_approvals
    ADD CONSTRAINT pricing_adjustment_approvals_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: privacy_requests privacy_requests_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.privacy_requests
    ADD CONSTRAINT privacy_requests_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE CASCADE;


--
-- Name: privacy_requests privacy_requests_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.privacy_requests
    ADD CONSTRAINT privacy_requests_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: product_availability_restrictions product_availability_restrictions_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_availability_restrictions
    ADD CONSTRAINT product_availability_restrictions_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: product_availability_restrictions product_availability_restrictions_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_availability_restrictions
    ADD CONSTRAINT product_availability_restrictions_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: product_availability_restrictions product_availability_restrictions_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_availability_restrictions
    ADD CONSTRAINT product_availability_restrictions_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: product_bundle_slot_items product_bundle_slot_items_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_bundle_slot_items
    ADD CONSTRAINT product_bundle_slot_items_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: product_bundle_slot_items product_bundle_slot_items_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_bundle_slot_items
    ADD CONSTRAINT product_bundle_slot_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: product_bundle_slot_items product_bundle_slot_items_slot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_bundle_slot_items
    ADD CONSTRAINT product_bundle_slot_items_slot_id_fkey FOREIGN KEY (slot_id) REFERENCES public.product_bundle_slots(id) ON DELETE CASCADE;


--
-- Name: product_bundle_slots product_bundle_slots_bundle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_bundle_slots
    ADD CONSTRAINT product_bundle_slots_bundle_id_fkey FOREIGN KEY (bundle_id) REFERENCES public.product_bundles(id) ON DELETE CASCADE;


--
-- Name: product_bundle_slots product_bundle_slots_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_bundle_slots
    ADD CONSTRAINT product_bundle_slots_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: product_bundles product_bundles_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_bundles
    ADD CONSTRAINT product_bundles_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: product_option_groups product_option_groups_default_option_value_id_option_values_id_; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_option_groups
    ADD CONSTRAINT product_option_groups_default_option_value_id_option_values_id_ FOREIGN KEY (default_option_value_id) REFERENCES public.option_values(id) ON DELETE SET NULL;


--
-- Name: product_option_groups product_option_groups_option_group_id_option_groups_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_option_groups
    ADD CONSTRAINT product_option_groups_option_group_id_option_groups_id_fk FOREIGN KEY (option_group_id) REFERENCES public.option_groups(id) ON DELETE CASCADE;


--
-- Name: product_option_groups product_option_groups_product_id_products_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_option_groups
    ADD CONSTRAINT product_option_groups_product_id_products_id_fk FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: product_recipe_items product_recipe_items_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_recipe_items
    ADD CONSTRAINT product_recipe_items_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: product_recipe_items product_recipe_items_option_value_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_recipe_items
    ADD CONSTRAINT product_recipe_items_option_value_id_fkey FOREIGN KEY (option_value_id) REFERENCES public.option_values(id) ON DELETE CASCADE;


--
-- Name: product_recipe_items product_recipe_items_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_recipe_items
    ADD CONSTRAINT product_recipe_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: products products_category_id_categories_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_category_id_categories_id_fk FOREIGN KEY (category_id) REFERENCES public.categories(id) ON DELETE RESTRICT;


--
-- Name: products products_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: promo_banners promo_banners_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promo_banners
    ADD CONSTRAINT promo_banners_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: scheduled_price_changes scheduled_price_changes_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scheduled_price_changes
    ADD CONSTRAINT scheduled_price_changes_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: scheduled_price_changes scheduled_price_changes_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scheduled_price_changes
    ADD CONSTRAINT scheduled_price_changes_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: scheduled_price_changes scheduled_price_changes_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scheduled_price_changes
    ADD CONSTRAINT scheduled_price_changes_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: sessions sessions_customer_id_customers_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_customer_id_customers_id_fk FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE CASCADE;


--
-- Name: sessions sessions_staff_user_id_staff_users_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_staff_user_id_staff_users_id_fk FOREIGN KEY (staff_user_id) REFERENCES public.staff_users(id) ON DELETE CASCADE;


--
-- Name: staff_goals staff_goals_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_goals
    ADD CONSTRAINT staff_goals_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.merchant_memberships(id) ON DELETE CASCADE;


--
-- Name: staff_goals staff_goals_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_goals
    ADD CONSTRAINT staff_goals_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: staff_kiosk_credentials staff_kiosk_credentials_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_kiosk_credentials
    ADD CONSTRAINT staff_kiosk_credentials_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.merchant_memberships(id) ON DELETE CASCADE;


--
-- Name: staff_kiosk_credentials staff_kiosk_credentials_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_kiosk_credentials
    ADD CONSTRAINT staff_kiosk_credentials_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: staff_kiosk_terminals staff_kiosk_terminals_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_kiosk_terminals
    ADD CONSTRAINT staff_kiosk_terminals_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: staff_kiosk_terminals staff_kiosk_terminals_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_kiosk_terminals
    ADD CONSTRAINT staff_kiosk_terminals_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: staff_leave_requests staff_leave_requests_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_leave_requests
    ADD CONSTRAINT staff_leave_requests_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: staff_leave_requests staff_leave_requests_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_leave_requests
    ADD CONSTRAINT staff_leave_requests_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.merchant_memberships(id) ON DELETE CASCADE;


--
-- Name: staff_leave_requests staff_leave_requests_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_leave_requests
    ADD CONSTRAINT staff_leave_requests_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: staff_operational_alerts staff_operational_alerts_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_operational_alerts
    ADD CONSTRAINT staff_operational_alerts_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: staff_operational_alerts staff_operational_alerts_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_operational_alerts
    ADD CONSTRAINT staff_operational_alerts_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: staff_operational_alerts staff_operational_alerts_notification_delivery_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_operational_alerts
    ADD CONSTRAINT staff_operational_alerts_notification_delivery_id_fkey FOREIGN KEY (notification_delivery_id) REFERENCES public.notification_deliveries(id) ON DELETE SET NULL;


--
-- Name: staff_operational_alerts staff_operational_alerts_recipient_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_operational_alerts
    ADD CONSTRAINT staff_operational_alerts_recipient_membership_id_fkey FOREIGN KEY (recipient_membership_id) REFERENCES public.merchant_memberships(id) ON DELETE CASCADE;


--
-- Name: staff_ops_policy_configs staff_ops_policy_configs_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_ops_policy_configs
    ADD CONSTRAINT staff_ops_policy_configs_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: staff_performance_reviews staff_performance_reviews_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_performance_reviews
    ADD CONSTRAINT staff_performance_reviews_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE SET NULL;


--
-- Name: staff_performance_reviews staff_performance_reviews_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_performance_reviews
    ADD CONSTRAINT staff_performance_reviews_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.merchant_memberships(id) ON DELETE CASCADE;


--
-- Name: staff_performance_reviews staff_performance_reviews_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_performance_reviews
    ADD CONSTRAINT staff_performance_reviews_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: staff_private_media_files staff_private_media_files_asset_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_private_media_files
    ADD CONSTRAINT staff_private_media_files_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES public.media_assets(id) ON DELETE CASCADE;


--
-- Name: staff_private_media_files staff_private_media_files_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_private_media_files
    ADD CONSTRAINT staff_private_media_files_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: staff_private_media_files staff_private_media_files_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_private_media_files
    ADD CONSTRAINT staff_private_media_files_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: staff_shift_swap_requests staff_shift_swap_requests_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_shift_swap_requests
    ADD CONSTRAINT staff_shift_swap_requests_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: staff_shift_swap_requests staff_shift_swap_requests_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_shift_swap_requests
    ADD CONSTRAINT staff_shift_swap_requests_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: staff_shift_swap_requests staff_shift_swap_requests_requester_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_shift_swap_requests
    ADD CONSTRAINT staff_shift_swap_requests_requester_membership_id_fkey FOREIGN KEY (requester_membership_id) REFERENCES public.merchant_memberships(id) ON DELETE CASCADE;


--
-- Name: staff_shift_swap_requests staff_shift_swap_requests_shift_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_shift_swap_requests
    ADD CONSTRAINT staff_shift_swap_requests_shift_id_fkey FOREIGN KEY (shift_id) REFERENCES public.staff_shifts(id) ON DELETE CASCADE;


--
-- Name: staff_shift_swap_requests staff_shift_swap_requests_target_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_shift_swap_requests
    ADD CONSTRAINT staff_shift_swap_requests_target_membership_id_fkey FOREIGN KEY (target_membership_id) REFERENCES public.merchant_memberships(id) ON DELETE SET NULL;


--
-- Name: staff_shifts staff_shifts_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_shifts
    ADD CONSTRAINT staff_shifts_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: staff_shifts staff_shifts_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_shifts
    ADD CONSTRAINT staff_shifts_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.merchant_memberships(id) ON DELETE CASCADE;


--
-- Name: staff_shifts staff_shifts_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_shifts
    ADD CONSTRAINT staff_shifts_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: staff_skills staff_skills_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_skills
    ADD CONSTRAINT staff_skills_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.merchant_memberships(id) ON DELETE CASCADE;


--
-- Name: staff_skills staff_skills_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_skills
    ADD CONSTRAINT staff_skills_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: staff_time_entries staff_time_entries_assigned_timesheet_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_time_entries
    ADD CONSTRAINT staff_time_entries_assigned_timesheet_id_fkey FOREIGN KEY (assigned_timesheet_id) REFERENCES public.staff_timesheets(id) ON DELETE SET NULL;


--
-- Name: staff_time_entries staff_time_entries_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_time_entries
    ADD CONSTRAINT staff_time_entries_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: staff_time_entries staff_time_entries_linked_register_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_time_entries
    ADD CONSTRAINT staff_time_entries_linked_register_session_id_fkey FOREIGN KEY (linked_register_session_id) REFERENCES public.pos_register_sessions(id) ON DELETE SET NULL;


--
-- Name: staff_time_entries staff_time_entries_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_time_entries
    ADD CONSTRAINT staff_time_entries_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.merchant_memberships(id) ON DELETE CASCADE;


--
-- Name: staff_time_entries staff_time_entries_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_time_entries
    ADD CONSTRAINT staff_time_entries_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: staff_time_entries staff_time_entries_shift_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_time_entries
    ADD CONSTRAINT staff_time_entries_shift_id_fkey FOREIGN KEY (shift_id) REFERENCES public.staff_shifts(id) ON DELETE SET NULL;


--
-- Name: staff_time_entry_corrections staff_time_entry_corrections_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_time_entry_corrections
    ADD CONSTRAINT staff_time_entry_corrections_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: staff_time_entry_corrections staff_time_entry_corrections_time_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_time_entry_corrections
    ADD CONSTRAINT staff_time_entry_corrections_time_entry_id_fkey FOREIGN KEY (time_entry_id) REFERENCES public.staff_time_entries(id) ON DELETE CASCADE;


--
-- Name: staff_time_punches staff_time_punches_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_time_punches
    ADD CONSTRAINT staff_time_punches_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: staff_time_punches staff_time_punches_kiosk_terminal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_time_punches
    ADD CONSTRAINT staff_time_punches_kiosk_terminal_id_fkey FOREIGN KEY (kiosk_terminal_id) REFERENCES public.staff_kiosk_terminals(id) ON DELETE SET NULL;


--
-- Name: staff_time_punches staff_time_punches_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_time_punches
    ADD CONSTRAINT staff_time_punches_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.merchant_memberships(id) ON DELETE CASCADE;


--
-- Name: staff_time_punches staff_time_punches_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_time_punches
    ADD CONSTRAINT staff_time_punches_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: staff_time_punches staff_time_punches_time_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_time_punches
    ADD CONSTRAINT staff_time_punches_time_entry_id_fkey FOREIGN KEY (time_entry_id) REFERENCES public.staff_time_entries(id) ON DELETE CASCADE;


--
-- Name: staff_timesheet_export_items staff_timesheet_export_items_export_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_timesheet_export_items
    ADD CONSTRAINT staff_timesheet_export_items_export_id_fkey FOREIGN KEY (export_id) REFERENCES public.staff_timesheet_exports(id) ON DELETE CASCADE;


--
-- Name: staff_timesheet_export_items staff_timesheet_export_items_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_timesheet_export_items
    ADD CONSTRAINT staff_timesheet_export_items_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.merchant_memberships(id) ON DELETE CASCADE;


--
-- Name: staff_timesheet_export_items staff_timesheet_export_items_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_timesheet_export_items
    ADD CONSTRAINT staff_timesheet_export_items_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: staff_timesheet_export_items staff_timesheet_export_items_timesheet_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_timesheet_export_items
    ADD CONSTRAINT staff_timesheet_export_items_timesheet_id_fkey FOREIGN KEY (timesheet_id) REFERENCES public.staff_timesheets(id) ON DELETE CASCADE;


--
-- Name: staff_timesheet_exports staff_timesheet_exports_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_timesheet_exports
    ADD CONSTRAINT staff_timesheet_exports_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE SET NULL;


--
-- Name: staff_timesheet_exports staff_timesheet_exports_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_timesheet_exports
    ADD CONSTRAINT staff_timesheet_exports_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: staff_timesheets staff_timesheets_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_timesheets
    ADD CONSTRAINT staff_timesheets_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: staff_timesheets staff_timesheets_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_timesheets
    ADD CONSTRAINT staff_timesheets_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.merchant_memberships(id) ON DELETE CASCADE;


--
-- Name: staff_timesheets staff_timesheets_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_timesheets
    ADD CONSTRAINT staff_timesheets_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: staff_training_assignments staff_training_assignments_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_training_assignments
    ADD CONSTRAINT staff_training_assignments_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE SET NULL;


--
-- Name: staff_training_assignments staff_training_assignments_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_training_assignments
    ADD CONSTRAINT staff_training_assignments_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.merchant_memberships(id) ON DELETE CASCADE;


--
-- Name: staff_training_assignments staff_training_assignments_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_training_assignments
    ADD CONSTRAINT staff_training_assignments_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: staff_training_assignments staff_training_assignments_module_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_training_assignments
    ADD CONSTRAINT staff_training_assignments_module_id_fkey FOREIGN KEY (module_id) REFERENCES public.training_modules(id) ON DELETE RESTRICT;


--
-- Name: store_settings store_settings_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.store_settings
    ADD CONSTRAINT store_settings_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: storefront_collections storefront_collections_hero_media_asset_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.storefront_collections
    ADD CONSTRAINT storefront_collections_hero_media_asset_id_fkey FOREIGN KEY (hero_media_asset_id) REFERENCES public.media_assets(id) ON DELETE SET NULL;


--
-- Name: storefront_collections storefront_collections_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.storefront_collections
    ADD CONSTRAINT storefront_collections_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: storefront_pages storefront_pages_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.storefront_pages
    ADD CONSTRAINT storefront_pages_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: storefront_redirects storefront_redirects_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.storefront_redirects
    ADD CONSTRAINT storefront_redirects_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: tax_categories tax_categories_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tax_categories
    ADD CONSTRAINT tax_categories_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: telegram_login_tokens telegram_login_tokens_customer_id_customers_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.telegram_login_tokens
    ADD CONSTRAINT telegram_login_tokens_customer_id_customers_id_fk FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE CASCADE;


--
-- Name: tip_adjustments tip_adjustments_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tip_adjustments
    ADD CONSTRAINT tip_adjustments_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.merchant_memberships(id) ON DELETE CASCADE;


--
-- Name: tip_adjustments tip_adjustments_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tip_adjustments
    ADD CONSTRAINT tip_adjustments_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: tip_adjustments tip_adjustments_pool_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tip_adjustments
    ADD CONSTRAINT tip_adjustments_pool_id_fkey FOREIGN KEY (pool_id) REFERENCES public.tip_pools(id) ON DELETE CASCADE;


--
-- Name: tip_pool_allocations tip_pool_allocations_assigned_timesheet_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tip_pool_allocations
    ADD CONSTRAINT tip_pool_allocations_assigned_timesheet_id_fkey FOREIGN KEY (assigned_timesheet_id) REFERENCES public.staff_timesheets(id) ON DELETE SET NULL;


--
-- Name: tip_pool_allocations tip_pool_allocations_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tip_pool_allocations
    ADD CONSTRAINT tip_pool_allocations_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.merchant_memberships(id) ON DELETE CASCADE;


--
-- Name: tip_pool_allocations tip_pool_allocations_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tip_pool_allocations
    ADD CONSTRAINT tip_pool_allocations_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: tip_pool_allocations tip_pool_allocations_pool_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tip_pool_allocations
    ADD CONSTRAINT tip_pool_allocations_pool_id_fkey FOREIGN KEY (pool_id) REFERENCES public.tip_pools(id) ON DELETE CASCADE;


--
-- Name: tip_pool_source_orders tip_pool_source_orders_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tip_pool_source_orders
    ADD CONSTRAINT tip_pool_source_orders_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE SET NULL;


--
-- Name: tip_pool_source_orders tip_pool_source_orders_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tip_pool_source_orders
    ADD CONSTRAINT tip_pool_source_orders_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: tip_pool_source_orders tip_pool_source_orders_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tip_pool_source_orders
    ADD CONSTRAINT tip_pool_source_orders_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: tip_pool_source_orders tip_pool_source_orders_pool_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tip_pool_source_orders
    ADD CONSTRAINT tip_pool_source_orders_pool_id_fkey FOREIGN KEY (pool_id) REFERENCES public.tip_pools(id) ON DELETE CASCADE;


--
-- Name: tip_pools tip_pools_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tip_pools
    ADD CONSTRAINT tip_pools_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.pickup_locations(id) ON DELETE CASCADE;


--
-- Name: tip_pools tip_pools_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tip_pools
    ADD CONSTRAINT tip_pools_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: training_modules training_modules_merchant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.training_modules
    ADD CONSTRAINT training_modules_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES public.merchants(id) ON DELETE CASCADE;


--
-- Name: user_mfa_configs user_mfa_configs_auth_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_mfa_configs
    ADD CONSTRAINT user_mfa_configs_auth_user_id_fkey FOREIGN KEY (auth_user_id) REFERENCES public.auth_users(id) ON DELETE CASCADE;


--
-- Name: account_link_tokens; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.account_link_tokens ENABLE ROW LEVEL SECURITY;

--
-- Name: account_link_tokens app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.account_link_tokens USING (true) WITH CHECK (true);


--
-- Name: audit_logs app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.audit_logs USING (true) WITH CHECK (true);


--
-- Name: auth_accounts app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.auth_accounts USING (true) WITH CHECK (true);


--
-- Name: auth_identities app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.auth_identities USING (true) WITH CHECK (true);


--
-- Name: auth_rate_limits app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.auth_rate_limits USING (true) WITH CHECK (true);


--
-- Name: auth_sessions app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.auth_sessions USING (true) WITH CHECK (true);


--
-- Name: auth_users app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.auth_users USING (true) WITH CHECK (true);


--
-- Name: auth_verifications app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.auth_verifications USING (true) WITH CHECK (true);


--
-- Name: cart_item_options app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.cart_item_options USING (true) WITH CHECK (true);


--
-- Name: cart_items app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.cart_items USING (true) WITH CHECK (true);


--
-- Name: customers app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.customers USING (true) WITH CHECK (true);


--
-- Name: cutluy_webhook_events app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.cutluy_webhook_events USING (true) WITH CHECK (true);


--
-- Name: email_otp_tokens app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.email_otp_tokens USING (true) WITH CHECK (true);


--
-- Name: membership_branch_scopes app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.membership_branch_scopes USING (true) WITH CHECK (true);


--
-- Name: merchant_applications app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.merchant_applications USING (true) WITH CHECK (true);


--
-- Name: merchants app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.merchants USING (true) WITH CHECK (true);


--
-- Name: order_item_options app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.order_item_options USING (true) WITH CHECK (true);


--
-- Name: order_items app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.order_items USING (true) WITH CHECK (true);


--
-- Name: platform_role_assignments app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.platform_role_assignments USING (true) WITH CHECK (true);


--
-- Name: product_option_groups app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.product_option_groups USING (true) WITH CHECK (true);


--
-- Name: saas_plans app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.saas_plans USING (true) WITH CHECK (true);


--
-- Name: sessions app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.sessions USING (true) WITH CHECK (true);


--
-- Name: staff_users app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.staff_users USING (true) WITH CHECK (true);


--
-- Name: stripe_webhook_events app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.stripe_webhook_events USING (true) WITH CHECK (true);


--
-- Name: telegram_login_tokens app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.telegram_login_tokens USING (true) WITH CHECK (true);


--
-- Name: user_mfa_configs app_access_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY app_access_policy ON public.user_mfa_configs USING (true) WITH CHECK (true);


--
-- Name: audit_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: auth_accounts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.auth_accounts ENABLE ROW LEVEL SECURITY;

--
-- Name: auth_identities; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.auth_identities ENABLE ROW LEVEL SECURITY;

--
-- Name: auth_rate_limits; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.auth_rate_limits ENABLE ROW LEVEL SECURITY;

--
-- Name: auth_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.auth_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: auth_users; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.auth_users ENABLE ROW LEVEL SECURITY;

--
-- Name: auth_verifications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.auth_verifications ENABLE ROW LEVEL SECURITY;

--
-- Name: branch_capacity_configs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.branch_capacity_configs ENABLE ROW LEVEL SECURITY;

--
-- Name: branch_delivery_configs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.branch_delivery_configs ENABLE ROW LEVEL SECURITY;

--
-- Name: branch_delivery_zones; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.branch_delivery_zones ENABLE ROW LEVEL SECURITY;

--
-- Name: branch_equipment_status; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.branch_equipment_status ENABLE ROW LEVEL SECURITY;

--
-- Name: branch_ingredient_stocks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.branch_ingredient_stocks ENABLE ROW LEVEL SECURITY;

--
-- Name: branch_product_overrides; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.branch_product_overrides ENABLE ROW LEVEL SECURITY;

--
-- Name: cart_item_options; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cart_item_options ENABLE ROW LEVEL SECURITY;

--
-- Name: cart_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cart_items ENABLE ROW LEVEL SECURITY;

--
-- Name: carts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.carts ENABLE ROW LEVEL SECURITY;

--
-- Name: categories; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;

--
-- Name: checklist_run_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.checklist_run_items ENABLE ROW LEVEL SECURITY;

--
-- Name: checklist_run_reviews; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.checklist_run_reviews ENABLE ROW LEVEL SECURITY;

--
-- Name: checklist_runs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.checklist_runs ENABLE ROW LEVEL SECURITY;

--
-- Name: checklist_template_versions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.checklist_template_versions ENABLE ROW LEVEL SECURITY;

--
-- Name: checklist_templates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.checklist_templates ENABLE ROW LEVEL SECURITY;

--
-- Name: customer_consent_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.customer_consent_events ENABLE ROW LEVEL SECURITY;

--
-- Name: customer_delivery_addresses; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.customer_delivery_addresses ENABLE ROW LEVEL SECURITY;

--
-- Name: customer_favorites; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.customer_favorites ENABLE ROW LEVEL SECURITY;

--
-- Name: customer_loyalty_accounts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.customer_loyalty_accounts ENABLE ROW LEVEL SECURITY;

--
-- Name: customer_pass_purchases; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.customer_pass_purchases ENABLE ROW LEVEL SECURITY;

--
-- Name: customer_passes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.customer_passes ENABLE ROW LEVEL SECURITY;

--
-- Name: customers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;

--
-- Name: cutluy_webhook_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cutluy_webhook_events ENABLE ROW LEVEL SECURITY;

--
-- Name: delivery_assignment_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.delivery_assignment_events ENABLE ROW LEVEL SECURITY;

--
-- Name: delivery_assignments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.delivery_assignments ENABLE ROW LEVEL SECURITY;

--
-- Name: delivery_handoff_credentials; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.delivery_handoff_credentials ENABLE ROW LEVEL SECURITY;

--
-- Name: delivery_vehicles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.delivery_vehicles ENABLE ROW LEVEL SECURITY;

--
-- Name: driver_documents; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.driver_documents ENABLE ROW LEVEL SECURITY;

--
-- Name: driver_expenses; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.driver_expenses ENABLE ROW LEVEL SECURITY;

--
-- Name: driver_latest_locations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.driver_latest_locations ENABLE ROW LEVEL SECURITY;

--
-- Name: driver_onboarding_tokens; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.driver_onboarding_tokens ENABLE ROW LEVEL SECURITY;

--
-- Name: driver_profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.driver_profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: driver_safety_checks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.driver_safety_checks ENABLE ROW LEVEL SECURITY;

--
-- Name: driver_tracking_devices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.driver_tracking_devices ENABLE ROW LEVEL SECURITY;

--
-- Name: email_otp_tokens; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.email_otp_tokens ENABLE ROW LEVEL SECURITY;

--
-- Name: equipment_inspection_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.equipment_inspection_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: equipment_maintenance_schedules; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.equipment_maintenance_schedules ENABLE ROW LEVEL SECURITY;

--
-- Name: equipment_repair_tickets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.equipment_repair_tickets ENABLE ROW LEVEL SECURITY;

--
-- Name: equipment_telemetry_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.equipment_telemetry_events ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_batch_inputs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_batch_inputs ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_batches; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_batches ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_cost_adjustments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_cost_adjustments ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_cost_layer_consumptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_cost_layer_consumptions ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_cost_layers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_cost_layers ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_count_lines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_count_lines ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_counts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_counts ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_items ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_locations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_locations ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_lots; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_lots ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_movements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_purchase_order_lines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_purchase_order_lines ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_purchase_orders; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_purchase_orders ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_purchase_receipt_lines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_purchase_receipt_lines ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_purchase_receipts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_purchase_receipts ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_supplier_price_history; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_supplier_price_history ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_suppliers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_suppliers ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_transfer_lines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_transfer_lines ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_transfers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_transfers ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_waste_records; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_waste_records ENABLE ROW LEVEL SECURITY;

--
-- Name: kds_order_item_tickets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.kds_order_item_tickets ENABLE ROW LEVEL SECURITY;

--
-- Name: loyalty_ledger_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.loyalty_ledger_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: loyalty_program_configs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.loyalty_program_configs ENABLE ROW LEVEL SECURITY;

--
-- Name: loyalty_tiers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.loyalty_tiers ENABLE ROW LEVEL SECURITY;

--
-- Name: media_assets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.media_assets ENABLE ROW LEVEL SECURITY;

--
-- Name: membership_branch_scopes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.membership_branch_scopes ENABLE ROW LEVEL SECURITY;

--
-- Name: menu_discount_redemptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.menu_discount_redemptions ENABLE ROW LEVEL SECURITY;

--
-- Name: menu_discounts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.menu_discounts ENABLE ROW LEVEL SECURITY;

--
-- Name: merchant_applications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.merchant_applications ENABLE ROW LEVEL SECURITY;

--
-- Name: merchant_custom_domains; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.merchant_custom_domains ENABLE ROW LEVEL SECURITY;

--
-- Name: merchant_customers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.merchant_customers ENABLE ROW LEVEL SECURITY;

--
-- Name: merchant_delivery_defaults; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.merchant_delivery_defaults ENABLE ROW LEVEL SECURITY;

--
-- Name: merchant_exchange_rates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.merchant_exchange_rates ENABLE ROW LEVEL SECURITY;

--
-- Name: merchant_inventory_policies; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.merchant_inventory_policies ENABLE ROW LEVEL SECURITY;

--
-- Name: merchant_memberships; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.merchant_memberships ENABLE ROW LEVEL SECURITY;

--
-- Name: merchant_pricing_policies; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.merchant_pricing_policies ENABLE ROW LEVEL SECURITY;

--
-- Name: merchant_roles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.merchant_roles ENABLE ROW LEVEL SECURITY;

--
-- Name: merchant_subscriptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.merchant_subscriptions ENABLE ROW LEVEL SECURITY;

--
-- Name: merchants; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.merchants ENABLE ROW LEVEL SECURITY;

--
-- Name: notification_deliveries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notification_deliveries ENABLE ROW LEVEL SECURITY;

--
-- Name: option_groups; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.option_groups ENABLE ROW LEVEL SECURITY;

--
-- Name: option_values; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.option_values ENABLE ROW LEVEL SECURITY;

--
-- Name: order_exceptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.order_exceptions ENABLE ROW LEVEL SECURITY;

--
-- Name: order_inventory_allocations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.order_inventory_allocations ENABLE ROW LEVEL SECURITY;

--
-- Name: order_inventory_requirements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.order_inventory_requirements ENABLE ROW LEVEL SECURITY;

--
-- Name: order_item_options; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.order_item_options ENABLE ROW LEVEL SECURITY;

--
-- Name: order_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;

--
-- Name: order_packaging_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.order_packaging_items ENABLE ROW LEVEL SECURITY;

--
-- Name: order_pickup_credentials; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.order_pickup_credentials ENABLE ROW LEVEL SECURITY;

--
-- Name: order_receipts_invoices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.order_receipts_invoices ENABLE ROW LEVEL SECURITY;

--
-- Name: order_refunds; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.order_refunds ENABLE ROW LEVEL SECURITY;

--
-- Name: order_status_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.order_status_events ENABLE ROW LEVEL SECURITY;

--
-- Name: orders; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

--
-- Name: pass_plans; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.pass_plans ENABLE ROW LEVEL SECURITY;

--
-- Name: pass_redemptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.pass_redemptions ENABLE ROW LEVEL SECURITY;

--
-- Name: pass_refund_claims; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.pass_refund_claims ENABLE ROW LEVEL SECURITY;

--
-- Name: payment_settlement_claims; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.payment_settlement_claims ENABLE ROW LEVEL SECURITY;

--
-- Name: payment_verifications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.payment_verifications ENABLE ROW LEVEL SECURITY;

--
-- Name: payments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

--
-- Name: pickup_locations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.pickup_locations ENABLE ROW LEVEL SECURITY;

--
-- Name: platform_role_assignments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.platform_role_assignments ENABLE ROW LEVEL SECURITY;

--
-- Name: pos_cash_movements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.pos_cash_movements ENABLE ROW LEVEL SECURITY;

--
-- Name: pos_register_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.pos_register_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: pricing_adjustment_approvals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.pricing_adjustment_approvals ENABLE ROW LEVEL SECURITY;

--
-- Name: privacy_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.privacy_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: product_availability_restrictions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.product_availability_restrictions ENABLE ROW LEVEL SECURITY;

--
-- Name: product_bundle_slot_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.product_bundle_slot_items ENABLE ROW LEVEL SECURITY;

--
-- Name: product_bundle_slots; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.product_bundle_slots ENABLE ROW LEVEL SECURITY;

--
-- Name: product_bundles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.product_bundles ENABLE ROW LEVEL SECURITY;

--
-- Name: product_option_groups; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.product_option_groups ENABLE ROW LEVEL SECURITY;

--
-- Name: product_recipe_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.product_recipe_items ENABLE ROW LEVEL SECURITY;

--
-- Name: products; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;

--
-- Name: promo_banners; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.promo_banners ENABLE ROW LEVEL SECURITY;

--
-- Name: saas_plans; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.saas_plans ENABLE ROW LEVEL SECURITY;

--
-- Name: scheduled_price_changes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.scheduled_price_changes ENABLE ROW LEVEL SECURITY;

--
-- Name: scheduler_runs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.scheduler_runs ENABLE ROW LEVEL SECURITY;

--
-- Name: sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_goals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_goals ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_kiosk_credentials; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_kiosk_credentials ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_kiosk_terminals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_kiosk_terminals ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_leave_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_leave_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_operational_alerts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_operational_alerts ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_ops_policy_configs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_ops_policy_configs ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_performance_reviews; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_performance_reviews ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_private_media_files; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_private_media_files ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_shift_swap_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_shift_swap_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_shifts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_shifts ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_skills; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_skills ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_time_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_time_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_time_entry_corrections; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_time_entry_corrections ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_time_punches; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_time_punches ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_timesheet_export_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_timesheet_export_items ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_timesheet_exports; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_timesheet_exports ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_timesheets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_timesheets ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_training_assignments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_training_assignments ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_users; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_users ENABLE ROW LEVEL SECURITY;

--
-- Name: store_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.store_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: storefront_collections; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.storefront_collections ENABLE ROW LEVEL SECURITY;

--
-- Name: storefront_pages; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.storefront_pages ENABLE ROW LEVEL SECURITY;

--
-- Name: storefront_redirects; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.storefront_redirects ENABLE ROW LEVEL SECURITY;

--
-- Name: stripe_webhook_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.stripe_webhook_events ENABLE ROW LEVEL SECURITY;

--
-- Name: tax_categories; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tax_categories ENABLE ROW LEVEL SECURITY;

--
-- Name: telegram_login_tokens; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.telegram_login_tokens ENABLE ROW LEVEL SECURITY;

--
-- Name: branch_capacity_configs tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.branch_capacity_configs USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: branch_equipment_status tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.branch_equipment_status USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: branch_ingredient_stocks tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.branch_ingredient_stocks USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: branch_product_overrides tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.branch_product_overrides USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: carts tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.carts USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: categories tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.categories USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: checklist_run_items tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.checklist_run_items USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: checklist_run_reviews tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.checklist_run_reviews USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: checklist_runs tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.checklist_runs USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: checklist_template_versions tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.checklist_template_versions USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: checklist_templates tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.checklist_templates USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: customer_consent_events tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.customer_consent_events USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: customer_favorites tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.customer_favorites USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: driver_onboarding_tokens tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.driver_onboarding_tokens USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: equipment_inspection_logs tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.equipment_inspection_logs USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: equipment_maintenance_schedules tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.equipment_maintenance_schedules USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: equipment_repair_tickets tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.equipment_repair_tickets USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: equipment_telemetry_events tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.equipment_telemetry_events USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: inventory_batch_inputs tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.inventory_batch_inputs USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: inventory_batches tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.inventory_batches USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: inventory_cost_adjustments tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.inventory_cost_adjustments USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: inventory_count_lines tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.inventory_count_lines USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: inventory_counts tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.inventory_counts USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: inventory_items tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.inventory_items USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: inventory_locations tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.inventory_locations USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: inventory_lots tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.inventory_lots USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: inventory_movements tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.inventory_movements USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: inventory_purchase_order_lines tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.inventory_purchase_order_lines USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: inventory_purchase_orders tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.inventory_purchase_orders USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: inventory_purchase_receipt_lines tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.inventory_purchase_receipt_lines USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: inventory_purchase_receipts tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.inventory_purchase_receipts USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: inventory_supplier_price_history tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.inventory_supplier_price_history USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: inventory_suppliers tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.inventory_suppliers USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: inventory_transfer_lines tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.inventory_transfer_lines USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: inventory_transfers tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.inventory_transfers USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: inventory_waste_records tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.inventory_waste_records USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: kds_order_item_tickets tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.kds_order_item_tickets USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: media_assets tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.media_assets USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: menu_discount_redemptions tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.menu_discount_redemptions USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: menu_discounts tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.menu_discounts USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: merchant_custom_domains tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.merchant_custom_domains USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: merchant_customers tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.merchant_customers USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: merchant_exchange_rates tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.merchant_exchange_rates USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: merchant_inventory_policies tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.merchant_inventory_policies USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: merchant_memberships tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.merchant_memberships USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: merchant_pricing_policies tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.merchant_pricing_policies USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: merchant_roles tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.merchant_roles USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: merchant_subscriptions tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.merchant_subscriptions USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: notification_deliveries tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.notification_deliveries USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: option_groups tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.option_groups USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: option_values tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.option_values USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: order_exceptions tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.order_exceptions USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: order_inventory_allocations tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.order_inventory_allocations USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: order_inventory_requirements tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.order_inventory_requirements USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: order_packaging_items tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.order_packaging_items USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: order_pickup_credentials tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.order_pickup_credentials USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: order_receipts_invoices tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.order_receipts_invoices USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: order_refunds tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.order_refunds USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: order_status_events tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.order_status_events USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: orders tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.orders USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: pass_refund_claims tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.pass_refund_claims USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: payment_settlement_claims tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.payment_settlement_claims USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: payment_verifications tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.payment_verifications USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: payments tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.payments USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: pickup_locations tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.pickup_locations USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: pos_cash_movements tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.pos_cash_movements USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: pos_register_sessions tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.pos_register_sessions USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: pricing_adjustment_approvals tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.pricing_adjustment_approvals USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: privacy_requests tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.privacy_requests USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: product_availability_restrictions tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.product_availability_restrictions USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: product_bundle_slot_items tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.product_bundle_slot_items USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: product_bundle_slots tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.product_bundle_slots USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: product_bundles tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.product_bundles USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: product_recipe_items tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.product_recipe_items USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: products tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.products USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: promo_banners tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.promo_banners USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: scheduled_price_changes tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.scheduled_price_changes USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: staff_goals tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.staff_goals USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: staff_kiosk_credentials tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.staff_kiosk_credentials USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: staff_kiosk_terminals tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.staff_kiosk_terminals USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: staff_leave_requests tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.staff_leave_requests USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: staff_operational_alerts tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.staff_operational_alerts USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: staff_ops_policy_configs tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.staff_ops_policy_configs USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: staff_performance_reviews tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.staff_performance_reviews USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: staff_private_media_files tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.staff_private_media_files USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: staff_shift_swap_requests tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.staff_shift_swap_requests USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: staff_shifts tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.staff_shifts USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: staff_skills tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.staff_skills USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: staff_time_entries tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.staff_time_entries USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: staff_time_entry_corrections tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.staff_time_entry_corrections USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: staff_time_punches tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.staff_time_punches USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: staff_timesheet_export_items tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.staff_timesheet_export_items USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: staff_timesheet_exports tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.staff_timesheet_exports USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: staff_timesheets tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.staff_timesheets USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: staff_training_assignments tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.staff_training_assignments USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: store_settings tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.store_settings USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: storefront_collections tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.storefront_collections USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: storefront_pages tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.storefront_pages USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: storefront_redirects tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.storefront_redirects USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: tax_categories tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.tax_categories USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: tip_adjustments tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.tip_adjustments USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: tip_pool_allocations tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.tip_pool_allocations USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: tip_pool_source_orders tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.tip_pool_source_orders USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: tip_pools tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.tip_pools USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: training_modules tenant_isolation_policy; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_policy ON public.training_modules USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid))) WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));


--
-- Name: tip_adjustments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tip_adjustments ENABLE ROW LEVEL SECURITY;

--
-- Name: tip_pool_allocations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tip_pool_allocations ENABLE ROW LEVEL SECURITY;

--
-- Name: tip_pool_source_orders; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tip_pool_source_orders ENABLE ROW LEVEL SECURITY;

--
-- Name: tip_pools; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tip_pools ENABLE ROW LEVEL SECURITY;

--
-- Name: training_modules; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.training_modules ENABLE ROW LEVEL SECURITY;

--
-- Name: user_mfa_configs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_mfa_configs ENABLE ROW LEVEL SECURITY;

--
-- Pre-production hot-path indexes
--
CREATE INDEX IF NOT EXISTS orders_merchant_created_idx ON public.orders USING btree (merchant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS delivery_assignments_order_created_idx ON public.delivery_assignments USING btree (order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS products_merchant_image_path_idx ON public.products USING btree (merchant_id, image_path) WHERE image_path IS NOT NULL AND octet_length(image_path) <= 2048;
CREATE INDEX IF NOT EXISTS promo_banners_merchant_image_path_idx ON public.promo_banners USING btree (merchant_id, image_path) WHERE image_path IS NOT NULL AND octet_length(image_path) <= 2048;

--
-- PostgreSQL database dump complete
--
