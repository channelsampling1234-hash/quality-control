/* ==========================================
   KONFIGURASI SUPABASE
   ========================================== */
const SUPABASE_URL  = 'https://efmtnlybsskxeeaeidzs.supabase.co';
const SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVmbXRubHlic3NreGVlYWVpZHpzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI4NDQxOTYsImV4cCI6MjEwODQyMDE5Nn0.G81x3CcM52sXpKExeFZA_pl3rumjDPHdcZvuAX-_vJY';

// Inisialisasi Supabase client
const _supa = supabase.createClient(SUPABASE_URL, SUPABASE_ANON);
let currentUserRole = null;
let currentUserName = '';
let currentUserUsername = '';
let loggedInEmployeeProfile = null;

/* ==========================================
   TTD TERSIMPAN — HANYA AKUN PEMILIK
   ========================================== */
let currentAuthUserId = '';
let mySavedSignature = null;
let savedSignatureState = 'idle';
let savedSignatureLoadGeneration = 0;
const savedSignatureKinds = ['p5m', 'checklist'];

async function signatureApi(body) {
  const { data, error } = await _supa.functions.invoke('username-login', { body });
  if (error || data?.error) {
    let detail = data?.error || error?.message || 'Fitur TTD belum tersedia.';
    try { const info = await error?.context?.json?.(); detail = info?.error || detail; } catch (_) {}
    throw new Error(detail);
  }
  return data || {};
}

function signatureMatchesProfile(signature = mySavedSignature) {
  const own = loggedInEmployeeProfile;
  return Boolean(currentUserRole === 'karyawan' && currentAuthUserId && signature && own
    && String(own.nik || '') === String(signature.nik || '')
    && normalizeP5MIdentity(own.nama) === normalizeP5MIdentity(signature.nama)
    && (!currentUserUsername || normalizeP5MIdentity(currentUserUsername) === normalizeP5MIdentity(signature.username)));
}

function syncSavedSignatureMethod(kind) {
  const confirm = document.getElementById(kind + '_saved_signature_confirm');
  const manual = document.getElementById(kind + '_manual_signature');
  if (!confirm || !manual) return;
  const selected = Boolean(confirm.checked && navigator.onLine && signatureMatchesProfile());
  if (!selected) confirm.checked = false;
  const wasHidden = manual.hidden;
  manual.hidden = selected;
  if (!selected && wasHidden) {
    const canvas = document.getElementById(kind === 'p5m' ? 'pad_p5m' : 'pad_chk');
    if (canvas?.offsetWidth && canvas.offsetHeight && (!canvas.width || !canvas.height)) resizeCanvas(canvas);
  }
}

function renderSavedSignatures() {
  const employee = currentUserRole === 'karyawan';
  const usable = employee && navigator.onLine && signatureMatchesProfile();
  for (const kind of savedSignatureKinds) {
    const panel = document.getElementById(kind + '_saved_signature_panel');
    const message = document.getElementById(kind + '_saved_signature_message');
    const preview = document.getElementById(kind + '_saved_signature_preview');
    const image = document.getElementById(kind + '_saved_signature_image');
    const confirm = document.getElementById(kind + '_saved_signature_confirm');
    if (!panel || !message || !preview || !image || !confirm) continue;
    panel.hidden = !employee;
    preview.hidden = !usable;
    confirm.disabled = !usable;
    if (usable) {
      if (image.getAttribute('src') !== mySavedSignature.signature_png) {
        image.src = mySavedSignature.signature_png;
        confirm.checked = false;
      }
      message.textContent = 'Centang persetujuan untuk menggunakan scan ini, atau gunakan TTD manual.';
    } else {
      image.removeAttribute('src');
      confirm.checked = false;
      message.textContent = !navigator.onLine ? 'TTD tersimpan hanya tersedia saat online. Gunakan tanda tangan manual.'
        : savedSignatureState === 'loading' ? 'Memuat TTD dari akun…'
        : savedSignatureState === 'error' ? 'TTD tersimpan belum dapat dimuat. Gunakan manual atau coba muat ulang aplikasi.'
        : mySavedSignature ? 'Profil karyawan belum cocok. Gunakan manual setelah profil terverifikasi.'
        : 'Belum ada scan TTD tersimpan. Gunakan tanda tangan manual.';
    }
    syncSavedSignatureMethod(kind);
  }
}

function clearSavedSignatureSession(state = 'idle') {
  savedSignatureLoadGeneration++;
  mySavedSignature = null;
  savedSignatureState = state;
  renderSavedSignatures();
}

async function loadMySavedSignature() {
  clearSavedSignatureSession('loading');
  if (currentUserRole !== 'karyawan' || !currentAuthUserId || !navigator.onLine) {
    clearSavedSignatureSession('idle');
    return;
  }
  const generation = savedSignatureLoadGeneration;
  const authId = currentAuthUserId;
  try {
    const data = await signatureApi({ action:'get_my_saved_signature' });
    if (generation !== savedSignatureLoadGeneration || authId !== currentAuthUserId || currentUserRole !== 'karyawan' || !navigator.onLine) return;
    mySavedSignature = data.has_signature && typeof data.signature_png === 'string' && data.signature_png.startsWith('data:image/png;base64,') && data.revision ? data : null;
    savedSignatureState = 'ready';
    renderSavedSignatures();
  } catch (_) {
    if (generation === savedSignatureLoadGeneration) clearSavedSignatureSession('error');
  }
}

// Setelah persetujuan, cek lagi versi scan dan identitas di server sebelum
// mengirim snapshot ke mekanisme submit P5M/Checklist yang sudah ada.
async function resolveFormSignature(kind, pad, formData) {
  const consent = document.getElementById(kind + '_saved_signature_confirm');
  if (!consent?.checked) {
    if (pad.isEmpty()) {
      Swal.fire('Tanda tangan diperlukan', 'Centang penggunaan TTD tersimpan atau bubuhkan TTD manual terlebih dahulu.', 'warning');
      return null;
    }
    return pad.toDataURL();
  }
  if (!navigator.onLine || !signatureMatchesProfile() || String(formData.nik || '') !== String(mySavedSignature.nik) || normalizeP5MIdentity(formData.nama) !== normalizeP5MIdentity(mySavedSignature.nama)) {
    clearSavedSignatureSession('error');
    Swal.fire('TTD belum terverifikasi', 'Gunakan TTD manual atau muat ulang aplikasi saat online.', 'warning');
    return null;
  }
  const authId = currentAuthUserId;
  const revision = mySavedSignature.revision;
  try {
    const data = await signatureApi({ action:'use_my_saved_signature', form_type:kind, confirmed:true, revision, nama:formData.nama, nik:formData.nik });
    if (currentAuthUserId !== authId || currentUserRole !== 'karyawan' || !consent.checked || !signatureMatchesProfile() || mySavedSignature.revision !== revision
      || !data.has_signature || data.revision !== revision || String(data.nik || '') !== String(formData.nik)
      || normalizeP5MIdentity(data.nama) !== normalizeP5MIdentity(formData.nama)
      || typeof data.signature_png !== 'string' || !data.signature_png.startsWith('data:image/png;base64,')) {
      throw new Error('TTD atau identitas berubah. Konfirmasi ulang sebelum submit.');
    }
    return data.signature_png;
  } catch (error) {
    await loadMySavedSignature();
    Swal.fire('TTD tersimpan belum bisa digunakan', error.message || 'Gunakan TTD manual atau coba lagi.', 'warning');
    return null;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  savedSignatureKinds.forEach(kind => {
    const confirm = document.getElementById(kind + '_saved_signature_confirm');
    confirm?.addEventListener('change', () => syncSavedSignatureMethod(kind));
    const form = document.getElementById(kind === 'p5m' ? 'formP5M' : 'formChecklist');
    form?.addEventListener('reset', () => {
      if (confirm) confirm.checked = false;
      syncSavedSignatureMethod(kind);
    });
  });
  window.addEventListener('offline', () => clearSavedSignatureSession());
  window.addEventListener('online', () => { if (currentUserRole === 'karyawan') loadMySavedSignature(); });
});

/* Master scan TTD — Admin hanya menerima status akun dan preview file baru. */
document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('formSavedSignatureAdmin');
  if (!form) return;
  const select = document.getElementById('signature_employee');
  const fileInput = document.getElementById('signature_scan_file');
  const preview = document.getElementById('signature_admin_preview');
  const image = document.getElementById('signature_admin_image');
  const save = document.getElementById('signature_admin_save');
  const remove = document.getElementById('signature_admin_remove');
  const refresh = document.getElementById('signature_admin_refresh');
  const status = document.getElementById('signature_employee_status');
  const message = document.getElementById('signature_admin_message');
  const list = document.getElementById('saved_signature_directory');
  const count = document.getElementById('saved_signature_count');
  let rows = [], pendingPng = '', busy = false, loading = false, ready = false, fileGeneration = 0;
  const chosen = () => rows.find(row => row.account_status === 'linked' && row.username === select.value);
  function showMessage(text, error = false) {
    message.textContent = text;
    message.classList.toggle('is-error',error);
  }
  function discardPreview() {
    fileGeneration++;
    pendingPng = '';
    fileInput.value = '';
    image.removeAttribute('src');
    preview.hidden = true;
  }
  function controls() {
    const selected = chosen();
    const enabled = ready && !busy && !loading && currentUserRole === 'admin' && navigator.onLine;
    select.disabled = !enabled;
    fileInput.disabled = !enabled || !selected;
    save.disabled = !enabled || !selected || !pendingPng;
    remove.disabled = !enabled || !selected?.has_signature;
    refresh.disabled = busy || loading;
    status.textContent = selected ? (selected.has_signature ? 'Scan sudah tersimpan. Upload scan baru untuk mengganti.' : 'Belum ada scan TTD.') : 'Pilih akun karyawan yang sudah terverifikasi.';
  }
  function renderDirectory() {
    const prior = select.value;
    const linked = rows.filter(row => row.account_status === 'linked');
    const saved = linked.filter(row => row.has_signature).length;
    select.innerHTML = '<option value="">Pilih akun karyawan…</option>' + linked.map(row => '<option value="' + escapeHtml(row.username) + '">' + escapeHtml(row.nama + ' · ' + row.username + ' · ' + row.nik) + '</option>').join('');
    if (linked.some(row => row.username === prior)) select.value = prior;
    count.textContent = loading ? 'Memuat…' : ready ? saved + ' / ' + linked.length + ' tersimpan' : '—';
    if (!ready) {
      list.innerHTML = '<p class="employee-list-empty">' + (loading ? 'Memuat status akun…' : 'Status scan belum dapat dimuat. Coba Muat ulang.') + '</p>';
    } else {
      list.innerHTML = rows.length ? rows.map(row => {
        const eligible = row.account_status === 'linked';
        const label = !eligible ? (row.account_status === 'ambiguous' ? 'Perlu verifikasi akun' : 'Belum ada akun') : row.has_signature ? 'TTD tersimpan' : 'Belum ada TTD';
        return '<div class="saved-signature-row"><strong>' + escapeHtml(row.nama || '—') + '</strong><span class="saved-signature-account">' + escapeHtml(row.username || row.nik || '—') + '</span><span class="saved-signature-state ' + (eligible && row.has_signature ? 'ready' : '') + '">' + escapeHtml(label) + '</span><button type="button" class="employee-refresh-button" data-select-signature="' + escapeHtml(row.username || '') + '"' + (eligible && !busy ? '' : ' disabled') + '><i class="bi bi-pen"></i> Kelola</button></div>';
      }).join('') : '<p class="employee-list-empty">Belum ada karyawan.</p>';
    }
    controls();
  }
  window.loadAdminSignatureDirectory = async () => {
    if (currentUserRole !== 'admin' || loading) return;
    discardPreview();
    ready = false;
    if (!navigator.onLine) {
      rows = [];
      showMessage('Pengelolaan scan TTD membutuhkan koneksi internet.',true);
      renderDirectory();
      return;
    }
    loading = true;
    renderDirectory();
    try {
      const data = await signatureApi({ action:'admin_list_saved_signatures' });
      if (!Array.isArray(data.employees)) throw new Error('Edge Function belum mendukung daftar TTD.');
      if (currentUserRole !== 'admin') return;
      rows = data.employees;
      ready = true;
      showMessage('');
    } catch (error) {
      rows = [];
      showMessage('Daftar TTD gagal dimuat. Pastikan SQL dan Edge Function terbaru sudah dipasang. ' + error.message,true);
    } finally { loading = false; renderDirectory(); }
  };

  select.addEventListener('change', () => { discardPreview(); controls(); showMessage(''); });
  refresh.addEventListener('click', () => window.loadAdminSignatureDirectory?.());
  list.addEventListener('click', event => {
    const button = event.target.closest('[data-select-signature]');
    if (!button || button.disabled || busy || loading || !ready) return;
    select.value = button.dataset.selectSignature;
    discardPreview();
    controls();
    select.focus();
    form.scrollIntoView({behavior:'smooth',block:'start'});
    showMessage('');
  });

  async function normalizeScan(file) {
    if (!file || !['image/png','image/jpeg'].includes(file.type) || file.size > 8*1024*1024) throw new Error('Pilih gambar PNG/JPG maksimal 8 MB.');
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve,reject) => {
        const instance = new Image();
        instance.onload = () => resolve(instance);
        instance.onerror = () => reject(new Error('File scan tidak bisa dibaca.'));
        instance.src = url;
      });
      if (!img.naturalWidth || !img.naturalHeight) throw new Error('Dimensi gambar tidak valid.');
      let scale = Math.min(1, 1200/img.naturalWidth, 800/img.naturalHeight);
      const canvas = document.createElement('canvas');
      for (let attempt=0; attempt<6; attempt++) {
        canvas.width = Math.max(1, Math.round(img.naturalWidth*scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight*scale));
        const context = canvas.getContext('2d');
        context.fillStyle = '#fff'; context.fillRect(0,0,canvas.width,canvas.height);
        context.drawImage(img,0,0,canvas.width,canvas.height);
        const png = canvas.toDataURL('image/png');
        if (png.length <= 850000 && png.startsWith('data:image/png;base64,')) return png;
        scale *= .75;
      }
      throw new Error('Scan terlalu besar setelah kompresi. Coba file yang lebih kecil.');
    } finally { URL.revokeObjectURL(url); }
  }
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    const target = select.value;
    discardPreview();
    const generation = fileGeneration;
    controls();
    if (!file || !chosen()) return;
    try {
      showMessage('Menyiapkan preview scan…');
      const png = await normalizeScan(file);
      if (generation !== fileGeneration || target !== select.value || !chosen()) return;
      pendingPng = png;
      image.src = png;
      preview.hidden = false;
      showMessage('Periksa preview dan nama pemilik sebelum menyimpan.');
    } catch (error) {
      if (generation === fileGeneration) showMessage(error.message,true);
    } finally { controls(); }
  });
  async function changeSignature(operation) {
    if (busy || loading || !ready || currentUserRole !== 'admin' || !navigator.onLine) return;
    const employee = chosen();
    if (!employee || (operation === 'save' ? !pendingPng : !employee.has_signature)) return;
    const png = pendingPng;
    busy = true;
    controls();
    try {
      const result = await Swal.fire({
        title:operation === 'save' ? 'Simpan scan TTD?' : 'Hapus scan TTD?',
        text:employee.nama + ' · ' + employee.username + ' · NIK ' + employee.nik + (operation === 'save' ? '. Pastikan scan benar milik karyawan ini dan penggunaannya telah disetujui oleh pemilik.' : '. Riwayat formulir yang telah disubmit tidak diubah.'),
        icon:'warning', showCancelButton:true, cancelButtonText:'Batal', confirmButtonText:operation === 'save' ? 'Ya, simpan scan' : 'Ya, hapus scan'
      });
      if (!result.isConfirmed) return;
      const data = await signatureApi({
        action:operation === 'save' ? 'admin_set_saved_signature' : 'admin_remove_saved_signature',
        username:employee.username, nik:String(employee.nik), nama:employee.nama, confirmed:true,
        expected_revision:employee.revision || null, ...(operation === 'save' ? {signature_png:png} : {})
      });
      if (!data.success) throw new Error('Perubahan belum berhasil.');
      discardPreview();
      await window.loadAdminSignatureDirectory();
      showMessage((operation === 'save' ? 'Scan tersimpan untuk ' : 'Scan dihapus untuk ') + employee.nama + '.');
    } catch (error) {
      await window.loadAdminSignatureDirectory();
      showMessage(error.message || 'Perubahan TTD gagal.',true);
    } finally { busy = false; renderDirectory(); }
  }
  form.addEventListener('submit', event => { event.preventDefault(); changeSignature('save'); });
  remove.addEventListener('click', () => changeSignature('remove'));
  window.addEventListener('offline', () => { if (currentUserRole === 'admin') { ready = false; discardPreview(); renderDirectory(); } });
  controls();
});

const STOCK_RESPONSIBLE_USERNAMES = new Set(['berlanoktora', 'warinurkhosin']);
const STOCK_RESPONSIBLE_NAMES = new Set(['berlan oktora e', 'wari nur khosin']);
function isStockInputAllowed() {
  if (currentUserRole === 'admin') return true;
  const username = String(currentUserUsername || '').trim().toLocaleLowerCase('id-ID');
  const name = String(currentUserName || '').trim().toLocaleLowerCase('id-ID').replace(/\s+/g, ' ');
  return STOCK_RESPONSIBLE_USERNAMES.has(username) || STOCK_RESPONSIBLE_NAMES.has(name);
}
function syncStokNamaPengisi() {
  const input = document.getElementById('stok_nama_pengisi');
  if (!input) return;
  input.value = String(currentUserName || currentUserUsername || '').trim();
}

function applyAuthenticatedRole(role, name, authUser = null) {
  currentUserRole = role === 'admin' ? 'admin' : 'karyawan';
  currentUserName = name || '';
  currentUserUsername = authUser?.user_metadata?.username || '';
  currentAuthUserId = authUser?.id || '';
  loadMySavedSignature();
  syncStokNamaPengisi();
  syncLoggedInEmployeeIdentity();
  if (authUser?.user_metadata?.force_password_change === true) {
    window.setTimeout(() => requirePasswordChange(authUser), 450);
  }
  const badge = document.getElementById('current-user-badge');
  const logout = document.getElementById('logout-button');
  const mobileLogoutFooter = document.getElementById('sidebar-mobile-footer');
  const changePasswordButton = document.getElementById('change-password-button');
  if (badge) { badge.textContent = currentUserName || 'Pengguna'; badge.hidden = false; }
  if (logout) logout.hidden = false;
  if (mobileLogoutFooter) mobileLogoutFooter.hidden = false;
  if (changePasswordButton) changePasswordButton.hidden = false;
  document.querySelectorAll('[data-stok-view="input"]').forEach(button => { button.hidden = !isStockInputAllowed(); });
  document.querySelectorAll('[data-stok-view="in"], [data-stok-view="out"]').forEach(button => { button.hidden = currentUserRole !== 'admin'; });
  document.querySelectorAll('[data-admin-only]').forEach(element => {
    element.hidden = currentUserRole !== 'admin';
  });
  const welcome = document.getElementById('welcome-screen');
  if (welcome) {
    welcome.classList.add('welcome-screen-hidden');
    window.setTimeout(() => welcome.remove(), 320);
  }
}

/* Tombol mata: hanya mengubah tampilan password, bukan nilai input. */
function addPasswordVisibilityToggles(root = document) {
  root.querySelectorAll('input[type="password"]').forEach(input => {
    if (input.parentElement.classList.contains('password-toggle-field')) return;

    const field = document.createElement('div');
    field.className = 'password-toggle-field';
    if (input.id === 'required_new_password' || input.id === 'required_confirm_password') {
      field.classList.add('password-toggle-field-compact');
    }
    input.before(field);
    field.append(input);

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'password-visibility-toggle';
    toggle.setAttribute('aria-controls', input.id);
    const icon = document.createElement('i');
    icon.setAttribute('aria-hidden', 'true');
    toggle.append(icon);
    field.append(toggle);

    const fieldLabel = input.labels?.[0]?.textContent.trim().replace(/\s*\*$/, '') || input.placeholder || 'password';
    function setVisible(visible) {
      input.type = visible ? 'text' : 'password';
      icon.className = visible ? 'bi bi-eye-slash' : 'bi bi-eye';
      const label = (visible ? 'Sembunyikan ' : 'Tampilkan ') + fieldLabel.toLowerCase();
      toggle.setAttribute('aria-label', label);
      toggle.title = label;
    }
    toggle.addEventListener('click', () => {
      if (!input.disabled) setVisible(input.type === 'password');
    });
    toggle.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
    });
    input.form?.addEventListener('reset', () => setVisible(false));
    setVisible(false);
  });
}

document.addEventListener('DOMContentLoaded', () => addPasswordVisibilityToggles());

function initializeLoginScreen() {
  const welcome = document.getElementById('welcome-screen');
  const enter = document.getElementById('welcome-enter');
  const picker = document.getElementById('login-role-picker');
  const form = document.getElementById('login-form');
  const back = document.getElementById('login-back');
  const title = document.getElementById('login-role-title');
  const message = document.getElementById('login-message');
  const submit = document.getElementById('login-submit');
  const usernameInput = document.getElementById('login-username');
  const employeeUsernameSelect = document.getElementById('login-employee-username');
  if (!welcome || !enter || !picker || !form) return;

  async function loadEmployeeLoginUsernames() {
    if (!employeeUsernameSelect || employeeUsernameSelect.dataset.loaded === 'true' || !navigator.onLine) return;
    employeeUsernameSelect.innerHTML = '<option value="">Memuat daftar username…</option>';
    try {
      const { data, error } = await _supa.functions.invoke('username-login', { body: { action:'list_employee_usernames' } });
      if (error || !Array.isArray(data?.employees)) throw new Error(data?.error || error?.message || 'Daftar username belum tersedia.');
      employeeUsernameSelect.innerHTML = '<option value="">— Pilih username —</option>' + data.employees.map(employee =>
        `<option value="${escapeHtml(employee.username)}">${escapeHtml(employee.username)}</option>`
      ).join('');
      employeeUsernameSelect.dataset.loaded = 'true';
    } catch (error) {
      employeeUsernameSelect.innerHTML = '<option value="">Daftar gagal dimuat</option>';
      message.style.color = '#b54836';
      message.textContent = 'Daftar username belum bisa dimuat. Pastikan Edge Function username-login terbaru sudah di-deploy dan koneksi aktif.';
    }
  }

  enter.addEventListener('click', () => { enter.hidden = true; picker.hidden = false; });
  document.querySelectorAll('[data-login-role]').forEach(button => button.addEventListener('click', () => {
    const role = button.dataset.loginRole;
    form.dataset.role = role;
    picker.hidden = true;
    form.hidden = false;
    title.textContent = role === 'admin' ? 'Login Admin' : 'Login Karyawan';
    message.textContent = '';
    const isEmployee = role === 'karyawan';
    usernameInput.hidden = isEmployee;
    usernameInput.required = !isEmployee;
    employeeUsernameSelect.hidden = !isEmployee;
    employeeUsernameSelect.required = isEmployee;
    document.querySelector('label[for="login-username"]')?.setAttribute('for', isEmployee ? employeeUsernameSelect.id : usernameInput.id);
    if (isEmployee) {
      loadEmployeeLoginUsernames();
      employeeUsernameSelect.focus();
    } else usernameInput.focus();
  }));
  back?.addEventListener('click', () => {
    const passwordInput = document.getElementById('login-password');
    if (passwordInput.type === 'text') {
      passwordInput.parentElement.querySelector('.password-visibility-toggle')?.click();
    }
    form.hidden = true; picker.hidden = false; message.textContent = '';
  });
  document.getElementById('change-password-button')?.addEventListener('click', async () => {
    if (typeof Swal === 'undefined') return window.alert('Form ganti password belum tersedia. Muat ulang aplikasi saat online.');
    const result = await Swal.fire({
      title:'Ganti Password',
      html:'<input id="change_current_password" class="swal2-input" type="password" autocomplete="current-password" placeholder="Password lama"><input id="change_new_password" class="swal2-input" type="password" autocomplete="new-password" placeholder="Password baru"><input id="change_confirm_password" class="swal2-input" type="password" autocomplete="new-password" placeholder="Ulangi password baru">',
      didOpen:popup => addPasswordVisibilityToggles(popup),
      showCancelButton:true, confirmButtonText:'Simpan Password', cancelButtonText:'Batal', confirmButtonColor:'#c9a457',
      preConfirm:async () => {
        const currentPassword = document.getElementById('change_current_password').value;
        const newPassword = document.getElementById('change_new_password').value;
        const confirmation = document.getElementById('change_confirm_password').value;
        if (!currentPassword) { Swal.showValidationMessage('Isi password lama.'); return false; }
        if (newPassword.length < 10) { Swal.showValidationMessage('Password baru minimal 10 karakter.'); return false; }
        if (newPassword === currentPassword) { Swal.showValidationMessage('Password baru harus berbeda dari password lama.'); return false; }
        if (newPassword !== confirmation) { Swal.showValidationMessage('Konfirmasi password belum sama.'); return false; }
        Swal.showLoading();
        const { data, error } = await _supa.functions.invoke('username-login', {
          body:{ action:'change_password', current_password:currentPassword, new_password:newPassword }
        });
        if (error || !data?.success) {
          let detail = data?.error || error?.message || 'Password gagal diperbarui.';
          try { const body = await error?.context?.json?.(); detail = body?.error || detail; } catch (_) {}
          Swal.showValidationMessage(detail);
          return false;
        }
        return true;
      }
    });
    if (result.isConfirmed) Swal.fire({icon:'success',title:'Password berhasil diganti',text:'Gunakan password baru saat login berikutnya.',confirmButtonColor:'#16845d'});
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!navigator.onLine) { message.textContent = 'Login baru perlu koneksi internet. Jika sudah pernah masuk di perangkat ini, muat ulang untuk memakai sesi tersimpan.'; return; }
    const role = form.dataset.role;
    const username = role === 'karyawan' ? employeeUsernameSelect.value.trim() : usernameInput.value.trim();
    const password = document.getElementById('login-password').value;
    if (!username || !password || !role) {
      message.style.color = '#b54836';
      message.textContent = role === 'karyawan' ? 'Pilih username dan isi password.' : 'Isi username dan password.';
      return;
    }
    submit.disabled = true;
    message.style.color = '#728279';
    message.textContent = 'Memeriksa akun…';
    try {
      const { data, error } = await _supa.functions.invoke('username-login', { body: { username, password, role } });
      if (error || !data?.access_token || !data?.refresh_token) {
        let detail = data?.error || error?.message || 'Username atau password tidak cocok.';
        try { const body = await error?.context?.json?.(); detail = body?.error || detail; } catch (_) {}
        throw new Error(detail);
      }
      const { error:sessionError } = await _supa.auth.setSession({ access_token:data.access_token, refresh_token:data.refresh_token });
      if (sessionError) throw sessionError;
      document.getElementById('login-password').value = '';
      window.location.reload();
    } catch (error) {
      message.style.color = '#b54836';
      message.textContent = /failed to fetch|network|load failed/i.test(error?.message || '')
        ? 'Server login belum terhubung. Cek koneksi dan pemasangan fungsi username-login di Supabase.'
        : error?.message || 'Login gagal. Periksa username dan password.';
    } finally { submit.disabled = false; }
  });

  const signOutAndReload = async () => {
    currentAuthUserId = '';
    clearSavedSignatureSession();
    await _supa.auth.signOut();
    window.location.reload();
  };
  document.getElementById('logout-button')?.addEventListener('click', signOutAndReload);
  document.getElementById('mobile-logout-button')?.addEventListener('click', signOutAndReload);
  _supa.auth.onAuthStateChange?.((event, session) => {
    if (event === 'SIGNED_OUT' || (currentAuthUserId && session?.user?.id && session.user.id !== currentAuthUserId)) {
      currentAuthUserId = '';
      clearSavedSignatureSession();
    }
  });
  _supa.auth.getSession().then(({ data }) => {
    const user = data?.session?.user;
    if (user) applyAuthenticatedRole(user.app_metadata?.role, user.user_metadata?.name || user.user_metadata?.username, user);
  });
}

