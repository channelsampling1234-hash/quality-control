-- Admin master barang. Mendukung kolom nama barang berupa description,
-- serta nama alias kode/UOM/harga yang dipakai pada tabel public.nama_barang.

create or replace function public._nama_barang_column(p_candidates text[])
returns text
language sql
stable
security definer
set search_path = public
as $$
  select c.column_name
  from information_schema.columns c
  where c.table_schema = 'public'
    and c.table_name = 'nama_barang'
    and lower(c.column_name) = any (p_candidates)
  order by array_position(p_candidates, lower(c.column_name))
  limit 1;
$$;

create or replace function public._nama_barang_column_type(p_column text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select format_type(a.atttypid, a.atttypmod)
  from pg_attribute a
  join pg_class t on t.oid = a.attrelid
  join pg_namespace n on n.oid = t.relnamespace
  where n.nspname = 'public'
    and t.relname = 'nama_barang'
    and a.attname = p_column
    and a.attnum > 0
    and not a.attisdropped;
$$;

create or replace function public._next_kode_barang_nama_barang()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code_column text := public._nama_barang_column(array['kode_barang','code','kode','code_barang','kode_item','item_code','sku']);
  v_last_code text;
  v_suffix text;
  v_next_number numeric;
  v_prefix text;
begin
  if v_code_column is null then
    raise exception 'KOLOM_KODE_TIDAK_DITEMUKAN';
  end if;

  execute format(
    'select trim(%1$I::text) from public.nama_barang
     where nullif(trim(%1$I::text), '''') is not null
       and trim(%1$I::text) ~ ''[0-9]+$''
     order by substring(trim(%1$I::text) from ''([0-9]+)$'')::numeric desc,
              length(substring(trim(%1$I::text) from ''([0-9]+)$'')) desc,
              trim(%1$I::text) desc limit 1',
    v_code_column
  ) into v_last_code;

  if v_last_code is null then return '1'; end if;
  v_suffix := substring(v_last_code from '([0-9]+)$');
  v_next_number := v_suffix::numeric + 1;
  v_prefix := left(v_last_code, length(v_last_code) - length(v_suffix));
  return v_prefix || lpad(v_next_number::text, greatest(length(v_suffix), length(v_next_number::text)), '0');
end;
$$;

create or replace function public.admin_next_kode_barang()
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'admin' then
    raise exception 'ADMIN_ONLY';
  end if;
  return public._next_kode_barang_nama_barang();
end;
$$;

create or replace function public.admin_add_nama_barang(
  p_nama_barang text,
  p_kode_barang text,
  p_satuan text,
  p_harga numeric
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_nama text := regexp_replace(trim(coalesce(p_nama_barang, '')), '\s+', ' ', 'g');
  v_kode text := trim(coalesce(p_kode_barang, ''));
  v_satuan text := regexp_replace(trim(coalesce(p_satuan, '')), '\s+', ' ', 'g');
  v_name_column text := public._nama_barang_column(array['description','nama_barang','nama','barang','name','item','nama_item','deskripsi']);
  v_code_column text := public._nama_barang_column(array['kode_barang','code','kode','code_barang','kode_item','item_code','sku']);
  v_unit_column text := public._nama_barang_column(array['uom','unit','satuan','satuan_barang']);
  v_price_column text := public._nama_barang_column(array['harga','harga_satuan','price','unit_price']);
  v_name_type text;
  v_code_type text;
  v_unit_type text;
  v_price_type text;
  v_expected_kode text;
  v_exists boolean;
begin
  if coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'admin' then
    raise exception 'ADMIN_ONLY';
  end if;
  if v_name_column is null or v_code_column is null or v_unit_column is null or v_price_column is null then
    raise exception 'KOLOM_MASTER_BARANG_TIDAK_LENGKAP';
  end if;
  if v_nama = '' or v_kode = '' or v_satuan = '' or p_harga is null or p_harga < 0 then
    raise exception 'DATA_TIDAK_VALID';
  end if;

  -- Kunci transaksi agar dua admin tidak dapat membuat kode yang sama bersamaan.
  perform pg_advisory_xact_lock(hashtext('public.nama_barang.kode'));
  v_expected_kode := public._next_kode_barang_nama_barang();
  if v_kode <> v_expected_kode then
    raise exception 'CODE_STALE:%', v_expected_kode;
  end if;

  execute format(
    'select exists(select 1 from public.nama_barang where lower(trim(%I::text)) = lower($1))',
    v_name_column
  ) into v_exists using v_nama;
  if v_exists then raise exception 'BARANG_DUPLICATE'; end if;

  execute format(
    'select exists(select 1 from public.nama_barang where lower(trim(%I::text)) = lower($1))',
    v_code_column
  ) into v_exists using v_kode;
  if v_exists then raise exception 'KODE_DUPLICATE'; end if;

  v_name_type := public._nama_barang_column_type(v_name_column);
  v_code_type := public._nama_barang_column_type(v_code_column);
  v_unit_type := public._nama_barang_column_type(v_unit_column);
  v_price_type := public._nama_barang_column_type(v_price_column);

  execute format(
    'insert into public.nama_barang (%1$I, %2$I, %3$I, %4$I)
     values ($1::%5$s, $2::%6$s, $3::%7$s, $4::%8$s)',
    v_name_column, v_code_column, v_unit_column, v_price_column,
    v_name_type, v_code_type, v_unit_type, v_price_type
  ) using v_nama, v_kode, v_satuan, p_harga;

  return jsonb_build_object(
    'nama_barang', v_nama,
    'kode_barang', v_kode,
    'satuan', v_satuan,
    'harga', p_harga
  );
end;
$$;

-- Penambahan hanya lewat RPC agar Admin diverifikasi dan kode dicek ulang.
revoke insert on table public.nama_barang from public, anon, authenticated;
grant select on table public.nama_barang to authenticated;
revoke all on function public._nama_barang_column(text[]) from public, anon, authenticated;
revoke all on function public._nama_barang_column_type(text) from public, anon, authenticated;
revoke all on function public._next_kode_barang_nama_barang() from public, anon, authenticated;
revoke all on function public.admin_next_kode_barang() from public, anon, authenticated;
revoke all on function public.admin_add_nama_barang(text, text, text, numeric) from public, anon, authenticated;
grant execute on function public.admin_next_kode_barang() to authenticated;
grant execute on function public.admin_add_nama_barang(text, text, text, numeric) to authenticated;

notify pgrst, 'reload schema';
