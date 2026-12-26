import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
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
    if (['admin_list_employees', 'admin_reset_employee_password', 'admin_create_employee', 'admin_delete_employee'].includes(currentAction)) {
      const authorization = request.headers.get('Authorization') || '';
      const accessToken = authorization.replace(/^Bearer\s+/i, '').trim();
      if (!accessToken) return json({ error: 'Sesi Admin diperlukan.' }, 401);
      const { data: authData, error: authError } = await publicAuth.auth.getUser(accessToken);
      if (authError || authData.user?.app_metadata?.role !== 'admin') return json({ error: 'ADMIN_ONLY' }, 403);

      if (currentAction === 'admin_list_employees') {
        const { data: employees, error } = await admin.from('users')
          .select('nama, username, auth_user_id').eq('role', 'karyawan').order('nama');
        if (error) throw error;
        const { data: masters, error: masterError } = await admin.from('master_karyawan').select('nama, nik, jabatan');
        if (masterError) throw masterError;
        const merged = (employees || []).map(employee => {
          const master = (masters || []).find(row => String(row.nama || '').trim().toLocaleLowerCase('id-ID') === String(employee.nama || '').trim().toLocaleLowerCase('id-ID'));
          return { nama:employee.nama, username:employee.username, nik:master?.nik || '', jabatan:master?.jabatan || '' };
        });
        return json({ employees:merged });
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
        const username = String(payload?.username || '').trim();
        const nik = String(payload?.nik || '').trim();
        if (!/^[A-Za-z0-9]{2,80}$/.test(username) || !nik) return json({ error:'Username dan NIK karyawan tidak valid.' }, 400);
        const { data: employee, error: employeeError } = await admin.from('users')
          .select('nama, username, role, auth_user_id').ilike('username', username).maybeSingle();
        if (employeeError) throw employeeError;
        if (!employee || String(employee.role || 'karyawan') !== 'karyawan') return json({ error:'Karyawan tidak ditemukan.' }, 404);
        const { data: master, error: masterError } = await admin.from('master_karyawan')
          .select('nama, nik').eq('nik', nik).maybeSingle();
        if (masterError) throw masterError;
        if (!master || String(master.nama || '').trim().toLocaleLowerCase('id-ID') !== String(employee.nama || '').trim().toLocaleLowerCase('id-ID')) {
          return json({ error:'Data master karyawan tidak cocok. Muat ulang daftar lalu coba lagi.' }, 409);
        }
        const email = await internalEmail(String(employee.username));
        let authUser: any = null;
        if (employee.auth_user_id) {
          const { data } = await admin.auth.admin.getUserById(employee.auth_user_id);
          authUser = data?.user || null;
        }
        if (!authUser) authUser = await findAuthUserByEmail(admin, email);
        if (authUser?.id) {
          const { error: authDeleteError } = await admin.auth.admin.deleteUser(authUser.id);
          if (authDeleteError) throw authDeleteError;
        }
        const { error: userDeleteError } = await admin.from('users').delete().eq('username', employee.username).eq('role', 'karyawan');
        if (userDeleteError) throw userDeleteError;
        const { error: masterDeleteError } = await admin.from('master_karyawan').delete().eq('nik', nik);
        if (masterDeleteError) throw masterDeleteError;
        return json({ success:true, nama:employee.nama, username:employee.username });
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
    console.error('username-login:', error);
    if (currentAction.startsWith('admin_')) return json({ error: error instanceof Error ? error.message : 'Proses reset akun gagal.' }, 500);
    return json({ error: 'Login belum dapat diproses. Periksa konfigurasi database dan Edge Function.' }, 500);
  }
});
