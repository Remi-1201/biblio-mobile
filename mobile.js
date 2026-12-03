/* Biblio iPhone 版 — PC の読書室（reader.html）に足す iPhone だけの部分
   ① ☁️ Google Drive 同期（Biblio-sync/<名前>/mobile.json ← iPhone / pc.json ← PC）
   ② 指で文字を選んだとき、PC と同じ 🔊 読み上げバーを出す
   ③ ⬇️ ダウンロード → iPhone の「共有 / ファイルに保存」 */
(() => {
  'use strict';
  const MB = self.MB, L = MB.L;
  const CLIENT_ID = '567776056599-u0jb5fv4ukokt45g7gkr9sti6ob9ho5g.apps.googleusercontent.com';
  /* drive.file = 同期ファイル（mobile.json / pc.json）を書く。drive.readonly = ドライブの本（EPUB）を読む */
  const SCOPE = 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.readonly';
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
  const G = { tc: null, token: null, exp: 0, ro: false, busy: false, again: false, gsiP: null };   // ro = ドライブの本を読む許可がある
  try { const tk = JSON.parse(localStorage.getItem('gtok') || 'null'); if (tk && tk.exp > Date.now() && 'ro' in tk) { G.token = tk.token; G.exp = tk.exp; G.ro = !!tk.ro; } } catch { /* なし */ }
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
        G.token = r.access_token; G.exp = Date.now() + (r.expires_in || 3600) * 1000; G.ro = /drive\.readonly/.test(r.scope || '');
        try { localStorage.setItem('gtok', JSON.stringify({ token: G.token, exp: G.exp, ro: G.ro })); } catch { /* なし */ }
        if (!G.ro) toast(L('📚 ドライブの本を出すには、ログイン画面で「Google ドライブのファイルの表示」に ✓ を入れてください', '📚 To show your Drive books, tick “See and download your Google Drive files” on the sign-in screen'), true);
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

  /* ---------- 📚 Google ドライブの本（PC の本棚と同じ一覧を出す。中身は開くときに取ってくる） ---------- */
  const nkey = (s) => String(s).normalize('NFC').toLowerCase();
  async function dListEpubs() {      // ドライブの中の EPUB を全部（名前 → ファイル）
    const by = new Map(); let tok = '';
    do {
      const j = await gapi(`${DRV}?pageSize=1000&fields=nextPageToken,files(id,name,size,modifiedTime)&q=${encodeURIComponent("mimeType='application/epub+zip' and trashed=false")}${tok ? '&pageToken=' + encodeURIComponent(tok) : ''}`);
      for (const f of j.files || []) { const k = nkey(f.name); if (!by.has(k)) by.set(k, []); by.get(k).push(f); }
      tok = j.nextPageToken || '';
    } while (tok);
    return by;
  }
  async function dByName(fn) {
    const j = await gapi(`${DRV}?fields=files(id,name,size,modifiedTime)&q=${encodeURIComponent(`name='${qv(fn)}' and trashed=false`)}`);
    return j.files || [];
  }
  const netErr = (e) => !e.status || e.status === 401 || e.status === 403 || e.status === 429 || e.status >= 500;
  async function dBytes(id, range) {
    const h = { Authorization: 'Bearer ' + G.token }; if (range) h.Range = range;
    const r = await fetch(`${DRV}/${id}?alt=media`, { headers: h });
    if (r.status === 401) { G.token = null; localStorage.removeItem('gtok'); paint(); }
    if (!r.ok) { const e = new Error(r.status === 401 ? L('☁️ をタップして Google にログインしてください', 'Tap ☁️ and sign in with Google') : 'Google Drive ' + r.status); e.status = r.status; throw e; }
    return r;
  }
  function remoteBlob(c) {           // ZipRead 用: 必要な所だけ Range で読む（表紙・目次だけ先に取る）
    const size = c.size, T0 = Math.max(0, size - 131072); let tailP = null;
    const get = async (a, b) => { const bl = await (await dBytes(c.id, `bytes=${a}-${b - 1}`)).blob(); return bl.size === size && b - a < size ? bl.slice(a, b) : bl; };
    return { size, read: async (a, b) => {
      a = Math.max(0, a); b = Math.min(size, b);
      if (b <= a) return new Blob([]);
      if (a >= T0) { tailP = tailP || get(T0, size); const t = await tailP; return t.slice(a - T0, b - T0); }
      return get(a, b);
    } };
  }
  /* PC の本棚（pc.json の shelf）→ iPhone の本棚 */
  async function syncShelf(P, manual) {
    if (!P || !Array.isArray(P.shelf)) { G.shelf = 'nopc'; return false; }
    if (!G.ro) { G.shelf = 'noro'; return false; }
    G.shelf = '';
    const want = new Map();
    for (const e of P.shelf) { if (!e || !e.fn || !/\.epub$/i.test(e.fn)) continue; const id = await MB.idOfFn(e.fn); if (!want.has(id)) want.set(id, e); }
    const books = new Map((await MDB.all('books')).map((b) => [b.id, b]));
    const s0 = await stLoad();
    const sig = JSON.stringify(P.shelf);
    const missing = [...want.keys()].some((id) => !(books.get(id) || {}).cloud);
    const relist = manual || sig !== s0.shelfSig || (missing && Date.now() - (s0.shelfAt || 0) > 600000);
    let changed = false;
    if (relist) {
      const drive = await dListEpubs();
      const fnof = {};
      for (const [id, e] of want) {
        let c = drive.get(nkey(e.fn)) || [];
        if (!c.length) { try { c = await dByName(e.fn); } catch { c = []; } }
        const f = c.find((x) => +x.size === +e.size) || c[0];
        if (!f) continue;            // まだドライブに上がっていない → 次の機会に
        const cloud = { id: f.id, size: +f.size, mod: f.modifiedTime || '' };
        const b = books.get(id), path = e.folder + '/' + e.fn, mtime = e.mtime || 0;
        if (!b) {
          await MDB.put('books', { id, fn: e.fn, name: e.fn.replace(/\.epub$/i, ''), ext: 'epub', path, folder: e.folder, size: cloud.size, mtime, cloud, local: false, spine: [], toc: [] });
          if (e.hidden) await MB.lock(async () => { const k = await MB.uk('hidden'); const h = new Set((await MB.kvGet(k)) || []); h.add(id); await MB.kvPut(k, [...h]); });
          fnof[id] = e.fn; changed = true; continue;
        }
        const was = b.cloud, same = was && was.id === cloud.id && was.mod === cloud.mod;
        if (same && b.folder === e.folder && b.mtime === mtime) continue;
        if (!was) b.local = true;                                          // 自分で入れた本が PC の本棚にもあった
        else if (!same) {                                                  // PC で作り直された本 → 新しい方を取り直す
          if (b.local) { await MDB.del('files', id); MB.swDrop(id); }
          b.local = false; b.meta = false; b.size = cloud.size;
        }
        Object.assign(b, { cloud, folder: e.folder, path, mtime });
        await MDB.put('books', b); changed = true;
      }
      for (const b of books.values()) {      // PC の本棚から消えた本
        if (!b.cloud || want.has(b.id)) continue;
        if (b.local) { delete b.cloud; await MDB.put('books', b); } else await MDB.del('books', b.id);
        changed = true;
      }
      await MB.lock(async () => {
        const s = await stLoad(); s.shelfSig = sig; s.shelfAt = Date.now(); await stSave(s);
        if (Object.keys(fnof).length) await MB.kvPut('fnof', Object.assign((await MB.kvGet('fnof')) || {}, fnof));
        if (Array.isArray(P.folders)) { const fs = (await MB.kvGet('folders')) || []; const add = P.folders.filter((x) => typeof x === 'string' && !fs.includes(x)); if (add.length) await MB.kvPut('folders', fs.concat(add)); }
      });
    }
    metaRun();
    return changed;
  }
  /* 表紙・題名・目次だけ先に取る（本ぜんぶはダウンロードしない） */
  let metaBusy = false;
  async function metaRun() {
    if (metaBusy || !tokenOk() || !navigator.onLine) return;
    metaBusy = true;
    try {
      const q = (await MDB.all('books')).filter((b) => b.cloud && !b.local && !b.meta).sort((a, b) => b.mtime - a.mtime);
      let n = 0;
      const one = async (b0) => {
        let info = null, cover = null, bad = false;
        try {
          const zip = await ZipRead.open(remoteBlob(b0.cloud));
          info = await MB.epubInfo(zip);
          if (info.cover && zip.entries.has(info.cover)) cover = await ZipRead.blob(zip, info.cover, ZipRead.mimeOf(info.cover));
        } catch (e) { if (netErr(e)) return; bad = true; }
        const b = await MDB.get('books', b0.id);
        if (!b || b.local || !b.cloud || b.cloud.id !== b0.cloud.id) return;
        if (bad) b.meta = 'ng'; else Object.assign(b, { title: info.title, authors: info.authors, spine: info.spine, toc: info.toc, coverPath: info.cover, cover, meta: true });
        await MDB.put('books', b);
        if (++n % 6 === 0 && self.MB_refresh) self.MB_refresh();
      };
      await Promise.all([0, 1, 2].map(async () => { while (q.length && tokenOk()) await one(q.shift()); }));
      if (n % 6 && self.MB_refresh) self.MB_refresh();
    } finally { metaBusy = false; }
  }
  /* 本を開くとき: ドライブから iPhone へダウンロード（backend.js が呼ぶ） */
  function dlBar(txt) {
    let el = $('mbDl');
    if (txt == null) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('div'); el.id = 'mbDl'; el.setAttribute('translate', 'no'); el.innerHTML = '<span></span><i><u></u></i>'; document.body.appendChild(el); }
    el.firstChild.textContent = txt[0]; el.querySelector('u').style.width = txt[1] + '%';
  }
  MB.cloudGet = async (b) => {
    if (!navigator.onLine) throw new Error(L('📴 オフラインです（この本はまだ iPhone に入っていません）', '📴 Offline (this book is not on the iPhone yet)'));
    if (!tokenOk()) throw new Error(L('☁️ をタップして Google にログインしてください', 'Tap ☁️ and sign in with Google'));
    const name = b.name.replace(/_/g, ' ').slice(0, 40), total = b.cloud.size || b.size || 0;
    const show = (got) => dlBar([`⬇️ ${total ? Math.round(got / total * 100) + '%' : (got / 1048576).toFixed(1) + ' MB'}  ${name}`, total ? Math.min(100, got / total * 100) : 30]);
    show(0);
    try {
      const r = await dBytes(b.cloud.id);
      if (!(r.body && r.body.getReader)) return await r.blob();
      const rd = r.body.getReader(), parts = []; let got = 0;
      for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; show(got); }
      return new Blob(parts, { type: 'application/epub+zip' });
    } finally { dlBar(null); }
  };
  /* ☁️ の印: まだ iPhone に入っていない本 */
  function markCloud() {
    const ids = MB.cloudIds || new Set();
    document.querySelectorAll('.bk[data-k^="book:"]').forEach((el) => { const on = ids.has(el.dataset.k.slice(5)); if (el.classList.contains('mbcloud') !== on) el.classList.toggle('mbcloud', on); });
  }
  let markT = null;
  new MutationObserver(() => { clearTimeout(markT); markT = setTimeout(markCloud, 30); }).observe(document.documentElement, { childList: true, subtree: true });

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
      let changed = await mergePc(P);
      await dWrite('mobile.json', D.dir, await mobilePayload(user), D.mob);
      await MB.lock(async () => { const s = await stLoad(); s.lastSync = Date.now(); s.pcAt = (P && P.at) || s.pcAt || 0; await stSave(s); });
      try { if (await syncShelf(P, manual)) changed = true; } catch (e) { if (manual) toast('📚 ' + e.message, true); }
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
  addEventListener('mb-changed', () => { auto(4000); paint(); markCloud(); });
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
      ${tokenOk() && G.shelf === 'noro' ? `<div class="xprev" style="border-left-color:#e0453a">📚 ${L('ドライブの本を出す許可がありません。下のボタンでもう一度ログインして「Google ドライブのファイルの表示」に ✓ を入れてください。', 'No permission to show your Drive books. Sign in again below and tick “See and download your Google Drive files”.')}</div><button class="xb" id="mbRo">🔑 ${L('もう一度ログイン', 'Sign in again')}</button>` : ''}
      ${tokenOk() && G.shelf === 'nopc' ? `<div class="xprev" style="border-left-color:#f0a73a">💻 ${L('PC の Biblio を一度 起動し直してください（本棚の一覧が Drive に届きます）。', 'Restart Biblio on your PC once (it sends the shelf list to Drive).')}</div>` : ''}
      <div class="xprev">☁️ ${L('しおり・分類・読んだ位置を Google ドライブ経由で PC と同期します（PC が切れていても Drive に届きます）。<br>📚 本棚は PC と同じ本が自動で出ます。☁️ の本はタップで iPhone にダウンロードされ、あとはオフラインでも読めます。',
    'Bookmarks, categories and reading positions sync with the PC through Google Drive (they reach Drive even when the PC is off).<br>📚 The shelf shows the same books as the PC. Tap a ☁️ book to download it to the iPhone; after that it reads offline.')}</div>
      <button class="xb" id="mbExp">${L('💾 しおりをファイルに保存', '💾 Save bookmarks to a file')}</button>`;
    $('mbGo').onclick = () => { if (tokenOk()) syncNow(true); else login(); };
    if ($('mbRo')) $('mbRo').onclick = () => { initTc(); if (G.tc) G.tc.requestAccessToken({ prompt: 'consent' }); };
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
      if (!b || !f) throw new Error(b && b.cloud ? L('☁️ この本はまだ iPhone に入っていません（開くとダウンロードされます）', '☁️ This book is not on the iPhone yet (open it to download)') : L('本が見つかりません', 'Book not found'));
      const file = new File([f], b.fn, { type: 'application/epub+zip' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file] }); return; } catch (err) { if (err && err.name === 'AbortError') return; }
      }
      saveFile(file, b.fn);
    } catch (err) { toast(err.message || String(err), true); }
  }, true);
})();
