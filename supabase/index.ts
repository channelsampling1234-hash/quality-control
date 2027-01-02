import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control':'no-store' },
  });
}

async function internalEmail(username: string) {
  const bytes = new TextEncoder().encode(username.trim().toLocaleLowerCase('en-US'));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  const digest = [...new Uint8Array(hash)].map(value => value.toString(16).padStart(2, '0')).join('');
  return `user-${digest}@login.ptgam.invalid`;
}

function makeTemporaryPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return Array.from(bytes, value => alphabet[value % alphabet.length]).join('');
}

async function findAuthUserByEmail(admin: any, email: string) {
  for (let page = 1; page <= 10; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const user = data.users.find(candidate => candidate.email?.toLowerCase() === email.toLowerCase());
    if (user) return user;
    if (data.users.length < 1000) break;
  }
  return null;
}

// Master dan akun lama dihubungkan melalui nama, karena public.users tidak
// menyimpan NIK. Jika relasi tidak unik, jangan izinkan penghapusan.
function employeeNameKey(value: unknown) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('id-ID');
}

async function readEmployeeDirectory(admin: any) {
  const [accountResult, masterResult] = await Promise.all([
    admin.from('users').select('nama, username, role, auth_user_id', { count:'exact' }).order('nama'),
    admin.from('master_karyawan').select('nama, nik, jabatan', { count:'exact' }).order('nama'),
  ]);
  if (accountResult.error) throw accountResult.error;
  if (masterResult.error) throw masterResult.error;
  const accounts: any[] = accountResult.data || [];
  const masters: any[] = masterResult.data || [];
  if ((accountResult.count ?? accounts.length) > accounts.length || (masterResult.count ?? masters.length) > masters.length) {
    throw new Error('Daftar karyawan belum lengkap. Hubungi pengelola database sebelum menghapus akun.');
  }
  const masterEmployees = masters.map(master => {
    const nameKey = employeeNameKey(master.nama);
    const matchingMasters = masters.filter(item => employeeNameKey(item.nama) === nameKey);
    const matchingNiks = masters.filter(item => String(item.nik ?? '') === String(master.nik ?? ''));
    const matchingAccounts = accounts.filter(item => employeeNameKey(item.nama) === nameKey);
    const candidate = matchingAccounts[0];
    const ambiguous = !nameKey || !String(master.nik ?? '').trim() || matchingMasters.length !== 1 || matchingNiks.length !== 1
      || matchingAccounts.length > 1 || (candidate && (candidate.role !== 'karyawan' || !/^[A-Za-z0-9]{2,80}$/.test(String(candidate.username || ''))));
    const account_status = ambiguous ? 'ambiguous' : candidate ? 'linked' : 'unlinked';
    return { nama:master.nama, nik:master.nik, jabatan:master.jabatan,
      username:account_status === 'linked' ? candidate.username : '', account_status };
  });
  return { accounts, masters, masterEmployees };
}

