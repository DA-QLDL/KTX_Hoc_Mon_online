-- QLKTX QR approval v1: one database transaction for one worker check-in.
-- IMPORTANT: Run in a staging Supabase project first. The caller needs existing
-- RLS permission to SELECT/UPDATE residency_requests and SELECT/INSERT ktx_workers.
-- SECURITY INVOKER deliberately preserves RLS. Do NOT change to DEFINER.
-- No table/data is dropped or bulk-updated by this migration.
CREATE OR REPLACE FUNCTION public.ktx_qr_approve_in_fast_v1(p_request_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  req public.residency_requests%ROWTYPE;
  worker_id text;
  worker jsonb;
  saved jsonb;
  reviewer uuid := auth.uid();
  code text;
  old_code text;
  cc text;
  old_cc text;
  already boolean := false;
BEGIN
  IF reviewer IS NULL THEN
    RAISE EXCEPTION 'QR_UNAUTHORIZED: no authenticated session';
  END IF;
  IF p_request_id IS NULL OR length(trim(p_request_id)) = 0 THEN
    RAISE EXCEPTION 'QR_INVALID_ID';
  END IF;

  -- Lock the request row so parallel approvals serialize on the same ID.
  -- RLS must also constrain which KTX/day the caller may access.
  SELECT * INTO req
  FROM public.residency_requests
  WHERE id::text = p_request_id
  FOR UPDATE;
  IF NOT FOUND OR req.request_type <> 'in' THEN
    RAISE EXCEPTION 'QR_NOT_FOUND_OR_FORBIDDEN';
  END IF;
  IF req.status NOT IN ('pending','approved') THEN
    RAISE EXCEPTION 'QR_NOT_PENDING';
  END IF;

  worker_id := 'qr_in_' || req.id::text;
  worker := jsonb_build_object(
    'id', worker_id,
    'name', coalesce(req.name,''),
    'mnv', coalesce(req.worker_code,''),
    'gt', coalesce(req.gender,''),
    'dob', coalesce(req.dob::text,''),
    'sdt', coalesce(req.phone,''),
    'cccd', coalesce(req.cccd,''),
    'tinh', coalesce(req.address,''),
    'unit', coalesce(req.unit,''),
    'td', coalesce(req.td,''),
    'leader', coalesce(req.leader,''),
    'lsdt', coalesce(req.leader_phone,''),
    'ktx', coalesce(nullif(req.ktx,''),'KTX 1'),
    'day', coalesce(req.day,''),
    'room', coalesce(req.room::text,''),
    'date', coalesce(req.check_in_date::text,'')
  );

  SELECT payload INTO saved FROM public.ktx_workers WHERE record_id = worker_id;
  IF FOUND THEN
    -- Record ID alone is not proof of identity. Require a matching name
    -- and reject a conflicting CCCD or non-placeholder employee code.
    IF lower(trim(coalesce(saved->>'name',''))) <> lower(trim(coalesce(req.name,''))) THEN
      RAISE EXCEPTION 'QR_WORKER_IDENTITY_CONFLICT: name';
    END IF;
    cc := regexp_replace(coalesce(req.cccd,''),'[^0-9]','','g');
    old_cc := regexp_replace(coalesce(saved->>'cccd',''),'[^0-9]','','g');
    IF length(cc)>=9 AND length(old_cc)>=9 AND cc<>old_cc THEN
      RAISE EXCEPTION 'QR_WORKER_IDENTITY_CONFLICT: CCCD';
    END IF;
    code := lower(trim(coalesce(req.worker_code,'')));
    old_code := lower(trim(coalesce(saved->>'mnv','')));
    IF code NOT IN ('','chờ mã','cho ma','-')
       AND old_code NOT IN ('','chờ mã','cho ma','-') AND code<>old_code THEN
      RAISE EXCEPTION 'QR_WORKER_IDENTITY_CONFLICT: worker code';
    END IF;
  ELSIF req.status = 'approved' THEN
    -- An approved request with missing worker is NOT automatically repaired.
    RAISE EXCEPTION 'QR_APPROVED_WORKER_MISSING: manual audit required';
  ELSE
    -- Insert exactly once; concurrent inserts cannot replace an existing worker.
    INSERT INTO public.ktx_workers (record_id,payload,updated_at,updated_by)
    VALUES (worker_id,worker,clock_timestamp(),reviewer)
    ON CONFLICT (record_id) DO NOTHING;
    SELECT payload INTO saved FROM public.ktx_workers WHERE record_id = worker_id;
    IF saved IS NULL THEN RAISE EXCEPTION 'QR_WORKER_WRITE_UNCONFIRMED'; END IF;
    IF lower(trim(coalesce(saved->>'name',''))) <> lower(trim(coalesce(req.name,''))) THEN
      RAISE EXCEPTION 'QR_WORKER_IDENTITY_CONFLICT_AFTER_INSERT';
    END IF;
  END IF;

  IF req.status = 'pending' THEN
    UPDATE public.residency_requests
       SET status='approved', reviewed_at=clock_timestamp(), reviewed_by=reviewer
     WHERE id=req.id AND status='pending';
    IF NOT FOUND THEN RAISE EXCEPTION 'QR_APPROVAL_UPDATE_FAILED'; END IF;
  ELSE
    already := true;
  END IF;

  RETURN jsonb_build_object('ok',true,'worker',saved,'already_approved',already);
END;
$$;

REVOKE ALL ON FUNCTION public.ktx_qr_approve_in_fast_v1(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ktx_qr_approve_in_fast_v1(text) FROM anon;
GRANT EXECUTE ON FUNCTION public.ktx_qr_approve_in_fast_v1(text) TO authenticated;

COMMENT ON FUNCTION public.ktx_qr_approve_in_fast_v1(text) IS
'Atomic, idempotent QR check-in using caller RLS; must be backed by strict QR approval RLS policies.';
