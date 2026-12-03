/* Biblio iPhone 版 — PC の読書室（reader.html）に足す iPhone だけの部分
   ① ☁️ Google Drive 同期（Biblio-sync/<名前>/mobile.json ← iPhone / pc.json ← PC）
   ② 指で文字を選んだとき、PC と同じ 🔊 読み上げバーを出す
   ③ ⬇️ ダウンロード → iPhone の「共有 / ファイルに保存」 */
(() => {
  'use strict';
  const MB = self.MB, L = MB.L;
  const CLIENT_ID = '567776056599-u0jb5fv4ukokt45g7gkr9sti6ob9ho5g.apps.googleusercontent.com';
  const SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const SYNC_ROOT = 'Biblio-sync';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function toast(msg, err) {
    const box = $('toasts'); if (!box) return;
    const t = document.createElement('div'); t.className = 'toast ' + (err ? 'err' : ''); t.setAttribute('translate', 'no'); t.textContent = msg;
    box.appendChild(t); setTimeout(() => t.remove(), 4000);
  }
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch { /* なし */ }

  /* ---------- ☁️ Google ログイン ---------- */
  const G = { tc: null, token: null, exp: 0, busy: false, again: false, gsiP: null };
  try { const tk = JSON.parse(localStorage.getItem('gtok') || 'null'); if (tk && tk.exp > Date.now()) { G.token = tk.token; G.exp = tk.exp; } } catch { /* なし */ }
  const tokenOk = () => !!G.token && G.exp > Date.now() + 60000;
  function loadGsi() {
    if (self.google && google.accounts) return Promise.resolve();
    if (G.gsiP) return G.gsiP;
    G.gsiP = new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
      s.onload = res; s.onerror = () => { G.gsiP = null; rej(new Error('offline')); };
      document.head.appendChild(s);
    });
    return G.gsiP;
  }
  function initTc() {
    if (G.tc || !(self.google && google.accounts)) return;
    G.tc = google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID, scope: SCOPE,
      callback: (r) => {
        if (r.error) { toast('☁️ ' + r.error, true); return; }
        G.token = r.access_token; G.exp = Date.now() + (r.expires_in || 3600) * 1000;
        try { localStorage.setItem('gtok', JSON.stringify({ token: G.token, exp: G.exp })); } catch { /* なし */ }
        syncNow(true);
      },
      error_callback: (e) => toast('☁️ ' + L('ログインできませんでした', 'Sign-in failed') + (e && e.type ? ': ' + e.type : ''), true),
    });
  }
  function login() {   // ⚠️ タップの中で呼ぶ（Safari のポップアップ制限）
    initTc();
    if (!G.tc) { toast(L('📴 オフラインです', '📴 Offline'), true); loadGsi().then(initTc).catch(() => {}); return; }
    G.tc.requestAccessToken({ prompt: '' });
  }

  /* ---------- Drive API ---------- */
  async function gapi(url, opt = {}) {
    opt.headers = Object.assign({ Authorization: 'Bearer ' + G.token }, opt.headers || {});
    const r = await fetch(url, opt);
    if (r.status === 401) { G.token = null; localStorage.removeItem('gtok'); throw new Error('401'); }
    const txt = await r.text();
    if (!r.ok) { const e = new Error(r.status + ' ' + txt.slice(0, 160)); e.status = r.status; throw e; }
    try { return JSON.parse(txt); } catch { return txt; }
  }
  const DRV = 'https://www.googleapis.com/drive/v3/files';
  const qv = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  async function dFind(name, parent, folder) {
    let q = `name='${qv(name)}' and trashed=false`;
    if (parent) q += ` and '${parent}' in parents`;
    if (folder) q += " and mimeType='application/vnd.google-apps.folder'";
    const j = await gapi(`${DRV}?fields=files(id,name)&orderBy=createdTime&q=${encodeURIComponent(q)}`);
    return (j.files || [])[0] || null;
  }
  async function dFolder(name, parent) {
    const f = await dFind(name, parent, true); if (f) return f.id;
    const body = { name, mimeType: 'application/vnd.google-apps.folder' }; if (parent) body.parents = [parent];
    return (await gapi(`${DRV}?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).id;
  }
  async function dWrite(name, parent, obj, id) {
    const b = 'bibliob' + MB.hex(8), meta = id ? {} : { name, parents: [parent], mimeType: 'application/json' };
    const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(obj)}\r\n--${b}--`;
    const url = id ? `https://www.googleapis.com/upload/drive/v3/files/${id}?uploadType=multipart&fields=id` : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id';
    return (await gapi(url, { method: id ? 'PATCH' : 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body })).id;
  }
  const dRead = (id) => gapi(`${DRV}/${id}?alt=media`);

  /* ---------- 同期の状態（backend.js の syncMark と同じ入れ物） ---------- */
  async function stLoad() { const s = (await MB.kvGet(await MB.uk('sync'))) || {}; s.dirty = s.dirty || {}; s.dels = s.dels || []; s.seen = s.seen || []; s.drive = s.drive || {}; return s; }
  const stSave = async (s) => MB.kvPut(await MB.uk('sync'), s);
  async function ensureFiles(user) {
    let D = (await stLoad()).drive;
    if (!D.root) D.root = await dFolder(SYNC_ROOT, null);
    if (!D.dir) D.dir = await dFolder(user, D.root);
    if (!D.mob) { const f = await dFind('mobile.json', D.dir); D.mob = f ? f.id : await dWrite('mobile.json', D.dir, { v: 1, items: [] }); }
    if (!D.pc) { const f = await dFind('pc.json', D.dir); D.pc = f ? f.id : await dWrite('pc.json', D.dir, { v: 1, init: true }); }   // PC はこれを「中身だけ」上書きする
    await MB.lock(async () => { const s = await stLoad(); s.drive = D; await stSave(s); });
    return D;
  }

  /* PC の内容を取り込む（同じしおりは新しい方。PC で消したものは消す。まだ送っていないものは残す） */
  async function mergePc(P) {
    if (!P || !Array.isArray(P.items)) return false;
    const pItems = [];
    for (const p of P.items) if (p && p.id && p.fn) pItems.push(Object.assign({}, p, { k: 'book:' + (await MB.idOfFn(p.fn)) }));
    const pcKey = new Map();   // PC の本キー → iPhone の本キー（本ごとの分類 cat.k 用）
    for (const [fn, k] of Object.entries(P.books || {})) pcKey.set(k, 'book:' + (await MB.idOfFn(fn)));
    let changed = false;
    await MB.lock(async () => {
      const s = await stLoad(), d = await MB.bmLoad();
      const before = JSON.stringify(d);
      const loc = new Map(d.items.map((x) => [x.id, x]));
      const pend = new Set(s.dels.map((x) => x.id)), pIds = new Set(pItems.map((x) => x.id));
      for (const p of pItems) {
        if (pend.has(p.id)) continue;
        const pt = Math.round((p.edited || p.t || 0) * 1000);
        if (s.dirty[p.id] && s.dirty[p.id] > pt + 1) continue;     // iPhone の方が新しい → 送るまで残す
        delete s.dirty[p.id];
        loc.set(p.id, p);
      }
      const seen = new Set(s.seen);
      for (const id of [...loc.keys()]) if (!pIds.has(id) && seen.has(id) && !s.dirty[id]) loc.delete(id);
      d.items = [...loc.values()].sort((a, b) => (a.t || 0) - (b.t || 0));
      s.seen = [...pIds];
      s.dels = s.dels.filter((x) => pIds.has(x.id));
      if (Array.isArray(P.cats) && !(s.catsT && (P.cats_t || 0) < s.catsT)) {     // 分類: iPhone で直してまだ届いていなければ iPhone のまま
        d.cats = P.cats.map((c) => (c.k && pcKey.has(c.k) ? Object.assign({}, c, { k: pcKey.get(c.k), pk: c.k }) : c));
        delete s.catsT;
      }
      changed = JSON.stringify(d) !== before;
      if (changed) await MB.bmWrite(d);
      await stSave(s);
    });
    const items = [];
    const cur = await MB.lock(MB.readLoad), curT = new Map(cur.recent.map((r) => [r.k, +r.t || 0]));
    for (const [fn, r] of Object.entries(P.reading || {})) {
      if (!r) continue;
      const k = 'book:' + (await MB.idOfFn(fn));
      if ((+r.t || 0) <= (curT.get(k) || 0)) continue;
      const pos = {}; for (const x of ['i', 'y']) if (typeof r[x] === 'number') pos[x] = r[x];
      items.push({ k, title: r.title || fn.replace(/\.epub$/i, ''), pct: r.pct || 0, t: r.t || 0, pos });
    }
    if (items.length) { await MB.readingSave({ items }, true); changed = true; }
    return changed;
  }
  async function mobilePayload(user) {
    const s = await stLoad(), d = await MB.lock(MB.bmLoad), fnof = (await MB.kvGet('fnof')) || {};
    const fnOfK = (k) => fnof[String(k || '').slice(5)] || '';
    const items = [];
    for (const m of d.items) {
      if (!s.dirty[m.id]) continue;
      const fn = m.fn || fnOfK(m.k); if (!fn) continue;
      items.push(Object.assign({}, m, { fn, mt: s.dirty[m.id] }));
    }
    const rd = await MB.lock(MB.readLoad), reading = {};
    for (const r of rd.recent) {
      const fn = fnOfK(r.k); if (!fn) continue;
      const p = rd.pos[r.k] || {};
      reading[fn] = { title: r.title || '', pct: r.pct || 0, t: r.t || 0, i: p.i, y: p.y };
    }
    const out = { v: 2, user, at: Date.now(), items, dels: s.dels, reading };
    if (s.catsT) { out.cats_t = s.catsT; out.cats = d.cats.map((c) => { const o = { id: c.id, name: c.name, icon: c.icon }; if (c.k) { const fn = fnOfK(c.k); if (fn) o.fn = fn; else o.k = c.pk || c.k; } return o; }); }
    return out;
  }

  async function syncNow(manual) {
    if (G.busy) { G.again = true; return; }
    const user = await MB.user();
    if (!user) return;
    if (!tokenOk()) { if (manual) login(); paint(); return; }
    if (!navigator.onLine) { if (manual) toast(L('📴 オフラインです', '📴 Offline')); return; }
    G.busy = true; paint('wait');
    try {
      let D, P;
      try { D = await ensureFiles(user); P = await dRead(D.pc); }
      catch (e) {
        if (e.status !== 404) throw e;
        await MB.lock(async () => { const s = await stLoad(); s.drive = {}; await stSave(s); });
        D = await ensureFiles(user); P = await dRead(D.pc);
      }
      if (typeof P === 'string') { try { P = JSON.parse(P || '{}'); } catch { P = {}; } }
      const changed = await mergePc(P);
      await dWrite('mobile.json', D.dir, await mobilePayload(user), D.mob);
      await MB.lock(async () => { const s = await stLoad(); s.lastSync = Date.now(); s.pcAt = (P && P.at) || s.pcAt || 0; await stSave(s); });
      if (manual) toast(L('☁️ 同期しました', '☁️ Synced'));
      if (changed && self.MB_refresh) self.MB_refresh();
      G.err = '';
    } catch (e) {
      G.err = e.message === '401' ? '' : e.message;
      if (e.message === '401') { if (manual) login(); }
      else if (manual) toast('☁️ ' + L('同期できませんでした', 'Sync failed') + ': ' + e.message, true);
    } finally {
      G.busy = false; paint();
      if (G.again) { G.again = false; auto(1500); }
    }
  }
  let autoT = null;
  function auto(ms) { clearTimeout(autoT); autoT = setTimeout(() => { if (tokenOk() && navigator.onLine && document.visibilityState === 'visible') syncNow(false); }, ms); }
  addEventListener('online', () => auto(1000));
  addEventListener('mb-changed', () => { auto(4000); paint(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') auto(800); });
  setInterval(() => auto(0), 60000);

  /* ---------- ☁️ ボタンと画面（PC の設定画面と同じ部品 .xm / .xs） ---------- */
  let btn = null;
  async function paint(force) {
    if (!btn) return;
    let c = force || '';
    if (!c) {
      try {
        const s = await stLoad();
        c = G.err ? 'ng' : !tokenOk() ? (s.lastSync ? 'off' : '') : (Object.keys(s.dirty).length || s.dels.length || s.catsT) ? 'wait' : s.lastSync ? 'ok' : '';
      } catch { c = ''; }
    }
    btn.dataset.s = c;
    if ($('mbSync') && !$('mbSync').classList.contains('hidden')) renderModal();
  }
  async function renderModal() {
    const user = await MB.user(); if (!user) return;
    const s = await stLoad(), d = await MB.lock(MB.bmLoad);
    const pend = Object.keys(s.dirty).length + s.dels.length + (s.catsT ? 1 : 0);
    const when = s.lastSync ? new Date(s.lastSync).toLocaleString(L('ja', 'en')) : L('まだ', 'never');
    const pcWhen = s.pcAt ? new Date(s.pcAt).toLocaleString(L('ja', 'en')) : '—';
    $('mbSyncB').innerHTML = `
      <div class="mbrow"><span class="e">👤</span><b>${esc(user)}</b><small>${L('PC の Biblio と同じ名前にすると同期できます', 'Use the same name as in Biblio on your PC')}</small></div>
      <button class="xgo" id="mbGo">${G.busy ? '⏳' : tokenOk() ? L('🔄 いま同期', '🔄 Sync now') : L('🔑 Google でログイン', '🔑 Sign in with Google')}</button>
      <div class="mbstat">
        <span>🕒 ${L('最後の同期', 'Last sync')}</span><b>${esc(when)}</b>
        <span>💻 ${L('PC のデータ', 'PC data')}</span><b>${esc(pcWhen)}</b>
        <span>⏳ ${L('未送信', 'Waiting')}</span><b>${pend}</b>
        <span>🔖 ${L('しおり', 'Bookmarks')}</span><b>${d.items.length}</b>
      </div>
      ${G.err ? `<div class="xprev" style="border-left-color:#e0453a">⚠️ ${esc(G.err)}</div>` : ''}
      <div class="xprev">☁️ ${L('しおり・分類・読んだ位置を Google ドライブ経由で PC と同期します（PC が切れていても Drive に届きます）。<br>📚 本（EPUB）は「＋ 本を追加」で iPhone に入れます。PC と同じファイル名の本がつながります。',
    'Bookmarks, categories and reading positions sync with the PC through Google Drive (they reach Drive even when the PC is off).<br>📚 Add books (EPUB) with “＋ Add books”. Books are matched with the PC by file name.')}</div>
      <button class="xb" id="mbExp">${L('💾 しおりをファイルに保存', '💾 Save bookmarks to a file')}</button>`;
    $('mbGo').onclick = () => { if (tokenOk()) syncNow(true); else login(); };
    $('mbExp').onclick = async () => {
      const rd = await MB.lock(MB.readLoad);
      saveFile(new Blob([JSON.stringify({ items: d.items, cats: d.cats, reading: rd }, null, 1)], { type: 'application/json' }), `biblio-bookmarks-${new Date().toISOString().slice(0, 10)}.json`);
    };
  }
  function mount() {
    const theme = $('themeBtn'); if (!theme || btn) return;
    btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'mbSyncBtn'; btn.className = theme.className + ' mbsync'; btn.setAttribute('translate', 'no');
    btn.title = L('☁️ PC と同期', '☁️ Sync with PC'); btn.innerHTML = '☁️<i></i>';
    theme.parentNode.insertBefore(btn, theme);
    const m = document.createElement('div');
    m.className = 'xm hidden'; m.id = 'mbSync'; m.setAttribute('translate', 'no');
    m.innerHTML = `<div class="xs"><div class="xs-h"><span style="font-size:22px">☁️</span><b>${L('PC と同期', 'Sync with PC')}</b><button class="ib" id="mbSyncX">✕</button></div><div class="xs-b" id="mbSyncB"></div></div>`;
    document.body.appendChild(m);
    m.onclick = (e) => { if (e.target === m || e.target.id === 'mbSyncX') m.classList.add('hidden'); };
    btn.onclick = async () => {
      if (!(await MB.user())) return;
      loadGsi().then(initTc).catch(() => {});
      m.classList.remove('hidden'); renderModal();
    };
    const rl = $('reloadBtn'); if (rl) rl.title = L('🔄 本棚を読み込み直す', '🔄 Reload the shelf');
    paint();
    if (tokenOk()) { loadGsi().then(initTc).catch(() => {}); auto(1500); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();

  /* ---------- 👆 指で選んだ文字 → PC と同じ 🔊 バー（PC は mouseup で出す） ---------- */
  function hookSel(doc) {
    if (!doc || doc.__mbSel) return; doc.__mbSel = true;
    let t = null;
    doc.addEventListener('selectionchange', () => {
      clearTimeout(t);
      t = setTimeout(() => { try { doc.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); } catch { /* なし */ } }, 350);
    });
  }
  hookSel(document);
  document.addEventListener('load', (e) => {   // 本文の iframe が読み込まれるたび
    const f = e.target;
    if (f && f.tagName === 'IFRAME') { try { hookSel(f.contentDocument); } catch { /* なし */ } }
  }, true);

  /* ---------- ⬇️ ダウンロード → 共有シート / ファイルに保存 ---------- */
  function saveFile(blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.style.display = 'none';
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 60000);
  }
  document.addEventListener('click', async (e) => {
    const a = e.target.closest && e.target.closest('a[href*="/api/rd/download"]');
    if (!a) return;
    e.preventDefault();
    try {
      const id = new URL(a.href, location.href).searchParams.get('id');
      const b = await MDB.get('books', id), f = await MDB.get('files', id);
      if (!b || !f) throw new Error(L('本が見つかりません', 'Book not found'));
      const file = new File([f], b.fn, { type: 'application/epub+zip' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file] }); return; } catch (err) { if (err && err.name === 'AbortError') return; }
      }
      saveFile(file, b.fn);
    } catch (err) { toast(err.message || String(err), true); }
  }, true);
})();
