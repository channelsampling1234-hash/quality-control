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

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json({ error: 'Method tidak didukung.' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceKey) return json({ error: 'Konfigurasi login server belum lengkap.' }, 500);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const publicAuth = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });

  try {
    const { username: rawUsername, password, role } = await request.json();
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
    return json({ error: 'Login belum dapat diproses. Periksa konfigurasi database dan Edge Function.' }, 500);
  }
});