document.addEventListener('DOMContentLoaded', initializeLoginScreen);

document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('formTambahKaryawan');
  if (!form) return;
  const message = document.getElementById('employee_form_message');
  const submit = document.getElementById('employee_submit');
  const list = document.getElementById('employee_admin_list');
  let accountStatus = 'idle';
  let accountStatusMessage = '';
  let adminMasterEmployees = [];
  let accountLoadPromise = null;
  let deletingEmployee = false;

  const renderEmployeeList = () => {
    const count = document.getElementById('employee_count_badge');
    if (!list || !count) return;
    const verified = accountStatus === 'ready';
    const source = verified ? adminMasterEmployees : masterKaryawan;
    const employees = Array.isArray(source) ? [...source].sort((a,b) => (a.nama || '').localeCompare(b.nama || '', 'id')) : [];
    count.textContent = `${employees.length} karyawan`;
    const statusText = accountStatus === 'loading' ? 'Memuat status akun…'
      : accountStatus === 'error' || accountStatus === 'offline' ? 'Status akun belum terverifikasi'
      : 'Status akun belum dimuat';
    const notice = !verified ? `<div class="employee-list-notice" role="status"><span>${escapeHtml(accountStatusMessage || statusText)}</span><button type="button" class="employee-refresh-button" data-refresh-employee ${accountStatus === 'loading' ? 'disabled' : ''}><i class="bi bi-arrow-clockwise" aria-hidden="true"></i> Muat ulang</button></div>` : '';
    if (!employees.length) {
      list.innerHTML = notice + '<p class="employee-list-empty">Belum ada data karyawan yang dimuat.</p>';
      return;
    }
    list.innerHTML = notice + employees.map((employee, index) => {
      const username = verified ? String(employee.username || '') : '';
      const ambiguous = verified && employee.account_status === 'ambiguous';
      const status = !verified ? statusText : ambiguous ? 'Perlu verifikasi akun' : username || 'Belum ada akun';
      const canDelete = verified && !ambiguous && !deletingEmployee && currentUserRole === 'admin' && navigator.onLine && String(employee.nik || '').trim();
      return `<div class="employee-list-row">
        <span class="employee-list-index">${String(index + 1).padStart(2, '0')}</span>
        <strong>${escapeHtml(employee.nama || '—')}</strong>
        <span>${escapeHtml(employee.nik || '—')}</span>
        <span>${escapeHtml(employee.jabatan || '—')}</span>
        <span class="employee-list-username">${escapeHtml(status)}</span>
        <button type="button" class="employee-delete-button" data-delete-employee data-username="${escapeHtml(username)}" data-nik="${escapeHtml(employee.nik || '')}" data-name="${escapeHtml(employee.nama || '')}" ${canDelete ? '' : 'disabled'} aria-label="Hapus karyawan ${escapeHtml(employee.nama || '')}"><i class="bi bi-trash3" aria-hidden="true"></i> Hapus</button>
      </div>`;
    }).join('');
  };
  window.renderAdminEmployeeList = renderEmployeeList;
  window.addEventListener('offline', () => {
    if (currentUserRole !== 'admin') return;
    accountStatus = 'offline';
    accountStatusMessage = 'Tidak ada koneksi internet. Status akun dan penghapusan perlu koneksi.';
    renderEmployeeList();
  });
  window.addEventListener('online', () => {
    if (document.getElementById('employees')?.classList.contains('active')) window.loadAdminEmployees?.();
  });

  window.loadAdminEmployees = () => {
    if (currentUserRole !== 'admin') return Promise.resolve(false);
    if (accountLoadPromise) return accountLoadPromise;
    if (!navigator.onLine) {
      accountStatus = 'offline';
      accountStatusMessage = 'Tidak ada koneksi internet. Status akun dan penghapusan perlu koneksi.';
      renderEmployeeList();
      return Promise.resolve(false);
    }
    accountStatus = 'loading';
    accountStatusMessage = 'Memuat daftar karyawan dan status akun dari server…';
    renderEmployeeList();
    accountLoadPromise = (async () => {
      try {
        const { data, error } = await _supa.functions.invoke('username-login', { body:{ action:'admin_list_employees' } });
        if (error || !Array.isArray(data?.master_employees)) {
          let detail = data?.error || error?.message || 'Edge Function belum mendukung daftar akun terbaru.';
          try { const body = await error?.context?.json?.(); detail = body?.error || detail; } catch (_) {}
          throw new Error(detail);
        }
        adminMasterEmployees = data.master_employees;
        accountStatus = 'ready';
        accountStatusMessage = '';
        renderEmployeeList();
        return true;
      } catch (error) {
        accountStatus = 'error';
        accountStatusMessage = 'Status akun gagal dimuat. Pastikan Edge Function username-login terbaru sudah di-deploy. ' + (error?.message || '');
        renderEmployeeList();
        return false;
      } finally {
        accountLoadPromise = null;
      }
    })();
    return accountLoadPromise;
  };

  list?.addEventListener('click', async event => {
    if (event.target.closest('[data-refresh-employee]')) {
      await window.loadAdminEmployees?.();
      return;
    }
    const button = event.target.closest('[data-delete-employee]');
    if (!button || button.disabled || deletingEmployee) return;
    if (currentUserRole !== 'admin' || !navigator.onLine || accountStatus !== 'ready') {
      message.textContent = 'Penghapusan perlu login Admin, koneksi internet, dan status akun terverifikasi.';
      message.classList.add('is-error');
      return;
    }
    const { username, nik, name } = button.dataset;
    deletingEmployee = true;
    renderEmployeeList();
    try {
      const confirm = await Swal.fire({
        title:'Hapus karyawan?',
        html:username
          ? `Data master <b>${escapeHtml(name)}</b> (NIK: ${escapeHtml(nik)}) dan akses login <b>${escapeHtml(username)}</b> akan dihapus. Data riwayat operasional tidak dihapus oleh aplikasi.`
          : `Data master <b>${escapeHtml(name)}</b> (NIK: ${escapeHtml(nik)}) akan dihapus. Tidak ada akun login yang terhubung. Data riwayat operasional tidak dihapus oleh aplikasi.`,
        icon:'warning', showCancelButton:true, confirmButtonText:'Ya, hapus karyawan', cancelButtonText:'Batal', confirmButtonColor:'#b54836'
      });
      if (!confirm.isConfirmed) return;
      message.classList.remove('is-error');
      message.textContent = `Menghapus ${name}…`;
      const { data, error } = await _supa.functions.invoke('username-login', {
        body:{ action:'admin_delete_employee', username, nik, nama:name }
      });
      if (error || !data?.success) {
        let detail = data?.error || error?.message || 'Penghapusan karyawan gagal.';
        try { const body = await error?.context?.json?.(); detail = body?.error || detail; } catch (_) {}
        throw new Error(detail);
      }
      masterKaryawan = masterKaryawan.filter(employee => String(employee.nik || '') !== String(nik));
      adminMasterEmployees = adminMasterEmployees.filter(employee => String(employee.nik || '') !== String(nik));
      try { localStorage.setItem('ptgam_offline_masters', JSON.stringify({ karyawan:masterKaryawan, tools:masterTools || [] })); } catch (_) {}
      initMasterData({ karyawan:masterKaryawan, tools:masterTools || [] });
      await window.loadAdminEmployees?.();
      message.textContent = `${name}${username ? ' dan akses login ' + username : ''} berhasil dihapus.`;
      window.loadAdminResetEmployees?.();
      await Swal.fire({icon:'success',title:'Karyawan berhasil dihapus',text:name,confirmButtonColor:'#16845d'});
    } catch (error) {
      const detail = error?.message || 'Penghapusan gagal. Periksa koneksi dan fungsi username-login.';
      message.textContent = detail;
      message.classList.add('is-error');
      await window.loadAdminEmployees?.();
      await Swal.fire({icon:'error',title:'Penghapusan belum berhasil',text:detail});
    } finally {
      deletingEmployee = false;
      renderEmployeeList();
    }
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (currentUserRole !== 'admin') {
      message.textContent = 'Akses admin diperlukan untuk menambahkan karyawan.';
      message.classList.add('is-error');
      return;
    }
    if (!navigator.onLine) {
      message.textContent = 'Penambahan karyawan perlu koneksi internet. Sambungkan jaringan lalu coba lagi.';
      message.classList.add('is-error');
      return;
    }
    const nama = document.getElementById('employee_nama').value.trim().replace(/\s+/g, ' ');
    const nik = document.getElementById('employee_nik').value.trim();
    const jabatan = document.getElementById('employee_jabatan').value.trim().replace(/\s+/g, ' ');
    const username = document.getElementById('employee_username').value.trim();
    const temporaryPassword = document.getElementById('employee_temp_password').value;
    if (!nama || !nik || !jabatan || !username || !temporaryPassword) return;
    if (!/^[A-Za-z0-9]{2,80}$/.test(username)) {
      message.textContent = 'Username harus 2–80 karakter dan hanya boleh berisi huruf atau angka.';
      message.classList.add('is-error');
      return;
    }
    if (temporaryPassword.length < 10) {
      message.textContent = 'Password sementara minimal 10 karakter.';
      message.classList.add('is-error');
      return;
    }
    submit.disabled = true;
    message.classList.remove('is-error');
    message.textContent = 'Membuat data karyawan dan akun login…';
    try {
      const { data, error } = await _supa.functions.invoke('username-login', {
        body:{ action:'admin_create_employee', nama, nik, jabatan, username, temporary_password:temporaryPassword }
      });
      if (error || !data?.employee) {
        let detail = data?.error || error?.message || 'Pembuatan akun karyawan gagal.';
        try { const body = await error?.context?.json?.(); detail = body?.error || detail; } catch (_) {}
        throw new Error(detail);
      }
      const employee = data.employee;
      masterKaryawan = [...(masterKaryawan || []), { nama:employee.nama, nik:employee.nik, jabatan:employee.jabatan }];
      try { localStorage.setItem('ptgam_offline_masters', JSON.stringify({ karyawan:masterKaryawan, tools:masterTools || [] })); } catch (_) {}
      initMasterData({ karyawan:masterKaryawan, tools:masterTools || [] });
      form.reset();
      await window.loadAdminEmployees?.();
      renderEmployeeList();
      message.textContent = `${employee.nama} dan akun ${employee.username} berhasil dibuat. Password sementara wajib diganti saat login pertama.`;
      message.classList.remove('is-error');
    } catch (error) {
      console.error('Gagal menambahkan karyawan:', error);
      const raw = error?.message || '';
      message.textContent = /NIK_DUPLICATE/i.test(raw)
        ? 'NIK tersebut sudah terdaftar di master karyawan.'
        : /USERNAME_DUPLICATE|already registered|already been registered/i.test(raw)
          ? 'Username tersebut sudah dipakai. Pilih username lain.'
        : /ADMIN_ONLY/i.test(raw)
          ? 'Sesi Admin tidak terdeteksi. Keluar lalu masuk kembali sebagai Admin.'
          : raw || 'Gagal membuat karyawan dan akun. Periksa koneksi dan Edge Function username-login.';
      message.classList.add('is-error');
    } finally { submit.disabled = false; }
  });
});

document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('formAdminResetPassword');
  if (!form) return;
  const select = document.getElementById('reset_employee_username');
  const button = document.getElementById('reset_employee_submit');
  const message = document.getElementById('reset_password_message');
  const resultBox = document.getElementById('reset_password_result');
  const passwordValue = document.getElementById('reset_password_value');

  window.loadAdminResetEmployees = async () => {
    if (currentUserRole !== 'admin') return;
    if (!navigator.onLine) {
      select.innerHTML = '<option value="">Perlu koneksi internet</option>';
      return;
    }
    select.innerHTML = '<option value="">Memuat daftar karyawan…</option>';
    const { data, error } = await _supa.functions.invoke('username-login', { body: { action:'admin_list_employees' } });
    if (error || !Array.isArray(data?.employees)) {
      select.innerHTML = '<option value="">Gagal memuat daftar</option>';
      message.textContent = data?.error || error?.message || 'Fungsi username-login belum diperbarui. Deploy file Edge Function dari ZIP update.';
      message.classList.add('is-error');
      return;
    }
    select.innerHTML = '<option value="">— Pilih karyawan —</option>' + data.employees.map(employee =>
      `<option value="${escapeHtml(employee.username)}">${escapeHtml(employee.nama)} · ${escapeHtml(employee.username)}</option>`
    ).join('');
    message.textContent = '';
    message.classList.remove('is-error');
  };

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (currentUserRole !== 'admin') return;
    if (!navigator.onLine) {
      message.textContent = 'Reset password perlu koneksi internet.';
      message.classList.add('is-error');
      return;
    }
    const username = select.value;
    if (!username) return;
    const confirmation = await Swal.fire({
      title:'Buat password sementara?',
      text:'Password baru akan langsung mengganti password lama. Pastikan karyawan dapat menerima password ini secara pribadi.',
      icon:'warning', showCancelButton:true, confirmButtonText:'Ya, buat password', cancelButtonText:'Batal'
    });
    if (!confirmation.isConfirmed) return;
    button.disabled = true;
    resultBox.hidden = true;
    message.textContent = 'Membuat password sementara…';
    message.classList.remove('is-error');
    try {
      const { data, error } = await _supa.functions.invoke('username-login', {
        body: { action:'admin_reset_employee_password', username }
      });
      if (error || !data?.temporary_password) {
        let detail = data?.error || error?.message || 'Reset password gagal.';
        try { const body = await error?.context?.json?.(); detail = body?.error || detail; } catch (_) {}
        throw new Error(detail);
      }
      passwordValue.textContent = data.temporary_password;
      resultBox.hidden = false;
      message.textContent = `Password sementara untuk ${data.nama} berhasil dibuat. Berikan secara pribadi.`;
      message.classList.remove('is-error');
    } catch (error) {
      message.textContent = /ADMIN_ONLY/i.test(error?.message || '')
        ? 'Sesi Admin tidak terdeteksi. Keluar lalu masuk kembali sebagai Admin.'
        : error?.message || 'Reset gagal. Pastikan fungsi username-login versi terbaru sudah di-deploy.';
      message.classList.add('is-error');
    } finally { button.disabled = false; }
  });
  document.getElementById('copy_reset_password')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(passwordValue.textContent || '');
      Swal.fire({toast:true,position:'top-end',icon:'success',title:'Password disalin',showConfirmButton:false,timer:1600});
    } catch (_) { Swal.fire('Tidak bisa menyalin','Pilih lalu salin password secara manual.','info'); }
  });
});

async function requirePasswordChange(authUser) {
  if (!authUser || authUser.user_metadata?.force_password_change !== true) return;
  const result = await Swal.fire({
    title:'Ganti password sementara',
    html:'<p class="password-change-copy">Admin memberi lo password sementara. Buat password pribadi sekarang sebelum memakai aplikasi.</p><input id="required_new_password" class="swal2-input" type="password" autocomplete="new-password" placeholder="Password baru"><input id="required_confirm_password" class="swal2-input" type="password" autocomplete="new-password" placeholder="Ulangi password baru">',
    didOpen:popup => addPasswordVisibilityToggles(popup),
    confirmButtonText:'Simpan password baru', allowOutsideClick:false, allowEscapeKey:false, showCancelButton:false,
    preConfirm:async () => {
      const password = document.getElementById('required_new_password').value;
      const confirmation = document.getElementById('required_confirm_password').value;
      if (password.length < 10) { Swal.showValidationMessage('Gunakan minimal 10 karakter.'); return false; }
      if (password !== confirmation) { Swal.showValidationMessage('Konfirmasi password belum sama.'); return false; }
      const nextMetadata = { ...(authUser.user_metadata || {}), force_password_change:false };
      const { error } = await _supa.auth.updateUser({ password, data:nextMetadata });
      if (error) { Swal.showValidationMessage(error.message || 'Password gagal diperbarui.'); return false; }
      return true;
    }
  });
  if (result.isConfirmed) window.location.reload();
}

/* Outbox lokal: formulir tetap bisa disimpan saat jaringan terputus. */
const OFFLINE_DB_NAME = 'ptgam-oms-offline';
const OFFLINE_DB_VERSION = 1;
let offlineSyncRunning = false;

function openOfflineDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('Penyimpanan offline tidak didukung browser ini.'));
    const request = indexedDB.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('cache')) db.createObjectStore('cache', { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Gagal membuka penyimpanan offline.'));
  });
}

async function offlineStore(storeName, operation, value) {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, operation === 'getAll' || operation === 'get' ? 'readonly' : 'readwrite');
    const store = tx.objectStore(storeName);
    const request = operation === 'getAll' ? store.getAll()
      : operation === 'get' ? store.get(value)
      : operation === 'delete' ? store.delete(value)
      : store.put(value);
    let result;
    request.onsuccess = () => { result = request.result; };
    request.onerror = () => { db.close(); reject(request.error || new Error('Gagal mengakses antrean offline.')); };
    tx.oncomplete = () => { db.close(); resolve(result); };
    tx.onerror = tx.onabort = () => { db.close(); reject(tx.error || new Error('Gagal menyimpan antrean offline.')); };
  });
}

