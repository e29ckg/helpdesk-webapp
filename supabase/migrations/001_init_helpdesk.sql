-- ============================================================================
-- ระบบแจ้งซ่อม-ทันที (Helpdesk System v3.0 — Supabase PostgreSQL Schema)
-- รันไฟล์นี้ครั้งเดียวใน Supabase Dashboard -> SQL Editor
-- ครอบคลุม: 7 ตารางหลัก, Indexes, Row Level Security (RLS), Private Storage,
-- Atomic Ticket ID Generator, SLA 24/7 + Pending Pause, Auto-Assignment,
-- Account Linking Code, และฟังก์ชันตรวจสอบ SLA / Auto-Close
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. TABLES (7 ตารางหลักตามแผนพัฒนา v3.0)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.users (
  user_id          TEXT PRIMARY KEY,
  auth_uid         UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  email            TEXT UNIQUE NOT NULL,
  full_name        TEXT NOT NULL,
  role             TEXT NOT NULL DEFAULT 'User' CHECK (role IN ('User', 'Technician', 'Admin')),
  department       TEXT NOT NULL DEFAULT '',
  phone            TEXT NOT NULL DEFAULT '',
  telegram_chat_id TEXT NOT NULL DEFAULT '',
  line_user_id     TEXT NOT NULL DEFAULT '',
  status           TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Inactive')),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.master_data (
  category_id      TEXT PRIMARY KEY,
  category_name    TEXT NOT NULL,
  sla_critical_hrs INTEGER NOT NULL DEFAULT 2,
  sla_high_hrs     INTEGER NOT NULL DEFAULT 4,
  sla_medium_hrs   INTEGER NOT NULL DEFAULT 12,
  sla_low_hrs      INTEGER NOT NULL DEFAULT 24,
  default_tech_id  TEXT REFERENCES public.users(user_id) ON DELETE SET NULL,
  backup_tech_id   TEXT REFERENCES public.users(user_id) ON DELETE SET NULL,
  active           BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS public.tickets (
  ticket_id             TEXT PRIMARY KEY,
  date_time             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reporter_id           TEXT NOT NULL REFERENCES public.users(user_id),
  reporter_name         TEXT NOT NULL,
  department            TEXT NOT NULL DEFAULT '',
  contact_phone         TEXT NOT NULL DEFAULT '',
  location              TEXT NOT NULL DEFAULT '',
  asset_id              TEXT NOT NULL DEFAULT '',
  category_id           TEXT NOT NULL REFERENCES public.master_data(category_id),
  issue_category        TEXT NOT NULL,
  description           TEXT NOT NULL,
  priority              TEXT NOT NULL DEFAULT 'Medium' CHECK (priority IN ('Low', 'Medium', 'High', 'Critical')),
  status                TEXT NOT NULL DEFAULT 'New' CHECK (status IN ('New', 'In Progress', 'Pending', 'Resolved', 'Closed', 'Reopened', 'Cancelled')),
  assigned_tech_id      TEXT REFERENCES public.users(user_id) ON DELETE SET NULL,
  sla_due_at            TIMESTAMPTZ NOT NULL,
  started_at            TIMESTAMPTZ,
  pending_started_at    TIMESTAMPTZ,
  pending_reason        TEXT NOT NULL DEFAULT '',
  pending_minutes       INTEGER NOT NULL DEFAULT 0,
  image_paths           JSONB NOT NULL DEFAULT '[]'::JSONB,
  completion_paths      JSONB NOT NULL DEFAULT '[]'::JSONB,
  resolution_notes      TEXT NOT NULL DEFAULT '',
  completed_at          TIMESTAMPTZ,
  closed_at             TIMESTAMPTZ,
  rating                INTEGER CHECK (rating IS NULL OR (rating BETWEEN 1 AND 5)),
  feedback              TEXT NOT NULL DEFAULT '',
  sla_warned_at         TIMESTAMPTZ,
  sla_escalated_at      TIMESTAMPTZ,
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tickets_status ON public.tickets(status);
CREATE INDEX IF NOT EXISTS idx_tickets_reporter ON public.tickets(reporter_id);
CREATE INDEX IF NOT EXISTS idx_tickets_assigned ON public.tickets(assigned_tech_id);
CREATE INDEX IF NOT EXISTS idx_tickets_sla_due ON public.tickets(sla_due_at);
CREATE INDEX IF NOT EXISTS idx_tickets_date_time ON public.tickets(date_time DESC);

CREATE TABLE IF NOT EXISTS public.log_history (
  log_id         BIGSERIAL PRIMARY KEY,
  ticket_id      TEXT NOT NULL REFERENCES public.tickets(ticket_id) ON DELETE CASCADE,
  action_by_id   TEXT NOT NULL,
  action_by_name TEXT NOT NULL,
  action_type    TEXT NOT NULL,
  old_status     TEXT NOT NULL DEFAULT '',
  new_status     TEXT NOT NULL DEFAULT '',
  timestamp      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  remark         TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_log_history_ticket ON public.log_history(ticket_id, timestamp);

CREATE TABLE IF NOT EXISTS public.ticket_comments (
  comment_id       BIGSERIAL PRIMARY KEY,
  ticket_id        TEXT NOT NULL REFERENCES public.tickets(ticket_id) ON DELETE CASCADE,
  author_id        TEXT NOT NULL REFERENCES public.users(user_id),
  message          TEXT NOT NULL,
  attachment_paths JSONB NOT NULL DEFAULT '[]'::JSONB,
  is_internal      BOOLEAN NOT NULL DEFAULT FALSE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_comments_ticket ON public.ticket_comments(ticket_id, created_at);

CREATE TABLE IF NOT EXISTS public.system_config (
  config_key   TEXT PRIMARY KEY,
  config_value TEXT NOT NULL DEFAULT '',
  description  TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS public.error_logs (
  log_id        BIGSERIAL PRIMARY KEY,
  timestamp     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  module        TEXT NOT NULL,
  ticket_id     TEXT NOT NULL DEFAULT '',
  error_message TEXT NOT NULL,
  fallback_sent BOOLEAN NOT NULL DEFAULT FALSE,
  resolved      BOOLEAN NOT NULL DEFAULT FALSE
);

-- One-time Account Linking Codes (LINE / Telegram binding valid for 15 minutes)
CREATE TABLE IF NOT EXISTS public.account_link_codes (
  code       TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Atomic Ticket Counter per Month (prevents duplicate Ticket_ID under concurrency)
CREATE TABLE IF NOT EXISTS public.ticket_sequences (
  ym       TEXT PRIMARY KEY,
  last_num INTEGER NOT NULL DEFAULT 0
);

-- ----------------------------------------------------------------------------
-- 2. HELPER FUNCTIONS (Auth Role Lookup, Sequential IDs, Auth Sync)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.current_app_user()
RETURNS public.users
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.*
  FROM public.users u
  WHERE (u.auth_uid = auth.uid() OR LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')))
    AND u.status = 'Active'
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((SELECT role FROM public.current_app_user()), 'Anonymous');
$$;

-- Auto-bind auth_uid on first login by matching email in public.users
CREATE OR REPLACE FUNCTION public.sync_my_auth_uid()
RETURNS public.users
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT;
  v_user  public.users;
BEGIN
  v_email := LOWER(COALESCE(auth.jwt() ->> 'email', ''));
  IF v_email = '' THEN
    RAISE EXCEPTION 'UNAUTHORIZED: ไม่พบอีเมลในเซสชัน';
  END IF;

  UPDATE public.users
  SET auth_uid = auth.uid(), updated_at = NOW()
  WHERE LOWER(email) = v_email AND status = 'Active'
  RETURNING * INTO v_user;

  IF v_user.user_id IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN: ไม่พบบัญชี % ในตาราง Users กรุณาติดต่อ Admin', v_email;
  END IF;

  RETURN v_user;
END;
$$;

CREATE OR REPLACE FUNCTION public.next_ticket_id()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ym  TEXT;
  v_num INTEGER;
BEGIN
  v_ym := TO_CHAR(NOW() AT TIME ZONE 'Asia/Bangkok', 'YYYYMM');
  INSERT INTO public.ticket_sequences (ym, last_num)
  VALUES (v_ym, 1)
  ON CONFLICT (ym) DO UPDATE
    SET last_num = public.ticket_sequences.last_num + 1
  RETURNING last_num INTO v_num;

  RETURN 'TK-' || v_ym || '-' || LPAD(v_num::TEXT, 4, '0');
END;
$$;

CREATE OR REPLACE FUNCTION public.next_user_id()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_max INTEGER;
BEGIN
  SELECT COALESCE(MAX(NULLIF(REGEXP_REPLACE(user_id, '^USR-', ''), '')::INTEGER), 0)
  INTO v_max
  FROM public.users
  WHERE user_id ~ '^USR-[0-9]+$';

  RETURN 'USR-' || LPAD((v_max + 1)::TEXT, 3, '0');
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. CORE BUSINESS LOGIC RPCs (ACID Transactions)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.create_ticket_with_sla(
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
  v_user     public.users;
  v_cat      public.master_data;
  v_tech_id  TEXT;
  v_tech_nm  TEXT;
  v_sla_hrs  INTEGER;
  v_tid      TEXT;
  v_ticket   public.tickets;
BEGIN
  SELECT * INTO v_user FROM public.current_app_user();
  IF v_user.user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: กรุณาเข้าสู่ระบบก่อนแจ้งซ่อม';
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

  -- Auto-assignment: default_tech_id -> fallback backup_tech_id (must be Active)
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
    v_tid, NOW(), v_user.user_id, v_user.full_name,
    COALESCE(NULLIF(TRIM(p_department), ''), v_user.department),
    COALESCE(NULLIF(TRIM(p_contact_phone), ''), v_user.phone),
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
    v_tid, v_user.user_id, v_user.full_name, 'Created', '', 'New',
    CASE WHEN v_tech_nm IS NOT NULL THEN 'มอบหมายอัตโนมัติให้ ' || v_tech_nm ELSE 'รอทีมช่างกดรับงาน' END
  );

  RETURN v_ticket;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_ticket_status_tx(
  p_ticket_id        TEXT,
  p_new_status       TEXT,
  p_remark           TEXT DEFAULT '',
  p_resolution_notes TEXT DEFAULT '',
  p_completion_paths JSONB DEFAULT '[]'::JSONB,
  p_rating           INTEGER DEFAULT NULL,
  p_feedback         TEXT DEFAULT ''
)
RETURNS public.tickets
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user        public.users;
  v_t           public.tickets;
  v_is_admin    BOOLEAN;
  v_is_tech     BOOLEAN;
  v_is_reporter BOOLEAN;
  v_paused_mins INTEGER := 0;
  v_merged_imgs JSONB;
  v_remark      TEXT := TRIM(COALESCE(p_remark, ''));
  v_updated     public.tickets;
BEGIN
  SELECT * INTO v_user FROM public.current_app_user();
  IF v_user.user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_t FROM public.tickets WHERE ticket_id = p_ticket_id FOR UPDATE;
  IF v_t.ticket_id IS NULL THEN
    RAISE EXCEPTION 'ไม่พบใบแจ้งซ่อม %', p_ticket_id;
  END IF;

  v_is_admin := (v_user.role = 'Admin');
  v_is_tech := (v_user.role = 'Technician');
  v_is_reporter := (v_t.reporter_id = v_user.user_id);

  -- Validate allowed state transitions
  IF NOT (
    (v_t.status = 'New'         AND p_new_status IN ('In Progress', 'Cancelled')) OR
    (v_t.status = 'In Progress' AND p_new_status IN ('Pending', 'Resolved', 'Cancelled')) OR
    (v_t.status = 'Pending'     AND p_new_status IN ('In Progress', 'Cancelled')) OR
    (v_t.status = 'Resolved'    AND p_new_status IN ('Closed', 'Reopened')) OR
    (v_t.status = 'Reopened'    AND p_new_status IN ('In Progress'))
  ) THEN
    RAISE EXCEPTION 'ไม่สามารถเปลี่ยนสถานะจาก % เป็น % ได้', v_t.status, p_new_status;
  END IF;

  -- Enforce RBAC per state
  IF p_new_status IN ('In Progress', 'Pending', 'Resolved') AND NOT (v_is_tech OR v_is_admin) THEN
    RAISE EXCEPTION 'FORBIDDEN: เฉพาะช่างหรือ Admin เท่านั้น';
  END IF;
  IF p_new_status IN ('Closed', 'Reopened') AND NOT (v_is_reporter OR v_is_admin) THEN
    RAISE EXCEPTION 'FORBIDDEN: เฉพาะผู้แจ้งซ่อมหรือ Admin เท่านั้น';
  END IF;
  IF p_new_status = 'Cancelled' THEN
    IF v_t.status = 'New' AND NOT (v_is_reporter OR v_is_admin) THEN
      RAISE EXCEPTION 'FORBIDDEN: ไม่มีสิทธิ์ยกเลิกใบงานนี้';
    END IF;
    IF v_t.status <> 'New' AND NOT v_is_admin THEN
      RAISE EXCEPTION 'FORBIDDEN: เฉพาะ Admin ที่ยกเลิกใบงานระหว่างดำเนินการได้';
    END IF;
  END IF;

  -- State-specific business rules
  IF p_new_status = 'Pending' AND v_remark = '' THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลในการพักงาน (Pending Reason)';
  END IF;

  IF p_new_status IN ('Reopened', 'Cancelled') AND v_remark = '' THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลประกอบการเปลี่ยนสถานะ';
  END IF;

  IF p_new_status = 'In Progress' AND v_t.status = 'Pending' AND v_t.pending_started_at IS NOT NULL THEN
    v_paused_mins := GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - v_t.pending_started_at)) / 60)::INTEGER);
    v_remark := TRIM(v_remark || ' (ชดเชยเวลาพัก SLA +' || v_paused_mins || ' นาที)');
  END IF;

  IF p_new_status = 'Resolved' THEN
    IF TRIM(COALESCE(p_resolution_notes, '')) = '' THEN
      RAISE EXCEPTION 'กรุณาระบุรายละเอียดการแก้ไขปัญหา';
    END IF;
    v_merged_imgs := COALESCE(v_t.completion_paths, '[]'::JSONB) || COALESCE(p_completion_paths, '[]'::JSONB);
    IF JSONB_ARRAY_LENGTH(v_merged_imgs) = 0 THEN
      RAISE EXCEPTION 'กรุณาแนบรูปหลักฐานหลังซ่อมเสร็จอย่างน้อย 1 รูป';
    END IF;
    v_remark := TRIM(p_resolution_notes);
  ELSE
    v_merged_imgs := v_t.completion_paths;
  END IF;

  UPDATE public.tickets SET
    status             = p_new_status,
    started_at         = CASE WHEN p_new_status = 'In Progress' AND started_at IS NULL THEN NOW() ELSE started_at END,
    assigned_tech_id   = CASE WHEN p_new_status = 'In Progress' AND assigned_tech_id IS NULL THEN v_user.user_id ELSE assigned_tech_id END,
    pending_started_at = CASE WHEN p_new_status = 'Pending' THEN NOW() WHEN p_new_status = 'In Progress' THEN NULL ELSE pending_started_at END,
    pending_reason     = CASE WHEN p_new_status = 'Pending' THEN v_remark ELSE pending_reason END,
    pending_minutes    = pending_minutes + v_paused_mins,
    sla_due_at         = sla_due_at + MAKE_INTERVAL(mins => v_paused_mins),
    resolution_notes   = CASE WHEN p_new_status = 'Resolved' THEN TRIM(p_resolution_notes) ELSE resolution_notes END,
    completion_paths   = v_merged_imgs,
    completed_at       = CASE WHEN p_new_status = 'Resolved' THEN NOW() ELSE completed_at END,
    closed_at          = CASE WHEN p_new_status = 'Closed' THEN NOW() ELSE closed_at END,
    rating             = CASE WHEN p_new_status = 'Closed' THEN p_rating ELSE rating END,
    feedback           = CASE WHEN p_new_status = 'Closed' THEN TRIM(COALESCE(p_feedback, '')) ELSE feedback END,
    updated_at         = NOW()
  WHERE ticket_id = p_ticket_id
  RETURNING * INTO v_updated;

  INSERT INTO public.log_history (ticket_id, action_by_id, action_by_name, action_type, old_status, new_status, remark)
  VALUES (
    p_ticket_id, v_user.user_id, v_user.full_name,
    CASE WHEN p_new_status = 'Reopened' THEN 'Reopened' ELSE 'Status Update' END,
    v_t.status, p_new_status, v_remark
  );

  RETURN v_updated;
END;
$$;

CREATE OR REPLACE FUNCTION public.generate_account_link_code()
RETURNS TABLE(code TEXT, expires_minutes INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user public.users;
  v_code TEXT;
BEGIN
  SELECT * INTO v_user FROM public.current_app_user();
  IF v_user.user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  DELETE FROM public.account_link_codes WHERE user_id = v_user.user_id OR expires_at < NOW();
  v_code := 'LINK-' || LPAD(FLOOR(100000 + RANDOM() * 900000)::INTEGER::TEXT, 6, '0');

  INSERT INTO public.account_link_codes (code, user_id, expires_at)
  VALUES (v_code, v_user.user_id, NOW() + INTERVAL '15 minutes');

  RETURN QUERY SELECT v_code, 15;
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY (RLS — Server-Side RBAC ที่ระดับฐานข้อมูล)
-- ----------------------------------------------------------------------------

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.master_data ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.log_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ticket_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.error_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_link_codes ENABLE ROW LEVEL SECURITY;

-- Users
DROP POLICY IF EXISTS "users_read_authenticated" ON public.users;
CREATE POLICY "users_read_authenticated" ON public.users
  FOR SELECT TO authenticated
  USING (
    public.current_user_role() IN ('Admin', 'Technician')
    OR user_id = (SELECT user_id FROM public.current_app_user())
  );

DROP POLICY IF EXISTS "users_update_self_or_admin" ON public.users;
CREATE POLICY "users_update_self_or_admin" ON public.users
  FOR UPDATE TO authenticated
  USING (
    public.current_user_role() = 'Admin'
    OR user_id = (SELECT user_id FROM public.current_app_user())
  );

DROP POLICY IF EXISTS "users_insert_admin" ON public.users;
CREATE POLICY "users_insert_admin" ON public.users
  FOR INSERT TO authenticated
  WITH CHECK (public.current_user_role() = 'Admin');

-- Master Data
DROP POLICY IF EXISTS "master_read_all" ON public.master_data;
CREATE POLICY "master_read_all" ON public.master_data
  FOR SELECT TO authenticated USING (TRUE);

DROP POLICY IF EXISTS "master_write_admin" ON public.master_data;
CREATE POLICY "master_write_admin" ON public.master_data
  FOR ALL TO authenticated
  USING (public.current_user_role() = 'Admin')
  WITH CHECK (public.current_user_role() = 'Admin');

-- Tickets
DROP POLICY IF EXISTS "tickets_select_rbac" ON public.tickets;
CREATE POLICY "tickets_select_rbac" ON public.tickets
  FOR SELECT TO authenticated
  USING (
    public.current_user_role() IN ('Admin', 'Technician')
    OR reporter_id = (SELECT user_id FROM public.current_app_user())
  );

DROP POLICY IF EXISTS "tickets_update_admin" ON public.tickets;
CREATE POLICY "tickets_update_admin" ON public.tickets
  FOR UPDATE TO authenticated
  USING (public.current_user_role() = 'Admin');

-- Log History
DROP POLICY IF EXISTS "logs_select_rbac" ON public.log_history;
CREATE POLICY "logs_select_rbac" ON public.log_history
  FOR SELECT TO authenticated
  USING (
    public.current_user_role() IN ('Admin', 'Technician')
    OR EXISTS (
      SELECT 1 FROM public.tickets t
      WHERE t.ticket_id = log_history.ticket_id
        AND t.reporter_id = (SELECT user_id FROM public.current_app_user())
    )
  );

DROP POLICY IF EXISTS "logs_insert_admin" ON public.log_history;
CREATE POLICY "logs_insert_admin" ON public.log_history
  FOR INSERT TO authenticated
  WITH CHECK (public.current_user_role() IN ('Admin', 'Technician'));

-- Ticket Comments (hides is_internal = TRUE from regular Users!)
DROP POLICY IF EXISTS "comments_select_rbac" ON public.ticket_comments;
CREATE POLICY "comments_select_rbac" ON public.ticket_comments
  FOR SELECT TO authenticated
  USING (
    public.current_user_role() IN ('Admin', 'Technician')
    OR (
      is_internal = FALSE AND EXISTS (
        SELECT 1 FROM public.tickets t
        WHERE t.ticket_id = ticket_comments.ticket_id
          AND t.reporter_id = (SELECT user_id FROM public.current_app_user())
      )
    )
  );

DROP POLICY IF EXISTS "comments_insert_rbac" ON public.ticket_comments;
CREATE POLICY "comments_insert_rbac" ON public.ticket_comments
  FOR INSERT TO authenticated
  WITH CHECK (
    author_id = (SELECT user_id FROM public.current_app_user())
    AND (
      public.current_user_role() IN ('Admin', 'Technician')
      OR (
        is_internal = FALSE AND EXISTS (
          SELECT 1 FROM public.tickets t
          WHERE t.ticket_id = ticket_comments.ticket_id
            AND t.reporter_id = (SELECT user_id FROM public.current_app_user())
        )
      )
    )
  );

-- System Config
DROP POLICY IF EXISTS "config_read_all" ON public.system_config;
CREATE POLICY "config_read_all" ON public.system_config
  FOR SELECT TO authenticated USING (TRUE);

DROP POLICY IF EXISTS "config_write_admin_or_tech_loc" ON public.system_config;
CREATE POLICY "config_write_admin_or_tech_loc" ON public.system_config
  FOR ALL TO authenticated
  USING (
    public.current_user_role() = 'Admin'
    OR (public.current_user_role() = 'Technician' AND config_key = 'LOCATIONS')
  )
  WITH CHECK (
    public.current_user_role() = 'Admin'
    OR (public.current_user_role() = 'Technician' AND config_key = 'LOCATIONS')
  );

-- Error Logs
DROP POLICY IF EXISTS "errors_admin_only" ON public.error_logs;
CREATE POLICY "errors_admin_only" ON public.error_logs
  FOR ALL TO authenticated
  USING (public.current_user_role() = 'Admin')
  WITH CHECK (public.current_user_role() = 'Admin');

-- ----------------------------------------------------------------------------
-- 5. PRIVATE STORAGE BUCKET (PDPA-Safe — ไม่เปิด Public ใช้ Signed URLs)
-- ----------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('ticket-images', 'ticket-images', FALSE, 1048576, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "ticket_images_upload_auth" ON storage.objects;
CREATE POLICY "ticket_images_upload_auth" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'ticket-images');

DROP POLICY IF EXISTS "ticket_images_read_auth" ON storage.objects;
CREATE POLICY "ticket_images_read_auth" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'ticket-images' AND (
      public.current_user_role() IN ('Admin', 'Technician')
      OR owner = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- 6. REALTIME PUBLICATION (อัปเดตสถานะใบงานสดโดยไม่ต้องรีเฟรช)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'tickets'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.tickets;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 7. SEED INITIAL DATA (แก้ admin@example.com เป็นอีเมลจริงของคุณก่อนใช้งาน!)
-- ----------------------------------------------------------------------------

INSERT INTO public.users (user_id, email, full_name, role, department, phone, status) VALUES
  ('USR-001', 'admin@example.com', 'ผู้ดูแลระบบ (Admin)', 'Admin', 'ฝ่ายเทคโนโลยีสารสนเทศ', '1000', 'Active'),
  ('USR-002', 'tech1@example.com', 'วิศวกร ชัยชนะ (ช่างหลัก)', 'Technician', 'ฝ่ายเทคโนโลยีสารสนเทศ', '1001', 'Active'),
  ('USR-003', 'tech2@example.com', 'ช่าง สมศักดิ์ (ช่างสำรอง)', 'Technician', 'ฝ่ายอาคารสถานที่', '1002', 'Active'),
  ('USR-004', 'user1@example.com', 'คุณสมชาย ใจดี (ผู้แจ้งตัวอย่าง)', 'User', 'ฝ่ายการเงิน', '1204', 'Active')
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.master_data (category_id, category_name, sla_critical_hrs, sla_high_hrs, sla_medium_hrs, sla_low_hrs, default_tech_id, backup_tech_id, active) VALUES
  ('CAT-HW',  'Hardware (คอมพิวเตอร์/อุปกรณ์)',         2, 4, 12, 24, 'USR-002', 'USR-003', TRUE),
  ('CAT-SW',  'Software (โปรแกรม/ระบบงาน)',             2, 4, 12, 24, 'USR-002', 'USR-003', TRUE),
  ('CAT-NET', 'Network & Internet (เครือข่าย/Wi-Fi)',    1, 2,  8, 16, 'USR-002', 'USR-003', TRUE),
  ('CAT-PRN', 'Printer & Peripheral (เครื่องพิมพ์)',     4, 8, 24, 48, 'USR-002', 'USR-003', TRUE),
  ('CAT-FAC', 'Facility & Electrical (อาคาร/ไฟฟ้า/แอร์)', 2, 4, 24, 48, 'USR-003', 'USR-002', TRUE)
ON CONFLICT (category_id) DO NOTHING;

INSERT INTO public.system_config (config_key, config_value, description) VALUES
  ('APP_NAME',               'ระบบแจ้งซ่อม-ทันที', 'ชื่อระบบที่แสดงบนเว็บแอปและป้าย QR'),
  ('SLA_MODE',               '24/7',               'โหมดคำนวณ SLA: 24/7 ตลอด 24 ชม. ทุกวัน'),
  ('SLA_WARNING_PCT',        '20',                 'เตือนก่อนครบ SLA เมื่อเวลาเหลือ ≤ %'),
  ('SLA_WARNING_MIN_HOURS',  '1',                  'เตือนก่อนครบ SLA เมื่อเวลาเหลือ ≤ ชั่วโมง'),
  ('AUTO_CLOSE_DAYS',        '3',                  'ปิดใบงาน Resolved อัตโนมัติเมื่อครบกี่วัน'),
  ('MAX_IMAGES_PER_UPLOAD',  '5',                  'จำนวนรูปภาพสูงสุดต่อการอัปโหลด 1 ครั้ง'),
  ('MAX_IMAGE_KB',           '500',                'ขนาดไฟล์รูปสูงสุดหลังบีบอัด (KB)'),
  ('DEPARTMENTS',            'ฝ่ายเทคโนโลยีสารสนเทศ,ฝ่ายการเงิน,ฝ่ายทรัพยากรบุคคล,ฝ่ายปฏิบัติการ,ฝ่ายขายและการตลาด,ฝ่ายอาคารสถานที่', 'รายชื่อแผนก (คั่นด้วย comma)'),
  ('LOCATIONS',              'อาคาร A ชั้น 1,อาคาร A ชั้น 2,อาคาร A ชั้น 3,อาคาร B ชั้น 1,อาคาร B ชั้น 2,คลังสินค้า', 'รายชื่อสถานที่สำหรับสร้าง QR Code'),
  ('ENABLE_TELEGRAM_NOTIFY', 'TRUE',               'เปิด/ปิดการแจ้งเตือน Telegram Bot'),
  ('ENABLE_LINE_NOTIFY',     'TRUE',               'เปิด/ปิดการแจ้งเตือน LINE Push/Flex'),
  ('ENABLE_EMAIL_FALLBACK',  'TRUE',               'เปิด/ปิดการส่งอีเมลสำรองผ่าน Resend')
ON CONFLICT (config_key) DO NOTHING;
