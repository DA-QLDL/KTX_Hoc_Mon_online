-- Chạy SAU ktx_daily_close_1500_v1.sql; chỉ cấp quyền đọc số liệu tổng hợp
-- Chỉ người đã đăng nhập Supabase (authenticated) xem được bản chốt; anon vẫn bị chặn.
-- Chính sách này cho phép MỌI tài khoản Supabase đã xác thực xem TỔNG quân số,
-- nếu cần hạn chế quản trị viên, hãy thay điều kiện bằng vai trò JWT đã xác minh.
BEGIN;
GRANT SELECT ON public.ktx_daily_closings TO authenticated;
DROP POLICY IF EXISTS ktx_daily_closings_read_authenticated ON public.ktx_daily_closings;
CREATE POLICY ktx_daily_closings_read_authenticated
ON public.ktx_daily_closings FOR SELECT TO authenticated
USING (auth.uid() IS NOT NULL);
COMMIT;
-- Kiểm tra chính sách:
-- SELECT policyname,roles,cmd,qual FROM pg_policies WHERE tablename='ktx_daily_closings';
-- Xác minh cron:
-- SELECT jobname,schedule,active FROM cron.job WHERE jobname='ktx_daily_close_1500_v1';
-- SELECT close_date,status,total_workers,period_start,period_end FROM public.ktx_daily_closings ORDER BY close_date DESC LIMIT 5;