function newOfflineId() {
  return window.crypto?.randomUUID?.() || `offline-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function insertOfflineAware(tableName, payload) {
  const { error } = await _supa.from(tableName).insert(payload);
  if (!error) return;
  if (error.code === '23505' && payload.offline_id) {
    const { data, error:lookupError } = await _supa.from(tableName).select('offline_id').eq('offline_id', payload.offline_id).maybeSingle();
    if (!lookupError && data) return; // Sudah tersimpan dari percobaan sinkronisasi sebelumnya.
  }
  throw error;
}

async function queuePendingSubmission(type, payload, offlineId = payload?.offlineId || newOfflineId()) {
  const existing = await offlineStore('outbox', 'get', offlineId);
  if (!existing) await offlineStore('outbox', 'put', { id: offlineId, type, payload, status: 'pending', createdAt: new Date().toISOString(), error: '' });
  await refreshOfflineStatus();
  notifyPendingSubmission();
  return offlineId;
}

function notifyPendingSubmission() {
  if (typeof Swal === 'undefined') return;
  Swal.fire({ toast:true, position:'top-end', icon:'warning', title:'Data menunggu jaringan', text:'Data sudah disimpan di perangkat dan akan dikirim otomatis saat online.', showConfirmButton:false, timer:4800, timerProgressBar:true });
}

function isNetworkFailure(error) {
  const message = String(error?.message || error || '').toLowerCase();
  return !navigator.onLine || /failed to fetch|networkerror|network request failed|load failed|fetch error|connection|offline|timed out/.test(message);
}

async function filesToOfflineData(files) {
  return Promise.all(Array.from(files || []).map(file => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name:file.name, type:file.type || 'image/jpeg', dataUrl:String(reader.result) });
    reader.onerror = () => reject(new Error(`Foto ${file.name} gagal disiapkan untuk offline.`));
    reader.readAsDataURL(file);
  })));
}

function dataUrlToBlob(dataUrl) {
  const [header, data] = String(dataUrl).split(',');
  const mime = header.match(/data:([^;]+)/)?.[1] || 'application/octet-stream';
  const binary = atob(data || '');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type:mime });
}

function invokeBackendSubmit(method, payload) {
  return new Promise((resolve, reject) => {
    try { window.appBackend.run.withSuccessHandler(resolve).withFailureHandler(reject)[method](payload); }
    catch (error) { reject(error); }
  });
}

async function syncOfflineRecord(record) {
  const payload = { ...record.payload, offlineId:record.id };
  if (record.type === 'p5m') {
    const photos = payload.offlinePhotos || [];
    if (photos.length) {
      payload.fotoUrls = [];
      for (let i = 0; i < photos.length; i++) {
        const photo = photos[i];
        const ext = (photo.name.split('.').pop() || 'jpg').replace(/[^a-z0-9]/gi, '').toLowerCase();
        const path = `offline_${record.id}_${i}.${ext}`;
        const { error } = await _supa.storage.from('signatures').upload(path, dataUrlToBlob(photo.dataUrl), { contentType:photo.type, upsert:true });
        if (error) throw error;
        const { data } = _supa.storage.from('signatures').getPublicUrl(path);
        if (!data?.publicUrl) throw new Error('URL foto offline gagal dibuat.');
        payload.fotoUrls.push(data.publicUrl);
      }
    }
    delete payload.offlinePhotos;
    await invokeBackendSubmit('submitP5M', payload);
  } else if (record.type === 'checklist') {
    await invokeBackendSubmit('submitChecklist', payload);
  } else if (record.type === 'stok') {
    const { data:alreadySaved, error:lookupError } = await _supa.from('data_stok_gudang')
      .select('offline_id').eq('offline_id', record.id).maybeSingle();
    if (lookupError) throw lookupError;
    if (alreadySaved) return;
    if (payload.jenis === 'Keluar') {
      const { data:history, error:historyError } = await _supa.from('data_stok_gudang')
        .select('nama_barang, satuan, jenis_transaksi, jumlah, keterangan').lte('tanggal', payload.tanggal);
      if (historyError) throw historyError;
      let masterOpening = 0;
      try {
        const masters = JSON.parse(localStorage.getItem('ptgam_offline_stok_masters') || '[]');
        const selected = masters.find(item => String(item.nama).toLocaleLowerCase('id-ID') === String(payload.namaBarang).toLocaleLowerCase('id-ID'));
        if (selected?.hasStokAwal) masterOpening = Number(selected.stokAwal) || 0;
      } catch (_) {}
      const target = `${String(payload.namaBarang).toLocaleLowerCase('id-ID')}|${String(payload.satuan).toLocaleLowerCase('id-ID')}`;
      const ledger = (history || []).reduce((balance, row) => {
        const key = `${String(row.nama_barang || '').trim().toLocaleLowerCase('id-ID')}|${String(row.satuan || '').trim().toLocaleLowerCase('id-ID')}`;
        if (key !== target) return balance;
        if (masterOpening > 0 && String(row.keterangan || '').trim().toLocaleLowerCase('id-ID').startsWith('stok awal')) return balance;
        return balance + (String(row.jenis_transaksi).toLowerCase() === 'masuk' ? Number(row.jumlah) : -Number(row.jumlah));
      }, 0);
      if (masterOpening + ledger < Number(payload.jumlah)) throw new Error(`Stok tidak cukup untuk mengirim transaksi keluar ${payload.namaBarang}. Periksa saldo, transaksi tetap menunggu.`);
    }
    await insertOfflineAware('data_stok_gudang', {
      offline_id:record.id, tanggal:payload.tanggal, kode_barang:payload.kodeBarang,
      nama_barang:payload.namaBarang, jenis_transaksi:payload.jenis, jumlah:payload.jumlah,
      satuan:payload.satuan, nama_pengisi:payload.namaPengisi, keterangan:payload.keterangan || null
    });
  }
}

async function refreshOfflineStatus() {
  const button = document.getElementById('offline_sync_status');
  const label = document.getElementById('offline_sync_label');
  if (!button || !label) return;
  let queue = [];
  try { queue = await offlineStore('outbox', 'getAll'); } catch (_) {}
  const pending = queue.length;
  const offline = !navigator.onLine;
  button.dataset.state = offline ? 'offline' : pending ? 'pending' : offlineSyncRunning ? 'syncing' : 'online';
  button.innerHTML = offline
    ? `<i class="${pending ? 'bi bi-clock-fill' : 'bi bi-cloud-slash-fill'}" aria-hidden="true"></i><span id="offline_sync_label">${pending ? `Offline · ${pending}` : 'Offline'}</span>`
    : pending
      ? `<i class="bi bi-clock-fill" aria-hidden="true"></i><span id="offline_sync_label">${pending} pending</span>`
      : offlineSyncRunning
        ? '<i class="bi bi-arrow-repeat" aria-hidden="true"></i><span id="offline_sync_label">Menyinkronkan</span>'
        : '<i class="bi bi-cloud-check" aria-hidden="true"></i><span id="offline_sync_label">Online</span>';
  const latestError = queue.find(item => item.error)?.error;
  button.title = pending ? `${pending} data menunggu sinkronisasi${latestError ? ` — ${latestError}` : ''}` : offline ? 'Tidak ada jaringan. Data baru akan antre di perangkat.' : 'Semua data sudah tersinkron.';
}

async function syncOfflineQueue() {
  if (offlineSyncRunning || !navigator.onLine) return;
  let queue;
  try { queue = await offlineStore('outbox', 'getAll'); } catch (_) { return; }
  if (!queue.length) { await refreshOfflineStatus(); return; }
  offlineSyncRunning = true;
  await refreshOfflineStatus();
  for (const record of queue.sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    try {
      await syncOfflineRecord(record);
      await offlineStore('outbox', 'delete', record.id);
    } catch (error) {
      const updated = { ...record, status:'pending', error:String(error?.message || error) };
      await offlineStore('outbox', 'put', updated).catch(() => {});
      console.warn(`Sinkronisasi ${record.type} tertunda:`, error);
      if (isNetworkFailure(error)) break;
    }
    await refreshOfflineStatus();
  }
  offlineSyncRunning = false;
  await refreshOfflineStatus();
  const remaining = await offlineStore('outbox', 'getAll').catch(() => []);
  if (!remaining.length && queue.length && typeof Swal !== 'undefined') {
    Swal.fire({ toast:true, position:'top-end', icon:'success', title:'Sinkronisasi selesai', text:`${queue.length} data berhasil dikirim.`, showConfirmButton:false, timer:3500 });
  }
}

window.addEventListener('online', () => { refreshOfflineStatus(); syncOfflineQueue(); });
window.addEventListener('offline', () => {
  refreshOfflineStatus();
  if (typeof Swal !== 'undefined') Swal.fire({ toast:true, position:'top-end', icon:'warning', title:'Mode offline', text:'Data formulir akan disimpan di perangkat dan menunggu koneksi.', showConfirmButton:false, timer:4500 });
});
document.addEventListener('DOMContentLoaded', () => {
  refreshOfflineStatus();
  document.getElementById('offline_sync_status')?.addEventListener('click', async () => {
    const queue = await offlineStore('outbox', 'getAll').catch(() => []);
    if (!navigator.onLine) return Swal.fire('Mode offline', `${queue.length} data menunggu koneksi. Data tersimpan di perangkat ini.`, 'warning');
    if (queue.length) {
      const itemWithError = queue.find(item => item.error);
      if (itemWithError) Swal.fire('Data masih tertunda', itemWithError.error, 'warning');
      syncOfflineQueue();
    }
    else Swal.fire({ toast:true, position:'top-end', icon:'success', title:'Semua data sudah tersinkron', showConfirmButton:false, timer:2500 });
  });
  syncOfflineQueue();
});
window.addEventListener('focus', syncOfflineQueue);
window.setInterval(() => { if (navigator.onLine) syncOfflineQueue(); }, 30000);

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[ch]);

const PTGAM_LOGO_DATA_URL = 'data:image/png;base64,' +
    [
      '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',
      'hfHxcRsBXwxRcC6b48dv+Qh7ju1kx94H8YOEkIGIQ5AZX3gZ/0iE3Rr1nahAOCZtXS17nDxUIvCy9C3O0NzfxLB4nnuO/jkd2TkM5JfbKPhiYwcB1aDMoeJB',
      'alQhMHrFS5qXclnXKn5y40e5fcntNKebY+K7kNGfWGTDr7FlcCuf3/Zn/MeBryFSaVyRTqRpTz8uoyldZn3Plbxv9QdozbacMVV4MUIpRbFQNLKI1SrpU2nK',
      '5UoDCQkh6O3tRWvN1JRxQyqVSnT3dNMWOiAlo59qtcr05BRKKQJlzNojhyUhBOPj4zz26KOMjY3iOi7VWo329nbmzJlzYbeG1mTSaXp7ewHN5JQZZ9q16zn2',
      '7dvL3LnzTBlKCGrVGoVCgUD5VKtlyqXSeb9Pb08vKy9byfceeohq6FdcKIxx//33s3z5ctZvWB8LUHiez+TkJKViCT/wmJg41dBMFjW2NYdNWNNTkyAlnufR',
      '1tZGW1tbA2EppZiammJichLf85iensLzvVmJUQhBJpPhqmuuYXR0lIcfepjh4RPUalUc1yGVSpFOpxuUOj3Po1qt4DiSRUsWccvNt3L5FZfjurNLeoJxjpqa',
      'nmZqagrXdZmcnKRaqZ1z86S1mS+++Y03sWf3brZs2UJT0ESt5rF3717uv+8+3vnOd9LS2npJRMHua3XNlUKyduE6fvYtn+C/Txzn0PHn6MyLsOxbn/ltaK9s',
      'mDLQsWVWQxpSCBxHE9R8RgZLlIs1eqeb6FiY5gX9CA8c+wJvXfxx2lJ9loQvNqLQCs/3QEGzaOa6OdfzsY0f46YlN9Kb64274y/0M4vujWKtxLee/7/8yWOf',
      '5/HxHTiZHELLhJyioF4dru8FlarhCpebFtzILYtuih9xqdw56VSa/v5++vp6KRZLdHR1nh7RAm3t7fT3D9DZfZiW5mZaWltYs2YNLbM06mSyGTp7uowSE5rW',
      'thazoIcolkpMTE7S3d1DynXxVcDiJUvo6Op6Uecwd+4cVq5axeDhw6RSacqVMhMTk0brOZdDa2jK5ejq6kKjKJdL9Pb1nr3LN0GCHR0d3HrrrQwdO8b42BjZ',
      'bBNtHe1MF6Z5fNvjrF6zOm6cchyH1tZWOjs7CVRAW1vHrMpZc+fOZfnK5UxOTBpt5JTLsqXLyOfzDZsZKaV5va5OfM+jf2CA9rb2sxJUa0sLP/Se97Bs6XIe',
      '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',
    ].join('');

/* ==========================================
   BACKEND SUPABASE — aplikasi statis
   ========================================== */
(function () {
  function createRunner() {
    let _success = null;
    let _failure  = null;

    const runner = {
      withSuccessHandler(fn) { _success = fn; return runner; },
      withFailureHandler(fn) { _failure  = fn; return runner; },

      // Ambil data karyawan & tools dari Supabase
      async getMasterData() {
        try {
          const [karyawanRes, toolsRes] = await Promise.all([
            _supa.from('master_karyawan').select('nama, nik, jabatan').order('nama'),
            _supa.from('daftar_tools').select('nama_tool').order('id')
          ]);
          if (karyawanRes.error) throw new Error(karyawanRes.error.message);
          if (toolsRes.error)   throw new Error(toolsRes.error.message);

          const data = {
            karyawan: karyawanRes.data,
            tools:    toolsRes.data.map(t => t.nama_tool)
          };
          try { localStorage.setItem('ptgam_offline_masters', JSON.stringify(data)); } catch (_) {}
          if (_success) _success(data);
        } catch (e) {
          try {
            const cached = JSON.parse(localStorage.getItem('ptgam_offline_masters') || 'null');
            if (cached && Array.isArray(cached.karyawan) && Array.isArray(cached.tools)) {
              if (_success) _success(cached);
              return;
            }
          } catch (_) {}
          if (_failure) _failure(e.message);
        }
      },

      // Simpan data P5M ke Supabase
      async submitP5M(formData) {
        try {
          // Simpan signature sebagai base64 langsung ke DB (bypass CORS di PDF)
          // Tidak perlu upload ke Storage — data: URL langsung digunakan di PDF & preview
          const signatureBase64 = (formData.signature && formData.signature.startsWith('data:'))
            ? formData.signature
            : null;

          // foto_urls sudah di-upload dari form, tinggal simpan array URL-nya
          const fotoUrlsJson = formData.fotoUrls && formData.fotoUrls.length > 0
            ? JSON.stringify(formData.fotoUrls)
            : null;

          await insertOfflineAware('data_p5m', {
            offline_id:         formData.offlineId || newOfflineId(),
            tanggal:           formData.tanggal,
            nama:              formData.nama,
            nik:               formData.nik,
            jabatan:           formData.jabatan,
            materi:            formData.materi,
            jam_tidur:         parseFloat(formData.jamTidur) || null,
            status_kesehatan:  formData.statusKesehatan,
            konsumsi_obat:     formData.isKonsumsiObat,
            rincian_obat:      formData.rincianObat,
            tindakan_pengawas: formData.tindakanPengawas,
            catatan:           formData.catatan,
            signature_url:     signatureBase64,
            foto_urls:         fotoUrlsJson
          });
          if (_success) _success({ status: 'success', message: 'Data P5M berhasil disimpan!' });
        } catch (e) {
          if (_failure) _failure(e.message);
        }
      },

      // Simpan data Checklist ke Supabase
      async submitChecklist(formData) {
        try {
          // Simpan TTD sebagai data URL seperti P5M agar selalu ikut tersimpan
          // dan dapat dimasukkan ke PDF tanpa bergantung pada izin Storage.
          if (!formData.signature || !formData.signature.startsWith('data:image/')) {
            throw new Error('TTD pemeriksa kosong atau formatnya tidak valid.');
          }

          await insertOfflineAware('data_checklist', {
            offline_id:   formData.offlineId || newOfflineId(),
            tanggal:      formData.tanggal,
            area:         formData.area,
            nama:         formData.nama,
            nik:          formData.nik,
            jabatan:      formData.jabatan,
            tools_status: formData.toolsStatus,
            catatan:      formData.catatan,
            signature_url: formData.signature
          });
          if (_success) _success({ status: 'success', message: 'Data Checklist berhasil disimpan!' });
        } catch (e) {
          if (_failure) _failure(e.message);
        }
      },
    };
    return runner;
  }

  window.appBackend = { get run() { return createRunner(); } };
})();

/* ==========================================
   LOGIKA APLIKASI
   ========================================== */
  let masterKaryawan = [];
  let masterTools = [];
  let sigPadP5M, sigPadChk;

  // ---- Utilitas: tanggal lokal (bukan UTC) ----
  function getLocalDateStr() {
    // Gunakan tanggal WITA (UTC+8), bukan tanggal UTC perangkat.
    return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }

  function updateFullDateLabel(inputId, labelId) {
    const input = document.getElementById(inputId);
    const label = document.getElementById(labelId);
    if (!input || !label) return;
    if (!input.value) {
      label.textContent = '';
      label.classList.remove('is-visible');
      return;
    }
    const [year, month, day] = input.value.split('-').map(Number);
    const selectedDate = new Date(Date.UTC(year, month - 1, day, 4)); // siang WITA
    const fullDate = new Intl.DateTimeFormat('id-ID', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Makassar'
    }).format(selectedDate);
    label.textContent = fullDate;
  }

  function updateP5MFullDateLabel() {
    updateFullDateLabel('p5m_tanggal', 'p5m_tanggal_lengkap');
  }

  function updateChecklistFullDateLabel() {
    updateFullDateLabel('chk_tanggal', 'chk_tanggal_lengkap');
  }

  const reportCalendarMonths = new Map();

  function formatRangeDate(value) {
    if (!value) return '';
    const [year, month, day] = value.split('-').map(Number);
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC'
    }).format(new Date(Date.UTC(year, month - 1, day, 12)));
  }

  function updateReportRangeControl(config) {
    const start = document.getElementById(config.startId);
    const end = document.getElementById(config.endId);
    const text = document.getElementById(config.textId);
    if (!start || !end || !text) return;
    if (start.value && end.value) text.textContent = `${formatRangeDate(start.value)} – ${formatRangeDate(end.value)}`;
    else if (start.value) text.textContent = `${formatRangeDate(start.value)} – pilih tanggal akhir`;
    else text.textContent = 'Pilih rentang tanggal';
    const hint = document.getElementById(config.hintId);
    if (hint) hint.textContent = start.value && !end.value ? 'Pilih tanggal akhir' : 'Pilih tanggal awal';
  }

  function toLocalDateString(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function setReportCalendarOpen(config, isOpen) {
    const popover = document.getElementById(config.popoverId);
    const trigger = document.getElementById(config.triggerId);
    if (!popover || !trigger) return;
    popover.hidden = !isOpen;
    trigger.setAttribute('aria-expanded', String(isOpen));
    if (isOpen) renderReportCalendar(config);
  }

  function renderReportCalendar(config) {
    const monthLabel = document.getElementById(config.monthId);
    const daysContainer = document.getElementById(config.daysId);
    const startInput = document.getElementById(config.startId);
    const endInput = document.getElementById(config.endId);
    if (!monthLabel || !daysContainer || !startInput || !endInput) return;
    const viewMonth = reportCalendarMonths.get(config.key) || new Date();
    const year = viewMonth.getFullYear();
    const month = viewMonth.getMonth();
    monthLabel.textContent = new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(viewMonth);
    daysContainer.replaceChildren();
    const leadingDays = (new Date(year, month, 1).getDay() + 6) % 7;
    for (let i = 0; i < leadingDays; i++) {
      const blank = document.createElement('span');
      blank.className = 'p5m-calendar-empty';
      blank.setAttribute('aria-hidden', 'true');
      daysContainer.appendChild(blank);
    }
    const dayCount = new Date(year, month + 1, 0).getDate();
    const today = getLocalDateStr();
    for (let day = 1; day <= dayCount; day++) {
      const date = new Date(year, month, day);
      const value = toLocalDateString(date);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'p5m-calendar-day';
      button.textContent = String(day);
      button.setAttribute('aria-label', formatRangeDate(value));
      if (value === today) button.classList.add('is-today');
      if (startInput.value && value === startInput.value) button.classList.add('is-range-start');
      if (endInput.value && value === endInput.value) button.classList.add('is-range-end');
      if (startInput.value && endInput.value && value > startInput.value && value < endInput.value) button.classList.add('is-in-range');
      button.addEventListener('click', event => {
        // Rendering ulang mengganti tombol hari yang diklik; jangan biarkan
        // klik tanggal awal dianggap sebagai klik di luar kalender.
        event.stopPropagation();
        if (!startInput.value || endInput.value) {
          startInput.value = value;
          endInput.value = '';
        } else if (value < startInput.value) {
          endInput.value = startInput.value;
          startInput.value = value;
        } else {
          endInput.value = value;
        }
        updateReportRangeControl(config);
        renderReportCalendar(config);
        if (startInput.value && endInput.value) setReportCalendarOpen(config, false);
      });
      daysContainer.appendChild(button);
    }
  }

  function initReportRangePicker(config) {
    reportCalendarMonths.set(config.key, new Date());
    const trigger = document.getElementById(config.triggerId);
    trigger?.addEventListener('click', () => {
      const popover = document.getElementById(config.popoverId);
      setReportCalendarOpen(config, Boolean(popover?.hidden));
    });
    document.getElementById(config.previousId)?.addEventListener('click', () => {
      const month = reportCalendarMonths.get(config.key) || new Date();
      reportCalendarMonths.set(config.key, new Date(month.getFullYear(), month.getMonth() - 1, 1));
      renderReportCalendar(config);
    });
    document.getElementById(config.nextId)?.addEventListener('click', () => {
      const month = reportCalendarMonths.get(config.key) || new Date();
      reportCalendarMonths.set(config.key, new Date(month.getFullYear(), month.getMonth() + 1, 1));
      renderReportCalendar(config);
    });
    document.getElementById(config.clearId)?.addEventListener('click', event => {
      event.stopPropagation();
      document.getElementById(config.startId).value = '';
      document.getElementById(config.endId).value = '';
      updateReportRangeControl(config);
      renderReportCalendar(config);
    });
    updateReportRangeControl(config);
    document.addEventListener('click', event => {
      const picker = document.getElementById(config.pickerId);
      if (!picker?.contains(event.target)) setReportCalendarOpen(config, false);
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') setReportCalendarOpen(config, false);
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    const mobileMenuButton = document.getElementById('mobile-nav-toggle');
    const mobileSidebar = document.getElementById('main-sidebar');
    const mobileBackdrop = document.getElementById('mobile-nav-backdrop');
    const closeMobileMenu = () => {
      mobileSidebar?.classList.remove('mobile-open');
      mobileBackdrop?.classList.remove('visible');
      mobileBackdrop?.setAttribute('aria-hidden', 'true');
      document.body.classList.remove('mobile-nav-open');
      mobileMenuButton?.setAttribute('aria-expanded', 'false');
      mobileMenuButton?.setAttribute('aria-label', 'Buka menu navigasi');
      if (mobileMenuButton) mobileMenuButton.innerHTML = '<i class="bi bi-list" aria-hidden="true"></i>';
    };
    const toggleMobileMenu = () => {
      const isOpen = mobileSidebar?.classList.toggle('mobile-open');
      mobileBackdrop?.classList.toggle('visible', Boolean(isOpen));
      mobileBackdrop?.setAttribute('aria-hidden', String(!isOpen));
      document.body.classList.toggle('mobile-nav-open', Boolean(isOpen));
      mobileMenuButton?.setAttribute('aria-expanded', String(Boolean(isOpen)));
      mobileMenuButton?.setAttribute('aria-label', isOpen ? 'Tutup menu navigasi' : 'Buka menu navigasi');
      if (mobileMenuButton) mobileMenuButton.innerHTML = `<i class="bi ${isOpen ? 'bi-x-lg' : 'bi-list'}" aria-hidden="true"></i>`;
    };
    mobileMenuButton?.addEventListener('click', toggleMobileMenu);
    mobileBackdrop?.addEventListener('click', closeMobileMenu);
    document.addEventListener('keydown', event => { if (event.key === 'Escape') closeMobileMenu(); });

    const today = getLocalDateStr();
    document.getElementById('p5m_tanggal').value = today;
    updateP5MFullDateLabel();
    document.getElementById('p5m_tanggal').addEventListener('change', updateP5MFullDateLabel);
    document.getElementById('chk_tanggal').value = today;
    updateChecklistFullDateLabel();
    document.getElementById('chk_tanggal').addEventListener('change', updateChecklistFullDateLabel);
    document.getElementById('stok_tanggal').value = today;
    document.getElementById('filter_stok_bulan').value = today.slice(0, 7);
    const p5mRangePicker = {
      key:'p5m', pickerId:'p5m_range_picker', popoverId:'p5m_calendar_popover',
      triggerId:'p5m_range_summary', textId:'p5m_range_text', hintId:'p5m_calendar_hint',
      monthId:'p5m_calendar_month', daysId:'p5m_calendar_days',
      previousId:'p5m_calendar_prev', nextId:'p5m_calendar_next', clearId:'p5m_calendar_clear',
      startId:'filter_dari', endId:'filter_sampai'
    };
    const checklistRangePicker = {
      key:'checklist', pickerId:'checklist_range_picker', popoverId:'checklist_calendar_popover',
      triggerId:'checklist_range_summary', textId:'checklist_range_text', hintId:'checklist_calendar_hint',
      monthId:'checklist_calendar_month', daysId:'checklist_calendar_days',
      previousId:'checklist_calendar_prev', nextId:'checklist_calendar_next', clearId:'checklist_calendar_clear',
      startId:'filter_checklist_dari', endId:'filter_checklist_sampai'
    };
    const stokDashboardRangePicker = {
      key:'stokDashboard', pickerId:'stok_dashboard_range_picker', popoverId:'stok_dashboard_calendar_popover',
      triggerId:'stok_dashboard_range_summary', textId:'stok_dashboard_range_text', hintId:'stok_dashboard_calendar_hint',
      monthId:'stok_dashboard_calendar_month', daysId:'stok_dashboard_calendar_days',
      previousId:'stok_dashboard_calendar_prev', nextId:'stok_dashboard_calendar_next', clearId:'stok_dashboard_calendar_clear',
      startId:'stok_dashboard_dari', endId:'stok_dashboard_sampai'
    };
    document.getElementById('stok_dashboard_dari').value = `${today.slice(0, 7)}-01`;
    document.getElementById('stok_dashboard_sampai').value = today;
    initReportRangePicker(p5mRangePicker);
    initReportRangePicker(checklistRangePicker);
    initReportRangePicker(stokDashboardRangePicker);
    window._stokNamaBarangReady = loadDaftarNamaBarang();
    document.getElementById('stok_nama_barang').addEventListener('change', setStokMasterSelection);

    sigPadP5M = new SignaturePad(document.getElementById('pad_p5m'));
    sigPadChk = new SignaturePad(document.getElementById('pad_chk'));

    resizeCanvas(document.getElementById('pad_p5m'));
    resizeCanvas(document.getElementById('pad_chk'));

    // ---- Manual Tab Switcher (custom nav-item class) ----
    document.querySelectorAll('[data-bs-toggle="pill"]').forEach(btn => {
      btn.addEventListener('click', function () {
        closeMobileMenu();
        const target = this.getAttribute('data-bs-target');

        // Update active nav button
        document.querySelectorAll('[data-bs-toggle="pill"]').forEach(b => b.classList.remove('active'));
        this.classList.add('active');

        // Hide all tab panes
        document.querySelectorAll('.tab-pane').forEach(pane => {
          pane.classList.remove('show', 'active');
        });

        // Show target pane
        const targetPane = document.querySelector(target);
        if (targetPane) {
          targetPane.classList.add('show', 'active');
          if (target === '#datachecklist') loadDataChecklist();
          if (target === '#employees') window.loadAdminEmployees?.();
          if (target === '#saved-signatures') window.loadAdminSignatureDirectory?.();
          if (target === '#account-password') window.loadAdminResetEmployees?.();
          if (target === '#stok-gudang') {
            activateStokGudangView(this.dataset.stokView || 'dashboard');
          } else {
            currentStokGudangRole = null;
          }
          // Resize canvas setelah tab muncul
          setTimeout(() => {
            resizeCanvas(document.getElementById('pad_p5m'));
            resizeCanvas(document.getElementById('pad_chk'));
          }, 50);
        }
      });
    });

    try {
      const cachedMasters = JSON.parse(localStorage.getItem('ptgam_offline_masters') || 'null');
      if (cachedMasters) initMasterData(cachedMasters);
    } catch (_) {}

    window.appBackend.run
      .withSuccessHandler(initMasterData)
      .withFailureHandler(function(err) {
        console.error("Gagal mengambil master data: " + err);
        try {
          const cached = JSON.parse(localStorage.getItem('ptgam_offline_masters') || 'null');
          if (cached) { initMasterData(cached); return; }
        } catch (_) {}
        if (navigator.onLine) Swal.fire("Error", "Gagal memuat master data: " + err, "error");
      })
      .getMasterData();
  });

  function resizeCanvas(canvas) {
    const ratio = Math.max(window.devicePixelRatio || 1, 1);
    canvas.width = canvas.offsetWidth * ratio;
    canvas.height = canvas.offsetHeight * ratio;
    canvas.getContext("2d").scale(ratio, ratio);
  }

  function clearSignature(canvasId) {
    if (canvasId === 'pad_p5m') sigPadP5M.clear();
    if (canvasId === 'pad_chk') sigPadChk.clear();
  }

  function initMasterData(data) {
    if (!data) return;

    if (!Array.isArray(data.karyawan) || !data.karyawan.length) {
      try {
        const cached = JSON.parse(localStorage.getItem('ptgam_offline_masters') || 'null');
        if (cached?.karyawan?.length) data = { karyawan:cached.karyawan, tools:data.tools?.length ? data.tools : cached.tools || [] };
      } catch (_) {}
    }

    masterKaryawan = data.karyawan || [];
    masterTools = data.tools || [];
    try { localStorage.setItem('ptgam_offline_masters', JSON.stringify({ karyawan:masterKaryawan, tools:masterTools })); } catch (_) {}
    window.renderAdminEmployeeList?.();
    
    const selectP5M = document.getElementById('p5m_nama');
    const selectChk = document.getElementById('chk_nama');

    const noEmployeeOption = navigator.onLine
      ? '<option value="">-- Pilih Karyawan --</option>'
      : '<option value="">Data karyawan belum tersimpan offline</option>';
    selectP5M.innerHTML = noEmployeeOption;
    selectChk.innerHTML = noEmployeeOption;

    masterKaryawan.forEach(emp => {
      let opt1 = document.createElement('option');
      opt1.value = emp.nama;
      opt1.text = emp.nama;
      selectP5M.appendChild(opt1);

      let opt2 = document.createElement('option');
      opt2.value = emp.nama;
      opt2.text = emp.nama;
      selectChk.appendChild(opt2);
    });
    syncLoggedInEmployeeIdentity();

    const toolsContainer = document.getElementById('container_tools_list');
    toolsContainer.innerHTML = '';

    if (masterTools.length === 0) {
      toolsContainer.innerHTML = '<span class="text-danger small p-2 d-block">Belum ada data di tabel "daftar_tools" Supabase.</span>';
      return;
    }

    masterTools.forEach((toolName, idx) => {
      const toolRow = document.createElement('div');
      toolRow.className = 'tool-row';
      toolRow.innerHTML = `
        <span class="tool-number">${String(idx + 1).padStart(2,'0')}</span>
        <span class="tool-name">${escapeHtml(toolName)}</span>
        <div class="tool-status-options" role="radiogroup" aria-label="Status ${escapeHtml(toolName)}">
          <label class="tool-status-option is-fit">
            <input type="radio" class="tool-status-item" name="tool_status_${idx}" data-tool-name="${escapeHtml(toolName)}" value="Layak" required>
            <span>Layak</span>
          </label>
          <label class="tool-status-option is-unfit">
            <input type="radio" class="tool-status-item" name="tool_status_${idx}" data-tool-name="${escapeHtml(toolName)}" value="Tidak Layak" required>
            <span>Tidak Layak</span>
          </label>
        </div>
      `;
      toolsContainer.appendChild(toolRow);
    });
  }

  function normalizeP5MIdentity(value) {
    return String(value || '').trim().toLocaleLowerCase('id-ID').replace(/\s+/g, ' ');
  }

  function isP5MForeman(employee) {
    return normalizeP5MIdentity(employee?.jabatan).includes('foreman');
  }

  function canFillP5MMateri(employee) {
    if (!employee) return false;
    const nama = normalizeP5MIdentity(employee.nama);
    const jabatan = normalizeP5MIdentity(employee.jabatan);
    return isP5MForeman(employee)
      || jabatan === 'junior geologist'
      || jabatan === 'supervisor'
      || nama === 'adi darman'
      || nama === 'adrian fauzi';
  }

  function onSelectKaryawanP5M() {
    const selectedNama = document.getElementById('p5m_nama').value;
    const emp = masterKaryawan.find(e => e.nama === selectedNama);
    const materiInput = document.getElementById('p5m_materi');
    const fotoInput = document.getElementById('p5m_foto_input');
    const canFillMateri = canFillP5MMateri(emp);
    const isForeman = isP5MForeman(emp);
    document.getElementById('p5m_nik').value = emp?.nik || '';
    document.getElementById('p5m_jabatan').value = emp?.jabatan || '';

    // Materi bersifat opsional dan aksesnya terpisah dari kewajiban foto.
    materiInput.required = false;
    materiInput.disabled = !canFillMateri;
    materiInput.setAttribute('aria-required', 'false');
    if (!canFillMateri || materiInput.dataset.employee !== selectedNama) materiInput.value = '';
    materiInput.dataset.employee = selectedNama;
    document.getElementById('group_materi').classList.toggle('d-none', !canFillMateri);
    document.getElementById('p5m_materi_section_title').textContent = isForeman ? 'Materi & Dokumentasi' : 'Materi P5M';

    fotoInput.dataset.requiredForP5m = String(isForeman);
    fotoInput.setAttribute('aria-required', String(isForeman));
    document.getElementById('group_p5m_foto').classList.toggle('d-none', !isForeman);
    if (!isForeman) {
      fotoInput.value = '';
      const grid = document.getElementById('foto_preview_grid');
      grid.innerHTML = '';
      grid.style.display = 'none';
      document.getElementById('foto_drop_zone').querySelector('span').textContent = 'Klik untuk pilih foto / ambil kamera';
    }
  }

  /* ==========================================
     PREVIEW FOTO DOKUMENTASI
     ========================================== */
  function previewFoto(input) {
    const grid = document.getElementById('foto_preview_grid');
    grid.innerHTML = '';
    grid.style.display = 'none';
    const files = Array.from(input.files).slice(0, 5);
    if (files.length === 0) return;
    grid.style.display = 'grid';

    files.forEach((file, idx) => {
      const reader = new FileReader();
      reader.onload = e => {
        const wrap = document.createElement('div');
        wrap.style.cssText = 'position:relative;border-radius:8px;overflow:hidden;aspect-ratio:1;';

        const img = document.createElement('img');
        img.src = e.target.result;
        img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block;';

        const del = document.createElement('button');
        del.type = 'button';
        del.innerHTML = '&times;';
        del.style.cssText = 'position:absolute;top:4px;right:4px;width:20px;height:20px;border-radius:50%;border:none;background:rgba(220,50,50,0.85);color:#fff;font-size:0.9rem;cursor:pointer;display:flex;align-items:center;justify-content:center;line-height:1;';
        del.onclick = () => {
          wrap.remove();
          if (!grid.children.length) {
            grid.style.display = 'none';
            document.getElementById('foto_drop_zone').querySelector('span').textContent = 'Klik untuk pilih foto / ambil kamera';
          }
        };

        wrap.appendChild(img);
        wrap.appendChild(del);
        grid.appendChild(wrap);
      };
      reader.readAsDataURL(file);
    });

    // Update drop zone label
    document.getElementById('foto_drop_zone').querySelector('span').textContent =
      `${files.length} foto dipilih — klik untuk ganti`;
  }

  function onSelectKaryawanChecklist() {
    const selectedNama = document.getElementById('chk_nama').value;
    const emp = masterKaryawan.find(e => e.nama === selectedNama);
    document.getElementById('chk_nik').value = emp ? emp.nik : '';
    document.getElementById('chk_jabatan').value = emp ? emp.jabatan : '';
  }

  function syncLoggedInEmployeeIdentity() {
    const p5mSelect = document.getElementById('p5m_nama');
    const checklistSelect = document.getElementById('chk_nama');
    if (!p5mSelect || !checklistSelect) return;
    if (currentUserRole !== 'karyawan') {
      p5mSelect.disabled = false;
      checklistSelect.disabled = false;
      loggedInEmployeeProfile = null;
      renderSavedSignatures();
      ['p5m_identity_notice','chk_identity_notice'].forEach(id => { const notice = document.getElementById(id); if (notice) notice.hidden = true; });
      return;
    }
    const normalize = value => String(value || '').trim().toLocaleLowerCase('id-ID').replace(/\s+/g, ' ');
    const username = normalize(currentUserUsername);
    const name = normalize(currentUserName);
    const employee = masterKaryawan.find(emp => username && normalize(emp.username) === username)
      || masterKaryawan.find(emp => name && normalize(emp.nama) === name);
    loggedInEmployeeProfile = employee || null;
    if (!employee) {
      p5mSelect.value = '';
      checklistSelect.value = '';
      onSelectKaryawanP5M();
      p5mSelect.disabled = true;
      checklistSelect.disabled = true;
      renderSavedSignatures();
      ['p5m_identity_notice','chk_identity_notice'].forEach(id => {
        const notice = document.getElementById(id);
        if (notice) {
          notice.textContent = 'Akun ini belum cocok dengan nama di master karyawan. Minta Admin menyamakan datanya.';
          notice.hidden = false;
        }
      });
      return;
    }
    ['p5m_identity_notice','chk_identity_notice'].forEach(id => { const notice = document.getElementById(id); if (notice) notice.hidden = true; });
    p5mSelect.value = employee.nama;
    checklistSelect.value = employee.nama;
    p5mSelect.disabled = true;
    checklistSelect.disabled = true;
    onSelectKaryawanP5M();
    onSelectKaryawanChecklist();
    renderSavedSignatures();
  }

  function toggleHealthNote() { checkObatAndHealthVisibility(); }
  function toggleObatNote()   { checkObatAndHealthVisibility(); }

  function checkObatAndHealthVisibility() {
    const healthVal = document.getElementById('p5m_statusKesehatan').value;
    const obatVal   = document.getElementById('p5m_isKonsumsiObat').value;
    const isDetailRequired = healthVal === 'Kurang Fit' || obatVal === 'Ya';
    document.getElementById('p5m_rincianObat').required = isDetailRequired;
    document.getElementById('p5m_tindakanPengawas').required = isDetailRequired;
    if (healthVal === 'Kurang Fit' || obatVal === 'Ya') {
      document.getElementById('group_keluhan').classList.remove('d-none');
    } else {
      document.getElementById('group_keluhan').classList.add('d-none');
    }
  }

  function resetP5MForm(btn) {
    document.getElementById('formP5M').reset();
    sigPadP5M.clear();
    syncLoggedInEmployeeIdentity();
    onSelectKaryawanP5M();
    checkObatAndHealthVisibility();
    document.getElementById('group_keluhan').classList.add('d-none');
    document.getElementById('foto_preview_grid').innerHTML = '';
    document.getElementById('foto_preview_grid').style.display = 'none';
    document.getElementById('foto_drop_zone').querySelector('span').textContent = 'Klik untuk pilih foto / ambil kamera';
    document.getElementById('p5m_foto_input').value = '';
    document.getElementById('p5m_tanggal').value = getLocalDateStr();
    updateP5MFullDateLabel();
    btn.disabled = false;
    btn.innerHTML = '<i class="bi bi-send-check me-2"></i>Submit P5M';
  }

  async function storeP5MAsPending(formData, photoFiles) {
    formData.offlinePhotos = await filesToOfflineData(photoFiles);
    formData.fotoUrls = [];
    await queuePendingSubmission('p5m', formData, formData.offlineId);
  }

  document.getElementById('formP5M').addEventListener('submit', async function (e) {
    e.preventDefault();
    if (currentUserRole === 'karyawan' && !loggedInEmployeeProfile) {
      Swal.fire('Profil karyawan belum cocok', 'Akun login belum ditemukan di master karyawan. Minta Admin menyamakan nama pada akun dan master karyawan.', 'warning');
      return;
    }
    if (!this.checkValidity()) {
      this.reportValidity();
      return;
    }
    const selectedEmployee = masterKaryawan.find(emp => emp.nama === document.getElementById('p5m_nama').value);
    const jabatan = document.getElementById('p5m_jabatan').value;
    if (!document.getElementById('p5m_nik').value.trim() || !jabatan.trim()) {
      Swal.fire('Data belum lengkap', 'Pilih nama karyawan sampai NIK dan jabatan terisi.', 'warning');
      return;
    }
    const isForeman = jabatan.toLowerCase().includes('foreman');
    const btn = document.getElementById('btnSubmitP5M');
    const fotoInput = document.getElementById('p5m_foto_input');
    if (isForeman && !fotoInput.files.length) {
      Swal.fire('Foto dokumentasi wajib', 'Foreman perlu mengunggah minimal 1 foto dokumentasi sebelum submit.', 'warning');
      return;
    }
    if (btn.disabled) return;
    btn.disabled = true;
    btn.innerHTML = '<i class="bi bi-hourglass-split me-2"></i>Menyimpan...';

    // ---- Upload foto dokumentasi (foreman) ----
    const fotoUrls = [];
    const uploadedPhotoPaths = [];
    const fotoFiles = jabatan && jabatan.toLowerCase().includes('foreman') ? Array.from(fotoInput.files).slice(0, 5) : [];
    if (fotoFiles.length) {
      const invalidFile = fotoFiles.find(file => !file.type.startsWith('image/') || file.size > 10 * 1024 * 1024);
      if (invalidFile) {
        Swal.fire('Foto tidak valid', 'Pilih file gambar dengan ukuran maksimal 10 MB per foto.', 'warning');
        btn.disabled = false;
        btn.innerHTML = '<i class="bi bi-send-check me-2"></i>Submit P5M';
        return;
      }
    }

    const formData = {
      offlineId: newOfflineId(),
      tanggal: document.getElementById('p5m_tanggal').value,
      nama: document.getElementById('p5m_nama').value,
      nik: document.getElementById('p5m_nik').value,
      jabatan: jabatan,
      materi: canFillP5MMateri(selectedEmployee) ? document.getElementById('p5m_materi').value.trim() : '',
      jamTidur: document.getElementById('p5m_jamTidur').value,
      statusKesehatan: document.getElementById('p5m_statusKesehatan').value,
      isKonsumsiObat: document.getElementById('p5m_isKonsumsiObat').value,
      rincianObat: document.getElementById('p5m_rincianObat').value,
      tindakanPengawas: document.getElementById('p5m_tindakanPengawas').value,
      catatan: document.getElementById('p5m_catatan').value,
      signature: '',
      fotoUrls: []
    };
    const signature = await resolveFormSignature('p5m', sigPadP5M, formData);
    if (!signature) {
      btn.disabled = false;
      btn.innerHTML = '<i class="bi bi-send-check me-2"></i>Submit P5M';
      return;
    }
    formData.signature = signature;

    if (!navigator.onLine) {
      try {
        await storeP5MAsPending(formData, fotoFiles);
        resetP5MForm(btn);
      } catch (error) {
        console.error('Gagal menyimpan data P5M offline.', error);
        Swal.fire('Belum tersimpan', error.message || 'Penyimpanan offline gagal. Jangan tutup aplikasi dulu.', 'error');
        btn.disabled = false;
        btn.innerHTML = '<i class="bi bi-send-check me-2"></i>Submit P5M';
      }
      return;
    }

    if (fotoFiles.length) {
      try {
        for (const file of fotoFiles) {
          const ext = (file.name.split('.').pop() || 'jpg').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
          const name = `foto_${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`;
          const { error: uploadError } = await _supa.storage
            .from('signatures')
            .upload(name, file, { contentType: file.type, upsert: false });
          if (uploadError) throw uploadError;
          uploadedPhotoPaths.push(name);
          const { data: urlData } = _supa.storage.from('signatures').getPublicUrl(name);
          if (!urlData || !urlData.publicUrl) throw new Error('URL dokumentasi gagal dibuat.');
          fotoUrls.push(urlData.publicUrl);
        }
      } catch (error) {
        if (uploadedPhotoPaths.length) {
          await _supa.storage.from('signatures').remove(uploadedPhotoPaths).catch(() => {});
        }
        console.error('Foto dokumentasi gagal diunggah.', error);
        if (isNetworkFailure(error)) {
          try {
            await storeP5MAsPending(formData, fotoFiles);
            resetP5MForm(btn);
            return;
          } catch (queueError) {
            Swal.fire('Belum tersimpan', queueError.message || 'Penyimpanan offline gagal.', 'error');
            btn.disabled = false;
            btn.innerHTML = '<i class="bi bi-send-check me-2"></i>Submit P5M';
            return;
          }
        }
        Swal.fire('Upload foto gagal', 'Data belum disimpan. Periksa koneksi dan izin Storage, lalu coba lagi.', 'error');
        btn.disabled = false;
        btn.innerHTML = '<i class="bi bi-send-check me-2"></i>Submit P5M';
        return;
      }
    }

    formData.fotoUrls = fotoUrls;

    window.appBackend.run.withSuccessHandler(res => {
      Swal.fire("Berhasil", res.message, "success");
      resetP5MForm(btn);
    }).withFailureHandler(async err => {
      if (uploadedPhotoPaths.length) {
        await _supa.storage.from('signatures').remove(uploadedPhotoPaths).catch(() => {});
      }
      if (isNetworkFailure(err)) {
        try {
          await storeP5MAsPending(formData, fotoFiles);
          resetP5MForm(btn);
          return;
        } catch (queueError) {
          Swal.fire('Belum tersimpan', queueError.message || 'Penyimpanan offline gagal.', 'error');
        }
      } else Swal.fire('Error', 'Gagal menyimpan: ' + err, 'error');
      btn.disabled = false;
      btn.innerHTML = '<i class="bi bi-send-check me-2"></i>Submit P5M';
    }).submitP5M(formData);
  });

  document.getElementById('formChecklist').addEventListener('submit', async function (e) {
    e.preventDefault();
    if (currentUserRole === 'karyawan' && !loggedInEmployeeProfile) {
      Swal.fire('Profil karyawan belum cocok', 'Akun login belum ditemukan di master karyawan. Minta Admin menyamakan nama pada akun dan master karyawan.', 'warning');
      return;
    }
    const toolSelects = document.querySelectorAll('.tool-status-item:checked');
    const toolsStatus = [];
    toolSelects.forEach(selectEl => {
      toolsStatus.push({ nama: selectEl.getAttribute('data-tool-name'), status: selectEl.value });
    });
    const btn = document.getElementById('btnSubmitChecklist');
    if (btn.disabled) return;
    btn.disabled = true;
    btn.innerText = "Lagi menyimpan...";
    const formData = {
      offlineId: newOfflineId(),
      tanggal: document.getElementById('chk_tanggal').value,
      area: document.getElementById('chk_area').value,
      nama: document.getElementById('chk_nama').value,
      nik: document.getElementById('chk_nik').value,
      jabatan: document.getElementById('chk_jabatan').value,
      toolsStatus: toolsStatus,
      catatan: document.getElementById('chk_catatan').value,
      signature: ''
    };
    const signature = await resolveFormSignature('checklist', sigPadChk, formData);
    if (!signature) {
      btn.disabled = false;
      btn.innerText = 'Submit Checklist';
      return;
    }
    formData.signature = signature;
    if (!navigator.onLine) {
      try {
        await queuePendingSubmission('checklist', formData, formData.offlineId);
        document.getElementById('formChecklist').reset();
        document.getElementById('chk_tanggal').value = getLocalDateStr();
        syncLoggedInEmployeeIdentity();
        updateChecklistFullDateLabel();
        sigPadChk.clear();
        btn.disabled = false;
        btn.innerText = 'Submit Checklist';
      } catch (error) {
        Swal.fire('Belum tersimpan', error.message || 'Penyimpanan offline gagal. Jangan tutup aplikasi dulu.', 'error');
        btn.disabled = false;
        btn.innerText = 'Submit Checklist';
      }
      return;
    }
    window.appBackend.run.withSuccessHandler(res => {
      Swal.fire("Berhasil", res.message, "success");
      document.getElementById('formChecklist').reset();
      document.getElementById('chk_tanggal').value = getLocalDateStr();
      syncLoggedInEmployeeIdentity();
      updateChecklistFullDateLabel();
      sigPadChk.clear();
      btn.disabled = false;
      btn.innerText = "Submit Checklist";
    }).withFailureHandler(async err => {
      if (isNetworkFailure(err)) {
        try {
          await queuePendingSubmission('checklist', formData, formData.offlineId);
          document.getElementById('formChecklist').reset();
          document.getElementById('chk_tanggal').value = getLocalDateStr();
          syncLoggedInEmployeeIdentity();
          updateChecklistFullDateLabel();
          sigPadChk.clear();
        } catch (queueError) {
          Swal.fire('Belum tersimpan', queueError.message || 'Penyimpanan offline gagal.', 'error');
        }
      } else Swal.fire('Error', 'Gagal menyimpan: ' + err, 'error');
      btn.disabled = false;
      btn.innerText = "Submit Checklist";
    }).submitChecklist(formData);
  });

function openDatePicker(inputId) {
  const input = document.getElementById(inputId);
  if (!input) return;
  try {
    if (typeof input.showPicker === 'function') input.showPicker();
    else { input.focus(); input.click(); }
  } catch (_) {
    input.focus();
    input.click();
  }
}

function getDateRangeText(start, end) {
  if (start && end) return `${formatTanggal(start)} s.d. ${formatTanggal(end)}`;
  if (start) return `Mulai ${formatTanggal(start)}`;
  if (end) return `Sampai ${formatTanggal(end)}`;
  return 'Semua tanggal';
}

async function fetchReportRows(tableName, startId, endId) {
  const start = document.getElementById(startId).value;
  const end = document.getElementById(endId).value;
  if (start && end && start > end) {
    throw new Error('Tanggal Dari tidak boleh melewati tanggal Sampai.');
  }
  let query = _supa.from(tableName).select('*').order('tanggal', { ascending: false });
  if (start) query = query.gte('tanggal', start);
  if (end) query = query.lte('tanggal', end);
  const { data, error } = await query;
  if (error) throw error;
  return { rows: Array.isArray(data) ? data : [], start, end };
}

function addReportPdfHeader(doc, title, rangeText, pageWidth) {
  doc.setFillColor(255, 255, 255);
  doc.rect(0, 0, pageWidth, 31, 'F');
  try { doc.addImage(PTGAM_LOGO_DATA_URL, 'PNG', 12, 5, 34, 19); } catch (_) {}
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(20, 20, 20);
  doc.text(title, pageWidth / 2, 13, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text('PT Ganda Alam Makmur', pageWidth / 2, 20, { align: 'center' });
  doc.setFontSize(8);
  doc.text(`Periode: ${rangeText}`, 12, 29);
}

function addReportPdfFooters(doc, pageWidth, pageHeight) {
  const total = doc.getNumberOfPages();
  for (let page = 1; page <= total; page++) {
    doc.setPage(page);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 100, 100);
    doc.text(`Halaman ${page} dari ${total}`, pageWidth - 12, pageHeight - 6, { align: 'right' });
  }
}

async function saveReportPDFDocuments(documents, filename) {
  if (!documents.length) throw new Error('Tidak ada dokumen yang bisa dicetak.');
  if (documents.length === 1) {
    documents[0].save(filename);
    return;
  }
  if (!window.PDFLib || !window.PDFLib.PDFDocument) {
    throw new Error('Komponen penggabung PDF belum termuat. Muat ulang halaman lalu coba lagi.');
  }
  const merged = await window.PDFLib.PDFDocument.create();
  for (const sourceDoc of documents) {
    const sourcePdf = await window.PDFLib.PDFDocument.load(sourceDoc.output('arraybuffer'));
    const pages = await merged.copyPages(sourcePdf, sourcePdf.getPageIndices());
    pages.forEach(page => merged.addPage(page));
  }
  const bytes = await merged.save();
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function downloadP5MReportPDF() {
  try {
    const { rows, start, end } = await fetchReportRows('data_p5m', 'filter_dari', 'filter_sampai');
    if (!rows.length) {
      Swal.fire('Data kosong', 'Tidak ada data P5M pada rentang tanggal tersebut.', 'info');
      return;
    }
    const dates = [...new Set(rows.map(row => row.tanggal).filter(Boolean))].sort();
    const documents = [];
    for (const date of dates) {
      const dailyRow = rows.find(row => row.tanggal === date);
      documents.push(await generatePDFP5MDocument(dailyRow));
    }
    await saveReportPDFDocuments(
      documents,
      `Rekap_P5M_${start || 'awal'}_${end || 'akhir'}.pdf`
    );
  } catch (error) {
    console.error('Gagal membuat PDF laporan P5M.', error);
    Swal.fire('Gagal membuat PDF P5M', error.message || 'Periksa koneksi data.', 'error');
  }
}

async function downloadChecklistReportPDF() {
  try {
    const { rows, start, end } = await fetchReportRows(
      'data_checklist', 'filter_checklist_dari', 'filter_checklist_sampai'
    );
    if (!rows.length) {
      Swal.fire('Data kosong', 'Tidak ada data checklist pada rentang tanggal tersebut.', 'info');
      return;
    }
    const documents = [];
    for (const row of rows) documents.push(await generateChecklistPDFDocument(row));
    await saveReportPDFDocuments(
      documents,
      `Rekap_Checklist_Tools_${start || 'awal'}_${end || 'akhir'}.pdf`
    );
  } catch (error) {
    console.error('Gagal membuat PDF laporan checklist.', error);
    Swal.fire('Gagal membuat PDF checklist', error.message || 'Periksa koneksi data.', 'error');
  }
}

function normalizeNamaBarangKey(value) {
  return String(value || '').toLocaleLowerCase('id-ID').replace(/[^a-z0-9]/g, '');
}

function getNamaBarangField(row, candidates, fallbackFilter = null) {
  if (!row || typeof row !== 'object') return '';
  const entries = Object.entries(row).filter(([, value]) => value !== null && value !== undefined && String(value).trim() !== '');
  const normalizedCandidates = candidates.map(normalizeNamaBarangKey);
  for (const candidate of normalizedCandidates) {
    const found = entries.find(([key]) => normalizeNamaBarangKey(key) === candidate);
    if (found) return String(found[1]).trim();
  }
  if (fallbackFilter) {
    const found = entries.find(([key, value]) => fallbackFilter(normalizeNamaBarangKey(key), value));
    if (found) return String(found[1]).trim();
  }
  return '';
}

function parseNamaBarangQuantity(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const normalized = String(value).trim().replace(/\s/g, '').replace(',', '.');
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseNamaBarangPrice(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  let normalized = String(value).trim().replace(/[^\d,.-]/g, '');
  if (normalized.includes(',') && normalized.includes('.')) normalized = normalized.replace(/\./g, '').replace(',', '.');
  else if (normalized.includes(',')) normalized = normalized.replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(normalized)) normalized = normalized.replace(/\./g, '');
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('formTambahBarang');
  if (!form) return;
  const codeInput = document.getElementById('goods_kode');
  const nameInput = document.getElementById('goods_nama');
  const unitInput = document.getElementById('goods_uom');
  const priceInput = document.getElementById('goods_harga');
  const button = document.getElementById('goods_submit');
  const message = document.getElementById('goods_form_message');
  const tableBody = document.getElementById('goods_master_tbody');
  const countBadge = document.getElementById('goods_count_badge');

  const showError = text => {
    message.textContent = text;
    message.classList.add('is-error');
  };
  const nextCode = async () => {
    if (currentUserRole !== 'admin') return;
    if (!navigator.onLine) {
      codeInput.value = '';
      showError('Kode berikutnya perlu dimuat saat tersambung ke internet.');
      return;
    }
    const { data, error } = await _supa.rpc('admin_next_kode_barang');
    if (error) throw error;
    codeInput.value = String(data || '').trim();
    if (!codeInput.value) throw new Error('Kode barang otomatis belum berhasil dibuat.');
  };
  const loadGoods = async () => {
    if (currentUserRole !== 'admin') return;
    if (!navigator.onLine) {
      tableBody.innerHTML = '<tr><td colspan="5" class="text-center">Hubungkan internet untuk memuat master barang.</td></tr>';
      return;
    }
    tableBody.innerHTML = '<tr><td colspan="5" class="text-center">Memuat master barang…</td></tr>';
    const { data, error } = await _supa.from('nama_barang').select('*');
    if (error) {
      tableBody.innerHTML = '<tr><td colspan="5" class="text-center">Gagal memuat master barang.</td></tr>';
      showError(`Gagal memuat nama_barang: ${error.message}`);
      return;
    }
    const rows = (data || []).map(row => ({
      nama:getNamaBarangField(row, ['description', 'nama_barang', 'nama', 'barang', 'name', 'item', 'nama_item', 'deskripsi']),
      kode:getNamaBarangField(row, ['kode_barang', 'kode', 'code_barang', 'kode_item', 'item_code', 'code', 'sku']),
      satuan:getNamaBarangField(row, ['satuan', 'unit', 'uom', 'satuan_barang']),
      harga:parseNamaBarangPrice(getNamaBarangField(row, ['harga', 'harga_satuan', 'price', 'unit_price']))
    })).filter(row => row.nama).sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
    countBadge.textContent = `${rows.length} barang`;
    tableBody.innerHTML = rows.length ? rows.map((row, index) => `<tr>
      <td data-label="No">${String(index + 1).padStart(2, '0')}</td>
      <td data-label="Kode">${escapeHtml(row.kode || '—')}</td>
      <td data-label="Nama Barang">${escapeHtml(row.nama)}</td>
      <td data-label="UOM">${escapeHtml(row.satuan || '—')}</td>
      <td data-label="Harga">${escapeHtml(row.harga === null ? '—' : formatRupiahStok(row.harga))}</td>
    </tr>`).join('') : '<tr><td colspan="5" class="text-center">Belum ada barang di master.</td></tr>';
  };

  window.loadAdminBarangMaster = async () => {
    if (currentUserRole !== 'admin') return;
    message.textContent = '';
    message.classList.remove('is-error');
    try {
      await Promise.all([loadGoods(), nextCode()]);
    } catch (error) {
      showError(error?.message || 'Gagal memuat kode barang berikutnya.');
    }
  };
  const goodsMasterTab = document.getElementById('goods-master-tab');
  goodsMasterTab?.addEventListener('click', () => window.setTimeout(() => window.loadAdminBarangMaster(), 0));
  goodsMasterTab?.addEventListener('shown.bs.tab', () => window.loadAdminBarangMaster());

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (currentUserRole !== 'admin') return showError('Fitur tambah master barang hanya dapat digunakan Admin.');
    if (!navigator.onLine) return showError('Tambahkan barang baru saat perangkat tersambung ke internet.');
    const nama = nameInput.value.trim().replace(/\s+/g, ' ');
    let kode = codeInput.value.trim();
    const satuan = unitInput.value.trim();
    const harga = Number(priceInput.value);
    if (!nama || !satuan || !Number.isFinite(harga) || harga < 0) return showError('Lengkapi nama barang, UOM, dan harga dengan benar.');
    if (!kode) {
      await window.loadAdminBarangMaster();
      kode = codeInput.value.trim();
      if (!kode) return showError('Kode barang otomatis belum berhasil dimuat. Pastikan SQL master barang sudah dijalankan dan perangkat tersambung ke internet.');
    }

    button.disabled = true;
    button.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Menyimpan…';
    message.textContent = 'Menyimpan barang ke master nama_barang…';
    message.classList.remove('is-error');
    try {
      const { data, error } = await _supa.rpc('admin_add_nama_barang', {
        p_nama_barang:nama,
        p_kode_barang:kode,
        p_satuan:satuan,
        p_harga:harga
      });
      if (error) {
        if (/CODE_STALE/i.test(error.message || '')) {
          await window.loadAdminBarangMaster();
          throw new Error('Kode barang terbaru sudah dimuat. Tekan Simpan Barang sekali lagi.');
        }
        if (/BARANG_DUPLICATE/i.test(error.message || '')) throw new Error('Nama barang itu sudah ada di master.');
        if (/KODE_DUPLICATE/i.test(error.message || '')) throw new Error('Kode barang sudah dipakai. Muat ulang kode lalu coba lagi.');
        if (/ADMIN_ONLY/i.test(error.message || '')) throw new Error('Sesi Admin tidak terdeteksi. Keluar lalu masuk kembali sebagai Admin.');
        throw error;
      }
      const created = typeof data === 'string' ? JSON.parse(data) : data;
      if (!created?.nama_barang) throw new Error('Barang tersimpan, tetapi respons database tidak terbaca. Muat ulang daftar master.');
      form.reset();
      message.textContent = `${created.nama_barang} (kode ${created.kode_barang}) berhasil ditambahkan ke master barang.`;
      await loadGoods();
      window._stokNamaBarangReady = loadDaftarNamaBarang();
      await window._stokNamaBarangReady;
      const stockSelect = document.getElementById('stok_nama_barang');
      if (stockSelect) {
        stockSelect.value = created.nama_barang;
        setStokMasterSelection();
      }
      await nextCode();
    } catch (error) {
      showError(error?.message || 'Gagal menambahkan barang. Pastikan SQL admin master barang sudah dijalankan.');
    } finally {
      button.disabled = false;
      button.innerHTML = '<i class="bi bi-plus-circle me-2"></i>Simpan Barang';
    }
  });
});

function formatRupiahStok(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return 'Harga belum tersedia';
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(Number(value));
}

function setStokMasterSelection() {
  const select = document.getElementById('stok_nama_barang');
  const selected = select?._stokBarangByNama?.get(select.value) || null;
  document.getElementById('stok_kode_barang').value = selected?.kode || '';
  document.getElementById('stok_satuan').value = selected?.satuan || '';
  const openingStockLabel = document.getElementById('stok_master_opening_stock');
  if (openingStockLabel) {
    openingStockLabel.textContent = !selected
      ? 'Stok awal akan dimuat dari master barang.'
      : selected.hasStokAwal
        ? `Stok awal Supabase: ${formatNumberStok(selected.stokAwal)} ${selected.satuan || ''}`.trim()
        : 'Kolom stok_awal belum tersedia/terisi di tabel nama_barang.';
  }
}

let activeStokQrScanner = null;
let stokQrScanLocked = false;

function selectStokBarangByBarcode(rawCode) {
  const select = document.getElementById('stok_nama_barang');
  const scannedCode = normalizeNamaBarangKey(rawCode);
  const items = [...(select?._stokBarangByNama?.values() || [])];
  const matches = items.filter(item => item.kode && normalizeNamaBarangKey(item.kode) === scannedCode);
  if (matches.length !== 1) {
    Swal.fire(matches.length ? 'Kode barang ganda' : 'Barang tidak ditemukan', matches.length
      ? `Kode ${rawCode} dipakai oleh lebih dari satu barang. Periksa kode barang di tabel nama_barang.`
      : `Kode ${rawCode} belum terdaftar di daftar barang Supabase.`, 'warning');
    return false;
  }
  select.value = matches[0].nama;
  setStokMasterSelection();
  document.getElementById('stok_jumlah').focus();
  Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: `${matches[0].nama} dipilih`, timer: 1800, showConfirmButton: false });
  return true;
}

async function startStokQrScanner() {
  if (!window.Html5Qrcode) {
    Swal.fire('Scanner belum siap', 'Muat ulang halaman dengan koneksi internet, lalu coba lagi.', 'error');
    return;
  }
  await stopStokQrScanner();
  const modal = document.getElementById('stok_qr_scanner_modal');
  const status = document.getElementById('stok_qr_scan_status');
  modal.style.display = 'flex';
  status.textContent = 'Meminta izin kamera...';
  stokQrScanLocked = false;
  const formats = window.Html5QrcodeSupportedFormats;
  activeStokQrScanner = new Html5Qrcode('stok_qr_reader');
  try {
    await activeStokQrScanner.start(
      { facingMode: 'environment' },
      { fps: 10, qrbox: { width: 230, height: 230 }, formatsToSupport: formats ? [formats.QR_CODE] : undefined },
      async decodedText => {
        if (stokQrScanLocked) return;
        stokQrScanLocked = true;
        await stopStokQrScanner();
        selectStokBarangByBarcode(String(decodedText || '').trim());
      },
      () => {}
    );
    status.textContent = 'Arahkan kamera ke stiker QR barang.';
  } catch (error) {
    const message = String(error?.message || error || 'Kamera tidak dapat dibuka.');
    await stopStokQrScanner();
    Swal.fire('Kamera belum bisa dibuka', `${message} Pastikan aplikasi dibuka lewat alamat HTTPS dan izin kamera diberikan.`, 'error');
  }
}

async function stopStokQrScanner() {
  const scanner = activeStokQrScanner;
  activeStokQrScanner = null;
  const modal = document.getElementById('stok_qr_scanner_modal');
  if (modal) modal.style.display = 'none';
  if (scanner) {
    try { await scanner.stop(); } catch (_) {}
    try { scanner.clear(); } catch (_) {}
  }
}

function openStokQrLabels() {
  if (!window.QRCode) {
    Swal.fire('Pembuat QR belum siap', 'Muat ulang halaman dengan koneksi internet, lalu coba lagi.', 'error');
    return;
  }
  const select = document.getElementById('stok_nama_barang');
  const items = [...(select?._stokBarangByNama?.values() || [])]
    .filter(item => String(item.kode || '').trim())
    .sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
  if (!items.length) {
    Swal.fire('Kode barang belum tersedia', 'Isi kode barang yang unik di daftar nama_barang sebelum mencetak label QR.', 'info');
    return;
  }
  const codeCounts = new Map();
  items.forEach(item => {
    const key = normalizeNamaBarangKey(item.kode);
    codeCounts.set(key, (codeCounts.get(key) || 0) + 1);
  });
  const duplicateCodes = [...codeCounts.entries()].filter(([, count]) => count > 1).map(([code]) => code);
  if (duplicateCodes.length) {
    Swal.fire('Kode barang harus unik', `Ada kode yang dipakai lebih dari satu barang (${duplicateCodes.join(', ')}). Rapikan kode di daftar nama_barang sebelum mencetak label.`, 'error');
    return;
  }

  const container = document.getElementById('stok_qr_label_list');
  container.replaceChildren();
  items.forEach(item => {
    const label = document.createElement('div');
    label.className = 'stok-qr-label';
    const qr = document.createElement('div');
    qr.className = 'stok-qr-code';
    const name = document.createElement('div');
    name.className = 'stok-qr-label-name';
    name.textContent = item.nama;
    const code = document.createElement('div');
    code.className = 'stok-qr-label-code';
    code.textContent = `Kode: ${item.kode}`;
    label.append(qr, name, code);
    container.appendChild(label);
    new QRCode(qr, { text: String(item.kode), width: 96, height: 96, colorDark: '#000000', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M });
  });
  document.getElementById('stok_qr_labels_modal').style.display = 'block';
}

function closeStokQrLabels() {
  document.getElementById('stok_qr_labels_modal').style.display = 'none';
}

function printStokQrLabelsNow() {
  if (!document.getElementById('stok_qr_label_list').children.length) return;
  window.print();
}

function renderStokMasterOptions(select, items) {
  select._stokBarangByNama = new Map(items.map(item => [item.nama, item]));
  select.innerHTML = '<option value="">— Pilih nama barang —</option>';
  items.forEach(item => {
    const option = document.createElement('option');
    option.value = item.nama;
    option.textContent = item.nama;
    select.appendChild(option);
  });
  if (!items.length) select.innerHTML = '<option value="">Daftar barang masih kosong</option>';
  setStokMasterSelection();
}

async function loadDaftarNamaBarang() {
  const select = document.getElementById('stok_nama_barang');
  if (!select) return;
  const { data:authState } = await _supa.auth.getSession();
  if (!authState?.session) return;
  let cachedItems = [];
  try { cachedItems = JSON.parse(localStorage.getItem('ptgam_offline_stok_masters') || '[]'); } catch (_) {}
  if (cachedItems.length) {
    renderStokMasterOptions(select, cachedItems);
    select.disabled = false;
  } else {
    select.disabled = true;
    select.innerHTML = '<option value="">Memuat daftar barang...</option>';
  }

  try {
    const { data, error } = await _supa.from('nama_barang').select('*');
    if (error) throw error;

    const rows = Array.isArray(data) ? data : [];
    const items = rows.map(row => {
      if (typeof row === 'string') return { nama: row.trim(), kode: '', satuan: '' };
      const openingStockRaw = getNamaBarangField(row, [
        'stok_awal', 'stok_awal_barang', 'saldo_awal', 'jumlah_stok_awal',
        'qty_awal', 'stock_opening', 'opening_stock', 'initial_stock'
      ]);
      const openingStock = parseNamaBarangQuantity(openingStockRaw);
      return {
        nama: getNamaBarangField(
          row,
          ['description', 'nama_barang', 'nama', 'barang', 'name', 'item', 'nama_item', 'nama_barang_item', 'deskripsi'],
          key => !/(^id$|uuid|created|updated|timestamp|kode|code|sku|satuan|unit|uom|jumlah|qty|harga|price|tanggal|status|kategori|category)/.test(key)
        ),
        kode: getNamaBarangField(row, ['kode_barang', 'kode', 'code_barang', 'kode_item', 'item_code', 'code', 'sku']),
        satuan: getNamaBarangField(row, ['satuan', 'unit', 'uom', 'satuan_barang']),
        harga: parseNamaBarangPrice(getNamaBarangField(row, ['harga', 'harga_satuan', 'price', 'unit_price'])),
        stokAwal: openingStock ?? 0,
        hasStokAwal: openingStock !== null
      };
    }).filter(item => item.nama);

    const byNama = new Map();
    items.forEach(item => {
      const key = item.nama.toLocaleLowerCase('id-ID');
      if (!byNama.has(key)) byNama.set(key, item);
    });
    const uniqueItems = [...byNama.values()].sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
    try { localStorage.setItem('ptgam_offline_stok_masters', JSON.stringify(uniqueItems)); } catch (_) {}
    renderStokMasterOptions(select, uniqueItems);
  } catch (error) {
    console.error('Gagal memuat daftar nama barang dari Supabase.', error);
    try {
      const cached = JSON.parse(localStorage.getItem('ptgam_offline_stok_masters') || '[]');
      if (cached.length) {
        renderStokMasterOptions(select, cached);
        return;
      }
    } catch (_) {}
    select.innerHTML = '<option value="">Daftar barang belum tersimpan offline</option>';
    if (navigator.onLine) Swal.fire('Daftar barang belum bisa dimuat', 'Pastikan tabel nama_barang mengizinkan akses SELECT untuk aplikasi.', 'error');
  } finally {
    select.disabled = false;
  }
}

let currentStokGudangRole = null;
let currentStokGudangView = 'dashboard';

document.getElementById('formStokGudang').addEventListener('submit', async function (e) {
  e.preventDefault();
  if (!isStockInputAllowed()) {
    Swal.fire('Akses Input dibatasi', 'Menu input transaksi gudang hanya tersedia untuk Admin, Berlan, dan Wari.', 'info');
    return;
  }
  const form = this;
  const button = document.getElementById('btnSubmitStok');
  const tanggal = document.getElementById('stok_tanggal').value;
  const jenis = document.getElementById('stok_jenis').value;
  const namaBarang = document.getElementById('stok_nama_barang').value.trim();
  const kodeBarang = document.getElementById('stok_kode_barang').value.trim();
  const jumlah = Number(document.getElementById('stok_jumlah').value);
  const satuan = document.getElementById('stok_satuan').value.trim();
  const namaPengisi = document.getElementById('stok_nama_pengisi').value;
  const keterangan = document.getElementById('stok_keterangan').value.trim();
  const offlineId = newOfflineId();

  if (!tanggal || !namaBarang || !kodeBarang || !satuan || !jenis || !namaPengisi || !Number.isInteger(jumlah) || jumlah < 1) {
    Swal.fire('Data belum lengkap', 'Pilih barang dan nama pengisi, lalu isi jumlah sebagai bilangan bulat minimal 1.', 'warning');
    return;
  }

  button.disabled = true;
  button.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Menyimpan...';
  const pendingData = { offlineId, tanggal, jenis, namaBarang, kodeBarang, jumlah, satuan, namaPengisi, keterangan };
  if (!navigator.onLine) {
    try {
      await queuePendingSubmission('stok', pendingData, offlineId);
      Swal.fire({ toast:true, position:'top-end', icon:'warning', title:'Transaksi menunggu jaringan', text:'Transaksi tersimpan di perangkat dan akan dikirim otomatis.', showConfirmButton:false, timer:4500 });
      form.reset();
      document.getElementById('stok_tanggal').value = getLocalDateStr();
      setStokMasterSelection();
      button.disabled = false;
      button.innerHTML = '<i class="bi bi-save me-2"></i>Simpan Transaksi';
    } catch (error) {
      Swal.fire('Belum tersimpan', error.message || 'Penyimpanan offline gagal.', 'error');
      button.disabled = false;
      button.innerHTML = '<i class="bi bi-save me-2"></i>Simpan Transaksi';
    }
    return;
  }
  try {
    if (jenis === 'Keluar') {
      const { data: history, error: readError } = await _supa
        .from('data_stok_gudang')
        .select('nama_barang, satuan, jenis_transaksi, jumlah, keterangan')
        .lte('tanggal', tanggal);
      if (readError) throw new Error(`Gagal memeriksa stok: ${readError.message}`);
      const itemKey = `${namaBarang.toLocaleLowerCase('id-ID')}|${satuan.toLocaleLowerCase('id-ID')}`;
      const selectedMaster = document.getElementById('stok_nama_barang')?._stokBarangByNama?.get(namaBarang);
      const masterOpening = selectedMaster?.hasStokAwal ? Number(selectedMaster.stokAwal) || 0 : 0;
      const useMasterOpening = Boolean(selectedMaster?.hasStokAwal && masterOpening > 0);
      const ledgerBalance = (history || []).reduce((balance, item) => {
        const key = `${String(item.nama_barang || '').trim().toLocaleLowerCase('id-ID')}|${String(item.satuan || '').trim().toLocaleLowerCase('id-ID')}`;
        if (key !== itemKey) return balance;
        const isLegacyOpeningEntry = String(item.keterangan || '').trim().toLocaleLowerCase('id-ID').startsWith('stok awal');
        if (useMasterOpening && isLegacyOpeningEntry) return balance;
        return balance + (String(item.jenis_transaksi).toLowerCase() === 'masuk' ? Number(item.jumlah) : -Number(item.jumlah));
      }, 0);
      const available = masterOpening + ledgerBalance;
      if (available + 1e-9 < jumlah) {
        throw new Error(`Stok tidak cukup. Stok tersedia sampai tanggal ${formatTanggal(tanggal)}: ${formatNumberStok(available)} ${satuan}.`);
      }
    }

    await insertOfflineAware('data_stok_gudang', {
      offline_id: offlineId,
      tanggal,
      kode_barang: kodeBarang,
      nama_barang: namaBarang,
      jenis_transaksi: jenis,
      jumlah,
      satuan,
      nama_pengisi: namaPengisi,
      keterangan: keterangan || null
    });

    Swal.fire({ icon: 'success', title: 'Transaksi tersimpan', timer: 1800, showConfirmButton: false });
    form.reset();
    document.getElementById('stok_tanggal').value = getLocalDateStr();
    setStokMasterSelection();
    button.disabled = false;
    button.innerHTML = '<i class="bi bi-save me-2"></i>Simpan Transaksi';
    await loadStokGudangReport(true);
  } catch (error) {
    if (isNetworkFailure(error)) {
      try {
        await queuePendingSubmission('stok', pendingData, offlineId);
        form.reset();
        document.getElementById('stok_tanggal').value = getLocalDateStr();
        setStokMasterSelection();
        Swal.fire({ toast:true, position:'top-end', icon:'warning', title:'Transaksi menunggu jaringan', text:'Transaksi tersimpan di perangkat dan akan dikirim otomatis.', showConfirmButton:false, timer:4500 });
      } catch (queueError) {
        Swal.fire('Belum tersimpan', queueError.message || 'Penyimpanan offline gagal.', 'error');
      }
    } else Swal.fire('Gagal menyimpan transaksi', error.message || 'Periksa koneksi dan izin tabel stok gudang.', 'error');
    button.disabled = false;
    button.innerHTML = '<i class="bi bi-save me-2"></i>Simpan Transaksi';
  }
});

async function activateStokGudangView(view) {
  const allowedViews = ['dashboard', 'input', 'in', 'out', 'report'];
  if (!allowedViews.includes(view)) view = 'dashboard';

  if (view === 'input') {
    if (!isStockInputAllowed()) {
      Swal.fire('Akses Input dibatasi', 'Menu input transaksi gudang hanya tersedia untuk Admin, Berlan, dan Wari.', 'warning');
      setActiveStokGudangMenu(currentStokGudangView);
      return;
    }
  }
  if (['in', 'out'].includes(view) && currentUserRole !== 'admin') {
    Swal.fire('Akses admin diperlukan', 'Login sebagai Admin untuk membuka menu ini.', 'warning');
    setActiveStokGudangMenu(currentStokGudangView);
    return;
  }

  currentStokGudangView = view;
  currentStokGudangRole = view === 'input' ? (currentUserRole === 'admin' ? 'admin' : 'gudang') : null;
  setActiveStokGudangMenu(view);
  document.getElementById('stok_dashboard_content').style.display = view === 'dashboard' ? 'block' : 'none';
  document.getElementById('stok_admin_content').style.display = view === 'input' ? 'block' : 'none';
  document.getElementById('stok_in_content').style.display = view === 'in' ? 'block' : 'none';
  document.getElementById('stok_out_content').style.display = view === 'out' ? 'block' : 'none';
  document.getElementById('stok_report_area').style.display = view === 'report' ? 'block' : 'none';
  document.getElementById('stok_filter_bar').style.display = view === 'input' ? 'none' : 'block';
  document.getElementById('stok_dashboard_date_controls').style.display = view === 'dashboard' ? 'block' : 'none';
  document.getElementById('stok_month_period_control').style.display = view === 'dashboard' ? 'none' : 'block';
  const periodLabel = document.getElementById('stok_filter_period_label');
  if (periodLabel) {
    const labels = {
      dashboard: 'Periode Dashboard',
      in: 'Periode Barang Masuk',
      out: 'Periode Barang Keluar',
      report: 'Periode Laporan'
    };
    periodLabel.textContent = labels[view] || 'Periode';
  }
  document.getElementById('stok_empty').style.display = 'none';
  document.getElementById('stok_loading').style.display = 'none';

  if (view !== 'input') await loadStokGudangReport();
}

function setActiveStokGudangMenu(view) {
  document.querySelectorAll('[data-stok-view]').forEach(button => {
    button.classList.toggle('active', button.dataset.stokView === view);
  });
}

function renderStokUsageDashboard(monthRows) {
  const container = document.getElementById('stok_usage_charts');
  const countBadge = document.getElementById('stok_usage_item_count');
  const txCount = document.getElementById('stok_usage_tx_count');
  const inTxCount = document.getElementById('stok_usage_in_tx_count');
  if (!container || !countBadge) return;

  const usageByUnit = new Map();
  let totalOutTransactions = 0;
  let totalInTransactions = 0;
  (monthRows || []).forEach(row => {
    const type = String(row.jenis_transaksi || '').toLowerCase();
    const jumlah = Number(row.jumlah) || 0;
    if (jumlah <= 0) return;
    if (type === 'masuk') totalInTransactions += 1;
    if (type !== 'keluar') return;
    totalOutTransactions += 1;
    const nama = String(row.nama_barang || 'Barang tanpa nama').trim();
    const kode = String(row.kode_barang || '').trim();
    const satuan = String(row.satuan || 'Tanpa satuan').trim() || 'Tanpa satuan';
    const unitKey = satuan.toLocaleLowerCase('id-ID');
    if (!usageByUnit.has(unitKey)) usageByUnit.set(unitKey, { satuan, items: new Map(), txCount: 0 });
    const unitGroup = usageByUnit.get(unitKey);
    unitGroup.txCount += 1;
    const itemKey = `${kode.toLocaleLowerCase('id-ID')}|${nama.toLocaleLowerCase('id-ID')}`;
    if (!unitGroup.items.has(itemKey)) unitGroup.items.set(itemKey, { nama, kode, jumlah: 0, transaksi: 0 });
    const item = unitGroup.items.get(itemKey);
    item.jumlah += jumlah;
    item.transaksi += 1;
  });

  const units = [...usageByUnit.values()].map(group => ({
    satuan: group.satuan,
    txCount: group.txCount,
    items: [...group.items.values()].sort((a, b) => b.jumlah - a.jumlah || a.nama.localeCompare(b.nama, 'id'))
  })).sort((a, b) => a.satuan.localeCompare(b.satuan, 'id'));
  const usedItems = units.reduce((sum, group) => sum + group.items.length, 0);
  countBadge.textContent = `${usedItems} barang dipakai`;
  if (txCount) txCount.textContent = formatNumberStok(totalOutTransactions);
  if (inTxCount) inTxCount.textContent = formatNumberStok(totalInTransactions);
  container.replaceChildren();

  if (!usedItems) {
    const empty = document.createElement('div');
    empty.className = 'col-12';
    empty.innerHTML = '<div style="padding:24px;text-align:center;border:1px dashed var(--gold-border);border-radius:14px;background:rgba(0,0,0,.12);color:var(--text-secondary);"><i class="bi bi-inbox" style="display:block;font-size:1.5rem;color:var(--gold);margin-bottom:8px;"></i>Belum ada barang keluar pada periode ini.</div>';
    container.appendChild(empty);
    return;
  }

  units.forEach(group => {
    const column = document.createElement('div');
    column.className = 'col-12 col-xl-6';
    const panel = document.createElement('div');
    panel.style.cssText = 'height:100%;padding:18px;border:1px solid var(--gold-border);border-radius:16px;background:linear-gradient(145deg,rgba(18,34,29,.94),rgba(6,13,11,.9));box-shadow:inset 0 1px 0 rgba(255,255,255,.025);';

    const panelHeader = document.createElement('div');
    panelHeader.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:6px;';
    const title = document.createElement('div');
    title.style.cssText = 'font-family:Outfit,sans-serif;font-size:1rem;font-weight:700;color:var(--gold-light);';
    title.textContent = `Pemakaian · ${group.satuan}`;
    const itemPill = document.createElement('span');
    itemPill.style.cssText = 'padding:4px 9px;border:1px solid var(--gold-border);border-radius:999px;color:var(--text-secondary);font-size:.68rem;white-space:nowrap;';
    itemPill.textContent = `${group.items.length} barang · ${group.txCount} transaksi`;
    panelHeader.append(title, itemPill);
    panel.appendChild(panelHeader);

    const hint = document.createElement('div');
    hint.style.cssText = 'margin-bottom:16px;color:var(--text-muted);font-size:.7rem;';
    hint.textContent = 'Skala batang dibandingkan dalam satuan ini.';
    panel.appendChild(hint);

    const maximum = Math.max(...group.items.map(item => item.jumlah), 1);
    group.items.forEach((item, index) => {
      const row = document.createElement('div');
      row.style.cssText = `padding:10px 0;${index < group.items.length - 1 ? 'border-bottom:1px solid rgba(255,255,255,.055);' : ''}`;
      const label = document.createElement('div');
      label.style.cssText = 'display:grid;grid-template-columns:26px minmax(0,1fr) auto;align-items:center;gap:9px;margin-bottom:8px;';
      const rank = document.createElement('span');
      rank.style.cssText = 'width:24px;height:24px;display:grid;place-items:center;border-radius:8px;background:var(--gold-dim);color:var(--gold-light);font-size:.7rem;font-weight:700;';
      rank.textContent = String(index + 1).padStart(2, '0');
      const name = document.createElement('span');
      name.style.cssText = 'min-width:0;overflow-wrap:anywhere;color:var(--text-primary);font-size:.82rem;font-weight:600;';
      name.textContent = item.kode ? `${item.kode} — ${item.nama}` : item.nama;
      const amount = document.createElement('strong');
      amount.style.cssText = 'white-space:nowrap;color:var(--gold-light);font-family:Outfit,sans-serif;font-size:.84rem;';
      amount.textContent = `${formatNumberStok(item.jumlah)} ${group.satuan}`;
      label.append(rank, name, amount);

      const track = document.createElement('div');
      track.style.cssText = 'height:9px;margin-left:33px;background:rgba(255,255,255,.07);border-radius:999px;overflow:hidden;';
      const bar = document.createElement('div');
      const relative = item.jumlah / maximum * 100;
      bar.style.cssText = `height:100%;width:${Math.max(4, relative)}%;background:linear-gradient(90deg,#9e7b3d,var(--gold-light));border-radius:999px;box-shadow:0 0 12px rgba(201,169,110,.18);`;
      track.appendChild(bar);

      const meta = document.createElement('div');
      meta.style.cssText = 'display:flex;justify-content:space-between;gap:10px;margin:6px 0 0 33px;color:var(--text-muted);font-size:.68rem;';
      const events = document.createElement('span');
      events.textContent = `${item.transaksi} kali transaksi`;
      const relativeText = document.createElement('span');
      relativeText.textContent = `${formatNumberStok(relative)}% dari pemakaian tertinggi`;
      meta.append(events, relativeText);

      row.append(label, track, meta);
      panel.appendChild(row);
    });
    column.appendChild(panel);
    container.appendChild(column);
  });
}

