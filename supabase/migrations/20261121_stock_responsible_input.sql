-- Izinkan akun Penanggung Jawab Gudang mencatat transaksi masuk/keluar.
-- Jalankan satu kali di Supabase SQL Editor setelah akun karyawan bermigrasi
-- ke Supabase Auth. Identitas dicek dari username pada JWT, bukan dari UI saja.

drop policy if exists ptgam_admin_stock_insert on public.data_stok_gudang;

create policy ptgam_admin_stock_insert
on public.data_stok_gudang
for insert
to authenticated
with check (
  (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
  or lower(trim(coalesce(auth.jwt() -> 'user_metadata' ->> 'username', ''))) in (
    'berlanoktora',
    'warinurkhosin'
  )
);

notify pgrst, 'reload schema';
