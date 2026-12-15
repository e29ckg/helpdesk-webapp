-- ============================================================================
-- Migration 003: Allow Admin to manually delete Closed / Cancelled tickets
--                and remove their attached images from Private Storage
-- รันไฟล์นี้ใน Supabase SQL Editor เพื่อเปิดสิทธิ์ลบใบงานสำหรับ Admin
-- ============================================================================

-- 1. Allow Admin to DELETE tickets ONLY when status is 'Closed' or 'Cancelled'
--    (log_history and ticket_comments automatically delete via ON DELETE CASCADE)
DROP POLICY IF EXISTS "tickets_delete_admin" ON public.tickets;
CREATE POLICY "tickets_delete_admin" ON public.tickets
  FOR DELETE TO authenticated
  USING (
    public.current_user_role() = 'Admin'
    AND status IN ('Closed', 'Cancelled')
  );

-- 2. Allow Admin to DELETE attached images from Private Storage bucket 'ticket-images'
DROP POLICY IF EXISTS "ticket_images_delete_admin" ON storage.objects;
CREATE POLICY "ticket_images_delete_admin" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'ticket-images'
    AND public.current_user_role() = 'Admin'
  );