let lastStokAdditionalChartArgs = null;
let stokAdditionalChartResizeBound = false;

function renderStokAdditionalCharts(monthRows, monthValue, dateRange) {
  lastStokAdditionalChartArgs = { monthRows, monthValue, dateRange };
  if (!stokAdditionalChartResizeBound) {
    stokAdditionalChartResizeBound = true;
    let wasMobile = window.matchMedia('(max-width: 768px)').matches;
    window.addEventListener('resize', () => {
      const isMobile = window.matchMedia('(max-width: 768px)').matches;
      if (isMobile === wasMobile) return;
      wasMobile = isMobile;
      if (lastStokAdditionalChartArgs) {
        renderStokAdditionalCharts(
          lastStokAdditionalChartArgs.monthRows,
          lastStokAdditionalChartArgs.monthValue,
          lastStokAdditionalChartArgs.dateRange
        );
      }
    });
  }
  const container = document.getElementById('stok_additional_charts');
  if (!container) return;
  container.replaceChildren();

  const createPanel = (titleText, hintText) => {
    const column = document.createElement('div');
    column.className = 'col-12 col-xl-6';
    const panel = document.createElement('section');
    panel.style.cssText = 'height:100%;padding:18px;border:1px solid var(--gold-border);border-radius:16px;background:linear-gradient(145deg,rgba(18,34,29,.94),rgba(6,13,11,.9));box-shadow:inset 0 1px 0 rgba(255,255,255,.025);';
    const title = document.createElement('div');
    title.style.cssText = 'font-family:Outfit,sans-serif;font-size:1rem;font-weight:700;color:var(--gold-light);';
    title.textContent = titleText;
    const hint = document.createElement('div');
    hint.style.cssText = 'margin:6px 0 16px;color:var(--text-muted);font-size:.7rem;';
    hint.textContent = hintText;
    panel.append(title, hint);
    column.appendChild(panel);
    container.appendChild(column);
    return panel;
  };

  const showEmpty = panel => {
    const empty = document.createElement('div');
    empty.style.cssText = 'padding:18px;text-align:center;border:1px dashed var(--gold-border);border-radius:12px;color:var(--text-secondary);font-size:.78rem;';
    empty.textContent = 'Belum ada transaksi pada periode ini.';
    panel.appendChild(empty);
  };

  // Compare incoming and outgoing quantities within each matching unit.
  const movementByUnit = new Map();
  (monthRows || []).forEach(row => {
    const type = String(row.jenis_transaksi || '').toLowerCase();
    const quantity = Number(row.jumlah) || 0;
    if ((type !== 'masuk' && type !== 'keluar') || quantity <= 0) return;
    const unit = String(row.satuan || 'Tanpa satuan').trim() || 'Tanpa satuan';
    const key = unit.toLocaleLowerCase('id-ID');
    if (!movementByUnit.has(key)) movementByUnit.set(key, { unit, masuk: 0, keluar: 0, masukTx: 0, keluarTx: 0 });
    const group = movementByUnit.get(key);
    group[type] += quantity;
    group[`${type}Tx`] += 1;
  });

  const movementPanel = createPanel('Barang Masuk vs Keluar', 'Jumlah dibandingkan hanya dalam satuan yang sama; angka menunjukkan total aktual.');
  const movementGroups = [...movementByUnit.values()].sort((a, b) => a.unit.localeCompare(b.unit, 'id'));
  if (!movementGroups.length) {
    showEmpty(movementPanel);
  } else {
    movementGroups.forEach(group => {
      const section = document.createElement('div');
      section.style.cssText = 'padding:10px 0;border-bottom:1px solid rgba(255,255,255,.055);';
      const unitTitle = document.createElement('div');
      unitTitle.style.cssText = 'margin-bottom:10px;color:var(--text-primary);font-size:.82rem;font-weight:700;';
      unitTitle.textContent = `Satuan: ${group.unit}`;
      section.appendChild(unitTitle);
      const maxValue = Math.max(group.masuk, group.keluar, 1);
      [
        { key: 'masuk', label: `Masuk · ${group.masukTx} transaksi`, color: 'linear-gradient(90deg,#16875a,#42d39a)' },
        { key: 'keluar', label: `Keluar · ${group.keluarTx} transaksi`, color: 'linear-gradient(90deg,#b75d45,#f08a6d)' }
      ].forEach(def => {
        const row = document.createElement('div');
        row.style.cssText = 'display:grid;grid-template-columns:minmax(120px,1fr) auto;gap:10px;align-items:center;margin:7px 0;';
        const label = document.createElement('span');
        label.style.cssText = 'color:var(--text-secondary);font-size:.72rem;';
        label.textContent = def.label;
        const amount = document.createElement('strong');
        amount.style.cssText = 'color:var(--text-primary);font-size:.76rem;white-space:nowrap;';
        amount.textContent = `${formatNumberStok(group[def.key])} ${group.unit}`;
        const track = document.createElement('div');
        track.style.cssText = 'grid-column:1 / -1;height:8px;background:rgba(255,255,255,.07);border-radius:999px;overflow:hidden;margin-top:-5px;';
        const fill = document.createElement('div');
        fill.style.cssText = `height:100%;width:${group[def.key] > 0 ? Math.max(3, group[def.key] / maxValue * 100) : 0}%;background:${def.color};border-radius:999px;`;
        track.appendChild(fill);
        row.append(label, amount, track);
        section.appendChild(row);
      });
      movementPanel.appendChild(section);
    });
  }

  // Show a daily trend for short ranges and aggregate by month for longer ranges.
  const startValue = dateRange?.start || `${monthValue || getLocalDateStr().slice(0, 7)}-01`;
  const endValue = dateRange?.end || startValue;
  const startDate = new Date(`${startValue}T00:00:00`);
  const endDate = new Date(`${endValue}T00:00:00`);
  const spanDays = Math.floor((endDate - startDate) / 86400000) + 1;
  const dailyMode = spanDays <= 62;
  const buckets = [];
  if (dailyMode) {
    for (let date = new Date(startDate); date <= endDate; date.setDate(date.getDate() + 1)) {
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
      buckets.push({ key, label: String(date.getDate()).padStart(2, '0'), title: date.toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' }), masuk: 0, keluar: 0 });
    }
  } else {
    const date = new Date(startDate.getFullYear(), startDate.getMonth(), 1);
    const lastMonth = new Date(endDate.getFullYear(), endDate.getMonth(), 1);
    while (date <= lastMonth) {
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      buckets.push({ key, label: date.toLocaleDateString('id-ID', { month: 'short' }), title: date.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' }), masuk: 0, keluar: 0 });
      date.setMonth(date.getMonth() + 1);
    }
  }
  const bucketByKey = new Map(buckets.map(bucket => [bucket.key, bucket]));
  (monthRows || []).forEach(row => {
    const type = String(row.jenis_transaksi || '').toLowerCase();
    if (type !== 'masuk' && type !== 'keluar') return;
    const dateValue = String(row.tanggal || '').slice(0, 10);
    if (dateValue < startValue || dateValue > endValue) return;
    const bucket = bucketByKey.get(dailyMode ? dateValue : dateValue.slice(0, 7));
    if (bucket) bucket[type] += 1;
  });

  const useDailyHeatmap = dailyMode;
  const dailyPanel = createPanel(
    `Aktivitas Transaksi ${dailyMode ? 'Harian' : 'Bulanan'}`,
    useDailyHeatmap
      ? 'Setiap kotak mewakili satu tanggal. Warna menunjukkan ramai transaksi; angka hijau = masuk dan jingga = keluar.'
      : 'Jumlah transaksi masuk dan keluar per bulan; tinggi batang menunjukkan frekuensi transaksi.'
  );
  const legend = document.createElement('div');
  legend.style.cssText = 'display:flex;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:12px;color:var(--text-secondary);font-size:.68rem;';
  legend.innerHTML = useDailyHeatmap
    ? '<span><i style="display:inline-block;width:8px;height:8px;border-radius:2px;background:#16875A;margin-right:5px;"></i>Masuk</span><span><i style="display:inline-block;width:8px;height:8px;border-radius:2px;background:#BE654D;margin-right:5px;"></i>Keluar</span><span style="display:inline-flex;align-items:center;gap:4px;">Aktivitas <i style="width:9px;height:9px;border-radius:2px;background:#F0F8F3;"></i><i style="width:9px;height:9px;border-radius:2px;background:#DDF1E5;"></i><i style="width:9px;height:9px;border-radius:2px;background:#C3E6D0;"></i><i style="width:9px;height:9px;border-radius:2px;background:#9DD5B4;"></i></span>'
    : '<span><i style="display:inline-block;width:8px;height:8px;border-radius:2px;background:#42d39a;margin-right:5px;"></i>Masuk</span><span><i style="display:inline-block;width:8px;height:8px;border-radius:2px;background:#f08a6d;margin-right:5px;"></i>Keluar</span>';
  dailyPanel.appendChild(legend);

  // A calendar heatmap makes day-by-day activity readable on both desktop and mobile.
  if (useDailyHeatmap) {
    const activeDays = buckets.filter(item => item.masuk + item.keluar > 0).length;
    const peakDay = buckets.reduce((peak, item) => (item.masuk + item.keluar) > (peak?.masuk + peak?.keluar || 0) ? item : peak, null);
    const summary = document.createElement('div');
    summary.className = 'stok-activity-summary';
    const activeSummary = document.createElement('span');
    activeSummary.innerHTML = `<strong>${activeDays}</strong> hari aktif`;
    const peakSummary = document.createElement('span');
    const peakTotal = peakDay ? peakDay.masuk + peakDay.keluar : 0;
    peakSummary.innerHTML = peakTotal
      ? `Puncak: <strong>${peakDay.title}</strong> · ${peakTotal} transaksi`
      : 'Belum ada transaksi pada periode ini';
    summary.append(activeSummary, peakSummary);
    dailyPanel.appendChild(summary);

    const calendar = document.createElement('div');
    calendar.className = 'stok-activity-calendar';
    const weekdayNames = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
    weekdayNames.forEach(name => {
      const weekday = document.createElement('div');
      weekday.className = 'stok-activity-weekday';
      weekday.textContent = name;
      calendar.appendChild(weekday);
    });

    const leadingBlanks = (startDate.getDay() + 6) % 7;
    for (let i = 0; i < leadingBlanks; i++) {
      const blank = document.createElement('div');
      blank.className = 'stok-activity-day is-blank';
      blank.setAttribute('aria-hidden', 'true');
      calendar.appendChild(blank);
    }
    buckets.forEach(item => {
      const date = new Date(`${item.key}T00:00:00`);
      const total = item.masuk + item.keluar;
      const intensity = total ? Math.max(1, Math.ceil(total / Math.max(1, ...buckets.map(day => day.masuk + day.keluar)) * 4)) : 0;
      const cell = document.createElement('div');
      cell.className = `stok-activity-day heat-${intensity}`;
      const dayNumber = document.createElement('span');
      dayNumber.className = 'stok-activity-day-number';
      dayNumber.textContent = String(date.getDate());
      const monthTag = document.createElement('span');
      monthTag.className = 'stok-activity-month-tag';
      if (date.getDate() === 1 || item.key === startValue) {
        monthTag.textContent = date.toLocaleDateString('id-ID', { month: 'short' });
      }
      const dateLabel = document.createElement('span');
      dateLabel.className = 'stok-activity-date-label';
      dateLabel.append(dayNumber, monthTag);
      const counts = document.createElement('span');
      counts.className = 'stok-activity-day-counts';
      counts.innerHTML = `<span class="is-in">+${item.masuk}</span><span class="is-out">−${item.keluar}</span>`;
      cell.append(dateLabel, counts);
      cell.title = `${item.title} · ${item.masuk} masuk · ${item.keluar} keluar · Klik untuk detail`;
      cell.setAttribute('aria-label', cell.title);
      cell.setAttribute('role', 'button');
      cell.setAttribute('tabindex', '0');
      cell.addEventListener('click', () => {
        const dayRows = (monthRows || []).filter(row => String(row.tanggal || '').slice(0, 10) === item.key);
        if (!dayRows.length) {
          Swal.fire({
            title: item.title,
            text: 'Tidak ada transaksi pada tanggal ini.',
            icon: 'info',
            confirmButtonText: 'Tutup'
          });
          return;
        }
        const detailHtml = `<div class="stok-day-detail-list">${dayRows.map(row => {
          const isIncoming = String(row.jenis_transaksi || '').toLowerCase() === 'masuk';
          const typeLabel = isIncoming ? 'Masuk' : 'Keluar';
          return `<article class="stok-day-detail-item">
            <div class="stok-day-detail-heading">
              <span class="stok-day-detail-type ${isIncoming ? 'is-in' : 'is-out'}">${typeLabel}</span>
              <strong>${formatNumberStok(row.jumlah)} ${escapeHtml(row.satuan || '')}</strong>
            </div>
            <div class="stok-day-detail-name">${escapeHtml(row.nama_barang || 'Barang tanpa nama')}</div>
            <div class="stok-day-detail-meta">Kode: ${escapeHtml(row.kode_barang || '-')} · Pengisi: ${escapeHtml(row.nama_pengisi || '-')}</div>
            ${row.keterangan ? `<div class="stok-day-detail-note">${escapeHtml(row.keterangan)}</div>` : ''}
          </article>`;
        }).join('')}</div>`;
        Swal.fire({
          title: item.title,
          html: detailHtml,
          width: 'min(720px, calc(100vw - 24px))',
          confirmButtonText: 'Tutup',
          customClass: { popup: 'stok-day-detail-popup' }
        });
      });
      cell.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          cell.click();
        }
      });
      calendar.appendChild(cell);
    });
    const trailingBlanks = (7 - (leadingBlanks + buckets.length) % 7) % 7;
    for (let i = 0; i < trailingBlanks; i++) {
      const blank = document.createElement('div');
      blank.className = 'stok-activity-day is-blank';
      blank.setAttribute('aria-hidden', 'true');
      calendar.appendChild(blank);
    }
    dailyPanel.appendChild(calendar);
    return;
  }

  const chartViewport = document.createElement('div');
  chartViewport.style.cssText = 'width:100%;overflow:hidden;padding:6px 0 2px;';
  const chart = document.createElement('div');
  chart.style.cssText = `width:100%;min-width:0;height:180px;display:flex;align-items:stretch;gap:${dailyMode ? 1 : 3}px;border-bottom:1px solid var(--gold-border);`;
  const maxDaily = Math.max(1, ...buckets.map(item => item.masuk + item.keluar));
  buckets.forEach(item => {
    const dayColumn = document.createElement('div');
    dayColumn.style.cssText = 'flex:1 1 0;min-width:0;overflow:hidden;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;';
    const total = item.masuk + item.keluar;
    const totalLabel = document.createElement('span');
    totalLabel.style.cssText = 'height:14px;color:var(--text-secondary);font-size:.58rem;line-height:14px;';
    totalLabel.textContent = total ? String(total) : '';
    const bars = document.createElement('div');
    bars.style.cssText = `height:132px;display:flex;align-items:flex-end;gap:${dailyMode ? 1 : 2}px;`;
    const incoming = document.createElement('div');
    const barWidth = dailyMode ? (buckets.length > 42 ? 3 : 5) : 7;
    incoming.style.cssText = `width:${barWidth}px;flex:0 0 ${barWidth}px;height:${item.masuk ? Math.max(5, item.masuk / maxDaily * 120) : 2}px;background:${item.masuk ? '#42d39a' : 'rgba(66,211,154,.14)'};border-radius:3px 3px 0 0;`;
    incoming.title = `${item.title}: ${item.masuk} transaksi masuk`;
    const outgoing = document.createElement('div');
    outgoing.style.cssText = `width:${barWidth}px;flex:0 0 ${barWidth}px;height:${item.keluar ? Math.max(5, item.keluar / maxDaily * 120) : 2}px;background:${item.keluar ? '#f08a6d' : 'rgba(240,138,109,.14)'};border-radius:3px 3px 0 0;`;
    outgoing.title = `${item.title}: ${item.keluar} transaksi keluar`;
    bars.append(incoming, outgoing);
    const dayLabel = document.createElement('span');
    dayLabel.style.cssText = `height:20px;padding-top:4px;color:var(--text-muted);font-size:${buckets.length > 42 ? '.46rem' : '.55rem'};white-space:nowrap;`;
    dayLabel.textContent = item.label;
    dayColumn.title = `${item.title} · ${item.masuk} masuk · ${item.keluar} keluar`;
    dayColumn.setAttribute('aria-label', dayColumn.title);
    dayColumn.append(totalLabel, bars, dayLabel);
    chart.appendChild(dayColumn);
  });
  chartViewport.appendChild(chart);
  dailyPanel.appendChild(chartViewport);
}

function formatNumberStok(value) {
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(Number(value) || 0);
}

function getStokMonthBounds(monthValue) {
  const month = monthValue || getLocalDateStr().slice(0, 7);
  const [year, monthNumber] = month.split('-').map(Number);
  if (!year || !monthNumber || monthNumber < 1 || monthNumber > 12) {
    throw new Error('Pilih bulan dan tahun rekap terlebih dahulu.');
  }
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return { month, start: `${month}-01`, end: `${month}-${String(lastDay).padStart(2, '0')}` };
}

function getStokDashboardDateRange(fallbackMonth) {
  const fromInput = document.getElementById('stok_dashboard_dari');
  const toInput = document.getElementById('stok_dashboard_sampai');
  const today = getLocalDateStr();
  const start = fromInput?.value || `${fallbackMonth}-01`;
  const end = toInput?.value || today;
  if (!start || !end) throw new Error('Pilih tanggal awal dan tanggal akhir dashboard.');
  if (start > end) throw new Error('Tanggal awal tidak boleh melewati tanggal akhir.');
  return { start, end };
}

function renderStokGudangMovementTable(tbodyId, rows, emptyMessage = 'Belum ada transaksi pada periode ini.') {
  const body = document.getElementById(tbodyId);
  if (!body) return;
  const headers = Array.from(body.closest('table')?.querySelectorAll('thead th') || []);
  const labels = headers.map(th => th.textContent.trim());
  const showType = headers.some(th => th.textContent.trim().toLocaleLowerCase('id-ID') === 'jenis');
  const columnCount = headers.length || (showType ? 9 : 8);
  body.replaceChildren();
  const sortedRows = (rows || []).slice().sort((a, b) => String(b.tanggal).localeCompare(String(a.tanggal)));
  if (!sortedRows.length) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td colspan="${columnCount}" style="text-align:center;color:var(--text-muted);padding:18px;">${escapeHtml(emptyMessage)}</td>`;
    body.appendChild(tr);
    return;
  }
  sortedRows.forEach((row, index) => {
    const isMasuk = String(row.jenis_transaksi || '').toLowerCase() === 'masuk';
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="td-no" data-label="${escapeHtml(labels[0] || 'No')}">${String(index + 1).padStart(2, '0')}</td>
      <td data-label="${escapeHtml(labels[1] || 'Tanggal')}">${escapeHtml(formatTanggal(row.tanggal))}</td>
      <td data-label="${escapeHtml(labels[2] || 'Kode')}">${escapeHtml(row.kode_barang || '-')}</td>
      <td data-label="${escapeHtml(labels[3] || 'Nama Barang')}">${escapeHtml(row.nama_barang || '-')}</td>
      ${showType ? `<td data-label="${escapeHtml(labels[4] || 'Jenis')}">${escapeHtml(row.jenis_transaksi || '-')}</td>` : ''}
      <td data-label="${escapeHtml(showType ? labels[5] || 'Jumlah' : labels[4] || 'Jumlah')}">${formatNumberStok(row.jumlah)}</td>
      <td data-label="${escapeHtml(showType ? labels[6] || 'Satuan' : labels[5] || 'Satuan')}">${escapeHtml(row.satuan || '-')}</td>
      <td data-label="${escapeHtml(showType ? labels[7] || 'Nama Pengisi' : labels[6] || 'Nama Pengisi')}">${escapeHtml(row.nama_pengisi || '-')}</td>
      <td data-label="${escapeHtml(showType ? labels[8] || 'Keterangan' : labels[7] || 'Keterangan')}">${escapeHtml(row.keterangan || '-')}</td>
      ${['stok_in_tbody', 'stok_out_tbody'].includes(tbodyId) ? (currentUserRole === 'admin' && row.id ? `<td data-label="Aksi"><button type="button" class="stok-correct-button" onclick="correctStokTransaksi('${escapeHtml(row.id)}')"><i class="bi bi-pencil-square"></i><span>Koreksi</span></button></td>` : '<td data-label="Aksi">—</td>') : ''}`;
    body.appendChild(tr);
  });
}

