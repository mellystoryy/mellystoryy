import {
  createUserWithEmailAndPassword, signInWithEmailAndPassword,
  signOut, onAuthStateChanged, sendPasswordResetEmail
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';
import {
  ref, set, get, push, update, remove, onValue,
  query, orderByChild, equalTo, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js';


import { auth, db } from './firebase.js';

// ============================================================
// KONSTANTA
// ============================================================
const QRIS_IMAGE = 'https://files.catbox.moe/mexs5m.png';

const ROLE_PERMISSIONS = {
  DEVELOPER: ['*'],
  FOUNDER:   ['*'],
  OWNER:     ['manage_products','manage_videos','manage_users','verify_transactions','view_dashboard','manage_roles'],
  ADMIN:     ['manage_products','manage_videos','verify_transactions','view_dashboard'],
  HELPER:    ['view_dashboard','verify_transactions'],
  PT:        ['view_dashboard'],
  TK:        ['view_dashboard'],
  VIP:       ['watch_videos','buy_products','vip'],
  RESELLER:  ['watch_videos','buy_products','resell'],
  MEMBER:    ['watch_videos','buy_products'],
};

const DEFAULT_ROLES = ['MEMBER','RESELLER','VIP','ADMIN','OWNER','HELPER','PT','FOUNDER','TK','DEVELOPER'];

// ============================================================
// STATE
// ============================================================
const state = {
  user: null,
  userData: null,
  products: {},
  videos: {},
  roles: {},
  transactions: {},
  watchHistory: {},
  favorites: {},
  currentPage: 'home',
  loaded: { products:false, videos:false, roles:false },
};

// ============================================================
// UTILS
// ============================================================
const $ = (sel, el=document) => el.querySelector(sel);
const $$ = (sel, el=document) => [...el.querySelectorAll(sel)];

function usernameToEmail(username) {
  return username.toLowerCase().replace(/[^a-z0-9]/g, '') + '@mellystoryy.local';
}
function usernameToKey(username) {
  return username.toLowerCase().replace(/[^a-z0-9]/g, '_');
}
function formatRupiah(n) {
  return 'Rp ' + (Number(n)||0).toLocaleString('id-ID');
}
function formatDate(ts) {
  if (!ts) return '-';
  const d = new Date(ts);
  return d.toLocaleDateString('id-ID', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' });
}
function esc(str) {
  if (str == null) return '';
  return String(str).replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
}
function getYoutubeId(input) {
  if (!input) return '';
  const pats = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/)([\w-]{11})/,
  ];
  for (const p of pats) {
    const m = String(input).match(p);
    if (m) return m[1];
  }
  if (/^[\w-]{11}$/.test(input)) return input;
  return '';
}
function ytThumb(id) {
  return id ? `https://img.youtube.com/vi/${id}/hqdefault.jpg` : 'https://via.placeholder.com/640x360/1a1a3e/8b5cf6?text=No+Thumbnail';
}
function uid(prefix='') {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2,8);
}

// Permission check
function hasPerm(perm) {
  if (!state.userData) return false;
  const role = state.userData.role || 'MEMBER';
  const customPerms = state.roles[role]?.permissions;
  const perms = customPerms || ROLE_PERMISSIONS[role] || [];
  return perms.includes('*') || perms.includes(perm);
}
function isAdminRole() {
  return state.userData && hasPerm('view_dashboard');
}
function isDeveloper() {
  return state.userData?.role === 'DEVELOPER' || state.userData?.role === 'FOUNDER';
}

// Toast
function toast(msg, type='info') {
  const icons = { success:'check-circle-2', error:'x-circle', info:'info', warning:'alert-triangle' };
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `<i data-lucide="${icons[type]||'info'}"></i><div class="toast-message">${esc(msg)}</div>`;
  $('#toastContainer').appendChild(el);
  lucide.createIcons();
  setTimeout(() => { el.style.opacity = '0'; el.style.transform = 'translateX(120%)'; setTimeout(()=>el.remove(), 300); }, 3500);
}

// Modal
function openModal(html, opts={}) {
  $('#modalContent').innerHTML = html;
  if (opts.wide) $('#modalContent').classList.add('wide');
  else $('#modalContent').classList.remove('wide');
  $('#modal').classList.add('active');
  lucide.createIcons();
  $$('[data-close-modal]').forEach(b => b.addEventListener('click', closeModal));
}
function closeModal() {
  $('#modal').classList.remove('active');
  $('#modalContent').innerHTML = '';
}
function confirmDialog(title, message, onConfirm, danger=false) {
  openModal(`
    <div class="modal-header">
      <div class="modal-title">${esc(title)}</div>
      <button class="modal-close" data-close-modal><i data-lucide="x"></i></button>
    </div>
    <p style="color:var(--text2);margin-bottom:20px;line-height:1.5">${esc(message)}</p>
    <div class="flex" style="justify-content:flex-end;gap:8px;flex-wrap:wrap">
      <button class="btn btn-secondary" data-close-modal>Batal</button>
      <button class="btn ${danger?'btn-danger':'btn-primary'}" id="confirmOk" style="width:auto">Konfirmasi</button>
    </div>
  `);
  $('#confirmOk').addEventListener('click', () => { closeModal(); onConfirm(); });
}

