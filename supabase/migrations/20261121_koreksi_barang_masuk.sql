-- Koreksi transaksi barang masuk khusus Admin, dengan audit sebelum/sesudah.
-- Jalankan satu kali di Supabase > SQL Editor.

alter table public.data_stok_gudang
  add column if not exists updated_at timestamptz;

create table if not exists public.data_stok_gudang_audit (
  id uuid primary key default gen_random_uuid(),
  transaksi_id uuid not null references public.data_stok_gudang(id),
  data_sebelum jsonb not null,
  data_sesudah jsonb not null,
  alasan text not null,
  dikoreksi_oleh uuid references auth.users(id),
  dikoreksi_pada timestamptz not null default now()
);

alter table public.data_stok_gudang_audit enable row level security;
revoke all on table public.data_stok_gudang_audit from anon, authenticated;
grant select on table public.data_stok_gudang_audit to authenticated;
drop policy if exists ptgam_admin_read_stok_audit on public.data_stok_gudang_audit;
create policy ptgam_admin_read_stok_audit
  on public.data_stok_gudang_audit for select to authenticated
  using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

create or replace function public.admin_correct_stock_in_transaction(
  p_transaction_id uuid,
  p_expected_updated_at timestamptz,
  p_tanggal date,
  p_kode_barang text,
  p_nama_barang text,
  p_jumlah numeric,
  p_satuan text,
  p_nama_pengisi text,
  p_keterangan text,
  p_reason text
)
returns table(
  id uuid,
  tanggal date,
  kode_barang text,
  nama_barang text,
  jenis_transaksi text,
  jumlah numeric,
  satuan text,
  nama_pengisi text,
  keterangan text,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_old public.data_stok_gudang%rowtype;
  v_new public.data_stok_gudang%rowtype;
begin
  if coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'admin' then
    raise exception 'ADMIN_ONLY';
  end if;

  select * into v_old
  from public.data_stok_gudang d
  where d.id = p_transaction_id
  for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if lower(coalesce(v_old.jenis_transaksi, '')) <> 'masuk' then
    raise exception 'ONLY_INCOMING_CAN_BE_CORRECTED';
  end if;
  if v_old.updated_at is distinct from p_expected_updated_at then
    raise exception 'RECORD_CHANGED';
  end if;
  if p_tanggal is null
     or nullif(trim(p_nama_barang), '') is null
     or nullif(trim(p_satuan), '') is null
     or p_jumlah is null or p_jumlah <= 0 or p_jumlah <> trunc(p_jumlah)
     or nullif(trim(p_nama_pengisi), '') is null
     or length(trim(coalesce(p_reason, ''))) < 5 then
    raise exception 'REQUIRED_FIELDS';
  end if;

  update public.data_stok_gudang as d
  set tanggal = p_tanggal,
      kode_barang = nullif(trim(p_kode_barang), ''),
      nama_barang = trim(p_nama_barang),
      jumlah = p_jumlah,
      satuan = trim(p_satuan),
      nama_pengisi = trim(p_nama_pengisi),
      keterangan = nullif(trim(p_keterangan), ''),
      updated_at = now()
  where d.id = p_transaction_id
  returning d.* into v_new;

  insert into public.data_stok_gudang_audit
    (transaksi_id, data_sebelum, data_sesudah, alasan, dikoreksi_oleh)
  values
    (v_old.id, to_jsonb(v_old), to_jsonb(v_new), trim(p_reason), auth.uid());

  return query select v_new.id, v_new.tanggal, v_new.kode_barang,
    v_new.nama_barang, v_new.jenis_transaksi, v_new.jumlah, v_new.satuan,
    v_new.nama_pengisi, v_new.keterangan, v_new.updated_at;
end;
$$;

revoke all on function public.admin_correct_stock_in_transaction(
  uuid, timestamptz, date, text, text, numeric, text, text, text, text
) from public, anon;
grant execute on function public.admin_correct_stock_in_transaction(
  uuid, timestamptz, date, text, text, numeric, text, text, text, text
) to authenticated;
notify pgrst, 'reload schema';