async function correctStokTransaksi(transactionId) {
  if (currentUserRole !== 'admin') {
    return Swal.fire('Akses admin diperlukan', 'Koreksi transaksi hanya bisa dilakukan oleh Admin.', 'warning');
  }
  if (!navigator.onLine) {
    return Swal.fire('Perlu koneksi internet', 'Koreksi harus tersimpan langsung ke database agar perubahan stok tercatat dengan aman.', 'warning');
  }
  const transaction = (window._stokGudangReport?.allRows || []).find(row => String(row.id) === String(transactionId));
  const jenisTransaksi = String(transaction?.jenis_transaksi || '').toLowerCase();
  if (!transaction || !['masuk', 'keluar'].includes(jenisTransaksi)) {
    return Swal.fire('Transaksi tidak ditemukan', 'Muat ulang daftar transaksi lalu coba lagi.', 'error');
  }
  if (window._stokNamaBarangReady) await window._stokNamaBarangReady;
  const masterMap = document.getElementById('stok_nama_barang')?._stokBarangByNama || new Map();
  const itemOptions = [...masterMap.values()].map(item => `<option value="${escapeHtml(item.nama)}" ${item.nama === transaction.nama_barang ? 'selected' : ''}>${escapeHtml(item.nama)}</option>`).join('');
  const pengisiOptions = [...new Set(['Berlan', 'Wari', transaction.nama_pengisi].filter(Boolean))]
    .map(name => `<option value="${escapeHtml(name)}" ${name === transaction.nama_pengisi ? 'selected' : ''}>${escapeHtml(name)}</option>`).join('');
  const result = await Swal.fire({
    title: `Koreksi barang ${jenisTransaksi}`,
    width: 560,
    html: `<div class="stok-correction-form">
      <label>Tanggal<input id="correct_tanggal" class="swal2-input" type="date" value="${escapeHtml(transaction.tanggal || '')}"></label>
      <label>Nama barang<select id="correct_barang" class="swal2-select"><option value="">Pilih barang</option>${itemOptions}</select></label>
      <div class="stok-correction-grid"><label>Jumlah<input id="correct_jumlah" class="swal2-input" type="number" min="1" step="1" value="${Number(transaction.jumlah) || 1}"></label>
      <label>Nama pengisi<select id="correct_pengisi" class="swal2-select">${pengisiOptions}</select></label></div>
      <label>Keterangan<input id="correct_keterangan" class="swal2-input" maxlength="250" value="${escapeHtml(transaction.keterangan || '')}" placeholder="Opsional"></label>
      <label>Alasan koreksi <span class="employee-required">*</span><textarea id="correct_alasan" class="swal2-textarea" maxlength="500" placeholder="Contoh: jumlah salah input, seharusnya 15"></textarea></label>
      <p class="stok-correction-note">Perubahan akan mengubah perhitungan stok. Nilai sebelum dan sesudah koreksi disimpan di riwayat audit.</p>
    </div>`,
    showCancelButton: true,
    confirmButtonText: 'Simpan koreksi',
    cancelButtonText: 'Batal',
    focusConfirm: false,
    preConfirm: () => {
      const tanggal = document.getElementById('correct_tanggal').value;
      const namaBarang = document.getElementById('correct_barang').value;
      const jumlah = Number(document.getElementById('correct_jumlah').value);
      const namaPengisi = document.getElementById('correct_pengisi').value;
      const keterangan = document.getElementById('correct_keterangan').value.trim();
      const alasan = document.getElementById('correct_alasan').value.trim();
      if (!tanggal || !namaBarang || !namaPengisi || !Number.isInteger(jumlah) || jumlah < 1 || alasan.length < 5) {
        Swal.showValidationMessage('Lengkapi tanggal, barang, jumlah, pengisi, dan alasan koreksi (minimal 5 karakter).');
        return false;
      }
      const master = masterMap.get(namaBarang);
      if (!master) {
        Swal.showValidationMessage('Barang tidak ditemukan pada master nama_barang.');
        return false;
      }
      return { tanggal, namaBarang, kodeBarang:master.kode || '', jumlah, satuan:master.satuan || '', namaPengisi, keterangan, alasan };
    }
  });
  if (!result.isConfirmed || !result.value) return;
  try {
    Swal.fire({ title:'Menyimpan koreksi…', allowOutsideClick:false, didOpen:() => Swal.showLoading() });
    const rpcName = jenisTransaksi === 'masuk' ? 'admin_correct_stock_in_transaction' : 'admin_correct_stock_out_transaction';
    const { data, error } = await _supa.rpc(rpcName, {
      p_transaction_id: transaction.id,
      p_expected_updated_at: transaction.updated_at || null,
      p_tanggal: result.value.tanggal,
      p_kode_barang: result.value.kodeBarang || null,
      p_nama_barang: result.value.namaBarang,
      p_jumlah: result.value.jumlah,
      p_satuan: result.value.satuan,
      p_nama_pengisi: result.value.namaPengisi,
      p_keterangan: result.value.keterangan || null,
      p_reason: result.value.alasan
    });
    if (error) throw error;
    await loadStokGudangReport(true);
    Swal.fire('Koreksi tersimpan', `Data barang ${jenisTransaksi} dan perhitungan stok sudah diperbarui. Riwayat koreksi tersimpan.`, 'success');
  } catch (error) {
    console.error(`Gagal mengoreksi transaksi barang ${jenisTransaksi}:`, error);
    const detail = error?.message || '';
    const message = /RECORD_CHANGED/i.test(detail)
      ? 'Transaksi ini sudah diubah Admin lain. Muat ulang daftar sebelum mengoreksi lagi.'
      : /NOT_FOUND/i.test(detail)
        ? 'Transaksi sudah tidak tersedia di database.'
        : /ADMIN_ONLY/i.test(detail)
          ? 'Sesi Admin tidak terdeteksi. Keluar lalu masuk kembali sebagai Admin.'
          : /admin_correct_stock_(in|out)_transaction|permission denied|not allowed/i.test(detail)
            ? 'Fitur koreksi database belum disiapkan. Jalankan SQL koreksi stok yang disertakan di paket update.'
            : detail || 'Koreksi gagal disimpan.';
    Swal.fire('Gagal menyimpan koreksi', message, 'error');
  }
}
window.correctStokTransaksi = correctStokTransaksi;

