-- ============================================================================
-- Migration 002: Allow public (unauthenticated/guest) ticket submission
-- รันไฟล์นี้ใน Supabase SQL Editor เพื่อเปิดให้บุคคลทั่วไปแจ้งซ่อมได้โดยไม่ต้อง Login
-- ============================================================================

-- 1. System Guest Reporter Record (รองรับ Foreign Key ของ tickets.reporter_id)
INSERT INTO public.users (user_id, email, full_name, role, department, phone, status)
VALUES ('USR-GUEST', 'guest@system.local', 'ผู้แจ้งภายนอก (บุคคลทั่วไป)', 'User', 'บุคคลทั่วไป', '', 'Active')
ON CONFLICT (user_id) DO NOTHING;

-- 2. Allow anon role to read active categories & public config keys for the create form
DROP POLICY IF EXISTS "master_read_public" ON public.master_data;
CREATE POLICY "master_read_public" ON public.master_data
  FOR SELECT TO anon
  USING (active = TRUE);

DROP POLICY IF EXISTS "config_read_public" ON public.system_config;
CREATE POLICY "config_read_public" ON public.system_config
  FOR SELECT TO anon
  USING (config_key IN ('APP_NAME', 'DEPARTMENTS', 'LOCATIONS', 'MAX_IMAGES_PER_UPLOAD', 'MAX_IMAGE_KB'));

-- 3. Allow anon role to upload "before" repair images to private bucket
DROP POLICY IF EXISTS "ticket_images_upload_anon_before" ON storage.objects;
CREATE POLICY "ticket_images_upload_anon_before" ON storage.objects
  FOR INSERT TO anon
  WITH CHECK (
    bucket_id = 'ticket-images'
    AND name LIKE '%/before_%'
  );

-- 4. Public RPC to create ticket without login
CREATE OR REPLACE FUNCTION public.create_public_ticket_with_sla(
  p_reporter_name TEXT,
  p_category_id   TEXT,
  p_priority      TEXT,
  p_department    TEXT,
  p_contact_phone TEXT,
  p_location      TEXT,
  p_asset_id      TEXT,
  p_description   TEXT,
  p_image_paths   JSONB DEFAULT '[]'::JSONB
)
RETURNS public.tickets
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat      public.master_data;
  v_tech_id  TEXT;
  v_tech_nm  TEXT;
  v_sla_hrs  INTEGER;
  v_tid      TEXT;
  v_ticket   public.tickets;
  v_reporter TEXT;
BEGIN
  v_reporter := TRIM(COALESCE(p_reporter_name, ''));
  IF v_reporter = '' THEN
    RAISE EXCEPTION 'กรุณาระบุชื่อ-นามสกุลผู้แจ้ง';
  END IF;

  IF TRIM(COALESCE(p_description, '')) = '' THEN
    RAISE EXCEPTION 'กรุณาระบุรายละเอียดปัญหา';
  END IF;

  SELECT * INTO v_cat FROM public.master_data WHERE category_id = p_category_id AND active = TRUE;
  IF v_cat.category_id IS NULL THEN
    RAISE EXCEPTION 'ไม่พบหมวดหมู่งานซ่อมที่เลือก';
  END IF;

  v_sla_hrs := CASE p_priority
    WHEN 'Critical' THEN v_cat.sla_critical_hrs
    WHEN 'High'     THEN v_cat.sla_high_hrs
    WHEN 'Low'      THEN v_cat.sla_low_hrs
    ELSE v_cat.sla_medium_hrs
  END;

  SELECT user_id, full_name INTO v_tech_id, v_tech_nm
  FROM public.users
  WHERE user_id = v_cat.default_tech_id AND status = 'Active';

  IF v_tech_id IS NULL AND v_cat.backup_tech_id IS NOT NULL THEN
    SELECT user_id, full_name INTO v_tech_id, v_tech_nm
    FROM public.users
    WHERE user_id = v_cat.backup_tech_id AND status = 'Active';
  END IF;

  v_tid := public.next_ticket_id();

  INSERT INTO public.tickets (
    ticket_id, date_time, reporter_id, reporter_name, department, contact_phone,
    location, asset_id, category_id, issue_category, description, priority,
    status, assigned_tech_id, sla_due_at, image_paths, updated_at
  ) VALUES (
    v_tid, NOW(), 'USR-GUEST', v_reporter,
    COALESCE(NULLIF(TRIM(p_department), ''), 'บุคคลทั่วไป'),
    TRIM(COALESCE(p_contact_phone, '')),
    TRIM(COALESCE(p_location, '')),
    TRIM(COALESCE(p_asset_id, '')),
    v_cat.category_id, v_cat.category_name,
    TRIM(p_description), p_priority,
    'New', v_tech_id,
    NOW() + MAKE_INTERVAL(hours => v_sla_hrs),
    COALESCE(p_image_paths, '[]'::JSONB),
    NOW()
  )
  RETURNING * INTO v_ticket;

  INSERT INTO public.log_history (ticket_id, action_by_id, action_by_name, action_type, old_status, new_status, remark)
  VALUES (
    v_tid, 'USR-GUEST', v_reporter, 'Created', '', 'New',
    CASE
      WHEN v_tech_nm IS NOT NULL THEN 'แจ้งซ่อมโดยบุคคลทั่วไป — มอบหมายอัตโนมัติให้ ' || v_tech_nm
      ELSE 'แจ้งซ่อมโดยบุคคลทั่วไป — รอทีมช่างกดรับงาน'
    END
  );

  RETURN v_ticket;
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_public_ticket_with_sla(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) TO anon, authenticated;
