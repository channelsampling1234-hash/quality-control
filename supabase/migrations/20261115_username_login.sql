-- Jalankan sekali di Supabase SQL Editor sebelum deploy Edge Function.
-- Kolom password lama hanya dipakai server untuk migrasi saat login pertama,
-- lalu dikosongkan setelah akun dibuat di Supabase Auth.

alter table public.users
  add column if not exists role text not null default 'karyawan',
  add column if not exists auth_user_id uuid references auth.users(id) on delete set null;

alter table public.users alter column password drop not null;
create unique index if not exists users_username_lower_uidx
  on public.users (lower(trim(username))) where username is not null;
create unique index if not exists users_auth_user_id_uidx
  on public.users (auth_user_id) where auth_user_id is not null;

-- Batasi tabel kredensial agar tidak bisa dibaca langsung dari browser.
alter table public.users enable row level security;
do $$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'users'
  loop
    execute format('drop policy if exists %I on public.users', p.policyname);
  end loop;
end $$;
revoke all on table public.users from anon, authenticated;

-- Akun yang terlihat pada tabel lama dianggap karyawan. Untuk admin, set role
-- menjadi 'admin' hanya pada baris admin (jika ingin menyimpan akun admin di sini).
update public.users set role = 'karyawan' where role is null or trim(role) = '';

-- Aplikasi memakai tabel ini dari browser setelah pengguna masuk. Ganti izin
-- anon lama dengan izin authenticated; stok masuk/keluar hanya untuk Admin.
do $$
declare t text; p record;
begin
  foreach t in array array['data_p5m','data_checklist','data_stok_gudang','nama_barang','master_karyawan','daftar_tools'] loop
    if to_regclass(format('public.%I', t)) is not null then
      execute format('alter table public.%I enable row level security', t);
      for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
        execute format('drop policy if exists %I on public.%I', p.policyname, t);
      end loop;
      execute format('revoke all on table public.%I from anon', t);
    end if;
  end loop;
end $$;

grant select, insert on public.data_p5m, public.data_checklist to authenticated;
create policy ptgam_auth_read on public.data_p5m for select to authenticated using (true);
create policy ptgam_auth_insert on public.data_p5m for insert to authenticated with check (true);
create policy ptgam_auth_read on public.data_checklist for select to authenticated using (true);
create policy ptgam_auth_insert on public.data_checklist for insert to authenticated with check (true);

grant select on public.data_stok_gudang to authenticated;
grant insert on public.data_stok_gudang to authenticated;
create policy ptgam_auth_read on public.data_stok_gudang for select to authenticated using (true);
create policy ptgam_admin_stock_insert on public.data_stok_gudang for insert to authenticated
  with check ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

grant select on public.nama_barang, public.master_karyawan, public.daftar_tools to authenticated;
create policy ptgam_auth_read on public.nama_barang for select to authenticated using (true);
create policy ptgam_auth_read on public.master_karyawan for select to authenticated using (true);
create policy ptgam_auth_read on public.daftar_tools for select to authenticated using (true);

-- Form P5M mengunggah foto ke bucket signatures.
drop policy if exists ptgam_auth_signature_upload on storage.objects;
create policy ptgam_auth_signature_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'signatures');
drop policy if exists ptgam_auth_signature_read on storage.objects;
create policy ptgam_auth_signature_read on storage.objects for select to authenticated
  using (bucket_id = 'signatures');

notify pgrst, 'reload schema';