function buildStokExpenseRows(rows, masterItems) {
  const masterByKey = new Map(masterItems.map(item => [String(item.nama || '').trim().toLocaleLowerCase('id-ID'), item]));
  const grouped = new Map();
  (rows || []).filter(row => String(row.jenis_transaksi || '').toLowerCase() === 'keluar').forEach(row => {
    const nama = String(row.nama_barang || '').trim();
    const key = nama.toLocaleLowerCase('id-ID');
    if (!grouped.has(key)) {
      const master = masterByKey.get(key);
      grouped.set(key, { nama, kode: String(row.kode_barang || master?.kode || '').trim(), satuan: String(row.satuan || master?.satuan || '').trim(), harga: master?.harga ?? null, jumlah: 0 });
    }
    grouped.get(key).jumlah += Number(row.jumlah) || 0;
  });
  return [...grouped.values()].map(item => ({ ...item, biaya: item.harga === null ? null : item.harga * item.jumlah }))
    .sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
}

function renderStokExpenseTable(expenseRows) {
  const body = document.getElementById('stok_expense_tbody');
  const mobileList = document.getElementById('stok_expense_mobile_list');
  if (body) body.replaceChildren();
  if (mobileList) mobileList.replaceChildren();
  if (!body && !mobileList) return;
  let total = 0;
  expenseRows.forEach((item, index) => {
    if (item.biaya !== null) total += item.biaya;
    if (body) {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td class="td-no" data-label="No">${String(index + 1).padStart(2, '0')}</td><td data-label="Kode">${escapeHtml(item.kode || '-')}</td><td data-label="Nama Barang">${escapeHtml(item.nama || '-')}</td><td data-label="Satuan">${escapeHtml(item.satuan || '-')}</td><td data-label="Harga Satuan">${item.harga === null ? 'Belum diisi' : formatRupiahStok(item.harga)}</td><td class="stok-summary-number" data-label="Jumlah Keluar">${formatNumberStok(item.jumlah)}</td><td class="stok-summary-number is-ending" data-label="Total Biaya">${item.biaya === null ? 'Harga belum tersedia' : formatRupiahStok(item.biaya)}</td>`;
      body.appendChild(tr);
    }
    if (mobileList) {
      const card = document.createElement('details');
      card.className = 'stok-expense-mobile-item';
      card.innerHTML = `<summary><span class="stok-expense-mobile-main"><strong>${escapeHtml(item.nama || '-')}</strong><small>${formatNumberStok(item.jumlah)} ${escapeHtml(item.satuan || '')} keluar</small></span><span class="stok-expense-mobile-total"><small>Total biaya</small><strong>${item.biaya === null ? 'Harga belum tersedia' : formatRupiahStok(item.biaya)}</strong></span><span class="stok-expense-mobile-chevron" aria-hidden="true"><i class="bi bi-chevron-down"></i></span></summary><div class="stok-expense-mobile-detail"><span>Kode<strong>${escapeHtml(item.kode || '-')}</strong></span><span>Satuan<strong>${escapeHtml(item.satuan || '-')}</strong></span><span>Harga satuan<strong>${item.harga === null ? 'Belum diisi' : formatRupiahStok(item.harga)}</strong></span></div>`;
      mobileList.appendChild(card);
    }
  });
  if (!expenseRows.length) {
    if (body) {
      const tr = document.createElement('tr');
      tr.innerHTML = '<td colspan="7" style="text-align:center;color:var(--text-muted);padding:18px;">Belum ada barang keluar pada periode ini.</td>';
      body.appendChild(tr);
    }
    if (mobileList) mobileList.innerHTML = '<p class="stok-expense-mobile-empty">Belum ada barang keluar pada periode ini.</p>';
  }
  const badge = document.getElementById('stok_expense_total_badge');
  if (badge) badge.textContent = formatRupiahStok(total);
  return total;
}

function applyStokExpenseRange() {
  const from = document.getElementById('stok_expense_from')?.value || '';
  const to = document.getElementById('stok_expense_to')?.value || '';
  const report = window._stokGudangReport;
  if (!report) return;
  if (!from || !to || from > to) {
    Swal.fire('Periode belum benar', 'Pilih tanggal dari dan sampai yang valid.', 'warning');
    return;
  }
  const rows = report.allRows.filter(row => row.tanggal >= from && row.tanggal <= to);
  const masters = [...(document.getElementById('stok_nama_barang')?._stokBarangByNama?.values() || [])];
  report.expenseRows = buildStokExpenseRows(rows, masters);
  report.expenseFrom = from;
  report.expenseTo = to;
  renderStokExpenseTable(report.expenseRows);
}

function getStokMovementExportRows(jenis) {
  const report = window._stokGudangReport;
  if (!report?.monthRows) throw new Error('Tampilkan data periode terlebih dahulu.');
  if (!['masuk', 'keluar'].includes(jenis)) throw new Error('Jenis transaksi tidak dikenali.');
  const rows = report.monthRows
    .filter(row => String(row.jenis_transaksi || '').toLowerCase() === jenis)
    .slice()
    .sort((a, b) => String(a.tanggal).localeCompare(String(b.tanggal)) || String(a.created_at || '').localeCompare(String(b.created_at || '')));
  if (!rows.length) throw new Error(`Tidak ada transaksi barang ${jenis} pada periode ini.`);
  return { report, rows, jenis };
}

function downloadStokMovementExcel(jenis) {
  try {
    const { report, rows } = getStokMovementExportRows(jenis);
    if (!window.XLSX) throw new Error('Library Excel belum termuat. Muat ulang halaman lalu coba lagi.');
    const exportRows = rows.map((row, index) => ({
      No: index + 1,
      Tanggal: formatTanggal(row.tanggal),
      Kode: row.kode_barang || '-',
      'Nama Barang': row.nama_barang || '-',
      Jumlah: Number(row.jumlah) || 0,
      Satuan: row.satuan || '-',
      'Nama Pengisi': row.nama_pengisi || '-',
      Keterangan: row.keterangan || '-'
    }));
    const workbook = XLSX.utils.book_new();
    const worksheet = XLSX.utils.json_to_sheet(exportRows);
    worksheet['!cols'] = [{ wch: 7 }, { wch: 18 }, { wch: 12 }, { wch: 30 }, { wch: 12 }, { wch: 12 }, { wch: 22 }, { wch: 35 }];
    XLSX.utils.book_append_sheet(workbook, worksheet, jenis === 'masuk' ? 'Barang Masuk' : 'Barang Keluar');
    XLSX.writeFile(workbook, `Barang_${jenis === 'masuk' ? 'Masuk' : 'Keluar'}_${report.month}.xlsx`);
  } catch (error) {
    Swal.fire('Gagal mengunduh Excel', error.message || 'Silakan coba lagi.', 'error');
  }
}

function downloadStokMovementPDF(jenis) {
  try {
    const { report, rows } = getStokMovementExportRows(jenis);
    if (!window.jspdf?.jsPDF) throw new Error('Library PDF belum termuat. Muat ulang halaman lalu coba lagi.');
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const monthLabel = new Date(`${report.month}-01T00:00:00`).toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
    addReportPdfHeader(doc, jenis === 'masuk' ? 'DAFTAR BARANG MASUK' : 'DAFTAR BARANG KELUAR', monthLabel, pageWidth);
    doc.autoTable({
      startY: 35,
      margin: { left: 12, right: 12, bottom: 12 },
      head: [['No', 'Tanggal', 'Kode', 'Nama Barang', 'Jumlah', 'Satuan', 'Nama Pengisi', 'Keterangan']],
      body: rows.map((row, index) => [String(index + 1), formatTanggal(row.tanggal), row.kode_barang || '-', row.nama_barang || '-', formatNumberStok(row.jumlah), row.satuan || '-', row.nama_pengisi || '-', row.keterangan || '-']),
      theme: 'grid',
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [0, 80, 40], textColor: [255, 255, 255] }
    });
    addReportPdfFooters(doc, pageWidth, pageHeight);
    doc.save(`Barang_${jenis === 'masuk' ? 'Masuk' : 'Keluar'}_${report.month}.pdf`);
  } catch (error) {
    Swal.fire('Gagal mengunduh PDF', error.message || 'Silakan coba lagi.', 'error');
  }
}

function getStokExpenseExportRows() {
  const report = window._stokGudangReport;
  if (!report?.expenseRows) throw new Error('Tampilkan laporan periode terlebih dahulu.');
  if (!report.expenseRows.length) throw new Error('Tidak ada barang keluar pada rentang tanggal ini.');
  return report;
}

function downloadStokExpenseExcel() {
  try {
    const report = getStokExpenseExportRows();
    if (!window.XLSX) throw new Error('Library Excel belum termuat. Muat ulang halaman lalu coba lagi.');
    const rows = report.expenseRows.map((item, i) => ({
      No: i + 1, Kode: item.kode || '-', 'Nama Barang': item.nama, Satuan: item.satuan,
      'Harga Satuan (Rp)': item.harga ?? '', 'Jumlah Keluar': item.jumlah, 'Total Biaya (Rp)': item.biaya ?? ''
    }));
    rows.push({ No: '', Kode: '', 'Nama Barang': '', Satuan: '', 'Harga Satuan (Rp)': '', 'Jumlah Keluar': 'TOTAL', 'Total Biaya (Rp)': report.expenseRows.reduce((sum, item) => sum + (item.biaya ?? 0), 0) });
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows), 'Biaya Barang Keluar');
    XLSX.writeFile(workbook, `Biaya_Barang_Keluar_${report.expenseFrom}_${report.expenseTo}.xlsx`);
  } catch (error) { Swal.fire('Gagal mengunduh Excel', error.message, 'error'); }
}

function downloadStokExpensePDF() {
  try {
    const report = getStokExpenseExportRows();
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const width = doc.internal.pageSize.getWidth();
    const height = doc.internal.pageSize.getHeight();
    addReportPdfHeader(doc, 'BIAYA BARANG KELUAR', report.expenseFrom, width);
    doc.setFontSize(9);
    doc.text(`Periode ${report.expenseFrom} sampai ${report.expenseTo}`, 12, 35);
    doc.autoTable({ startY: 40, margin: { left: 12, right: 12, bottom: 12 },
      head: [['No', 'Kode', 'Nama Barang', 'Satuan', 'Harga Satuan', 'Jumlah Keluar', 'Total Biaya']],
      body: report.expenseRows.map((item, i) => [i + 1, item.kode || '-', item.nama, item.satuan,
        item.harga === null ? 'Belum diisi' : formatRupiahStok(item.harga), formatNumberStok(item.jumlah),
        item.biaya === null ? 'Harga belum tersedia' : formatRupiahStok(item.biaya)]),
      foot: [[{ content: 'Total Biaya', colSpan: 6, styles: { halign: 'right', fontStyle: 'bold' } }, formatRupiahStok(report.expenseRows.reduce((sum, item) => sum + (item.biaya ?? 0), 0))]],
      theme: 'grid', styles: { fontSize: 8, cellPadding: 2 }, headStyles: { fillColor: [0, 80, 40], textColor: [255, 255, 255] }
    });
    addReportPdfFooters(doc, width, height);
    doc.save(`Biaya_Barang_Keluar_${report.expenseFrom}_${report.expenseTo}.pdf`);
  } catch (error) { Swal.fire('Gagal mengunduh PDF', error.message, 'error'); }
}

let stokSummaryMobileItems = [];

function renderStokSummaryMobile() {
  const list = document.getElementById('stok_summary_mobile_list');
  const search = document.getElementById('stok_summary_search');
  const pageSize = document.getElementById('stok_summary_page_size');
  const count = document.getElementById('stok_summary_mobile_count');
  if (!list || !search || !pageSize) return;
  const query = search.value.trim().toLocaleLowerCase('id-ID');
  const filtered = stokSummaryMobileItems.filter(item => `${item.nama} ${item.kode} ${item.satuan}`.toLocaleLowerCase('id-ID').includes(query));
  const limit = pageSize.value === 'all' ? filtered.length : Number(pageSize.value) || 10;
  const visible = filtered.slice(0, limit);
  list.replaceChildren();
  visible.forEach((item, index) => {
    const card = document.createElement('details');
    card.className = 'stok-summary-mobile-item';
    const endingColor = item.stokAkhir < 0 ? '#B54836' : '#13724F';
    card.innerHTML = `<summary><span class="stok-summary-mobile-name"><strong>${escapeHtml(item.nama)}</strong><small>Kode ${escapeHtml(item.kode || '-')} · ${escapeHtml(item.satuan || '-')}</small></span><span class="stok-summary-mobile-ending" style="color:${endingColor}"><small>Stok akhir</small><strong>${formatNumberStok(item.stokAkhir)}</strong></span></summary><div class="stok-summary-mobile-detail"><span>Stok awal<strong>${formatNumberStok(item.stokAwal)}</strong></span><span>Masuk<strong>${formatNumberStok(item.masuk)}</strong></span><span>Keluar<strong>${formatNumberStok(item.keluar)}</strong></span></div>`;
    list.appendChild(card);
  });
  if (!visible.length) list.innerHTML = '<p class="stok-summary-mobile-empty">Barang tidak ditemukan.</p>';
  if (count) count.textContent = `Menampilkan ${visible.length} dari ${filtered.length} barang`;
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('stok_summary_search')?.addEventListener('input', renderStokSummaryMobile);
  document.getElementById('stok_summary_page_size')?.addEventListener('change', renderStokSummaryMobile);
});

async function loadStokGudangReport(quiet = false) {
  const loading = document.getElementById('stok_loading');
  const empty = document.getElementById('stok_empty');
  const content = document.getElementById('stok_report_content');
  const monthInput = document.getElementById('filter_stok_bulan');
  if (!monthInput.value) monthInput.value = getLocalDateStr().slice(0, 7);
  loading.style.display = 'flex';
  empty.style.display = 'none';
  content.style.display = 'none';

  try {
    if (window._stokNamaBarangReady) await window._stokNamaBarangReady;
    const bounds = getStokMonthBounds(monthInput.value);
    const expenseFrom = document.getElementById('stok_expense_from');
    const expenseTo = document.getElementById('stok_expense_to');
    if (expenseFrom) expenseFrom.value = bounds.start;
    if (expenseTo) expenseTo.value = bounds.end;
    const reportYear = bounds.month.slice(0, 4);
    const yearStart = `${reportYear}-01-01`;
    const yearEnd = `${reportYear}-12-31`;
    const dashboardRange = currentStokGudangView === 'dashboard'
      ? getStokDashboardDateRange(bounds.month)
      : { start: bounds.start, end: bounds.end };
    const selectedExpenseEnd = expenseTo?.value || yearEnd;
    const queryEnd = [dashboardRange.end, yearEnd, selectedExpenseEnd].sort().at(-1);
    const { data, error } = await _supa
      .from('data_stok_gudang')
      .select('*')
      .lte('tanggal', queryEnd)
      .order('tanggal', { ascending: true })
      .order('created_at', { ascending: true });
    if (error) throw error;

    const allRows = Array.isArray(data) ? data : [];
    window._stokGudangReport = window._stokGudangReport || {};
    window._stokGudangReport.allRows = allRows;
    const monthRows = allRows.filter(row => row.tanggal >= bounds.start && row.tanggal <= bounds.end);
    const dashboardRows = allRows.filter(row => row.tanggal >= dashboardRange.start && row.tanggal <= dashboardRange.end);
    const selectedMonthLabel = new Date(`${bounds.month}-01T00:00:00`).toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
    document.getElementById('stok_in_period_badge').textContent = selectedMonthLabel;
    document.getElementById('stok_out_period_badge').textContent = selectedMonthLabel;
    const groups = new Map();
    const masterSelect = document.getElementById('stok_nama_barang');
    const masterItems = [...(masterSelect?._stokBarangByNama?.values() || [])];
    masterItems.forEach(item => {
      const nama = String(item.nama || '').trim();
      const satuan = String(item.satuan || '').trim();
      const key = `${nama.toLocaleLowerCase('id-ID')}|${satuan.toLocaleLowerCase('id-ID')}`;
      groups.set(key, {
        nama,
        kode: String(item.kode || '').trim(),
        satuan,
        stokAwal: item.hasStokAwal ? Number(item.stokAwal) || 0 : 0,
        masuk: 0,
        keluar: 0,
        stokAkhir: 0,
        hasMasterStokAwal: Boolean(item.hasStokAwal),
        masterStokAwal: item.hasStokAwal ? Number(item.stokAwal) || 0 : 0
      });
    });
    allRows.forEach(row => {
      if (!row.tanggal || row.tanggal > yearEnd) return;
      const nama = String(row.nama_barang || '').trim();
      const kode = String(row.kode_barang || '').trim();
      const satuan = String(row.satuan || '').trim();
      const key = `${nama.toLocaleLowerCase('id-ID')}|${satuan.toLocaleLowerCase('id-ID')}`;
      if (!groups.has(key)) groups.set(key, { nama, kode, satuan, stokAwal: 0, masuk: 0, keluar: 0, stokAkhir: 0, hasMasterStokAwal: false, masterStokAwal: 0 });
      const summary = groups.get(key);
      if (!summary.kode && kode) summary.kode = kode;
      const isLegacyOpeningEntry = String(row.keterangan || '').trim().toLocaleLowerCase('id-ID').startsWith('stok awal');
      if (summary.hasMasterStokAwal && summary.masterStokAwal > 0 && isLegacyOpeningEntry) return;
      const amount = Number(row.jumlah) || 0;
      const incoming = String(row.jenis_transaksi || '').toLowerCase() === 'masuk';
      if (row.tanggal < yearStart) {
        summary.stokAwal += incoming ? amount : -amount;
      } else if (incoming) {
        summary.masuk += amount;
      } else {
        summary.keluar += amount;
      }
    });
    const items = [...groups.values()].map(item => ({
      ...item,
      stokAkhir: item.stokAwal + item.masuk - item.keluar
    })).sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
    const expenseRows = buildStokExpenseRows(monthRows, masterItems);
    window._stokGudangReport = { ...bounds, year: reportYear, yearStart, yearEnd, dashboardRange, items, expenseRows, allRows, monthRows, dashboardRows };
    loading.style.display = 'none';
    renderStokUsageDashboard(dashboardRows);
    renderStokAdditionalCharts(dashboardRows, bounds.month, dashboardRange);

    empty.textContent = monthRows.length ? '' : 'Belum ada transaksi gudang pada periode ini.';
    empty.style.display = monthRows.length || currentStokGudangView === 'dashboard' ? 'none' : 'block';
    document.getElementById('stok_summary_count').textContent = `${items.length} barang`;
    const summaryBody = document.getElementById('stok_summary_tbody');
    stokSummaryMobileItems = items;
    renderStokSummaryMobile();
    summaryBody.replaceChildren();
    items.forEach((item, index) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td class="td-no" data-label="No">${String(index + 1).padStart(2, '0')}</td>
        <td data-label="Kode">${escapeHtml(item.kode || '-')}</td>
        <td data-label="Nama Barang">${escapeHtml(item.nama)}</td>
        <td data-label="Satuan">${escapeHtml(item.satuan)}</td>
        <td class="stok-summary-number" data-label="Stok Awal">${formatNumberStok(item.stokAwal)}</td>
        <td class="stok-summary-number" data-label="Masuk">${formatNumberStok(item.masuk)}</td>
        <td class="stok-summary-number" data-label="Keluar">${formatNumberStok(item.keluar)}</td>
        <td class="stok-summary-number is-ending" data-label="Stok Akhir" style="color:${item.stokAkhir < 0 ? '#F08060' : 'var(--emerald)'};">${formatNumberStok(item.stokAkhir)}</td>`;
      summaryBody.appendChild(tr);
    });

    renderStokExpenseTable(expenseRows);
    if (window._stokGudangReport) {
      window._stokGudangReport.expenseFrom = bounds.start;
      window._stokGudangReport.expenseTo = bounds.end;
    }
    renderStokGudangMovementTable('stok_in_tbody', monthRows.filter(row => String(row.jenis_transaksi || '').toLowerCase() === 'masuk'));
    renderStokGudangMovementTable('stok_out_tbody', monthRows.filter(row => String(row.jenis_transaksi || '').toLowerCase() === 'keluar'));
    content.style.display = 'block';
    return window._stokGudangReport;
  } catch (error) {
    loading.style.display = 'none';
    const message = String(error?.message || 'Periksa tabel Supabase dan izinnya.');
    const missingTable = error?.code === 'PGRST205' || /could not find the table .*data_stok_gudang/i.test(message);
    Swal.fire(
      missingTable ? 'Tabel stok belum dibuat' : 'Gagal memuat stok gudang',
      missingTable
        ? 'Jalankan file setup_stok_gudang.sql di Supabase > SQL Editor, lalu muat ulang halaman.'
        : message,
      'error'
    );
    return null;
  }
}