// ============================================================
// ROUTER
// ============================================================
function go(page, param) {
  if (!state.user && page !== '404') { showAuth(); return; }
  state.currentPage = page;
  const valid = ['home','streaming','products','categories','history','downloads','favorites','profile','settings','admin','video-detail','product-detail','404'];
  if (!valid.includes(page)) page = '404';
  $$('.page').forEach(p => p.classList.toggle('active', p.dataset.page === page));
  $$('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.page === page));
  // Close sidebar mobile
  $('#sidebar').classList.remove('open');
  $('#sidebarOverlay').classList.remove('active');
  // Render
  const handlers = {
    home: renderHome, streaming: renderStreaming, products: renderProducts,
    categories: renderCategories, history: renderHistory, downloads: renderDownloads,
    favorites: renderFavorites, profile: renderProfile, settings: renderSettings,
    admin: renderAdmin, 'video-detail': () => renderVideoDetail(param),
    'product-detail': () => renderProductDetail(param), '404': () => {},
  };
  handlers[page]?.();
  window.scrollTo({ top:0, behavior:'smooth' });
  history.replaceState(null, '', `#${page}${param?'/'+param:''}`);
}
window.go = go;
window.closeModal = closeModal;

// ============================================================
// AUTH
// ============================================================
let authMode = 'login';

function showAuth() {
  $('#authScreen').classList.add('active');
  $('#app').classList.remove('active');
}
function showApp() {
  $('#authScreen').classList.remove('active');
  $('#app').classList.add('active');
}

$('#tabLogin').addEventListener('click', () => switchAuth('login'));
$('#tabRegister').addEventListener('click', () => switchAuth('register'));

function switchAuth(mode) {
  authMode = mode;
  $('#tabLogin').classList.toggle('active', mode==='login');
  $('#tabRegister').classList.toggle('active', mode==='register');
  $('#emailGroup').style.display = mode==='register' ? 'block' : 'none';
  $('#authSubmit').querySelector('.btn-text').textContent = mode==='login' ? 'Masuk' : 'Daftar';
  $('#forgotLink').style.display = mode==='login' ? 'block' : 'none';
}

$('#pwToggle').addEventListener('click', () => {
  const inp = $('#authPassword');
  const type = inp.type === 'password' ? 'text' : 'password';
  inp.type = type;
  $('#pwToggle').innerHTML = `<i data-lucide="${type==='text'?'eye-off':'eye'}"></i>`;
  lucide.createIcons();
});

$('#authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = $('#authUsername').value.trim();
  const password = $('#authPassword').value;
  const emailOpt = $('#authEmail').value.trim();
  if (!username || password.length < 6) { toast('Username dan password (min 6 karakter) wajib diisi', 'error'); return; }
  const btn = $('#authSubmit');
  const original = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span><span>Memproses...</span>';
  try {
    if (authMode === 'login') {
      const email = usernameToEmail(username);
      await signInWithEmailAndPassword(auth, email, password);
      // onAuthStateChanged handles the rest
    } else {
      // Register
      const email = usernameToEmail(username);
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      const user = cred.user;
      // Profil publik dipisahkan dari email pribadi dan role yang dilindungi.
      await set(ref(db, `users/${user.uid}`), {
        username, createdAt: Date.now(), lastActive: Date.now()
      });
      await set(ref(db, `userPrivate/${user.uid}`), {
        recoveryEmail: emailOpt || null
      });
      // MEMBER adalah satu-satunya role awal yang boleh dibuat oleh pemilik akun.
      await set(ref(db, `userRoles/${user.uid}`), 'MEMBER');
      await set(ref(db, `usernames/${usernameToKey(username)}`), user.uid);
      toast('Registrasi berhasil. Akun dibuat dengan role MEMBER.', 'success');
    }
  } catch (err) {
    const msg = err.code === 'auth/invalid-credential' || err.code === 'auth/wrong-password' || err.code === 'auth/user-not-found'
      ? 'Username atau password salah'
      : err.code === 'auth/email-already-in-use' ? 'Username sudah terdaftar'
      : err.code === 'auth/weak-password' ? 'Password terlalu lemah (min 6 karakter)'
      : err.code === 'auth/network-request-failed' ? 'Periksa koneksi internet'
      : 'Terjadi kesalahan: ' + (err.message || err.code);
    toast(msg, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = original;
    if (typeof lucide !== 'undefined') lucide.createIcons();
  }
});

$('#forgotLink').addEventListener('click', () => {
  openModal(`
    <div class="modal-header">
      <div class="modal-title">Lupa Password</div>
      <button class="modal-close" data-close-modal><i data-lucide="x"></i></button>
    </div>
    <p class="text-muted mb-16">Masukkan email yang terdaftar. Jika Anda mendaftar tanpa email, hubungi admin untuk reset manual.</p>
    <div class="form-group">
      <label class="form-label">Email</label>
      <input type="email" class="form-input" id="forgotEmail" placeholder="nama@email.com">
    </div>
    <button class="btn btn-primary" id="forgotSubmit">Kirim Link Reset</button>
  `);
  $('#forgotSubmit').addEventListener('click', async () => {
    const email = $('#forgotEmail').value.trim();
    if (!email) { toast('Email wajib diisi', 'error'); return; }
    try {
      await sendPasswordResetEmail(auth, email);
      toast('Jika email terdaftar, link reset sudah dikirim', 'success');
      closeModal();
    } catch(e) { toast('Gagal mengirim reset email', 'error'); }
  });
});

$('#logoutBtn').addEventListener('click', async () => {
  await signOut(auth);
  toast('Anda telah keluar', 'info');
});

// Auth state listener
onAuthStateChanged(auth, async (user) => {
  if (user) {
    // Load user data
    const snap = await get(ref(db, `users/${user.uid}`));
    if (snap.exists()) {
      const roleSnap = await get(ref(db, `userRoles/${user.uid}`));
      state.userData = { ...snap.val(), role: roleSnap.val() || 'MEMBER' };
      state.user = user;
      // Update lastActive pada profil, tidak menyentuh data role.
      update(ref(db, `users/${user.uid}`), { lastActive: Date.now() }).catch(()=>{});
      // Setup listeners
      setupRealtimeListeners();
      // Update UI
      $('#userName').textContent = state.userData.username || 'User';
      $('#userRole').textContent = state.userData.role || 'MEMBER';
      $('#userAvatar').textContent = (state.userData.username || 'U')[0].toUpperCase();
      // Admin nav visibility
      $('#navAdmin').classList.toggle('hidden', !isAdminRole());
      // Load roles if missing
      loadRoles();
      // Show app
      showApp();
      // Route to current hash
      const hash = location.hash.slice(1);
      if (hash) go(hash.split('/')[0], hash.split('/')[1]);
      else go('home');
    } else {
      // User exists in Auth but not DB - create minimal
      await set(ref(db, `users/${user.uid}`), {
        username: user.email?.split('@')[0] || 'user',
        createdAt: Date.now(), lastActive: Date.now()
      });
      await set(ref(db, `userPrivate/${user.uid}`), { recoveryEmail: null });
      await set(ref(db, `userRoles/${user.uid}`), 'MEMBER');
      location.reload();
    }
  } else {
    state.user = null;
    state.userData = null;
    showAuth();
  }
});

// ============================================================
// REALTIME LISTENERS
// ============================================================
function setupRealtimeListeners() {
  const uid = state.user.uid;
  // Products
  onValue(ref(db, 'products'), snap => {
    state.products = snap.val() || {};
    state.loaded.products = true;
    refreshCurrentPage();
  });
  // Videos
  onValue(ref(db, 'videos'), snap => {
    state.videos = snap.val() || {};
    state.loaded.videos = true;
    refreshCurrentPage();
  });
  // Roles
  onValue(ref(db, 'roles'), snap => {
    state.roles = snap.val() || {};
    state.loaded.roles = true;
  });
  // User's transactions
  onValue(ref(db, 'transactions'), snap => {
    const all = snap.val() || {};
    const mine = {};
    Object.entries(all).forEach(([id, t]) => {
      if (t.uid === uid) mine[id] = t;
    });
    state.transactions = mine;
    refreshCurrentPage();
  });
  // Watch history
  onValue(ref(db, `watchHistory/${uid}`), snap => {
    state.watchHistory = snap.val() || {};
    refreshCurrentPage();
  });
  // Favorites
  onValue(ref(db, `favorites/${uid}`), snap => {
    state.favorites = snap.val() || {};
    refreshCurrentPage();
  });
  // User data
  onValue(ref(db, `users/${uid}`), snap => {
    if (snap.exists()) {
      state.userData = { ...snap.val(), role: state.userData?.role || 'MEMBER' };
      $('#userName').textContent = state.userData.username || 'User';
      $('#userRole').textContent = state.userData.role || 'MEMBER';
    }
  });
  onValue(ref(db, `userRoles/${uid}`), snap => {
    state.userData = { ...(state.userData || {}), role: snap.val() || 'MEMBER' };
    $('#userRole').textContent = state.userData.role;
    $('#navAdmin').classList.toggle('hidden', !isAdminRole());
  });
}

function loadRoles() {
  get(ref(db, 'roles')).then(snap => {
    if (!snap.exists()) {
      const seed = {};
      DEFAULT_ROLES.forEach(r => { seed[r] = { permissions: ROLE_PERMISSIONS[r] || [] }; });
      state.roles = seed;
    } else {
      state.roles = snap.val();
    }
  });
}

function refreshCurrentPage() {
  const p = state.currentPage;
  if (p === 'home') renderHome();
  else if (p === 'streaming') renderStreaming();
  else if (p === 'products') renderProducts();
  else if (p === 'history') renderHistory();
  else if (p === 'downloads') renderDownloads();
  else if (p === 'favorites') renderFavorites();
  else if (p === 'admin') renderAdmin();
}

// ============================================================
// HOME
// ============================================================
function renderHome() {
  const videos = Object.entries(state.videos).map(([id, v]) => ({id, ...v}));
  const products = Object.entries(state.products).map(([id, p]) => ({id, ...p}));
  const featured = videos[0];
  const latest = [...videos].sort((a,b) => (b.createdAt||0) - (a.createdAt||0)).slice(0,6);
  const popular = [...videos].sort((a,b) => (b.views||0) - (a.views||0)).slice(0,6);
  const latestProducts = [...products].slice(0,6);

  const wrap = $('#homeContent');
  if (!featured && !products.length) {
    wrap.innerHTML = `<div class="empty-state"><i data-lucide="inbox"></i><h3>Belum ada konten</h3><p>Admin belum menambahkan video atau produk.</p></div>`;
    lucide.createIcons();
    return;
  }

  let html = '';
  if (featured) {
    const ytId = getYoutubeId(featured.url || featured.youtubeId);
    html += `
      <div class="card mb-16" style="padding:0;overflow:hidden;position:relative">
        <div style="position:relative;aspect-ratio:16/9;background:#000">
          <img src="${esc(featured.thumbnail || ytThumb(ytId))}" style="width:100%;height:100%;object-fit:cover" alt="">
          <div style="position:absolute;inset:0;background:linear-gradient(to top,rgba(0,0,0,.95) 0%,rgba(0,0,0,.3) 60%,transparent 100%);display:flex;flex-direction:column;justify-content:flex-end;padding:24px">
            <div class="badge badge-purple" style="width:fit-content;margin-bottom:10px">UNGGULAN</div>
            <h2 style="font-size:clamp(1.1rem,3vw,1.6rem);font-weight:800;margin-bottom:8px">${esc(featured.title||'Untitled')}</h2>
            <p class="text-muted" style="margin-bottom:16px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">${esc(featured.description||'')}</p>
            <button class="btn btn-primary" style="width:auto" onclick="go('video-detail','${featured.id}')"><i data-lucide="play"></i>Tonton Sekarang</button>
          </div>
        </div>
      </div>`;
  }

  if (latest.length) {
    html += `<h3 style="font-size:1.05rem;margin:24px 0 12px">Video Terbaru</h3><div class="grid grid-3">${latest.map(videoCardHTML).join('')}</div>`;
  }
  if (popular.length) {
    html += `<h3 style="font-size:1.05rem;margin:24px 0 12px">Video Populer</h3><div class="grid grid-3">${popular.map(videoCardHTML).join('')}</div>`;
  }
  if (latestProducts.length) {
    html += `<h3 style="font-size:1.05rem;margin:24px 0 12px">Produk Digital</h3><div class="grid grid-3">${latestProducts.map(productCardHTML).join('')}</div>`;
  }
  wrap.innerHTML = html;
  lucide.createIcons();
}

function videoCardHTML(v) {
  const ytId = getYoutubeId(v.url || v.youtubeId);
  const thumb = v.thumbnail || ytThumb(ytId);
  return `
    <div class="video-card" onclick="go('video-detail','${v.id}')">
      <div class="video-thumb">
        <img src="${esc(thumb)}" alt="" loading="lazy" onerror="this.src='https://via.placeholder.com/640x360/1a1a3e/8b5cf6?text=No+Image'">
        <div class="video-play"><i data-lucide="play"></i></div>
      </div>
      <div class="video-info">
        <div class="video-title">${esc(v.title||'Untitled')}</div>
        <div class="video-meta">
          <span>${v.views||0} views</span>
          ${v.category ? `<span>· ${esc(v.category)}</span>` : ''}
        </div>
      </div>
    </div>`;
}

function productCardHTML(p) {
  const stock = Number(p.stock) || 0;
  const out = stock <= 0;
  return `
    <div class="product-card">
      <div class="product-img" onclick="go('product-detail','${p.id}')" style="cursor:pointer">
        <img src="${esc(p.image || 'https://via.placeholder.com/400/1a1a3e/8b5cf6?text=Produk')}" alt="" loading="lazy" onerror="this.src='https://via.placeholder.com/400/1a1a3e/8b5cf6?text=Produk'">
        <div class="product-badge ${out?'out':''}">${out?'Habis':'Tersedia'}</div>
      </div>
      <div class="product-info">
        <div class="product-name" onclick="go('product-detail','${p.id}')" style="cursor:pointer">${esc(p.name||'Produk')}</div>
        <div class="product-price">${formatRupiah(p.price)}</div>
        <div class="product-stock">Stok: ${stock}</div>
        <button class="btn btn-primary btn-sm" onclick="go('product-detail','${p.id}')"><i data-lucide="shopping-cart"></i>Beli Sekarang</button>
      </div>
    </div>`;
}

// ============================================================
// STREAMING
// ============================================================
let streamFilter = { search:'', category:'' };
function renderStreaming() {
  const videos = Object.entries(state.videos).map(([id, v]) => ({id, ...v}));
  const cats = [...new Set(videos.map(v => v.category).filter(Boolean))];
  // Categories chips
  const catHtml = `<button class="chip ${!streamFilter.category?'active':''}" onclick="streamFilter.category='';renderStreaming()">Semua</button>` +
    cats.map(c => `<button class="chip ${streamFilter.category===c?'active':''}" onclick="streamFilter.category='${esc(c)}';renderStreaming()">${esc(c)}</button>`).join('');
  $('#streamCategories').innerHTML = catHtml;
  // Filter
  let filtered = videos.filter(v => {
    if (streamFilter.category && v.category !== streamFilter.category) return false;
    if (streamFilter.search && !(v.title||'').toLowerCase().includes(streamFilter.search.toLowerCase())) return false;
    return true;
  });
  filtered.sort((a,b) => (b.createdAt||0) - (a.createdAt||0));
  const grid = $('#streamGrid');
  if (!filtered.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1"><i data-lucide="video-off"></i><h3>Tidak ada video</h3><p>Coba ubah filter atau kata kunci.</p></div>`;
  } else {
    grid.innerHTML = filtered.map(videoCardHTML).join('');
  }
  lucide.createIcons();
}
window.renderStreaming = renderStreaming;
$('#streamSearch')?.addEventListener('input', (e) => { streamFilter.search = e.target.value; renderStreaming(); });

// ============================================================
// PRODUCTS
// ============================================================
let prodFilter = { search:'', category:'' };
function renderProducts() {
  const products = Object.entries(state.products).map(([id, p]) => ({id, ...p}));
  const cats = [...new Set(products.map(p => p.category).filter(Boolean))];
  const catHtml = `<button class="chip ${!prodFilter.category?'active':''}" onclick="prodFilter.category='';renderProducts()">Semua</button>` +
    cats.map(c => `<button class="chip ${prodFilter.category===c?'active':''}" onclick="prodFilter.category='${esc(c)}';renderProducts()">${esc(c)}</button>`).join('');
  $('#productCategories').innerHTML = catHtml;
  let filtered = products.filter(p => {
    if (prodFilter.category && p.category !== prodFilter.category) return false;
    if (prodFilter.search && !(p.name||'').toLowerCase().includes(prodFilter.search.toLowerCase())) return false;
    return true;
  });
  filtered.sort((a,b) => (b.createdAt||0) - (a.createdAt||0));
  const grid = $('#productGrid');
  if (!filtered.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1"><i data-lucide="package-x"></i><h3>Tidak ada produk</h3><p>Coba ubah filter atau kata kunci.</p></div>`;
  } else {
    grid.innerHTML = filtered.map(productCardHTML).join('');
  }
  lucide.createIcons();
}
window.renderProducts = renderProducts;
$('#productSearch')?.addEventListener('input', (e) => { prodFilter.search = e.target.value; renderProducts(); });

// ============================================================
// CATEGORIES
// ============================================================
function renderCategories() {
  const videos = Object.entries(state.videos).map(([id, v]) => ({id, ...v}));
  const products = Object.entries(state.products).map(([id, p]) => ({id, ...p}));
  const videoCats = {};
  videos.forEach(v => { if (v.category) videoCats[v.category] = (videoCats[v.category]||0)+1; });
  const prodCats = {};
  products.forEach(p => { if (p.category) prodCats[p.category] = (prodCats[p.category]||0)+1; });
  $('#catVideos').innerHTML = Object.entries(videoCats).map(([c,n]) => `
    <div class="card" style="cursor:pointer;text-align:center" onclick="streamFilter.category='${esc(c)}';go('streaming')">
      <i data-lucide="video" style="width:28px;height:28px;color:var(--purple);margin:0 auto 8px;display:block"></i>
      <div style="font-weight:600">${esc(c)}</div>
      <div class="text-muted">${n} video</div>
    </div>
  `).join('') || '<div class="empty-state" style="grid-column:1/-1"><p>Belum ada kategori video</p></div>';
  $('#catProducts').innerHTML = Object.entries(prodCats).map(([c,n]) => `
    <div class="card" style="cursor:pointer;text-align:center" onclick="prodFilter.category='${esc(c)}';go('products')">
      <i data-lucide="package" style="width:28px;height:28px;color:var(--blue);margin:0 auto 8px;display:block"></i>
      <div style="font-weight:600">${esc(c)}</div>
      <div class="text-muted">${n} produk</div>
    </div>
  `).join('') || '<div class="empty-state" style="grid-column:1/-1"><p>Belum ada kategori produk</p></div>';
  lucide.createIcons();
}

// ============================================================
// VIDEO DETAIL
// ============================================================
function renderVideoDetail(videoId) {
  const v = state.videos[videoId];
  const wrap = $('#videoDetailContent');
  if (!v) { wrap.innerHTML = `<div class="empty-state"><i data-lucide="video-off"></i><h3>Video tidak ditemukan</h3><button class="btn btn-secondary" onclick="go('streaming')" style="width:auto;margin-top:12px">Kembali</button></div>`; lucide.createIcons(); return; }
  const ytId = getYoutubeId(v.url || v.youtubeId);
  const isFav = !!state.favorites[videoId];
  // Increment views
  update(ref(db, `videos/${videoId}`), { views: (v.views||0) + 1 }).catch(()=>{});
  // Track watch history
  set(ref(db, `watchHistory/${state.user.uid}/${videoId}`), { title: v.title, at: Date.now() }).catch(()=>{});

  const related = Object.entries(state.videos)
    .filter(([id, x]) => id !== videoId)
    .map(([id, x]) => ({id, ...x}))
    .slice(0,4);

  wrap.innerHTML = `
    <button class="back-btn" onclick="go('streaming')"><i data-lucide="arrow-left"></i>Kembali</button>
    <div class="player-wrap">
      ${ytId
        ? `<iframe src="https://www.youtube.com/embed/${ytId}?autoplay=1&rel=0" allowfullscreen allow="autoplay; encrypted-media"></iframe>`
        : v.url && v.url.match(/\.(mp4|webm|ogg)$/i)
          ? `<video controls autoplay src="${esc(v.url)}"></video>`
          : `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--text2)">Video tidak dapat diputar</div>`
      }
    </div>
    <div class="flex-between mb-16">
      <h1 style="font-size:1.4rem;font-weight:800">${esc(v.title||'Untitled')}</h1>
      <button class="btn btn-secondary btn-sm" id="favBtn">
        <i data-lucide="${isFav?'heart':'heart'}"></i>${isFav?'Hapus Favorit':'Favorit'}
      </button>
    </div>
    <div class="card mb-16">
      <div class="flex" style="flex-wrap:wrap;gap:12px;margin-bottom:12px">
        <span class="badge badge-purple">${v.views||0} views</span>
        ${v.category ? `<span class="badge badge-blue">${esc(v.category)}</span>` : ''}
        <span class="text-muted">${formatDate(v.createdAt)}</span>
      </div>
      <p style="color:var(--text2);line-height:1.6">${esc(v.description||'Tidak ada deskripsi')}</p>
    </div>
    ${related.length ? `<h3 style="font-size:1.05rem;margin:24px 0 12px">Rekomendasi</h3><div class="grid grid-3">${related.map(videoCardHTML).join('')}</div>` : ''}
  `;
  $('#favBtn').addEventListener('click', async () => {
    const r = ref(db, `favorites/${state.user.uid}/${videoId}`);
    if (isFav) { await remove(r); toast('Dihapus dari favorit', 'info'); }
    else { await set(r, true); toast('Ditambahkan ke favorit', 'success'); }
  });
  lucide.createIcons();
}

// ============================================================
// PRODUCT DETAIL + CHECKOUT
// ============================================================
function renderProductDetail(productId) {
  const p = state.products[productId];
  const wrap = $('#productDetailContent');
  if (!p) { wrap.innerHTML = `<div class="empty-state"><i data-lucide="package-x"></i><h3>Produk tidak ditemukan</h3><button class="btn btn-secondary" onclick="go('products')" style="width:auto;margin-top:12px">Kembali</button></div>`; lucide.createIcons(); return; }
  const stock = Number(p.stock)||0;
  const out = stock <= 0;

  wrap.innerHTML = `
    <button class="back-btn" onclick="go('products')"><i data-lucide="arrow-left"></i>Kembali</button>
    <div class="grid grid-2">
      <div class="card" style="padding:0;overflow:hidden">
        <img src="${esc(p.image||'https://via.placeholder.com/600/1a1a3e/8b5cf6?text=Produk')}" style="width:100%;aspect-ratio:1/1;object-fit:cover" alt="" onerror="this.src='https://via.placeholder.com/600/1a1a3e/8b5cf6?text=Produk'">
      </div>
      <div>
        <div class="flex" style="gap:8px;margin-bottom:12px;flex-wrap:wrap">
          <span class="badge ${out?'badge-failed':'badge-success'}">${out?'Habis':'Tersedia'}</span>
          ${p.category ? `<span class="badge badge-purple">${esc(p.category)}</span>` : ''}
        </div>
        <h1 style="font-size:1.5rem;font-weight:800;margin-bottom:12px">${esc(p.name||'Produk')}</h1>
        <div class="product-price" style="font-size:2rem;margin-bottom:16px">${formatRupiah(p.price)}</div>
        <div class="card mb-16">
          <div style="font-weight:600;margin-bottom:8px">Deskripsi</div>
          <p style="color:var(--text2);line-height:1.6;white-space:pre-wrap">${esc(p.description||'Tidak ada deskripsi')}</p>
        </div>
        <div class="card mb-16">
          <div class="info-list">
            <div class="info-item"><span class="label">Stok</span><span class="value">${stock} tersedia</span></div>
            <div class="info-item"><span class="label">Kategori</span><span class="value">${esc(p.category||'-')}</span></div>
            <div class="info-item"><span class="label">Pengiriman</span><span class="value">Otomatis setelah verifikasi</span></div>
          </div>
        </div>
        <button class="btn btn-primary" id="buyBtn" ${out?'disabled':''} style="width:100%">
          <i data-lucide="shopping-cart"></i>${out?'Stok Habis':'Beli Sekarang'}
        </button>
      </div>
    </div>
  `;
  $('#buyBtn')?.addEventListener('click', () => startCheckout(productId));
  lucide.createIcons();
}

// ============================================================
// CHECKOUT FLOW (QRIS)
// ============================================================
async function startCheckout(productId) {
  const p = state.products[productId];
  if (!p) return;
  const stock = Number(p.stock)||0;
  if (stock <= 0) { toast('Stok habis', 'error'); return; }
  const txId = 'TRX' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2,6).toUpperCase();
  const tx = {
    id: txId,
    uid: state.user.uid,
    username: state.userData.username,
    productId,
    productName: p.name,
    price: Number(p.price),
    status: 'PENDING_PAYMENT',
    createdAt: Date.now(),
    paymentMethod: 'QRIS',
    qrisImage: QRIS_IMAGE,
  };
  try {
    await set(ref(db, `transactions/${txId}`), tx);
    showPaymentModal(tx);
  } catch(e) { toast('Gagal membuat pesanan: ' + e.message, 'error'); }
}

function showPaymentModal(tx) {
  openModal(`
    <div class="modal-header">
      <div class="modal-title">Pembayaran QRIS</div>
      <button class="modal-close" data-close-modal><i data-lucide="x"></i></button>
    </div>
    <div class="order-info">
      <div class="order-row"><span class="label">ID Transaksi</span><span class="value">${esc(tx.id)}</span></div>
      <div class="order-row"><span class="label">Produk</span><span class="value">${esc(tx.productName)}</span></div>
      <div class="order-row"><span class="label">Total</span><span class="value" style="color:var(--purple);font-size:1.1rem">${formatRupiah(tx.price)}</span></div>
      <div class="order-row"><span class="label">Status</span><span class="value"><span class="badge badge-pending">Menunggu Pembayaran</span></span></div>
    </div>
    <div class="qris-box">
      <img src="${QRIS_IMAGE}" alt="QRIS" onerror="this.alt='Gagal memuat QRIS'">
      <p style="color:#333;font-size:.8rem;margin-top:8px;font-weight:600">Scan QRIS di atas dengan e-wallet / mobile banking</p>
    </div>
    <div style="background:rgba(245,158,11,.15);border:1px solid rgba(245,158,11,.4);border-radius:10px;padding:12px;margin-bottom:16px;font-size:.82rem;line-height:1.5;color:#fbbf24">
      <strong style="display:block;margin-bottom:4px">PENTING:</strong>
      Setelah membayar, tekan tombol "Konfirmasi Pembayaran". Admin akan memverifikasi pembayaran Anda. Produk hanya akan tersedia setelah verifikasi berhasil. <strong>Jangan kirim bukti transfer sebagai pengganti verifikasi sistem.</strong>
    </div>
    <div class="flex" style="gap:8px;flex-wrap:wrap">
      <button class="btn btn-secondary" id="cancelOrder" style="flex:1">Batalkan</button>
      <button class="btn btn-primary" id="confirmPaid" style="flex:2"><i data-lucide="check-circle-2"></i>Konfirmasi Pembayaran</button>
    </div>
  `);
  $('#cancelOrder').addEventListener('click', async () => {
    await remove(ref(db, `transactions/${tx.id}`));
    closeModal();
    toast('Pesanan dibatalkan', 'info');
  });
  $('#confirmPaid').addEventListener('click', async () => {
    await update(ref(db, `transactions/${tx.id}`), { status: 'PENDING_VERIFICATION', confirmedAt: Date.now() });
    closeModal();
    toast('Pembayaran dikonfirmasi. Menunggu verifikasi admin.', 'success');
    go('history');
  });
}

// ============================================================
// HISTORY
// ============================================================
let historyTab = 'transactions';
$$('#historyContent') // dummy
document.addEventListener('click', (e) => {
  if (e.target.closest('.tab') && e.target.closest('.tab').parentElement.parentElement?.dataset?.page === 'history') {
    historyTab = e.target.closest('.tab').dataset.tab;
    $$('.tab').forEach(t => t.classList.remove('active'));
    e.target.closest('.tab').classList.add('active');
    renderHistory();
  }
});
function renderHistory() {
  const wrap = $('#historyContent');
  if (historyTab === 'transactions') {
    const txs = Object.entries(state.transactions).map(([id, t]) => ({id, ...t}));
    txs.sort((a,b) => (b.createdAt||0) - (a.createdAt||0));
    if (!txs.length) {
      wrap.innerHTML = `<div class="empty-state"><i data-lucide="receipt"></i><h3>Belum ada transaksi</h3><p>Transaksi Anda akan muncul di sini.</p></div>`;
      lucide.createIcons(); return;
    }
    wrap.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead><tr><th>ID</th><th>Produk</th><th>Total</th><th>Tanggal</th><th>Status</th><th>Aksi</th></tr></thead>
          <tbody>
            ${txs.map(t => `
              <tr>
                <td style="font-family:monospace;font-size:.75rem">${esc(t.id)}</td>
                <td>${esc(t.productName)}</td>
                <td style="font-weight:600;color:var(--purple)">${formatRupiah(t.price)}</td>
                <td>${formatDate(t.createdAt)}</td>
                <td><span class="badge ${badgeClass(t.status)}">${statusLabel(t.status)}</span></td>
                <td>
                  <button class="btn btn-secondary btn-sm" onclick="viewTx('${t.id}')">Detail</button>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>`;
  } else {
    const watched = Object.entries(state.watchHistory).map(([vid, w]) => ({vid, ...w}));
    watched.sort((a,b) => (b.at||0) - (a.at||0));
    if (!watched.length) {
      wrap.innerHTML = `<div class="empty-state"><i data-lucide="history"></i><h3>Belum ada riwayat tontonan</h3></div>`;
      lucide.createIcons(); return;
    }
    wrap.innerHTML = `<div class="grid grid-3">${watched.map(w => {
      const v = state.videos[w.vid];
      if (!v) return '';
      return videoCardHTML({id: w.vid, ...v});
    }).join('')}</div>`;
  }
  lucide.createIcons();
}
function badgeClass(s) {
  if (s === 'SUCCESS') return 'badge-success';
  if (s === 'FAILED' || s === 'CANCELLED') return 'badge-failed';
  return 'badge-pending';
}
function statusLabel(s) {
  return ({ PENDING_PAYMENT:'Menunggu Pembayaran', PENDING_VERIFICATION:'Menunggu Verifikasi', SUCCESS:'Berhasil', FAILED:'Gagal', CANCELLED:'Dibatalkan' })[s] || s;
}
window.viewTx = (id) => {
  const t = state.transactions[id];
  if (!t) return;
  openModal(`
    <div class="modal-header">
      <div class="modal-title">Detail Transaksi</div>
      <button class="modal-close" data-close-modal><i data-lucide="x"></i></button>
    </div>
    <div class="order-info">
      <div class="order-row"><span class="label">ID Transaksi</span><span class="value" style="font-family:monospace;font-size:.8rem">${esc(t.id)}</span></div>
      <div class="order-row"><span class="label">Produk</span><span class="value">${esc(t.productName)}</span></div>
      <div class="order-row"><span class="label">Total</span><span class="value">${formatRupiah(t.price)}</span></div>
      <div class="order-row"><span class="label">Tanggal</span><span class="value">${formatDate(t.createdAt)}</span></div>
      <div class="order-row"><span class="label">Metode</span><span class="value">${esc(t.paymentMethod||'QRIS')}</span></div>
      <div class="order-row"><span class="label">Status</span><span class="value"><span class="badge ${badgeClass(t.status)}">${statusLabel(t.status)}</span></span></div>
      ${t.verifiedAt ? `<div class="order-row"><span class="label">Diverifikasi</span><span class="value">${formatDate(t.verifiedAt)}</span></div>` : ''}
    </div>
    ${t.status === 'SUCCESS' ? `<button class="btn btn-success btn-block" onclick="downloadProduct('${t.productId}');closeModal()"><i data-lucide="download"></i>Unduh Produk</button>` : ''}
    ${t.status === 'PENDING_VERIFICATION' ? `<p class="text-muted" style="text-align:center">Pembayaran sedang diverifikasi admin.</p>` : ''}
    ${t.status === 'PENDING_PAYMENT' ? `<button class="btn btn-primary btn-block" onclick="resumePayment('${t.id}')"><i data-lucide="credit-card"></i>Lanjutkan Pembayaran</button>` : ''}
  `);
  lucide.createIcons();
};

window.resumePayment = (id) => {
  const t = state.transactions[id];
  if (t) showPaymentModal(t);
};

// ============================================================
// DOWNLOADS
// ============================================================
function renderDownloads() {
  const purchased = Object.values(state.transactions).filter(t => t.status === 'SUCCESS');
  const wrap = $('#downloadsContent');
  if (!purchased.length) {
    wrap.innerHTML = `<div class="empty-state"><i data-lucide="download"></i><h3>Belum ada produk</h3><p>Produk yang berhasil dibeli akan muncul di sini.</p></div>`;
    lucide.createIcons(); return;
  }
  wrap.innerHTML = `<div class="grid grid-3">${purchased.map(t => {
    const p = state.products[t.productId];
    return `
      <div class="card">
        <div style="aspect-ratio:1;border-radius:12px;overflow:hidden;margin-bottom:12px">
          <img src="${esc(p?.image||'https://via.placeholder.com/400/1a1a3e/8b5cf6?text=Produk')}" style="width:100%;height:100%;object-fit:cover" alt="">
        </div>
        <div style="font-weight:600;margin-bottom:8px">${esc(t.productName)}</div>
        <div class="text-muted" style="margin-bottom:12px">Dibeli: ${formatDate(t.verifiedAt||t.createdAt)}</div>
        <button class="btn btn-success btn-block" onclick="downloadProduct('${t.productId}')"><i data-lucide="download"></i>Download</button>
      </div>`;
  }).join('')}</div>`;
  lucide.createIcons();
}
window.downloadProduct = async (productId) => {
  const purchased = Object.values(state.transactions).some(t => t.productId === productId && t.status === 'SUCCESS');
  if (!purchased) { toast('Anda belum membeli produk ini', 'error'); return; }
  const p = state.products[productId];
  if (!p || !p.fileUrl) { toast('File produk tidak tersedia, hubungi admin', 'error'); return; }
  toast('Mengunduh...', 'info');
  // Trigger download
  const a = document.createElement('a');
  a.href = p.fileUrl;
  a.download = (p.name || 'produk') + (p.fileUrl.includes('.') ? '.' + p.fileUrl.split('.').pop().split('?')[0] : '');
  a.target = '_blank';
  document.body.appendChild(a);
  a.click();
  a.remove();
};

// ============================================================
// FAVORITES
// ============================================================
function renderFavorites() {
  const favIds = Object.keys(state.favorites);
  const videos = favIds.map(id => state.videos[id] ? {id, ...state.videos[id]} : null).filter(Boolean);
  const grid = $('#favoritesGrid');
  if (!videos.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1"><i data-lucide="heart"></i><h3>Belum ada favorit</h3><p>Tambahkan video favorit untuk melihatnya di sini.</p></div>`;
  } else {
    grid.innerHTML = videos.map(videoCardHTML).join('');
  }
  lucide.createIcons();
}

