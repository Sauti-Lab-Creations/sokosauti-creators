-- Squashed baseline generated from Lovable Cloud export; see migration-plan/02-runbook.md P1
CREATE SCHEMA IF NOT EXISTS drizzle;
--
-- PostgreSQL database dump
--


-- Dumped from database version 17.6
-- Dumped by pg_dump version 18.6 (Debian 18.6-3)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: app_role; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.app_role AS ENUM (
    'admin',
    'moderator',
    'user',
    'brand'
);


--
-- Name: account_storage_paths(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.account_storage_paths(_user_id uuid) RETURNS SETOF text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    SET row_security TO 'off'
    AS $_$
  SELECT o.name
    FROM storage.objects o
   WHERE o.bucket_id IN ('creator-media')
     AND (starts_with(o.name, _user_id::text || '/')
          OR starts_with(o.name, 'avatars/' || _user_id::text || '/')
          OR o.name IN (SELECT t.trailer_url
                          FROM public.posts t
                         WHERE t.creator_id = _user_id
                           AND t.video_normalized
                           AND t.trailer_url ~ '^[0-9a-f-]{36}/[0-9]+-norm\.mp4$'))
     AND NOT EXISTS (
           SELECT 1
             FROM public.posts p
            CROSS JOIN LATERAL unnest(ARRAY[p.cover_url, p.media_url, p.trailer_url] || p.slides) AS u(path)
            WHERE p.creator_id <> _user_id
              AND u.path = o.name)
   ORDER BY o.name
$_$;


--
-- Name: activate_paid_grant(uuid, text, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.activate_paid_grant(_user_id uuid, _ref text, _cents integer, _currency text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _grant_id UUID;
  _expires TIMESTAMPTZ;
  _existing UUID;
BEGIN
  -- Idempotent on Paystack reference
  SELECT id INTO _existing FROM public.premium_grants
    WHERE paystack_reference = _ref;
  IF _existing IS NOT NULL THEN
    RETURN _existing;
  END IF;

  _expires := now() + INTERVAL '1 month';

  INSERT INTO public.premium_grants (
    creator_id, grant_type, paystack_reference, amount_cents, currency, expires_at, is_active
  ) VALUES (
    _user_id, 'paid', _ref, _cents, _currency, _expires, true
  )
  RETURNING id INTO _grant_id;

  UPDATE public.profiles
    SET is_premium = true,
        verified = true,
        verified_at = COALESCE(verified_at, now()),
        verification_status = 'approved',
        premium_expires_at = _expires
    WHERE id = _user_id;

  RETURN _grant_id;
END;
$$;


--
-- Name: append_report_evidence(uuid, text[], text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.append_report_evidence(_report_id uuid, _copies text[], _not_copied text[]) RETURNS text
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_status text;
  v_until timestamptz;
BEGIN
  SELECT status, working_until INTO v_status, v_until
    FROM public.content_reports WHERE id = _report_id FOR UPDATE;
  IF NOT FOUND OR v_status = 'dismissed' THEN
    RETURN 'dismissed';
  END IF;
  IF v_until IS NOT NULL AND v_until > now() THEN
    RETURN 'busy';
  END IF;
  UPDATE public.content_reports
     SET evidence_copies = ARRAY(
           SELECT DISTINCT c FROM unnest(COALESCE(evidence_copies, '{}') || COALESCE(_copies, '{}')) AS c
         ),
         snapshot = CASE
           WHEN COALESCE(cardinality(_not_copied), 0) = 0 THEN snapshot
           ELSE jsonb_set(
             COALESCE(snapshot, '{}'::jsonb),
             '{evidence_not_copied}',
             to_jsonb(ARRAY(
               SELECT DISTINCT x FROM unnest(
                 ARRAY(SELECT jsonb_array_elements_text(
                   CASE WHEN jsonb_typeof(snapshot -> 'evidence_not_copied') = 'array'
                        THEN snapshot -> 'evidence_not_copied' ELSE '[]'::jsonb END))
                 || _not_copied) AS x
             ))
           )
         END
   WHERE id = _report_id;
  RETURN 'ok';
END;
$$;


--
-- Name: apply_premium_to_profile(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.apply_premium_to_profile(_user_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    SET row_security TO 'off'
    AS $$
DECLARE
  v_plan text;
  v_end timestamptz;
  v_changed integer := 0;
BEGIN
  SELECT plan, current_period_end INTO v_plan, v_end
    FROM public.premium_subscriptions
   WHERE user_id = _user_id AND environment = 'live';
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_plan = 'premium' THEN
    UPDATE public.profiles
       SET is_premium = true,
           verified = true,
           verification_status = 'approved',
           verified_at = COALESCE(verified_at, now()),
           premium_expires_at = v_end
     WHERE id = _user_id
       AND (is_premium IS DISTINCT FROM true
            OR verified IS DISTINCT FROM true
            OR verification_status IS DISTINCT FROM 'approved'
            OR verified_at IS NULL
            OR premium_expires_at IS DISTINCT FROM v_end);
  ELSE
    -- verified is left as it is, as before.
    UPDATE public.profiles
       SET is_premium = false,
           premium_expires_at = NULL
     WHERE id = _user_id
       AND (is_premium IS DISTINCT FROM false OR premium_expires_at IS NOT NULL);
  END IF;
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  RETURN v_changed > 0;
END;
$$;


--
-- Name: approved_verified_count(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approved_verified_count() RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$ SELECT COUNT(*)::int FROM public.profiles WHERE verified = true; $$;


--
-- Name: beta50_slots_remaining(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.beta50_slots_remaining() RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT GREATEST(0, 50 - COUNT(*))::INTEGER
  FROM public.promo_redemptions WHERE code = 'betacreator-50';
$$;


--
-- Name: bind_booked_post(uuid, uuid, uuid, text, text, integer, text, text, text, text, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.bind_booked_post(p_post_id uuid, p_creator_id uuid, p_booking_id uuid, p_campaign_code text, p_content_type text, p_slots_left integer, p_brand_name text DEFAULT NULL::text, p_brand_user_id text DEFAULT NULL::text, p_brand_username text DEFAULT NULL::text, p_brand_logo_url text DEFAULT NULL::text, p_ends_at timestamp with time zone DEFAULT NULL::timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_row public.post_bookings%ROWTYPE;
  v_creator uuid;
  v_type text;
  v_cover text;
  v_media text;
  v_trailer text;
  v_slides text[];
  v_prefix text := p_creator_id::text || '/';
  v_taken integer;
  v_brand text;
BEGIN
  IF p_post_id IS NULL OR p_creator_id IS NULL OR p_booking_id IS NULL THEN
    RAISE EXCEPTION 'post_creator_and_booking_required' USING ERRCODE = '22023';
  END IF;
  IF p_content_type IS NULL OR p_content_type NOT IN ('photo', 'reel', 'video', 'post') THEN
    RAISE EXCEPTION 'invalid_content_type' USING ERRCODE = '22023';
  END IF;
  IF p_campaign_code IS DISTINCT FROM 'SS-' || upper(left(p_booking_id::text, 8)) THEN
    RAISE EXCEPTION 'invalid_campaign_code' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('post_bookings:' || p_booking_id::text, 0));
  SELECT * INTO v_row FROM public.post_bookings b WHERE b.post_id = p_post_id;
  IF FOUND THEN
    IF v_row.creator_id = p_creator_id AND v_row.booking_id = p_booking_id THEN
      RETURN jsonb_build_object('post_id', p_post_id, 'duplicate', true);
    END IF;
    RAISE EXCEPTION 'post_already_booked' USING ERRCODE = '23505';
  END IF;
  SELECT p.creator_id, p.type, p.cover_url, p.media_url, p.trailer_url, COALESCE(p.slides, '{}'::text[])
    INTO v_creator, v_type, v_cover, v_media, v_trailer, v_slides
    FROM public.posts p WHERE p.id = p_post_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'post_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_creator IS DISTINCT FROM p_creator_id THEN
    RAISE EXCEPTION 'post_not_yours' USING ERRCODE = '42501';
  END IF;
  IF NOT ((v_type = 'Reel' AND p_content_type = 'reel')
       OR (v_type = 'Video' AND p_content_type = 'video')
       OR (v_type = 'Photo' AND p_content_type IN ('photo', 'post'))) THEN
    RAISE EXCEPTION 'content_type_mismatch' USING ERRCODE = '22023';
  END IF;
  IF p_slots_left IS NOT NULL THEN
    SELECT count(*) INTO v_taken FROM public.post_bookings b
     WHERE b.booking_id = p_booking_id AND b.content_type = p_content_type
       AND b.delivery_status IN ('pending', 'unsent') AND b.removed_at IS NULL
       AND b.booking_state = 'open';
    IF v_taken >= p_slots_left THEN
      RAISE EXCEPTION 'type_full' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF v_trailer IS NOT NULL AND v_trailer IS DISTINCT FROM v_media
     AND left(v_trailer, length(v_prefix)) <> v_prefix THEN
    v_trailer := NULL;
  END IF;
  IF left(COALESCE(v_cover, ''), length(v_prefix)) <> v_prefix
     OR (v_media IS NOT NULL AND left(v_media, length(v_prefix)) <> v_prefix)
     OR EXISTS (SELECT 1 FROM unnest(v_slides) s WHERE left(COALESCE(s, ''), length(v_prefix)) <> v_prefix) THEN
    RAISE EXCEPTION 'foreign_media' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.post_bookings (
    post_id, creator_id, booking_id, campaign_code, brand_name, brand_user_id, brand_username,
    brand_logo_url, content_type, files, files_by_role, ends_at)
  VALUES (
    p_post_id, p_creator_id, p_booking_id, p_campaign_code,
    NULLIF(left(btrim(COALESCE(p_brand_name, '')), 80), ''),
    NULLIF(left(btrim(COALESCE(p_brand_user_id, '')), 200), ''),
    CASE WHEN lower(p_brand_username) ~ '^[a-z0-9_]{3,30}$' THEN lower(p_brand_username) END,
    CASE WHEN p_brand_logo_url ~ '^https://' AND char_length(p_brand_logo_url) <= 1000 THEN p_brand_logo_url END,
    p_content_type,
    ARRAY(SELECT DISTINCT f FROM unnest(ARRAY[v_cover, v_media, v_trailer] || v_slides) f
           WHERE f IS NOT NULL AND f <> '' ORDER BY f),
    jsonb_build_object('cover', v_cover, 'media', v_media, 'trailer', v_trailer, 'slides', to_jsonb(v_slides)),
    p_ends_at);
  v_brand := NULLIF(left(COALESCE(NULLIF(btrim(COALESCE(p_brand_name, '')), ''), lower(p_brand_username)), 80), '');
  UPDATE public.posts SET collab_brand = v_brand
   WHERE id = p_post_id AND collab_brand IS DISTINCT FROM v_brand;
  RETURN jsonb_build_object('post_id', p_post_id, 'duplicate', false);
END;
$_$;


--
-- Name: booked_files_held(uuid, uuid, uuid, text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.booked_files_held(p_post uuid, p_creator uuid, p_deliverable uuid, p_files text[]) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (
           SELECT 1 FROM public.content_reports r
            WHERE r.status <> 'dismissed'
              AND ((r.reason = 'child_safety' AND r.evidence_paths && COALESCE(p_files, '{}'::text[]))
                   OR r.pending_files && COALESCE(p_files, '{}'::text[])
                   OR (r.status = 'open'
                       AND (r.evidence_paths && COALESCE(p_files, '{}'::text[])
                            OR (r.target_type = 'post' AND r.target_id = p_post)
                            OR r.target_owner_id = p_creator))))
      OR EXISTS (
           SELECT 1 FROM public.account_suspensions s
             JOIN public.content_reports r ON r.id = s.report_id
            WHERE s.user_id = p_creator
              AND (r.status = 'open'
                   OR r.working_until > now()
                   OR COALESCE((SELECT h.value ->> 'detail'
                                  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.history) = 'array'
                                                                 THEN r.history ELSE '[]'::jsonb END)
                                       WITH ORDINALITY AS h(value, n)
                                 WHERE h.value ->> 'action' = 'suspended'
                                   AND h.value ->> 'detail' LIKE s.user_id::text || ':%'
                                 ORDER BY h.n DESC
                                 LIMIT 1) LIKE '%repeat the suspension steps%', true)))
      OR EXISTS (
           SELECT 1 FROM public.brand_ad_copies c
            WHERE c.status = 'copying'
              AND (c.source_post_id = p_post
                   OR c.deliverable_id = p_deliverable
                   OR c.source_paths && COALESCE(p_files, '{}'::text[])));
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: post_bookings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.post_bookings (
    post_id uuid NOT NULL,
    creator_id uuid NOT NULL,
    booking_id uuid NOT NULL,
    campaign_code text NOT NULL,
    brand_name text,
    brand_user_id text,
    brand_username text,
    brand_logo_url text,
    content_type text NOT NULL,
    files text[] NOT NULL,
    files_by_role jsonb NOT NULL,
    ends_at timestamp with time zone,
    booking_state text DEFAULT 'open'::text NOT NULL,
    paid_at timestamp with time zone,
    delivery_status text DEFAULT 'pending'::text NOT NULL,
    deliverable_id uuid,
    delivered_at timestamp with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    review_status text DEFAULT 'none'::text NOT NULL,
    reviewed_at timestamp with time zone,
    verified_at timestamp with time zone DEFAULT now() NOT NULL,
    live_media_changed_at timestamp with time zone,
    removed_at timestamp with time zone,
    removed_reason text,
    notice_sent_at timestamp with time zone,
    notice_attempts integer DEFAULT 0 NOT NULL,
    files_released_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT post_bookings_booking_state_check CHECK ((booking_state = ANY (ARRAY['open'::text, 'paid'::text, 'refunded'::text, 'cancelled'::text]))),
    CONSTRAINT post_bookings_brand_logo_url_check CHECK (((brand_logo_url IS NULL) OR ((brand_logo_url ~ '^https://'::text) AND (char_length(brand_logo_url) <= 1000)))),
    CONSTRAINT post_bookings_brand_name_check CHECK (((brand_name IS NULL) OR ((char_length(brand_name) >= 1) AND (char_length(brand_name) <= 80)))),
    CONSTRAINT post_bookings_brand_user_id_check CHECK (((brand_user_id IS NULL) OR ((char_length(brand_user_id) >= 1) AND (char_length(brand_user_id) <= 200)))),
    CONSTRAINT post_bookings_brand_username_check CHECK (((brand_username IS NULL) OR (brand_username ~ '^[a-z0-9_]{3,30}$'::text))),
    CONSTRAINT post_bookings_campaign_code_check CHECK ((campaign_code ~ '^SS-[0-9A-F]{8}$'::text)),
    CONSTRAINT post_bookings_content_type_check CHECK ((content_type = ANY (ARRAY['photo'::text, 'reel'::text, 'video'::text, 'post'::text]))),
    CONSTRAINT post_bookings_delivery_status_check CHECK ((delivery_status = ANY (ARRAY['pending'::text, 'delivered'::text, 'unsent'::text, 'replaced'::text, 'withdrawn'::text]))),
    CONSTRAINT post_bookings_files_by_role_check CHECK ((jsonb_typeof(files_by_role) = 'object'::text)),
    CONSTRAINT post_bookings_files_check CHECK (((cardinality(files) >= 1) AND (cardinality(files) <= 16))),
    CONSTRAINT post_bookings_last_error_check CHECK (((last_error IS NULL) OR (char_length(last_error) <= 300))),
    CONSTRAINT post_bookings_removed_reason_check CHECK (((removed_reason IS NULL) OR (removed_reason = ANY (ARRAY['creator'::text, 'moderation'::text, 'child_safety'::text, 'unknown'::text])))),
    CONSTRAINT post_bookings_review_status_check CHECK ((review_status = ANY (ARRAY['none'::text, 'pending_review'::text, 'revision_requested'::text, 'approved'::text, 'launched'::text, 'replaced'::text, 'withdrawn'::text])))
);


--
-- Name: booked_release_reason(public.post_bookings, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.booked_release_reason(b public.post_bookings, p_now timestamp with time zone DEFAULT now()) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT CASE
    WHEN b.removed_at IS NULL OR b.files_released_at IS NOT NULL
      OR COALESCE(b.removed_reason, 'unknown') IN ('moderation', 'child_safety')
      OR b.notice_sent_at IS NULL
      THEN NULL
    WHEN b.review_status IN ('none', 'withdrawn', 'replaced')
      OR b.booking_state IN ('refunded', 'cancelled')
      OR (b.paid_at < p_now - interval '30 days' AND b.review_status NOT IN ('approved', 'launched'))
      OR (b.review_status IN ('approved', 'launched')
          AND EXISTS (SELECT 1 FROM public.brand_ad_copies c
                       WHERE c.source_post_id = b.post_id AND c.status IN ('ready', 'purged'))
          AND NOT EXISTS (SELECT 1 FROM public.brand_ad_copies c
                           WHERE c.source_post_id = b.post_id AND c.status = 'copying'))
      THEN 'settled'
    WHEN b.review_status NOT IN ('approved', 'launched')
      THEN NULL
    WHEN EXISTS (SELECT 1 FROM public.account_suspensions s WHERE s.user_id = b.creator_id)
      OR EXISTS (SELECT 1 FROM public.collab_escrow_state e
                  WHERE e.booking_id = b.booking_id::text AND e.escrow_status = 'refunded')
      OR EXISTS (SELECT 1 FROM public.content_reports r
                  WHERE r.target_type = 'post' AND r.target_id = b.post_id AND r.status = 'actioned'
                    AND (r.action_taken = 'removed' OR r.history @> '[{"action": "removed"}]'::jsonb))
      THEN 'licence_ended'
    WHEN public.booked_rights_end(
           COALESCE(b.reviewed_at, b.notice_sent_at),
           (SELECT e.payout_paid_at FROM public.collab_escrow_state e
             WHERE e.booking_id = b.booking_id::text AND e.payout_status = 'paid')) < p_now
      THEN 'rights_ended'
  END;
$$;


--
-- Name: booked_rights_end(timestamp with time zone, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.booked_rights_end(p_approved_at timestamp with time zone, p_paid_at timestamp with time zone) RETURNS timestamp with time zone
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT CASE WHEN p_approved_at IS NOT NULL AND p_paid_at IS NOT NULL
              THEN (GREATEST(p_approved_at, p_paid_at) AT TIME ZONE 'UTC' + interval '12 months') AT TIME ZONE 'UTC'
         END;
$$;


--
-- Name: brand_ad_paths_in_use(text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.brand_ad_paths_in_use(p_names text[]) RETURNS text[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT COALESCE(array_agg(DISTINCT n ORDER BY n), '{}'::text[])
    FROM unnest(COALESCE(p_names, '{}'::text[])) n
   WHERE EXISTS (SELECT 1 FROM public.brand_ad_copies c, jsonb_array_elements(c.files) f
                  WHERE c.status <> 'purged' AND c.sokosauti_brand_user_id = split_part(n, '/', 1)
                    AND f->>'path' = n);
$$;


--
-- Name: cancel_premium(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cancel_premium(_user_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF auth.uid() <> _user_id THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  UPDATE public.premium_grants
    SET cancelled_at = now()
    WHERE creator_id = _user_id AND is_active = true AND cancelled_at IS NULL;
  RETURN true;
END;
$$;


--
-- Name: claim_beta50_slot(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.claim_beta50_slot(_user_id uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _existing UUID;
  _count INTEGER;
  _expires TIMESTAMPTZ;
BEGIN
  IF auth.uid() <> _user_id THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('beta50_slot'));

  SELECT id INTO _existing FROM public.promo_redemptions
    WHERE code = 'betacreator-50' AND user_id = _user_id;
  IF _existing IS NOT NULL THEN
    RETURN 'already_claimed';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.premium_grants
    WHERE creator_id = _user_id AND is_active = true AND expires_at > now()
  ) THEN
    RETURN 'already_premium';
  END IF;

  SELECT COUNT(*) INTO _count FROM public.promo_redemptions
    WHERE code = 'betacreator-50';
  IF _count >= 50 THEN
    RETURN 'exhausted';
  END IF;

  _expires := now() + INTERVAL '1 year';

  INSERT INTO public.promo_redemptions (code, user_id)
    VALUES ('betacreator-50', _user_id);

  INSERT INTO public.premium_grants (
    creator_id, grant_type, amount_cents, currency, expires_at, is_active
  ) VALUES (
    _user_id, 'promo_beta50', 0, 'USD', _expires, true
  );

  UPDATE public.profiles
    SET is_premium = true,
        verified = true,
        verified_at = COALESCE(verified_at, now()),
        verification_status = 'approved',
        premium_expires_at = _expires
    WHERE id = _user_id;

  RETURN 'granted';
END;
$$;


--
-- Name: claim_report_action(uuid, integer, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.claim_report_action(_report_id uuid, _seconds integer, _token uuid) RETURNS text
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_status text;
  v_until timestamptz;
BEGIN
  IF _token IS NULL THEN
    RAISE EXCEPTION 'token_required' USING ERRCODE = '22023';
  END IF;
  SELECT status, working_until INTO v_status, v_until
    FROM public.content_reports WHERE id = _report_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'report_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_until IS NOT NULL AND v_until > now() THEN
    RAISE EXCEPTION 'report_busy' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.content_reports
     SET working_until = now() + make_interval(secs => GREATEST(1, LEAST(COALESCE(_seconds, 60), 3600))),
         working_token = _token
   WHERE id = _report_id;
  RETURN v_status;
END;
$$;


--
-- Name: content_reports_rate_limit(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.content_reports_rate_limit() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NEW.reporter_id IS NULL THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('content_reports:' || NEW.reporter_id::text, 0));
  IF (SELECT count(*) FROM public.content_reports
       WHERE reporter_id = NEW.reporter_id
         AND created_at > now() - interval '1 hour') >= 10 THEN
    RAISE EXCEPTION 'report_rate_limited' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: create_booked_post(jsonb, uuid, text, text, integer, text, text, text, text, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_booked_post(p_post jsonb, p_booking_id uuid, p_campaign_code text, p_content_type text, p_slots_left integer, p_brand_name text DEFAULT NULL::text, p_brand_user_id text DEFAULT NULL::text, p_brand_username text DEFAULT NULL::text, p_brand_logo_url text DEFAULT NULL::text, p_ends_at timestamp with time zone DEFAULT NULL::timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_id uuid := NULLIF(p_post ->> 'id', '')::uuid;
  v_creator uuid := NULLIF(p_post ->> 'creator_id', '')::uuid;
  v_row public.post_bookings%ROWTYPE;
  v_taken integer;
BEGIN
  IF v_id IS NULL OR v_creator IS NULL OR p_booking_id IS NULL THEN
    RAISE EXCEPTION 'post_creator_and_booking_required' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('post_bookings:' || p_booking_id::text, 0));
  SELECT * INTO v_row FROM public.post_bookings b WHERE b.post_id = v_id;
  IF FOUND THEN
    IF v_row.creator_id = v_creator AND v_row.booking_id = p_booking_id THEN
      RETURN jsonb_build_object('post_id', v_id, 'duplicate', true);
    END IF;
    RAISE EXCEPTION 'post_already_booked' USING ERRCODE = '23505';
  END IF;
  IF p_slots_left IS NOT NULL THEN
    SELECT count(*) INTO v_taken FROM public.post_bookings b
     WHERE b.booking_id = p_booking_id AND b.content_type = p_content_type
       AND b.delivery_status IN ('pending', 'unsent') AND b.removed_at IS NULL
       AND b.booking_state = 'open';
    IF v_taken >= p_slots_left THEN
      RAISE EXCEPTION 'type_full' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  INSERT INTO public.posts (id, creator_id, type, title, caption, category, industry, is_hd,
                            cover_url, media_url, trailer_url, slides, collab_brand, video_normalized)
  VALUES (
    v_id, v_creator, p_post ->> 'type', p_post ->> 'title', COALESCE(p_post ->> 'caption', ''),
    NULLIF(p_post ->> 'category', ''), NULLIF(p_post ->> 'industry', ''),
    COALESCE((p_post ->> 'is_hd')::boolean, false),
    p_post ->> 'cover_url', NULLIF(p_post ->> 'media_url', ''), NULLIF(p_post ->> 'trailer_url', ''),
    CASE WHEN jsonb_typeof(p_post -> 'slides') = 'array'
         THEN ARRAY(SELECT jsonb_array_elements_text(p_post -> 'slides')) ELSE '{}'::text[] END,
    NULL,
    COALESCE((p_post ->> 'video_normalized')::boolean, false))
  ON CONFLICT (id) DO NOTHING;
  IF p_post ? 'location' AND EXISTS (
       SELECT 1 FROM pg_attribute
        WHERE attrelid = 'public.posts'::regclass AND attname = 'location' AND NOT attisdropped) THEN
    EXECUTE 'UPDATE public.posts SET location = $1 WHERE id = $2 AND creator_id = $3'
      USING NULLIF(p_post ->> 'location', ''), v_id, v_creator;
  END IF;
  RETURN public.bind_booked_post(v_id, v_creator, p_booking_id, p_campaign_code, p_content_type,
                                 p_slots_left, p_brand_name, p_brand_user_id, p_brand_username,
                                 p_brand_logo_url, p_ends_at);
END;
$_$;


--
-- Name: creator_deletion_blocker(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.creator_deletion_blocker(_user_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    SET row_security TO 'off'
    AS $$
  SELECT jsonb_build_object(
    'blocked',
      count(*) FILTER (
        WHERE e.escrow_status IN ('funded', 'release_pending')
           OR e.payout_status IN ('awaiting_payout_account', 'processing', 'otp_required', 'failed')
      ) > 0,
    'escrow_funded', count(*) FILTER (WHERE e.escrow_status = 'funded'),
    'escrow_release_pending', count(*) FILTER (WHERE e.escrow_status = 'release_pending'),
    'payouts_pending', count(*) FILTER (
      WHERE e.payout_status IN ('awaiting_payout_account', 'processing', 'otp_required', 'failed')
    )
  )
  FROM public.collab_escrow_state e
  WHERE e.creator_id = _user_id
     OR e.raw ->> 'influencer_id' = _user_id::text;
$$;


--
-- Name: delete_brand_copy(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.delete_brand_copy(_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    SET row_security TO 'off'
    AS $$
DECLARE
  v_n bigint;
  v_counts jsonb := '{}'::jsonb;
BEGIN
  IF _user_id IS NULL THEN
    RAISE EXCEPTION 'delete_brand_copy: a user id is required';
  END IF;

  -- Only a brand copy may be cleared, never a creator account.
  IF NOT EXISTS (SELECT 1 FROM public.brand_identities b WHERE b.user_id = _user_id) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_a_brand_copy');
  END IF;

  v_counts := v_counts || public.detach_account_from_chats(_user_id);

  -- The brand's files: its stories, avatar and any post media under its own folder.
  v_counts := v_counts || public.queue_account_storage(_user_id);

  DELETE FROM public.notifications WHERE user_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('notifications', v_n);
  UPDATE public.notifications SET actor_id = NULL, body = NULL WHERE actor_id = _user_id;

  -- The brand row goes here only if its auth user is already gone (the FK cascade normally removes
  -- it with the auth user, after this call).
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = _user_id) THEN
    DELETE FROM public.brand_identities WHERE user_id = _user_id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('brand_identities', v_n);
  END IF;

  RETURN jsonb_build_object('ok', true, 'deleted', v_counts);
END;
$$;


--
-- Name: delete_creator_account_data(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.delete_creator_account_data(_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    SET row_security TO 'off'
    AS $$
DECLARE
  v_blocker jsonb;
  v_emails text[];
  v_refs text[];
  v_customer_codes text[];
  v_subscription_codes text[];
  v_n bigint;
  v_counts jsonb := '{}'::jsonb;
BEGIN
  IF _user_id IS NULL THEN
    RAISE EXCEPTION 'delete_creator_account_data: a user id is required';
  END IF;

  -- Lock the escrow mirror against writes before the blocker reads it, so a funding push cannot
  -- land between the check and the delete below: an INSERT or UPDATE of any escrow row waits until
  -- this transaction ends. Reads go on. Locking the existing rows would not do: a new row could
  -- still be inserted.
  LOCK TABLE public.collab_escrow_state IN SHARE ROW EXCLUSIVE MODE;

  v_blocker := public.creator_deletion_blocker(_user_id);
  IF (v_blocker ->> 'blocked')::boolean THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'blocked', 'blocker', v_blocker);
  END IF;

  -- Payment records. A paid grant with no fulfilment row gets one, without an account.
  INSERT INTO public.payment_fulfillments
    (reference, provider, user_id, purpose, source, event, amount_minor, currency, details, created_at)
  SELECT g.paystack_reference, 'paystack', NULL, 'legacy_premium_grant', 'account_deletion', NULL,
         g.amount_cents, g.currency,
         jsonb_build_object('grant_type', g.grant_type, 'granted_at', g.granted_at),
         COALESCE(g.granted_at, now())
    FROM public.premium_grants g
   WHERE g.creator_id = _user_id
     AND g.grant_type = 'paid'
     AND g.paystack_reference IS NOT NULL
  ON CONFLICT (reference) DO NOTHING;

  -- Paystack notifications: the account's own references and codes, each one held by no other
  -- account. Taken before the account links go.
  SELECT array_agg(DISTINCT x.r)
    INTO v_refs
    FROM (
      SELECT pf.reference AS r FROM public.payment_fulfillments pf WHERE pf.user_id = _user_id
      UNION
      SELECT g.paystack_reference FROM public.premium_grants g WHERE g.creator_id = _user_id
      UNION
      SELECT s.last_payment_reference FROM public.premium_subscriptions s WHERE s.user_id = _user_id
    ) x
   WHERE x.r IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.payment_fulfillments o
                      WHERE o.reference = x.r AND o.user_id IS NOT NULL AND o.user_id <> _user_id)
     AND NOT EXISTS (SELECT 1 FROM public.premium_grants o
                      WHERE o.paystack_reference = x.r AND o.creator_id <> _user_id)
     AND NOT EXISTS (SELECT 1 FROM public.premium_subscriptions o
                      WHERE o.last_payment_reference = x.r AND o.user_id <> _user_id);

  SELECT array_agg(DISTINCT s.paystack_customer_code)
    INTO v_customer_codes
    FROM public.premium_subscriptions s
   WHERE s.user_id = _user_id
     AND s.paystack_customer_code IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.premium_subscriptions o
                      WHERE o.paystack_customer_code = s.paystack_customer_code
                        AND o.user_id <> _user_id);

  SELECT array_agg(DISTINCT s.paystack_subscription_code)
    INTO v_subscription_codes
    FROM public.premium_subscriptions s
   WHERE s.user_id = _user_id
     AND s.paystack_subscription_code IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.premium_subscriptions o
                      WHERE o.paystack_subscription_code = s.paystack_subscription_code
                        AND o.user_id <> _user_id);

  UPDATE public.paystack_events e
     SET payload = public.paystack_event_keep_payload(e.payload),
         customer_code = NULL
   WHERE (e.reference IS NOT NULL AND e.reference = ANY (COALESCE(v_refs, ARRAY[]::text[])))
      OR (e.payload #>> '{data,transaction_reference}' IS NOT NULL
          AND e.payload #>> '{data,transaction_reference}' = ANY (COALESCE(v_refs, ARRAY[]::text[])))
      OR (e.customer_code IS NOT NULL AND e.customer_code = ANY (COALESCE(v_customer_codes, ARRAY[]::text[])))
      OR (e.subscription_code IS NOT NULL AND e.subscription_code = ANY (COALESCE(v_subscription_codes, ARRAY[]::text[])));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('paystack_events_stripped', v_n);

  UPDATE public.payment_fulfillments SET user_id = NULL WHERE user_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('payment_fulfillments_unlinked', v_n);

  -- The addresses this account used, for the email log below. Taken before the rows go.
  SELECT array_agg(DISTINCT lower(s.addr))
    INTO v_emails
    FROM (
      SELECT u.email::text AS addr FROM auth.users u WHERE u.id = _user_id
      UNION ALL
      SELECT u.email_change::text FROM auth.users u WHERE u.id = _user_id
      UNION ALL
      SELECT p.billing_email FROM public.profiles p WHERE p.id = _user_id
      UNION ALL
      SELECT y.email FROM public.payout_email_sync y WHERE y.creator_id = _user_id
    ) s
   WHERE NULLIF(s.addr, '') IS NOT NULL;

  -- Chats: the creator's own messages and participation; conversations with others stay.
  v_counts := v_counts || public.detach_account_from_chats(_user_id);

  -- Other creators' trailers in this creator's folder (a video it normalised for their post) are
  -- cleared, and the post is marked for normalising again from its own media_url. Then the files,
  -- with the copies other creators normalised for this creator's posts, while those posts still
  -- point at them (the posts go below).
  UPDATE public.posts p
     SET trailer_url = NULL, video_normalized = false
   WHERE p.creator_id <> _user_id
     AND starts_with(p.trailer_url, _user_id::text || '/');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('trailers_cleared', v_n);

  v_counts := v_counts || public.queue_account_storage(_user_id);

  -- Engagement and content.
  DELETE FROM public.comment_likes WHERE user_id = _user_id;
  DELETE FROM public.comments WHERE user_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('comments', v_n);

  DELETE FROM public.likes WHERE user_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('likes', v_n);

  DELETE FROM public.saves WHERE user_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('saves', v_n);

  DELETE FROM public.post_views WHERE viewer_id = _user_id;
  DELETE FROM public.story_views WHERE viewer_id = _user_id;
  DELETE FROM public.stories WHERE user_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('stories', v_n);

  DELETE FROM public.posts WHERE creator_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('posts', v_n);

  DELETE FROM public.follows WHERE follower_id = _user_id OR following_id = _user_id;
  DELETE FROM public.subscriptions WHERE creator_id = _user_id OR subscriber_id = _user_id;
  DELETE FROM public.notifications WHERE user_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('notifications', v_n);
  -- Other people's notifications about this account stay, with no link to it and without the text
  -- copied from it (a comment's first 140 characters, a post caption).
  UPDATE public.notifications SET actor_id = NULL, body = NULL WHERE actor_id = _user_id;

  DELETE FROM public.video_normalization_claims WHERE claimed_by = _user_id;

  -- Premium: lifecycle rows and saved card authorisations go; paid grants were kept above.
  DELETE FROM public.premium_subscription_secrets WHERE user_id = _user_id;
  DELETE FROM public.premium_subscriptions WHERE user_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('premium_subscriptions', v_n);

  DELETE FROM public.premium_grants WHERE creator_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('premium_grants', v_n);

  DELETE FROM public.promo_redemptions WHERE user_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('promo_redemptions', v_n);

  -- Collab mirror: the blocker proved, under the table lock taken at the start, that no row is
  -- funded, release-pending or paying out.
  DELETE FROM public.collab_escrow_state e
   WHERE e.creator_id = _user_id
      OR e.raw ->> 'influencer_id' = _user_id::text;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('collab_escrow_state', v_n);

  DELETE FROM public.booking_invite_emails WHERE creator_id = _user_id;
  DELETE FROM public.directory_sync_log WHERE creator_id = _user_id;
  DELETE FROM public.payout_email_sync WHERE creator_id = _user_id;

  -- Email send log rows for the account's addresses. Opt-outs stay.
  DELETE FROM public.email_send_log
   WHERE lower(recipient_email) = ANY (COALESCE(v_emails, ARRAY[]::text[]));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('email_send_log', v_n);

  -- Roles, the creator's own brand copy, and the profile itself.
  DELETE FROM public.user_roles WHERE user_id = _user_id;
  DELETE FROM public.brand_identities WHERE user_id = _user_id;
  DELETE FROM public.profiles WHERE id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('profiles', v_n);

  RETURN jsonb_build_object('ok', true, 'deleted', v_counts);
END;
$$;


--
-- Name: detach_account_from_chats(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.detach_account_from_chats(_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    SET row_security TO 'off'
    AS $$
DECLARE
  v_n bigint;
  v_conversations uuid[];
  v_counts jsonb := '{}'::jsonb;
BEGIN
  -- Every conversation the account is in or started, before its participation goes.
  SELECT array_agg(DISTINCT c.id)
    INTO v_conversations
    FROM public.conversations c
   WHERE c.created_by = _user_id
      OR c.id IN (SELECT p.conversation_id FROM public.conversation_participants p WHERE p.user_id = _user_id);

  -- A conversation the account started, with others in it, passes to one of them (the earliest to
  -- join, then the lowest id, so the choice is stable).
  UPDATE public.conversations c
     SET created_by = (
           SELECT p.user_id
             FROM public.conversation_participants p
            WHERE p.conversation_id = c.id AND p.user_id <> _user_id
            ORDER BY p.joined_at, p.user_id
            LIMIT 1)
   WHERE c.created_by = _user_id
     AND EXISTS (SELECT 1 FROM public.conversation_participants p
                  WHERE p.conversation_id = c.id AND p.user_id <> _user_id);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('conversations_handed_over', v_n);

  -- The account's own messages, and its participation. Other people's messages stay.
  DELETE FROM public.messages WHERE sender_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('messages', v_n);

  DELETE FROM public.conversation_participants WHERE user_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('conversation_participants', v_n);

  -- Only the conversations of this account that are left with nobody in them.
  DELETE FROM public.conversations c
   WHERE c.id = ANY (COALESCE(v_conversations, ARRAY[]::uuid[]))
     AND NOT EXISTS (SELECT 1 FROM public.conversation_participants p WHERE p.conversation_id = c.id);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('conversations', v_n);

  RETURN v_counts;
END;
$$;


--
-- Name: premium_subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.premium_subscriptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    environment text DEFAULT 'live'::text NOT NULL,
    plan text DEFAULT 'free'::text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    billing_interval text,
    payment_method text,
    payment_channel text,
    currency text,
    amount_paid numeric,
    started_at timestamp with time zone,
    current_period_start timestamp with time zone,
    current_period_end timestamp with time zone,
    expires_at timestamp with time zone,
    auto_renew boolean DEFAULT false NOT NULL,
    cancel_at_period_end boolean DEFAULT false NOT NULL,
    pending_plan text,
    pending_billing text,
    pending_effective_at timestamp with time zone,
    pending_requested_at timestamp with time zone,
    previous_plan text,
    previous_plan_ended_at timestamp with time zone,
    payment_failed_at timestamp with time zone,
    paystack_customer_code text,
    paystack_subscription_code text,
    paystack_email_token text,
    paystack_plan_code text,
    paystack_card_brand text,
    paystack_card_last4 text,
    paystack_next_payment_date timestamp with time zone,
    last_payment_reference text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT premium_subscriptions_billing_interval_check CHECK ((billing_interval = ANY (ARRAY['monthly'::text, 'yearly'::text]))),
    CONSTRAINT premium_subscriptions_payment_method_check CHECK ((payment_method = ANY (ARRAY['paystack'::text, 'promo'::text]))),
    CONSTRAINT premium_subscriptions_pending_billing_check CHECK ((pending_billing = ANY (ARRAY['monthly'::text, 'yearly'::text]))),
    CONSTRAINT premium_subscriptions_pending_plan_check CHECK ((pending_plan = ANY (ARRAY['free'::text, 'premium'::text]))),
    CONSTRAINT premium_subscriptions_plan_check CHECK ((plan = ANY (ARRAY['free'::text, 'premium'::text]))),
    CONSTRAINT premium_subscriptions_status_check CHECK ((status = ANY (ARRAY['active'::text, 'past_due'::text, 'canceled'::text])))
);


--
-- Name: TABLE premium_subscriptions; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.premium_subscriptions IS 'Creator Premium lifecycle, one row per (user_id, environment). The ''live'' row is mirrored into profiles.is_premium / verified / premium_expires_at by sync_profile_from_premium.';


--
-- Name: COLUMN premium_subscriptions.amount_paid; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.premium_subscriptions.amount_paid IS 'Last payment in major units (KES or USD).';


--
-- Name: COLUMN premium_subscriptions.expires_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.premium_subscriptions.expires_at IS 'Always equal to current_period_end (kept for parity with SokoSauti).';


--
-- Name: COLUMN premium_subscriptions.auto_renew; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.premium_subscriptions.auto_renew IS 'Single source of truth for "Paystack will charge at period end"; cancel_at_period_end is informational.';


--
-- Name: COLUMN premium_subscriptions.payment_failed_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.premium_subscriptions.payment_failed_at IS 'Last failed renewal charge (invoice.payment_failed). Survives a settle to Free; cleared by a successful activation.';


--
-- Name: COLUMN premium_subscriptions.last_payment_reference; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.premium_subscriptions.last_payment_reference IS 'Paystack reference of the last applied payment; a retried activation of the same reference never extends the period twice.';


--
-- Name: ensure_premium_row(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.ensure_premium_row(_user_id uuid) RETURNS public.premium_subscriptions
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    SET row_security TO 'off'
    AS $$
DECLARE
  s public.premium_subscriptions%ROWTYPE;
BEGIN
  IF _user_id IS NULL THEN
    RAISE EXCEPTION 'ensure_premium_row: _user_id is required';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(_user_id::text || ':premium:live', 0));
  SELECT * INTO s FROM public.premium_subscriptions WHERE user_id = _user_id AND environment = 'live';
  IF FOUND THEN
    RETURN s;
  END IF;
  INSERT INTO public.premium_subscriptions (user_id, environment, plan, status)
  VALUES (_user_id, 'live', 'free', 'active')
  ON CONFLICT (user_id, environment) DO NOTHING;
  SELECT * INTO s FROM public.premium_subscriptions WHERE user_id = _user_id AND environment = 'live';
  RETURN s;
END;
$$;


--
-- Name: extend_report_action(uuid, uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.extend_report_action(_report_id uuid, _token uuid, _seconds integer) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  UPDATE public.content_reports
     SET working_until = now() + make_interval(secs => GREATEST(1, LEAST(COALESCE(_seconds, 60), 3600)))
   WHERE id = _report_id AND working_token = _token;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'lease_lost' USING ERRCODE = 'P0001';
  END IF;
END;
$$;


--
-- Name: fail_brand_ad_copy(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fail_brand_ad_copy(p_asset uuid, p_error text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  c public.brand_ad_copies%ROWTYPE;
BEGIN
  SELECT * INTO c FROM public.brand_ad_copies WHERE asset_id = p_asset FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'absent';
  END IF;
  IF c.status <> 'copying' THEN
    RETURN c.status;
  END IF;
  INSERT INTO public.storage_cleanup_queue (bucket_id, path, next_attempt_at)
    SELECT 'brand-ads', f->>'path', now() + interval '1 hour' FROM jsonb_array_elements(c.files) f WHERE f ? 'path'
  ON CONFLICT (bucket_id, path) DO UPDATE SET next_attempt_at = EXCLUDED.next_attempt_at
    WHERE storage_cleanup_queue.next_attempt_at < EXCLUDED.next_attempt_at;
  UPDATE public.brand_ad_copies
     SET status = 'failed', files = '[]'::jsonb, last_error = left(COALESCE(p_error, 'failed'), 300),
         updated_at = now()
   WHERE asset_id = p_asset;
  RETURN 'failed';
END;
$$;


--
-- Name: finish_brand_ad_copy(uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.finish_brand_ad_copy(p_asset uuid, p_files jsonb) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  c public.brand_ad_copies%ROWTYPE;
BEGIN
  SELECT * INTO c FROM public.brand_ad_copies WHERE asset_id = p_asset FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'absent';
  END IF;
  IF c.status = 'copying' AND c.files = p_files THEN
    UPDATE public.brand_ad_copies SET status = 'ready', last_error = NULL, updated_at = now()
     WHERE asset_id = p_asset;
    RETURN 'ready';
  END IF;
  IF c.status = 'purged' AND jsonb_typeof(p_files) = 'array' THEN
    INSERT INTO public.storage_cleanup_queue (bucket_id, path)
      SELECT 'brand-ads', f->>'path' FROM jsonb_array_elements(p_files) f
       WHERE left(COALESCE(f->>'path', ''), length(c.sokosauti_brand_user_id || '/' || p_asset::text || '/'))
             = c.sokosauti_brand_user_id || '/' || p_asset::text || '/'
    ON CONFLICT (bucket_id, path) DO NOTHING;
  END IF;
  RETURN c.status;
END;
$$;


--
-- Name: frozen_booked_media(text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.frozen_booked_media(p_names text[]) RETURNS text[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT COALESCE(array_agg(DISTINCT n ORDER BY n), '{}'::text[])
    FROM unnest(COALESCE(p_names, '{}'::text[])) n
   WHERE public.is_booked_media(n);
$$;


--
-- Name: guard_booked_post_delete(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_booked_post_delete() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.post_bookings b
        WHERE b.post_id = OLD.id AND b.removed_at IS NULL AND b.booking_state IN ('open', 'paid')) THEN
    RAISE EXCEPTION 'booked_post_locked' USING ERRCODE = '42501';
  END IF;
  UPDATE public.post_bookings
     SET removed_at = now(),
         removed_reason = COALESCE(removed_reason,
                                   CASE WHEN auth.uid() = OLD.creator_id THEN 'creator' ELSE 'unknown' END),
         updated_at = now()
   WHERE post_id = OLD.id AND removed_at IS NULL
     AND EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = OLD.creator_id);
  RETURN OLD;
END;
$$;


--
-- Name: guard_booked_post_edit(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_booked_post_edit() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.post_bookings b
                  WHERE b.post_id = OLD.id AND b.removed_at IS NULL
                    AND b.booking_state IN ('open', 'paid')) THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.creator_id, NEW.type, NEW.title, NEW.caption, NEW.cover_url, NEW.slides, NEW.collab_brand)
     IS DISTINCT FROM
     (OLD.id, OLD.creator_id, OLD.type, OLD.title, OLD.caption, OLD.cover_url, OLD.slides, OLD.collab_brand) THEN
    RAISE EXCEPTION 'booked_post_locked' USING ERRCODE = '42501';
  END IF;
  IF OLD.video_normalized IS TRUE AND NEW.video_normalized IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'booked_post_locked' USING ERRCODE = '42501';
  END IF;
  IF NEW.media_url IS NOT DISTINCT FROM OLD.media_url AND NEW.trailer_url IS NOT DISTINCT FROM OLD.trailer_url THEN
    RETURN NEW;
  END IF;
  IF OLD.video_normalized IS FALSE AND NEW.video_normalized IS TRUE
     AND OLD.type IN ('Video', 'Reel')
     AND NEW.media_url ~ ('^' || OLD.creator_id::text || '/[0-9]+-norm\.mp4$')
     AND NEW.trailer_url IS NOT DISTINCT FROM NEW.media_url
     AND NOT EXISTS (SELECT 1 FROM public.post_bookings b
                      WHERE b.post_id = OLD.id AND b.review_status IN ('approved', 'launched')) THEN
    UPDATE public.post_bookings
       SET files = CASE WHEN NEW.media_url = ANY (files) THEN files ELSE files || NEW.media_url END,
           files_by_role = files_by_role || jsonb_build_object('media', NEW.media_url, 'trailer', NEW.trailer_url),
           live_media_changed_at = now(),
           updated_at = now()
     WHERE post_id = OLD.id;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'booked_post_locked' USING ERRCODE = '42501';
END;
$_$;


--
-- Name: guard_premium_downgrade(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_premium_downgrade() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
BEGIN
  IF OLD.plan IS DISTINCT FROM 'free' AND NEW.plan = 'free'
     AND OLD.status = 'active'
     AND COALESCE(OLD.current_period_end, OLD.expires_at) > now() THEN
    RAISE EXCEPTION 'Cannot move Premium to Free before its paid period ends (%).', COALESCE(OLD.current_period_end, OLD.expires_at);
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: handle_new_user(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  base_handle TEXT;
  final_handle TEXT;
  i INT := 0;
BEGIN
  base_handle := COALESCE(
    NEW.raw_user_meta_data->>'handle',
    split_part(NEW.email, '@', 1),
    'creator'
  );
  base_handle := regexp_replace(lower(base_handle), '[^a-z0-9_]', '', 'g');
  IF base_handle = '' THEN base_handle := 'creator'; END IF;
  final_handle := base_handle;
  WHILE EXISTS (SELECT 1 FROM public.profiles WHERE handle = final_handle) LOOP
    i := i + 1;
    final_handle := base_handle || i::text;
  END LOOP;
  INSERT INTO public.profiles (id, handle, display_name, avatar_url)
  VALUES (
    NEW.id,
    final_handle,
    COALESCE(NEW.raw_user_meta_data->>'display_name', NEW.raw_user_meta_data->>'full_name', final_handle),
    NEW.raw_user_meta_data->>'avatar_url'
  );
  RETURN NEW;
END; $$;


--
-- Name: has_follow_link(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_follow_link(_a uuid, _b uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.follows
    WHERE (follower_id = _a AND following_id = _b)
       OR (follower_id = _b AND following_id = _a)
  )
$$;


--
-- Name: has_role(uuid, public.app_role); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_role(_user_id uuid, _role public.app_role) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role)
$$;


--
-- Name: increment_post_views(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.increment_post_views(_post_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _viewer uuid := auth.uid();
  _inserted boolean := false;
BEGIN
  IF _viewer IS NULL THEN
    -- Anonymous: count once per session-less call (still increments)
    UPDATE public.posts SET views = COALESCE(views, 0) + 1 WHERE id = _post_id;
    RETURN;
  END IF;

  INSERT INTO public.post_views (post_id, viewer_id)
  VALUES (_post_id, _viewer)
  ON CONFLICT (post_id, viewer_id) DO NOTHING;

  GET DIAGNOSTICS _inserted = ROW_COUNT;
  IF _inserted THEN
    UPDATE public.posts SET views = COALESCE(views, 0) + 1 WHERE id = _post_id;
  END IF;
END;
$$;


--
-- Name: increment_post_views(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.increment_post_views(_post_id uuid, _anon_key text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _viewer uuid := auth.uid();
  _inserted bigint := 0;
BEGIN
  IF _viewer IS NOT NULL THEN
    INSERT INTO public.post_views (post_id, viewer_id)
    VALUES (_post_id, _viewer)
    ON CONFLICT (post_id, viewer_id) DO NOTHING;
    GET DIAGNOSTICS _inserted = ROW_COUNT;
    IF _inserted > 0 THEN
      UPDATE public.posts SET views = COALESCE(views, 0) + 1 WHERE id = _post_id;
    END IF;
    RETURN;
  END IF;

  IF _anon_key IS NULL OR length(_anon_key) < 8 THEN
    -- No stable anon identifier; do nothing to prevent inflation from refreshes.
    RETURN;
  END IF;

  INSERT INTO public.post_anon_views (post_id, anon_key)
  VALUES (_post_id, _anon_key)
  ON CONFLICT (post_id, anon_key) DO NOTHING;
  GET DIAGNOSTICS _inserted = ROW_COUNT;
  IF _inserted > 0 THEN
    UPDATE public.posts SET views = COALESCE(views, 0) + 1 WHERE id = _post_id;
  END IF;
END;
$$;


--
-- Name: is_booked_media(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_booked_media(p_name text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.post_bookings
     WHERE files @> ARRAY[p_name]
       AND (removed_at IS NULL
            OR (files_released_at IS NULL
                AND COALESCE(removed_reason, 'unknown') NOT IN ('moderation', 'child_safety'))));
$$;


--
-- Name: is_conversation_member(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_conversation_member(_conversation_id uuid, _user_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT _user_id IS NOT NULL
     AND _user_id = auth.uid()
     AND EXISTS (
       SELECT 1 FROM public.conversation_participants
        WHERE conversation_id = _conversation_id AND user_id = _user_id)
$$;


--
-- Name: is_handle_available(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_handle_available(_handle text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE lower(handle) = lower(_handle)
  );
$$;


--
-- Name: is_suspended(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_suspended(_user_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT _user_id IS NOT NULL
     AND _user_id = auth.uid()
     AND EXISTS (SELECT 1 FROM public.account_suspensions WHERE user_id = _user_id)
$$;


--
-- Name: normalize_staging_path_ok(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.normalize_staging_path_ok(p_name text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
  SELECT auth.uid() IS NOT NULL
     AND p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.mp4$'
     AND EXISTS (
       SELECT 1 FROM public.video_normalization_claims c
        WHERE c.claimed_by = auth.uid()
          AND c.claimed_by::text = split_part(p_name, '/', 1)
          AND c.post_id::text = split_part(p_name, '/', 2)
          AND c.claim_token::text || '.mp4' = split_part(p_name, '/', 3)
          AND c.expires_at > now())
$_$;


--
-- Name: notify_on_comment(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_on_comment() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE _owner UUID; _pref BOOLEAN;
BEGIN
  SELECT creator_id INTO _owner FROM public.posts WHERE id = NEW.post_id;
  IF _owner IS NULL OR _owner = NEW.user_id THEN RETURN NEW; END IF;
  SELECT notif_comments INTO _pref FROM public.profiles WHERE id = _owner;
  IF _pref IS DISTINCT FROM false THEN
    INSERT INTO public.notifications(user_id, actor_id, type, post_id, body)
    VALUES (_owner, NEW.user_id, 'comment', NEW.post_id, LEFT(NEW.body, 140));
  END IF;
  RETURN NEW;
END $$;


--
-- Name: notify_on_follow(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_on_follow() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE _pref BOOLEAN;
BEGIN
  IF NEW.following_id = NEW.follower_id THEN RETURN NEW; END IF;
  SELECT notif_follows INTO _pref FROM public.profiles WHERE id = NEW.following_id;
  IF _pref IS DISTINCT FROM false THEN
    INSERT INTO public.notifications(user_id, actor_id, type)
    VALUES (NEW.following_id, NEW.follower_id, 'follow');
  END IF;
  RETURN NEW;
END $$;


--
-- Name: notify_on_like(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_on_like() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE _owner UUID; _pref BOOLEAN;
BEGIN
  SELECT creator_id INTO _owner FROM public.posts WHERE id = NEW.post_id;
  IF _owner IS NULL OR _owner = NEW.user_id THEN RETURN NEW; END IF;
  SELECT notif_likes INTO _pref FROM public.profiles WHERE id = _owner;
  IF _pref IS DISTINCT FROM false THEN
    INSERT INTO public.notifications(user_id, actor_id, type, post_id)
    VALUES (_owner, NEW.user_id, 'like', NEW.post_id);
  END IF;
  RETURN NEW;
END $$;


--
-- Name: notify_on_subscribe(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_on_subscribe() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF NEW.subscriber_id = NEW.creator_id THEN RETURN NEW; END IF;
  INSERT INTO public.notifications(user_id, actor_id, type)
  VALUES (NEW.creator_id, NEW.subscriber_id, 'subscribe');
  RETURN NEW;
END $$;


--
-- Name: one_direct_chat_per_pair(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.one_direct_chat_per_pair() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_members uuid[];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = NEW.conversation_id AND NOT c.is_group) THEN
    RETURN NULL;
  END IF;
  SELECT array_agg(p.user_id ORDER BY p.user_id) INTO v_members
    FROM public.conversation_participants p
   WHERE p.conversation_id = NEW.conversation_id;
  IF coalesce(cardinality(v_members), 0) <> 2 THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('one_direct_chat_per_pair:' || v_members[1]::text || ':' || v_members[2]::text, 0));
  IF EXISTS (
    SELECT 1
      FROM public.conversation_participants a
      JOIN public.conversation_participants b
        ON b.conversation_id = a.conversation_id AND b.user_id = v_members[2]
      JOIN public.conversations c ON c.id = a.conversation_id AND NOT c.is_group
     WHERE a.user_id = v_members[1]
       AND a.conversation_id <> NEW.conversation_id) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', CONSTRAINT = 'one_direct_chat_per_pair',
      MESSAGE = 'these two accounts already have a direct chat';
  END IF;
  RETURN NULL;
END
$$;


--
-- Name: one_live_claim_per_helper(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.one_live_claim_per_helper() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('one_live_claim_per_helper:' || NEW.claimed_by::text, 0));
  IF EXISTS (SELECT 1 FROM public.video_normalization_claims c
              WHERE c.claimed_by = NEW.claimed_by
                AND c.post_id <> NEW.post_id
                AND c.expires_at > now()) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', CONSTRAINT = 'one_live_claim_per_helper',
      MESSAGE = 'a helper holds one live claim at a time';
  END IF;
  RETURN NEW;
END
$$;


--
-- Name: paystack_event_keep_payload(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.paystack_event_keep_payload(_payload jsonb) RETURNS jsonb
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'event', _payload -> 'event',
    'data', jsonb_strip_nulls(jsonb_build_object(
      'reference', _payload #> '{data,reference}',
      'transaction_reference', _payload #> '{data,transaction_reference}',
      'status', _payload #> '{data,status}',
      'amount', _payload #> '{data,amount}',
      'currency', _payload #> '{data,currency}',
      'paid_at', _payload #> '{data,paid_at}'
    ))
  ));
$$;


--
-- Name: protect_brand_identity_username(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_brand_identity_username() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  NEW.brand_username := lower(NEW.brand_username);
  IF EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE lower(p.handle) = lower(NEW.brand_username)
      AND p.id <> NEW.user_id
  ) THEN
    RAISE EXCEPTION 'That username is already owned by another account';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: protect_brand_profile_handle(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_brand_profile_handle() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF current_setting('request.jwt.claim.role', true) IS DISTINCT FROM 'service_role'
     AND TG_OP = 'UPDATE'
     AND EXISTS (SELECT 1 FROM public.brand_identities WHERE user_id = OLD.id)
     AND NEW.handle IS DISTINCT FROM OLD.handle THEN
    RAISE EXCEPTION 'Brand usernames are managed on SokoSauti.com';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.brand_identities b
    WHERE lower(b.brand_username) = lower(NEW.handle)
      AND b.user_id <> NEW.id
  ) THEN
    RAISE EXCEPTION 'That username is reserved by a linked brand';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: protect_profile_sensitive_fields(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_profile_sensitive_fields() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
BEGIN
  IF current_setting('request.jwt.claim.role', true) = 'service_role'
     OR current_user IN ('postgres', 'supabase_admin', 'service_role')
  THEN
    RETURN NEW;
  END IF;
  NEW.verified := OLD.verified;
  NEW.is_premium := OLD.is_premium;
  NEW.tier := OLD.tier;
  NEW.verification_status := OLD.verification_status;
  NEW.verified_at := OLD.verified_at;
  NEW.verification_requested_at := OLD.verification_requested_at;
  NEW.premium_expires_at := OLD.premium_expires_at;
  NEW.disabled := OLD.disabled;
  RETURN NEW;
END;
$$;


--
-- Name: protect_profile_sensitive_insert(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_profile_sensitive_insert() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF current_setting('request.jwt.claim.role', true) = 'service_role'
     OR current_user IN ('postgres', 'supabase_admin', 'service_role')
  THEN
    RETURN NEW;
  END IF;
  NEW.verified := false;
  NEW.is_premium := false;
  NEW.tier := 'Starter';
  NEW.verification_status := 'none';
  NEW.verified_at := NULL;
  NEW.verification_requested_at := NULL;
  NEW.premium_expires_at := NULL;
  NEW.disabled := false;
  RETURN NEW;
END
$$;


--
-- Name: purge_brand_ad_copy(uuid, text, text, boolean, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.purge_brand_ad_copy(p_asset uuid, p_reason text, p_notice text DEFAULT NULL::text, p_moderator boolean DEFAULT false, p_report uuid DEFAULT NULL::uuid) RETURNS text[]
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  c public.brand_ad_copies%ROWTYPE;
  paths text[];
BEGIN
  IF p_reason IS NULL OR p_reason NOT IN ('brand_deleted', 'brand_account_deleted', 'refunded', 'expired',
       'moderation', 'child_safety', 'creator_suspended', 'creator_deleted', 'unknown_to_sokosauti', 'admin')
     OR (p_notice IS NOT NULL AND p_notice NOT IN ('moderation', 'child_safety', 'creator_suspended')) THEN
    RAISE EXCEPTION 'bad_reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO c FROM public.brand_ad_copies WHERE asset_id = p_asset FOR UPDATE;
  IF NOT FOUND OR c.status = 'purged' THEN
    RETURN ARRAY[]::text[];
  END IF;
  IF c.hold_until > now() AND NOT COALESCE(p_moderator, false) THEN
    RAISE EXCEPTION 'held_for_report' USING ERRCODE = '55006';
  END IF;
  paths := ARRAY(SELECT DISTINCT f->>'path' FROM jsonb_array_elements(c.files) f WHERE f ? 'path');
  IF c.status = 'copying' THEN
    INSERT INTO public.storage_cleanup_queue (bucket_id, path, next_attempt_at)
      SELECT 'brand-ads', p, now() + interval '1 hour' FROM unnest(paths) p
    ON CONFLICT (bucket_id, path) DO UPDATE SET next_attempt_at = EXCLUDED.next_attempt_at
      WHERE storage_cleanup_queue.next_attempt_at < EXCLUDED.next_attempt_at;
  ELSE
    INSERT INTO public.storage_cleanup_queue (bucket_id, path)
      SELECT 'brand-ads', p FROM unnest(paths) p
    ON CONFLICT (bucket_id, path) DO NOTHING;
  END IF;
  UPDATE public.brand_ad_copies
     SET status = 'purged', files = '[]'::jsonb, purged_reason = p_reason, purged_at = now(),
         notice_reason = COALESCE(p_notice, notice_reason),
         notice_report_id = CASE WHEN p_notice IS NOT NULL THEN p_report ELSE notice_report_id END,
         hold_until = NULL, updated_at = now()
   WHERE asset_id = p_asset;
  RETURN paths;
END;
$$;


--
-- Name: queue_account_storage(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.queue_account_storage(_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    SET row_security TO 'off'
    AS $_$
DECLARE
  v_n bigint;
BEGIN
  INSERT INTO public.storage_cleanup_queue (bucket_id, path)
  SELECT o.bucket_id, o.name
    FROM storage.objects o
   WHERE o.bucket_id IN ('creator-media')
     AND (starts_with(o.name, _user_id::text || '/')
          OR starts_with(o.name, 'avatars/' || _user_id::text || '/')
          OR o.name IN (SELECT t.trailer_url
                          FROM public.posts t
                         WHERE t.creator_id = _user_id
                           AND t.video_normalized
                           AND t.trailer_url ~ '^[0-9a-f-]{36}/[0-9]+-norm\.mp4$'))
     AND NOT EXISTS (
           SELECT 1
             FROM public.posts p
            CROSS JOIN LATERAL unnest(ARRAY[p.cover_url, p.media_url, p.trailer_url] || p.slides) AS u(path)
            WHERE p.creator_id <> _user_id
              AND u.path = o.name)
  ON CONFLICT (bucket_id, path) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('storage_objects_queued', v_n);
END;
$_$;


--
-- Name: queue_deleted_brand_ad_copy(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.queue_deleted_brand_ad_copy() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  INSERT INTO public.storage_cleanup_queue (bucket_id, path)
    SELECT 'brand-ads', f->>'path' FROM jsonb_array_elements(OLD.files) f WHERE f ? 'path'
  ON CONFLICT (bucket_id, path) DO NOTHING;
  RETURN OLD;
END;
$$;


--
-- Name: record_post_view(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_post_view(_post_id uuid, _viewer_id uuid DEFAULT NULL::uuid, _anon_key text DEFAULT NULL::text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  _inserted integer := 0;
  _views integer := 0;
BEGIN
  IF _viewer_id IS NOT NULL THEN
    INSERT INTO public.post_views (post_id, viewer_id)
    VALUES (_post_id, _viewer_id)
    ON CONFLICT (post_id, viewer_id) DO NOTHING;
    GET DIAGNOSTICS _inserted = ROW_COUNT;
  ELSIF _anon_key IS NOT NULL AND length(_anon_key) >= 8 THEN
    INSERT INTO public.post_anon_views (post_id, anon_key)
    VALUES (_post_id, _anon_key)
    ON CONFLICT (post_id, anon_key) DO NOTHING;
    GET DIAGNOSTICS _inserted = ROW_COUNT;
  END IF;

  IF _inserted > 0 THEN
    UPDATE public.posts
    SET views = (
      SELECT count(*)::integer FROM public.post_views WHERE post_id = _post_id
    ) + (
      SELECT count(*)::integer FROM public.post_anon_views WHERE post_id = _post_id
    )
    WHERE id = _post_id
    RETURNING views INTO _views;
  ELSE
    SELECT COALESCE(views, 0) INTO _views
    FROM public.posts
    WHERE id = _post_id;
  END IF;

  RETURN COALESCE(_views, 0);
END;
$$;


--
-- Name: record_report_action(uuid, uuid, text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_report_action(_report_id uuid, _moderator uuid, _action text, _note text, _reference text, _detail text) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_status text;
  v_new_status text;
  v_reason text;
BEGIN
  SELECT status, reason INTO v_status, v_reason
    FROM public.content_reports WHERE id = _report_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'report_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF _action NOT IN ('removed', 'suspended', 'dismissed', 'reported_to_authorities', 'escalated') THEN
    RAISE EXCEPTION 'unknown_action' USING ERRCODE = '22023';
  END IF;
  IF v_status = 'dismissed' THEN
    RAISE EXCEPTION 'report_dismissed' USING ERRCODE = 'P0001';
  END IF;
  IF _action = 'dismissed' AND v_status <> 'open' THEN
    RAISE EXCEPTION 'report_not_open' USING ERRCODE = 'P0001';
  END IF;
  v_new_status := CASE _action WHEN 'dismissed' THEN 'dismissed' WHEN 'escalated' THEN v_status ELSE 'actioned' END;
  UPDATE public.content_reports
     SET status = v_new_status,
         action_taken = _action,
         reason = CASE WHEN _action = 'escalated' THEN 'child_safety' ELSE reason END,
         reviewed_by = _moderator,
         reviewed_at = now(),
         admin_note = COALESCE(NULLIF(btrim(_note), ''), admin_note),
         authority_reference = CASE WHEN _action = 'reported_to_authorities'
                                    THEN left(btrim(_reference), 200) ELSE authority_reference END,
         history = history || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
           'action', _action,
           'by', _moderator,
           'at', now(),
           'note', NULLIF(btrim(_note), ''),
           'reference', CASE WHEN _action = 'reported_to_authorities' THEN left(btrim(_reference), 200) END,
           'detail', NULLIF(btrim(_detail), ''),
           'reason_was', CASE WHEN _action = 'escalated' THEN v_reason END)))
   WHERE id = _report_id;
  RETURN jsonb_build_object('status', v_new_status, 'action_taken', _action);
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'child_safety_already_open' USING ERRCODE = 'P0001';
END;
$$;


--
-- Name: record_watch_session(uuid, integer, integer, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_watch_session(_post_id uuid, _watched_ms integer, _duration_ms integer, _completed boolean DEFAULT false) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  w integer := greatest(0, least(coalesce(_watched_ms, 0), 600000));
  d integer := greatest(0, least(coalesce(_duration_ms, 0), 3600000));
  is_skip boolean;
BEGIN
  IF w < 300 THEN
    RETURN;
  END IF;
  -- A "skip" is a session where the viewer bailed within the first 3 seconds
  -- (or before 15% of a short clip) — a strong negative attention signal.
  is_skip := w < 3000 OR (d > 0 AND w::numeric / d < 0.15);

  UPDATE public.posts
     SET watch_sessions = watch_sessions + 1,
         watch_ms = watch_ms + w,
         watch_completions = watch_completions + CASE WHEN coalesce(_completed, false) OR (d > 0 AND w::numeric / d >= 0.85) THEN 1 ELSE 0 END,
         watch_skips = watch_skips + CASE WHEN is_skip THEN 1 ELSE 0 END
   WHERE id = _post_id;
END;
$$;


--
-- Name: reject_suspended_author(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reject_suspended_author() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_author uuid := (to_jsonb(NEW) ->> TG_ARGV[0])::uuid;
BEGIN
  IF v_author IS NOT NULL AND EXISTS (SELECT 1 FROM public.account_suspensions WHERE user_id = v_author) THEN
    RAISE EXCEPTION 'account_suspended' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: reject_suspended_delete(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reject_suspended_delete() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.account_suspensions WHERE user_id = auth.uid()) THEN
    RAISE EXCEPTION 'account_suspended' USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END;
$$;


--
-- Name: reject_suspended_profile_edit(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reject_suspended_profile_edit() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND (NEW.display_name, NEW.handle, NEW.bio, NEW.avatar_url, NEW.cover_url)
       IS DISTINCT FROM (OLD.display_name, OLD.handle, OLD.bio, OLD.avatar_url, OLD.cover_url)
     AND EXISTS (SELECT 1 FROM public.account_suspensions WHERE user_id = OLD.id) THEN
    RAISE EXCEPTION 'account_suspended' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: release_booked_files(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.release_booked_files(p_limit integer DEFAULT 50) RETURNS integer
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT (public.release_booked_files_detail(p_limit) ->> 'released')::integer;
$$;


--
-- Name: release_booked_files_detail(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.release_booked_files_detail(p_limit integer DEFAULT 50) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  r record;
  v_settled integer := 0;
  v_licence integer := 0;
  v_rights integer := 0;
  v_held integer := 0;
  v_waiting integer := 0;
  v_backlog integer := 0;
BEGIN
  FOR r IN
    SELECT b.post_id, b.files, public.booked_release_reason(b) AS why
      FROM public.post_bookings b
     WHERE b.removed_at IS NOT NULL AND b.files_released_at IS NULL
       AND public.booked_release_reason(b) IS NOT NULL
       AND NOT public.booked_files_held(b.post_id, b.creator_id, b.deliverable_id, b.files)
     ORDER BY b.removed_at
     LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 500))
     FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.post_bookings SET files_released_at = now(), updated_at = now() WHERE post_id = r.post_id;
    INSERT INTO public.storage_cleanup_queue (bucket_id, path)
      SELECT 'creator-media', f FROM unnest(r.files) f
    ON CONFLICT (bucket_id, path) DO NOTHING;
    IF r.why = 'licence_ended' THEN
      v_licence := v_licence + 1;
    ELSIF r.why = 'rights_ended' THEN
      v_rights := v_rights + 1;
    ELSE
      v_settled := v_settled + 1;
    END IF;
  END LOOP;
  SELECT count(*) FILTER (WHERE s.why IS NOT NULL AND s.held),
         count(*) FILTER (WHERE s.why IS NULL AND s.for_brand),
         count(*) FILTER (WHERE s.why IS NOT NULL AND NOT s.held)
    INTO v_held, v_waiting, v_backlog
    FROM (SELECT public.booked_release_reason(b) AS why,
                 public.booked_files_held(b.post_id, b.creator_id, b.deliverable_id, b.files) AS held,
                 (b.review_status IN ('approved', 'launched') AND b.notice_sent_at IS NOT NULL
                  AND COALESCE(b.removed_reason, 'unknown') NOT IN ('moderation', 'child_safety')) AS for_brand
            FROM public.post_bookings b
           WHERE b.removed_at IS NOT NULL AND b.files_released_at IS NULL) s;
  RETURN jsonb_build_object(
    'released', v_settled + v_licence + v_rights,
    'settled', v_settled,
    'licence_ended', v_licence,
    'rights_ended', v_rights,
    'held', v_held,
    'waiting', v_waiting,
    'backlog', v_backlog);
END;
$$;


--
-- Name: release_report_action(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.release_report_action(_report_id uuid, _token uuid) RETURNS void
    LANGUAGE sql
    SET search_path TO 'public', 'pg_temp'
    AS $$
  UPDATE public.content_reports
     SET working_until = NULL, working_token = NULL
   WHERE id = _report_id AND working_token = _token;
$$;


--
-- Name: revoke_user_sessions(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.revoke_user_sessions(_user_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_n integer := 0;
BEGIN
  IF to_regclass('auth.refresh_tokens') IS NOT NULL THEN
    EXECUTE 'DELETE FROM auth.refresh_tokens WHERE user_id = $1' USING _user_id::text;
  END IF;
  IF to_regclass('auth.sessions') IS NOT NULL THEN
    EXECUTE 'DELETE FROM auth.sessions WHERE user_id = $1' USING _user_id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
  END IF;
  RETURN v_n;
END;
$_$;


--
-- Name: settle_my_premium(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.settle_my_premium() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    SET row_security TO 'off'
    AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'unauthenticated');
  END IF;
  RETURN public.settle_premium_periods(v_user_id);
END;
$$;


--
-- Name: settle_premium_periods(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.settle_premium_periods(_user_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    SET row_security TO 'off'
    AS $$
DECLARE
  v_ended_now integer := 0;
  v_ended_grace integer := 0;
BEGIN
  -- Ends now: one-off payers (mobile money, bank, promo), scheduled moves to
  -- Free, and declined renewals. A later successful charge re-activates via
  -- charge.success.
  UPDATE public.premium_subscriptions
     SET previous_plan = plan,
         previous_plan_ended_at = COALESCE(current_period_end, expires_at),
         plan = 'free',
         status = 'active',
         expires_at = NULL,
         current_period_start = NULL,
         current_period_end = NULL,
         billing_interval = NULL,
         auto_renew = false,
         cancel_at_period_end = false,
         paystack_next_payment_date = NULL,
         pending_effective_at = NULL,
         pending_plan = CASE WHEN pending_plan = 'free' THEN NULL ELSE pending_plan END,
         pending_billing = CASE WHEN pending_plan = 'free' THEN NULL ELSE pending_billing END,
         pending_requested_at = CASE WHEN pending_plan = 'free' THEN NULL ELSE pending_requested_at END,
         updated_at = now()
   WHERE environment = 'live'
     AND plan = 'premium'
     AND status IN ('active', 'past_due', 'canceled')
     AND (_user_id IS NULL OR user_id = _user_id)
     AND COALESCE(current_period_end, expires_at) <= now()
     AND (pending_plan = 'free'
          OR status = 'past_due'
          OR payment_failed_at IS NOT NULL
          OR auto_renew = false);
  GET DIAGNOSTICS v_ended_now = ROW_COUNT;

  -- Grace: Paystack was expected to charge (a card renewal, or the start-dated
  -- subscription of a scheduled yearly -> monthly change) and nothing arrived in 7 days.
  UPDATE public.premium_subscriptions
     SET previous_plan = plan,
         previous_plan_ended_at = COALESCE(current_period_end, expires_at),
         plan = 'free',
         status = 'active',
         expires_at = NULL,
         current_period_start = NULL,
         current_period_end = NULL,
         billing_interval = NULL,
         auto_renew = false,
         cancel_at_period_end = false,
         paystack_next_payment_date = NULL,
         pending_effective_at = NULL,
         pending_plan = CASE WHEN pending_plan = 'free' THEN NULL ELSE pending_plan END,
         pending_billing = CASE WHEN pending_plan = 'free' THEN NULL ELSE pending_billing END,
         pending_requested_at = CASE WHEN pending_plan = 'free' THEN NULL ELSE pending_requested_at END,
         updated_at = now()
   WHERE environment = 'live'
     AND plan = 'premium'
     AND status = 'active'
     AND (_user_id IS NULL OR user_id = _user_id)
     AND auto_renew = true
     AND COALESCE(current_period_end, expires_at) <= now() - interval '7 days';
  GET DIAGNOSTICS v_ended_grace = ROW_COUNT;

  RETURN jsonb_build_object('ended', v_ended_now + v_ended_grace);
END;
$$;


--
-- Name: stamp_brand_ad_creator_deleted(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.stamp_brand_ad_creator_deleted() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NEW.creator_id IS NULL AND OLD.creator_id IS NOT NULL THEN
    NEW.creator_deleted_at := COALESCE(NEW.creator_deleted_at, now());
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: stamp_escrow_payout_paid_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.stamp_escrow_payout_paid_at() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NEW.payout_status IS DISTINCT FROM 'paid' THEN
    NEW.payout_paid_at := NULL;
  ELSIF TG_OP = 'INSERT' OR OLD.payout_status IS DISTINCT FROM 'paid' THEN
    NEW.payout_paid_at := now();
  ELSE
    NEW.payout_paid_at := COALESCE(OLD.payout_paid_at, now());
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: start_brand_ad_copy(uuid, text, uuid, uuid, uuid, uuid, text, jsonb, text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.start_brand_ad_copy(p_asset uuid, p_brand text, p_creator uuid, p_booking uuid, p_deliverable uuid, p_post uuid, p_media_kind text, p_files jsonb, p_sources text[]) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  c public.brand_ad_copies%ROWTYPE;
  v_prefix text := p_brand || '/' || p_asset::text || '/';
BEGIN
  IF p_asset IS NULL OR p_creator IS NULL OR p_booking IS NULL OR p_deliverable IS NULL
     OR jsonb_typeof(p_files) IS DISTINCT FROM 'array' OR jsonb_array_length(p_files) = 0
     OR p_media_kind IS NULL OR p_media_kind NOT IN ('image', 'carousel', 'video') THEN
    RAISE EXCEPTION 'invalid_copy_plan' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_files) f
              WHERE f->>'role' IS NULL OR f->>'role' NOT IN ('cover', 'media', 'trailer', 'slide')
                 OR left(COALESCE(f->>'path', ''), length(v_prefix)) <> v_prefix
                 OR (f->>'path') LIKE '%..%' OR f->>'source' IS NULL) THEN
    RAISE EXCEPTION 'invalid_copy_plan' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO c FROM public.brand_ad_copies WHERE asset_id = p_asset FOR UPDATE;
  IF FOUND THEN
    IF c.deliverable_id <> p_deliverable OR c.sokosauti_brand_user_id <> p_brand THEN
      RETURN jsonb_build_object('status', 'conflict');
    END IF;
    IF c.status = 'ready' THEN
      RETURN jsonb_build_object('status', 'ready', 'files', c.files, 'media_kind', c.media_kind);
    END IF;
    IF c.status = 'purged' THEN
      RETURN jsonb_build_object('status', 'purged', 'reason', c.purged_reason);
    END IF;
    INSERT INTO public.storage_cleanup_queue (bucket_id, path, next_attempt_at)
      SELECT 'brand-ads', o->>'path', now() + interval '1 hour' FROM jsonb_array_elements(c.files) o
       WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_files) n WHERE n->>'path' = o->>'path')
    ON CONFLICT (bucket_id, path) DO UPDATE SET next_attempt_at = EXCLUDED.next_attempt_at
      WHERE storage_cleanup_queue.next_attempt_at < EXCLUDED.next_attempt_at;
    UPDATE public.brand_ad_copies
       SET status = 'copying', files = p_files, source_paths = p_sources, media_kind = p_media_kind,
           source_post_id = COALESCE(p_post, source_post_id), copy_attempts = copy_attempts + 1,
           last_error = NULL, updated_at = now()
     WHERE asset_id = p_asset;
    RETURN jsonb_build_object('status', 'copying', 'files', p_files, 'media_kind', p_media_kind);
  END IF;
  BEGIN
    INSERT INTO public.brand_ad_copies (asset_id, sokosauti_brand_user_id, creator_id, booking_id,
                                        deliverable_id, source_post_id, media_kind, files, source_paths,
                                        copy_attempts)
    VALUES (p_asset, p_brand, p_creator, p_booking, p_deliverable, p_post, p_media_kind, p_files,
            p_sources, 1);
  EXCEPTION WHEN unique_violation THEN
    SELECT * INTO c FROM public.brand_ad_copies WHERE asset_id = p_asset;
    IF FOUND AND c.deliverable_id = p_deliverable AND c.sokosauti_brand_user_id = p_brand THEN
      RETURN jsonb_build_object('status', c.status, 'files', c.files, 'media_kind', c.media_kind);
    END IF;
    RETURN jsonb_build_object('status', 'conflict');
  END;
  RETURN jsonb_build_object('status', 'copying', 'files', p_files, 'media_kind', p_media_kind);
END;
$$;


--
-- Name: storage_cleanup_token_valid(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.storage_cleanup_token_valid(_token text) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_secret text;
BEGIN
  IF _token IS NULL OR length(_token) = 0 OR length(_token) > 512 THEN
    RETURN false;
  END IF;
  IF to_regclass('vault.decrypted_secrets') IS NULL THEN
    RETURN false;
  END IF;
  EXECUTE $q$SELECT decrypted_secret FROM vault.decrypted_secrets
             WHERE name = 'storage_cleanup_secret' LIMIT 1$q$
    INTO v_secret;
  IF v_secret IS NULL OR length(v_secret) = 0 THEN
    RETURN false;
  END IF;
  RETURN sha256(convert_to(_token, 'UTF8')) = sha256(convert_to(v_secret, 'UTF8'));
END;
$_$;


--
-- Name: sync_profile_from_premium(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sync_profile_from_premium() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    SET row_security TO 'off'
    AS $$
BEGIN
  IF NEW.environment = 'live' THEN
    PERFORM public.apply_premium_to_profile(NEW.user_id);
  END IF;
  RETURN NULL;
END;
$$;


--
-- Name: __drizzle_migrations; Type: TABLE; Schema: drizzle; Owner: -
--

CREATE TABLE drizzle.__drizzle_migrations (
    id integer NOT NULL,
    hash text NOT NULL,
    created_at bigint
);


--
-- Name: __drizzle_migrations_id_seq; Type: SEQUENCE; Schema: drizzle; Owner: -
--

CREATE SEQUENCE drizzle.__drizzle_migrations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: __drizzle_migrations_id_seq; Type: SEQUENCE OWNED BY; Schema: drizzle; Owner: -
--

ALTER SEQUENCE drizzle.__drizzle_migrations_id_seq OWNED BY drizzle.__drizzle_migrations.id;


--
-- Name: account_suspensions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.account_suspensions (
    user_id uuid NOT NULL,
    report_id uuid,
    reason text NOT NULL,
    suspended_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT account_suspensions_reason_length CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 200)))
);


--
-- Name: premium_grants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.premium_grants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    creator_id uuid NOT NULL,
    grant_type text NOT NULL,
    paystack_reference text,
    amount_cents integer,
    currency text,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    cancelled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT premium_grants_grant_type_check CHECK ((grant_type = ANY (ARRAY['promo_beta50'::text, 'paid'::text])))
);


--
-- Name: profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    handle text NOT NULL,
    display_name text NOT NULL,
    bio text DEFAULT ''::text,
    avatar_url text,
    verified boolean DEFAULT false NOT NULL,
    tier text DEFAULT 'Starter'::text NOT NULL,
    rate_photo integer DEFAULT 0,
    rate_reel integer DEFAULT 0,
    rate_video integer DEFAULT 0,
    categories text[] DEFAULT '{}'::text[],
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    is_premium boolean DEFAULT false NOT NULL,
    verification_status text DEFAULT 'none'::text NOT NULL,
    verification_requested_at timestamp with time zone,
    verified_at timestamp with time zone,
    accepted_privacy_at timestamp with time zone,
    accepted_terms_at timestamp with time zone,
    notif_likes boolean DEFAULT true NOT NULL,
    notif_comments boolean DEFAULT true NOT NULL,
    notif_follows boolean DEFAULT true NOT NULL,
    disabled boolean DEFAULT false NOT NULL,
    x_handle text,
    x_followers integer,
    premium_expires_at timestamp with time zone,
    niche text,
    region text,
    city text,
    languages text[] DEFAULT '{}'::text[],
    cover_url text,
    handle_updated_at timestamp with time zone,
    billing_email text,
    availability_status text DEFAULT 'available'::text NOT NULL,
    CONSTRAINT profiles_availability_status_check CHECK ((availability_status = ANY (ARRAY['available'::text, 'busy'::text, 'unavailable'::text]))),
    CONSTRAINT profiles_verification_status_chk CHECK ((verification_status = ANY (ARRAY['none'::text, 'pending'::text, 'approved'::text, 'rejected'::text])))
);


--
-- Name: COLUMN profiles.handle_updated_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.handle_updated_at IS 'Tracks the last time a creator changed their username so changes can be limited to once per month.';


--
-- Name: promo_redemptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.promo_redemptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    user_id uuid NOT NULL,
    redeemed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: beta50_audit_log; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.beta50_audit_log AS
 SELECT pr.id AS redemption_id,
    pr.user_id,
    pr.redeemed_at,
    p.handle,
    p.display_name,
    au.email,
    pg.id AS grant_id,
    pg.expires_at,
    pg.granted_at,
    pg.is_active,
    pg.cancelled_at
   FROM (((public.promo_redemptions pr
     LEFT JOIN public.profiles p ON ((p.id = pr.user_id)))
     LEFT JOIN auth.users au ON ((au.id = pr.user_id)))
     LEFT JOIN LATERAL ( SELECT premium_grants.id,
            premium_grants.creator_id,
            premium_grants.grant_type,
            premium_grants.paystack_reference,
            premium_grants.amount_cents,
            premium_grants.currency,
            premium_grants.granted_at,
            premium_grants.expires_at,
            premium_grants.is_active,
            premium_grants.cancelled_at,
            premium_grants.created_at
           FROM public.premium_grants
          WHERE ((premium_grants.creator_id = pr.user_id) AND (premium_grants.grant_type = 'promo_beta50'::text))
          ORDER BY premium_grants.granted_at DESC
         LIMIT 1) pg ON (true))
  WHERE (pr.code = 'betacreator-50'::text);


--
-- Name: booking_invite_emails; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.booking_invite_emails (
    booking_id text NOT NULL,
    creator_id uuid NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: brand_ad_copies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.brand_ad_copies (
    asset_id uuid NOT NULL,
    sokosauti_brand_user_id text NOT NULL,
    creator_id uuid,
    creator_deleted_at timestamp with time zone,
    booking_id uuid NOT NULL,
    deliverable_id uuid NOT NULL,
    source_post_id uuid,
    media_kind text NOT NULL,
    files jsonb DEFAULT '[]'::jsonb NOT NULL,
    source_paths text[] NOT NULL,
    status text DEFAULT 'copying'::text NOT NULL,
    copy_attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    hold_until timestamp with time zone,
    purged_reason text,
    purged_at timestamp with time zone,
    notice_reason text,
    notice_report_id uuid,
    notice_sent_at timestamp with time zone,
    notice_attempts integer DEFAULT 0 NOT NULL,
    known_checked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT brand_ad_copies_check CHECK (((creator_id IS NOT NULL) OR (creator_deleted_at IS NOT NULL))),
    CONSTRAINT brand_ad_copies_check1 CHECK (((status <> 'purged'::text) OR ((purged_at IS NOT NULL) AND (purged_reason IS NOT NULL)))),
    CONSTRAINT brand_ad_copies_files_check CHECK ((jsonb_typeof(files) = 'array'::text)),
    CONSTRAINT brand_ad_copies_last_error_check CHECK (((last_error IS NULL) OR (char_length(last_error) <= 300))),
    CONSTRAINT brand_ad_copies_media_kind_check CHECK ((media_kind = ANY (ARRAY['image'::text, 'carousel'::text, 'video'::text]))),
    CONSTRAINT brand_ad_copies_notice_reason_check CHECK (((notice_reason IS NULL) OR (notice_reason = ANY (ARRAY['moderation'::text, 'child_safety'::text, 'creator_suspended'::text])))),
    CONSTRAINT brand_ad_copies_purged_reason_check CHECK (((purged_reason IS NULL) OR (purged_reason = ANY (ARRAY['brand_deleted'::text, 'brand_account_deleted'::text, 'refunded'::text, 'expired'::text, 'moderation'::text, 'child_safety'::text, 'creator_suspended'::text, 'creator_deleted'::text, 'unknown_to_sokosauti'::text, 'admin'::text])))),
    CONSTRAINT brand_ad_copies_sokosauti_brand_user_id_check CHECK ((sokosauti_brand_user_id ~ '^[A-Za-z0-9_-]{1,200}$'::text)),
    CONSTRAINT brand_ad_copies_source_paths_check CHECK (((cardinality(source_paths) >= 1) AND (cardinality(source_paths) <= 16))),
    CONSTRAINT brand_ad_copies_status_check CHECK ((status = ANY (ARRAY['copying'::text, 'ready'::text, 'failed'::text, 'purged'::text])))
);


--
-- Name: brand_identities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.brand_identities (
    user_id uuid NOT NULL,
    sokosauti_brand_user_id text NOT NULL,
    brand_username text NOT NULL,
    business_name text NOT NULL,
    logo_url text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT brand_identities_username_format CHECK ((brand_username ~ '^[a-z0-9_]{2,40}$'::text))
);


--
-- Name: collab_escrow_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.collab_escrow_state (
    booking_id text NOT NULL,
    contract_ref text,
    escrow_id text,
    escrow_status text NOT NULL,
    can_upload_deliverables boolean DEFAULT false NOT NULL,
    amount numeric,
    brand_name text,
    brand_company text,
    funded_at timestamp with time zone,
    released_at timestamp with time zone,
    refunded_at timestamp with time zone,
    raw jsonb,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    creator_id uuid,
    booking_status text,
    deliverable_state text,
    payout_status text,
    payout_receipt text,
    payout_amount numeric,
    payout_failure_reason text,
    campaign_title text,
    currency text,
    rail text,
    receipt_sent_at timestamp with time zone,
    payout_paid_at timestamp with time zone
);

ALTER TABLE ONLY public.collab_escrow_state REPLICA IDENTITY FULL;


--
-- Name: comment_likes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.comment_likes (
    comment_id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: comments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.comments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    post_id uuid NOT NULL,
    user_id uuid NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    parent_id uuid
);


--
-- Name: content_reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.content_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    reporter_id uuid,
    target_type text NOT NULL,
    target_id uuid,
    target_owner_id uuid,
    reason text NOT NULL,
    details text,
    snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    evidence_paths text[] DEFAULT '{}'::text[] NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    action_taken text,
    admin_note text,
    authority_reference text,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    notified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    evidence_copies text[] DEFAULT '{}'::text[] NOT NULL,
    history jsonb DEFAULT '[]'::jsonb NOT NULL,
    working_until timestamp with time zone,
    working_token uuid,
    pending_files text[] DEFAULT '{}'::text[] NOT NULL,
    takedown_started_at timestamp with time zone,
    CONSTRAINT content_reports_action_check CHECK (((action_taken IS NULL) OR (action_taken = ANY (ARRAY['removed'::text, 'suspended'::text, 'dismissed'::text, 'reported_to_authorities'::text, 'escalated'::text])))),
    CONSTRAINT content_reports_details_length CHECK (((details IS NULL) OR (char_length(details) <= 1000))),
    CONSTRAINT content_reports_note_length CHECK (((admin_note IS NULL) OR (char_length(admin_note) <= 2000))),
    CONSTRAINT content_reports_reason_check CHECK ((reason = ANY (ARRAY['child_safety'::text, 'sexual'::text, 'harassment'::text, 'violence'::text, 'scam'::text, 'impersonation'::text, 'other'::text]))),
    CONSTRAINT content_reports_reference_length CHECK (((authority_reference IS NULL) OR (char_length(authority_reference) <= 200))),
    CONSTRAINT content_reports_status_check CHECK ((status = ANY (ARRAY['open'::text, 'actioned'::text, 'dismissed'::text]))),
    CONSTRAINT content_reports_target_id_check CHECK (((target_type = 'other'::text) = (target_id IS NULL))),
    CONSTRAINT content_reports_target_type_check CHECK ((target_type = ANY (ARRAY['post'::text, 'comment'::text, 'profile'::text, 'message'::text, 'conversation'::text, 'story'::text, 'other'::text])))
);


--
-- Name: conversation_participants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.conversation_participants (
    conversation_id uuid NOT NULL,
    user_id uuid NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    last_read_at timestamp with time zone DEFAULT to_timestamp((0)::double precision) NOT NULL
);


--
-- Name: conversations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.conversations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    is_group boolean DEFAULT false NOT NULL,
    title text,
    avatar_url text,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_message_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: cron_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cron_runs (
    name text NOT NULL,
    last_run_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: directory_sync_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.directory_sync_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    creator_id uuid,
    event text NOT NULL,
    status_code integer,
    response_body text,
    attempt integer DEFAULT 1 NOT NULL,
    error text,
    sent_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: email_send_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_send_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    message_id text,
    template_name text NOT NULL,
    recipient_email text NOT NULL,
    status text NOT NULL,
    error_message text,
    metadata jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT email_send_log_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sent'::text, 'suppressed'::text, 'failed'::text, 'bounced'::text, 'complained'::text, 'dlq'::text])))
);


--
-- Name: email_send_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_send_state (
    id integer DEFAULT 1 NOT NULL,
    retry_after_until timestamp with time zone,
    batch_size integer DEFAULT 10 NOT NULL,
    send_delay_ms integer DEFAULT 200 NOT NULL,
    auth_email_ttl_minutes integer DEFAULT 15 NOT NULL,
    transactional_email_ttl_minutes integer DEFAULT 60 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT email_send_state_id_check CHECK ((id = 1))
);


--
-- Name: email_unsubscribe_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_unsubscribe_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    token text NOT NULL,
    email text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    used_at timestamp with time zone
);


--
-- Name: follows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.follows (
    follower_id uuid NOT NULL,
    following_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT follows_check CHECK ((follower_id <> following_id))
);

ALTER TABLE ONLY public.follows REPLICA IDENTITY FULL;


--
-- Name: likes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.likes (
    user_id uuid NOT NULL,
    post_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    sender_id uuid NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    external_id text
);


--
-- Name: notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    actor_id uuid,
    type text NOT NULL,
    post_id uuid,
    body text,
    read boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT notifications_type_check CHECK ((type = ANY (ARRAY['like'::text, 'comment'::text, 'follow'::text, 'subscribe'::text, 'mention'::text])))
);

ALTER TABLE ONLY public.notifications REPLICA IDENTITY FULL;


--
-- Name: payment_fulfillments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payment_fulfillments (
    reference text NOT NULL,
    provider text DEFAULT 'paystack'::text NOT NULL,
    user_id uuid,
    purpose text NOT NULL,
    source text NOT NULL,
    event text,
    amount_minor bigint,
    currency text,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: payout_email_sync; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payout_email_sync (
    creator_id uuid NOT NULL,
    email text NOT NULL,
    synced_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: paystack_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.paystack_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event text NOT NULL,
    reference text,
    subscription_code text,
    customer_code text,
    source text NOT NULL,
    payload jsonb NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT paystack_events_source_check CHECK ((source = ANY (ARRAY['relay'::text, 'direct'::text])))
);


--
-- Name: paystack_plans; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.paystack_plans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    plan text NOT NULL,
    billing text NOT NULL,
    currency text NOT NULL,
    mode text NOT NULL,
    plan_code text NOT NULL,
    amount_minor bigint NOT NULL,
    "interval" text NOT NULL,
    name text NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT paystack_plans_plan_check CHECK ((plan = 'premium'::text))
);


--
-- Name: post_anon_views; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.post_anon_views (
    post_id uuid NOT NULL,
    anon_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: post_views; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.post_views (
    post_id uuid NOT NULL,
    viewer_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: posts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.posts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    creator_id uuid NOT NULL,
    type text NOT NULL,
    title text NOT NULL,
    caption text DEFAULT ''::text,
    category text,
    cover_url text NOT NULL,
    media_url text,
    trailer_url text,
    collab_brand text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    industry text,
    is_hd boolean DEFAULT false NOT NULL,
    views integer DEFAULT 0 NOT NULL,
    slides text[] DEFAULT '{}'::text[] NOT NULL,
    video_normalized boolean DEFAULT false NOT NULL,
    watch_sessions integer DEFAULT 0 NOT NULL,
    watch_ms bigint DEFAULT 0 NOT NULL,
    watch_completions integer DEFAULT 0 NOT NULL,
    watch_skips integer DEFAULT 0 NOT NULL,
    media_width integer,
    media_height integer,
    duration_ms integer,
    caption_edited_at timestamp with time zone,
    CONSTRAINT posts_duration_check CHECK (((duration_ms IS NULL) OR ((duration_ms >= 0) AND (duration_ms <= 21600000)))),
    CONSTRAINT posts_media_shape_check CHECK ((((media_width IS NULL) AND (media_height IS NULL)) OR ((media_width IS NOT NULL) AND (media_height IS NOT NULL) AND ((media_width >= 1) AND (media_width <= 16384)) AND ((media_height >= 1) AND (media_height <= 16384))))),
    CONSTRAINT posts_type_check CHECK ((type = ANY (ARRAY['Photo'::text, 'Video'::text, 'Reel'::text, 'Write'::text])))
);


--
-- Name: premium_subscription_secrets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.premium_subscription_secrets (
    user_id uuid NOT NULL,
    environment text DEFAULT 'live'::text NOT NULL,
    paystack_authorization_code text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: saves; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.saves (
    user_id uuid NOT NULL,
    post_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: sign_in_attempts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sign_in_attempts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    subject_hash text NOT NULL,
    ip_hash text NOT NULL,
    succeeded boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT sign_in_attempts_ip_hash_check CHECK (((ip_hash = 'unknown'::text) OR (ip_hash ~ '^[0-9a-f]{32}$'::text))),
    CONSTRAINT sign_in_attempts_subject_hash_check CHECK ((subject_hash ~ '^[0-9a-f]{32}$'::text))
);


--
-- Name: TABLE sign_in_attempts; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.sign_in_attempts IS 'unifiedSignIn throttle (0027): keyed hashes only; in 15 minutes 5 failures per identifier, per address 100 (IPv4) or 20 (IPv6 /64, unreadable). Service role only.';


--
-- Name: storage_cleanup_queue; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.storage_cleanup_queue (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bucket_id text NOT NULL,
    path text NOT NULL,
    queued_at timestamp with time zone DEFAULT now() NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT storage_cleanup_queue_bucket_id_check CHECK ((bucket_id = ANY (ARRAY['creator-media'::text, 'brand-ads'::text])))
);


--
-- Name: stories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    media_url text NOT NULL,
    media_type text DEFAULT 'image'::text NOT NULL,
    caption text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '24:00:00'::interval) NOT NULL
);


--
-- Name: story_views; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.story_views (
    story_id uuid NOT NULL,
    viewer_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.subscriptions (
    subscriber_id uuid NOT NULL,
    creator_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.subscriptions REPLICA IDENTITY FULL;


--
-- Name: suppressed_emails; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.suppressed_emails (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text NOT NULL,
    reason text NOT NULL,
    metadata jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT suppressed_emails_reason_check CHECK ((reason = ANY (ARRAY['unsubscribe'::text, 'bounce'::text, 'complaint'::text])))
);


--
-- Name: sync_request_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sync_request_log (
    request_id uuid NOT NULL,
    route text NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT sync_request_log_route_check CHECK ((char_length(route) <= 80))
);


--
-- Name: user_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_roles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    role public.app_role NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: video_normalization_claims; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.video_normalization_claims (
    post_id uuid NOT NULL,
    claimed_by uuid NOT NULL,
    claim_token uuid DEFAULT gen_random_uuid() NOT NULL,
    source_size bigint,
    claimed_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    source_duration_ms integer,
    CONSTRAINT video_normalization_claims_source_duration_check CHECK (((source_duration_ms IS NULL) OR ((source_duration_ms >= 1) AND (source_duration_ms <= 21600000))))
);


--
-- Name: video_normalization_holds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.video_normalization_holds (
    post_id uuid NOT NULL,
    reason text NOT NULL,
    refusals integer DEFAULT 0 NOT NULL,
    hold_until timestamp with time zone NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT video_normalization_holds_reason_check CHECK ((reason = ANY (ARRAY['refused'::text, 'unreadable'::text, 'ineligible'::text]))),
    CONSTRAINT video_normalization_holds_refusals_check CHECK (((refusals >= 0) AND (refusals <= 1000)))
);


--
-- Name: __drizzle_migrations id; Type: DEFAULT; Schema: drizzle; Owner: -
--

ALTER TABLE ONLY drizzle.__drizzle_migrations ALTER COLUMN id SET DEFAULT nextval('drizzle.__drizzle_migrations_id_seq'::regclass);


--
-- Name: __drizzle_migrations __drizzle_migrations_pkey; Type: CONSTRAINT; Schema: drizzle; Owner: -
--

ALTER TABLE ONLY drizzle.__drizzle_migrations
    ADD CONSTRAINT __drizzle_migrations_pkey PRIMARY KEY (id);


--
-- Name: account_suspensions account_suspensions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_suspensions
    ADD CONSTRAINT account_suspensions_pkey PRIMARY KEY (user_id);


--
-- Name: booking_invite_emails booking_invite_emails_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_invite_emails
    ADD CONSTRAINT booking_invite_emails_pkey PRIMARY KEY (booking_id);


--
-- Name: brand_ad_copies brand_ad_copies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brand_ad_copies
    ADD CONSTRAINT brand_ad_copies_pkey PRIMARY KEY (asset_id);


--
-- Name: brand_identities brand_identities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brand_identities
    ADD CONSTRAINT brand_identities_pkey PRIMARY KEY (user_id);


--
-- Name: brand_identities brand_identities_sokosauti_brand_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brand_identities
    ADD CONSTRAINT brand_identities_sokosauti_brand_user_id_key UNIQUE (sokosauti_brand_user_id);


--
-- Name: collab_escrow_state collab_escrow_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collab_escrow_state
    ADD CONSTRAINT collab_escrow_state_pkey PRIMARY KEY (booking_id);


--
-- Name: comment_likes comment_likes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_likes
    ADD CONSTRAINT comment_likes_pkey PRIMARY KEY (comment_id, user_id);


--
-- Name: comments comments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_pkey PRIMARY KEY (id);


--
-- Name: content_reports content_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_reports
    ADD CONSTRAINT content_reports_pkey PRIMARY KEY (id);


--
-- Name: conversation_participants conversation_participants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conversation_participants
    ADD CONSTRAINT conversation_participants_pkey PRIMARY KEY (conversation_id, user_id);


--
-- Name: conversations conversations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_pkey PRIMARY KEY (id);


--
-- Name: cron_runs cron_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cron_runs
    ADD CONSTRAINT cron_runs_pkey PRIMARY KEY (name);


--
-- Name: directory_sync_log directory_sync_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.directory_sync_log
    ADD CONSTRAINT directory_sync_log_pkey PRIMARY KEY (id);


--
-- Name: email_send_log email_send_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_send_log
    ADD CONSTRAINT email_send_log_pkey PRIMARY KEY (id);


--
-- Name: email_send_state email_send_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_send_state
    ADD CONSTRAINT email_send_state_pkey PRIMARY KEY (id);


--
-- Name: email_unsubscribe_tokens email_unsubscribe_tokens_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_unsubscribe_tokens
    ADD CONSTRAINT email_unsubscribe_tokens_email_key UNIQUE (email);


--
-- Name: email_unsubscribe_tokens email_unsubscribe_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_unsubscribe_tokens
    ADD CONSTRAINT email_unsubscribe_tokens_pkey PRIMARY KEY (id);


--
-- Name: email_unsubscribe_tokens email_unsubscribe_tokens_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_unsubscribe_tokens
    ADD CONSTRAINT email_unsubscribe_tokens_token_key UNIQUE (token);


--
-- Name: follows follows_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.follows
    ADD CONSTRAINT follows_pkey PRIMARY KEY (follower_id, following_id);


--
-- Name: likes likes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.likes
    ADD CONSTRAINT likes_pkey PRIMARY KEY (user_id, post_id);


--
-- Name: messages messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_pkey PRIMARY KEY (id);


--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);


--
-- Name: payment_fulfillments payment_fulfillments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_fulfillments
    ADD CONSTRAINT payment_fulfillments_pkey PRIMARY KEY (reference);


--
-- Name: payout_email_sync payout_email_sync_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payout_email_sync
    ADD CONSTRAINT payout_email_sync_pkey PRIMARY KEY (creator_id);


--
-- Name: paystack_events paystack_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.paystack_events
    ADD CONSTRAINT paystack_events_pkey PRIMARY KEY (id);


--
-- Name: paystack_plans paystack_plans_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.paystack_plans
    ADD CONSTRAINT paystack_plans_pkey PRIMARY KEY (id);


--
-- Name: paystack_plans paystack_plans_plan_billing_currency_mode_amount_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.paystack_plans
    ADD CONSTRAINT paystack_plans_plan_billing_currency_mode_amount_key UNIQUE (plan, billing, currency, mode, amount_minor);


--
-- Name: paystack_plans paystack_plans_plan_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.paystack_plans
    ADD CONSTRAINT paystack_plans_plan_code_key UNIQUE (plan_code);


--
-- Name: post_anon_views post_anon_views_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.post_anon_views
    ADD CONSTRAINT post_anon_views_pkey PRIMARY KEY (post_id, anon_key);


--
-- Name: post_bookings post_bookings_deliverable_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.post_bookings
    ADD CONSTRAINT post_bookings_deliverable_id_key UNIQUE (deliverable_id);


--
-- Name: post_bookings post_bookings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.post_bookings
    ADD CONSTRAINT post_bookings_pkey PRIMARY KEY (post_id);


--
-- Name: post_views post_views_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.post_views
    ADD CONSTRAINT post_views_pkey PRIMARY KEY (post_id, viewer_id);


--
-- Name: posts posts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT posts_pkey PRIMARY KEY (id);


--
-- Name: premium_grants premium_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.premium_grants
    ADD CONSTRAINT premium_grants_pkey PRIMARY KEY (id);


--
-- Name: premium_subscription_secrets premium_subscription_secrets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.premium_subscription_secrets
    ADD CONSTRAINT premium_subscription_secrets_pkey PRIMARY KEY (user_id, environment);


--
-- Name: premium_subscriptions premium_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.premium_subscriptions
    ADD CONSTRAINT premium_subscriptions_pkey PRIMARY KEY (id);


--
-- Name: premium_subscriptions premium_subscriptions_user_id_environment_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.premium_subscriptions
    ADD CONSTRAINT premium_subscriptions_user_id_environment_key UNIQUE (user_id, environment);


--
-- Name: profiles profiles_handle_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_handle_key UNIQUE (handle);


--
-- Name: profiles profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);


--
-- Name: promo_redemptions promo_redemptions_code_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promo_redemptions
    ADD CONSTRAINT promo_redemptions_code_user_id_key UNIQUE (code, user_id);


--
-- Name: promo_redemptions promo_redemptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promo_redemptions
    ADD CONSTRAINT promo_redemptions_pkey PRIMARY KEY (id);


--
-- Name: saves saves_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saves
    ADD CONSTRAINT saves_pkey PRIMARY KEY (user_id, post_id);


--
-- Name: sign_in_attempts sign_in_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sign_in_attempts
    ADD CONSTRAINT sign_in_attempts_pkey PRIMARY KEY (id);


--
-- Name: storage_cleanup_queue storage_cleanup_queue_bucket_path_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.storage_cleanup_queue
    ADD CONSTRAINT storage_cleanup_queue_bucket_path_key UNIQUE (bucket_id, path);


--
-- Name: storage_cleanup_queue storage_cleanup_queue_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.storage_cleanup_queue
    ADD CONSTRAINT storage_cleanup_queue_pkey PRIMARY KEY (id);


--
-- Name: stories stories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stories
    ADD CONSTRAINT stories_pkey PRIMARY KEY (id);


--
-- Name: story_views story_views_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_views
    ADD CONSTRAINT story_views_pkey PRIMARY KEY (story_id, viewer_id);


--
-- Name: subscriptions subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_pkey PRIMARY KEY (subscriber_id, creator_id);


--
-- Name: suppressed_emails suppressed_emails_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.suppressed_emails
    ADD CONSTRAINT suppressed_emails_email_key UNIQUE (email);


--
-- Name: suppressed_emails suppressed_emails_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.suppressed_emails
    ADD CONSTRAINT suppressed_emails_pkey PRIMARY KEY (id);


--
-- Name: sync_request_log sync_request_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_request_log
    ADD CONSTRAINT sync_request_log_pkey PRIMARY KEY (request_id);


--
-- Name: user_roles user_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_pkey PRIMARY KEY (id);


--
-- Name: user_roles user_roles_user_id_role_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_user_id_role_key UNIQUE (user_id, role);


--
-- Name: video_normalization_claims video_normalization_claims_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_normalization_claims
    ADD CONSTRAINT video_normalization_claims_pkey PRIMARY KEY (post_id);


--
-- Name: video_normalization_holds video_normalization_holds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_normalization_holds
    ADD CONSTRAINT video_normalization_holds_pkey PRIMARY KEY (post_id);


--
-- Name: brand_ad_copies_brand_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX brand_ad_copies_brand_idx ON public.brand_ad_copies USING btree (sokosauti_brand_user_id);


--
-- Name: brand_ad_copies_copying_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX brand_ad_copies_copying_idx ON public.brand_ad_copies USING btree (updated_at) WHERE (status = 'copying'::text);


--
-- Name: brand_ad_copies_creator_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX brand_ad_copies_creator_idx ON public.brand_ad_copies USING btree (creator_id);


--
-- Name: brand_ad_copies_deleted_creator_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX brand_ad_copies_deleted_creator_idx ON public.brand_ad_copies USING btree (creator_deleted_at) WHERE ((creator_deleted_at IS NOT NULL) AND (status <> 'purged'::text));


--
-- Name: brand_ad_copies_deliverable_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX brand_ad_copies_deliverable_key ON public.brand_ad_copies USING btree (deliverable_id) WHERE (status <> 'purged'::text);


--
-- Name: brand_ad_copies_known_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX brand_ad_copies_known_idx ON public.brand_ad_copies USING btree (known_checked_at NULLS FIRST) WHERE (status <> 'purged'::text);


--
-- Name: brand_ad_copies_notice_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX brand_ad_copies_notice_idx ON public.brand_ad_copies USING btree (purged_at) WHERE ((notice_reason IS NOT NULL) AND (notice_sent_at IS NULL));


--
-- Name: brand_ad_copies_post_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX brand_ad_copies_post_idx ON public.brand_ad_copies USING btree (source_post_id) WHERE (status <> 'purged'::text);


--
-- Name: brand_identities_username_lower_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX brand_identities_username_lower_uniq ON public.brand_identities USING btree (lower(brand_username));


--
-- Name: collab_escrow_state_contract_ref_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX collab_escrow_state_contract_ref_idx ON public.collab_escrow_state USING btree (contract_ref);


--
-- Name: collab_escrow_state_creator_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX collab_escrow_state_creator_idx ON public.collab_escrow_state USING btree (creator_id);


--
-- Name: comments_parent_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX comments_parent_id_idx ON public.comments USING btree (parent_id);


--
-- Name: comments_post_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX comments_post_idx ON public.comments USING btree (post_id);


--
-- Name: content_reports_child_safety_evidence_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX content_reports_child_safety_evidence_idx ON public.content_reports USING gin (evidence_paths) WHERE (reason = 'child_safety'::text);


--
-- Name: content_reports_open_once_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX content_reports_open_once_idx ON public.content_reports USING btree (reporter_id, target_type, target_id, reason) WHERE ((status = 'open'::text) AND (target_id IS NOT NULL));


--
-- Name: content_reports_reporter_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX content_reports_reporter_created_idx ON public.content_reports USING btree (reporter_id, created_at DESC);


--
-- Name: content_reports_status_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX content_reports_status_created_idx ON public.content_reports USING btree (status, created_at DESC);


--
-- Name: conversation_participants_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX conversation_participants_user_idx ON public.conversation_participants USING btree (user_id);


--
-- Name: follows_follower_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX follows_follower_idx ON public.follows USING btree (follower_id);


--
-- Name: follows_following_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX follows_following_idx ON public.follows USING btree (following_id);


--
-- Name: idx_comments_post_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_comments_post_id ON public.comments USING btree (post_id);


--
-- Name: idx_email_send_log_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_email_send_log_created ON public.email_send_log USING btree (created_at DESC);


--
-- Name: idx_email_send_log_message; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_email_send_log_message ON public.email_send_log USING btree (message_id);


--
-- Name: idx_email_send_log_message_sent_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_email_send_log_message_sent_unique ON public.email_send_log USING btree (message_id) WHERE (status = 'sent'::text);


--
-- Name: idx_email_send_log_recipient; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_email_send_log_recipient ON public.email_send_log USING btree (recipient_email);


--
-- Name: idx_likes_post_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_likes_post_id ON public.likes USING btree (post_id);


--
-- Name: idx_posts_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_posts_created_at ON public.posts USING btree (created_at DESC);


--
-- Name: idx_profiles_display_lower; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_profiles_display_lower ON public.profiles USING btree (lower(display_name));


--
-- Name: idx_profiles_handle_lower; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_profiles_handle_lower ON public.profiles USING btree (lower(handle));


--
-- Name: idx_suppressed_emails_email; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_suppressed_emails_email ON public.suppressed_emails USING btree (email);


--
-- Name: idx_unsubscribe_tokens_token; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_unsubscribe_tokens_token ON public.email_unsubscribe_tokens USING btree (token);


--
-- Name: messages_conversation_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX messages_conversation_idx ON public.messages USING btree (conversation_id, created_at DESC);


--
-- Name: messages_external_id_full_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX messages_external_id_full_uniq ON public.messages USING btree (external_id);


--
-- Name: messages_external_id_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX messages_external_id_uniq ON public.messages USING btree (external_id) WHERE (external_id IS NOT NULL);


--
-- Name: notifications_user_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notifications_user_created_idx ON public.notifications USING btree (user_id, created_at DESC);


--
-- Name: payment_fulfillments_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payment_fulfillments_user_idx ON public.payment_fulfillments USING btree (user_id, created_at DESC);


--
-- Name: paystack_events_reference_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX paystack_events_reference_idx ON public.paystack_events USING btree (reference);


--
-- Name: paystack_events_subscription_code_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX paystack_events_subscription_code_idx ON public.paystack_events USING btree (subscription_code);


--
-- Name: post_bookings_booking_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX post_bookings_booking_idx ON public.post_bookings USING btree (booking_id, content_type);


--
-- Name: post_bookings_brand_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX post_bookings_brand_idx ON public.post_bookings USING btree (brand_user_id);


--
-- Name: post_bookings_creator_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX post_bookings_creator_idx ON public.post_bookings USING btree (creator_id);


--
-- Name: post_bookings_files_gin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX post_bookings_files_gin ON public.post_bookings USING gin (files);


--
-- Name: post_bookings_notice_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX post_bookings_notice_idx ON public.post_bookings USING btree (removed_at) WHERE ((removed_at IS NOT NULL) AND (notice_sent_at IS NULL));


--
-- Name: post_bookings_release_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX post_bookings_release_idx ON public.post_bookings USING btree (removed_at) WHERE ((removed_at IS NOT NULL) AND (files_released_at IS NULL));


--
-- Name: posts_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX posts_created_idx ON public.posts USING btree (created_at DESC);


--
-- Name: posts_creator_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX posts_creator_idx ON public.posts USING btree (creator_id);


--
-- Name: posts_industry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX posts_industry_idx ON public.posts USING btree (industry);


--
-- Name: posts_needs_normalization_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX posts_needs_normalization_idx ON public.posts USING btree (creator_id) WHERE ((video_normalized = false) AND (type = ANY (ARRAY['Video'::text, 'Reel'::text])));


--
-- Name: posts_quality_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX posts_quality_idx ON public.posts USING btree (is_hd DESC, created_at DESC);


--
-- Name: premium_grants_creator_active_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX premium_grants_creator_active_idx ON public.premium_grants USING btree (creator_id) WHERE (is_active = true);


--
-- Name: premium_grants_paystack_ref_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX premium_grants_paystack_ref_uniq ON public.premium_grants USING btree (paystack_reference) WHERE (paystack_reference IS NOT NULL);


--
-- Name: premium_subscriptions_customer_code_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX premium_subscriptions_customer_code_idx ON public.premium_subscriptions USING btree (paystack_customer_code) WHERE (paystack_customer_code IS NOT NULL);


--
-- Name: premium_subscriptions_period_end_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX premium_subscriptions_period_end_idx ON public.premium_subscriptions USING btree (current_period_end) WHERE (plan = 'premium'::text);


--
-- Name: premium_subscriptions_subscription_code_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX premium_subscriptions_subscription_code_idx ON public.premium_subscriptions USING btree (paystack_subscription_code) WHERE (paystack_subscription_code IS NOT NULL);


--
-- Name: sign_in_attempts_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sign_in_attempts_created_at ON public.sign_in_attempts USING btree (created_at);


--
-- Name: sign_in_attempts_ip_lookup; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sign_in_attempts_ip_lookup ON public.sign_in_attempts USING btree (ip_hash, created_at DESC);


--
-- Name: sign_in_attempts_subject_lookup; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sign_in_attempts_subject_lookup ON public.sign_in_attempts USING btree (subject_hash, created_at DESC);


--
-- Name: storage_cleanup_queue_next_attempt_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX storage_cleanup_queue_next_attempt_at_idx ON public.storage_cleanup_queue USING btree (next_attempt_at);


--
-- Name: stories_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stories_user_idx ON public.stories USING btree (user_id, created_at DESC);


--
-- Name: sync_request_log_received_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sync_request_log_received_idx ON public.sync_request_log USING btree (received_at);


--
-- Name: video_normalization_claims_expires_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX video_normalization_claims_expires_at_idx ON public.video_normalization_claims USING btree (expires_at);


--
-- Name: video_normalization_holds_until; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX video_normalization_holds_until ON public.video_normalization_holds USING btree (hold_until);


--
-- Name: content_reports content_reports_rate_limit; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER content_reports_rate_limit BEFORE INSERT ON public.content_reports FOR EACH ROW EXECUTE FUNCTION public.content_reports_rate_limit();


--
-- Name: conversation_participants conversation_participants_one_direct_per_pair; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER conversation_participants_one_direct_per_pair AFTER INSERT ON public.conversation_participants FOR EACH ROW EXECUTE FUNCTION public.one_direct_chat_per_pair();


--
-- Name: posts guard_booked_post_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER guard_booked_post_delete BEFORE DELETE ON public.posts FOR EACH ROW EXECUTE FUNCTION public.guard_booked_post_delete();


--
-- Name: posts guard_booked_post_edit; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER guard_booked_post_edit BEFORE UPDATE ON public.posts FOR EACH ROW EXECUTE FUNCTION public.guard_booked_post_edit();


--
-- Name: premium_subscriptions guard_premium_downgrade; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER guard_premium_downgrade BEFORE UPDATE OF plan ON public.premium_subscriptions FOR EACH ROW EXECUTE FUNCTION public.guard_premium_downgrade();


--
-- Name: profiles profiles_protect_sensitive; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER profiles_protect_sensitive BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.protect_profile_sensitive_fields();


--
-- Name: profiles profiles_protect_sensitive_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER profiles_protect_sensitive_insert BEFORE INSERT ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.protect_profile_sensitive_insert();


--
-- Name: profiles protect_profile_sensitive_fields_trg; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER protect_profile_sensitive_fields_trg BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.protect_profile_sensitive_fields();


--
-- Name: brand_ad_copies queue_deleted_brand_ad_copy_trg; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER queue_deleted_brand_ad_copy_trg AFTER DELETE ON public.brand_ad_copies FOR EACH ROW EXECUTE FUNCTION public.queue_deleted_brand_ad_copy();


--
-- Name: comments reject_suspended_author; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reject_suspended_author BEFORE INSERT ON public.comments FOR EACH ROW EXECUTE FUNCTION public.reject_suspended_author('user_id');


--
-- Name: messages reject_suspended_author; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reject_suspended_author BEFORE INSERT ON public.messages FOR EACH ROW EXECUTE FUNCTION public.reject_suspended_author('sender_id');


--
-- Name: posts reject_suspended_author; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reject_suspended_author BEFORE INSERT ON public.posts FOR EACH ROW EXECUTE FUNCTION public.reject_suspended_author('creator_id');


--
-- Name: stories reject_suspended_author; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reject_suspended_author BEFORE INSERT ON public.stories FOR EACH ROW EXECUTE FUNCTION public.reject_suspended_author('user_id');


--
-- Name: comments reject_suspended_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reject_suspended_delete BEFORE DELETE ON public.comments FOR EACH ROW EXECUTE FUNCTION public.reject_suspended_delete();


--
-- Name: messages reject_suspended_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reject_suspended_delete BEFORE DELETE ON public.messages FOR EACH ROW EXECUTE FUNCTION public.reject_suspended_delete();


--
-- Name: posts reject_suspended_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reject_suspended_delete BEFORE DELETE ON public.posts FOR EACH ROW EXECUTE FUNCTION public.reject_suspended_delete();


--
-- Name: stories reject_suspended_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reject_suspended_delete BEFORE DELETE ON public.stories FOR EACH ROW EXECUTE FUNCTION public.reject_suspended_delete();


--
-- Name: profiles reject_suspended_profile_edit; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reject_suspended_profile_edit BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.reject_suspended_profile_edit();


--
-- Name: brand_ad_copies stamp_brand_ad_creator_deleted; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER stamp_brand_ad_creator_deleted BEFORE UPDATE OF creator_id ON public.brand_ad_copies FOR EACH ROW EXECUTE FUNCTION public.stamp_brand_ad_creator_deleted();


--
-- Name: collab_escrow_state stamp_escrow_payout_paid_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER stamp_escrow_payout_paid_at BEFORE INSERT OR UPDATE OF payout_status, payout_paid_at ON public.collab_escrow_state FOR EACH ROW EXECUTE FUNCTION public.stamp_escrow_payout_paid_at();


--
-- Name: premium_subscriptions sync_profile_from_premium; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sync_profile_from_premium AFTER INSERT OR UPDATE ON public.premium_subscriptions FOR EACH ROW EXECUTE FUNCTION public.sync_profile_from_premium();


--
-- Name: comments trg_notify_on_comment; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_notify_on_comment AFTER INSERT ON public.comments FOR EACH ROW EXECUTE FUNCTION public.notify_on_comment();


--
-- Name: follows trg_notify_on_follow; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_notify_on_follow AFTER INSERT ON public.follows FOR EACH ROW EXECUTE FUNCTION public.notify_on_follow();


--
-- Name: likes trg_notify_on_like; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_notify_on_like AFTER INSERT ON public.likes FOR EACH ROW EXECUTE FUNCTION public.notify_on_like();


--
-- Name: subscriptions trg_notify_on_subscribe; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_notify_on_subscribe AFTER INSERT ON public.subscriptions FOR EACH ROW EXECUTE FUNCTION public.notify_on_subscribe();


--
-- Name: brand_identities trg_protect_brand_identity_username; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_protect_brand_identity_username BEFORE INSERT OR UPDATE OF brand_username ON public.brand_identities FOR EACH ROW EXECUTE FUNCTION public.protect_brand_identity_username();


--
-- Name: profiles trg_protect_brand_profile_handle; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_protect_brand_profile_handle BEFORE INSERT OR UPDATE OF handle ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.protect_brand_profile_handle();


--
-- Name: profiles trg_protect_profile_sensitive_fields; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_protect_profile_sensitive_fields BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.protect_profile_sensitive_fields();


--
-- Name: video_normalization_claims video_normalization_claims_one_per_helper; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER video_normalization_claims_one_per_helper BEFORE INSERT ON public.video_normalization_claims FOR EACH ROW EXECUTE FUNCTION public.one_live_claim_per_helper();


--
-- Name: account_suspensions account_suspensions_report_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_suspensions
    ADD CONSTRAINT account_suspensions_report_id_fkey FOREIGN KEY (report_id) REFERENCES public.content_reports(id) ON DELETE SET NULL;


--
-- Name: account_suspensions account_suspensions_suspended_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_suspensions
    ADD CONSTRAINT account_suspensions_suspended_by_fkey FOREIGN KEY (suspended_by) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: brand_ad_copies brand_ad_copies_creator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brand_ad_copies
    ADD CONSTRAINT brand_ad_copies_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: brand_identities brand_identities_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brand_identities
    ADD CONSTRAINT brand_identities_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: collab_escrow_state collab_escrow_state_creator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collab_escrow_state
    ADD CONSTRAINT collab_escrow_state_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: comment_likes comment_likes_comment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_likes
    ADD CONSTRAINT comment_likes_comment_id_fkey FOREIGN KEY (comment_id) REFERENCES public.comments(id) ON DELETE CASCADE;


--
-- Name: comment_likes comment_likes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_likes
    ADD CONSTRAINT comment_likes_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: comments comments_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.comments(id) ON DELETE CASCADE;


--
-- Name: comments comments_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.posts(id) ON DELETE CASCADE;


--
-- Name: comments comments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: content_reports content_reports_reporter_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_reports
    ADD CONSTRAINT content_reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: content_reports content_reports_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_reports
    ADD CONSTRAINT content_reports_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: conversation_participants conversation_participants_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conversation_participants
    ADD CONSTRAINT conversation_participants_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE;


--
-- Name: conversation_participants conversation_participants_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conversation_participants
    ADD CONSTRAINT conversation_participants_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: conversations conversations_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: likes likes_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.likes
    ADD CONSTRAINT likes_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.posts(id) ON DELETE CASCADE;


--
-- Name: likes likes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.likes
    ADD CONSTRAINT likes_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: messages messages_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE;


--
-- Name: messages messages_sender_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: notifications notifications_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: notifications notifications_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.posts(id) ON DELETE CASCADE;


--
-- Name: notifications notifications_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: payout_email_sync payout_email_sync_creator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payout_email_sync
    ADD CONSTRAINT payout_email_sync_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: post_anon_views post_anon_views_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.post_anon_views
    ADD CONSTRAINT post_anon_views_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.posts(id) ON DELETE CASCADE;


--
-- Name: post_bookings post_bookings_creator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.post_bookings
    ADD CONSTRAINT post_bookings_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: post_views post_views_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.post_views
    ADD CONSTRAINT post_views_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.posts(id) ON DELETE CASCADE;


--
-- Name: post_views post_views_viewer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.post_views
    ADD CONSTRAINT post_views_viewer_id_fkey FOREIGN KEY (viewer_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: posts posts_creator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT posts_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: premium_grants premium_grants_creator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.premium_grants
    ADD CONSTRAINT premium_grants_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: premium_subscription_secrets premium_subscription_secrets_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.premium_subscription_secrets
    ADD CONSTRAINT premium_subscription_secrets_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: premium_subscriptions premium_subscriptions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.premium_subscriptions
    ADD CONSTRAINT premium_subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: profiles profiles_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: promo_redemptions promo_redemptions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promo_redemptions
    ADD CONSTRAINT promo_redemptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: saves saves_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saves
    ADD CONSTRAINT saves_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.posts(id) ON DELETE CASCADE;


--
-- Name: saves saves_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saves
    ADD CONSTRAINT saves_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: stories stories_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stories
    ADD CONSTRAINT stories_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: story_views story_views_story_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_views
    ADD CONSTRAINT story_views_story_id_fkey FOREIGN KEY (story_id) REFERENCES public.stories(id) ON DELETE CASCADE;


--
-- Name: story_views story_views_viewer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.story_views
    ADD CONSTRAINT story_views_viewer_id_fkey FOREIGN KEY (viewer_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: subscriptions subscriptions_creator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: subscriptions subscriptions_subscriber_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_subscriber_id_fkey FOREIGN KEY (subscriber_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: user_roles user_roles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: video_normalization_claims video_normalization_claims_claimed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_normalization_claims
    ADD CONSTRAINT video_normalization_claims_claimed_by_fkey FOREIGN KEY (claimed_by) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: video_normalization_claims video_normalization_claims_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_normalization_claims
    ADD CONSTRAINT video_normalization_claims_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.posts(id) ON DELETE CASCADE;


--
-- Name: video_normalization_holds video_normalization_holds_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_normalization_holds
    ADD CONSTRAINT video_normalization_holds_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.posts(id) ON DELETE CASCADE;


--
-- Name: collab_escrow_state Creators read own escrow state; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Creators read own escrow state" ON public.collab_escrow_state FOR SELECT TO authenticated USING ((creator_id = auth.uid()));


--
-- Name: email_send_log Service role can insert send log; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Service role can insert send log" ON public.email_send_log FOR INSERT WITH CHECK ((auth.role() = 'service_role'::text));


--
-- Name: suppressed_emails Service role can insert suppressed emails; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Service role can insert suppressed emails" ON public.suppressed_emails FOR INSERT WITH CHECK ((auth.role() = 'service_role'::text));


--
-- Name: email_unsubscribe_tokens Service role can insert tokens; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Service role can insert tokens" ON public.email_unsubscribe_tokens FOR INSERT WITH CHECK ((auth.role() = 'service_role'::text));


--
-- Name: email_send_state Service role can manage send state; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Service role can manage send state" ON public.email_send_state USING ((auth.role() = 'service_role'::text)) WITH CHECK ((auth.role() = 'service_role'::text));


--
-- Name: email_unsubscribe_tokens Service role can mark tokens as used; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Service role can mark tokens as used" ON public.email_unsubscribe_tokens FOR UPDATE USING ((auth.role() = 'service_role'::text)) WITH CHECK ((auth.role() = 'service_role'::text));


--
-- Name: email_send_log Service role can read send log; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Service role can read send log" ON public.email_send_log FOR SELECT USING ((auth.role() = 'service_role'::text));


--
-- Name: suppressed_emails Service role can read suppressed emails; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Service role can read suppressed emails" ON public.suppressed_emails FOR SELECT USING ((auth.role() = 'service_role'::text));


--
-- Name: email_unsubscribe_tokens Service role can read tokens; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Service role can read tokens" ON public.email_unsubscribe_tokens FOR SELECT USING ((auth.role() = 'service_role'::text));


--
-- Name: email_send_log Service role can update send log; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Service role can update send log" ON public.email_send_log FOR UPDATE USING ((auth.role() = 'service_role'::text)) WITH CHECK ((auth.role() = 'service_role'::text));


--
-- Name: user_roles Users can view their own roles; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view their own roles" ON public.user_roles FOR SELECT TO authenticated USING ((auth.uid() = user_id));


--
-- Name: premium_grants Users read own grants; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users read own grants" ON public.premium_grants FOR SELECT TO authenticated USING ((auth.uid() = creator_id));


--
-- Name: premium_subscriptions Users read own premium subscription; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users read own premium subscription" ON public.premium_subscriptions FOR SELECT TO authenticated USING ((auth.uid() = user_id));


--
-- Name: promo_redemptions Users read own redemptions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users read own redemptions" ON public.promo_redemptions FOR SELECT TO authenticated USING ((auth.uid() = user_id));


--
-- Name: post_views Viewers can read their own views; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Viewers can read their own views" ON public.post_views FOR SELECT TO authenticated USING ((auth.uid() = viewer_id));


--
-- Name: post_views Viewers can record their own views; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Viewers can record their own views" ON public.post_views FOR INSERT TO authenticated WITH CHECK ((auth.uid() = viewer_id));


--
-- Name: account_suspensions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.account_suspensions ENABLE ROW LEVEL SECURITY;

--
-- Name: booking_invite_emails; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.booking_invite_emails ENABLE ROW LEVEL SECURITY;

--
-- Name: brand_ad_copies; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.brand_ad_copies ENABLE ROW LEVEL SECURITY;

--
-- Name: brand_identities; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.brand_identities ENABLE ROW LEVEL SECURITY;

--
-- Name: brand_identities brand_identities_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY brand_identities_select_own ON public.brand_identities FOR SELECT TO authenticated USING ((auth.uid() = user_id));


--
-- Name: collab_escrow_state; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.collab_escrow_state ENABLE ROW LEVEL SECURITY;

--
-- Name: comment_likes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.comment_likes ENABLE ROW LEVEL SECURITY;

--
-- Name: comment_likes comment_likes readable by all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "comment_likes readable by all" ON public.comment_likes FOR SELECT USING (true);


--
-- Name: comments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;

--
-- Name: comments comments are public; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "comments are public" ON public.comments FOR SELECT TO authenticated, anon USING (true);


--
-- Name: comments comments_delete_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY comments_delete_own ON public.comments FOR DELETE TO authenticated USING ((auth.uid() = user_id));


--
-- Name: comments comments_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY comments_insert_own ON public.comments FOR INSERT TO authenticated WITH CHECK ((auth.uid() = user_id));


--
-- Name: comments comments_read_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY comments_read_all ON public.comments FOR SELECT USING (true);


--
-- Name: content_reports; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.content_reports ENABLE ROW LEVEL SECURITY;

--
-- Name: conversation_participants; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.conversation_participants ENABLE ROW LEVEL SECURITY;

--
-- Name: conversations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;

--
-- Name: conversations conversations_select_member; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY conversations_select_member ON public.conversations FOR SELECT TO authenticated USING ((public.is_conversation_member(id, auth.uid()) OR (created_by = auth.uid())));


--
-- Name: cron_runs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cron_runs ENABLE ROW LEVEL SECURITY;

--
-- Name: directory_sync_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.directory_sync_log ENABLE ROW LEVEL SECURITY;

--
-- Name: email_send_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.email_send_log ENABLE ROW LEVEL SECURITY;

--
-- Name: email_send_state; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.email_send_state ENABLE ROW LEVEL SECURITY;

--
-- Name: email_unsubscribe_tokens; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.email_unsubscribe_tokens ENABLE ROW LEVEL SECURITY;

--
-- Name: follows; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.follows ENABLE ROW LEVEL SECURITY;

--
-- Name: follows follows_delete_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY follows_delete_own ON public.follows FOR DELETE TO authenticated USING ((auth.uid() = follower_id));


--
-- Name: follows follows_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY follows_insert_own ON public.follows FOR INSERT TO authenticated WITH CHECK ((auth.uid() = follower_id));


--
-- Name: follows follows_read_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY follows_read_all ON public.follows FOR SELECT USING (true);


--
-- Name: likes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.likes ENABLE ROW LEVEL SECURITY;

--
-- Name: likes likes_delete_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY likes_delete_own ON public.likes FOR DELETE TO authenticated USING ((auth.uid() = user_id));


--
-- Name: likes likes_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY likes_insert_own ON public.likes FOR INSERT TO authenticated WITH CHECK ((auth.uid() = user_id));


--
-- Name: likes likes_read_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY likes_read_all ON public.likes FOR SELECT USING (true);


--
-- Name: messages; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

--
-- Name: messages messages_select_member; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY messages_select_member ON public.messages FOR SELECT TO authenticated USING (public.is_conversation_member(conversation_id, auth.uid()));


--
-- Name: notifications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

--
-- Name: conversation_participants participants_select_member; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY participants_select_member ON public.conversation_participants FOR SELECT TO authenticated USING (public.is_conversation_member(conversation_id, auth.uid()));


--
-- Name: conversation_participants participants_update_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY participants_update_own ON public.conversation_participants FOR UPDATE TO authenticated USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));


--
-- Name: payment_fulfillments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.payment_fulfillments ENABLE ROW LEVEL SECURITY;

--
-- Name: payout_email_sync; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.payout_email_sync ENABLE ROW LEVEL SECURITY;

--
-- Name: paystack_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.paystack_events ENABLE ROW LEVEL SECURITY;

--
-- Name: paystack_plans; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.paystack_plans ENABLE ROW LEVEL SECURITY;

--
-- Name: post_anon_views; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.post_anon_views ENABLE ROW LEVEL SECURITY;

--
-- Name: post_bookings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.post_bookings ENABLE ROW LEVEL SECURITY;

--
-- Name: post_views; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.post_views ENABLE ROW LEVEL SECURITY;

--
-- Name: posts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;

--
-- Name: posts posts_delete_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY posts_delete_own ON public.posts FOR DELETE TO authenticated USING ((auth.uid() = creator_id));


--
-- Name: posts posts_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY posts_insert_own ON public.posts FOR INSERT TO authenticated WITH CHECK ((auth.uid() = creator_id));


--
-- Name: posts posts_read_authenticated; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY posts_read_authenticated ON public.posts FOR SELECT TO authenticated USING (true);


--
-- Name: posts posts_update_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY posts_update_own ON public.posts FOR UPDATE TO authenticated USING ((auth.uid() = creator_id));


--
-- Name: premium_grants; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.premium_grants ENABLE ROW LEVEL SECURITY;

--
-- Name: premium_subscription_secrets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.premium_subscription_secrets ENABLE ROW LEVEL SECURITY;

--
-- Name: premium_subscriptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.premium_subscriptions ENABLE ROW LEVEL SECURITY;

--
-- Name: profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: profiles profiles_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_insert_own ON public.profiles FOR INSERT TO authenticated WITH CHECK ((auth.uid() = id));


--
-- Name: profiles profiles_read_authenticated; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_read_authenticated ON public.profiles FOR SELECT TO authenticated USING (true);


--
-- Name: profiles profiles_update_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_update_own ON public.profiles FOR UPDATE TO authenticated USING ((auth.uid() = id));


--
-- Name: promo_redemptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.promo_redemptions ENABLE ROW LEVEL SECURITY;

--
-- Name: saves; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.saves ENABLE ROW LEVEL SECURITY;

--
-- Name: sign_in_attempts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sign_in_attempts ENABLE ROW LEVEL SECURITY;

--
-- Name: storage_cleanup_queue; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.storage_cleanup_queue ENABLE ROW LEVEL SECURITY;

--
-- Name: stories; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.stories ENABLE ROW LEVEL SECURITY;

--
-- Name: stories stories_delete_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY stories_delete_own ON public.stories FOR DELETE TO authenticated USING ((user_id = auth.uid()));


--
-- Name: stories stories_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY stories_insert_own ON public.stories FOR INSERT TO authenticated WITH CHECK ((user_id = auth.uid()));


--
-- Name: stories stories_select_connected; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY stories_select_connected ON public.stories FOR SELECT TO authenticated USING (((expires_at > now()) AND ((user_id = auth.uid()) OR public.has_follow_link(auth.uid(), user_id))));


--
-- Name: story_views; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.story_views ENABLE ROW LEVEL SECURITY;

--
-- Name: story_views story_views_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_views_insert_own ON public.story_views FOR INSERT TO authenticated WITH CHECK ((viewer_id = auth.uid()));


--
-- Name: story_views story_views_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY story_views_select ON public.story_views FOR SELECT TO authenticated USING (((viewer_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM public.stories s
  WHERE ((s.id = story_views.story_id) AND (s.user_id = auth.uid()))))));


--
-- Name: subscriptions subs_delete_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY subs_delete_own ON public.subscriptions FOR DELETE TO authenticated USING ((auth.uid() = subscriber_id));


--
-- Name: subscriptions subs_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY subs_insert_own ON public.subscriptions FOR INSERT TO authenticated WITH CHECK ((auth.uid() = subscriber_id));


--
-- Name: subscriptions subs_read_own_or_creator; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY subs_read_own_or_creator ON public.subscriptions FOR SELECT TO authenticated USING (((auth.uid() = subscriber_id) OR (auth.uid() = creator_id)));


--
-- Name: subscriptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;

--
-- Name: suppressed_emails; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.suppressed_emails ENABLE ROW LEVEL SECURITY;

--
-- Name: sync_request_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sync_request_log ENABLE ROW LEVEL SECURITY;

--
-- Name: user_roles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

--
-- Name: comment_likes users can like as themselves; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "users can like as themselves" ON public.comment_likes FOR INSERT TO authenticated WITH CHECK ((auth.uid() = user_id));


--
-- Name: comment_likes users can unlike their own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "users can unlike their own" ON public.comment_likes FOR DELETE TO authenticated USING ((auth.uid() = user_id));


--
-- Name: notifications users delete own notifications; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "users delete own notifications" ON public.notifications FOR DELETE TO authenticated USING ((auth.uid() = user_id));


--
-- Name: saves users manage own saves; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "users manage own saves" ON public.saves TO authenticated USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));


--
-- Name: notifications users read own notifications; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "users read own notifications" ON public.notifications FOR SELECT TO authenticated USING ((auth.uid() = user_id));


--
-- Name: notifications users update own notifications; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "users update own notifications" ON public.notifications FOR UPDATE TO authenticated USING ((auth.uid() = user_id));


--
-- Name: video_normalization_claims; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.video_normalization_claims ENABLE ROW LEVEL SECURITY;

--
-- Name: video_normalization_holds; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.video_normalization_holds ENABLE ROW LEVEL SECURITY;

--
-- Name: supabase_realtime collab_escrow_state; Type: PUBLICATION TABLE; Schema: public; Owner: -
--

ALTER PUBLICATION supabase_realtime ADD TABLE ONLY public.collab_escrow_state;


--
-- Name: supabase_realtime comments; Type: PUBLICATION TABLE; Schema: public; Owner: -
--

ALTER PUBLICATION supabase_realtime ADD TABLE ONLY public.comments;


--
-- Name: supabase_realtime follows; Type: PUBLICATION TABLE; Schema: public; Owner: -
--

ALTER PUBLICATION supabase_realtime ADD TABLE ONLY public.follows;


--
-- Name: supabase_realtime likes; Type: PUBLICATION TABLE; Schema: public; Owner: -
--

ALTER PUBLICATION supabase_realtime ADD TABLE ONLY public.likes;


--
-- Name: supabase_realtime messages; Type: PUBLICATION TABLE; Schema: public; Owner: -
--

ALTER PUBLICATION supabase_realtime ADD TABLE ONLY public.messages;


--
-- Name: supabase_realtime notifications; Type: PUBLICATION TABLE; Schema: public; Owner: -
--

ALTER PUBLICATION supabase_realtime ADD TABLE ONLY public.notifications;


--
-- Name: supabase_realtime posts; Type: PUBLICATION TABLE; Schema: public; Owner: -
--

ALTER PUBLICATION supabase_realtime ADD TABLE ONLY public.posts;


--
-- Name: supabase_realtime subscriptions; Type: PUBLICATION TABLE; Schema: public; Owner: -
--

ALTER PUBLICATION supabase_realtime ADD TABLE ONLY public.subscriptions;


--
-- Name: FUNCTION account_storage_paths(_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.account_storage_paths(_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.account_storage_paths(_user_id uuid) TO service_role;


--
-- Name: FUNCTION activate_paid_grant(_user_id uuid, _ref text, _cents integer, _currency text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.activate_paid_grant(_user_id uuid, _ref text, _cents integer, _currency text) FROM PUBLIC;


--
-- Name: FUNCTION append_report_evidence(_report_id uuid, _copies text[], _not_copied text[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.append_report_evidence(_report_id uuid, _copies text[], _not_copied text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.append_report_evidence(_report_id uuid, _copies text[], _not_copied text[]) TO service_role;


--
-- Name: FUNCTION apply_premium_to_profile(_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.apply_premium_to_profile(_user_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION approved_verified_count(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.approved_verified_count() FROM PUBLIC;
GRANT ALL ON FUNCTION public.approved_verified_count() TO service_role;


--
-- Name: FUNCTION beta50_slots_remaining(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.beta50_slots_remaining() FROM PUBLIC;
GRANT ALL ON FUNCTION public.beta50_slots_remaining() TO service_role;


--
-- Name: FUNCTION bind_booked_post(p_post_id uuid, p_creator_id uuid, p_booking_id uuid, p_campaign_code text, p_content_type text, p_slots_left integer, p_brand_name text, p_brand_user_id text, p_brand_username text, p_brand_logo_url text, p_ends_at timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.bind_booked_post(p_post_id uuid, p_creator_id uuid, p_booking_id uuid, p_campaign_code text, p_content_type text, p_slots_left integer, p_brand_name text, p_brand_user_id text, p_brand_username text, p_brand_logo_url text, p_ends_at timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.bind_booked_post(p_post_id uuid, p_creator_id uuid, p_booking_id uuid, p_campaign_code text, p_content_type text, p_slots_left integer, p_brand_name text, p_brand_user_id text, p_brand_username text, p_brand_logo_url text, p_ends_at timestamp with time zone) TO service_role;


--
-- Name: FUNCTION booked_files_held(p_post uuid, p_creator uuid, p_deliverable uuid, p_files text[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.booked_files_held(p_post uuid, p_creator uuid, p_deliverable uuid, p_files text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.booked_files_held(p_post uuid, p_creator uuid, p_deliverable uuid, p_files text[]) TO service_role;


--
-- Name: TABLE post_bookings; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.post_bookings TO service_role;


--
-- Name: FUNCTION booked_release_reason(b public.post_bookings, p_now timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.booked_release_reason(b public.post_bookings, p_now timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.booked_release_reason(b public.post_bookings, p_now timestamp with time zone) TO service_role;


--
-- Name: FUNCTION booked_rights_end(p_approved_at timestamp with time zone, p_paid_at timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.booked_rights_end(p_approved_at timestamp with time zone, p_paid_at timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.booked_rights_end(p_approved_at timestamp with time zone, p_paid_at timestamp with time zone) TO service_role;


--
-- Name: FUNCTION brand_ad_paths_in_use(p_names text[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.brand_ad_paths_in_use(p_names text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.brand_ad_paths_in_use(p_names text[]) TO service_role;


--
-- Name: FUNCTION cancel_premium(_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.cancel_premium(_user_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION claim_beta50_slot(_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.claim_beta50_slot(_user_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION claim_report_action(_report_id uuid, _seconds integer, _token uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.claim_report_action(_report_id uuid, _seconds integer, _token uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_report_action(_report_id uuid, _seconds integer, _token uuid) TO service_role;


--
-- Name: FUNCTION content_reports_rate_limit(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.content_reports_rate_limit() TO anon;
GRANT ALL ON FUNCTION public.content_reports_rate_limit() TO authenticated;
GRANT ALL ON FUNCTION public.content_reports_rate_limit() TO service_role;


--
-- Name: FUNCTION create_booked_post(p_post jsonb, p_booking_id uuid, p_campaign_code text, p_content_type text, p_slots_left integer, p_brand_name text, p_brand_user_id text, p_brand_username text, p_brand_logo_url text, p_ends_at timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_booked_post(p_post jsonb, p_booking_id uuid, p_campaign_code text, p_content_type text, p_slots_left integer, p_brand_name text, p_brand_user_id text, p_brand_username text, p_brand_logo_url text, p_ends_at timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_booked_post(p_post jsonb, p_booking_id uuid, p_campaign_code text, p_content_type text, p_slots_left integer, p_brand_name text, p_brand_user_id text, p_brand_username text, p_brand_logo_url text, p_ends_at timestamp with time zone) TO service_role;


--
-- Name: FUNCTION creator_deletion_blocker(_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.creator_deletion_blocker(_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.creator_deletion_blocker(_user_id uuid) TO service_role;


--
-- Name: FUNCTION delete_brand_copy(_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.delete_brand_copy(_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.delete_brand_copy(_user_id uuid) TO service_role;


--
-- Name: FUNCTION delete_creator_account_data(_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.delete_creator_account_data(_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.delete_creator_account_data(_user_id uuid) TO service_role;


--
-- Name: FUNCTION detach_account_from_chats(_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.detach_account_from_chats(_user_id uuid) FROM PUBLIC;


--
-- Name: TABLE premium_subscriptions; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.premium_subscriptions TO service_role;
GRANT SELECT ON TABLE public.premium_subscriptions TO authenticated;


--
-- Name: FUNCTION ensure_premium_row(_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.ensure_premium_row(_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.ensure_premium_row(_user_id uuid) TO service_role;


--
-- Name: FUNCTION extend_report_action(_report_id uuid, _token uuid, _seconds integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.extend_report_action(_report_id uuid, _token uuid, _seconds integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.extend_report_action(_report_id uuid, _token uuid, _seconds integer) TO service_role;


--
-- Name: FUNCTION fail_brand_ad_copy(p_asset uuid, p_error text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.fail_brand_ad_copy(p_asset uuid, p_error text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.fail_brand_ad_copy(p_asset uuid, p_error text) TO service_role;


--
-- Name: FUNCTION finish_brand_ad_copy(p_asset uuid, p_files jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.finish_brand_ad_copy(p_asset uuid, p_files jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.finish_brand_ad_copy(p_asset uuid, p_files jsonb) TO service_role;


--
-- Name: FUNCTION frozen_booked_media(p_names text[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.frozen_booked_media(p_names text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.frozen_booked_media(p_names text[]) TO service_role;


--
-- Name: FUNCTION guard_booked_post_delete(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.guard_booked_post_delete() FROM PUBLIC;
GRANT ALL ON FUNCTION public.guard_booked_post_delete() TO service_role;


--
-- Name: FUNCTION guard_booked_post_edit(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.guard_booked_post_edit() FROM PUBLIC;
GRANT ALL ON FUNCTION public.guard_booked_post_edit() TO service_role;


--
-- Name: FUNCTION guard_premium_downgrade(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.guard_premium_downgrade() FROM PUBLIC;


--
-- Name: FUNCTION handle_new_user(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC;
GRANT ALL ON FUNCTION public.handle_new_user() TO service_role;


--
-- Name: FUNCTION has_follow_link(_a uuid, _b uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.has_follow_link(_a uuid, _b uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.has_follow_link(_a uuid, _b uuid) TO authenticated;
GRANT ALL ON FUNCTION public.has_follow_link(_a uuid, _b uuid) TO service_role;


--
-- Name: FUNCTION has_role(_user_id uuid, _role public.app_role); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.has_role(_user_id uuid, _role public.app_role) FROM PUBLIC;
GRANT ALL ON FUNCTION public.has_role(_user_id uuid, _role public.app_role) TO service_role;


--
-- Name: FUNCTION increment_post_views(_post_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.increment_post_views(_post_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.increment_post_views(_post_id uuid) TO service_role;


--
-- Name: FUNCTION increment_post_views(_post_id uuid, _anon_key text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.increment_post_views(_post_id uuid, _anon_key text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.increment_post_views(_post_id uuid, _anon_key text) TO service_role;


--
-- Name: FUNCTION is_booked_media(p_name text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.is_booked_media(p_name text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_booked_media(p_name text) TO authenticated;
GRANT ALL ON FUNCTION public.is_booked_media(p_name text) TO service_role;


--
-- Name: FUNCTION is_conversation_member(_conversation_id uuid, _user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.is_conversation_member(_conversation_id uuid, _user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_conversation_member(_conversation_id uuid, _user_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.is_conversation_member(_conversation_id uuid, _user_id uuid) TO service_role;


--
-- Name: FUNCTION is_handle_available(_handle text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.is_handle_available(_handle text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_handle_available(_handle text) TO service_role;


--
-- Name: FUNCTION is_suspended(_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.is_suspended(_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_suspended(_user_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.is_suspended(_user_id uuid) TO service_role;


--
-- Name: FUNCTION normalize_staging_path_ok(p_name text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.normalize_staging_path_ok(p_name text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.normalize_staging_path_ok(p_name text) TO authenticated;
GRANT ALL ON FUNCTION public.normalize_staging_path_ok(p_name text) TO service_role;


--
-- Name: FUNCTION notify_on_comment(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.notify_on_comment() FROM PUBLIC;
GRANT ALL ON FUNCTION public.notify_on_comment() TO service_role;


--
-- Name: FUNCTION notify_on_follow(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.notify_on_follow() FROM PUBLIC;
GRANT ALL ON FUNCTION public.notify_on_follow() TO service_role;


--
-- Name: FUNCTION notify_on_like(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.notify_on_like() FROM PUBLIC;
GRANT ALL ON FUNCTION public.notify_on_like() TO service_role;


--
-- Name: FUNCTION notify_on_subscribe(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.notify_on_subscribe() FROM PUBLIC;
GRANT ALL ON FUNCTION public.notify_on_subscribe() TO service_role;


--
-- Name: FUNCTION one_direct_chat_per_pair(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.one_direct_chat_per_pair() FROM PUBLIC;
GRANT ALL ON FUNCTION public.one_direct_chat_per_pair() TO service_role;


--
-- Name: FUNCTION one_live_claim_per_helper(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.one_live_claim_per_helper() FROM PUBLIC;
GRANT ALL ON FUNCTION public.one_live_claim_per_helper() TO service_role;


--
-- Name: FUNCTION paystack_event_keep_payload(_payload jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.paystack_event_keep_payload(_payload jsonb) FROM PUBLIC;


--
-- Name: FUNCTION protect_brand_identity_username(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.protect_brand_identity_username() FROM PUBLIC;
GRANT ALL ON FUNCTION public.protect_brand_identity_username() TO service_role;


--
-- Name: FUNCTION protect_brand_profile_handle(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.protect_brand_profile_handle() FROM PUBLIC;
GRANT ALL ON FUNCTION public.protect_brand_profile_handle() TO service_role;


--
-- Name: FUNCTION protect_profile_sensitive_fields(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.protect_profile_sensitive_fields() FROM PUBLIC;
GRANT ALL ON FUNCTION public.protect_profile_sensitive_fields() TO service_role;


--
-- Name: FUNCTION protect_profile_sensitive_insert(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.protect_profile_sensitive_insert() FROM PUBLIC;
GRANT ALL ON FUNCTION public.protect_profile_sensitive_insert() TO service_role;


--
-- Name: FUNCTION purge_brand_ad_copy(p_asset uuid, p_reason text, p_notice text, p_moderator boolean, p_report uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.purge_brand_ad_copy(p_asset uuid, p_reason text, p_notice text, p_moderator boolean, p_report uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.purge_brand_ad_copy(p_asset uuid, p_reason text, p_notice text, p_moderator boolean, p_report uuid) TO service_role;


--
-- Name: FUNCTION queue_account_storage(_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.queue_account_storage(_user_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION queue_deleted_brand_ad_copy(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.queue_deleted_brand_ad_copy() FROM PUBLIC;
GRANT ALL ON FUNCTION public.queue_deleted_brand_ad_copy() TO service_role;


--
-- Name: FUNCTION record_post_view(_post_id uuid, _viewer_id uuid, _anon_key text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_post_view(_post_id uuid, _viewer_id uuid, _anon_key text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_post_view(_post_id uuid, _viewer_id uuid, _anon_key text) TO service_role;


--
-- Name: FUNCTION record_report_action(_report_id uuid, _moderator uuid, _action text, _note text, _reference text, _detail text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_report_action(_report_id uuid, _moderator uuid, _action text, _note text, _reference text, _detail text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_report_action(_report_id uuid, _moderator uuid, _action text, _note text, _reference text, _detail text) TO service_role;


--
-- Name: FUNCTION record_watch_session(_post_id uuid, _watched_ms integer, _duration_ms integer, _completed boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_watch_session(_post_id uuid, _watched_ms integer, _duration_ms integer, _completed boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_watch_session(_post_id uuid, _watched_ms integer, _duration_ms integer, _completed boolean) TO service_role;


--
-- Name: FUNCTION reject_suspended_author(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.reject_suspended_author() FROM PUBLIC;
GRANT ALL ON FUNCTION public.reject_suspended_author() TO service_role;


--
-- Name: FUNCTION reject_suspended_delete(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.reject_suspended_delete() FROM PUBLIC;
GRANT ALL ON FUNCTION public.reject_suspended_delete() TO service_role;


--
-- Name: FUNCTION reject_suspended_profile_edit(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.reject_suspended_profile_edit() FROM PUBLIC;
GRANT ALL ON FUNCTION public.reject_suspended_profile_edit() TO service_role;


--
-- Name: FUNCTION release_booked_files(p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.release_booked_files(p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.release_booked_files(p_limit integer) TO service_role;


--
-- Name: FUNCTION release_booked_files_detail(p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.release_booked_files_detail(p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.release_booked_files_detail(p_limit integer) TO service_role;


--
-- Name: FUNCTION release_report_action(_report_id uuid, _token uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.release_report_action(_report_id uuid, _token uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.release_report_action(_report_id uuid, _token uuid) TO service_role;


--
-- Name: FUNCTION revoke_user_sessions(_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.revoke_user_sessions(_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.revoke_user_sessions(_user_id uuid) TO service_role;


--
-- Name: FUNCTION settle_my_premium(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.settle_my_premium() FROM PUBLIC;
GRANT ALL ON FUNCTION public.settle_my_premium() TO authenticated;
GRANT ALL ON FUNCTION public.settle_my_premium() TO service_role;


--
-- Name: FUNCTION settle_premium_periods(_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.settle_premium_periods(_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.settle_premium_periods(_user_id uuid) TO service_role;


--
-- Name: FUNCTION stamp_brand_ad_creator_deleted(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.stamp_brand_ad_creator_deleted() FROM PUBLIC;
GRANT ALL ON FUNCTION public.stamp_brand_ad_creator_deleted() TO service_role;


--
-- Name: FUNCTION stamp_escrow_payout_paid_at(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.stamp_escrow_payout_paid_at() FROM PUBLIC;
GRANT ALL ON FUNCTION public.stamp_escrow_payout_paid_at() TO service_role;


--
-- Name: FUNCTION start_brand_ad_copy(p_asset uuid, p_brand text, p_creator uuid, p_booking uuid, p_deliverable uuid, p_post uuid, p_media_kind text, p_files jsonb, p_sources text[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.start_brand_ad_copy(p_asset uuid, p_brand text, p_creator uuid, p_booking uuid, p_deliverable uuid, p_post uuid, p_media_kind text, p_files jsonb, p_sources text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.start_brand_ad_copy(p_asset uuid, p_brand text, p_creator uuid, p_booking uuid, p_deliverable uuid, p_post uuid, p_media_kind text, p_files jsonb, p_sources text[]) TO service_role;


--
-- Name: FUNCTION storage_cleanup_token_valid(_token text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.storage_cleanup_token_valid(_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.storage_cleanup_token_valid(_token text) TO service_role;


--
-- Name: FUNCTION sync_profile_from_premium(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.sync_profile_from_premium() FROM PUBLIC;


--
-- Name: TABLE account_suspensions; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.account_suspensions TO service_role;


--
-- Name: TABLE premium_grants; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.premium_grants TO anon;
GRANT ALL ON TABLE public.premium_grants TO authenticated;
GRANT ALL ON TABLE public.premium_grants TO service_role;


--
-- Name: TABLE profiles; Type: ACL; Schema: public; Owner: -
--

GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE public.profiles TO anon;
GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE public.profiles TO authenticated;
GRANT ALL ON TABLE public.profiles TO service_role;


--
-- Name: COLUMN profiles.id; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(id) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.handle; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(handle) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.display_name; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(display_name) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.bio; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(bio) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.avatar_url; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(avatar_url) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.verified; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(verified) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.tier; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(tier) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.rate_photo; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(rate_photo) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.rate_reel; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(rate_reel) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.rate_video; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(rate_video) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.categories; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(categories) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.created_at; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(created_at) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.updated_at; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(updated_at) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.is_premium; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(is_premium) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.verification_status; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(verification_status) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.verification_requested_at; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(verification_requested_at) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.verified_at; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(verified_at) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.accepted_privacy_at; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(accepted_privacy_at) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.accepted_terms_at; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(accepted_terms_at) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.notif_likes; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(notif_likes) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.notif_comments; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(notif_comments) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.notif_follows; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(notif_follows) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.disabled; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(disabled) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.x_handle; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(x_handle) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.x_followers; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(x_followers) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.premium_expires_at; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(premium_expires_at) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.niche; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(niche) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.region; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(region) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.city; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(city) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.languages; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(languages) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.cover_url; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(cover_url) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.handle_updated_at; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(handle_updated_at) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.billing_email; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(billing_email),INSERT(billing_email),UPDATE(billing_email) ON TABLE public.profiles TO service_role;


--
-- Name: COLUMN profiles.availability_status; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(availability_status) ON TABLE public.profiles TO authenticated;


--
-- Name: TABLE promo_redemptions; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.promo_redemptions TO anon;
GRANT ALL ON TABLE public.promo_redemptions TO authenticated;
GRANT ALL ON TABLE public.promo_redemptions TO service_role;


--
-- Name: TABLE beta50_audit_log; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.beta50_audit_log TO service_role;


--
-- Name: TABLE booking_invite_emails; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.booking_invite_emails TO anon;
GRANT ALL ON TABLE public.booking_invite_emails TO authenticated;
GRANT ALL ON TABLE public.booking_invite_emails TO service_role;


--
-- Name: TABLE brand_ad_copies; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.brand_ad_copies TO service_role;


--
-- Name: TABLE brand_identities; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.brand_identities TO anon;
GRANT ALL ON TABLE public.brand_identities TO authenticated;
GRANT ALL ON TABLE public.brand_identities TO service_role;


--
-- Name: TABLE collab_escrow_state; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.collab_escrow_state TO anon;
GRANT ALL ON TABLE public.collab_escrow_state TO authenticated;
GRANT ALL ON TABLE public.collab_escrow_state TO service_role;


--
-- Name: TABLE comment_likes; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.comment_likes TO anon;
GRANT ALL ON TABLE public.comment_likes TO authenticated;
GRANT ALL ON TABLE public.comment_likes TO service_role;


--
-- Name: TABLE comments; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.comments TO anon;
GRANT ALL ON TABLE public.comments TO authenticated;
GRANT ALL ON TABLE public.comments TO service_role;


--
-- Name: TABLE content_reports; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.content_reports TO service_role;


--
-- Name: TABLE conversation_participants; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.conversation_participants TO service_role;
GRANT SELECT ON TABLE public.conversation_participants TO authenticated;


--
-- Name: COLUMN conversation_participants.last_read_at; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(last_read_at) ON TABLE public.conversation_participants TO authenticated;


--
-- Name: TABLE conversations; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.conversations TO service_role;
GRANT SELECT ON TABLE public.conversations TO authenticated;


--
-- Name: TABLE cron_runs; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.cron_runs TO anon;
GRANT ALL ON TABLE public.cron_runs TO authenticated;
GRANT ALL ON TABLE public.cron_runs TO service_role;


--
-- Name: TABLE directory_sync_log; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.directory_sync_log TO anon;
GRANT ALL ON TABLE public.directory_sync_log TO authenticated;
GRANT ALL ON TABLE public.directory_sync_log TO service_role;


--
-- Name: TABLE email_send_log; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.email_send_log TO anon;
GRANT ALL ON TABLE public.email_send_log TO authenticated;
GRANT ALL ON TABLE public.email_send_log TO service_role;


--
-- Name: TABLE email_send_state; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.email_send_state TO anon;
GRANT ALL ON TABLE public.email_send_state TO authenticated;
GRANT ALL ON TABLE public.email_send_state TO service_role;


--
-- Name: TABLE email_unsubscribe_tokens; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.email_unsubscribe_tokens TO anon;
GRANT ALL ON TABLE public.email_unsubscribe_tokens TO authenticated;
GRANT ALL ON TABLE public.email_unsubscribe_tokens TO service_role;


--
-- Name: TABLE follows; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.follows TO anon;
GRANT ALL ON TABLE public.follows TO authenticated;
GRANT ALL ON TABLE public.follows TO service_role;


--
-- Name: TABLE likes; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.likes TO anon;
GRANT ALL ON TABLE public.likes TO authenticated;
GRANT ALL ON TABLE public.likes TO service_role;


--
-- Name: TABLE messages; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.messages TO service_role;
GRANT SELECT ON TABLE public.messages TO authenticated;


--
-- Name: TABLE notifications; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.notifications TO anon;
GRANT ALL ON TABLE public.notifications TO authenticated;
GRANT ALL ON TABLE public.notifications TO service_role;


--
-- Name: TABLE payment_fulfillments; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.payment_fulfillments TO service_role;


--
-- Name: TABLE payout_email_sync; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.payout_email_sync TO anon;
GRANT ALL ON TABLE public.payout_email_sync TO authenticated;
GRANT ALL ON TABLE public.payout_email_sync TO service_role;


--
-- Name: TABLE paystack_events; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.paystack_events TO service_role;


--
-- Name: TABLE paystack_plans; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.paystack_plans TO service_role;


--
-- Name: TABLE post_anon_views; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.post_anon_views TO anon;
GRANT ALL ON TABLE public.post_anon_views TO authenticated;
GRANT ALL ON TABLE public.post_anon_views TO service_role;


--
-- Name: TABLE post_views; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.post_views TO anon;
GRANT ALL ON TABLE public.post_views TO authenticated;
GRANT ALL ON TABLE public.post_views TO service_role;


--
-- Name: TABLE posts; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.posts TO anon;
GRANT ALL ON TABLE public.posts TO authenticated;
GRANT ALL ON TABLE public.posts TO service_role;


--
-- Name: TABLE premium_subscription_secrets; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.premium_subscription_secrets TO service_role;


--
-- Name: TABLE saves; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.saves TO anon;
GRANT ALL ON TABLE public.saves TO authenticated;
GRANT ALL ON TABLE public.saves TO service_role;


--
-- Name: TABLE sign_in_attempts; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.sign_in_attempts TO service_role;


--
-- Name: TABLE storage_cleanup_queue; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.storage_cleanup_queue TO service_role;


--
-- Name: TABLE stories; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.stories TO anon;
GRANT ALL ON TABLE public.stories TO authenticated;
GRANT ALL ON TABLE public.stories TO service_role;


--
-- Name: TABLE story_views; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.story_views TO anon;
GRANT ALL ON TABLE public.story_views TO authenticated;
GRANT ALL ON TABLE public.story_views TO service_role;


--
-- Name: TABLE subscriptions; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.subscriptions TO anon;
GRANT ALL ON TABLE public.subscriptions TO authenticated;
GRANT ALL ON TABLE public.subscriptions TO service_role;


--
-- Name: TABLE suppressed_emails; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.suppressed_emails TO anon;
GRANT ALL ON TABLE public.suppressed_emails TO authenticated;
GRANT ALL ON TABLE public.suppressed_emails TO service_role;


--
-- Name: TABLE sync_request_log; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.sync_request_log TO service_role;


--
-- Name: TABLE user_roles; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.user_roles TO anon;
GRANT ALL ON TABLE public.user_roles TO authenticated;
GRANT ALL ON TABLE public.user_roles TO service_role;


--
-- Name: TABLE video_normalization_claims; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.video_normalization_claims TO service_role;


--
-- Name: TABLE video_normalization_holds; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.video_normalization_holds TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO service_role;


--
-- PostgreSQL database dump complete
--



-- ===== storage buckets (export bucket excluded) =====
INSERT INTO storage.buckets (id,name,public,file_size_limit,allowed_mime_types) VALUES ('brand-ads','brand-ads','f',524288000,NULL) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id,name,public,file_size_limit,allowed_mime_types) VALUES ('creator-media','creator-media','t',NULL,NULL) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id,name,public,file_size_limit,allowed_mime_types) VALUES ('normalize-staging','normalize-staging','f',524288000,'{video/mp4}'::text[]) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id,name,public,file_size_limit,allowed_mime_types) VALUES ('safety-evidence','safety-evidence','f',NULL,NULL) ON CONFLICT (id) DO NOTHING;

-- ===== storage.objects / realtime.messages policies and auth trigger (whole statements via TOC) =====
--
-- PostgreSQL database dump
--


-- Dumped from database version 17.6
-- Dumped by pg_dump version 18.6 (Debian 18.6-3)


--
-- Name: users on_auth_user_created; Type: TRIGGER; Schema: auth; Owner: -
--

CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();


--
-- Name: messages Users can join own notif channel; Type: POLICY; Schema: realtime; Owner: -
--

CREATE POLICY "Users can join own notif channel" ON realtime.messages FOR SELECT TO authenticated USING (((realtime.topic() = ('notif:'::text || (auth.uid())::text)) OR (realtime.topic() ~~ 'post-metrics:%'::text)));


--
-- Name: messages Users can send to own notif channel; Type: POLICY; Schema: realtime; Owner: -
--

CREATE POLICY "Users can send to own notif channel" ON realtime.messages FOR INSERT TO authenticated WITH CHECK (((realtime.topic() = ('notif:'::text || (auth.uid())::text)) OR (realtime.topic() ~~ 'post-metrics:%'::text)));


--
-- Name: objects avatars delete own; Type: POLICY; Schema: storage; Owner: -
--

CREATE POLICY "avatars delete own" ON storage.objects FOR DELETE TO authenticated USING (((bucket_id = 'creator-media'::text) AND ((storage.foldername(name))[1] = 'avatars'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)));


--
-- Name: objects avatars read public; Type: POLICY; Schema: storage; Owner: -
--

CREATE POLICY "avatars read public" ON storage.objects FOR SELECT TO authenticated, anon USING (((bucket_id = 'creator-media'::text) AND ((storage.foldername(name))[1] = 'avatars'::text)));


--
-- Name: objects avatars update own; Type: POLICY; Schema: storage; Owner: -
--

CREATE POLICY "avatars update own" ON storage.objects FOR UPDATE TO authenticated USING (((bucket_id = 'creator-media'::text) AND ((storage.foldername(name))[1] = 'avatars'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)));


--
-- Name: objects avatars upload own; Type: POLICY; Schema: storage; Owner: -
--

CREATE POLICY "avatars upload own" ON storage.objects FOR INSERT TO authenticated WITH CHECK (((bucket_id = 'creator-media'::text) AND ((storage.foldername(name))[1] = 'avatars'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)));


--
-- Name: objects booked_media_no_delete; Type: POLICY; Schema: storage; Owner: -
--

CREATE POLICY booked_media_no_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated USING (((bucket_id <> 'creator-media'::text) OR (NOT public.is_booked_media(name))));


--
-- Name: objects booked_media_no_update; Type: POLICY; Schema: storage; Owner: -
--

CREATE POLICY booked_media_no_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated USING (((bucket_id <> 'creator-media'::text) OR (NOT public.is_booked_media(name)))) WITH CHECK (((bucket_id <> 'creator-media'::text) OR (NOT public.is_booked_media(name))));


--
-- Name: objects creator_media_delete_own; Type: POLICY; Schema: storage; Owner: -
--

CREATE POLICY creator_media_delete_own ON storage.objects FOR DELETE TO authenticated USING (((bucket_id = 'creator-media'::text) AND ((auth.uid())::text = (storage.foldername(name))[1])));


--
-- Name: objects creator_media_insert_own; Type: POLICY; Schema: storage; Owner: -
--

CREATE POLICY creator_media_insert_own ON storage.objects FOR INSERT TO authenticated WITH CHECK (((bucket_id = 'creator-media'::text) AND ((auth.uid())::text = (storage.foldername(name))[1])));


--
-- Name: objects creator_media_read_own; Type: POLICY; Schema: storage; Owner: -
--

CREATE POLICY creator_media_read_own ON storage.objects FOR SELECT TO authenticated USING (((bucket_id = 'creator-media'::text) AND ((auth.uid())::text = (storage.foldername(name))[1])));


--
-- Name: objects creator_media_update_own; Type: POLICY; Schema: storage; Owner: -
--

CREATE POLICY creator_media_update_own ON storage.objects FOR UPDATE TO authenticated USING (((bucket_id = 'creator-media'::text) AND ((auth.uid())::text = (storage.foldername(name))[1])));


--
-- Name: objects normalize_staging_insert_claimed; Type: POLICY; Schema: storage; Owner: -
--

CREATE POLICY normalize_staging_insert_claimed ON storage.objects FOR INSERT TO authenticated WITH CHECK (((bucket_id = 'normalize-staging'::text) AND public.normalize_staging_path_ok(name)));


--
-- Name: objects normalize_staging_read_own; Type: POLICY; Schema: storage; Owner: -
--

CREATE POLICY normalize_staging_read_own ON storage.objects FOR SELECT TO authenticated USING (((bucket_id = 'normalize-staging'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));


--
-- Name: objects suspended_no_delete; Type: POLICY; Schema: storage; Owner: -
--

CREATE POLICY suspended_no_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT public.is_suspended(auth.uid())));


--
-- Name: objects suspended_no_update; Type: POLICY; Schema: storage; Owner: -
--

CREATE POLICY suspended_no_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT public.is_suspended(auth.uid()))) WITH CHECK ((NOT public.is_suspended(auth.uid())));


--
-- Name: objects suspended_no_upload; Type: POLICY; Schema: storage; Owner: -
--

CREATE POLICY suspended_no_upload ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT public.is_suspended(auth.uid())));


--
-- PostgreSQL database dump complete
--