async function downloadStokGudangPDF() {
  try {
    const report = window._stokGudangReport || await loadStokGudangReport(true);
    if (!report) return;
    if (!report.items.length) {
      Swal.fire('Data kosong', 'Ringkasan stok belum memiliki data untuk diunduh.', 'info');
      return;
    }
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    addReportPdfHeader(doc, 'RINGKASAN STOK PER BARANG', String(report.year), pageW);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(70, 70, 70);
    doc.text(`Saldo kumulatif 1 Januari–31 Desember ${report.year}`, 12, 35);
    doc.autoTable({
      startY: 40,
      margin: { left: 12, right: 12, bottom: 12 },
      head: [['No', 'Kode', 'Nama Barang', 'Satuan', 'Stok Awal', 'Masuk', 'Keluar', 'Stok Akhir']],
      body: report.items.map((item, index) => [String(index + 1), item.kode || '-', item.nama, item.satuan,
        formatNumberStok(item.stokAwal), formatNumberStok(item.masuk),
        formatNumberStok(item.keluar), formatNumberStok(item.stokAkhir)]),
      theme: 'grid', styles: { fontSize: 8, cellPadding: 2.5 },
      headStyles: { fillColor: [0, 80, 40], textColor: [255, 255, 255] }
    });
    addReportPdfFooters(doc, pageW, pageH);
    doc.save(`Ringkasan_Stok_${report.year}.pdf`);
  } catch (error) {
    Swal.fire('Gagal membuat PDF stok', error.message || 'Periksa koneksi data.', 'error');
  }
}

function downloadStokSummaryExcel() {
  try {
    const report = window._stokGudangReport;
    if (!report) throw new Error('Tampilkan data laporan terlebih dahulu.');
    if (!report.items.length) throw new Error('Ringkasan stok belum memiliki data untuk diunduh.');
    if (!window.XLSX) throw new Error('Library Excel belum termuat. Muat ulang halaman lalu coba lagi.');
    const rows = report.items.map((item, index) => ({
      No: index + 1,
      Kode: item.kode || '-',
      'Nama Barang': item.nama,
      Satuan: item.satuan,
      'Stok Awal': item.stokAwal,
      Masuk: item.masuk,
      Keluar: item.keluar,
      'Stok Akhir': item.stokAkhir
    }));
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.json_to_sheet(rows);
    sheet['!cols'] = [{ wch: 7 }, { wch: 10 }, { wch: 30 }, { wch: 12 }, { wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 14 }];
    XLSX.utils.book_append_sheet(workbook, sheet, 'Ringkasan Stok');
    XLSX.writeFile(workbook, `Ringkasan_Stok_${report.year}.xlsx`);
  } catch (error) {
    Swal.fire('Gagal mengunduh Excel', error.message || 'Periksa data laporan.', 'error');
  }
}

/* ==========================================
   DATA P5M — LOAD & RENDER TABLE
   ========================================== */
async function loadDataP5M() {
  const dari    = document.getElementById('filter_dari').value;
  const sampai  = document.getElementById('filter_sampai').value;
  if (dari && sampai && dari > sampai) {
    Swal.fire('Rentang tanggal belum benar', 'Tanggal awal tidak boleh melewati tanggal akhir.', 'warning');
    return;
  }

  document.getElementById('datap5m_loading').style.display = 'flex';
  document.getElementById('datap5m_empty').style.display   = 'none';
  document.getElementById('datap5m_table_wrapper').style.display = 'none';

  let query = _supa
    .from('data_p5m')
    .select('*')
    .order('tanggal', { ascending: false })
    .order('created_at', { ascending: false });

  if (dari)   query = query.gte('tanggal', dari);
  if (sampai) query = query.lte('tanggal', sampai);

  const { data, error } = await query;

  document.getElementById('datap5m_loading').style.display = 'none';

  if (error) {
    Swal.fire('Error', 'Gagal memuat data: ' + error.message, 'error');
    return;
  }

  document.getElementById('datap5m_count').textContent = `${data.length} data`;

  if (data.length === 0) {
    document.getElementById('datap5m_empty').style.display = 'block';
    return;
  }

  document.getElementById('datap5m_table_wrapper').style.display = 'block';
  const tbody = document.getElementById('datap5m_tbody');
  tbody.innerHTML = '';

  data.forEach((row, i) => {
    const kesehatan = row.status_kesehatan || '-';
    const badgeClass = kesehatan === 'Fit' ? 'badge-fit' : 'badge-kurang-fit';
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="td-no">${String(i + 1).padStart(2,'0')}</td>
      <td>${escapeHtml(formatTanggal(row.tanggal))}</td>
      <td style="font-weight:500;">${escapeHtml(row.nama || '-')}</td>
      <td style="color:var(--text-muted);font-size:0.75rem;">${escapeHtml(row.nik || '-')}</td>
      <td>${escapeHtml(row.jabatan || '-')}</td>
      <td style="text-align:center;">${escapeHtml(row.jam_tidur != null ? row.jam_tidur + ' jam' : '-')}</td>
      <td><span class="${badgeClass}">${escapeHtml(kesehatan)}</span></td>
      <td style="text-align:center;">${escapeHtml(row.konsumsi_obat || '-')}</td>
      <td><button class="btn-pdf" type="button"><i class="bi bi-eye"></i> Lihat</button></td>
    `;
    tr.querySelector('.btn-pdf').addEventListener('click', () => viewP5M(row));
    tbody.appendChild(tr);
  });
}

function parseChecklistTools(raw) {
  if (!raw) return [];
  try {
    const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object') {
      return Object.entries(value).map(([nama, status]) =>
        status && typeof status === 'object' ? { nama, ...status } : { nama, status }
      );
    }
  } catch (error) {
    console.warn('Laporan checklist: tools_status tidak valid.', error);
  }
  return [];
}

async function loadDataChecklist() {
  const loading = document.getElementById('datachecklist_loading');
  const empty = document.getElementById('datachecklist_empty');
  const table = document.getElementById('datachecklist_table_wrapper');
  loading.style.display = 'flex';
  empty.style.display = 'none';
  table.style.display = 'none';

  let query = _supa.from('data_checklist').select('*').order('tanggal', { ascending: false });
  const dari = document.getElementById('filter_checklist_dari').value;
  const sampai = document.getElementById('filter_checklist_sampai').value;
  if (dari) query = query.gte('tanggal', dari);
  if (sampai) query = query.lte('tanggal', sampai);

  const { data, error } = await query;
  loading.style.display = 'none';
  if (error) {
    Swal.fire('Gagal memuat laporan', error.message, 'error');
    return;
  }

  const rows = Array.isArray(data) ? data : [];
  document.getElementById('datachecklist_count').textContent = `${rows.length} data`;
  if (!rows.length) {
    empty.style.display = 'block';
    return;
  }

  const tbody = document.getElementById('datachecklist_tbody');
  tbody.replaceChildren();
  rows.forEach((row, i) => {
    const tools = parseChecklistTools(row.tools_status);
    const broken = tools.filter(item => /rusak|tidak layak/i.test(String(item.status || ''))).length;
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="td-no">${String(i + 1).padStart(2, '0')}</td>
      <td>${escapeHtml(formatTanggal(row.tanggal))}</td>
      <td>${escapeHtml(row.area || '-')}</td>
      <td style="font-weight:500;">${escapeHtml(row.nama || '-')}</td>
      <td style="color:var(--text-muted);font-size:0.75rem;">${escapeHtml(row.nik || '-')}</td>
      <td>${escapeHtml(row.jabatan || '-')}</td>
      <td>${tools.length} tools${broken ? ` · <span style="color:#F08060;">${broken} tidak layak</span>` : ''}</td>
      <td><div style="display:flex;gap:6px;flex-wrap:wrap;">
        <button class="btn-pdf btn-checklist-detail" type="button"><i class="bi bi-eye"></i> Detail</button>
        <button class="btn-pdf btn-checklist-pdf" type="button"><i class="bi bi-file-earmark-pdf"></i> PDF</button>
      </div></td>`;
    tr.querySelector('.btn-checklist-detail').addEventListener('click', () => viewChecklist(row));
    tr.querySelector('.btn-checklist-pdf').addEventListener('click', () => downloadChecklistPDF(row));
    tbody.appendChild(tr);
  });
  table.style.display = 'block';
}

function viewChecklist(row) {
  const tools = parseChecklistTools(row.tools_status);
  const toolRows = tools.length ? tools.map((item, i) => {
    const name = item.nama || item.nama_tool || item.tool || `Tools ${i + 1}`;
    const status = item.status || '-';
    const color = /rusak|tidak layak/i.test(String(status)) ? '#f08060' : '#2ecc8e';
    return `<tr><td style="padding:8px;border-bottom:1px solid #ddd;">${escapeHtml(name)}</td><td style="padding:8px;border-bottom:1px solid #ddd;color:${color};font-weight:600;">${escapeHtml(status)}</td></tr>`;
  }).join('') : '<tr><td colspan="2">Tidak ada rincian tools.</td></tr>';
  const signatureUrl = typeof row.signature_url === 'string' &&
    (row.signature_url.startsWith('https://') || row.signature_url.startsWith('data:image/'))
    ? row.signature_url : '';
  const signature = signatureUrl
    ? `<img src="${escapeHtml(signatureUrl)}" alt="TTD pemeriksa" style="max-width:260px;max-height:110px;object-fit:contain;background:#fff;padding:6px;border-radius:6px;">`
    : '<span style="color:#888;">TTD tidak tersedia</span>';
  const html = `
    <div style="text-align:left;font-size:14px;">
      <div><b>Tanggal:</b> ${escapeHtml(formatTanggal(row.tanggal))}</div>
      <div><b>Area / Unit:</b> ${escapeHtml(row.area || '-')}</div>
      <div><b>Nama:</b> ${escapeHtml(row.nama || '-')}</div>
      <div><b>NIK:</b> ${escapeHtml(row.nik || '-')}</div>
      <div><b>Jabatan:</b> ${escapeHtml(row.jabatan || '-')}</div>
      <div style="margin:14px 0 6px;font-weight:700;">Daftar Tools</div>
      <table style="width:100%;border-collapse:collapse;"><thead><tr><th style="text-align:left;padding:8px;background:#f3f4f4;">Nama Tools</th><th style="text-align:left;padding:8px;background:#f3f4f4;">Status</th></tr></thead><tbody>${toolRows}</tbody></table>
      <div style="margin-top:12px;"><b>Catatan:</b> ${escapeHtml(row.catatan || '-')}</div>
      <div style="margin-top:14px;"><b>TTD Pemeriksa</b><br>${signature}</div>
    </div>`;
  Swal.fire({ title: 'Detail Checklist Tools', html, width: 720, confirmButtonText: 'Tutup' });
}

async function loadChecklistSignatureData(signatureValue) {
  if (typeof signatureValue !== 'string' || !signatureValue) return null;
  if (signatureValue.startsWith('data:image/')) return signatureValue;

  try {
    const parsed = new URL(signatureValue, window.location.href);
    const match = parsed.pathname.match(/\/storage\/v1\/object\/(?:public|sign)\/([^/]+)\/(.+)$/);
    if (parsed.hostname.endsWith('.supabase.co') && match) {
      const bucket = decodeURIComponent(match[1]);
      const objectPath = match[2].split('/').map(part => decodeURIComponent(part)).join('/');
      const { data: blob, error } = await _supa.storage.from(bucket).download(objectPath);
      if (!error && blob) {
        return await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error('TTD gagal dibaca dari Storage.'));
          reader.readAsDataURL(blob);
        });
      }
    }
  } catch (error) {
    console.warn('PDF checklist: unduhan TTD dari Storage gagal.', error);
  }

  try {
    const response = await fetch(signatureValue, {
      headers: signatureValue.includes('.supabase.co')
        ? { apikey: SUPABASE_ANON, Authorization: `Bearer ${SUPABASE_ANON}` }
        : undefined
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('TTD gagal dikonversi.'));
      reader.readAsDataURL(blob);
    });
  } catch (error) {
    console.warn('PDF checklist: TTD tidak bisa dimuat.', error);
    return null;
  }
}

async function loadSupervisorSignatureFromP5M(dateValue, supervisorName) {
  if (!dateValue || !supervisorName || supervisorName === '—') return null;
  try {
    const { data, error } = await _supa
      .from('data_p5m')
      .select('nama, signature_url, created_at')
      .eq('tanggal', dateValue)
      .order('created_at', { ascending: false });
    if (error) throw error;

    const targetName = supervisorName.trim().toLocaleLowerCase('id-ID');
    const supervisorRow = (data || []).find(item =>
      String(item.nama || '').trim().toLocaleLowerCase('id-ID') === targetName && item.signature_url
    );
    return supervisorRow ? await loadChecklistSignatureData(supervisorRow.signature_url) : null;
  } catch (error) {
    console.warn('PDF checklist: gagal mengambil TTD pengawas dari P5M.', error);
    return null;
  }
}

