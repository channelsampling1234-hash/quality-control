-- Jalankan satu kali di Supabase SQL Editor.
-- Fungsi ini hanya mengizinkan akun dengan app_metadata.role = 'admin'.
-- Karyawan ditambahkan ke master_karyawan dan NIK ganda ditolak secara atomik.

create or replace function public.admin_add_master_karyawan(
  p_nama text,
  p_nik text,
  p_jabatan text
)
returns table(nama text, nik text, jabatan text)
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'admin' then
    raise exception 'ADMIN_ONLY';
  end if;

  if nullif(trim(p_nama), '') is null
     or nullif(trim(p_nik), '') is null
     or nullif(trim(p_jabatan), '') is null then
    raise exception 'REQUIRED_FIELDS';
  end if;

  if exists (
    select 1 from public.master_karyawan mk
    where lower(trim(mk.nik::text)) = lower(trim(p_nik))
  ) then
    raise exception 'NIK_DUPLICATE';
  end if;

  return query
    insert into public.master_karyawan as mk (nama, nik, jabatan)
    values (trim(p_nama), trim(p_nik), trim(p_jabatan))
    returning mk.nama::text, mk.nik::text, mk.jabatan::text;
end;
$$;

revoke all on function public.admin_add_master_karyawan(text, text, text) from public, anon;
grant execute on function public.admin_add_master_karyawan(text, text, text) to authenticated;
notify pgrst, 'reload schema';