// ============================================================
// PROFILE
// ============================================================
function renderProfile() {
  if (!state.userData) return;
  const u = state.userData;
  const totalTx = Object.values(state.transactions).length;
  const successTx = Object.values(state.transactions).filter(t => t.status === 'SUCCESS').length;
  const totalSpent = Object.values(state.transactions).filter(t => t.status === 'SUCCESS').reduce((s,t) => s + (Number(t.price)||0), 0);

  $('#profileContent').innerHTML = `
    <div class="card mb-16" style="display:flex;align-items:center;gap:16px;flex-wrap:wrap">
      <div class="user-avatar" style="width:72px;height:72px;font-size:1.75rem">${(u.username||'U')[0].toUpperCase()}</div>
      <div style="flex:1;min-width:180px">
        <div style="font-size:1.3rem;font-weight:700;margin-bottom:4px">${esc(u.username)}</div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <span class="badge badge-purple">${esc(u.role||'MEMBER')}</span>
          <span class="text-muted">Bergabung ${formatDate(u.createdAt)}</span>
        </div>
        ${u.email ? `<div class="text-muted" style="margin-top:6px">${esc(u.email)}</div>` : ''}
      </div>
    </div>
    <div class="grid grid-4 mb-16">
      <div class="stat-card"><div class="stat-label">Total Transaksi</div><div class="stat-value">${totalTx}</div></div>
      <div class="stat-card"><div class="stat-label">Berhasil</div><div class="stat-value">${successTx}</div></div>
      <div class="stat-card"><div class="stat-label">Total Belanja</div><div class="stat-value" style="font-size:1.1rem">${formatRupiah(totalSpent)}</div></div>
      <div class="stat-card"><div class="stat-label">Video Ditonton</div><div class="stat-value">${Object.keys(state.watchHistory).length}</div></div>
    </div>
    <div class="card">
      <div class="info-list">
        <div class="info-item"><span class="label">Username</span><span class="value">${esc(u.username)}</span></div>
        <div class="info-item"><span class="label">Role</span><span class="value">${esc(u.role||'MEMBER')}</span></div>
        <div class="info-item"><span class="label">Bergabung</span><span class="value">${formatDate(u.createdAt)}</span></div>
        <div class="info-item"><span class="label">Terakhir Aktif</span><span class="value">${formatDate(u.lastActive)}</span></div>
      </div>
    </div>
  `;
  lucide.createIcons();
}

