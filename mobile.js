/* Biblio iPhone 版 — PC の読書室（reader.html）に足す iPhone だけの部分
   ① ☁️ Google Drive 同期（Biblio-sync/<名前>/mobile.json ← iPhone / pc.json ← PC）
   ② 指で文字を選んだとき、PC と同じ 🔖 しおり / 🔊 読み上げバーを出す（画面の下に固定 → mobile.css）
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
  function toast(msg, err, ms) {
    const box = $('toasts'); if (!box) return;
    const t = document.createElement('div'); t.className = 'toast ' + (err ? 'err' : ''); t.setAttribute('translate', 'no'); t.textContent = msg;
    box.appendChild(t); setTimeout(() => t.remove(), ms || 4000);
  }
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch { /* なし */ }

  /* ---------- ☁️ Google ログイン ---------- */
  const G = { tc: null, token: null, exp: 0, ro: false, busy: false, again: false, gsiP: null, gsiNg: false, pend: null, authing: 0, chg: false, user: undefined, tokU: undefined };   // ro = ドライブの本を読む許可がある
  /* gtok = { token, exp, ro, u } … u = その Google ログインをした Biblio の人。ほかの人の Google は使わない（u が無いのは古い形） */
  try { const tk = JSON.parse(localStorage.getItem('gtok') || 'null'); if (tk && tk.exp > Date.now() && 'ro' in tk) { G.token = tk.token; G.exp = tk.exp; G.ro = !!tk.ro; G.tokU = 'u' in tk ? tk.u : undefined; } } catch { /* なし */ }
  const tokenOk = () => !!G.token && G.exp > Date.now() + 60000 && G.user !== undefined && (G.tokU === undefined || G.tokU === G.user);
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* なし */ } };
  function loadGsi() {
    if (self.google && google.accounts) return Promise.resolve();
    if (G.gsiP) return G.gsiP;
    G.gsiP = new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
      s.onload = () => { G.gsiNg = false; res(); }; s.onerror = () => { G.gsiP = null; G.gsiNg = true; rej(new Error('offline')); };
      document.head.appendChild(s);
    });
    return G.gsiP;
  }
  function initTc() {
    if (G.tc || !(self.google && google.accounts)) return;
    G.tc = google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID, scope: SCOPE,
      callback: async (r) => {
        G.authing = 0;
        if (r.error) { if (G.pend) return welcomeDone(false); toast('☁️ ' + r.error, true); return; }
        const name = G.pend || (await MB.user());
        let mail = '';
        if (G.pendNew) {                          // 新しい人: ほかの人と同じ Google アカウントはだめ
          tblMsg('⏳ ' + L('Google アカウントを確かめています…', 'Checking the Google account…'));
          mail = await gMail(r.access_token);
          const who = mail && (await mailOwner(mail, name));
          if (who) return welcomeDone(false, { who, mail });   // このトークンは使わない（取り消すと その人の許可まで消えるので しない）
        }
        G.token = r.access_token; G.exp = Date.now() + (r.expires_in || 3600) * 1000; G.ro = /drive\.readonly/.test(r.scope || ''); G.tokU = name || null;
        lsSet('gtok', JSON.stringify({ token: G.token, exp: G.exp, ro: G.ro, u: G.tokU }));
        if (!G.ro) toast(L('📚 ドライブの本を出すには、ログイン画面で「Google ドライブのファイルの表示」に ✓ を入れてください', '📚 To show your Drive books, tick “See and download your Google Drive files” on the sign-in screen'), true);
        if (name) {
          lsSet('gEver:' + name, '1');           // 次から、期限切れのときは「ようこそ」画面で聞く
          if (mail) lsSet('ghint:' + name, mail);
          const hint = mail ? Promise.resolve() : gapi('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)')        // 次のログインでアカウント選びを省く
            .then((a) => { if (a && a.user && a.user.emailAddress) lsSet('ghint:' + name, a.user.emailAddress); }).catch(() => {});
          if (G.pend) await Promise.race([hint, new Promise((r) => setTimeout(r, 2500))]);   // 読み直す前に覚える
        }
        if (G.pend) return welcomeDone(true);
        syncNow(true);
      },
      error_callback: (e) => {
        G.authing = 0;
        if (G.pend) return welcomeDone(false);
        toast('☁️ ' + L('ログインできませんでした', 'Sign-in failed') + (e && e.type ? ': ' + e.type : ''), true);
      },
    });
  }
  function askToken(name, prompt) {   // ⚠️ タップの中で呼ぶ（Safari のポップアップ制限）
    const o = { prompt: prompt || '' }, hint = name && lsGet('ghint:' + name);
    if (hint) o.login_hint = hint;
    G.authing = Date.now();
    G.tc.requestAccessToken(o);
  }
  async function gMail(token) {        // そのトークンの Google アカウント（メール）。わからなければ ''
    try {
      const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 8000);
      const r = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', { headers: { Authorization: 'Bearer ' + token }, signal: ac.signal });
      clearTimeout(tm);
      const j = await r.json();
      return ((j.user && j.user.emailAddress) || '').toLowerCase();
    } catch { return ''; }
  }
  async function mailOwner(mail, name) {   // この iPhone で、その Google アカウントを使っているほかの人
    let users = [];
    try { users = ((await (await fetch('/api/auth')).json()).users || []).map((x) => x.name); } catch { /* なし */ }
    return users.find((n) => n.toLowerCase() !== String(name).toLowerCase() && (lsGet('ghint:' + n) || '').toLowerCase() === mail) || '';
  }
  function login() {
    initTc();
    if (!G.tc) { toast(L('📴 オフラインです', '📴 Offline'), true); loadGsi().then(initTc).catch(() => {}); return; }
    askToken(G.user || null);
  }

  /* ---------- 👤「ようこそ」画面: 名前をタップ → そのまま Google ログイン ---------- */
  const tbl = () => document.querySelector('.tblogin');
  function tblMsg(txt) { const e = tbl() && tbl().querySelector('#tblErr'); if (e) { e.classList.remove('bad'); e.textContent = txt; } }
  const nameOk = (s) => s && s.length <= 32 && !/[\\/:*?"<>|\x00-\x1f]/.test(s) && !/^[._]/.test(s) && !s.endsWith('.');   // backend.js authLogin と同じ
  document.addEventListener('click', (e) => {      // i18n.js のログイン処理より先に受け取る（capture）
    const t = e.target.closest && e.target.closest('.tblogin [data-user], .tblogin [data-create]');
    if (!t || !navigator.onLine) return;            // オフライン → いつもどおり（本は読める）
    let name = t.dataset.user, isNew = false;
    if (t.hasAttribute('data-create')) {           // ＋ 新しい人 → 「はじめる」で、すぐ Google ログイン → 同期
      const inp = tbl().querySelector('#tblName');
      name = String(inp ? inp.value : '').split(/\s+/).filter(Boolean).join(' ');
      if (!nameOk(name)) return;                    // 名前がだめ → i18n.js がいつものエラーを出す
      isNew = true;
    }
    initTc();
    if (!G.tc) {
      if (G.gsiNg) { try { sessionStorage.setItem('mbGSkip', '1'); } catch { /* なし */ } return; }   // Google に届かない → いつもどおり入る
      e.stopPropagation(); e.preventDefault();
      tblMsg('⏳ ' + L('Google を準備しています… もう一度タップしてください', 'Getting Google ready… please tap again'));
      loadGsi().then(initTc).catch(() => {});
      return;
    }
    e.stopPropagation(); e.preventDefault();
    if (G.pend && Date.now() - G.authing < 3000) return;   // 2 度押し → 1 回だけ
    G.pend = name; G.pendNew = isNew;
    tbl().querySelectorAll('.tbuser').forEach((b) => b.classList.toggle('on', b === t));
    tblMsg('🔑 ' + (isNew ? L(`「${name}」の Google アカウントでログインしてください（ほかの人のアカウントは使えません → 「別のアカウントを使用」）`, `Sign in with ${name}’s own Google account (not someone else’s → “Use another account”)`)
      : L('Google にログインしています…', 'Signing in with Google…')));
    askToken(isNew ? null : name, isNew ? 'select_account' : '');   // 新しい人 → アカウントを選んでもらう
  }, true);
  async function welcomeDone(ok, dup) {             // Google ログインが終わった（やめた）→ Biblio に入る
    const name = G.pend, isNew = G.pendNew; G.pend = null; G.pendNew = false;
    if (!ok && isNew) {                             // 新しい人は Google ログインが必要（本も しおりも Drive から）→ 画面に残る
      const e = tbl() && tbl().querySelector('#tblErr');
      if (e && dup) { e.classList.add('bad'); e.textContent = '⚠️ ' + L(`${dup.mail} は「${dup.who}」の Google アカウントです。「${name}」には別の Google アカウントでログインしてください（「✓ はじめる」→「別のアカウントを使用」）`, `${dup.mail} is ${dup.who}’s Google account. Sign in to “${name}” with a different Google account (“✓ Start” → “Use another account”)`); }
      else if (e) { e.classList.add('bad'); e.textContent = '⚠️ ' + L('Google にログインしてください（本・しおりは Google ドライブから同期します）。もう一度「✓ はじめる」をタップ', 'Please sign in with Google (books and bookmarks sync through Google Drive). Tap “✓ Start” again'); }
      return;
    }
    if (!ok) { try { sessionStorage.setItem('mbGSkip', '1'); } catch { /* なし */ } }   // この起動中はもう聞かない
    const same = self.TB_I18N && TB_I18N.user === name;   // アプリに戻ってきただけ（同じ人）→ 画面はそのまま
    try { await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) }); } catch { /* なし */ }
    if (!same) { location.reload(); return; }
    if (tbl()) tbl().remove();
    paint();
    if (ok) syncNow('open');
    else toast(L('☁️ Google にログインしていません（同期はあとで ☁️ から）', '☁️ Not signed in with Google (sync later with ☁️)'));
  }
  async function askWelcome() {                     // アプリに戻ってきたとき Google の期限が切れていた → 「ようこそ」画面
    if (tbl() || tokenOk() || !navigator.onLine || (G.authing && Date.now() - G.authing < 120000)) return;
    if (!(self.TB_I18N && TB_I18N.openLogin)) return;
    const u = await MB.user();
    if (!u || !lsGet('gEver:' + u)) return;
    try { sessionStorage.removeItem('mbGSkip'); } catch { /* なし */ }
    const a = await (await fetch('/api/auth')).json().catch(() => ({}));
    if (a.user !== null || !Array.isArray(a.users) || tbl()) return;
    TB_I18N.openLogin(a);
    loadGsi().then(initTc).catch(() => {});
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
  async function dWrite(name, parent, obj, id, keep) {   // keep = アプリを閉じる途中でも送り切る（keepalive は 64KB まで）
    const b = 'bibliob' + MB.hex(8), meta = id ? {} : { name, parents: [parent], mimeType: 'application/json' };
    const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(obj)}\r\n--${b}--`;
    const url = id ? `https://www.googleapis.com/upload/drive/v3/files/${id}?uploadType=multipart&fields=id` : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id';
    return (await gapi(url, { method: id ? 'PATCH' : 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body, keepalive: !!keep && body.length < 60000 })).id;
  }
  async function dPut(name, parent, type, buf) {   // 絵などのファイルを置く（同じ名前が もうあれば 置き直さない）
    const old = await dFind(name, parent); if (old) return old.id;
    const b = 'bibliob' + MB.hex(8), body = new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [parent], mimeType: type })}\r\n--${b}\r\nContent-Type: ${type}\r\n\r\n`, buf, `\r\n--${b}--`]);
    return (await gapi('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body })).id;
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
  /* PC の無い人の本棚: 共有してもらったフォルダ（例: 持ち主の Ebook）＋ 自分のドライブの「Ebook」フォルダ の EPUB。
     フォルダの形は PC と同じ見え方に（Ebook/History…）。 */
  const FOLDER = 'application/vnd.google-apps.folder', EPUB = 'application/epub+zip';
  async function dListAll(q, fields) {
    const out = []; let tok = '';
    do {
      const j = await gapi(`${DRV}?pageSize=1000&fields=nextPageToken,files(${fields})&q=${encodeURIComponent(q)}${tok ? '&pageToken=' + encodeURIComponent(tok) : ''}`);
      out.push(...(j.files || [])); tok = j.nextPageToken || '';
    } while (tok);
    return out;
  }
  async function driveShelf() {
    const F = 'id,name,mimeType,size,modifiedTime';
    const raw = [
      ...(await dListAll(`sharedWithMe and mimeType='${FOLDER}' and trashed=false`, F)),
      ...(await dListAll(`name='Ebook' and 'me' in owners and mimeType='${FOLDER}' and trashed=false`, F)),
    ];
    // 共有されたのが TranslateBooks など「Ebook を中に持つフォルダ」なら、その中の Ebook だけを本棚の元にする
    // （TranslateApps・Users などを歩かない／フォルダの形を PC と同じ Ebook/<棚> に）
    const roots = [];
    for (const r of raw) {
      if (r.name !== 'Ebook') {
        const sub = await dListAll(`'${r.id}' in parents and name='Ebook' and mimeType='${FOLDER}' and trashed=false`, F);
        if (sub.length) { roots.push(...sub); continue; }
      }
      roots.push(r);
    }
    const shelf = [], seenF = new Set(), seenB = new Set();
    const add = (f, segs) => {
      if (seenB.has(f.id) || !/\.epub$/i.test(f.name)) return; seenB.add(f.id);
      const ei = segs.lastIndexOf('Ebook');
      const folder = (ei >= 0 ? segs.slice(ei) : ['Ebook', ...segs]).join('/');
      shelf.push({ fn: f.name, folder, size: +f.size || 0, mtime: Math.round(Date.parse(f.modifiedTime || 0) / 1000) || 0, hidden: false, file: f });
    };
    const todo = roots.map((r) => [r, [r.name]]);
    let visits = 0;
    const worker = async () => {
      while (todo.length && visits < 300) {
        const [dir, segs] = todo.shift();
        if (seenF.has(dir.id)) continue; seenF.add(dir.id); visits++;
        const kids = await dListAll(`'${dir.id}' in parents and trashed=false and (mimeType='${FOLDER}' or mimeType='${EPUB}' or mimeType='application/octet-stream')`, F);
        for (const k of kids) {
          if (k.mimeType === FOLDER) { if (!k.name.startsWith('.') && !k.name.startsWith('_')) todo.push([k, segs.concat(k.name)]); }
          else add(k, segs);
        }
      }
    };
    await Promise.all([0, 1, 2, 3].map(worker));
    for (const f of await dListAll(`sharedWithMe and mimeType='${EPUB}' and trashed=false`, F)) add(f, []);   // 1 冊だけ共有された本
    const folders = [...new Set(shelf.map((e) => e.folder.split('/')[1]).filter(Boolean))].sort();
    return { shelf, folders };
  }
  /* PC のある人: ドライブの Ebook フォルダを iPhone が自分で見る → PC（server.py）が止まっていても、ドライブに足した本・フォルダがすぐ出る。
     「Ebook」という名前のフォルダは ほかにもあるかもしれない → PC の本棚（pc.json）の本がいちばん多く入っているもの（半分以上）を選び、id を覚える。
     戻り値 { id, files: Map(名前 → [{ f, folder }]), folders }。分からない・空 → null（今までどおり pc.json だけで出す） */
  const winName = (s) => String(s).normalize('NFC').replace(/[<>:"/\\|?*]/g, '_');   // Windows で使えない字は PC では _ になる → 同じ名前に
  async function libScan(pcShelf, id) {
    const F = 'id,name,mimeType,size,modifiedTime', mine = pcShelf.filter((e) => /^Ebook(\/|$)/.test(e.folder || '')).map((e) => nkey(e.fn));
    const walk = async (rootId) => {
      const files = new Map(), folders = [], dirs = new Map([['Ebook', rootId]]), seen = new Set(), todo = [[rootId, 'Ebook']];
      const step = async ([dir, path]) => {
        if (seen.has(dir)) return []; seen.add(dir);
        if (seen.size > 400) throw new Error('too many folders');   // 途中までの一覧で「消えた」と まちがえない
        const next = [];
        for (const k of await dListAll(`'${dir}' in parents and trashed=false and (mimeType='${FOLDER}' or mimeType='${EPUB}' or mimeType='application/octet-stream')`, F)) {
          const name = winName(k.name);
          if (k.mimeType === FOLDER) { next.push([k.id, path + '/' + name]); if (!dirs.has(path + '/' + name)) dirs.set(path + '/' + name, k.id); if (path === 'Ebook' && !/^[._]/.test(name)) folders.push(name); }
          else if (/\.epub$/i.test(name)) { const q = nkey(name); if (!files.has(q)) files.set(q, []); files.get(q).push({ f: k, fn: name, folder: path }); }
        }
        return next;
      };
      while (todo.length) todo.push(...(await Promise.all(todo.splice(0, 6).map(step))).flat());
      return { id: rootId, files, dirs, folders: folders.sort(), hit: mine.filter((k) => files.has(k)).length };
    };
    if (id) { try { const r = await walk(id); if (r.files.size && (r.hit || !mine.length)) return r; } catch (e) { if (netErr(e) || !e.status) throw e; } }   // 覚えた id が だめになった → 探し直す
    let best = null;
    const cand = await dListAll(`name='Ebook' and mimeType='${FOLDER}' and trashed=false`, F);
    for (const d of cand) {
      let r; try { r = await walk(d.id); } catch (e) { if (e.status) throw e; continue; }
      if (!best || r.hit > best.hit) best = r;
    }
    if (!mine.length) return cand.length === 1 && best && best.files.size ? best : null;   // PC の本棚がまだ空 → 1 つしかなければ それ
    return best && best.hit && best.hit * 2 >= mine.length ? best : null;
  }
  /* pc.json の本棚に、ドライブで 増えた・移した・消えた本 を合わせる。本ごとのドライブのファイルは file に */
  function libMerge(P, lib) {
    const out = [], used = new Set();
    for (const e of P.shelf) {
      if (!e || !e.fn) continue;
      const k = nkey(e.fn), inLib = /^Ebook(\/|$)/.test(e.folder || '');
      if (!inLib) { out.push(e); used.add(k); continue; }            // Trilingual など Ebook の外の本 → PC の一覧のまま
      const c = lib.files.get(k); if (!c) continue;                   // Ebook に もう無い（ドライブで消した）・まだ上がっていない
      const x = c.find((y) => y.folder === e.folder) || c.find((y) => +y.f.size === +e.size) || c[0];
      out.push({ ...e, folder: x.folder, file: x.f }); used.add(k);
    }
    for (const [k, c] of lib.files) {
      if (used.has(k)) continue;                                      // PC がまだ知らない本
      const t = (y) => Math.round(Date.parse(y.f.modifiedTime || 0) / 1000) || 0, x = c.slice().sort((a, b) => t(b) - t(a))[0];
      out.push({ fn: x.fn, folder: x.folder, size: +x.f.size || 0, mtime: t(x), hidden: false, file: x.f });
    }
    return { shelf: out, folders: lib.folders, lib: true };
  }
  /* ---------- 📤 iPhone で「📥 本を追加」した本 → ドライブの Ebook/<フォルダ> へ（PC・ほかの端末にも出る） ----------
     本の情報の up = 追加した人（まだ送っていない）。upR = 中継に置いた（PC が Ebook へ移す）。
     drive.file の権限では、アプリが作っていないフォルダ（Ebook/JP など）に書けないことがある（403 / 404）
     → Biblio-sync/<名前>/add/<本の id>.epub と .json に置き、PC（server.py の _ms_adds）が Ebook へ移す。 */
  const inEbook = (b) => /^Ebook(\/|$)/.test(b.folder || '');
  async function upPrep(user) {       // 送る前の準備: 前の版で入れた本にも 印を付ける・PC と同じ ファイル名に そろえる
    if (!(await MB.kvGet('upMig'))) {
      // 自分で入れた本だけ: ドライブから来た本は meta / goneMod がある・mtime が整数（自分で入れた本は Date.now()/1000）→ ドライブで消した本を 送り返さない
      for (const b of await MDB.all('books')) if (b.local && !b.cloud && !b.up && !b.goneMod && !b.meta && b.mtime % 1 && inEbook(b)) { b.up = user; await MDB.put('books', b); }
      await MB.kvPut('upMig', 1);
    }
    for (const b of await MDB.all('books')) {
      const fn = winName(b.fn); if (b.up !== user || b.cloud || fn === b.fn) continue;   // 濁点が分かれた名前（NFD）・Windows で使えない字 → 本の id が PC と ちがってしまう
      const id = await MB.idOfFn(fn), o = 'book:' + b.id, n = 'book:' + id, old = String(b.fn).toLowerCase();
      if (id !== b.id) {
        if (await MDB.get('books', id)) continue;
        await MDB.put('files', await MDB.get('files', b.id), id);
      }
      await MDB.put('books', { ...b, id, fn, name: fn.replace(/\.epub$/i, ''), path: b.folder + '/' + fn });
      await MB.lock(async () => {
        const m = (await MB.kvGet('fnof')) || {}; delete m[b.id]; m[id] = fn; await MB.kvPut('fnof', m);
        const d = await MB.bmLoad(), s = await stLoad(); let c = false;
        for (const x of d.items) if (x.k === o) { x.k = n; if (x.fn) x.fn = fn; s.dirty[x.id] = Date.now(); c = true; }
        if (c) { await MB.bmWrite(d); await stSave(s); }
        const r = await MB.readLoad(); for (const x of r.recent) if (x.k === o) x.k = n;
        if (r.pos[o]) { r.pos[n] = r.pos[o]; delete r.pos[o]; } await MB.kvPut(await MB.uk('reading'), r);
        for (const q of ['likes', 'styles']) { const k = await MB.uk(q), v = (await MB.kvGet(k)) || {}, nw = fn.toLowerCase(); let c = false;
          for (const p of q === 'styles' ? ['', 'mb:'] : ['']) if (v[p + old] && old !== nw) { v[p + nw] = v[p + old]; delete v[p + old]; c = true; }   // mb: = iPhone 版の見た目
          if (c) await MB.kvPut(k, v); }
        const cv = await MB.covAll(), cn = fn.toLowerCase();   // 🖼️ 選んだ表紙
        if (cv[old] && old !== cn) { cv[cn] = { ...cv[old], up: 0 }; delete cv[old]; const img = await MB.kvGet('cov:' + b.id); if (img && id !== b.id) { await MB.kvPut('cov:' + id, img); await MDB.del('kv', 'cov:' + b.id); } await MB.kvPut('covs', cv); }
        const nv = await MB.nmAll(); if (nv[old] && old !== cn) { nv[cn] = nv[old]; delete nv[old]; await MB.kvPut('nms', nv); }   // 🔤 直した書名
        const e = (await MB.kvGet('eds')) || {}; if (id !== b.id && e[b.id]) { e[id] = e[b.id]; delete e[b.id]; await MB.kvPut('eds', e); }
      });
      if (id !== b.id) { await MDB.del('books', b.id); await MDB.del('files', b.id); MB.swDrop(b.id); }
    }
  }
  async function dUpload(name, parent, blob, show) {   // 大きな EPUB も送れる形（resumable）。送り終わるまで ドライブには出ない
    const r = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,size,modifiedTime', { method: 'POST',
      headers: { Authorization: 'Bearer ' + G.token, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': EPUB }, body: JSON.stringify({ name, parents: [parent], mimeType: EPUB }) });
    if (r.status === 401) { G.token = null; localStorage.removeItem('gtok'); throw new Error('401'); }
    const to = r.ok && r.headers.get('Location');
    if (!to) { const e = new Error(r.status + ' ' + (await r.text()).slice(0, 160)); e.status = r.status; throw e; }
    return new Promise((res, rej) => {
      const x = new XMLHttpRequest(); x.open('PUT', to); x.setRequestHeader('Content-Type', EPUB);
      x.upload.onprogress = (e) => show(e.loaded / Math.max(1, blob.size));
      x.onerror = x.onabort = () => rej(new Error(L('送っている途中で 通信が切れました', 'The connection was lost while uploading')));
      x.onload = () => {
        let j = null; try { j = JSON.parse(x.responseText); } catch { /* 下で */ }
        if (x.status < 300 && j && j.id) return res(j);
        rej(Object.assign(new Error(x.status + ' ' + String(x.responseText).slice(0, 160)), { status: x.status }));
      };
      x.send(blob);
    });
  }
  async function upBooks(user, lib) {
    let changed = false;
    for (const b0 of await MDB.all('books')) {
      if (b0.up !== user || b0.upR || b0.cloud || !b0.local || !inEbook(b0) || winName(b0.fn) !== b0.fn) continue;
      const file = await MDB.get('files', b0.id); if (!file) continue;
      const nm = b0.name.replace(/_/g, ' ').slice(0, 40), show = (p) => dlBar([`☁️⬆️ ${Math.round(Math.min(1, p) * 100)}%  ${nm}`, Math.min(100, p * 100)]);
      const done = async (o) => {       // 送っている間に 読まれた・消されたかもしれない → いまの情報に足す
        const b = await MDB.get('books', b0.id); if (!b) return;
        Object.assign(b, o); if (o.cloud) { delete b.up; delete b.goneMod; } await MDB.put('books', b); changed = true;
      };
      try {
        show(0);
        let f = null;
        try {
          let dir = lib.id, path = 'Ebook';
          for (const s of b0.folder.split('/').slice(1)) { path += '/' + s; const k = [...lib.dirs.keys()].find((x) => nkey(x) === nkey(path)); if (!k) lib.dirs.set(path, await dFolder(s, dir)); dir = lib.dirs.get(k || path); }   // 大文字・小文字だけ ちがうフォルダは 同じもの（Windows と同じ）
          f = await dUpload(b0.fn, dir, file, show);
        } catch (e) { if (e.status !== 403 && e.status !== 404) throw e; }   // このフォルダには 書けない → 中継
        if (f) {
          await done({ cloud: { id: f.id, size: +f.size || file.size, mod: f.modifiedTime || '' } });
          toast(L(`☁️ 「${nm}」を Google ドライブに入れました → ${b0.folder}`, `☁️ “${nm}” was added to Google Drive → ${b0.folder}`), false, 6000);
        } else {
          const add = await dFolder('add', (await stLoad()).drive.dir);
          if (!(await dFind(b0.id + '.epub', add))) await dUpload(b0.id + '.epub', add, file, show);
          if (!(await dFind(b0.id + '.json', add))) await dWrite(b0.id + '.json', add, { fn: b0.fn, folder: b0.folder, size: file.size });
          await done({ upR: 1 });
          toast(L(`☁️ 「${nm}」を送りました。PC の Biblio が動いているとき ${b0.folder} に入ります`, `☁️ “${nm}” was sent. It goes into ${b0.folder} when Biblio is running on the PC`), false, 8000);
        }
      } catch (e) {
        if (e.message === '401') throw e;
        toast('☁️ ⚠️ ' + L(`「${nm}」を Google ドライブに送れませんでした（次の同期で もう一度）`, `“${nm}” could not be sent to Google Drive (will retry at the next sync)`) + ': ' + e.message, true, 8000);
        break;
      } finally { dlBar(null); }
    }
    return changed;
  }
  /* PC の本棚（pc.json の shelf）＋ ドライブの Ebook → iPhone の本棚。PC の無い人は ↑ ドライブから */
  async function syncShelf(P, manual, opened) {
    if (!G.ro) { G.shelf = 'noro'; return false; }
    const s0 = await stLoad();
    let drive = null, sig = '', libId = '', libNow = null;
    const me = await MB.user(), upNow = G.upNow; G.upNow = false;
    if (!P || !Array.isArray(P.shelf)) {
      if (!manual && s0.shelfSrc === 'drive' && Date.now() - (s0.shelfAt || 0) < 600000) { metaRun(); return false; }   // 10 分に 1 回
      const D = await driveShelf();
      P = { shelf: D.shelf.map(({ file, ...e }) => e), folders: D.folders, shelfSrc: 'drive' };
      drive = new Map();
      for (const e of D.shelf) { const k = nkey(e.fn); if (!drive.has(k)) drive.set(k, []); drive.get(k).push(e.file); }
    }
    else {
      sig = JSON.stringify(P.shelf);
      await upPrep(me);
      if (manual || opened || upNow || sig !== s0.shelfSig || Date.now() - (s0.shelfAt || 0) > 600000) {   // アプリを開いたとき・PC の本棚が変わったとき・10 分に 1 回
        let lib = null;
        try { lib = await libScan(P.shelf, s0.libId); }
        catch (e) { if (e.message === '401') throw e; if (s0.libId) { metaRun(); if (manual) throw e; return false; } }   // 今回は見られなかった → 前の一覧のまま（pc.json だけで合わせると ドライブで足した本が消える）
        if (lib) { P = libMerge(P, lib); libId = lib.id; libNow = lib; }
      }
    }
    G.shelf = P.shelf.length ? '' : (drive ? 'empty' : '');
    const want = new Map();
    for (const e of P.shelf) { if (!e || !e.fn || !/\.epub$/i.test(e.fn)) continue; const id = await MB.idOfFn(e.fn); if (!want.has(id)) want.set(id, e); }
    const books = new Map((await MDB.all('books')).map((b) => [b.id, b]));
    if (!sig) sig = JSON.stringify(P.shelf);
    const missing = [...want.keys()].some((id) => !(books.get(id) || {}).cloud);
    const relist = !!drive || !!P.lib || manual || sig !== s0.shelfSig || (missing && Date.now() - (s0.shelfAt || 0) > 600000);
    let changed = false;
    if (relist) {
      if (!drive) drive = [...want.values()].every((e) => e.file) ? new Map() : await dListEpubs();
      const fnof = {};
      for (const [id, e] of want) {
        let c = e.file ? [e.file] : drive.get(nkey(e.fn)) || [];
        if (!c.length && P.shelfSrc !== 'drive') { try { c = await dByName(e.fn); } catch { c = []; } }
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
        if (!was) { b.local = true; delete b.up; delete b.upR; if (b.goneMod && b.goneMod !== cloud.mod) b.stale = true; delete b.goneMod; }   // 自分で入れた本が PC の本棚にもあった・一度ドライブから消えた本が戻った
        else if (!same) {                                                  // PC で作り直された本 → 新しい方を取り直す
          if (b.local) b.stale = true;                                     // 前の分は 取り直すまで残す（オフラインでも読める）→ 開くとき backend.js の bookGet が取り直す
          else { b.meta = false; b.size = cloud.size; }
        }
        Object.assign(b, { cloud, folder: e.folder, path, mtime });
        await MDB.put('books', b); changed = true;
      }
      for (const b of books.values()) {      // PC の本棚から消えた本
        if (!b.cloud || want.has(b.id)) continue;
        if (b.local) { b.goneMod = b.cloud.mod; delete b.cloud; await MDB.put('books', b); } else await MDB.del('books', b.id);
        changed = true;
      }
      await MB.lock(async () => {
        const s = await stLoad(); s.shelfSig = sig; s.shelfAt = Date.now(); s.shelfSrc = P.shelfSrc || 'pc';
        s.libId = libId; delete s.libFolders;
        await stSave(s);
        if (Object.keys(fnof).length) await MB.kvPut('fnof', Object.assign((await MB.kvGet('fnof')) || {}, fnof));
        if (Array.isArray(P.folders)) {   // フォルダの一覧 = ドライブにあるもの ＋ iPhone で作ったもの（myFolders）。ドライブで消した・名前を変えたフォルダは残さない（本が残っていれば 本の folder から出る）
          const now = P.folders.filter((x) => typeof x === 'string'), fs = (await MB.kvGet('folders')) || [];
          const mine0 = (await MB.kvGet('myFolders')) || [], mine = mine0.filter((x) => !now.some((y) => nkey(y) === nkey(x)));   // ドライブにもできた → これからはドライブに合わせる
          if (mine.length !== mine0.length) await MB.kvPut('myFolders', mine);
          const next = [...new Set([...fs.filter((x) => now.includes(x) || mine.includes(x)), ...now])];
          if (JSON.stringify(next) !== JSON.stringify(fs)) { await MB.kvPut('folders', next); changed = true; }
        }
      });
    }
    if (libNow && await upBooks(me, libNow)) changed = true;   // 📤 iPhone で足した本 → ドライブへ
    metaRun();
    return changed;
  }
  /* 表紙・題名・目次だけ先に取る（本ぜんぶはダウンロードしない） */
  let metaBusy = false;
  async function metaRun() {
    if (metaBusy || !tokenOk() || !navigator.onLine) return;
    metaBusy = true;
    try {
      const q = (await MDB.all('books')).filter((b) => b.cloud && !b.local && (!b.meta || (b.meta === true && !b.names))).sort((a, b) => b.mtime - a.mtime);
      let n = 0;
      const one = async (b0) => {
        let info = null, cover = null, bad = false, names = null;
        try {
          const zip = await ZipRead.open(remoteBlob(b0.cloud));
          info = await MB.epubInfo(zip); names = await MB.zipNames(zip, info, b0.fn);
          if (!b0.meta && info.cover && zip.entries.has(info.cover)) cover = await ZipRead.solid(await ZipRead.blob(zip, info.cover, ZipRead.mimeOf(info.cover)));
        } catch (e) { if (netErr(e)) return; bad = true; }
        const b = await MDB.get('books', b0.id);
        if (!b || b.local || !b.cloud || b.cloud.id !== b0.cloud.id) return;
        if (b0.meta === true) b.names = names || {};   // 🔤 表紙などは もうある本 → 書名（言語ごと）だけ足す
        else if (bad) b.meta = 'ng'; else Object.assign(b, { title: info.title, authors: info.authors, spine: info.spine, toc: info.toc, sizes: info.sizes, coverPath: info.cover, cover, names, meta: true });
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
    if (b.stale) await Promise.race([gapi(`${DRV}/${b.cloud.id}?fields=id`), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000))]);   // 前の分が読める → ネットが返ってこなければ すぐあきらめる
    show(0);
    if (b.stale) {   // 変わった章だけ取る（✏️ 直しただけの本は これで すぐ終わる）
      try {
        const old = await MDB.get('files', b.id), bl = old && (await ZipRead.patch(await ZipRead.open(old), await ZipRead.open(remoteBlob(b.cloud))));
        if (bl) { dlBar(null); return bl; }
      } catch (e) { if (netErr(e) && e.status) { dlBar(null); throw e; } }   // うまくいかない → 全部ダウンロード
    }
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
    if (P.likes && typeof P.likes === 'object') {   // ♥ お気に入りの本: 同じ本は t の新しい方
      await MB.lock(async () => {
        const key = await MB.uk('likes'), m = (await MB.kvGet(key)) || {};
        let ch = false;
        for (const [fn, v] of Object.entries(P.likes)) {
          if (!v || typeof v !== 'object') continue;
          const k = String(fn).toLowerCase(), t = +v.t || 0;
          if (t > (+(m[k] || {}).t || 0)) { m[k] = { on: !!v.on, t }; ch = true; }
        }
        if (ch) { await MB.kvPut(key, m); changed = true; }
      });
    }
    if (P.fhid && typeof P.fhid === 'object' && await MB.fhMerge(P.fhid)) changed = true;   // 🙈 隠したフォルダ
    if (P.styles && typeof P.styles === 'object' && await MB.styleMerge(P.styles)) changed = true;   // 🎨 本ごとの見た目
    const ed = await MB.edMerge(P);   // ✏️ 直した文
    if (ed.ch) changed = true;
    ed.msgs.forEach(([m, e]) => toast(m, e));
    await mergeShare(P);
    return changed;
  }
  /* 📤 送る相手の一覧（pc.json の share）を覚える。PC が届け終わった outbox（pc.json の sent）は消して結果を知らせる */
  async function mergeShare(P) {
    if (P.share && Array.isArray(P.share.users)) await MB.kvPut(await MB.uk('share'), P.share);
    if (!Array.isArray(P.sent) || !P.sent.length) return;
    const res = new Map(P.sent.filter((x) => x && x.id).map((x) => [x.id, x]));
    const msgs = [];
    await MB.lock(async () => {
      const key = await MB.uk('outbox'), ob = (await MB.kvGet(key)) || [];
      const rest = ob.filter((o) => {
        const r = res.get(o.id); if (!r) return true;
        if (r.to && r.to.length) msgs.push([L(`📤 ${r.to.join('、')} に しおり ${r.n} 件を届けました`, `📤 Delivered ${r.n} bookmarks to ${r.to.join(', ')}`), false]);
        if (r.err) msgs.push(['📤 ⚠️ ' + String(r.err).split(' / ').map((x) => (self.TB_I18N ? TB_I18N.t(x) : x)).join(' / '), true]);   // PC の理由（日本語）→ 英語画面なら訳す
        return false;
      });
      if (rest.length !== ob.length) await MB.kvPut(key, rest);
    });
    msgs.forEach(([m, e]) => toast(m, e));
  }
  /* ---------- 🖼️ 選んだ表紙 ----------
     PC で変えた分: pc.json の covers {本: {on, t}} ＋ Biblio-sync/<名前>/covers/<id>-<t>.jpg → iPhone に入れる。
     iPhone で変えた分: cov_up/<id>-<t>.jpg に画像を置く → mobile.json の covers → PC が入れたら pc.json に同じ t で出る（＝済み）。
     （covers は PC が作るフォルダ = drive.file では書けないことがある → 送る方は 別のフォルダ） */
  async function covSync(D, P) {
    let ch = false, files = null;
    const have = await MB.covAll();
    for (const [k0, v] of Object.entries((P && P.covers) || {})) {
      const k = k0.toLowerCase(), t = +(v && v.t) || 0, c = have[k] || {};
      if (!t || t < (c.t || 0)) continue;
      if (t === c.t) { if (c.q) await MB.covMark(k, t, (r) => { delete r.q; delete r.up; }); continue; }
      let buf = null;
      if (v.on) {
        if (!files) {
          files = new Map(); const dir = await dFind('covers', D.dir, true); let tok = '';
          while (dir) {
            const j = await gapi(`${DRV}?pageSize=1000&fields=nextPageToken,files(id,name)&q=${encodeURIComponent(`'${dir.id}' in parents and trashed=false`)}${tok ? '&pageToken=' + tok : ''}`);
            for (const f of j.files || []) files.set(f.name, f.id);
            if (!(tok = j.nextPageToken)) break;
          }
        }
        const f = files.get(await MB.covName(k, t)); if (!f) continue;   // まだ ドライブに上がっていない → 次の機会に
        buf = await (await dBytes(f)).arrayBuffer();
      }
      if (await MB.covPut(k, { on: !!v.on, t }, buf)) ch = true;
    }
    const up = await MB.covFiles();
    if (up.length) { const dir = await dFolder('cov_up', D.dir); for (const f of up) { await dPut(f.name, dir, 'image/jpeg', f.buf); await MB.covMark(f.k, f.t, (r) => { r.up = f.buf.byteLength; }); } }
    return ch;
  }
  /* 🔤 直した書名・著者: PC の分（pc.json の names）を入れる。iPhone の分は mobile.json の names → pc.json に同じ t で出たら済み */
  async function nmSync(P) {
    let ch = false;
    const have = await MB.nmAll();
    for (const [k0, v] of Object.entries((P && P.names) || {})) {
      const k = k0.toLowerCase(), t = +(v && v.t) || 0, c = have[k] || {};
      if (t && t === c.t) { if (c.q) await MB.nmDone(k, t); } else if (t > (c.t || 0) && await MB.nmPut(k, { ...v, q: '' })) ch = true;
    }
    return ch;
  }
  /* ---------- 📤📥 しおりを Gmail の相手と Google ドライブで送り合う（別の Google アカウントどうし） ----------
     送る: Biblio-sync/<名前>/out/biblio-share-<id>.json を作って、相手の Gmail に「閲覧者」で共有（通知メールなし）。
           iPhone で送ったもの（kv mailq）と、PC の Biblio から頼まれたもの（pc.json の mailq → 済んだら mobile.json の mail_done）。
     受け取る: 「共有アイテム」の biblio-share-*.json（drive.readonly で読める）→ kv inbox → 📥（reader.html の 届いたしおり）。
     受け取った / 捨てたファイルは kv shDone に覚える（相手のファイルなので消せない。送った人の iPhone が 60 日後に消す）。 */
  const SHARE_RE = /^biblio-share-[0-9a-z]+\.json$/;
  async function shareSync(D, P, manual) {
    const user = await MB.user(); if (!user) return false;
    const msgs = [];
    G.contacts = (await MB.kvGet(await MB.uk('contacts'))) || [];
    // ① 送る
    const qKey = await MB.uk('mailq'), dKey = await MB.uk('pcMailDone');
    const mine = (await MB.kvGet(qKey)) || [], pcDone = (await MB.kvGet(dKey)) || [];
    const fromPc = (P && Array.isArray(P.mailq) ? P.mailq : []).filter((x) => x && /^ob[0-9a-z]{6,24}$/.test(x.id || '') && Array.isArray(x.to) && x.data && !pcDone.includes(x.id));
    const todo = mine.map((x) => ({ x, pc: false })).concat(fromPc.map((x) => ({ x: Object.assign({}, x, pcState(x.id)), pc: true })));
    if (todo.length) {
      const out = await dFolder('out', D.dir);
      for (const { x, pc } of todo) {
        let err = '';
        try {
          if (!x.fid) x.fid = await dWrite(`biblio-share-${x.id}.json`, out, Object.assign({}, x.data, { from: x.data.from || user }));
          for (const em of x.to) {
            if ((x.okTo || []).includes(em)) continue;
            try {
              await gapi(`${DRV}/${x.fid}/permissions?sendNotificationEmail=false&fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'user', role: 'reader', emailAddress: em }) });
              x.okTo = (x.okTo || []).concat(em);
            } catch (e) {
              if (netErr(e) && e.status !== 403) throw e;
              err += (err ? ' / ' : '') + `${em}: ${e.status === 400 || e.status === 403 ? L('このアドレスには共有できません', 'cannot share with this address') : e.message}`;
              x.bad = (x.bad || []).concat(em);
            }
          }
        } catch (e) {               // 通信・期限切れ → 途中まで覚えて、次の同期で続き
          if (pc) PCSTATE.set(x.id, { fid: x.fid, okTo: x.okTo, bad: x.bad });
          else await MB.lock(async () => { const q = (await MB.kvGet(qKey)) || []; const o = q.find((y) => y.id === x.id); if (o) Object.assign(o, { fid: x.fid, okTo: x.okTo, bad: x.bad }); await MB.kvPut(qKey, q); });
          throw e;
        }
        const names = (x.okTo || []).map((em) => (((G.contacts || []).find((c) => c.email === em) || {}).name || em));
        if (names.length) msgs.push([L(`📤 ${names.join('、')} に しおり ${(x.data.items || []).length} 件を届けました`, `📤 Delivered ${(x.data.items || []).length} bookmarks to ${names.join(', ')}`), false]);
        if (err) msgs.push(['📤 ⚠️ ' + err, true]);
        if (pc) { PCSTATE.delete(x.id); pcDone.push(x.id); await MB.kvPut(dKey, pcDone.slice(-200)); }
        else await MB.lock(async () => { const q = (await MB.kvGet(qKey)) || []; await MB.kvPut(qKey, q.filter((y) => y.id !== x.id)); });
      }
    }
    // ② 受け取る（「共有アイテム」を見るには drive.readonly が要る）
    let got = 0;
    if (G.ro) {
      const done = new Set((await MB.kvGet(await MB.uk('shDone'))) || []);
      const have = new Set(((await MB.kvGet(await MB.uk('inbox'))) || []).map((x) => x.fid));
      const q = "sharedWithMe and trashed=false and mimeType='application/json'";
      const j = await gapi(`${DRV}?pageSize=300&fields=files(id,name,createdTime,owners(emailAddress,displayName))&q=${encodeURIComponent(q)}`);
      const news = [];
      for (const f of j.files || []) {
        if (!SHARE_RE.test(f.name || '') || done.has(f.id) || have.has(f.id)) continue;
        let d;
        try { d = await dRead(f.id); if (typeof d === 'string') d = JSON.parse(d); } catch (e) { if (netErr(e)) throw e; continue; }
        if (!d || d.app !== 'biblio' || !Array.isArray(d.items) || !d.fn) continue;
        const own = (f.owners || [])[0] || {};
        news.push({ id: 'sh' + String(f.id).replace(/[^0-9A-Za-z]/g, '').slice(0, 60), fid: f.id, from: String(d.from || own.displayName || '').slice(0, 40),
          email: String(own.emailAddress || '').toLowerCase(), t: +d.t || Date.parse(f.createdTime) / 1000 || 0, title: String(d.title || '').slice(0, 300),
          msg: String(d.msg || '').slice(0, 500), fn: String(d.fn), items: d.items.slice(0, 2000), cats: Array.isArray(d.cats) ? d.cats.slice(0, 100) : [] });
      }
      if (news.length) {
        await MB.lock(async () => {
          const k1 = await MB.uk('inbox'), ib = (await MB.kvGet(k1)) || [];
          for (const n of news) if (!ib.some((x) => x.fid === n.fid)) { ib.push(n); got++; }
          await MB.kvPut(k1, ib);
          // 送ってくれた人を「送る相手」に入れておく（返事を送りやすく）
          const k2 = await MB.uk('contacts'), cs = (await MB.kvGet(k2)) || [];
          let add = false;
          for (const n of news) if (n.email && !cs.some((c) => c.email === n.email)) { cs.push({ email: n.email, name: n.from || n.email.split('@')[0] }); add = true; }
          if (add) await MB.kvPut(k2, cs);
        });
        for (const n of news) msgs.push([L(`📥 ${n.from} から しおり ${n.items.length} 件が届きました`, `📥 ${n.from} sent you ${n.items.length} bookmarks`), false]);
      }
    } else if (manual) msgs.push([L('📥 届いたしおりを見るには、☁️ でもう一度ログインして「Google ドライブのファイルの表示」に ✓ を入れてください', '📥 To receive bookmarks, sign in again with ☁️ and tick “See and download your Google Drive files”'), true]);
    // ③ 送ったファイルの片づけ（1 日 1 回、60 日より古いもの）
    const cKey = 'shClean:' + user;
    if (Date.now() - (+lsGet(cKey) || 0) > 86400000) {
      lsSet(cKey, String(Date.now()));
      try {
        const out = await dFind('out', D.dir, true);
        if (out) {
          const old = new Date(Date.now() - 60 * 86400000).toISOString();
          const j = await gapi(`${DRV}?pageSize=200&fields=files(id)&q=${encodeURIComponent(`'${out.id}' in parents and trashed=false and createdTime < '${old}'`)}`);
          for (const f of j.files || []) await gapi(`${DRV}/${f.id}`, { method: 'DELETE' }).catch(() => {});
        }
      } catch { /* 次の日に */ }
    }
    msgs.forEach(([m, e]) => toast(m, e));
    if (got && self.MB_inbox) self.MB_inbox();
    return got > 0;
  }
  const PCSTATE = new Map();   // PC から頼まれた分の途中経過（この起動中だけ）
  function pcState(id) { return PCSTATE.get(id) || {}; }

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
    const outbox = (await MB.kvGet(await MB.uk('outbox'))) || [];
    const likes = (await MB.kvGet(await MB.uk('likes'))) || {};   // ♥ お気に入りの本（全部送る。PC が新しい方を残す）
    const styles = (await MB.kvGet(await MB.uk('styles'))) || {};   // 🎨 本ごとの見た目（同じく PC が新しい方を残す）
    const out = { v: 2, user, at: Date.now(), items, dels: s.dels, reading, likes, styles, fhid: (await MB.kvGet(await MB.uk('fhid'))) || {} };   // fhid = 🙈 隠したフォルダ
    const edits = await MB.edPayload(); if (edits.length) out.edits = edits;   // ✏️ 直した文（PC が本に入れたら pc.json の ed_done で消える）
    const pics = await MB.picPayload(); if (pics.length) out.pics = pics;       // 🖼️ 直した絵（同じく）
    const covers = await MB.covPayload(); if (Object.keys(covers).length) out.covers = covers;   // 🖼️ 変えた表紙
    const names = await MB.nmPayload(); if (Object.keys(names).length) out.names = names;   // 🔤 直した書名・著者
    if (outbox.length) out.outbox = outbox;   // 📤 送るしおり（PC が相手に届けたら pc.json の sent で消える）
    out.contacts = ((await MB.kvGet(await MB.uk('contacts'))) || []).map((c) => ({ email: c.email, name: c.name }));   // 📧 PC の Biblio の「送る相手」にも出す
    const md = (await MB.kvGet(await MB.uk('pcMailDone'))) || [];
    if (md.length) out.mail_done = md.slice(-100);   // PC から頼まれて届けたもの
    if (s.catsT) { out.cats_t = s.catsT; out.cats = d.cats.map((c) => { const o = { id: c.id, name: c.name, icon: c.icon }; if (c.k) { const fn = fnOfK(c.k); if (fn) o.fn = fn; else o.k = c.pk || c.k; } return o; }); }
    return out;
  }

  async function syncNow(mode) {     // true = ☁️ のボタン / 'open' = アプリを開いたとき / false = 裏で
    const manual = mode === true;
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
      try { if (await shareSync(D, P, manual)) changed = true; }   // 📤📥 Gmail の相手としおりを送り合う
      catch (e) { if (e.message === '401') throw e; if (manual) toast('📤 ' + e.message, true); }
      if (await nmSync(P)) changed = true;   // 🔤 直した書名・著者
      try { if (await covSync(D, P)) changed = true; }   // 🖼️ 選んだ表紙
      catch (e) { if (e.message === '401') throw e; if (manual) toast('🖼️ ' + e.message, true); }
      const pf = await MB.picFiles();   // 🖼️ iPhone で足した絵 → 先に ファイルを置く（PC が 本に入れたら消す）
      if (pf.length) { const dir = await dFolder('pics', D.dir); for (const f of pf) { await dPut(f.name, dir, f.type, f.buf); await MB.picUp(f.pid); } }
      G.chg = false;
      try { await dWrite('mobile.json', D.dir, await mobilePayload(user), D.mob); } catch (e) { G.chg = true; throw e; }
      await MB.lock(async () => { const s = await stLoad(); s.lastSync = Date.now(); s.pcAt = (P && P.at) || s.pcAt || 0; await stSave(s); });
      try { if (await syncShelf(P, manual, mode === 'open')) changed = true; } catch (e) { if (manual) toast('📚 ' + e.message, true); }
      if (manual || mode === 'open') toast(L('☁️ 同期しました', '☁️ Synced'));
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
  let autoT = null, autoMode = false;
  function auto(ms, mode) {
    if (mode) autoMode = mode;
    clearTimeout(autoT);
    autoT = setTimeout(() => { const m = autoMode; autoMode = false; if (tokenOk() && navigator.onLine && document.visibilityState === 'visible') syncNow(m); }, ms);
  }
  /* アプリを閉じる（ホームに戻る・別のアプリへ）→ まだ送っていない しおり・読んだ位置をすぐ Drive へ */
  async function pushNow() {
    if (!G.chg || G.busy || !tokenOk() || !navigator.onLine) return;
    const user = await MB.user(); if (!user) return;
    const D = (await stLoad()).drive; if (!D.mob || !D.dir) return;
    G.chg = false;
    try {
      await dWrite('mobile.json', D.dir, await mobilePayload(user), D.mob, true);
      await MB.lock(async () => { const s = await stLoad(); s.lastSync = Date.now(); await stSave(s); });
    } catch { G.chg = true; }
  }
  let hideT = null;
  const onHide = () => { clearTimeout(autoT); clearTimeout(hideT); hideT = setTimeout(pushNow, 150); };   // 150ms = reader.html が読んだ位置を保存し終わるのを待つ
  addEventListener('online', () => auto(1000));
  /* ✏️ 文を直す: キーボードの上に 帯を出す（--kb = キーボードの高さ）・直す欄が 隠れたら 見える所まで送る */
  const VV = self.visualViewport;
  function kbFit() {
    const kb = VV.scale > 1.05 ? 0 : Math.max(0, Math.round(innerHeight - VV.height - VV.offsetTop));
    document.documentElement.style.setProperty('--kb', (kb > 80 ? kb : 0) + 'px');
    document.documentElement.classList.toggle('kbon', kb > 80);
    const f = $('frame'); let ta = null;
    try { ta = f && f.contentDocument.querySelector('textarea.rded'); } catch { /* なし */ }
    if (!ta || kb <= 80) return;
    const se = f.contentDocument.scrollingElement, top = f.getBoundingClientRect().top, r = ta.getBoundingClientRect();
    const a = Math.max(0, VV.offsetTop - top) + 12, b = VV.offsetTop + VV.height - top - 70;   // 見える範囲（帯の分を引く）
    const lh = parseFloat(f.contentWindow.getComputedStyle(ta).lineHeight) || 28, n = ta.value.slice(0, ta.selectionStart).length / Math.max(1, ta.value.length);
    const y = r.top + n * r.height;                                                            // カーソルの だいたいの高さ
    if (y + lh > b || y < a) se.scrollTop += y - (a + (b - a) * 0.35);
  }
  if (VV) { VV.addEventListener('resize', () => { kbFit(); setTimeout(kbFit, 250); }); VV.addEventListener('scroll', kbFit); }
  addEventListener('mb-changed', (e) => {
    if (e.detail === 'add') {
      G.upNow = true;
      if (!tokenOk() || !navigator.onLine) stLoad().then((s) => { if (s.libId) toast(L('☁️ Google ドライブへは、次に ☁️ で同期したときに送ります', '☁️ It will be sent to Google Drive at the next ☁️ sync'), false, 6000); }).catch(() => {});
    }
    G.chg = true; auto(e.detail === 'add' ? 300 : 4000); paint(); markCloud(); });
  /* 🆕 新しいバージョン: アプリに戻ってきたとき version.json を見て、変わっていたら自動で読み直す
     （iPhone はアプリを裏に置いたままにするので、読み直さないと古いまま）。読んでいた本はそのまま開き直す */
  async function updateIfNew() {
    if (!self.MB_VER || !navigator.onLine) return false;
    if ((G.authing && Date.now() - G.authing < 120000) || G.pend || G.busy || $('mbDl') || (self.speechSynthesis && speechSynthesis.speaking)) return false;
    let v = '';
    try { v = (await (await fetch('version.json?t=' + Date.now(), { cache: 'no-store' })).json()).v || ''; } catch { return false; }
    if (!v || v === self.MB_VER) return false;
    try {                                             // 3 回読み直しても古いまま → 5 分あける（くり返さない）
      const tr = JSON.parse(sessionStorage.getItem('mbUpd') || '{}'), n = tr.v === v ? (tr.n || 0) : 0;
      if (n >= 3 && Date.now() - tr.t < 300000) return false;
      sessionStorage.setItem('mbUpd', JSON.stringify({ v, t: Date.now(), n: n + 1 }));
    } catch { /* なし */ }
    toast(L('🆕 新しいバージョンにしています…', '🆕 Updating to the new version…'));
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    try {                                             // 新しい Service Worker が動き出すまで待つ（最大 5 秒）
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await Promise.race([reg.update(), wait(3000)]);
        const w = reg.installing || reg.waiting;
        if (w) await Promise.race([new Promise((r) => w.addEventListener('statechange', () => { if (w.state === 'activated') r(); })), wait(5000)]);
      }
    } catch { /* なし */ }
    let hash = '';
    const rd = $('rd');
    if (rd && !rd.classList.contains('hidden')) {      // 読書中 → 同じ本を開き直す（位置は保存済み）
      try { const R = await MB.lock(MB.readLoad); const top = [...R.recent].sort((a, b) => (b.t || 0) - (a.t || 0))[0]; if (top) hash = '#' + encodeURIComponent(top.k); } catch { /* なし */ }
    }
    // ?v=…&t=… = GitHub の配信キャッシュを通らず 新しいページを取る（そのページが新しい部品 ?v=<版> を読む）
    try { sessionStorage.setItem('mbUpdTo', v); } catch { /* なし */ }   // 読み直したあとで「新しくなりました」を出す
    setTimeout(() => location.replace(location.pathname + '?v=' + encodeURIComponent(v) + '&t=' + Date.now() + hash), 300);
    return true;
  }
  const verTxt = (v) => String(v || '').replace(/^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)\d\d$/, '$1/$2/$3 $4:$5');
  try {   // 🆕 さっき 新しいバージョンに読み直した → しばらく見える知らせ
    const to = sessionStorage.getItem('mbUpdTo');
    if (to) {
      sessionStorage.removeItem('mbUpdTo');
      if (to === self.MB_VER) setTimeout(() => toast(L('✅ 新しいバージョンになりました', '✅ Updated to the new version') + '（' + verTxt(to) + '）', false, 7000), 1500);
    }
  } catch { /* なし */ }
  setTimeout(() => { if (document.visibilityState === 'visible') updateIfNew(); }, 3000);   // 開いたとき（アプリを閉じて開き直したときも）
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'hidden') return onHide();
    if (await updateIfNew()) return;
    if (tokenOk()) auto(800, 'open');                // アプリを開いた → 同期
    else askWelcome();                               // Google の期限切れ → 「ようこそ」画面
  });
  addEventListener('pagehide', onHide);
  setInterval(() => auto(0), 60000);

  /* ---------- ☁️ ボタンと画面（PC の設定画面と同じ部品 .xm / .xs） ---------- */
  let btn = null;
  async function paint(force) {
    if (!btn) return;
    let c = force || '';
    if (!c) {
      try {
        const s = await stLoad();
        const nob = ((await MB.kvGet(await MB.uk('outbox'))) || []).length + ((await MB.kvGet(await MB.uk('mailq'))) || []).length;
        c = G.err ? 'ng' : !tokenOk() ? (s.lastSync ? 'off' : '') : (Object.keys(s.dirty).length || s.dels.length || s.catsT || nob) ? 'wait' : s.lastSync ? 'ok' : '';
      } catch { c = ''; }
    }
    btn.dataset.s = c;
    if ($('mbSync') && !$('mbSync').classList.contains('hidden')) renderModal();
  }
  async function renderModal() {
    const user = await MB.user(); if (!user) return;
    const s = await stLoad(), d = await MB.lock(MB.bmLoad);
    const nob = ((await MB.kvGet(await MB.uk('outbox'))) || []).length + ((await MB.kvGet(await MB.uk('mailq'))) || []).length;
    const myMail = lsGet('ghint:' + user) || '';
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
        ${nob ? `<span>📤 ${L('届け待ち', 'To deliver')}</span><b>${nob}</b>` : ''}
        ${myMail ? `<span>📧 ${L('しおりの受け取り用', 'Receive bookmarks at')}</span><b style="overflow-wrap:anywhere">${esc(myMail)}</b>` : ''}
        <span>🔖 ${L('しおり', 'Bookmarks')}</span><b>${d.items.length}</b>
        <span>📦 ${L('バージョン', 'Version')}</span><b>${esc(String(self.MB_VER || '').replace(/^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)\d\d$/, '$1/$2/$3 $4:$5'))}</b>
      </div>
      ${G.err ? `<div class="xprev" style="border-left-color:#e0453a">⚠️ ${esc(G.err)}</div>` : ''}
      ${tokenOk() && G.shelf === 'noro' ? `<div class="xprev" style="border-left-color:#e0453a">📚 ${L('ドライブの本を出す許可がありません。下のボタンでもう一度ログインして「Google ドライブのファイルの表示」に ✓ を入れてください。', 'No permission to show your Drive books. Sign in again below and tick “See and download your Google Drive files”.')}</div><button class="xb" id="mbRo">🔑 ${L('もう一度ログイン', 'Sign in again')}</button>` : ''}
      ${tokenOk() && G.shelf === 'empty' ? `<div class="xprev" style="border-left-color:#f0a73a">📚 ${L('ドライブに本（EPUB）が見つかりません。本の持ち主に Google ドライブの「Ebook」フォルダをあなたの Gmail へ共有してもらってください（閲覧者で OK）。共有されたら「🔄 いま同期」。', 'No books (EPUB) found in your Drive. Ask the owner to share their Google Drive “Ebook” folder with your Gmail (Viewer is enough), then tap “🔄 Sync now”.')}</div>` : ''}
      <div class="xprev">☁️ ${L('しおり・分類・読んだ位置を Google ドライブ経由で PC と同期します（PC が切れていても Drive に届きます）。<br>📚 本棚は PC と同じ本が自動で出ます（PC の無い人は、共有してもらった「Ebook」フォルダの本）。☁️ の本はタップで iPhone にダウンロードされ、あとはオフラインでも読めます。',
    'Bookmarks, categories and reading positions sync with the PC through Google Drive (they reach Drive even when the PC is off).<br>📚 The shelf shows the same books as the PC (without a PC: the books in the “Ebook” folder shared with you). Tap a ☁️ book to download it to the iPhone; after that it reads offline.')}</div>
      <button class="xb" id="mbExp">${L('💾 しおりをファイルに保存', '💾 Save bookmarks to a file')}</button>`;
    $('mbGo').onclick = () => { if (tokenOk()) syncNow(true); else login(); };
    if ($('mbRo')) $('mbRo').onclick = () => { initTc(); if (G.tc) askToken(G.user, 'consent'); };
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
    if (navigator.onLine) loadGsi().then(initTc).catch(() => {});   // 先に読んでおく（タップの中ですぐログイン画面を出すため）
    MB.user().then(async (u) => {
      G.user = u;
      if (G.token && G.tokU === undefined && u) { G.tokU = u; lsSet('gtok', JSON.stringify({ token: G.token, exp: G.exp, ro: G.ro, u })); }   // 古い形 → いまの人のもの
      if (tokenOk()) {
        auto(1500, 'open');                          // アプリを開いた → 同期
        if (!lsGet('ghint:' + u)) gapi('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)').then((a) => { if (a && a.user && a.user.emailAddress) lsSet('ghint:' + u, a.user.emailAddress); }).catch(() => {});
      }
      paint();
      if (u && !lsGet('gEver:' + u) && (await stLoad()).lastSync) lsSet('gEver:' + u, '1');   // 前から Google を使っている人
    }).catch(() => {});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();

  /* ---------- 👆 指で選んだ文字 → PC と同じ 🔖🔊 バー（PC は mouseup で出す。iPhone では画面の下に固定） ---------- */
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

  /* ---------- 🏷️ タグの行（1 行で横にスクロール → mobile.css）: 描き直されても横の位置を保ち、選んでいるタグが見えるように ----------
     🔎 書名で探す は本棚のタグの行の中にある → 行の上に出す（横スクロールの奥に隠れないように） */
  const ROWS = '#filters, #bmShelfCats, .bmg-cats';
  const rowKey = (r) => r.id || 'k:' + (r.dataset.rowk || '');
  const rowX = new Map();
  document.addEventListener('scroll', (e) => { const r = e.target; if (r.matches && r.matches(ROWS)) rowX.set(rowKey(r), r.scrollLeft); }, true);
  function tidyRows() {
    const f = $('filters'), s = f && f.querySelector(':scope > .search');
    if (s) {
      let box = $('mbSearch');
      if (!box) { box = document.createElement('div'); box.id = 'mbSearch'; f.before(box); }
      const old = box.querySelector('.search'), focused = old && old.contains(document.activeElement);
      const sj = f.querySelector(':scope > .sj');   // 🧭 セクションへ移動（探す の右）
      box.replaceChildren(...(sj ? [s, sj] : [s]));
      if (focused) { const q = s.querySelector('input'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }
    }
    document.querySelectorAll(ROWS).forEach((r) => {
      allBtn(r);
      if (r.scrollWidth <= r.clientWidth + 1) return;
      const k = rowKey(r);
      if (rowX.has(k) && Math.abs(r.scrollLeft - rowX.get(k)) > 1) r.scrollLeft = rowX.get(k);   // 描き直し前の位置に戻す
      const on = r.querySelector(':scope > .on'); if (!on) return;
      const pad = 20, a = on.offsetLeft, z = a + on.offsetWidth;                                   // 選んでいるタグが隠れていたら真ん中へ
      if (a < r.scrollLeft + pad || z > r.scrollLeft + r.clientWidth - pad) r.scrollLeft = a - (r.clientWidth - on.offsetWidth) / 2;
      rowX.set(k, r.scrollLeft);
    });
  }
  /* ☰ 行の頭（左に固定）: タップ → 全部のタグを 2 列で出す小窓。選ぶと元のタグを押したのと同じ（横に何度も滑らせなくてよい） */
  function allBtn(r) {
    let b = r.querySelector(':scope > .mball');
    const chips = r.querySelectorAll(':scope > button:not(.mball):not(.cfdelb):not(.cfedb)');
    const need = chips.length > 3 && r.scrollWidth - (b ? b.offsetWidth + 8 : 0) > r.clientWidth + 1;
    if (!need) { if (b) b.remove(); return; }
    if (b) return;
    b = document.createElement('button');
    b.type = 'button'; b.className = (r.id === 'filters' ? 'fchip' : 'cf') + ' mball'; b.textContent = '☰';
    b.title = L('全部を表示', 'Show all');
    b.onclick = (e) => { e.stopPropagation(); e.preventDefault(); tagSheet(r); };
    r.prepend(b);
  }
  function tagSheet(r) {
    const shelf = r.id === 'filters';
    const book = !shelf && r.closest('.bmg') && r.closest('.bmg').querySelector('.bmg-h b');
    let m = $('mbTags');
    if (!m) {
      m = document.createElement('div'); m.className = 'xm hidden'; m.id = 'mbTags';
      m.innerHTML = '<div class="xs"><div class="xs-h"><span style="font-size:22px" id="mbTagsE"></span><b id="mbTagsT"></b><button class="ib" id="mbTagsX">✕</button></div><div class="xs-b"><div class="mbtags" id="mbTagsL"></div></div></div>';
      document.body.appendChild(m);
      m.addEventListener('click', (e) => { if (e.target === m || e.target.id === 'mbTagsX') m.classList.add('hidden'); });
    }
    $('mbTagsE').textContent = shelf ? '📚' : '🗂️';
    $('mbTagsT').textContent = shelf ? L('フォルダ', 'Folders') : (book ? book.textContent : L('分類', 'Categories'));
    const src = [...r.querySelectorAll(':scope > button:not(.mball):not(.cfdelb):not(.cfedb)')];   // 🗑️（分類の削除）は一覧に出さない
    const list = $('mbTagsL');
    list.innerHTML = src.map((c, i) => {
      const n = c.querySelector('small'), lab = [...c.childNodes].filter((x) => x !== n && !(x.classList && x.classList.contains('cfdel'))).map((x) => x.textContent).join('').trim();   // 🗑️（分類の削除）は名前に入れない
      return `<button type="button" class="${c.classList.contains('on') ? 'on' : ''} ${c.classList.contains('mkc') ? 'mk' : ''}" data-i="${i}"><span>${esc(lab)}</span>${n ? `<small>${esc(n.textContent)}</small>` : ''}</button>`;
    }).join('');
    list.onclick = (e) => {
      const t = e.target.closest('button[data-i]'); if (!t) return;
      m.classList.add('hidden');
      let c = src[+t.dataset.i];
      if (c && !c.isConnected) {                      // その間に描き直された（同期など）→ 今のタグを探す
        const row = shelf ? $('filters') : document.querySelector(`.bmg-cats[data-rowk="${CSS.escape(r.dataset.rowk || '')}"]`);
        const a = ['data-f', 'data-cf', 'data-mk', 'data-fh'].find((x) => c.hasAttribute(x));
        c = row && a ? row.querySelector(`[${a}="${CSS.escape(c.getAttribute(a))}"]`) : null;
      }
      if (c) c.click();
    };
    m.classList.remove('hidden');
  }
  let tidyF = 0;
  const tidySoon = () => { if (!tidyF) tidyF = requestAnimationFrame(() => { tidyF = 0; tidyRows(); }); };
  const hookRows = () => { const m = $('lib'); if (!m || m.__mbRows) return; m.__mbRows = true; new MutationObserver(tidySoon).observe(m, { childList: true, subtree: true }); tidySoon(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hookRows); else hookRows();

  /* ---------- 📕 本文が出ないときの守り ----------
     本文は Service Worker が iPhone の中の EPUB から返す。iPhone では、アプリを裏に置いたあとなどに Service Worker が
     止まったり固まったりして、本文の所に GitHub の「File not found」や エラーが出ることがある。
     reader.html の onFrame が MB.frameBad で気づく → MB.frameFix: ① Service Worker を起こして もう一度
     ② それでもだめなら、このページが 自分で EPUB を開いて 章を組み立てる（Service Worker なしで読める） */
  const FB = { key: '', n: 0, dead: 0, urls: [] };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  MB.frameBad = (d) => {
    try {
      if (!d || !d.documentElement) return false;
      if (/^blob:/.test(d.URL || '')) return false;                              // ② で組み立てた章
      if (d.querySelector('meta[name="biblio-error"]')) return true;              // sw.js の rdFail
      if (/json/i.test(d.contentType || '')) return true;
      const t = (d.title || '') + ' ' + ((d.body && d.body.textContent) || '').slice(0, 800);
      return /GitHub Pages/i.test(t) && /not found|404/i.test(t);                 // Service Worker を通らず GitHub まで行った
    } catch { return false; }
  };
  MB.frameFix = async (frame, book, idx, frag) => {
    const key = book.id + '/' + idx;
    if (FB.key !== key) { FB.key = key; FB.n = 0; }
    FB.n++;
    frame.style.visibility = 'hidden';                                            // エラーのページは見せない
    try {
      let swTried = false;                                                        // sw.js が もう やり直した（印つきのエラー）→ ① は飛ばす
      try { swTried = !!frame.contentDocument.querySelector('meta[name="biblio-error"]'); } catch { /* なし */ }
      if (FB.n === 1 && !swTried && Date.now() - FB.dead > 60000) {               // ① 起こして もう一度
        try { const reg = await Promise.race([navigator.serviceWorker.ready, wait(1500)]); if (reg && reg.update) reg.update().catch(() => {}); } catch { /* なし */ }
        if (frame.isConnected) frame.src = `${MB.BASE}rd/${book.id}/${book.spine[idx].split('/').map(encodeURIComponent).join('/')}?r=${Date.now()}${frag || ''}`;
        return;
      }
      if (FB.n > 3) throw new Error('retry');
      FB.dead = Date.now();                                                       // しばらくは ① を飛ばして すぐ ② へ
      const u = await chapterUrl(book, idx);                                      // ②
      if (frame.isConnected) frame.src = u + (frag || '');
    } catch (e) {
      frame.style.visibility = '';
      toast(L('⚠️ 本文を読み込めませんでした。アプリを閉じて 開き直してください', '⚠️ Could not load this chapter. Please close the app and open it again'), true);
    }
  };
  async function chapterUrl(book, idx) {
    MDB.reset();
    const file = await MDB.get('files', book.id);
    if (!file) throw new Error('no file');
    const zip = await ZipRead.open(file), path = book.spine[idx];
    const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '');
    const src = (await MB.edOver(book.id, path).catch(() => null)) || (await ZipRead.text(zip, path));   // ✏️ 直した章
    if (src == null) throw new Error('not in book');
    let doc = null, xml = false;
    if (/\.(xhtml|xml)$/i.test(path) || /^\s*<\?xml/.test(src)) {
      const x = new DOMParser().parseFromString(src, 'application/xhtml+xml');
      if (!x.getElementsByTagName('parsererror').length) { doc = x; xml = true; }
    }
    if (!doc) doc = new DOMParser().parseFromString(src, 'text/html');
    const urls = [], made = new Map(), cov = await MB.kvGet('cov:' + book.id).catch(() => null);
    const find = (base, rel) => {                                                 // 章からの相対パス → EPUB の中の名前
      if (!rel || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(rel)) return null;
      let p = rel.split('#')[0].split('?')[0];
      try { p = decodeURIComponent(p); } catch { /* そのまま */ }
      const out = [];
      for (const s of (base + p).split('/')) { if (!s || s === '.') continue; if (s === '..') out.pop(); else out.push(s); }
      const n = out.join('/');
      return zip.entries.has(n) || MB.PIC_NAME.test(n) ? n : null;   // bb-pics = iPhone で足したばかりの絵
    };
    const toUrl = async (name) => {
      if (!made.has(name)) { const bl = (cov && cov.buf && name === book.cover && new Blob([cov.buf], { type: 'image/jpeg' })) || (await ZipRead.blob(zip, name, ZipRead.mimeOf(name))) || (await MB.edPic(name)) || new Blob([]), u = URL.createObjectURL(bl); urls.push(u); made.set(name, u); }
      return made.get(name);
    };
    const cssFix = async (css, base) => {                                         // CSS の中の url(…)（字体・背景の絵）
      const re = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g, map = {};
      for (const m of css.matchAll(re)) { if (m[2] in map) continue; const n = find(base, m[2]); map[m[2]] = n ? await toUrl(n) : ''; }
      return css.replace(re, (m, q, u) => (map[u] ? `url("${map[u]}")` : m));
    };
    for (const el of [...doc.querySelectorAll('link[href]')]) {
      if (!/stylesheet/i.test(el.getAttribute('rel') || '')) continue;
      const n = find(dirOf(path), el.getAttribute('href'));
      if (!n) continue;
      const st = doc.createElementNS('http://www.w3.org/1999/xhtml', 'style');
      st.textContent = await cssFix((await ZipRead.text(zip, n)) || '', dirOf(n));
      el.replaceWith(st);
    }
    for (const el of [...doc.querySelectorAll('style')]) if (/url\(/.test(el.textContent)) el.textContent = await cssFix(el.textContent, dirOf(path));
    for (const [sel, at] of [['img[src]', 'src'], ['source[src]', 'src'], ['audio[src]', 'src'], ['video[src]', 'src'], ['video[poster]', 'poster'], ['image', 'href'], ['image', 'xlink:href']]) {
      for (const el of [...doc.querySelectorAll(sel)]) {
        const v = el.getAttribute(at), n = v && find(dirOf(path), v);
        if (n) { if (/^(img|image)$/i.test(el.localName)) el.setAttribute('data-src0', v); el.setAttribute(at, await toUrl(n)); }   // data-src0 = もとの名前（絵を直すとき どの絵か わかるように）
      }
    }
    const out = xml ? new XMLSerializer().serializeToString(doc) : '<!doctype html>' + doc.documentElement.outerHTML;
    const u = URL.createObjectURL(new Blob([out], { type: (xml ? 'application/xhtml+xml' : 'text/html') + ';charset=utf-8' }));
    urls.push(u);
    const old = FB.urls; FB.urls = urls;
    setTimeout(() => old.forEach((x) => URL.revokeObjectURL(x)), 5000);
    return u;
  }

  /* ---------- 🖼️ 表紙が出ないときの守り ----------
     表紙も Service Worker が iPhone の中から返す（api/rd/cover）。Service Worker が答えられないと 表紙が全部消える
     → 読み込みに失敗した表紙は、このページが 自分で IndexedDB から出す（reader.html の onerror="this.remove()" より先に受ける） */
  const COV = new Map();   // id → blob URL（'' = 表紙なし）
  async function coverUrl(id, v) {   // v = 表紙を変えた時刻
    const key = id + '|' + (v || '');
    if (COV.has(key)) return COV.get(key);
    let u = '';
    try { const c = await self.coverOf(id); if (c && c.size) u = URL.createObjectURL(c); } catch { /* なし */ }
    COV.set(key, u);
    return u;
  }
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (!img || img.tagName !== 'IMG' || img.dataset.mbcv) return;
    const m = /\/api\/rd\/cover\?id=([^&]+)(?:&v=(\d+))?/.exec(img.getAttribute('src') || '');
    if (!m) return;
    e.stopPropagation();                              // onerror="this.remove()" を止める
    img.dataset.mbcv = '1';
    coverUrl(decodeURIComponent(m[1]), m[2]).then((u) => { if (u) img.src = u; else img.remove(); });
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