async function generateChecklistPDFDocument(row) {
  try {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageW = 210;
    const pageH = 297;
    const margin = 10;
    const tableW = pageW - margin * 2;
    const tools = parseChecklistTools(row.tools_status);
    const area = String(row.area || '').trim();
    const areaLower = area.toLowerCase();
    const supervisorName = areaLower === 'pit utara' ? 'Riswan' :
      areaLower === 'pit selatan' ? 'Slamet' : '—';

    // Header putih dengan logo PT GAM.
    doc.setFillColor(255, 255, 255);
    doc.rect(0, 0, pageW, 30, 'F');
    doc.setDrawColor(0, 80, 40);
    doc.setLineWidth(0.8);
    doc.line(margin, 29, pageW - margin, 29);
    try { doc.addImage(PTGAM_LOGO_DATA_URL, 'PNG', margin, 5, 35, 20); } catch (error) {
      console.warn('Logo PT GAM tidak bisa dimasukkan ke PDF checklist.', error);
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(20, 20, 20);
    doc.text('LAPORAN CHECKLIST TOOLS', pageW / 2, 13, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text('PT Ganda Alam Makmur', pageW / 2, 20, { align: 'center' });

    doc.setFontSize(9);
    doc.text(`Tanggal: ${formatTanggal(row.tanggal)}`, margin, 37);
    doc.text(`Area / Unit: ${area || '-'}`, 108, 37);
    doc.text(`Nama Pemeriksa: ${row.nama || '-'}`, margin, 44);
    doc.text(`NIK: ${row.nik || '-'}`, 108, 44);
    doc.text(`Jabatan: ${row.jabatan || '-'}`, margin, 51);

    const tableX = margin;
    const tableTop = 58;
    const headerH = 7;
    const tableBottom = 224;
    const rowCount = tools.length;
    const rowH = rowCount ? Math.min(6.2, (tableBottom - tableTop - headerH) / rowCount) : 6.2;
    const fontSize = rowH < 3.4 ? 4.8 : rowH < 4.2 ? 5.5 : rowH < 5 ? 6.2 : 7;
    const noW = 10;
    const statusW = 35;
    const nameX = tableX + noW + 2;
    const nameW = tableW - noW - statusW - 5;

    // Tabel manual supaya seluruh daftar tetap berada di satu halaman portrait.
    doc.setFillColor(0, 80, 40);
    doc.rect(tableX, tableTop, tableW, headerH, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(255, 255, 255);
    doc.text('No', tableX + 2, tableTop + 4.8);
    doc.text('Nama Tools', nameX, tableTop + 4.8);
    doc.text('Status', tableX + tableW - 2, tableTop + 4.8, { align: 'right' });

    tools.forEach((item, index) => {
      const y = tableTop + headerH + index * rowH;
      const rawName = String(item.nama || item.nama_tool || item.tool || `Tools ${index + 1}`);
      const nameLines = doc.splitTextToSize(rawName, nameW);
      const name = nameLines.length > 1 ? `${nameLines[0].slice(0, -1)}…` : nameLines[0];
      const status = String(item.status || '-');
      doc.setDrawColor(190, 190, 190);
      doc.setLineWidth(0.2);
      doc.rect(tableX, y, tableW, rowH);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(fontSize);
      doc.setTextColor(20, 20, 20);
      const baseline = y + rowH / 2 + fontSize / 3.4;
      doc.text(String(index + 1), tableX + 2, baseline);
      doc.text(name, nameX, baseline, { maxWidth: nameW });
      doc.setTextColor(/rusak|tidak layak/i.test(status) ? 170 : 20, /rusak|tidak layak/i.test(status) ? 45 : 20, /rusak|tidak layak/i.test(status) ? 35 : 20);
      doc.text(status, tableX + tableW - 2, baseline, { align: 'right' });
    });

    // Catatan dan dua kolom pengesahan berada di bagian bawah halaman.
    doc.setDrawColor(0, 80, 40);
    doc.setLineWidth(0.4);
    doc.line(margin, 230, pageW - margin, 230);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(20, 20, 20);
    doc.text('Catatan:', margin, 236);
    doc.setFont('helvetica', 'normal');
    const noteLines = doc.splitTextToSize(String(row.catatan || '-'), tableW).slice(0, 2);
    doc.text(noteLines, margin, 241);

    const sigY = 254;
    const sigH = 23;
    const sigW = 82;
    const leftSigX = margin;
    const rightSigX = pageW - margin - sigW;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text('Diperiksa oleh', leftSigX, 251);
    doc.text('Disetujui oleh Pengawas', rightSigX, 251);
    doc.setDrawColor(130, 130, 130);
    doc.setLineWidth(0.3);
    doc.rect(leftSigX, sigY, sigW, sigH);
    doc.rect(rightSigX, sigY, sigW, sigH);

    const signatureData = await loadChecklistSignatureData(row.signature_url);
    if (signatureData) {
      try {
        const props = doc.getImageProperties(signatureData);
        const maxW = sigW - 4;
        const maxH = sigH - 4;
        const scale = Math.min(maxW / props.width, maxH / props.height);
        const drawW = props.width * scale;
        const drawH = props.height * scale;
        const imageFormat = signatureData.startsWith('data:image/jpeg') ? 'JPEG' :
          signatureData.startsWith('data:image/webp') ? 'WEBP' : 'PNG';
        doc.addImage(signatureData, imageFormat, leftSigX + (sigW - drawW) / 2,
          sigY + (sigH - drawH) / 2, drawW, drawH);
      } catch (error) {
        console.warn('PDF checklist: jsPDF gagal menampilkan TTD pemeriksa.', error);
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(7);
        doc.text('TTD tidak tersedia', leftSigX + sigW / 2, sigY + 12, { align: 'center' });
      }
    } else {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(7);
      doc.text('TTD tidak tersedia', leftSigX + sigW / 2, sigY + 12, { align: 'center' });
    }

    const approvalSignatureData = await loadSupervisorSignatureFromP5M(row.tanggal, supervisorName);
    if (approvalSignatureData) {
      try {
        const props = doc.getImageProperties(approvalSignatureData);
        const maxW = sigW - 4;
        const maxH = sigH - 4;
        const scale = Math.min(maxW / props.width, maxH / props.height);
        const drawW = props.width * scale;
        const drawH = props.height * scale;
        const imageFormat = approvalSignatureData.startsWith('data:image/jpeg') ? 'JPEG' :
          approvalSignatureData.startsWith('data:image/webp') ? 'WEBP' : 'PNG';
        doc.addImage(approvalSignatureData, imageFormat, rightSigX + (sigW - drawW) / 2,
          sigY + (sigH - drawH) / 2, drawW, drawH);
      } catch (error) {
        console.warn('PDF checklist: jsPDF gagal menampilkan TTD pengawas.', error);
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(6.5);
        doc.text('TTD pengawas gagal dimuat', rightSigX + sigW / 2, sigY + 12, { align: 'center' });
      }
    } else {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(6.5);
      doc.text('TTD P5M belum ditemukan', rightSigX + sigW / 2, sigY + 12, { align: 'center' });
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(String(row.nama || 'Pemeriksa'), leftSigX, 283);
    doc.text(supervisorName, rightSigX, 283);
    doc.setFontSize(6);
    doc.setTextColor(110, 110, 110);
    doc.text('Halaman 1 dari 1', pageW - margin, 291, { align: 'right' });

    return doc;
  } catch (error) {
    console.error('Gagal membuat PDF checklist.', error);
    throw error;
  }
}

async function downloadChecklistPDF(row) {
  try {
    const doc = await generateChecklistPDFDocument(row);
    doc.save(`Checklist_Tools_${row.tanggal || 'nodate'}.pdf`);
  } catch (error) {
    Swal.fire('Gagal membuat PDF', error.message || 'Periksa data checklist.', 'error');
  }
}

function formatTanggal(str) {
  if (!str) return '-';
  const d = new Date(str);
  return d.toLocaleDateString('id-ID', { day:'2-digit', month:'long', year:'numeric' });
}

/* ==========================================
   VIEW MODAL P5M
   ========================================== */
async function viewP5M(row) {
  window._previewRow = row;

  const set = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val || '—';
  };

  const docNo = `P5M-${row.nik || 'XXX'}-${(row.tanggal || '').replace(/-/g,'')}`;
  const createdAt = row.created_at ? new Date(row.created_at).toLocaleString('id-ID') : '—';
  set('prev_nodoc', `No. Dokumen: ${docNo}   ·   Dibuat: ${createdAt}`);
  set('prev_tanggal', formatTanggal(row.tanggal));
  set('prev_nama', row.nama);
  set('prev_nik', row.nik);
  set('prev_jabatan', row.jabatan);
  set('prev_materi', row.materi);
  set('prev_jamtidur', row.jam_tidur != null ? row.jam_tidur + ' Jam' : '—');
  set('prev_kesehatan', row.status_kesehatan);
  set('prev_obat', row.konsumsi_obat);
  set('prev_rincian', row.rincian_obat);
  set('prev_tindakan', row.tindakan_pengawas);
  set('prev_catatan', row.catatan);
  set('prev_sig_nama', row.nama);
  set('prev_docid', docNo);

  const setImage = (img, empty, src, emptyText) => {
    img.removeAttribute('src');
    img.style.display = 'none';
    empty.textContent = emptyText;
    empty.style.display = 'block';
    if (!src || typeof src !== 'string') return;
    img.onload = () => { img.style.display = 'block'; empty.style.display = 'none'; };
    img.onerror = () => { img.style.display = 'none'; empty.textContent = 'Gambar gagal dimuat'; empty.style.display = 'block'; };
    img.src = src;
  };

  setImage(
    document.getElementById('prev_signature'),
    document.getElementById('prev_sig_empty'),
    row.signature_url,
    'Tidak ada tanda tangan'
  );

  // Ambil data pada tanggal yang sama agar foto dan pengesahan foreman
  // tetap tampil saat modal dibuka dari baris karyawan lain.
  let dayRows = [row];
  try {
    const { data, error } = await _supa.from('data_p5m').select('*').eq('tanggal', row.tanggal).order('created_at', { ascending: true });
    if (error) throw error;
    if (Array.isArray(data) && data.length) dayRows = data;
  } catch (error) {
    console.warn('Preview P5M: gagal mengambil data grup tanggal.', error);
  }

  const foremen = dayRows.filter(item => /foreman/i.test(String(item.jabatan || '')));
  const photoUrls = [];
  foremen.forEach(item => {
    try {
      const parsed = typeof item.foto_urls === 'string' ? JSON.parse(item.foto_urls) : item.foto_urls;
      if (Array.isArray(parsed)) photoUrls.push(...parsed.filter(url => typeof url === 'string'));
    } catch (error) {
      console.warn('Preview P5M: foto_urls tidak valid.', error);
    }
  });

  const docsSection = document.getElementById('prev_docs_section');
  const docsGrid = document.getElementById('prev_docs_grid');
  const docsEmpty = document.getElementById('prev_docs_empty');
  docsGrid.replaceChildren();
  const uniquePhotos = [...new Set(photoUrls)];
  docsSection.style.display = uniquePhotos.length || foremen.length ? 'block' : 'none';
  docsEmpty.style.display = uniquePhotos.length ? 'none' : 'block';
  uniquePhotos.forEach((url, index) => {
    const card = document.createElement('div');
    card.style.cssText = 'border:1px solid var(--gold-border);border-radius:8px;padding:8px;background:rgba(4,9,10,0.6);';
    const img = document.createElement('img');
    img.alt = `Dokumentasi ${index + 1}`;
    img.loading = 'lazy';
    img.style.cssText = 'width:100%;height:150px;object-fit:contain;background:#fff;border-radius:5px;';
    const caption = document.createElement('div');
    caption.textContent = `Foto ${index + 1}`;
    caption.style.cssText = 'font-size:0.7rem;color:var(--text-muted);margin-top:6px;';
    img.onerror = () => { img.style.display = 'none'; caption.textContent = `Foto ${index + 1} gagal dimuat`; };
    img.src = url;
    card.append(img, caption);
    docsGrid.appendChild(card);
  });

  const approvalGrid = document.getElementById('prev_approval_grid');
  const approvalEmpty = document.getElementById('prev_approval_empty');
  approvalGrid.replaceChildren();
  approvalEmpty.style.display = foremen.length ? 'none' : 'block';
  foremen.slice(0, 3).forEach(foreman => {
    const card = document.createElement('div');
    card.style.cssText = 'border:1px solid var(--gold-border);border-radius:var(--radius-md);padding:12px;background:rgba(4,9,10,0.6);';
    const nameLabel = document.createElement('div');
    nameLabel.className = 'prev-label';
    nameLabel.textContent = 'Nama Pengawas';
    const name = document.createElement('div');
    name.className = 'prev-value';
    name.textContent = foreman.approval_nama || foreman.nama_pengawas || foreman.nama || '—';
    const signatureLabel = document.createElement('div');
    signatureLabel.className = 'prev-label';
    signatureLabel.style.marginTop = '12px';
    signatureLabel.textContent = 'TTD Pengawas (dari absensi Foreman)';
    const signatureBox = document.createElement('div');
    signatureBox.style.cssText = 'height:90px;margin-top:6px;border:1px dashed var(--gold-border);border-radius:6px;background:#fff;display:flex;align-items:center;justify-content:center;overflow:hidden;';
    const signatureImg = document.createElement('img');
    signatureImg.alt = 'Tanda tangan pengawas';
    signatureImg.style.cssText = 'max-width:100%;max-height:100%;object-fit:contain;';
    const signatureEmpty = document.createElement('span');
    signatureEmpty.textContent = 'Belum ada TTD';
    signatureEmpty.style.cssText = 'font-size:0.7rem;color:#888;';
    const approvalSignature = foreman.approval_signature_url || foreman.approval_signature || foreman.ttd_approval_url || foreman.ttd_pengawas_url || foreman.signature_url;
    if (approvalSignature) {
      signatureImg.onload = () => signatureEmpty.remove();
      signatureImg.onerror = () => { signatureImg.remove(); signatureEmpty.textContent = 'TTD gagal dimuat'; };
      signatureImg.src = approvalSignature;
      signatureBox.appendChild(signatureImg);
    }
    signatureBox.appendChild(signatureEmpty);
    const dateLabel = document.createElement('div');
    dateLabel.className = 'prev-label';
    dateLabel.style.marginTop = '12px';
    dateLabel.textContent = foreman.approval_tanggal ? 'Tanggal Persetujuan' : 'Tanggal P5M';
    const dateValue = document.createElement('div');
    dateValue.className = 'prev-value';
    const approvalDate = foreman.approval_tanggal || foreman.tanggal;
    dateValue.textContent = approvalDate ? formatTanggal(String(approvalDate).slice(0, 10)) : '—';
    card.append(nameLabel, name, signatureLabel, signatureBox, dateLabel, dateValue);
    approvalGrid.appendChild(card);
  });

  const modal = document.getElementById('modal-p5m-preview');
  modal.style.display = 'block';
  document.body.style.overflow = 'hidden';
}

function closePreview() {
  document.getElementById('modal-p5m-preview').style.display = 'none';
  document.body.style.overflow = '';
}

// Tutup modal kalau klik di luar
document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('modal-p5m-preview').addEventListener('click', function(e) {
    if (e.target === this) closePreview();
  });
});

/* ==========================================
   GENERATE PDF P5M — FORM ABSENSI P5M (GROUP PER TANGGAL)
   ========================================== */
async function generatePDFP5MDocument(row) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  const W = 210, H = 297;
  const margin = 14;
  const colW = W - margin * 2;

  /* ---- Warna ---- */
  const WHITE   = [255, 255, 255];
  const BLACK   = [20, 20, 20];
  const GRAY    = [120, 120, 120];
  const GOLD    = [180, 120, 30];
  const LGRAY   = [210, 210, 210];
  const DKGREEN = [0, 80, 40];

  /* ============================================================
     AMBIL SEMUA DATA P5M PADA TANGGAL YANG SAMA
     ============================================================ */
  const { data: allRows, error: rowsError } = await _supa
    .from('data_p5m')
    .select('*')
    .eq('tanggal', row.tanggal)
    .order('created_at', { ascending: true });
  if (rowsError) throw new Error(`Gagal mengambil data absensi: ${rowsError.message}`);

  const rows = (allRows && allRows.length > 0) ? allRows : [row];

  /* ---- Foreman, pembicara tambahan & materi opsional ---- */
  const foremanRows  = rows.filter(isP5MForeman);
  const foremanNames = [...new Set(foremanRows.map(r => r.nama).filter(Boolean))];
  const materiRows   = rows.filter(r => canFillP5MMateri(r) && String(r.materi || '').trim());
  const uniqueMateri = [...new Set(materiRows.map(r => String(r.materi).trim()))];
  const materiText   = uniqueMateri.length > 0 ? uniqueMateri.join('; ') : '-';
  const speakerNames = [...new Set([...foremanNames, ...materiRows.map(r => r.nama).filter(Boolean)])];
  const pembicara    = speakerNames.length > 0 ? speakerNames.join(', ') : '-';
  const hasForeman   = foremanNames.length > 0;

  /* ---- Helper: konversi gambar ke base64 untuk jsPDF ---- */
  async function loadImgAsDataUrl(urlOrData) {
    if (typeof urlOrData !== 'string' || !urlOrData) return null;
    if (urlOrData.startsWith('data:image/')) return urlOrData;

    try {
      const parsed = new URL(urlOrData, window.location.href);
      const match = parsed.pathname.match(/\/storage\/v1\/object\/(?:public|sign)\/([^/]+)\/(.+)$/);
      if (parsed.hostname.endsWith('.supabase.co') && match) {
        const bucket = decodeURIComponent(match[1]);
        const objectPath = match[2].split('/').map(part => decodeURIComponent(part)).join('/');
        const { data: blob, error } = await _supa.storage.from(bucket).download(objectPath);
        if (!error && blob) {
          return await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error('Gagal membaca file gambar dari Storage.'));
            reader.readAsDataURL(blob);
          });
        }
      }
    } catch (error) {
      console.warn('PDF: download Storage gagal, mencoba URL langsung.', error);
    }

    try {
      const response = await fetch(urlOrData, {
        headers: urlOrData.includes('.supabase.co')
          ? { apikey: SUPABASE_ANON, Authorization: `Bearer ${SUPABASE_ANON}` }
          : undefined
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const blob = await response.blob();
      return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Gagal mengubah gambar ke format PDF.'));
        reader.readAsDataURL(blob);
      });
    } catch (error) {
      console.error('PDF: gambar gagal dimuat.', error);
      return null;
    }
  }

  /* ---- Helper: deteksi format gambar ---- */
  function imgFmt(dataUrl) {
    if (!dataUrl) return 'PNG';
    if (dataUrl.startsWith('data:image/jpeg') || dataUrl.startsWith('data:image/jpg')) return 'JPEG';
    if (dataUrl.startsWith('data:image/webp')) return 'WEBP';
    return 'PNG';
  }

  /* ---- Helper: gambar image ke dalam box PDF ---- */
  async function addImgToBox(doc, urlOrData, x, y, w, h) {
    const data = await loadImgAsDataUrl(urlOrData);
    if (!data) return false;
    try {
      const props = doc.getImageProperties(data);
      const scale = Math.min(w / props.width, h / props.height);
      const drawW = props.width * scale;
      const drawH = props.height * scale;
      const drawX = x + (w - drawW) / 2;
      const drawY = y + (h - drawH) / 2;
      doc.addImage(data, imgFmt(data), drawX, drawY, drawW, drawH, undefined, 'FAST');
      return true;
    } catch (error) {
      console.error('PDF: jsPDF gagal memasukkan gambar.', error);
      return false;
    }
  }

  const logoDataUrl = PTGAM_LOGO_DATA_URL;

  /* ---- Tanggal ---- */
  const tgl    = new Date(row.tanggal + 'T00:00:00');
  const HARI   = ['Minggu','Senin','Selasa','Rabu','Kamis','Jumat','Sabtu'];
  const tglStr = `${HARI[tgl.getDay()]}, ${tgl.toLocaleDateString('id-ID',{day:'2-digit',month:'long',year:'numeric'})}`;

  /* ============================================================
     HEADER
     ============================================================ */
  // Header putih dengan aksen hijau perusahaan
  doc.setFillColor(...WHITE);
  doc.rect(0, 0, W, 28, 'F');
  doc.setFillColor(...DKGREEN);
  doc.rect(0, 28, W, 0.8, 'F');

  // Logo
  if (logoDataUrl) {
    try { doc.addImage(logoDataUrl, 'PNG', margin, 5, 31, 18); } catch(e) {}
  }

  // Teks header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...BLACK);
  doc.text('FORM ABSENSI PEMBICARAAN 5 MENIT', W / 2, 14, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(...BLACK);
  doc.text('PT GANDA ALAM MAKMUR', W / 2, 20, { align: 'center' });

  let y = 33;

  /* ============================================================
     INFO FIELDS
     ============================================================ */
  const infoFields = [
    { label: 'Hari/Tanggal', value: tglStr },
    { label: 'Waktu',        value: '07.45 WITA' },
    { label: 'Lokasi',       value: 'HO' },
    { label: 'Materi',       value: materiText },
    { label: 'Pembicara',    value: pembicara },
  ];
  const labelX = margin;
  const colonX = margin + 28;
  const valueX = colonX + 4;
  const lineH  = 5.2;

  infoFields.forEach(f => {
    if (y > H - 20) { doc.addPage(); y = 20; }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...BLACK);
    doc.text(f.label, labelX, y);
    doc.setTextColor(...BLACK);
    doc.text(':', colonX, y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...BLACK);
    const lines = doc.splitTextToSize(String(f.value || '-'), colW - (valueX - margin));
    (lines.length ? lines : ['-']).forEach((line, index) => {
      if (y > H - 20) {
        doc.addPage();
        y = 20;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(...BLACK);
      }
      doc.text(line, valueX, y);
      y += lineH;
    });
  });
  y += 2;

  /* ============================================================
     TABEL ABSENSI — dengan TTD per orang
     ============================================================ */
  const cols = [
    { h: 'NO',              w: 0.040, a: 'center' },
    { h: 'NAMA',            w: 0.165, a: 'left'   },
    { h: 'NIK',             w: 0.105, a: 'center' },
    { h: 'JABATAN',         w: 0.100, a: 'left'   },
    { h: 'JAM\nTIDUR',      w: 0.060, a: 'center' },
    { h: 'KET.\nSEHAT',     w: 0.070, a: 'center' },
    { h: 'KONSUMSI\nOBAT',  w: 0.075, a: 'center' },
    { h: 'TINDAKAN\nPENGAWAS', w: 0.130, a: 'left' },
    { h: 'TTD',             w: 0.155, a: 'center' }, // lebih lebar untuk signature
  ];
  cols.forEach(c => c.pw = c.w * colW);

  const tHeadH = 10;
  const tRowH = 14;
  const sigColIdx = 8;
  const sigColX = margin + cols.slice(0, sigColIdx).reduce((sum, col) => sum + col.pw, 0);
  const sigColW = cols[sigColIdx].pw;
  let rowOffset = 0;
  let tablePage = 0;
  if (y + tHeadH + tRowH > H - 16) { doc.addPage(); y = 20; }

  do {
    if (tablePage > 0) {
      doc.addPage();
      y = 20;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(...BLACK);
      doc.text('Absensi P5M (lanjutan)', margin, 15);
    }

    const pageCapacity = Math.max(1, Math.floor((H - 16 - y - tHeadH) / tRowH));
    const pageRows = rows.slice(rowOffset, rowOffset + pageCapacity);
    const isLastTablePage = rowOffset + pageRows.length >= rows.length;
    const blankRows = isLastTablePage && rows.length <= pageCapacity
      ? Math.max(0, Math.min(pageCapacity, 12, Math.max(rows.length, 8)) - pageRows.length)
      : 0;
    const drawnRows = pageRows.length + blankRows;
    const tableTop = y;

    doc.setFillColor(...BLACK);
    doc.rect(margin, tableTop, colW, tHeadH, 'F');

    let cx = margin;
    cols.forEach(col => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(5.5);
      doc.setTextColor(...WHITE);
      const headerLines = col.h.split('\n');
      const baseY = tableTop + (tHeadH - headerLines.length * 3) / 2 + 2.2;
      headerLines.forEach((line, idx) => doc.text(line, cx + col.pw / 2, baseY + idx * 3, { align: 'center' }));
      doc.setDrawColor(...LGRAY);
      doc.setLineWidth(0.2);
      doc.line(cx, tableTop, cx, tableTop + tHeadH);
      cx += col.pw;
    });
    doc.line(cx, tableTop, cx, tableTop + tHeadH);

    const bodyTop = tableTop + tHeadH;
    for (let i = 0; i < drawnRows; i++) {
      const globalIndex = rowOffset + i;
      const employee = i < pageRows.length ? pageRows[i] : null;
      const rowY = bodyTop + i * tRowH;
      if (i % 2 === 0) {
        doc.setFillColor(248, 250, 248);
        doc.rect(margin, rowY, colW, tRowH, 'F');
      }

      if (employee) {
        const values = [
          String(globalIndex + 1), employee.nama || '', employee.nik || '', employee.jabatan || '',
          employee.jam_tidur != null ? String(employee.jam_tidur) : '',
          employee.status_kesehatan || '', employee.konsumsi_obat || '', employee.tindakan_pengawas || '', ''
        ];
        let cellX = margin;
        values.forEach((value, colIndex) => {
          const col = cols[colIndex];
          if (colIndex !== sigColIdx) {
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(5.5);
            doc.setTextColor(...BLACK);
            const textX = col.a === 'center' ? cellX + col.pw / 2 : cellX + 1.5;
            const textLines = doc.splitTextToSize(String(value), col.pw - 2);
            doc.text(textLines[0] || '', textX, rowY + tRowH / 2 + 1.5, { align: col.a });
          }
          cellX += col.pw;
        });

        const signatureAdded = employee.signature_url
          ? await addImgToBox(doc, employee.signature_url, sigColX + 1, rowY + 1, sigColW - 2, tRowH - 2)
          : false;
        if (!signatureAdded) {
          doc.setFont('helvetica', 'italic');
          doc.setFontSize(5);
          doc.setTextColor(...GRAY);
          doc.text('TTD tidak tersedia', sigColX + sigColW / 2, rowY + tRowH / 2 + 1, { align: 'center' });
        }
      }

      doc.setDrawColor(...LGRAY);
      doc.setLineWidth(0.2);
      doc.line(margin, rowY + tRowH, margin + colW, rowY + tRowH);
    }

    const tableBottom = bodyTop + drawnRows * tRowH;
    cx = margin;
    cols.forEach(col => {
      doc.setDrawColor(...LGRAY);
      doc.setLineWidth(0.2);
      doc.line(cx, bodyTop, cx, tableBottom);
      cx += col.pw;
    });
    doc.line(cx, bodyTop, cx, tableBottom);
    doc.setDrawColor(...BLACK);
    doc.setLineWidth(0.5);
    doc.rect(margin, tableTop, colW, tHeadH + drawnRows * tRowH);

    rowOffset += pageRows.length;
    y = tableBottom + 4;
    tablePage++;
  } while (rowOffset < rows.length);

  /* ============================================================
     DOKUMENTASI & APPROVAL PENGAWAS
     ============================================================ */
  let allFotoUrls = [];
  foremanRows.forEach(foreman => {
    if (!foreman.foto_urls) return;
    try {
      const parsed = typeof foreman.foto_urls === 'string' ? JSON.parse(foreman.foto_urls) : foreman.foto_urls;
      if (Array.isArray(parsed)) allFotoUrls.push(...parsed.filter(url => typeof url === 'string'));
    } catch (error) {
      console.warn('PDF: foto_urls tidak berformat JSON yang valid.', error);
    }
  });
  allFotoUrls = [...new Set(allFotoUrls)].slice(0, 6);

  const nPhoto = Math.max(allFotoUrls.length, 3);
  const nCols = 3;
  const photoGap = 3;
  const photoW = (colW - photoGap * (nCols - 1)) / nCols;
  const photoH = 35;
  const photoRows = Math.ceil(nPhoto / nCols);
  const docsBoxH = photoRows * (photoH + photoGap) + 5;
  const apRows = foremanRows.length > 0 ? foremanRows.slice(0, 3) : [null];
  const apGap = 4;
  const apH = 28;
  const approvalBlockH = 7 + apH + 3;
  const docsBlockH = hasForeman ? 7 + docsBoxH + 4 : 0;

  // Keep documentation and approvals above the footer; move the complete block when needed.
  if (y + docsBlockH + approvalBlockH > H - 14) {
    doc.addPage();
    y = 20;
  }

  if (hasForeman) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(...BLACK);
    doc.text('Dokumentasi', margin, y + 4.5);
    y += 7;
    doc.setDrawColor(...BLACK);
    doc.setLineWidth(0.5);
    doc.rect(margin, y, colW, docsBoxH);

    for (let i = 0; i < nPhoto; i++) {
      const column = i % nCols;
      const photoRow = Math.floor(i / nCols);
      const photoX = margin + 2 + column * (photoW + photoGap);
      const photoY = y + 2.5 + photoRow * (photoH + photoGap);
      const photoUrl = allFotoUrls[i] || null;
      const added = photoUrl ? await addImgToBox(doc, photoUrl, photoX, photoY, photoW, photoH) : false;
      if (!added) {
        doc.setDrawColor(...LGRAY);
        doc.setLineWidth(0.3);
        doc.setLineDashPattern([2, 2], 0);
        doc.rect(photoX, photoY, photoW, photoH);
        doc.setLineDashPattern([], 0);
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(5.5);
        doc.setTextColor(...GRAY);
        doc.text(photoUrl ? '[ foto gagal dimuat ]' : '[ tidak ada foto ]', photoX + photoW / 2, photoY + photoH / 2 + 1.5, { align: 'center' });
      }
    }
    y += docsBoxH + 4;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(...BLACK);
  doc.text('Pengesahan Foreman / Pengawas', margin, y + 4.5);
  y += 7;

  const apW = (colW - apGap * (apRows.length - 1)) / apRows.length;
  for (let i = 0; i < apRows.length; i++) {
    const supervisor = apRows[i];
    const boxX = margin + i * (apW + apGap);
    doc.setDrawColor(...BLACK);
    doc.setLineWidth(0.4);
    doc.rect(boxX, y, apW, apH);

    const approvalSignature = supervisor && (supervisor.approval_signature_url || supervisor.approval_signature || supervisor.ttd_approval_url || supervisor.ttd_pengawas_url || supervisor.signature_url);
    const approvalSignatureAdded = approvalSignature
      ? await addImgToBox(doc, approvalSignature, boxX + 2, y + 2, apW - 4, apH - 10)
      : false;
    if (!approvalSignatureAdded) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(5.5);
      doc.setTextColor(...GRAY);
      doc.text('TTD tidak tersedia', boxX + apW / 2, y + apH / 2, { align: 'center' });
    }

    doc.setDrawColor(...LGRAY);
    doc.setLineWidth(0.2);
    doc.line(boxX + 3, y + apH - 7, boxX + apW - 3, y + apH - 7);
    doc.setFont('helvetica', supervisor && supervisor.nama ? 'bold' : 'normal');
    doc.setFontSize(6);
    doc.setTextColor(...BLACK);
    doc.text(supervisor && (supervisor.approval_nama || supervisor.nama_pengawas || supervisor.nama) ? (supervisor.approval_nama || supervisor.nama_pengawas || supervisor.nama) : '(Nama Pengawas)', boxX + apW / 2, y + apH - 2.5, { align: 'center' });
  }
  y += apH + 3;

  /* ============================================================
     FOOTER — seluruh halaman
     ============================================================ */
  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page++) {
    doc.setPage(page);
    doc.setFillColor(20, 20, 20);
    doc.rect(0, H - 8, W, 8, 'F');
    doc.setFillColor(...GOLD);
    doc.rect(0, H - 8, W, 0.5, 'F');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.5);
    doc.setTextColor(180, 180, 180);
    doc.text('PT Ganda Alam Makmur  |  Sistem Manajemen K3  |  Form Absensi P5M', W / 2, H - 3, { align: 'center' });
    doc.text(`Halaman ${page} dari ${pageCount}`, W - margin, H - 3, { align: 'right' });
  }

  return doc;
}

async function downloadPDFP5M(row) {
  const doc = await generatePDFP5MDocument(row);
  doc.save(`P5M_Absensi_${row.tanggal || 'nodate'}.pdf`);
}