// PNG scan saja; data URI tidak boleh berisi SVG, HTML, URL eksternal, atau file besar.
function validSignaturePng(value: unknown) {
  if (typeof value !== 'string' || !value.startsWith('data:image/png;base64,') || value.length > 900000) return false;
  const encoded = value.slice('data:image/png;base64,'.length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return false;
  try {
    const bytes = atob(encoded);
    if (bytes.length < 45 || bytes.length > 650000) return false;
    if (![137,80,78,71,13,10,26,10].every((v,i) => bytes.charCodeAt(i) === v) || bytes.slice(12,16) !== 'IHDR') return false;
    const uint32 = (i: number) => bytes.charCodeAt(i)*16777216 + bytes.charCodeAt(i+1)*65536 + bytes.charCodeAt(i+2)*256 + bytes.charCodeAt(i+3);
    const width = uint32(16), height = uint32(20);
    return width > 0 && height > 0 && width <= 1200 && height <= 800;
  } catch (_) { return false; }
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json({ error: 'Method tidak didukung.' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceKey) return json({ error: 'Konfigurasi login server belum lengkap.' }, 500);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const publicAuth = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });

  let currentAction = '';
  try {
    const payload = await request.json();
    currentAction = String(payload?.action || '');
    if (currentAction === 'list_employee_usernames') {
      const { data: employees, error } = await admin.from('users')
        .select('nama, username, role').order('nama');
      if (error) throw error;
      return json({ employees: (employees || []).filter(employee => (!employee.role || employee.role === 'karyawan') && typeof employee.username === 'string' && employee.username.trim()) });
    }
    if (currentAction === 'change_password') {
      const authorization = request.headers.get('Authorization') || '';
      const accessToken = authorization.replace(/^Bearer\s+/i, '').trim();
      if (!accessToken) return json({ error:'Sesi login tidak ditemukan. Keluar lalu masuk kembali.' }, 401);
      const { data: authData, error: authError } = await publicAuth.auth.getUser(accessToken);
      const authUser = authData?.user;
      if (authError || !authUser?.id || !authUser.email || !['admin', 'karyawan'].includes(String(authUser.app_metadata?.role || ''))) {
        return json({ error:'Sesi login tidak valid. Keluar lalu masuk kembali.' }, 401);
      }
      const currentPassword = String(payload?.current_password || '');
      const newPassword = String(payload?.new_password || '');
      if (!currentPassword || newPassword.length < 10) return json({ error:'Password baru harus minimal 10 karakter.' }, 400);
      if (currentPassword === newPassword) return json({ error:'Password baru harus berbeda dari password lama.' }, 400);

      const verification = await publicAuth.auth.signInWithPassword({ email:authUser.email, password:currentPassword });
      if (verification.error) return json({ error:'Password lama tidak cocok.' }, 401);
      const { error: updateError } = await admin.auth.admin.updateUserById(authUser.id, {
        password:newPassword,
        user_metadata:{ ...(authUser.user_metadata || {}), force_password_change:false },
      });
      if (updateError) throw updateError;
      return json({ success:true });
    }
    if (['admin_list_saved_signatures', 'admin_set_saved_signature', 'admin_remove_saved_signature', 'get_my_saved_signature', 'use_my_saved_signature'].includes(currentAction)) {
      const accessToken = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
      if (!accessToken) return json({ error:'Sesi login diperlukan.' }, 401);
      const { data: authData, error: authError } = await publicAuth.auth.getUser(accessToken);
      const authUser = authData?.user;
      if (authError || !authUser?.id) return json({ error:'Sesi login tidak valid.' }, 401);
      const adminAction = currentAction.startsWith('admin_');
      if (adminAction ? authUser.app_metadata?.role !== 'admin' : authUser.app_metadata?.role !== 'karyawan') {
        return json({ error:adminAction ? 'ADMIN_ONLY' : 'EMPLOYEE_ONLY' }, 403);
      }

      // Gunakan direktori yang sudah ada untuk menolak identitas/NIK ambigu.
      const { accounts, masterEmployees } = await readEmployeeDirectory(admin);

      if (currentAction === 'admin_list_saved_signatures') {
        // Daftar hanya metadata, tanpa gambar atau data URL scan.
        const { data: statuses, error, count } = await admin.from('users')
          .select('username,saved_signature_revision,saved_signature_updated_at', { count:'exact' }).eq('role','karyawan');
        if (error) throw error;
        if ((count ?? statuses?.length ?? 0) > (statuses?.length || 0)) throw new Error('Daftar status TTD belum lengkap.');
        const employees = masterEmployees.map(master => {
          const status = (statuses || []).find((item: any) => item.username === master.username);
          return { ...master, has_signature:Boolean(status?.saved_signature_revision), revision:status?.saved_signature_revision || null, updated_at:status?.saved_signature_updated_at || null };
        });
        return json({ employees });
      }

      if (adminAction) {
        const username = String(payload?.username || '');
        const nik = String(payload?.nik || '');
        const name = String(payload?.nama || '');
        const master = masterEmployees.find(row => row.account_status === 'linked' && row.username === username && String(row.nik) === nik && employeeNameKey(row.nama) === employeeNameKey(name));
        const account = accounts.find(row => row.role === 'karyawan' && row.username === username && employeeNameKey(row.nama) === employeeNameKey(name));
        if (!master || !account) return json({ error:'Identitas akun tidak cocok. Muat ulang daftar.' }, 409);
        const expectedRevision = payload?.expected_revision;
        // Admin harus memilih target dan secara eksplisit menyetujui perubahan.
        if (payload?.confirmed !== true) return json({ error:'Konfirmasi perubahan diperlukan.' }, 400);
        const { data: current, error: currentError } = await admin.from('users')
          .select('saved_signature_revision').eq('username',username).eq('role','karyawan').eq('nama',account.nama).maybeSingle();
        if (currentError) throw currentError;
        if (!current) return json({ error:'Akun tidak ditemukan.' }, 404);
        if (expectedRevision !== (current.saved_signature_revision || null)) return json({ error:'Data TTD berubah. Muat ulang daftar terlebih dahulu.' }, 409);
        let patch: Record<string, unknown>;
        if (currentAction === 'admin_set_saved_signature') {
          if (!validSignaturePng(payload?.signature_png)) return json({ error:'Scan harus berupa PNG valid, maksimal 650 KB setelah kompresi.' }, 400);
          patch = { saved_signature_png:payload.signature_png, saved_signature_revision:crypto.randomUUID(), saved_signature_updated_at:new Date().toISOString() };
        } else {
          patch = { saved_signature_png:null, saved_signature_revision:null, saved_signature_updated_at:null };
        }
        let update = admin.from('users').update(patch).eq('username',username).eq('role','karyawan').eq('nama',account.nama);
        update = account.auth_user_id ? update.eq('auth_user_id',account.auth_user_id) : update.is('auth_user_id',null);
        update = current.saved_signature_revision ? update.eq('saved_signature_revision',current.saved_signature_revision) : update.is('saved_signature_revision',null);
        const { data: updated, error: updateError } = await update.select('username').maybeSingle();
        if (updateError) throw updateError;
        if (!updated) return json({ error:'Data akun atau TTD berubah. Muat ulang daftar.' }, 409);
        return json({ success:true });
      }

      // Identitas diambil dari token yang tervalidasi, bukan username dari request.
      const account = accounts.find(row => row.role === 'karyawan' && row.auth_user_id === authUser.id);
      if (!account) return json({ error:'Akun belum tertaut ke Supabase Auth. Silakan login ulang.' }, 409);
      const master = masterEmployees.find(row => row.account_status === 'linked' && row.username === account.username);
      if (!master) return json({ error:'Profil karyawan tidak unik atau belum cocok dengan data master.' }, 409);
      const { data: signature, error: signatureError } = await admin.from('users')
        .select('saved_signature_png,saved_signature_revision').eq('auth_user_id',authUser.id).eq('role','karyawan').eq('username',account.username).maybeSingle();
      if (signatureError) throw signatureError;
      if (!signature?.saved_signature_png || !signature?.saved_signature_revision) return json({ has_signature:false });
      if (!validSignaturePng(signature.saved_signature_png)) return json({ error:'Scan TTD tersimpan tidak valid. Minta Admin mengunggah ulang.' }, 409);
      if (currentAction === 'use_my_saved_signature') {
        if (payload?.confirmed !== true || !['p5m','checklist'].includes(payload?.form_type)) return json({ error:'Konfirmasi penggunaan TTD pada formulir diperlukan.' }, 400);
        if (payload?.revision !== signature.saved_signature_revision || String(payload?.nik || '') !== String(master.nik) || employeeNameKey(payload?.nama) !== employeeNameKey(master.nama)) {
          return json({ error:'TTD atau identitas berubah. Muat ulang TTD lalu konfirmasi kembali.' }, 409);
        }
      }
      return json({ has_signature:true, signature_png:signature.saved_signature_png, revision:signature.saved_signature_revision, username:account.username, nama:master.nama, nik:master.nik });
    }
    if (['admin_list_employees', 'admin_reset_employee_password', 'admin_create_employee', 'admin_delete_employee'].includes(currentAction)) {
      const authorization = request.headers.get('Authorization') || '';
      const accessToken = authorization.replace(/^Bearer\s+/i, '').trim();
      if (!accessToken) return json({ error: 'Sesi Admin diperlukan.' }, 401);
      const { data: authData, error: authError } = await publicAuth.auth.getUser(accessToken);
      if (authError || authData.user?.app_metadata?.role !== 'admin') return json({ error: 'ADMIN_ONLY' }, 403);

      if (currentAction === 'admin_list_employees') {
        const { accounts, masterEmployees } = await readEmployeeDirectory(admin);
        // Pertahankan format employees untuk menu Reset Password yang sudah ada.
        const employees = accounts.filter(account => account.role === 'karyawan' && account.username).map(account => {
          const master = masterEmployees.find(row => row.account_status === 'linked' && row.username === account.username);
          return { nama:account.nama, username:account.username, nik:master?.nik || '', jabatan:master?.jabatan || '' };
        });
        return json({ employees, master_employees:masterEmployees });
      }

      if (currentAction === 'admin_create_employee') {
        const nama = String(payload?.nama || '').trim().replace(/\s+/g, ' ');
        const nik = String(payload?.nik || '').trim();
        const jabatan = String(payload?.jabatan || '').trim().replace(/\s+/g, ' ');
        const username = String(payload?.username || '').trim();
        const temporaryPassword = String(payload?.temporary_password || '');
        if (!nama || !nik || !jabatan || !/^[A-Za-z0-9]{2,80}$/.test(username) || temporaryPassword.length < 10) {
          return json({ error:'Lengkapi nama, NIK, jabatan, username valid, dan password sementara minimal 10 karakter.' }, 400);
        }
        const { data: usernameCollision, error: usernameCheckError } = await admin.from('users')
          .select('username').ilike('username', username).maybeSingle();
        if (usernameCheckError) throw usernameCheckError;
        if (usernameCollision) return json({ error:'USERNAME_DUPLICATE' }, 409);
        const { data: nikCollision, error: nikCheckError } = await admin.from('master_karyawan')
          .select('nik').ilike('nik', nik).maybeSingle();
        if (nikCheckError) throw nikCheckError;
        if (nikCollision) return json({ error:'NIK_DUPLICATE' }, 409);

        const email = await internalEmail(username);
        const { data: authCreated, error: authCreateError } = await admin.auth.admin.createUser({
          email, password:temporaryPassword, email_confirm:true,
          user_metadata:{ username, name:nama, force_password_change:true },
          app_metadata:{ role:'karyawan' },
        });
        if (authCreateError) throw authCreateError;
        const authUserId = authCreated.user.id;
        let masterInserted = false;
        let accountInserted = false;
        try {
          const { error: masterInsertError } = await admin.from('master_karyawan').insert({ nama, nik, jabatan });
          if (masterInsertError) throw masterInsertError;
          masterInserted = true;
          const { error: accountInsertError } = await admin.from('users').insert({ nama, username, password:null, role:'karyawan', auth_user_id:authUserId });
          if (accountInsertError) throw accountInsertError;
          accountInserted = true;
        } catch (insertError) {
          if (accountInserted) await admin.from('users').delete().eq('auth_user_id', authUserId);
          if (masterInserted) await admin.from('master_karyawan').delete().eq('nik', nik);
          await admin.auth.admin.deleteUser(authUserId);
          const message = String((insertError as any)?.message || '');
          if ((insertError as any)?.code === '23505' && /nik/i.test(message)) return json({ error:'NIK_DUPLICATE' }, 409);
          if ((insertError as any)?.code === '23505' && /username/i.test(message)) return json({ error:'USERNAME_DUPLICATE' }, 409);
          throw insertError;
        }
        return json({ employee:{ nama, nik, jabatan, username } });
      }

      if (currentAction === 'admin_delete_employee') {
        const username = String(payload?.username || '');
        const nik = String(payload?.nik || '');
        const expectedName = String(payload?.nama || '');
        if (!nik.trim() || (username && !/^[A-Za-z0-9]{2,80}$/.test(username))) {
          return json({ error:'NIK atau username karyawan tidak valid.' }, 400);
        }
        // Baca ulang data server; jangan percaya status akun atau nama dari browser.
        const { accounts, masterEmployees } = await readEmployeeDirectory(admin);
        const matching = masterEmployees.filter(row => String(row.nik ?? '') === nik);
        if (matching.length !== 1) return json({ error:'Data master karyawan tidak ditemukan atau NIK ganda. Muat ulang daftar.' }, 409);
        const master = matching[0];
        if (master.account_status === 'ambiguous') return json({ error:'Relasi akun karyawan tidak unik. Verifikasi nama dan NIK di Supabase sebelum menghapus.' }, 409);
        if (expectedName && employeeNameKey(master.nama) !== employeeNameKey(expectedName)) {
          return json({ error:'Nama karyawan berubah. Muat ulang daftar.' }, 409);
        }
        if (String(master.username || '') !== username) {
          return json({ error:'Status akun berubah. Muat ulang daftar sebelum menghapus.' }, 409);
        }

        if (master.account_status === 'linked') {
          const employee = accounts.find(row => row.role === 'karyawan' && row.username === username && employeeNameKey(row.nama) === employeeNameKey(master.nama));
          if (!employee) return json({ error:'Akun karyawan tidak ditemukan. Muat ulang daftar.' }, 404);
          const email = await internalEmail(username);
          let authUser: any = null;
          if (employee.auth_user_id) {
            const { data, error } = await admin.auth.admin.getUserById(employee.auth_user_id);
            if (error && error.status !== 404 && error.code !== 'user_not_found') throw error;
            authUser = data?.user || null;
          }
          if (!authUser) authUser = await findAuthUserByEmail(admin, email);
          if (authUser?.id) {
            if (authUser.app_metadata?.role !== 'karyawan' || String(authUser.email || '').toLowerCase() !== email.toLowerCase()) {
              return json({ error:'Identitas Supabase Auth tidak cocok. Penghapusan dihentikan untuk melindungi akun lain.' }, 409);
            }
            const { error: authDeleteError } = await admin.auth.admin.deleteUser(authUser.id);
            if (authDeleteError) throw authDeleteError;
          }
          const { data: deletedAccount, error: userDeleteError } = await admin.from('users').delete()
            .eq('username', employee.username).eq('role', 'karyawan').eq('nama', employee.nama).select('username').maybeSingle();
          if (userDeleteError || !deletedAccount) {
            throw new Error('Akses Auth mungkin sudah dihapus, tetapi baris akun belum berhasil dihapus. Muat ulang dan periksa tabel users. ' + (userDeleteError?.message || ''));
          }
        }

        // Master tanpa akun juga boleh dihapus. Tidak ada perintah penghapusan
        // ke tabel riwayat P5M, checklist, maupun stok.
        const { data: deletedMaster, error: masterDeleteError } = await admin.from('master_karyawan').delete()
          .eq('nik', master.nik).eq('nama', master.nama).select('nik').maybeSingle();
        if (masterDeleteError || !deletedMaster) {
          throw new Error('Data master belum berhasil dihapus. Muat ulang dan periksa relasi database. ' + (masterDeleteError?.message || ''));
        }
        return json({ success:true, nama:master.nama, username });
      }

      const username = String(payload?.username || '').trim();
      if (!/^[A-Za-z0-9]{2,80}$/.test(username)) return json({ error: 'Pilih username karyawan yang valid.' }, 400);
      const { data: employee, error: employeeError } = await admin.from('users')
        .select('nama, username, role, auth_user_id').ilike('username', username).maybeSingle();
      if (employeeError) throw employeeError;
      if (!employee || String(employee.role || 'karyawan') !== 'karyawan') return json({ error: 'Karyawan tidak ditemukan.' }, 404);

      const normalizedUsername = String(employee.username).trim();
      const email = await internalEmail(normalizedUsername);
      const temporaryPassword = makeTemporaryPassword();
      let authUser: any = null;
      if (employee.auth_user_id) {
        const { data, error } = await admin.auth.admin.getUserById(employee.auth_user_id);
        if (!error) authUser = data.user;
      }
      if (!authUser) authUser = await findAuthUserByEmail(admin, email);

      let authUserId = authUser?.id || '';
      const displayName = String(employee.nama || normalizedUsername);
      if (authUser) {
        const { error } = await admin.auth.admin.updateUserById(authUser.id, {
          password: temporaryPassword,
          user_metadata: { ...(authUser.user_metadata || {}), username: normalizedUsername, name: displayName, force_password_change: true },
        });
        if (error) throw error;
      } else {
        const { data, error } = await admin.auth.admin.createUser({
          email, password: temporaryPassword, email_confirm: true,
          user_metadata: { username: normalizedUsername, name: displayName, force_password_change: true },
          app_metadata: { role: 'karyawan' },
        });
        if (error) throw error;
        authUserId = data.user.id;
      }

      const { error: linkError } = await admin.from('users')
        .update({ auth_user_id: authUserId, password: null })
        .ilike('username', normalizedUsername);
      if (linkError) throw linkError;
      return json({ nama: displayName, username: normalizedUsername, temporary_password: temporaryPassword });
    }

    const { username: rawUsername, password, role } = payload;
    const username = String(rawUsername || '').trim();
    if (!/^[A-Za-z0-9]{2,80}$/.test(username) || typeof password !== 'string' || password.length < 1 || !['admin', 'karyawan'].includes(role)) {
      return json({ error: 'Username atau password tidak cocok.' }, 400);
    }

    const email = await internalEmail(username);
    let employee: Record<string, unknown> | null = null;
    let displayName = username;

    if (role === 'karyawan') {
      const { data, error } = await admin.from('users')
        .select('nama, username, password, role, auth_user_id')
        .ilike('username', username)
        .maybeSingle();
      if (error) throw error;
      if (!data || String(data.role || 'karyawan') !== 'karyawan') return json({ error: 'Username atau password tidak cocok untuk akun karyawan.' }, 401);
      employee = data;
      displayName = String(data.nama || username);
    }

    // Auth selalu menjadi verifier utama setelah migrasi akun.
    let authResult = await publicAuth.auth.signInWithPassword({ email, password });
    if (authResult.error) {
      const canMigrateEmployee = role === 'karyawan' && employee && typeof employee.password === 'string' && employee.password.length > 0 && employee.password === password;
      const adminUsername = Deno.env.get('ADMIN_USERNAME') || '';
      const adminPassword = Deno.env.get('ADMIN_PASSWORD') || '';
      const canBootstrapAdmin = role === 'admin'
        && username.toLocaleLowerCase('en-US') === adminUsername.trim().toLocaleLowerCase('en-US')
        && adminPassword.length > 0 && password === adminPassword;

      if (!canMigrateEmployee && !canBootstrapAdmin) return json({ error: 'Username atau password tidak cocok.' }, 401);

      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { username, name: displayName },
        app_metadata: { role },
      });

      if (createError && !/already|registered|exists/i.test(createError.message)) throw createError;
      authResult = await publicAuth.auth.signInWithPassword({ email, password });
      if (authResult.error || !authResult.data.session) throw authResult.error || new Error('Sesi login tidak berhasil dibuat.');

      if (role === 'karyawan' && employee) {
        const { error: updateError } = await admin.from('users')
          .update({ auth_user_id: authResult.data.user.id, password: null })
          .ilike('username', username);
        if (updateError) throw updateError;
      }
      // created is intentionally not returned; only the Auth session reaches the browser.
      void created;
    }

    if (authResult.error || !authResult.data.session) return json({ error: 'Username atau password tidak cocok.' }, 401);
    const user = authResult.data.user;
    const userRole = user.app_metadata?.role;
    if (userRole !== role) return json({ error: 'Jenis akun tidak sesuai.' }, 403);

    // Tautkan akun legacy yang sudah pernah dimigrasikan, tanpa mengirim password tabel.
    if (role === 'karyawan' && employee && employee.auth_user_id !== user.id) {
      const { error } = await admin.from('users')
        .update({ auth_user_id: user.id, password: null })
        .ilike('username', username);
      if (error) throw error;
    }

    return json({
      access_token: authResult.data.session.access_token,
      refresh_token: authResult.data.session.refresh_token,
      role,
      name: displayName,
    });
  } catch (error) {
    // Jangan catat payload, data URI, atau detail baris scan dalam log.
    const signatureAction = ['admin_list_saved_signatures','admin_set_saved_signature','admin_remove_saved_signature','get_my_saved_signature','use_my_saved_signature'].includes(currentAction);
    if (signatureAction) {
      console.error('username-login: signature operation failed', currentAction, (error as any)?.code || 'ERROR');
      return json({ error: (error as any)?.message || 'Proses TTD gagal.' }, 500);
    }
    console.error('username-login:', error);
    if (currentAction.startsWith('admin_')) return json({ error: error instanceof Error ? error.message : 'Proses reset akun gagal.' }, 500);
    return json({ error: 'Login belum dapat diproses. Periksa konfigurasi database dan Edge Function.' }, 500);
  }
});