// ============================================================
// SETTINGS + DEVICE INFO
// ============================================================
async function renderSettings() {
  const wrap = $('#settingsContent');
  wrap.innerHTML = `
    <div class="card mb-16">
      <h3 style="font-size:1.05rem;margin-bottom:16px">Informasi Perangkat</h3>
      <p class="text-muted mb-16">Info berikut diambil dari browser Anda dengan transparan. Tidak ada data sensitif yang diambil.</p>
      <div id="deviceInfo" class="info-list"></div>
      <button class="btn btn-secondary mt-16" id="refreshDevice"><i data-lucide="refresh-cw"></i>Muat Ulang Info</button>
      <button class="btn btn-secondary mt-16" id="batteryBtn" style="margin-left:8px"><i data-lucide="battery"></i>Izinkan Info Baterai</button>
    </div>
    <div class="card mb-16">
      <h3 style="font-size:1.05rem;margin-bottom:16px">Keamanan</h3>
      <p class="text-muted mb-16">Anda login menggunakan Firebase Authentication. Password tidak pernah disimpan dalam bentuk plaintext.</p>
      <button class="btn btn-secondary" id="changePwBtn"><i data-lucide="key"></i>Ubah Password</button>
    </div>
    <div class="card">
      <h3 style="font-size:1.05rem;margin-bottom:16px">Tentang Aplikasi</h3>
      <div class="info-list">
        <div class="info-item"><span class="label">Versi</span><span class="value">1.0.0</span></div>
        <div class="info-item"><span class="label">Backend</span><span class="value">Firebase Realtime Database</span></div>
        <div class="info-item"><span class="label">Auth</span><span class="value">Firebase Authentication</span></div>
      </div>
    </div>
  `;
  updateDeviceInfo();
  $('#refreshDevice').addEventListener('click', updateDeviceInfo);
  $('#batteryBtn').addEventListener('click', requestBattery);
  $('#changePwBtn').addEventListener('click', () => {
    openModal(`
      <div class="modal-header"><div class="modal-title">Ubah Password</div><button class="modal-close" data-close-modal><i data-lucide="x"></i></button></div>
      <p class="text-muted mb-16">Kami akan mengirim link reset password ke email Anda.</p>
      <button class="btn btn-primary" id="sendResetPw">Kirim Link Reset</button>
    `);
    $('#sendResetPw').addEventListener('click', async () => {
      if (!state.user.email) { toast('Email tidak tersedia', 'error'); return; }
      try { await sendPasswordResetEmail(auth, state.user.email); toast('Link reset dikirim ke email', 'success'); closeModal(); }
      catch(e) { toast('Gagal mengirim', 'error'); }
    });
  });
  lucide.createIcons();
}

