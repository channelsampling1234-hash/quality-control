-- Revisi P5M: satu kolom lokasi dengan tujuh pilihan resmi.
-- Jalankan di SQL Editor Supabase sebelum deploy aplikasi v47.
-- Data lama tetap HO (nilai yang sebelumnya digunakan di laporan).
begin;

alter table public.data_p5m
  add column if not exists lokasi_p5m text default 'HO';

-- Hanya lengkapi lokasi yang belum ada; jangan mengubah lokasi yang sudah ditentukan.
update public.data_p5m
  set lokasi_p5m = 'HO'
  where lokasi_p5m is null;

alter table public.data_p5m
  alter column lokasi_p5m set default 'HO',
  alter column lokasi_p5m set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'data_p5m_lokasi_valid_chk'
      and conrelid = 'public.data_p5m'::regclass
  ) then
    alter table public.data_p5m
      add constraint data_p5m_lokasi_valid_chk
      check (lokasi_p5m in ('HO', 'Underpass', 'KM5', 'KM22', 'KM33', 'Pit Utara', 'Pit Selatan'));
  end if;
end $$;

-- Perbarui schema cache PostgREST agar kolom langsung dapat digunakan.
notify pgrst, 'reload schema';

commit;
