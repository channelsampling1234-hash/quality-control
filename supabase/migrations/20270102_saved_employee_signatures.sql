-- Jalankan satu kali di Supabase SQL Editor, sebelum deploy username-login.
-- Data scan melekat pada baris akun (termasuk akun lama yang belum migrasi Auth).
-- Tidak ada scan yang dikirim melalui daftar akun atau disimpan dalam bucket publik.
begin;
alter table public.users
  add column if not exists saved_signature_png text,
  add column if not exists saved_signature_revision uuid,
  add column if not exists saved_signature_updated_at timestamptz;
alter table public.users enable row level security;
-- Sama dengan migrasi username_login sebelumnya: hanya backend service role.
revoke all on table public.users from public, anon, authenticated;
notify pgrst, 'reload schema';
commit;