function updateDeviceInfo() {
  const ua = navigator.userAgent;
  let browser = 'Unknown';
  if (/Chrome\//.test(ua) && !/Edg|OPR/.test(ua)) browser = 'Chrome';
  else if (/Firefox\//.test(ua)) browser = 'Firefox';
  else if (/Safari\//.test(ua) && !/Chrome/.test(ua)) browser = 'Safari';
  else if (/Edg\//.test(ua)) browser = 'Edge';
  else if (/OPR\//.test(ua)) browser = 'Opera';
  let os = 'Unknown';
  if (/Windows/.test(ua)) os = 'Windows';
  else if (/Mac OS X/.test(ua)) os = 'macOS';
  else if (/Android/.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/.test(ua)) os = 'iOS';
  else if (/Linux/.test(ua)) os = 'Linux';
  const device = /Mobi|Android|iPhone|iPad/.test(ua) ? 'Mobile/Tablet' : 'Desktop';
  const info = {
    'Browser': browser,
    'Sistem Operasi': os,
    'Jenis Perangkat': device,
    'Ukuran Layar': `${screen.width} × ${screen.height}`,
    'Viewport': `${window.innerWidth} × ${window.innerHeight}`,
    'Bahasa': navigator.language || '-',
    'Status Online': navigator.onLine ? 'Online' : 'Offline',
    'Terakhir Aktif': formatDate(state.userData?.lastActive || Date.now()),
  };
  $('#deviceInfo').innerHTML = Object.entries(info).map(([k,v]) => `
    <div class="info-item"><span class="label">${k}</span><span class="value">${esc(v)}</span></div>
  `).join('');
}

async function requestBattery() {
  if (!navigator.getBattery) { toast('Browser tidak mendukung Battery API', 'warning'); return; }
  try {
    const b = await navigator.getBattery();
    const info = {
      'Level Baterai': Math.round(b.level * 100) + '%',
      'Status Charging': b.charging ? 'Ya' : 'Tidak',
    };
    const existing = $('#deviceInfo');
    let batterySection = $('#batteryInfo');
    if (!batterySection) {
      batterySection = document.createElement('div');
      batterySection.id = 'batteryInfo';
      batterySection.className = 'info-list mt-16';
      existing.after(batterySection);
    }
    batterySection.innerHTML = Object.entries(info).map(([k,v]) => `
      <div class="info-item"><span class="label">${k}</span><span class="value">${esc(v)}</span></div>
    `).join('');
    toast('Info baterai dimuat dengan izin Anda', 'success');
  } catch(e) { toast('Gagal mengambil info baterai', 'error'); }
}

// ============================================================
// ADMIN DASHBOARD
// ============================================================
let adminTab = 'overview';
document.addEventListener('click', (e) => {
  if (e.target.closest('.tab') && e.target.closest('.tab').parentElement.id === 'adminTabs') {
    adminTab = e.target.closest('.tab').dataset.atab;
    $$('#adminTabs .tab').forEach(t => t.classList.toggle('active', t.dataset.atab === adminTab));
    renderAdmin();
  }
});

async function renderAdmin() {
  if (!isAdminRole()) {
    $('#adminContent').innerHTML = `<div class="empty-state"><i data-lucide="shield-x"></i><h3>Akses Ditolak</h3><p>Anda tidak memiliki izin mengakses dashboard admin.</p></div>`;
    lucide.createIcons(); return;
  }
  const wrap = $('#adminContent');
  if (adminTab === 'overview') await renderAdminOverview(wrap);
  else if (adminTab === 'products') renderAdminProducts(wrap);
  else if (adminTab === 'videos') renderAdminVideos(wrap);
  else if (adminTab === 'transactions') await renderAdminTransactions(wrap);
  else if (adminTab === 'users') await renderAdminUsers(wrap);
  else if (adminTab === 'roles') renderAdminRoles(wrap);
}

async function renderAdminOverview(wrap) {
  // Fetch all users and transactions
  const usersSnap = await get(ref(db, 'users'));
  const txSnap = await get(ref(db, 'transactions'));
  const allUsers = usersSnap.val() || {};
  const allTx = txSnap.val() || {};
  const txList = Object.values(allTx);
  const successTx = txList.filter(t => t.status === 'SUCCESS');
  const pendingTx = txList.filter(t => t.status === 'PENDING_VERIFICATION' || t.status === 'PENDING_PAYMENT');
  const totalRevenue = successTx.reduce((s,t) => s + (Number(t.price)||0), 0);

  wrap.innerHTML = `
    <div class="grid grid-4 mb-16">
      <div class="stat-card"><div class="stat-label">Total Pengguna</div><div class="stat-value">${Object.keys(allUsers).length}</div></div>
      <div class="stat-card"><div class="stat-label">Total Produk</div><div class="stat-value">${Object.keys(state.products).length}</div></div>
      <div class="stat-card"><div class="stat-label">Total Video</div><div class="stat-value">${Object.keys(state.videos).length}</div></div>
      <div class="stat-card"><div class="stat-label">Total Transaksi</div><div class="stat-value">${txList.length}</div></div>
      <div class="stat-card"><div class="stat-label">Pendapatan</div><div class="stat-value" style="font-size:1.1rem">${formatRupiah(totalRevenue)}</div></div>
      <div class="stat-card"><div class="stat-label">Transaksi Berhasil</div><div class="stat-value">${successTx.length}</div></div>
      <div class="stat-card"><div class="stat-label">Pending</div><div class="stat-value">${pendingTx.length}</div></div>
      <div class="stat-card"><div class="stat-label">Menunggu Verifikasi</div><div class="stat-value">${txList.filter(t => t.status === 'PENDING_VERIFICATION').length}</div></div>
    </div>
    <div class="card mb-16">
      <h3 style="font-size:1.05rem;margin-bottom:16px">Transaksi Terbaru</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>ID</th><th>User</th><th>Produk</th><th>Total</th><th>Status</th><th>Tanggal</th></tr></thead>
          <tbody>
            ${txList.sort((a,b)=>(b.createdAt||0)-(a.createdAt||0)).slice(0,8).map(t => `
              <tr>
                <td style="font-family:monospace;font-size:.72rem">${esc(t.id)}</td>
                <td>${esc(t.username||'-')}</td>
                <td>${esc(t.productName)}</td>
                <td style="font-weight:600">${formatRupiah(t.price)}</td>
                <td><span class="badge ${badgeClass(t.status)}">${statusLabel(t.status)}</span></td>
                <td>${formatDate(t.createdAt)}</td>
              </tr>
            `).join('') || '<tr><td colspan="6" style="text-align:center;padding:20px;color:var(--text2)">Belum ada transaksi</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>
  `;
  lucide.createIcons();
}

function renderAdminProducts(wrap) {
  const products = Object.entries(state.products).map(([id,p]) => ({id,...p}));
  wrap.innerHTML = `
    <div class="flex-between mb-16">
      <div class="text-muted">${products.length} produk</div>
      <button class="btn btn-primary" style="width:auto" id="addProductBtn"><i data-lucide="plus"></i>Tambah Produk</button>
    </div>
    ${products.length ? `<div class="table-wrap"><table>
      <thead><tr><th>Gambar</th><th>Nama</th><th>Harga</th><th>Stok</th><th>Kategori</th><th>Aksi</th></tr></thead>
      <tbody>${products.map(p => `
        <tr>
          <td><img src="${esc(p.image||'')}" style="width:48px;height:48px;border-radius:8px;object-fit:cover" onerror="this.src='https://via.placeholder.com/48'"></td>
          <td style="max-width:180px;overflow:hidden;text-overflow:ellipsis">${esc(p.name)}</td>
          <td style="color:var(--purple);font-weight:600">${formatRupiah(p.price)}</td>
          <td>${p.stock||0}</td>
          <td>${esc(p.category||'-')}</td>
          <td>
            <button class="btn btn-secondary btn-sm" onclick="editProduct('${p.id}')">Edit</button>
            <button class="btn btn-danger btn-sm" onclick="deleteProduct('${p.id}')">Hapus</button>
          </td>
        </tr>`).join('')}</tbody>
    </table></div>` : `<div class="empty-state"><i data-lucide="package"></i><h3>Belum ada produk</h3></div>`}
  `;
  $('#addProductBtn')?.addEventListener('click', () => editProduct(null));
  lucide.createIcons();
}

window.editProduct = (id) => {
  const p = id ? state.products[id] : {};
  openModal(`
    <div class="modal-header">
      <div class="modal-title">${id?'Edit':'Tambah'} Produk</div>
      <button class="modal-close" data-close-modal><i data-lucide="x"></i></button>
    </div>
    <div class="form-group"><label class="form-label">Nama Produk</label><input class="form-input" id="pfName" value="${esc(p.name||'')}"></div>
    <div class="form-group"><label class="form-label">Deskripsi</label><textarea class="form-input" id="pfDesc">${esc(p.description||'')}</textarea></div>
    <div class="form-group"><label class="form-label">Harga (Rp)</label><input type="number" class="form-input" id="pfPrice" value="${p.price||0}"></div>
    <div class="form-group"><label class="form-label">Stok</label><input type="number" class="form-input" id="pfStock" value="${p.stock||0}"></div>
    <div class="form-group"><label class="form-label">Kategori</label><input class="form-input" id="pfCat" value="${esc(p.category||'')}"></div>
    <div class="form-group"><label class="form-label">URL Gambar</label><input class="form-input" id="pfImg" value="${esc(p.image||'')}" placeholder="https://..."></div>
    <div class="form-group"><label class="form-label">URL File Digital</label><input class="form-input" id="pfFile" value="${esc(p.fileUrl||'')}" placeholder="https://... (dikirim setelah pembayaran berhasil)"></div>
    <button class="btn btn-primary" id="saveProductBtn">Simpan</button>
  `, { wide:true });
  $('#saveProductBtn').addEventListener('click', async () => {
    if (!hasPerm('manage_products')) { toast('Tidak punya izin', 'error'); return; }
    const data = {
      name: $('#pfName').value.trim(),
      description: $('#pfDesc').value.trim(),
      price: Number($('#pfPrice').value)||0,
      stock: Number($('#pfStock').value)||0,
      category: $('#pfCat').value.trim(),
      image: $('#pfImg').value.trim(),
      fileUrl: $('#pfFile').value.trim(),
      updatedAt: Date.now(),
    };
    if (!data.name) { toast('Nama produk wajib diisi', 'error'); return; }
    try {
      if (id) {
        await update(ref(db, `products/${id}`), data);
        toast('Produk diperbarui', 'success');
      } else {
        data.createdAt = Date.now();
        const newRef = push(ref(db, 'products'));
        await set(newRef, data);
        toast('Produk ditambahkan', 'success');
      }
      closeModal();
    } catch(e) { toast('Gagal: ' + e.message, 'error'); }
  });
};

window.deleteProduct = (id) => {
  if (!hasPerm('manage_products')) { toast('Tidak punya izin', 'error'); return; }
  confirmDialog('Hapus Produk', 'Produk akan dihapus permanen. Lanjutkan?', async () => {
    try { await remove(ref(db, `products/${id}`)); toast('Produk dihapus', 'success'); }
    catch(e) { toast('Gagal', 'error'); }
  }, true);
};

function renderAdminVideos(wrap) {
  const videos = Object.entries(state.videos).map(([id,v]) => ({id,...v}));
  wrap.innerHTML = `
    <div class="flex-between mb-16">
      <div class="text-muted">${videos.length} video</div>
      <button class="btn btn-primary" style="width:auto" id="addVideoBtn"><i data-lucide="plus"></i>Tambah Video</button>
    </div>
    ${videos.length ? `<div class="table-wrap"><table>
      <thead><tr><th>Thumb</th><th>Judul</th><th>Kategori</th><th>Views</th><th>Aksi</th></tr></thead>
      <tbody>${videos.map(v => `
        <tr>
          <td><img src="${esc(v.thumbnail||ytThumb(getYoutubeId(v.url||v.youtubeId)))}" style="width:80px;height:45px;border-radius:6px;object-fit:cover"></td>
          <td style="max-width:200px;overflow:hidden;text-overflow:ellipsis">${esc(v.title)}</td>
          <td>${esc(v.category||'-')}</td>
          <td>${v.views||0}</td>
          <td>
            <button class="btn btn-secondary btn-sm" onclick="editVideo('${v.id}')">Edit</button>
            <button class="btn btn-danger btn-sm" onclick="deleteVideo('${v.id}')">Hapus</button>
          </td>
        </tr>`).join('')}</tbody>
    </table></div>` : `<div class="empty-state"><i data-lucide="video"></i><h3>Belum ada video</h3></div>`}
  `;
  $('#addVideoBtn')?.addEventListener('click', () => editVideo(null));
  lucide.createIcons();
}

window.editVideo = (id) => {
  const v = id ? state.videos[id] : {};
  openModal(`
    <div class="modal-header">
      <div class="modal-title">${id?'Edit':'Tambah'} Video</div>
      <button class="modal-close" data-close-modal><i data-lucide="x"></i></button>
    </div>
    <div class="form-group"><label class="form-label">Judul</label><input class="form-input" id="vfTitle" value="${esc(v.title||'')}"></div>
    <div class="form-group"><label class="form-label">Deskripsi</label><textarea class="form-input" id="vfDesc">${esc(v.description||'')}</textarea></div>
    <div class="form-group"><label class="form-label">URL Video (YouTube atau MP4)</label><input class="form-input" id="vfUrl" value="${esc(v.url||'')}" placeholder="https://youtube.com/watch?v=... atau https://.../video.mp4"></div>
    <div class="form-group"><label class="form-label">URL Thumbnail (opsional)</label><input class="form-input" id="vfThumb" value="${esc(v.thumbnail||'')}" placeholder="Kosongkan untuk auto dari YouTube"></div>
    <div class="form-group"><label class="form-label">Kategori</label><input class="form-input" id="vfCat" value="${esc(v.category||'')}"></div>
    <button class="btn btn-primary" id="saveVideoBtn">Simpan</button>
  `, { wide:true });
  $('#saveVideoBtn').addEventListener('click', async () => {
    if (!hasPerm('manage_videos')) { toast('Tidak punya izin', 'error'); return; }
    const data = {
      title: $('#vfTitle').value.trim(),
      description: $('#vfDesc').value.trim(),
      url: $('#vfUrl').value.trim(),
      thumbnail: $('#vfThumb').value.trim(),
      category: $('#vfCat').value.trim(),
      updatedAt: Date.now(),
    };
    if (!data.title || !data.url) { toast('Judul dan URL wajib diisi', 'error'); return; }
    try {
      if (id) {
        await update(ref(db, `videos/${id}`), data);
        toast('Video diperbarui', 'success');
      } else {
        data.createdAt = Date.now();
        data.views = 0;
        const newRef = push(ref(db, 'videos'));
        await set(newRef, data);
        toast('Video ditambahkan', 'success');
      }
      closeModal();
    } catch(e) { toast('Gagal: ' + e.message, 'error'); }
  });
};

window.deleteVideo = (id) => {
  if (!hasPerm('manage_videos')) { toast('Tidak punya izin', 'error'); return; }
  confirmDialog('Hapus Video', 'Video akan dihapus permanen. Lanjutkan?', async () => {
    try { await remove(ref(db, `videos/${id}`)); toast('Video dihapus', 'success'); }
    catch(e) { toast('Gagal', 'error'); }
  }, true);
};

async function renderAdminTransactions(wrap) {
  const txSnap = await get(ref(db, 'transactions'));
  const allTx = Object.entries(txSnap.val() || {}).map(([id,t]) => ({id,...t}));
  allTx.sort((a,b) => (b.createdAt||0) - (a.createdAt||0));
  wrap.innerHTML = `
    <div class="text-muted mb-16">${allTx.length} transaksi</div>
    ${allTx.length ? `<div class="table-wrap"><table>
      <thead><tr><th>ID</th><th>User</th><th>Produk</th><th>Total</th><th>Status</th><th>Tanggal</th><th>Aksi</th></tr></thead>
      <tbody>${allTx.map(t => `
        <tr>
          <td style="font-family:monospace;font-size:.72rem">${esc(t.id)}</td>
          <td>${esc(t.username||'-')}</td>
          <td style="max-width:150px;overflow:hidden;text-overflow:ellipsis">${esc(t.productName)}</td>
          <td style="color:var(--purple);font-weight:600">${formatRupiah(t.price)}</td>
          <td><span class="badge ${badgeClass(t.status)}">${statusLabel(t.status)}</span></td>
          <td>${formatDate(t.createdAt)}</td>
          <td>
            ${t.status === 'PENDING_VERIFICATION' ? `
              <button class="btn btn-success btn-sm" onclick="verifyTx('${t.id}', true)">Verifikasi</button>
              <button class="btn btn-danger btn-sm" onclick="verifyTx('${t.id}', false)">Tolak</button>
            ` : t.status === 'PENDING_PAYMENT' ? `<span class="text-muted">Belum bayar</span>` : '-'}
          </td>
        </tr>`).join('')}</tbody>
    </table></div>` : `<div class="empty-state"><i data-lucide="receipt"></i><h3>Belum ada transaksi</h3></div>`}
  `;
  lucide.createIcons();
}

window.verifyTx = (id, approve) => {
  if (!hasPerm('verify_transactions')) { toast('Tidak punya izin', 'error'); return; }
  const action = approve ? 'VERIFIKASI' : 'TOLAK';
  confirmDialog(`${action} Transaksi`, `Transaksi akan ${approve?'ditandai BERHASIL dan produk dapat diunduh':'ditolak'}. Lanjutkan?`, async () => {
    try {
      const txRef = ref(db, `transactions/${id}`);
      const txSnap = await get(txRef);
      if (!txSnap.exists()) { toast('Transaksi tidak ditemukan', 'error'); return; }
      const tx = txSnap.val();
      if (tx.status === 'SUCCESS') { toast('Transaksi sudah berhasil', 'warning'); return; }
      if (approve) {
        // Decrement stock
        const pRef = ref(db, `products/${tx.productId}`);
        const pSnap = await get(pRef);
        if (pSnap.exists()) {
          const p = pSnap.val();
          const newStock = Math.max(0, (Number(p.stock)||0) - 1);
          await update(pRef, { stock: newStock });
        }
        await update(txRef, {
          status: 'SUCCESS',
          verifiedAt: Date.now(),
          verifiedBy: state.user.uid,
        });
        toast('Transaksi diverifikasi. Produk tersedia untuk pembeli.', 'success');
      } else {
        await update(txRef, {
          status: 'FAILED',
          verifiedAt: Date.now(),
          verifiedBy: state.user.uid,
        });
        toast('Transaksi ditolak', 'info');
      }
    } catch(e) { toast('Gagal: ' + e.message, 'error'); }
  }, !approve);
};

async function renderAdminUsers(wrap) {
  const [snap, roleSnap] = await Promise.all([
    get(ref(db, 'users')), get(ref(db, 'userRoles'))
  ]);
  const roleMap = roleSnap.val() || {};
  const users = Object.entries(snap.val() || {}).map(([uid,u]) => ({uid,...u, role: roleMap[uid] || 'MEMBER'}));
  users.sort((a,b) => (b.createdAt||0) - (a.createdAt||0));
  const roleOptions = Object.keys(state.roles).length ? Object.keys(state.roles) : DEFAULT_ROLES;
  wrap.innerHTML = `
    <div class="text-muted mb-16">${users.length} pengguna</div>
    <div class="table-wrap"><table>
      <thead><tr><th>Username</th><th>Role</th><th>Terakhir Aktif</th><th>Aksi</th></tr></thead>
      <tbody>${users.map(u => `
        <tr>
          <td>${esc(u.username||'-')}</td>
          <td>
            <select class="form-input" style="padding:6px 10px;font-size:.8rem;min-width:120px" onchange="changeUserRole('${u.uid}', this.value)" ${!hasPerm('manage_users')?'disabled':''}>
              ${roleOptions.map(r => `<option value="${esc(r)}" ${u.role===r?'selected':''}>${esc(r)}</option>`).join('')}
            </select>
          </td>
          <td>${formatDate(u.lastActive)}</td>
          <td>${u.uid === state.user.uid ? '<span class="badge badge-purple">Anda</span>' : ''}</td>
        </tr>`).join('')}</tbody>
    </table></div>
  `;
  lucide.createIcons();
}

window.changeUserRole = async (uid, role) => {
  if (!hasPerm('manage_users')) { toast('Tidak punya izin', 'error'); return; }
  // Only DEVELOPER/FOUNDER can assign DEVELOPER/FOUNDER role
  if ((role === 'DEVELOPER' || role === 'FOUNDER' || role === 'OWNER') && !isDeveloper()) {
    toast('Hanya DEVELOPER/FOUNDER yang bisa memberi role ini', 'error'); return;
  }
  try {
    await set(ref(db, `userRoles/${uid}`), role);
    toast(`Role diubah ke ${role}`, 'success');
  } catch(e) { toast('Gagal: ' + e.message, 'error'); }
};

function renderAdminRoles(wrap) {
  if (!hasPerm('manage_roles')) {
    wrap.innerHTML = `<div class="empty-state"><i data-lucide="lock"></i><h3>Akses Terbatas</h3><p>Hanya OWNER/DEVELOPER yang dapat mengelola role.</p></div>`;
    lucide.createIcons(); return;
  }
  const roles = Object.keys(state.roles).length ? state.roles : Object.fromEntries(DEFAULT_ROLES.map(r => [r, {permissions:ROLE_PERMISSIONS[r]||[]}]));
  const allPerms = ['manage_products','manage_videos','manage_users','verify_transactions','view_dashboard','manage_roles','watch_videos','buy_products','vip','resell'];
  wrap.innerHTML = `
    <div class="flex-between mb-16">
      <div class="text-muted">${Object.keys(roles).length} role</div>
      <button class="btn btn-primary" style="width:auto" id="addRoleBtn"><i data-lucide="plus"></i>Tambah Role</button>
    </div>
    <div class="grid grid-2">
      ${Object.entries(roles).map(([r, data]) => `
        <div class="card">
          <div class="flex-between mb-16">
            <div style="font-weight:700;font-size:1.05rem">${esc(r)}</div>
            <div class="flex" style="gap:6px">
              <button class="btn btn-secondary btn-sm" onclick="editRole('${esc(r)}')"><i data-lucide="edit"></i></button>
              ${r !== 'DEVELOPER' && r !== 'FOUNDER' ? `<button class="btn btn-danger btn-sm" onclick="deleteRole('${esc(r)}')"><i data-lucide="trash-2"></i></button>` : ''}
            </div>
          </div>
          <div class="chips" style="margin-bottom:0">
            ${(data.permissions||[]).map(p => `<span class="chip active" style="padding:4px 10px;font-size:.7rem">${esc(p)}</span>`).join('') || '<span class="text-muted">Tidak ada izin</span>'}
          </div>
        </div>
      `).join('')}
    </div>
  `;
  $('#addRoleBtn')?.addEventListener('click', () => editRole(null));
  lucide.createIcons();
}

window.editRole = (roleName) => {
  const isNew = !roleName;
  const roleData = isNew ? {permissions:[]} : (state.roles[roleName] || {permissions:[]});
  const allPerms = ['manage_products','manage_videos','manage_users','verify_transactions','view_dashboard','manage_roles','watch_videos','buy_products','vip','resell','*'];
  openModal(`
    <div class="modal-header">
      <div class="modal-title">${isNew?'Tambah':'Edit'} Role</div>
      <button class="modal-close" data-close-modal><i data-lucide="x"></i></button>
    </div>
    <div class="form-group">
      <label class="form-label">Nama Role</label>
      <input class="form-input" id="roleName" value="${esc(roleName||'')}" ${!isNew?'disabled':''} placeholder="CONTOH_ROLE">
    </div>
    <div class="form-group">
      <label class="form-label">Izin</label>
      <div class="chips" id="permChips">
        ${allPerms.map(p => `<button type="button" class="chip ${(roleData.permissions||[]).includes(p)?'active':''}" data-perm="${esc(p)}">${esc(p)}</button>`).join('')}
      </div>
    </div>
    <button class="btn btn-primary" id="saveRoleBtn">Simpan</button>
  `);
  $$('#permChips .chip').forEach(c => c.addEventListener('click', () => c.classList.toggle('active')));
  $('#saveRoleBtn').addEventListener('click', async () => {
    const name = $('#roleName').value.trim().toUpperCase().replace(/[^A-Z0-9_]/g,'_');
    if (!name) { toast('Nama role wajib diisi', 'error'); return; }
    const perms = $$('#permChips .chip.active').map(c => c.dataset.perm);
    try {
      await set(ref(db, `roles/${name}`), { permissions: perms });
      toast('Role disimpan', 'success');
      closeModal();
    } catch(e) { toast('Gagal: ' + e.message, 'error'); }
  });
};

window.deleteRole = (roleName) => {
  if (roleName === 'DEVELOPER' || roleName === 'FOUNDER') { toast('Role ini tidak bisa dihapus', 'error'); return; }
  confirmDialog('Hapus Role', `Role ${roleName} akan dihapus permanen.`, async () => {
    try { await remove(ref(db, `roles/${roleName}`)); toast('Role dihapus', 'success'); }
    catch(e) { toast('Gagal', 'error'); }
  }, true);
};

// ============================================================
// SIDEBAR / MOBILE
// ============================================================
$('#mobileToggle').addEventListener('click', () => {
  $('#sidebar').classList.toggle('open');
  $('#sidebarOverlay').classList.toggle('active');
});
$('#sidebarOverlay').addEventListener('click', () => {
  $('#sidebar').classList.remove('open');
  $('#sidebarOverlay').classList.remove('active');
});
$('#sidebarNav').addEventListener('click', (e) => {
  const item = e.target.closest('.nav-item');
  if (item && item.dataset.page) go(item.dataset.page);
});

// ============================================================
// INIT
// ============================================================
function hideLoading() {
  setTimeout(() => {
    $('#loadingScreen').classList.add('hidden');
    setTimeout(() => $('#loadingScreen').remove(), 600);
  }, 800);
}

// Check hash route on load
window.addEventListener('hashchange', () => {
  const hash = location.hash.slice(1);
  if (hash && state.user) go(hash.split('/')[0], hash.split('/')[1]);
});

// Init icons after load
window.addEventListener('load', () => {
  lucide.createIcons();
  hideLoading();
  // Set initial tab visibility
  switchAuth('login');
});

// Handle uncaught errors
window.addEventListener('error', (e) => {
  console.error('Uncaught:', e.error);
});
window.addEventListener('unhandledrejection', (e) => {
  console.error('Unhandled:', e.reason);
  if (String(e.reason?.message || '').includes('permission')) {
    toast('Akses ditolak. Periksa izin Firebase.', 'error');
  }
});
