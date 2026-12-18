/* Biblio iPhone 版 — ページの中の「小さなサーバー」
   PC の reader.html / i18n.js は fetch('/api/…') で server.py を呼ぶ。iPhone には server.py が無いので、
   ここで fetch を受け取り、IndexedDB（shared.js の MDB）を使って同じ形の答えを返す。
   server.py の api_rd_* と同じ動きにしてあるので、PC 側を直したらここも合わせる。 */
(() => {
  'use strict';
  const BASE = location.pathname.replace(/[^/]*$/, '');     // 例: /biblio-mobile/
  const MB = self.MB = { cloudIds: new Set() };
  self.MB_BASE = BASE;
  const EN = () => (self.TB_I18N && self.TB_I18N.lang === 'en');
  const L = (ja, en) => (EN() ? en : ja);
  const clean = (s) => String(s == null ? '' : s).split(/\s+/).filter(Boolean).join(' ');
  const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, n);
  const sha12 = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
  const idOfFn = (fn) => sha12(String(fn).toLowerCase());   // 本の id = ファイル名から（同じ EPUB を入れ直しても しおりが残る）
  const kvGet = (k) => MDB.get('kv', k), kvPut = (k, v) => MDB.put('kv', v, k);
  const now = () => Date.now() / 1000;
  const changed = (kind) => { try { dispatchEvent(new CustomEvent('mb-changed', { detail: kind })); } catch { /* なし */ } };
  const swDrop = (id) => { try { navigator.serviceWorker.controller && navigator.serviceWorker.controller.postMessage({ drop: id }); } catch { /* なし */ } };

  /* 読んで → 直して → 書く を 1 つずつ（同期の取り込みと しおりの保存がぶつからないように） */
  let chain = Promise.resolve();
  const lock = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };

  /* ---------- 👤 ユーザー（iPhone の中だけ。名前は PC の Biblio と同じにすると同期できる） ---------- */
  let USER;
  const user = async () => (USER === undefined ? (USER = (await kvGet('user')) || null) : USER);
  const uk = async (name) => { const u = await user(); if (!u) throw new Error('ログインしてください'); return name + ':' + u; };
  const NAME_BAD = /[\\/:*?"<>|\x00-\x1f]/;
  /* Google の期限が切れていたら「ようこそ」画面を先に出す（名前をタップ → mobile.js が Google ログイン）。
     オフライン・Google を使ったことのない人・この起動中に Google をやめた人（mbGSkip）は出さない */
  function gNeed(u) {
    try {
      if (!u || !navigator.onLine || !localStorage.getItem('gEver:' + u) || sessionStorage.getItem('mbGSkip')) return false;
      const t = JSON.parse(localStorage.getItem('gtok') || 'null');
      return !(t && t.exp > Date.now() + 60000 && (!('u' in t) || t.u === u));   // ほかの人の Google は使わない
    } catch { return false; }
  }
  async function authGet() {
    const u = await user();
    return { user: gNeed(u) ? null : u, users: ((await kvGet('users')) || []).map((n) => ({ name: n, has_pw: false, icon: '' })), root: 'iPhone', root_ok: true, users_dir: 'iPhone' };
  }
  /* 🗑️ いまの人を iPhone から消す（その人の しおり・読んだ位置・設定・Google の記憶）。
     本（EPUB）はみんなで使うので残す。Google ドライブの Biblio-sync/<名前>/ も残す（同じ名前で作り直せば戻る） */
  async function authDelete() {
    const u = await user(); if (!u) throw new Error('ログインしてください');
    await lock(async () => {
      await kvPut('users', ((await kvGet('users')) || []).filter((n) => n !== u));
      const keys = await MDB.req('kv', 'readonly', (o) => o.getAllKeys());
      for (const k of keys) if (typeof k === 'string' && k.indexOf(':') > 0 && k.slice(k.indexOf(':') + 1) === u) await MDB.del('kv', k);
      await kvPut('user', null); USER = null;
    });
    try {
      for (const k of ['gEver:', 'ghint:', 'shClean:']) localStorage.removeItem(k + u);
      const t = JSON.parse(localStorage.getItem('gtok') || 'null');
      if (t && (!('u' in t) || t.u === u)) localStorage.removeItem('gtok');
    } catch { /* なし */ }
    return { ok: true, deleted: u };
  }
  async function authLogin(b) {
    const name = clean(b.name);
    if (!name || name.length > 32 || NAME_BAD.test(name) || /^[._]/.test(name) || name.endsWith('.')) throw new Error('その名前は使えません（1〜32 文字、\\ / : * ? " < > | は不可）');
    const users = (await kvGet('users')) || [];
    const real = users.find((n) => n.toLowerCase() === name.toLowerCase()) || name;
    if (!users.includes(real)) { users.push(real); await kvPut('users', users); }
    await kvPut('user', real); USER = real;
    return { user: real };
  }
  async function settings() { const u = await user(); return (u && (await kvGet('settings:' + u))) || {}; }
  async function userGet() {
    const u = await user(), s = await settings();
    return { user: u, settings: { ui_lang: s.ui_lang || '', library_dir: '', bookmark_dir: '' }, first_run: false,
      effective: { library_dir: 'iPhone', library_ok: true, bookmark_dir: '📱 iPhone › MyBookmarks' },
      defaults: { library_dir: 'iPhone', bookmark_dir: 'MyBookmarks' }, file: 'iPhone', has_pw: false, can_delete: !!u };
  }
  async function userSave(b) {
    const key = await uk('settings'), s = (await kvGet(key)) || {};
    if ('ui_lang' in b) { if (b.ui_lang !== 'ja' && b.ui_lang !== 'en') throw new Error("ui_lang must be 'ja' or 'en'"); s.ui_lang = b.ui_lang; }
    await kvPut(key, s);
    return userGet();
  }

  /* ---------- 📦 EPUB の情報（server.py の _rd_epub_info と同じ） ---------- */
  const dirname = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
  function pjoin(base, rel) {
    const out = [];
    for (const s of (base ? base.split('/') : []).concat(String(rel).split('/'))) { if (!s || s === '.') continue; if (s === '..') out.pop(); else out.push(s); }
    return out.join('/');
  }
  const decodeU = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
  function parseXml(txt) {
    const P = new DOMParser();
    let d = P.parseFromString(txt, 'application/xml');
    if (d.getElementsByTagName('parsererror').length) d = P.parseFromString(txt.replace(/&(?!amp;|lt;|gt;|quot;|apos;|#)\w+;/g, ' '), 'application/xml');
    return d;
  }
  const byTag = (root, name) => [...root.getElementsByTagNameNS('*', name)];
  /* 🔤 書名（言語ごと）と 著者 → しおりの欄（server.py の _book_names と同じ決め方） */
  const JP_RE = /[\u3040-\u30ff\u3400-\u9fff]/, VI_RE = /[ăđơưĂĐƠƯ\u1ea0-\u1ef9]/;
  function bookNames(title, lang, stem, cover) {
    const m = /\s*\((EN|JA)-VI\)\s*$/.exec(title) || /\s+-\s+(EN|JA)-VI$/.exec(stem);
    const t = clean(title.replace(/\s*\((?:EN|JA)-VI\)\s*$/, '')), tri = t.split(' / ');
    if (tri.length === 3 && JP_RE.test(tri[2])) { const pre = (/^.*? - /.exec(tri[0]) || [''])[0]; return { vi: tri[0], en: pre + tri[1], ja: pre + tri[2] }; }
    if (!m) {
      const l = String(lang || '').slice(0, 2).toLowerCase();
      return t ? { [['vi', 'en', 'ja'].includes(l) ? l : JP_RE.test(t) ? 'ja' : VI_RE.test(t) ? 'vi' : 'en']: t } : {};
    }
    const out = {}, h2 = [...String(cover || '').matchAll(/<h2[^>]*font-weight:\s*normal[^>]*>([\s\S]*?)<\/h2>/g)].pop();
    const vi = h2 ? clean(new DOMParser().parseFromString(h2[1].replace(/<rt>[\s\S]*?<\/rt>|<[^>]+>/g, ''), 'text/html').body.textContent) : '';
    if (m[1] === 'EN') { out.en = t; if (vi && vi.toLowerCase() !== t.toLowerCase()) out.vi = vi; return out; }
    if (JP_RE.test(t)) out.ja = t;
    else { const f = clean(stem.replace(/\s+-\s+JA-VI$/, '').replace(/[（(][^（()）]*[)）]\s*$/, '')); if (JP_RE.test(f)) out.ja = f; }
    if (vi || !out.ja || !JP_RE.test(t)) out.vi = vi || t;
    return out;
  }
  async function zipNames(zip, info, fn) {   // → {vi, en, ja, src, au}
    const cv = [...zip.entries.keys()].find((n) => /(^|\/)cover\.x?html?$/i.test(n));
    const html = cv ? (await ZipRead.text(zip, cv).catch(() => '')) || '' : '';
    return Object.assign(bookNames(info.title || '', info.lang, String(fn || '').normalize('NFC').replace(/\.epub$/i, ''), html), { src: info.title || '', au: [...new Set(info.authors || [])].join(', ') });
  }
  async function titles() {
    const names = {}, nm = await nmAll();
    for (const b of await MDB.all('books')) {
      if (!b.names && b.local) {   // 前に入れた本 → 1 回だけ読んで覚える
        try {
          const f = await MDB.get('files', b.id), zip = f && (await ZipRead.open(f));
          if (zip) { const n = await zipNames(zip, await epubInfo(zip), b.fn || b.name); await lock(async () => { const x = await MDB.get('books', b.id); if (x) { x.names = n; await MDB.put('books', x); } }); b.names = n; }
        } catch { /* 次の機会に */ }
      }
      if (b.names && b.names.src) names[b.id] = b.names;
      else if ((b.authors || []).length) names[b.id] = { src: b.title || b.name, au: b.authors.join(', ') };
      const r = b.fn && nm[String(b.fn).toLowerCase()];   // 🔤 本棚で直した書名・著者
      if (r && NM_KEYS.some((x) => r[x])) names[b.id] = nmMerge(names[b.id] || { src: b.title || b.name }, r);
    }
    return { names };
  }
  async function epubInfo(zip) {
    const read = async (p) => { const t = await ZipRead.text(zip, p); if (t == null) throw new Error('missing ' + p); return t; };
    const cont = parseXml(await read('META-INF/container.xml'));
    const opfPath = byTag(cont, 'rootfile')[0].getAttribute('full-path');
    const opf = parseXml(await read(opfPath));
    const base = dirname(opfPath);
    const res = (rel, frm = base) => (rel ? pjoin(frm, decodeU(rel)) : '');
    const md = byTag(opf, 'metadata')[0];
    const title = clean(md && byTag(md, 'title')[0] ? byTag(md, 'title')[0].textContent : '');
    const authors = md ? byTag(md, 'creator').map((e) => clean(e.textContent)).filter(Boolean) : [];
    const man = {};
    for (const it of byTag(opf, 'item')) man[it.getAttribute('id')] = { href: res(it.getAttribute('href')), type: it.getAttribute('media-type') || '', props: (it.getAttribute('properties') || '').split(/\s+/) };
    const spineEl = byTag(opf, 'spine')[0];
    const spine = [];
    for (const ir of spineEl ? byTag(spineEl, 'itemref') : []) {
      const m = man[ir.getAttribute('idref')];
      if (m && zip.entries.has(m.href) && !m.props.includes('nav')) spine.push(m.href);
    }
    const ents = Object.entries(man);
    let cover = (ents.find(([, m]) => m.props.includes('cover-image')) || [])[1];
    if (!cover && md) { const cm = byTag(md, 'meta').find((e) => e.getAttribute('name') === 'cover'); if (cm && man[cm.getAttribute('content')]) cover = man[cm.getAttribute('content')]; }
    if (!cover) cover = (ents.find(([i, m]) => m.type.startsWith('image/') && (/cover/i.test(i || '') || /cover/i.test(m.href))) || [])[1];
    const toc = [];
    const nav = ents.map((x) => x[1]).find((m) => m.props.includes('nav'));
    if (nav && zip.entries.has(nav.href)) {
      try {
        const root = parseXml(await read(nav.href)), ndir = dirname(nav.href), navs = byTag(root, 'nav');
        const tn = navs.find((n) => /toc/.test(n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || n.getAttribute('epub:type') || '')) || navs[0];
        const walk = (ol, depth) => {
          for (const li of [...ol.children].filter((c) => c.localName === 'li')) {
            const a = byTag(li, 'a')[0];
            if (a && a.getAttribute('href')) { const [h, frag] = a.getAttribute('href').split('#'); toc.push({ label: clean(a.textContent), href: res(h, ndir), frag: frag || '', depth }); }
            for (const sub of [...li.children].filter((c) => c.localName === 'ol')) walk(sub, depth + 1);
          }
        };
        const ol = tn && byTag(tn, 'ol')[0]; if (ol) walk(ol, 0);
      } catch { toc.length = 0; }
    }
    if (!toc.length && spineEl && man[spineEl.getAttribute('toc')]) {
      try {
        const href = man[spineEl.getAttribute('toc')].href, ncx = parseXml(await read(href)), ndir = dirname(href);
        const walk = (el, depth) => {
          for (const np of [...el.children].filter((c) => c.localName === 'navPoint')) {
            const c = [...np.children].find((x) => x.localName === 'content');
            const lab = [...np.children].find((x) => x.localName === 'navLabel');
            if (c) { const [h, frag] = (c.getAttribute('src') || '').split('#'); toc.push({ label: clean(lab ? lab.textContent : ''), href: res(h, ndir), frag: frag || '', depth }); }
            walk(np, depth + 1);
          }
        };
        const nm = byTag(ncx, 'navMap')[0]; if (nm) walk(nm, 0);
      } catch { toc.length = 0; }
    }
    const lang = md && byTag(md, 'language')[0] ? clean(byTag(md, 'language')[0].textContent) : '';
    return { title, authors, lang, spine, toc, cover: cover ? cover.href : null, sizes: spineSizes(zip, spine) };
  }
  // 章ごとの大きさ（展開後のバイト数）: 進み具合バーを「章の数」ではなく「文章の量」で割るため
  const spineSizes = (zip, spine) => spine.map((h) => { const e = zip.entries.get(h); return e ? e.usize : 0; });

  /* ---------- 📚 本棚 ---------- */
  async function libItems() {
    const u = await user();
    const hid = new Set((u && (await kvGet('hidden:' + u))) || []);
    const lk = (u && (await kvGet('likes:' + u))) || {};   // ♥ お気に入り {ファイル名（小文字）: {on, t}} — PC と新しい方で合わせる
    const all = await MDB.all('books'), cv = await covAll(), cok = await covOk();
    MB.cloudIds = new Set(all.filter(isCloudOnly).map((b) => b.id));     // ☁️ まだ iPhone に入れていない本（mobile.js が印を付ける）
    return all.map((b) => ({ id: b.id, name: b.name, ext: b.ext, path: b.path, folder: b.folder, size: b.size, mtime: b.mtime, hidden: hid.has(b.id), liked: !!(b.fn && (lk[String(b.fn).toLowerCase()] || {}).on), ...covInfo(cv, b.fn), cv_ok: cok && !!b.fn, nm_ok: cok && !!b.fn }))
      .sort((a, b) => b.mtime - a.mtime);
  }
  /* ☁️ Google ドライブの本（PC の本棚と同じ一覧）: cloud = Drive のファイル、local = iPhone に入っているか */
  const isCloudOnly = (b) => !!b.cloud && !b.local;
  const GETTING = new Map();
  function cloudFetch(b) {      // 開くときに 1 回だけダウンロード → あとはオフラインでも読める
    if (!GETTING.has(b.id)) {
      GETTING.set(b.id, (async () => {
        if (!MB.cloudGet) throw new Error(L('☁️ をタップして Google にログインしてください', 'Tap ☁️ and sign in with Google'));
        try { await importEpub(await MB.cloudGet(b), b.fn, b.folder); } catch (e) {
          if (!e || !e.zip || !b.stale) throw e;
          await importEpub(await MB.cloudGet(Object.assign({}, b, { stale: false })), b.fn, b.folder);   // 変わった所だけ取るのが うまくいかない → 全部
        }
        await libItems(); changed('shelf');
      })().finally(() => GETTING.delete(b.id)));
    }
    return GETTING.get(b.id);
  }
  async function library() { return { items: await libItems(), folders: (await kvGet('folders')) || [], fhid: Object.entries(await fhAll()).filter(([, v]) => v.on).map(([k]) => k) }; }
  /* 壊れた EPUB（2026-12-16 まで: 「変わった所だけ取る」で作った本が Safari で壊れていた。shared.js の solid）を 見つけて 取り直す */
  async function fileBad(id) {
    for (let n = 0; ; n++) {
      try { const f = await MDB.get('files', id); if (!f) return 'zip'; await ZipRead.check(f); return ''; } catch (e) {
        if (e && e.zip) return 'zip';
        if (n) return /NotFound|NotReadable/i.test((e && e.name) || '') ? 'io' : '';   // io = いまは読めない（アプリを開き直すと 読めることもある）。時間切れなど = 壊れているとは言えない
        MDB.reset();
      }
    }
  }
  async function fileDrop(b) {          // ドライブの本: 壊れた分だけ消して ☁️ に戻す（しおり・直した所・読んだ位置は そのまま）
    await MDB.del('files', b.id); swDrop(b.id);
    const x = Object.assign({}, b, { local: false }); delete x.stale;
    await MDB.put('books', x);
    return x;
  }
  /* 1 回だけ: 前の版で壊れた本を 全部さがして消す（1 冊で 数 GB になっていることがある → 場所を空ける） */
  async function sweepBad() {
    if (await kvGet('sweep1')) return 0;
    let n = 0;
    for (const b of await MDB.all('books')) if (b.local && b.cloud && !GETTING.has(b.id) && (await fileBad(b.id)) === 'zip' && !GETTING.has(b.id)) { await fileDrop(b); n++; }
    await kvPut('sweep1', 1);
    if (n) { await libItems(); changed('shelf'); }
    return n;
  }
  MB.sweepBad = sweepBad;
  setTimeout(() => sweepBad().catch(() => {}), 4000);
  async function bookGet(id) {
    let b = await MDB.get('books', id);
    if (!b) throw new Error('本が見つかりません（移動・削除された可能性があります）');
    const bad = b.local ? await fileBad(id) : '';
    if (bad === 'zip' || (bad && b.cloud && navigator.onLine && localStorage.getItem('gtok'))) {   // iPhone の中の分が 壊れている → 取り直す
      if (!b.cloud) throw new Error(L('⚠️ この本のファイルが壊れています。もう一度 入れてください', '⚠️ This book file is damaged. Please import it again'));
      b = await fileDrop(b);
    }
    if (isCloudOnly(b)) { await cloudFetch(b); b = await MDB.get('books', id); }
    else if (b.stale && navigator.onLine) {   // PC で 新しくなった本 → 取り直す。取れなければ 前に入れた分を読む（オフラインでも読める）
      try { await cloudFetch(b); b = await MDB.get('books', id); } catch { /* 次に開いたとき */ }
    }
    if (!b.sizes && b.spine && b.spine.length) {   // 前に入れた本 → 1 回だけ測って覚える
      try { const f = await MDB.get('files', id); if (f) { b.sizes = spineSizes(await ZipRead.open(f), b.spine); await MDB.put('books', b); } } catch { /* 測れなくても読める */ }
    }
    const eds = await edAll(), ed = edItems(eds[id]).concat(pkItems(eds[id]));
    return { can_edit: await edCan(b), edits: ed.length, edits_lost: ed.filter((x) => x.lost).length, id, kind: 'epub', path: b.path, title: b.title || b.name, authors: b.authors || [], spine: b.spine, toc: b.toc, cover: b.coverPath || null, sizes: b.sizes || null };
  }
  /* EPUB を iPhone の中に入れる（file = File / Blob、fn = ファイル名、label = 本棚のフォルダ表示） */
  async function importEpub(file, fn, label) {
    const zip = await ZipRead.open(file);
    const info = await epubInfo(zip);
    if (!info.spine.length) throw new Error('本文が見つかりません');
    const id = await idOfFn(fn);
    let cover = null;
    if (info.cover && zip.entries.has(info.cover)) cover = await ZipRead.solid(await ZipRead.blob(zip, info.cover, ZipRead.mimeOf(info.cover)));
    const prev = await MDB.get('books', id);
    const rec = { id, fn, name: fn.replace(/\.epub$/i, ''), ext: 'epub', path: label + '/' + fn, folder: label, size: file.size, mtime: now(), local: true,
      title: info.title, authors: info.authors, spine: info.spine, toc: info.toc, sizes: info.sizes, coverPath: info.cover, cover, names: await zipNames(zip, info, fn) };
    if (prev && prev.cloud) Object.assign(rec, { cloud: prev.cloud, meta: true, folder: prev.folder, path: prev.path, mtime: prev.mtime });   // Drive の本 → 本棚の場所はそのまま
    await MDB.put('files', file, id);
    if ((await fileBad(id)) === 'zip') throw Object.assign(new Error(L('⚠️ 本を iPhone に しまえませんでした', '⚠️ The book could not be stored on the iPhone')), { zip: true });   // ちゃんと しまえたか
    await MDB.put('books', rec);
    swDrop(id);
    await lock(async () => { const all = await edAll(); if (!all[id]) return edRebuild(id, null); await edRebuild(id, edOf(all, id)); await kvPut('eds', all); }).catch(() => {});   // ✏️ 直した所を 新しい EPUB の上に 置き直す
    await lock(async () => { const m = (await kvGet('fnof')) || {}; if (m[id] !== fn) { m[id] = fn; await kvPut('fnof', m); } });
    return id;
  }
  const PICKED = new Map();   // 「ファイルを選ぶ」で選んだ File（名前 → File）
  function pick(b) {          // ⚠️ タップの中で同期的に <input type=file> を開く（Safari の制限）
    if (b.mode !== 'files') return Promise.reject(new Error(L('iPhone ではフォルダを選べません', 'Folders cannot be chosen on iPhone')));
    return new Promise((res) => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.multiple = true; inp.accept = '.epub,application/epub+zip'; inp.style.display = 'none';
      document.body.appendChild(inp);
      inp.onchange = () => { const paths = []; for (const f of inp.files) { PICKED.set(f.name, f); paths.push(f.name); } inp.remove(); res({ paths }); };
      inp.addEventListener('cancel', () => { inp.remove(); res({ paths: [] }); });
      inp.click();
    });
  }
  const folderOk = (name) => name && name.length <= 60 && !NAME_BAD.test(name) && !/^[._]/.test(name) && !name.endsWith('.');
  async function myFolder(name) { const l = (await kvGet('myFolders')) || []; if (!l.includes(name)) await kvPut('myFolders', l.concat(name)); }   // iPhone で作ったフォルダ（ドライブに無くても mobile.js の syncShelf が消さない）
  async function shelfAdd(b) {
    const folder = String(b.folder || '').replace(/\\/g, '/').split('/').map((x) => x.trim()).filter(Boolean).join('/');
    if (folder.split('/').some((x) => x === '..' || x === '.') || folder.includes(':')) throw new Error('フォルダ名が不正です');
    const names = (b.paths || []).map(String).filter((x) => x.trim()), me = await user(); let up = false;
    if (!names.length) throw new Error('ファイルを選んでください');
    const added = [], skipped = [];
    for (const name of names) {
      const f = PICKED.get(name);
      if (!f || !/\.epub$/i.test(name)) { skipped.push({ name, why: L('iPhone 版は EPUB だけ読めます', 'Only EPUB can be read on iPhone') }); continue; }
      try {
        const id = await importEpub(f, name, 'Ebook' + (folder ? '/' + folder : '')), bk = await MDB.get('books', id);
        if (bk && !bk.cloud && me) { bk.up = me; await MDB.put('books', bk); up = true; }   // ☁️ ドライブの Ebook へ送る（mobile.js の upBooks）
        added.push({ name, id, path: name }); PICKED.delete(name); }
      catch (e) { skipped.push({ name, why: e.message || String(e) }); }
    }
    if (folder) await lock(async () => { const fs = (await kvGet('folders')) || []; const top = folder.split('/')[0]; if (!fs.includes(top)) { fs.push(top); await kvPut('folders', fs); await myFolder(top); } });
    if (up) changed('add');
    return Object.assign(await library(), { added, skipped, folder: 'Ebook' + (folder ? '/' + folder : '') });
  }
  async function shelfMkdir(b) {
    const name = clean(b.name);
    if (!folderOk(name)) throw new Error('そのフォルダ名は使えません（\\ / : * ? " < > | は不可）');
    await lock(async () => {
      const fs = (await kvGet('folders')) || [];
      if (fs.includes(name)) throw new Error(`もうあります: ${name}`);
      fs.push(name); await kvPut('folders', fs); await myFolder(name);
    });
    await fhSet('Ebook/' + name, false);   // 前に同じ名前を隠していた → 新しいフォルダは見せる
    return Object.assign(await library(), { folder: 'Ebook/' + name });
  }
  async function shelfHide(b) {
    const key = await uk('hidden');
    await lock(async () => { const s = new Set((await kvGet(key)) || []); if (b.hidden === false) s.delete(String(b.id)); else s.add(String(b.id)); await kvPut(key, [...s]); });
    return library();
  }
  /* 🙈 フォルダを隠す（server.py の api_rd_shelf_fhide と同じ・自分だけ）: kv fhid:<名前> = {"ebook/kindle"（小文字）: {on, t(ms)}}。PC とは t の新しい方 */
  const fhAll = async () => { const u = await user(); return (u && (await kvGet('fhid:' + u))) || {}; };
  const fhMerge = (items) => lock(async () => {   // 変わったら true
    const key = await uk('fhid'), m = (await kvGet(key)) || {};
    let ch = false;
    for (const [k0, v] of Object.entries(items || {})) {
      const k = String(k0).toLowerCase(), t = +(v && v.t) || 0;
      if (k && t > (+(m[k] || {}).t || 0)) { m[k] = { on: !!v.on, t }; ch = true; }
    }
    if (ch) await kvPut(key, m);
    return ch;
  });
  async function fhSet(f, on) {
    const k = String(f).toLowerCase(), o = (await fhAll())[k] || {};
    if (!!o.on === on) return;
    await fhMerge({ [k]: { on, t: Math.max(Date.now(), (+o.t || 0) + 1) } });
    changed('fhid');
  }
  async function shelfFhide(b) {
    const k = String(b.folder || '').trim();
    if (!k) throw new Error('フォルダ名が不正です');
    await fhSet(k, b.hidden !== false);
    return library();
  }
  async function shelfLike(b) {   // ♥ お気に入りに入れる / 外す（server.py の api_rd_shelf_like と同じ）
    const bk = await MDB.get('books', String(b.id || ''));
    if (!bk || !bk.fn) throw new Error('本が見つかりません（移動・削除された可能性があります）');
    const key = await uk('likes');
    await lock(async () => { const m = (await kvGet(key)) || {}; m[String(bk.fn).toLowerCase()] = { on: b.liked !== false, t: Date.now() }; await kvPut(key, m); });
    changed('like');
    return library();
  }
  /* 🖼️ 表紙を変える（server.py の api_rd_shelf_cover と同じ）。EPUB は変えない。
     kv covs = {ファイル名（小文字）: {on, t(ms), q: まだ PC に入っていない（変えた人）, up: 画像を Drive に置いた}}、画像 = kv cov:<本の id> = {t, buf}。PC とは t の新しい方 */
  const covAll = async () => (await kvGet('covs')) || {};
  const covInfo = (cv, fn) => { const c = cv[String(fn || '').toLowerCase()] || {}; return { cv: c.t || 0, cv_on: !!c.on }; };
  async function covOk() { const u = await user(), ok = u && (await kvGet('edOk:' + u)); return !!u && (!ok || ok.length > 0); }   // ✏️ と同じ人だけ（まだ PC と同期していない → 変えてよい）
  const covPut = (fn, r, buf) => lock(async () => {   // もっと新しいのが あれば 何もしない
    const k = String(fn).toLowerCase(), id = await idOfFn(k), m = await covAll();
    if (r.t <= ((m[k] || {}).t || 0)) return false;
    if (buf) await kvPut('cov:' + id, { t: r.t, buf }); else await MDB.del('kv', 'cov:' + id);
    m[k] = r; await kvPut('covs', m);
    return true;
  });
  const covMark = (k, t, f) => lock(async () => { const m = await covAll(); if (m[k] && m[k].t === t) { f(m[k]); await kvPut('covs', m); } });
  async function shelfCover(b) {
    const bk = await MDB.get('books', String(b.id || ''));
    if (!bk || !bk.fn) throw new Error('本が見つかりません（移動・削除された可能性があります）');
    if (!(await covOk())) throw new Error('表紙を変えられるのは 持ち主（Rema）と 許可された人だけです');
    let buf = null;
    if (!b.clear) {
      const m = /^data:image\/jpeg;base64,(.+)$/.exec(String(b.data || '')); if (!m) throw new Error('画像データが読めません');
      buf = Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0)).buffer;
    }
    const old = (await covAll())[bk.fn.toLowerCase()] || {};
    await covPut(bk.fn, { on: !!buf, t: Math.max(Date.now(), (old.t || 0) + 1), q: await user() }, buf);
    changed('cover');
    return library();
  }
  const covName = async (k, t) => `${await idOfFn(k)}-${t}.jpg`;
  async function covFiles() {   // Drive に置く画像 [{k, t, name, buf}]
    const u = await user(), out = [];
    for (const [k, r] of Object.entries(await covAll())) if (r.q === u && r.on && !r.up) { const c = await MDB.get('kv', 'cov:' + (await idOfFn(k))); if (c && c.buf) out.push({ k, t: r.t, name: await covName(k, r.t), buf: c.buf }); }
    return out;
  }
  async function covPayload() {   // mobile.json の covers（画像を置き終わった分だけ）
    const u = await user(), out = {};
    for (const [k, r] of Object.entries(await covAll())) if (r.q === u && (!r.on || r.up)) out[k] = r.on ? { on: true, t: r.t, n: r.up } : { on: false, t: r.t };
    return out;
  }
  /* 🔤 書名（言語ごと）・著者を直す（server.py の api_rd_shelf_names と同じ）。EPUB は変えない。
     kv nms = {ファイル名（小文字）: {vi, en, ja, au（直した所だけ）, t(ms), q: まだ PC に入っていない（直した人）}}。PC とは t の新しい方 */
  const NM_KEYS = ['vi', 'en', 'ja', 'au'];
  const nmAll = async () => (await kvGet('nms')) || {};
  const nmClean = (v) => clean(String(v == null ? '' : v).replace(/[\x00-\x1f\x7f]/g, ' ')).slice(0, 300);
  function nmMerge(base, r) {   // o = もとの書名・著者
    const o = {}, out = { ...base };
    for (const x of NM_KEYS.concat('src')) if (base[x]) o[x] = base[x];
    for (const x of NM_KEYS) if (r[x]) out[x] = r[x];
    return { ...out, o };
  }
  function nmApply(n, t) {   // しおりに残っている もとの書名 → 直した書名（server.py の _nm_apply と同じ）
    const o = n && n.o, K = NM_KEYS.slice(0, 3); if (!o) return t;
    if (!K.some((x) => o[x])) { const x = K.find((y) => n[y]); return x ? n[x] : t; }
    for (const x of K) if (o[x] && n[x] && n[x] !== o[x]) t = t.split(o[x]).join(n[x]);
    return t;
  }
  const nmPut = (fn, r) => lock(async () => {   // もっと新しいのが あれば 何もしない
    const k = String(fn).toLowerCase(), m = await nmAll(), x = { t: +r.t || 0 };
    if (x.t <= ((m[k] || {}).t || 0)) return false;
    for (const y of NM_KEYS) { const v = nmClean(r[y]); if (v) x[y] = v; }
    if (r.q) x.q = r.q;
    m[k] = x; await kvPut('nms', m);
    return true;
  });
  const nmDone = (k, t) => lock(async () => { const m = await nmAll(); if (m[k] && m[k].t === t && m[k].q) { delete m[k].q; await kvPut('nms', m); } });
  async function shelfNames(b) {
    const bk = await MDB.get('books', String(b.id || ''));
    if (!bk || !bk.fn) throw new Error('本が見つかりません（移動・削除された可能性があります）');
    if (!(await covOk())) throw new Error('書名・著者を直せるのは 持ち主（Rema）と 許可された人だけです');
    const n = (await titles()).names[bk.id] || {}, o = n.o || n, r = {};
    for (const x of NM_KEYS) { const v = nmClean(b[x]); if (v && v !== o[x]) r[x] = v; }
    const old = (await nmAll())[bk.fn.toLowerCase()] || {};
    await nmPut(bk.fn, { ...r, t: Math.max(Date.now(), (old.t || 0) + 1), q: await user() });
    changed('names');
    return titles();
  }
  async function nmPayload() {   // mobile.json の names（PC にまだ入っていない分）
    const u = await user(), out = {};
    for (const [k, r] of Object.entries(await nmAll())) if (r.q === u) { out[k] = { ...r }; delete out[k].q; }
    return out;
  }
  /* 🎨 本ごとの見た目（server.py の api_rd_style と同じ）: kv styles:<名前> = {ファイル名（小文字）: {font, fl, tx, al, tc, lh, pg, t}}。iPhone 版が使うのは "mb:" + ファイル名（端末ごと） */
  async function styleGet(k) { return { style: ((await kvGet(await uk('styles'))) || {})[k] || null }; }
  function styleMerge(items) {   // 同じ本は t の新しい方。変わったら true
    return lock(async () => {
      const key = await uk('styles'), m = (await kvGet(key)) || {};
      let ch = false;
      for (const [k, v] of Object.entries(items || {})) {
        if (!k || !v || typeof v !== 'object') continue;
        if ((+v.t || 0) > (+(m[k] || {}).t || 0)) { m[k] = v; ch = true; }
      }
      if (ch) await kvPut(key, m);
      return ch;
    });
  }
  async function styleSave(b) {
    if (!b.items || typeof b.items !== 'object') throw new Error('items がありません');
    if (await styleMerge(b.items)) changed('style');
    return { ok: true };
  }
  /* ---------- ✏️ 文を直す（server.py の api_rd_edit と同じ答え方。中身の書き換え = epub_edit.js） ----------
     EPUB のファイルには書かない。直した章の本文だけ kv edov:<本の id> = {章: 本文} に置く（上書き）→ sw.js・chapterUrl が EPUB より先に読む。
     kv eds = {本の id: {fn, pc:[PC にある直し], q:[iPhone で直して PC に まだ入っていない分]}}
       q の 1 件 = {id, u: 直した人, href, e, pre, old: 最初の文, was:[PC にありそうな文…], text: 今の文, t(ms), sid, undo_html, sent, err}
     同期: q → mobile.json の edits → PC が EDIT.save / undo で本に入れる → pc.json の ed_done（済んだ id）と edits（PC にある直しの全部）。
     同じ所を PC でも直していたら 後から直した方（PC が決める）。EPUB が新しくなったら edRebuild で 上書きを作り直す。 */
  const X = () => self.EpubEdit;
  const edAll = async () => (await kvGet('eds')) || {};
  const edOf = (all, id, fn) => (all[id] = Object.assign({ fn, pc: [], q: [], pp: [], pq: [], pf: [] }, all[id], fn ? { fn } : {}));
  const edKeyOf = (x) => x.href + '|' + x.e;
  const edFile = async (id) => { const f = await MDB.get('files', id); if (!f) throw new Error('本が見つかりません（移動・削除された可能性があります）'); return ZipRead.open(f); };
  async function edOver(id, href) { const o = await kvGet('edov:' + id); return (o && o[href]) || null; }
  async function edCan(bk) {   // PC で 直してよい人 + PC の本棚にある本だけ（PC に入れてもらうので）
    const u = await user(), ok = u && (await kvGet('edOk:' + u));
    return !!(ok && bk && bk.fn && ok.includes(bk.fn.toLowerCase()));
  }
  function edItems(r) {   // 一覧: PC にある直し + まだ送っていない直し（同じ所は 新しい方）
    const m = new Map();
    for (const p of (r && r.pc) || []) m.set(p.lost ? 'lost|' + p.id : edKeyOf(p), { id: p.lost ? 'lost|' + p.id : edKeyOf(p), href: p.href, e: p.e, old: p.old, new: p.new, lost: !!p.lost });
    for (const q of (r && r.q) || []) {
      if (q.drop) { m.delete('lost|' + q.drop); continue; }
      m.set(edKeyOf(q), { id: edKeyOf(q), href: q.href, e: q.e, old: q.old, new: q.text, lost: !!q.err });
    }
    return [...m.values()].filter((x) => x.lost || x.new !== x.old);
  }
  async function edBook(b) {
    const bk = await MDB.get('books', String(b.id || ''));
    if (!bk) throw new Error('本が見つかりません（移動・削除された可能性があります）');
    if (!(await edCan(bk))) throw new Error('本の文を直せるのは 持ち主（Rema）と 許可された人だけです');
    return bk;
  }
  async function edChapter(id, href) {
    const t = (await edOver(id, href)) || (await ZipRead.text(await edFile(id), href));
    if (t == null) throw new Error('本文が変わっています。章を開き直してください');
    return t;
  }
  const edPutOver = async (id, href, text) => { const o = (await kvGet('edov:' + id)) || {}; o[href] = text; await kvPut('edov:' + id, o); };
  async function edOpen(b) {
    const bk = await edBook(b), src = await edChapter(bk.id, b.href), it = X().at(src, b.e), inner = src.slice(it.s, it.e);
    if (X().squash(X().plain(inner)) !== X().squash(b.t)) throw new Error('本文が変わっています。章を開き直してください');
    return { text: X().toText(inner, it.tag === 'pre') };
  }
  /* 1 か所を書き換える。make(中身, pre) → 新しい中身。lock の中で呼ぶ */
  async function edSet(bk, href, e, was, sid, make) {
    const src = await edChapter(bk.id, href), it = X().at(src, e), pre = it.tag === 'pre', inner = src.slice(it.s, it.e), cur = X().toText(inner, pre);
    if (was != null && cur !== was) throw new Error('本文が変わっています。章を開き直してください');
    const nw = make(inner, pre), text = X().toText(nw, pre), all = await edAll(), r = edOf(all, bk.id, bk.fn);
    if (nw !== inner) {
      const out = src.slice(0, it.s) + nw + src.slice(it.e);
      X().checkXml(out, src);
      let q = r.q.find((x) => !x.drop && x.href === href && x.e === e);
      if (q && q.err) { r.q = r.q.filter((x) => x !== q); q = null; }
      if (!q) {
        const p = r.pc.find((x) => !x.lost && x.href === href && x.e === e);
        q = { u: await user(), href, e, pre, old: p ? p.old : cur, was: [cur], sent: false };
        if (!p) q.old_html = inner;
        r.q.push(q);
      } else if (q.sent && !q.was.includes(q.text)) q.was = q.was.concat(q.text).slice(-30);   // 送った後に また直した → PC は どちらの文かもしれない
      if (!sid || q.sid !== sid) { q.sid = sid || ''; q.undo_html = inner; }
      Object.assign(q, { id: 'ed' + hex(12), text, t: Date.now(), ever: q.ever || q.sent, sent: false });
      if (!q.ever && text === q.was[0]) r.q = r.q.filter((x) => x !== q);   // 送る前に 元に戻した → なかったことに
      await edPutOver(bk.id, href, out);
      await kvPut('eds', all);
      changed('edit');
    }
    return { href, e, text, html: X().forPage(nw), changed: nw !== inner, count: edCount(r) };
  }
  async function edSave(b) {
    const bk = await edBook(b), text = String(b.text == null ? '' : b.text);
    if (text.length > 100000) throw new Error('文が長すぎます');
    return lock(() => edSet(bk, String(b.href), b.e, String(b.was), String(b.sid || '').slice(0, 40), (h, pre) => X().applyText(h, text, pre)));
  }
  async function edUndo1(bk, b) {   // lock の中で。sid = いま直した分だけ / eid = 最初の文に
    const all = await edAll(), r = edOf(all, bk.id, bk.fn), eid = String(b.eid || '');
    if (eid.startsWith('lost|')) {   // もう本にない文（PC の記録）→ PC に 消してもらう
      r.q.push({ id: 'ed' + hex(12), u: await user(), drop: eid.slice(5), href: '', e: -1, t: Date.now() });
      await kvPut('eds', all); changed('edit');
      return { count: edCount(r) };
    }
    const q = r.q.find((x) => !x.drop && (b.sid ? x.sid === b.sid : edKeyOf(x) === eid)), p = !b.sid && r.pc.find((x) => !x.lost && edKeyOf(x) === eid);
    if (!q && !p) { const x = await pkUndo1(bk, b, all, r); if (x) return x; throw new Error('直した所が見つかりません'); }
    if (q && q.err) { r.q = r.q.filter((x) => x !== q); await kvPut('eds', all); return { count: edCount(r) }; }
    const html = b.sid ? q.undo_html : q && q.old_html, old = (q || p).old;
    return edSet(bk, (q || p).href, (q || p).e, null, '', (h, pre) => (html != null ? html : X().applyText(h, old, pre)));
  }
  async function edUndo(b) { const bk = await edBook(b); return lock(() => edUndo1(bk, b)); }
  async function edUndoAll(b) {
    const bk = await edBook(b);
    return lock(async () => {
      const r0 = (await edAll())[bk.id], l = edItems(r0).concat(pkItems(r0)); let n = 0;
      for (const x of l) { await edUndo1(bk, { eid: x.id }); n++; }
      return { n, count: edCount((await edAll())[bk.id]) };
    });
  }
  async function edList(b) {
    const bk = await edBook(b), sp = bk.spine || [];
    const r = (await edAll())[bk.id], items = edItems(r).concat(pkItems(r)).map((x) => Object.assign(x, { i: sp.indexOf(x.href) }));
    return { items: items.sort((x, y) => (y.lost - x.lost) || x.i - y.i || x.e - y.e) };
  }
  /* 上書きを EPUB から作り直す（EPUB が新しくなった・PC の直しが届いた）。lock の中で呼ぶ */
  async function edRebuild(id, r) {
    const list = r ? r.pc.filter((p) => !p.lost).map((p) => ({ href: p.href, e: p.e, was: [p.old], to: p.new }))
      .concat(r.q.filter((q) => !q.drop && !q.err).map((q) => ({ href: q.href, e: q.e, was: q.was.concat(q.old), to: q.text, q: true }))) : [];
    const over = {}, pl = r ? r.pp.concat(r.pq).filter((x) => x.href && !x.lost && !x.err) : [];
    if (list.length || pl.length || (r && r.pf.length)) {
      let zip; try { zip = await edFile(id); } catch { return; }   // まだ iPhone に入っていない本 → 入れたとき importEpub から
      for (const href of new Set(list.concat(pl).map((x) => x.href))) {
        const base = await ZipRead.text(zip, href).catch(() => null); if (base == null) continue;
        let src = base;
        for (const x of list) {
          if (x.href !== href) continue;
          try {
            let it = null; try { it = X().at(src, x.e); } catch { /* 段落が動いた */ }
            const get = (k) => X().toText(src.slice(k.s, k.e), k.tag === 'pre');
            let cur = it && get(it);
            if (cur === x.to) continue;
            if (!it || !x.was.includes(cur)) {   // 作り直された本: 同じ文が 1 つだけあれば そこ
              const c = X().scan(src).filter((k) => k.leaf && x.was.includes(get(k)));
              if (c.length !== 1 || X().squash(x.was[0]).length < 8) continue;
              it = c[0];
            }
            const out = src.slice(0, it.s) + X().applyText(src.slice(it.s, it.e), x.to, it.tag === 'pre') + src.slice(it.e);
            X().checkXml(out, src); src = out;
          } catch { /* この 1 か所は PC に まかせる */ }
        }
        if (pl.length) src = await pkApply(src, href, r, zip);
        if (src !== base) over[href] = src;
      }
      if (r.pf.length) await pkTidy(r, zip);
    }
    if (Object.keys(over).length) await kvPut('edov:' + id, over); else await MDB.del('kv', 'edov:' + id);
  }
  /* pc.json から: 直してよい人か・PC にある直し・済んだもの。→ {ch: 変わった, msgs} */
  async function edMerge(P) {
    const u = await user(), msgs = []; if (!u || !P || !('can_edit' in P)) return { ch: false, msgs };
    const okKey = 'edOk:' + u, fns = P.can_edit ? (P.shelf || []).map((e) => String((e && e.fn) || '').toLowerCase()).filter(Boolean) : [];
    return lock(async () => {
      let ch = false;
      if (JSON.stringify((await kvGet(okKey)) || []) !== JSON.stringify(fns)) { await kvPut(okKey, fns); ch = true; }
      if (!P.can_edit) return { ch, msgs };
      const all = await edAll(), done = new Map((P.ed_done || []).map((x) => [x.id, x])), inc = {};
      for (const [fn, l] of Object.entries(P.edits || {})) inc[await idOfFn(fn)] = [fn, l, []];
      for (const [fn, l] of Object.entries(P.pics || {})) { const i = await idOfFn(fn); inc[i] = [fn, (inc[i] || [])[1] || [], l]; }
      let save = false;
      for (const id of new Set([...Object.keys(all), ...Object.keys(inc)])) {
        const r = edOf(all, id, inc[id] && inc[id][0]), before = JSON.stringify([r.pc, r.q, r.pp, r.pq]);
        r.pc = (inc[id] && inc[id][1]) || []; r.pp = (inc[id] && inc[id][2]) || [];
        r.q = r.q.filter((q) => {
          const d = done.get(q.id); if (!d || q.err) return true;
          if (d.err) { q.err = String(d.err); msgs.push(['✏️ ⚠️ 「' + q.text.slice(0, 20) + '…」 ' + (self.TB_I18N ? TB_I18N.t(q.err) : q.err), true]); return true; }
          if (d.newer) msgs.push([L('✏️ PC で 後から直した文を 残しました', '✏️ Kept the newer edit made on the PC'), false]);
          return false;
        });
        r.pq = r.pq.filter((q) => {
          const d = done.get(q.id); if (!d || q.err) return true;
          if (d.err && !q.drop) { q.err = String(d.err); msgs.push(['🖼️ ⚠️ ' + (self.TB_I18N ? TB_I18N.t(q.err) : q.err), true]); return true; }
          if (d.newer) msgs.push([L('🖼️ PC で 後から直した絵を 残しました', '🖼️ Kept the newer picture change made on the PC'), false]);
          return false;
        });
        if (JSON.stringify([r.pc, r.q, r.pp, r.pq]) === before) continue;
        save = ch = true;
        await edRebuild(id, r);
        if (![r.pc, r.q, r.pp, r.pq, r.pf].some((l) => l.length)) delete all[id];
      }
      if (save) await kvPut('eds', all);
      return { ch, msgs };
    });
  }
  async function edPayload() {   // mobile.json の edits（送った印をつける → このあと直したら 新しい id になる）
    const u = await user();
    return lock(async () => {
      const all = await edAll(), out = [];
      for (const r of Object.values(all)) for (const q of r.q) {
        if (q.u !== u || q.err) continue;
        q.sent = true;
        out.push(q.drop ? { id: q.id, fn: r.fn, drop: q.drop, t: q.t } : { id: q.id, fn: r.fn, href: q.href, e: q.e, old: q.old, was: q.was, text: q.text, t: q.t });
      }
      if (out.length) await kvPut('eds', all);
      return out;
    });
  }
  /* ---------- 🖼️ 絵を直す（大きさ・消す・足す） ----------
     文と同じ考え方: 章の本文（edov）に入れて見せる + 送る分を覚える。1 枚 = 今の状態だけ（st）を送る。
     eds[本] の pp = PC にある絵の直し（pc.json の pics）、pq = まだ PC に入っていない分、pf = iPhone にしまってある 足した絵の id
       pq の 1 件 = {id, u, href, src, j, name, crc, old: もとの style, st: 今の大きさ, e, t, sid, undo, sent, ever, err} + 足した絵は {add, pid, ext, at, size, near, len, up: Drive に置いた}
                    / {id, u, drop: 消す記録, pid, ext, t}
     足した絵の中身 = kv edpic:<pid>（sw.js が 本の中のファイルとして返す）→ 同期で Drive の Biblio-sync/<名前>/pics/ → PC が 本に入れる → 新しい EPUB に入ったら消す。 */
  const PIC_NAME = /(?:^|\/)bb-pics\/(p[0-9a-f]{10})\.\w+$/;
  const pkKey = (x) => 'pic|' + x.href + '|' + x.src + '|' + x.j, pkAt = (a, b) => a.href === b.href && a.src === b.src && a.j === b.j;
  const pkId = (x) => x.pid || (x.add ? x.id : '');            // 足した絵の id（PC の記録は id が そのまま）
  const pkNow = (r, x) => [r.pq.find((q) => !q.drop && !q.err && pkAt(q, x)), r.pp.find((p) => !p.lost && pkAt(p, x))];
  const qu = (s) => s.split('/').map((x) => encodeURIComponent(x).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())).join('/');
  function relTo(dir, path) { const a = dir ? dir.split('/') : [], b = path.split('/'); let n = 0; while (n < a.length && n < b.length - 1 && a[n] === b[n]) n++; return '../'.repeat(a.length - n) + b.slice(n).join('/'); }
  async function edPic(name) {   // 足した絵（まだ EPUB に入っていないもの）→ Blob / null
    const m = PIC_NAME.exec(name), f = m && (await MDB.get('kv', 'edpic:' + m[1]));
    return f ? new Blob([f.buf], { type: f.type }) : null;
  }
  function pkItems(r) {   // 一覧に出す 絵の直し（文の edItems と同じ役目）
    const m = new Map(), row = (x, id) => ({ id, href: x.href, e: x.e || 0, src: x.src, j: x.j, name: x.name, w: (x.st || {}).w, pic: x.add || x.pid ? 'add' : (x.st || {}).hide ? 'hide' : 'size', lost: !!(x.lost || x.err), st: x.st || {} });
    for (const p of (r && r.pp) || []) { const id = p.lost ? 'plost|' + p.id : p.add ? p.id : pkKey(p); m.set(id, row(p, id)); }
    for (const q of (r && r.pq) || []) { if (q.drop) { m.delete('plost|' + q.drop); m.delete(q.drop); } else { const id = q.pid || pkKey(q); m.set(id, row(q, id)); } }
    return [...m.values()].filter((x) => x.lost || (x.pic === 'add' ? !x.st.hide : Object.keys(x.st).length));
  }
  const edCount = (r) => edItems(r).length + pkItems(r).length;
  const pkRes = (r, x, style) => ({ href: x.href, pic: { src: x.src, j: x.j, style, hide: !!x.st.hide }, count: edCount(r) });
  const sameSt = (a, b) => ['w', 'm', 'px', 'hide'].every((k) => (a || {})[k] === (b || {})[k]);
  /* 1 枚の絵の状態を変える。make(今の st, 記録) → 新しい st。lock の中で */
  async function pkSet(bk, at, sid, make) {
    const all = await edAll(), r = edOf(all, bk.id, bk.fn), src = await edChapter(bk.id, at.href), p = X().findPic(src, at.src, at.j);
    if (!p) throw new Error('本文が変わっています。章を開き直してください');
    let [q, pc] = pkNow(r, at);
    r.pq = r.pq.filter((x) => !(x.err && !x.add && !x.drop && pkAt(x, at)));
    if (!q) {
      const full = pjoin(dirname(at.href), decodeU(at.src.split('#')[0]));
      q = { u: await user(), href: at.href, src: at.src, j: at.j, name: full, old: pc ? (pc.old == null ? null : pc.old) : X().getStyle(src.slice(p.s, p.e)), st: pc ? pc.st || {} : {}, e: pc ? pc.e : X().near(src, p.s).e, sent: false };
      if (pc && pc.add) q.pid = pc.id;
      else { const z = (await edFile(bk.id)).entries.get(full); q.crc = pc && pc.crc != null ? pc.crc : z ? z.crc : null; }
      r.pq.push(q);
    }
    const st = make(q.st, q);
    if (!sid || q.sid !== sid) { q.sid = sid || ''; q.undo = q.st; }
    Object.assign(q, { id: 'ed' + hex(12), st, t: Date.now(), ever: q.ever || q.sent, sent: false });
    if (!q.ever && !q.add && sameSt(st, pc && pc.st)) r.pq = r.pq.filter((x) => x !== q);   // 送る前に 元に戻した → なかったことに
    const style = X().picStyle(q.old, st), out = X().restyle(src, at.src, at.j, style, r.q.filter((x) => x.href === at.href && !x.drop && !x.err));
    X().checkXml(out, src);
    await edPutOver(bk.id, at.href, out); await kvPut('eds', all); changed('edit');
    return pkRes(r, q, style);
  }
  async function pkSave(b) {
    const bk = await edBook(b), at = { href: String(b.href), src: String(b.src), j: +b.j || 0 }, st = X().picState(b.st || {});
    return lock(() => pkSet(bk, at, String(b.sid || '').slice(0, 40), (now) => (st.hide && Object.keys(st).length === 1 ? Object.assign({}, now, st) : st)));   // 消す → 大きさは覚えておく
  }
  async function pkAdd(b) {
    const bk = await edBook(b), bin = atob(String(b.data || '')), buf = new Uint8Array(bin.length), href = String(b.href), w = Math.round(+b.w), h = Math.round(+b.h);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    if (buf.length > 20 * 1048576) throw new Error('絵が大きすぎます（20 MB まで）');
    const ext = X().picKind(buf);
    if (!(w > 0 && h > 0 && w < 30000 && h < 30000)) throw new Error('この絵は 読めませんでした');
    return lock(async () => {
      const all = await edAll(), r = edOf(all, bk.id, bk.fn), src = await edChapter(bk.id, href), at = {};
      for (const k of ['e', 'src', 'j', 'after']) if (k in (b.at || {})) at[k] = b.at[k];
      const pos = X().place(src, at), near = X().near(src, pos), pid = 'p' + hex(10), zip = await edFile(bk.id);
      const opf = dirname(byTag(parseXml(await ZipRead.text(zip, 'META-INF/container.xml')), 'rootfile')[0].getAttribute('full-path'));
      const name = (opf ? opf + '/' : '') + 'bb-pics/' + pid + '.' + ext, st = X().picState(b.st || {});
      const q = { id: 'ed' + hex(12), u: await user(), add: true, pid, ext, href, src: qu(relTo(dirname(href), name)), j: 0, name, old: 'width:100%;height:auto', st, at, near, e: near.e, size: [w, h], len: buf.length, t: Date.now(), sid: String(b.sid || '').slice(0, 40), undo: null, sent: false };
      const fig = X().picHtml(pid, q.src, w, h, X().picStyle(q.old, st)), out = src.slice(0, pos) + fig + src.slice(pos);
      X().checkXml(out, src);
      await kvPut('edpic:' + pid, { id: bk.id, type: X().PIC_EXT[ext], buf: buf.buffer });
      r.pq.push(q); r.pf = r.pf.concat(pid);
      await edPutOver(bk.id, href, out); await kvPut('eds', all); changed('edit');
      return { href, html: fig, id: pid, src: q.src, count: edCount(r) };
    });
  }
  async function pkRemove(bk, all, r, pid) {   // 足した絵を なかったことに。lock の中で
    const q = r.pq.find((x) => !x.drop && x.pid === pid), x = q || r.pp.find((p) => p.id === pid), src = await edChapter(bk.id, x.href), out = X().picGone(src, pid);
    r.pq = r.pq.filter((y) => y !== q);
    if (!q || !q.add || q.ever || q.sent || q.up) r.pq.push({ id: 'ed' + hex(12), u: await user(), drop: pid, pid, ext: x.name.split('.').pop(), href: x.href, t: Date.now() });
    else { r.pf = r.pf.filter((y) => y !== pid); await MDB.del('kv', 'edpic:' + pid); }
    await edPutOver(bk.id, x.href, out); await kvPut('eds', all); changed('edit');
    return { href: x.href, pic: { id: pid, src: x.src, j: 0, gone: true }, count: edCount(r) };
  }
  async function pkUndo1(bk, b, all, r) {   // → 答え / null（絵の直しではない）
    const eid = String(b.eid || '');
    if (eid.startsWith('plost|')) {
      r.pq.push({ id: 'ed' + hex(12), u: await user(), drop: eid.slice(6), href: '', t: Date.now() });
      await kvPut('eds', all); changed('edit'); return { count: edCount(r) };
    }
    const hit = (x) => !x.drop && (b.sid ? x.sid === b.sid : (pkId(x) || pkKey(x)) === eid), q = r.pq.find(hit), p = !b.sid && r.pp.find((x) => !x.lost && hit(x)), x = q || p;
    if (!x) return null;
    if (q && q.err) { r.pq = r.pq.filter((y) => y !== q); await kvPut('eds', all); return { count: edCount(r) }; }
    if (pkId(x) && (b.sid ? x.add && x.undo == null : true)) return pkRemove(bk, all, r, pkId(x));
    return pkSet(bk, x, '', () => (b.sid ? q.undo || {} : {}));
  }
  /* 章の本文に 絵の直しを入れる（何度やっても同じ結果）。zip = iPhone にある EPUB */
  async function pkApply(src, href, r, zip) {
    const gone = new Set(r.pq.filter((q) => q.drop).map((q) => q.drop)), live = r.pq.filter((q) => !q.drop && !q.err);
    const list = r.pp.filter((p) => !p.lost && !gone.has(p.id) && !live.some((q) => (pkId(q) ? pkId(q) === p.id : pkAt(q, p)))).map((p) => p)
      .concat(live.map((q) => { const p = pkId(q) && r.pp.find((y) => y.id === pkId(q)); return p ? Object.assign({}, p, { st: q.st }) : q; }));
    for (const id of gone) if (/^p[0-9a-f]{10}$/.test(id)) src = X().picGone(src, id);
    for (const x of list) {
      if (x.href !== href) continue;
      try {
        const id = x.add ? pkId(x) : '', style = X().picStyle(x.old, x.st);
        if (id && !src.includes(`data-bb="${id}"`)) {
          if (!zip.entries.has(x.name) && !(await MDB.get('kv', 'edpic:' + id))) continue;   // 絵が まだない（PC で足した分）→ 新しい EPUB で
          const pos = X().place(src, x.at || {}), n = X().near(src, pos), w = x.near || x;
          if ((w.prev || w.next) && !(w.prev && w.prev === n.prev) && !(w.next && w.next === n.next)) continue;   // 作り直された本 → PC にまかせる
          src = src.slice(0, pos) + X().picHtml(id, x.src, x.size[0], x.size[1], style) + src.slice(pos);
        } else {
          const z = zip.entries.get(x.name);
          if (!id && x.crc != null && z && z.crc !== x.crc) continue;
          src = X().restyle(src, x.src, x.j, style, r.q.filter((y) => y.href === href && !y.drop && !y.err));
        }
      } catch { /* この 1 枚は PC に まかせる */ }
    }
    return src;
  }
  async function pkTidy(r, zip) {   // 新しい EPUB に入った・なくなった 足した絵 → しまってあった中身を消す
    const keep = [];
    for (const pid of r.pf) {
      if (r.pq.some((q) => !q.drop && q.pid === pid && q.add) || (r.pp.some((p) => p.id === pid) && !zip.entries.has((r.pp.find((p) => p.id === pid)).name))) keep.push(pid);
      else await MDB.del('kv', 'edpic:' + pid);
    }
    r.pf = keep;
  }
  async function picFiles() {   // Drive に置く 足した絵 [{pid, name, type, buf}]
    const u = await user(), out = [];
    for (const r of Object.values(await edAll())) for (const q of r.pq || []) {
      if (!q.add || q.up || q.err || q.u !== u) continue;
      const f = await MDB.get('kv', 'edpic:' + q.pid); if (f) out.push({ pid: q.pid, name: q.pid + '.' + q.ext, type: f.type, buf: f.buf });
    }
    return out;
  }
  const picUp = (pid) => lock(async () => {   // Drive に置いた
    const all = await edAll(); for (const r of Object.values(all)) for (const q of r.pq || []) if (q.add && q.pid === pid) q.up = true;
    await kvPut('eds', all);
  });
  async function picPayload() {   // mobile.json の pics
    const u = await user();
    return lock(async () => {
      const all = await edAll(), out = [];
      for (const r of Object.values(all)) for (const q of r.pq || []) {
        if (q.u !== u || q.err || (q.add && !q.up)) continue;
        q.sent = true;
        const o = { id: q.id, fn: r.fn, t: q.t };
        for (const k of ['drop', 'pid', 'ext', 'add', 'href', 'src', 'j', 'crc', 'st', 'at', 'near', 'size', 'len']) if (q[k] != null) o[k] = q[k];
        out.push(o);
      }
      if (out.length) await kvPut('eds', all);
      return out;
    });
  }
  async function shelfTrash(b) {
    const ids = Array.isArray(b.ids) ? b.ids.map(String) : [String(b.id || '')];   // ☑️ まとめて削除 = ids
    let last = '', n = 0;
    for (const id of ids) {
      const bk = await MDB.get('books', id);
      if (!bk) { if (ids.length === 1) throw new Error('本が見つかりません（移動・削除された可能性があります）'); continue; }
      await MDB.del('files', id); swDrop(id);
      if (bk.cloud) { bk.local = false; await MDB.put('books', bk); }      // Drive の本: iPhone の中のファイルだけ消す（☁️ に戻る・Drive と PC はそのまま）
      else await MDB.del('books', id);
      last = bk.path; n++;
    }
    return Object.assign(await library(), { deleted: last, n, errors: [] });
  }

  /* ---------- 📖 読んだ位置（reading.json と同じ形） ---------- */
  const RD_READ_MAX = 30;
  async function readLoad() {
    const d = (await kvGet(await uk('reading'))) || {};
    return { recent: (d.recent || []).filter((r) => r && typeof r.k === 'string'), pos: d.pos && typeof d.pos === 'object' ? d.pos : {} };
  }
  function readingSave(b, quiet) {
    if (!Array.isArray(b.items)) throw new Error('items がありません');
    return lock(async () => {
      const d = await readLoad(), by = new Map(d.recent.map((r) => [r.k, r]));
      for (const it of b.items.slice(0, 200)) {
        if (!it || typeof it !== 'object') continue;
        const k = String(it.k || '').slice(0, 200); if (!k) continue;
        const t = +it.t || 0, pct = Math.max(0, Math.min(1, +it.pct || 0));
        const old = by.get(k);
        if (old && (+old.t || 0) > t) continue;
        by.set(k, { k, title: String(it.title || '').slice(0, 300), pct, t });
        if (it.pos && typeof it.pos === 'object') { const p = {}; for (const x of ['i', 'y', 'page']) if (typeof it.pos[x] === 'number') p[x] = it.pos[x]; d.pos[k] = p; }
      }
      d.recent = [...by.values()].sort((a, b2) => (+b2.t || 0) - (+a.t || 0)).slice(0, RD_READ_MAX);
      const keep = new Set(d.recent.map((r) => r.k));
      for (const k of Object.keys(d.pos)) if (!keep.has(k)) delete d.pos[k];
      await kvPut(await uk('reading'), d);
      if (!quiet) changed('reading');
      return d;
    });
  }

  /* ---------- 🔖 しおり・🗂️ 分類（reader_bookmarks.json と同じ形） ---------- */
  const BM_FIELDS = { k: ['s', 200], title: ['s', 300], path: ['s', 1000], ch: ['s', 300], snip: ['s', 20000], vi: ['s', 20000], a: ['s', 120], note: ['s', 2000], color: ['s', 20], cat: ['s', 40],
    i: ['i'], n: ['i'], span: ['i'], page: ['i'], y: ['f'], pct: ['f'], from: ['s', 40], src: ['s', 40], got: ['f'], like: ['i'] };   // like = ♥ に入れた時刻（秒）、0 = 外した
  function bmClean(src) {
    const out = {};
    for (const [k, [typ, mx]] of Object.entries(BM_FIELDS)) {
      if (!(k in src) || src[k] == null) continue;
      let v;
      if (typ === 's') v = String(src[k]).trim().slice(0, mx);
      else {
        v = Number(src[k]); if (!Number.isFinite(v)) continue;
        if (typ === 'i') v = Math.trunc(v);
        else if (k !== 'got') v = Math.round(Math.min(1, Math.max(0, v)) * 10000) / 10000;
        if (k === 'span') v = Math.max(0, Math.min(500, v));
      }
      out[k] = v;
    }
    return out;
  }
  async function bmLoad() {
    const d = (await kvGet(await uk('bm'))) || {};
    return { items: Array.isArray(d.items) ? d.items : [], cats: Array.isArray(d.cats) ? d.cats : [] };
  }
  const bmWrite = async (d) => kvPut(await uk('bm'), d);
  /* 同期用の印（どれを PC へ送るか）— mobile.js が読む */
  async function syncMark(fn) { const key = await uk('sync'); const s = (await kvGet(key)) || {}; s.dirty = s.dirty || {}; s.dels = s.dels || []; s.seen = s.seen || []; fn(s); await kvPut(key, s); }
  const bookmarks = () => lock(bmLoad);
  function bookmarkSave(b) {
    const src = b.item || {}, cl = bmClean(src);
    return lock(async () => {
      const d = await bmLoad();
      if (cl.cat && !d.cats.some((c) => c.id === cl.cat)) cl.cat = '';
      const bid = String(src.id || '');
      if (!bid && Array.isArray(b.ids)) {   // まとめて同じ値に（例: 未分類 → 新しい分類へ移す）
        const want = new Set(b.ids.slice(0, 2000).map(String)), hit = [];
        for (const x of d.items) if (want.has(x.id)) { Object.assign(x, cl); x.edited = now(); hit.push(x.id); }
        await bmWrite(d);
        await syncMark((s) => { for (const id of hit) s.dirty[id] = Date.now(); });
        changed('bm');
        return { n: hit.length, items: d.items, cats: d.cats };
      }
      let it;
      if (bid) {
        it = d.items.find((x) => x.id === bid);
        if (!it) throw new Error('しおりが見つかりません');
        Object.assign(it, cl); if (!b.keep) it.edited = now();   // keep = 自動で足しただけ（並び順を変えない）
      } else {
        if (!cl.k) throw new Error('本が指定されていません');
        it = Object.assign(cl, { id: 'bm' + hex(10), t: now() });
        d.items.push(it); d.items = d.items.slice(-2000);
      }
      await bmWrite(d);
      await syncMark((s) => { s.dirty[it.id] = Date.now(); });
      changed('bm');
      return { item: it, items: d.items, cats: d.cats };
    });
  }
  function bookmarkDelete(b) {
    const want = new Set(Array.isArray(b.ids) ? b.ids.map(String) : [String(b.id || '')]);   // ☑️ まとめて削除 = ids
    return lock(async () => {
      const d = await bmLoad(), gone = d.items.filter((x) => want.has(x.id));
      if (!gone.length) throw new Error('しおりが見つかりません');
      d.items = d.items.filter((x) => !want.has(x.id));
      await bmWrite(d);
      await syncMark((s) => { for (const { id: bid } of gone) { delete s.dirty[bid]; if (s.seen.includes(bid)) s.dels.push({ id: bid, t: Date.now() }); } });
      changed('bm');
      return { deleted: gone[0], n: gone.length, items: d.items, cats: d.cats };
    });
  }
  function bookmarkCats(b) {
    if (!Array.isArray(b.cats)) throw new Error('分類の一覧が不正です');
    return lock(async () => {
      const d = await bmLoad(), old = new Set(d.cats.map((c) => c.id)), seen = new Set(), cats = [];
      for (const c of b.cats.slice(0, 100)) {
        if (!c || typeof c !== 'object') continue;
        const name = clean(c.name).slice(0, 40); if (!name) continue;
        let cid = String(c.id || '');
        if (!old.has(cid) || seen.has(cid)) cid = 'c' + hex(8);
        seen.add(cid);
        const cat = { id: cid, name, icon: [...(String(c.icon || '').trim() || '🏷️')].slice(0, 8).join('') };
        if (String(c.k || '').trim()) cat.k = String(c.k).trim().slice(0, 200);
        cats.push(cat);
      }
      const ids = new Set(cats.map((c) => c.id));
      const touched = [];
      for (const it of d.items) if (it.cat && !ids.has(it.cat)) { it.cat = ''; it.edited = now(); touched.push(it.id); }
      d.cats = cats;
      await bmWrite(d);
      await syncMark((s) => { s.catsT = Date.now(); for (const id of touched) s.dirty[id] = Date.now(); });
      changed('bm');
      return { cats, items: d.items };
    });
  }

  /* ---------- 📤 しおりを送る ----------
     ① 📧 Gmail の相手（ほかの iPhone・自分と別の Google アカウント）: しおりの JSON を自分の Drive に作り、相手の Gmail に「閲覧者」で共有。
        相手の iPhone は「共有アイテム」から見つけて 📥 に出す（mobile.js の shareSync）。送るのは ☁️ 同期のとき（kv 'mailq:<名前>'）
     ② PC の Biblio のユーザー（同じ Google ドライブ）: mobile.json の outbox → PC が Users/<相手>/inbox へ */
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const myMail = async () => { try { return (localStorage.getItem('ghint:' + (await user())) || '').toLowerCase(); } catch { return ''; } };
  async function contactSave(b) {
    const email = String(b.email || '').trim().toLowerCase();
    if (!EMAIL.test(email)) throw new Error(L('メールアドレスが正しくありません', 'That email address is not valid'));
    if (!b.del && email === (await myMail())) throw new Error(L('自分のアドレスです', 'That is your own address'));
    return lock(async () => {
      const key = await uk('contacts');
      let cs = (await kvGet(key)) || [];
      if (b.del) cs = cs.filter((c) => c.email !== email);
      else {
        const name = clean(b.name).slice(0, 40), old = cs.find((c) => c.email === email);
        if (old) { if (name) old.name = name; } else cs.push({ email, name: name || email.split('@')[0] });
      }
      await kvPut(key, cs.slice(-200));
      changed('contacts');
      return { ok: true };
    });
  }
  /* この iPhone のほかのユーザー（例: Nonki）が自分の Google でログインしていれば、その Gmail を同じ名前で 📧 相手に自動で入れる
     → PC のユーザー Nonki に送ると、Nonki の iPhone にも届く（mobile.json の contacts で PC にも伝わる）。lock の中で呼ぶ */
  async function autoLink() {
    const key = await uk('contacts'), cs = (await kvGet(key)) || [], me = await user(), mine = await myMail();
    let add = 0;
    for (const n of (await kvGet('users')) || []) {
      if (n === me) continue;
      let em = ''; try { em = (localStorage.getItem('ghint:' + n) || '').toLowerCase(); } catch {}
      if (!EMAIL.test(em) || em === mine || cs.some((c) => c.email === em)) continue;
      cs.push({ email: em, name: n }); add++;
    }
    if (add) { await kvPut(key, cs.slice(-200)); changed('contacts'); }
    return cs;
  }
  async function shareTargets(k) {
    const info = (await kvGet(await uk('share'))) || {}, cs = await lock(autoLink);
    const fn = ((await kvGet('fnof')) || {})[String(k).slice(5)] || '';
    const can = (info.can || {})[fn];
    const users = (Array.isArray(info.users) ? info.users : []).map((u) => { const why = can ? can[u.name] : ''; return { name: u.name, icon: u.icon || '', ok: !why, why: why || '' }; });
    const same = (a, b) => clean(a).toLowerCase() === clean(b).toLowerCase();
    let pcOnly = 0;
    if (fn) for (const u of users) {   // 同じ名前の 📧 相手 → その人の iPhone にも
      const em = cs.filter((c) => same(c.name, u.name)).map((c) => c.email);
      if (em.length) u.sub = '📱 + ' + em.join(', ');
      else { u.sub = L('💻 PC だけ（iPhone には届きません）', '💻 PC only (won’t reach their iPhone)'); pcOnly++; }
    }
    for (const c of cs) users.push({ id: 'mail:' + c.email, name: c.name || c.email, sub: c.email, icon: '📧', ok: !!fn, why: fn ? '' : L('この本は送れません', 'This book cannot be sent'), rm: true });
    return { users, addable: true,
      note: users.length ? (pcOnly ? L('📱 iPhone にも届けるには、その人の Gmail を同じ名前で下に追加してください', '📱 To reach their iPhone too, add their Gmail below under the same name') : '') : L('📧 相手の Gmail（Biblio の ☁️ でログインしているアドレス）を下に入れてください', '📧 Add the other person’s Gmail (the address they use for ☁️ in Biblio) below') };
  }
  function shareSend(b) {
    const k = String(b.k || ''), ids = new Set((b.ids || []).map(String));
    const to = [...new Set((b.to || []).map((x) => clean(x)).filter(Boolean))].slice(0, 50);
    return lock(async () => {
      const d = await bmLoad(), items = d.items.filter((m) => m.k === k && ids.has(m.id));
      if (!items.length) throw new Error('送るしおりを選んでください');
      if (!to.length) throw new Error('送る相手を選んでください');
      const fn = ((await kvGet('fnof')) || {})[k.slice(5)] || items.map((m) => m.fn).find(Boolean) || '';
      if (!fn) throw new Error('本が見つかりません（移動・削除された可能性があります）');
      const used = new Set(items.map((m) => m.cat)), me = await user();
      const title = items[items.length - 1].title || '', msg = String(b.msg || '').trim().slice(0, 500);
      const its = items.map((m) => { const o = Object.assign(bmClean(m), { id: m.id }); delete o.like; return o; })   // ♥ は自分だけ, cats = d.cats.filter((c) => used.has(c.id)).map((c) => ({ id: c.id, name: c.name, icon: c.icon }));
      const cs = await autoLink();
      const mails = to.filter((x) => x.startsWith('mail:')).map((x) => x.slice(5).toLowerCase()).filter((e) => cs.some((c) => c.email === e));
      const pcTo = to.filter((x) => !x.startsWith('mail:'));
      for (const n of pcTo) for (const c of cs) if (clean(c.name).toLowerCase() === n.toLowerCase() && !mails.includes(c.email)) mails.push(c.email);   // PC のユーザーと同じ名前の 📧 相手 → その人の iPhone にも
      if (!mails.length && !pcTo.length) throw new Error('送る相手を選んでください');
      if (mails.length) {
        const key = await uk('mailq'), q = (await kvGet(key)) || [];
        q.push({ id: 'ob' + hex(12), to: mails, data: { v: 1, app: 'biblio', kind: 'bookmarks', from: me, t: now(), title, msg, fn, items: its, cats } });
        await kvPut(key, q.slice(-50));
      }
      if (pcTo.length) {
        const key = await uk('outbox'), ob = (await kvGet(key)) || [];
        ob.push({ id: 'ob' + hex(12), fn, title, to: pcTo, msg, t: Date.now(), items: its, cats });
        await kvPut(key, ob.slice(-50));
      }
      changed('share');
      const lc = new Set(pcTo.map((n) => n.toLowerCase()));
      return { sent: pcTo.concat(mails.map((e) => (cs.find((c) => c.email === e) || {}).name || e).filter((n) => !lc.has(n.toLowerCase()))), count: items.length, queued: 'drive' };
    });
  }
  /* 📥 届いたしおり（mobile.js が「共有アイテム」から kv 'inbox:<名前>' に入れる） */
  async function inboxLoad() { return (await kvGet(await uk('inbox'))) || []; }
  async function shareDone(fid) {
    const key = await uk('shDone'), dn = (await kvGet(key)) || [];
    if (!dn.includes(fid)) { dn.push(fid); await kvPut(key, dn.slice(-1000)); }
  }
  async function shareInbox() {
    const out = [];
    for (const x of (await inboxLoad()).slice().sort((a, b) => (b.t || 0) - (a.t || 0))) {
      const bid = await idOfFn(x.fn || ''), has = x.fn && (await MDB.get('books', bid));
      out.push({ id: x.id, from: x.from || x.email || '', icon: '📧', t: x.t || 0, title: x.title || '', msg: x.msg || '', n: (x.items || []).length,
        k: has ? 'book:' + bid : '', ok: !!has, why: has ? '' : L('本棚にこの本がありません', 'This book is not on your shelf') });
    }
    return { items: out };
  }
  function shareAccept(b) {   // server.py の api_rd_share_accept と同じ（送った人の分類 → 自分の分類、同じしおりは上書き）
    const sid = String(b.id || '');
    return lock(async () => {
      const ib = await inboxLoad(), s = ib.find((x) => x.id === sid);
      if (!s) throw new Error('届いたしおりが見つかりません（もう受け取った可能性があります）');
      const bid = await idOfFn(s.fn || '');
      if (!s.fn || !(await MDB.get('books', bid))) throw new Error(L('本棚にこの本がありません', 'This book is not on your shelf'));
      const k = 'book:' + bid, sender = String(s.from || s.email || '').slice(0, 40), t = now();
      const d = await bmLoad(), cmap = {};
      let added = 0, updated = 0, kept = 0, newCat = false;
      for (const c of s.cats || []) {
        const name = clean(c && c.name).slice(0, 40); if (!name) continue;
        let hit = d.cats.find((x) => x.name === name && (!x.k || x.k === k));
        if (!hit) { hit = { id: 'c' + hex(8), name, icon: [...(String(c.icon || '').trim() || '🏷️')].slice(0, 8).join(''), k }; d.cats.push(hit); newCat = true; }
        cmap[String(c.id || '')] = hit.id;
      }
      const touched = [];
      for (const raw of s.items || []) {
        if (!raw || typeof raw !== 'object') continue;
        const it = Object.assign(bmClean(raw), { k, cat: cmap[String(raw.cat || '')] || '', from: sender, src: String(raw.id || '').slice(0, 40), got: t });
        delete it.like;   // ♥ は送った人のもの（前に受け取って ♥ にしたものは そのまま）
        delete it.path;
        const old = d.items.find((x) => x.k === k && x.from === sender && x.src === it.src);
        if (old) {
          if ((old.edited || 0) > (old.got || 0)) { kept++; continue; }
          Object.assign(old, it); touched.push(old.id); updated++;
        } else {
          const n = Object.assign(it, { id: 'bm' + hex(10), t }); d.items.push(n); touched.push(n.id); added++;
        }
      }
      d.items = d.items.slice(-2000);
      await bmWrite(d);
      await syncMark((st) => { for (const id of touched) st.dirty[id] = Date.now(); if (newCat) st.catsT = Date.now(); });
      await kvPut(await uk('inbox'), ib.filter((x) => x.id !== sid));
      await shareDone(s.fid);
      changed('bm');
      return { k, added, updated, kept, items: d.items, cats: d.cats };
    });
  }
  function shareDecline(b) {
    const sid = String(b.id || '');
    return lock(async () => {
      const ib = await inboxLoad(), s = ib.find((x) => x.id === sid);
      if (!s) throw new Error('届いたしおりが見つかりません（もう受け取った可能性があります）');
      await kvPut(await uk('inbox'), ib.filter((x) => x.id !== sid));
      await shareDone(s.fid);
      return shareInbox();
    });
  }

  /* ---------- 📗 しおり → EPUB（server.py の api_rd_bookmark_export と同じ） ---------- */
  const BLOCK_SEL = 'h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,figcaption,dt,dd,img';
  async function epubBlocks(zip, spine, i) {
    const name = spine[i], txt = await ZipRead.text(zip, name);
    let doc = new DOMParser().parseFromString(txt, 'application/xhtml+xml');
    if (doc.getElementsByTagName('parsererror').length) doc = new DOMParser().parseFromString(txt, 'text/html');
    const body = doc.querySelector('body') || doc.documentElement;
    return [...body.querySelectorAll(BLOCK_SEL)].map((el) => {
      const tag = el.localName.toLowerCase();
      if (tag === 'img') { const src = el.getAttribute('src') || ''; return { kind: 'img', text: '', src: src ? pjoin(dirname(name), decodeU(src)) : '' }; }
      return { kind: /^h\d$/.test(tag) ? 'h' : tag, text: clean(el.textContent) };
    });
  }
  function bmFind(m, blocks) {
    const n = m.n, a = m.a || '';
    if (Number.isInteger(n) && n >= 0 && n < blocks.length && (!a || blocks[n].text.startsWith(a))) return n;
    if (a) { const k = blocks.findIndex((b) => b.text.startsWith(a)); return k >= 0 ? k : null; }
    return null;
  }
  function bmPick(blocks, n, ctx, span) {
    const out = [blocks[n]].concat(blocks.slice(n + 1, n + 1 + span).filter((b) => b.text || b.kind === 'img'));
    const nmain = out.length; let k = n + 1 + span;
    while (out.length < nmain + ctx && k < blocks.length) {
      const b = blocks[k];
      if (b.kind === 'h') break;
      if ((b.text || b.kind === 'img') && !(b.text && out[out.length - 1].text.includes(b.text))) out.push(b);
      k++;
    }
    return [out, nmain];
  }
  async function bookmarkExport(body) {
    if (!self.JSZip) throw new Error('JSZip が読み込まれていません');
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#x27;' }[c]));
    const ctx = Math.max(0, Math.min(10, parseInt(body.ctx, 10) || 0));
    const group = body.group === 'cat' ? 'cat' : 'book', inner = body.sub === 'ch' ? 'ch' : 'cat';
    const en = ((await settings()).ui_lang || (EN() ? 'en' : 'ja')) === 'en';
    const T = (ja, e) => (en ? e : ja);
    const { items: items0, cats } = await bookmarks(), nm = (await titles()).names;   // 🔤 本棚で直した書名・著者
    const nmOf = (k) => { const n = k.startsWith('book:') && nm[k.slice(5)]; return n && n.o ? n : null; };
    const items = items0.map((m) => (nmOf(m.k) ? { ...m, title: nmApply(nmOf(m.k), m.title || '') } : m));
    const posk = (x) => [x.page || 0, x.i || 0, x.pct || 0, x.n || 0];
    const cmp = (a, b) => { for (let q = 0; q < a.length; q++) if (a[q] !== b[q]) return a[q] < b[q] ? -1 : 1; return 0; };
    const ymd = (d, sep) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join(sep);
    const chapters = [];   // [題, 短い題, しおり, 複数の本?]
    if (group === 'cat') {
      const want = Array.isArray(body.cats) ? new Set(body.cats) : null, catIds = new Set(cats.map((c) => c.id));
      const groups = cats.map((c) => [c.id, `${c.icon} ${c.name}`, c.name]).concat([['', T('📂 未分類', '📂 Uncategorized'), T('未分類', 'Uncategorized')]]);
      for (const [cid, label, name] of groups) {
        if (want && !want.has(cid)) continue;
        const ms = items.filter((m) => (catIds.has(m.cat) ? m.cat : '') === cid);
        if (!ms.length) continue;
        const first = new Map();
        for (const m of ms.slice().sort((a, b) => (a.t || 0) - (b.t || 0))) if (!first.has(m.k)) first.set(m.k, first.size);
        ms.sort((a, b) => cmp([first.get(a.k)].concat(posk(a)), [first.get(b.k)].concat(posk(b))));
        chapters.push([label, name, ms, first.size > 1]);
      }
    } else {
      const keys = Array.isArray(body.keys) && body.keys.length ? new Set(body.keys) : null, books = new Map();
      for (const m of items) if (!keys || keys.has(m.k)) { if (!books.has(m.k)) books.set(m.k, []); books.get(m.k).push(m); }
      const last = (k) => Math.max(...books.get(k).map((x) => x.edited || x.t || 0));
      for (const k of [...books.keys()].sort((a, b) => last(b) - last(a))) {
        const ms = books.get(k).slice().sort((a, b) => cmp(posk(a), posk(b)));
        const tt = ms[ms.length - 1].title || k;
        chapters.push([tt, tt, ms, false]);
      }
    }
    if (!chapters.length) throw new Error('書き出すしおりがありません');
    const bctx = new Map();
    for (const ch of chapters) for (const m of ch[2]) {
      if (bctx.has(m.k)) continue;
      const ms = items.filter((x) => x.k === m.k);
      const bk = { title: ms[ms.length - 1].title || m.k, author: '', zip: null, spine: null, cover: null, cache: new Map() };
      try {
        const meta = await MDB.get('books', m.k.slice(5)), file = meta && (await MDB.get('files', meta.id));
        if (meta && file) { bk.zip = await ZipRead.open(file); bk.spine = meta.spine; bk.author = (meta.authors || []).join(', '); bk.cover = await self.coverOf(meta.id, meta); }
      } catch { bk.zip = null; }
      if (nmOf(m.k)) bk.author = nmOf(m.k).au || '';
      bctx.set(m.k, bk);
    }
    const files = [], images = new Map(), nav = [];
    let total = 0, missing = 0;
    async function entry(m, bk, aid, showBook) {
      const col = m.color || '#f0a73a';
      const when = ymd(new Date((m.t || 0) * 1000), '/');
      const where = m.page ? `📄 p.${m.page}` : `📍 ${m.ch || ''} ・ ${Math.round((m.pct || 0) * 100)}%`;
      const parts = []; let picked = null, nmain = 0;
      if (bk.zip && m.i != null && !m.page) {
        try {
          const i = Math.trunc(m.i);
          if (!bk.cache.has(i)) bk.cache.set(i, await epubBlocks(bk.zip, bk.spine, i));
          const blocks = bk.cache.get(i), n = bmFind(m, blocks);
          if (n != null) [picked, nmain] = bmPick(blocks, n, ctx, Math.trunc(m.span || 0));
        } catch { picked = null; }
      }
      if (picked) {
        let cmark = false;
        for (let q = 0; q < picked.length; q++) {
          const b = picked[q];
          if (q >= nmain && !cmark) { parts.push(`<p class="cmark">${T('… 続き', '… continued')}</p>`); cmark = true; }
          if (b.kind === 'img' && b.src) {
            try {
              const data = await ZipRead.blob(bk.zip, b.src);
              if (data) { const ext = (/\.[a-z0-9]+$/i.exec(b.src) || ['.jpg'])[0].toLowerCase(); const iname = `images/i${images.size + 1}${ext}`; images.set(iname, data); parts.push(`<div class="img"><img src="../${iname}" alt=""/></div>`); }
            } catch { /* 画像なしで続ける */ }
            continue;
          }
          if (!b.text) continue;
          parts.push(`<p class="${q < nmain ? 'main' : 'ctx'}">${esc(b.text)}</p>`);
        }
      } else if (!m.page) {
        missing++;
        if (m.snip) parts.push(`<p class="main">${esc(m.snip)}…</p>`);
        if (m.vi) parts.push(`<p class="vi main">${esc(m.vi)}…</p>`);
      }
      const note = String(m.note || '').split(/\r?\n/).filter((x) => x.trim()).map((x) => `<p>${esc(x)}</p>`).join('');
      const html = `<section class="bm" id="${aid}" style="border-left-color:${esc(col)}"><p class="meta"><span class="rib" style="color:${esc(col)}">■</span> ${esc(where)} ・ ${when}</p>`
        + parts.join('') + (note ? `<div class="note"><p class="nl">${T('📝 メモ', '📝 Note')}</p>${note}</div>` : '') + '</section>';
      let lbl = where.replace('📍 ', '').replace('📄 ', '');
      if (showBook) lbl = `${bk.title.slice(0, 30)} ・ ${lbl}`;
      return [html, lbl];
    }
    let cno = 0;
    for (const [ctitle, , ms0, mixed] of chapters) {
      cno++;
      let ms = ms0;
      const fn = `text/ch${cno}.xhtml`, secs = [], sub = [];
      let prev = null, gkey = null, glabel = null;
      if (group === 'book') {
        const bkk = ms[0].k;
        if (inner === 'cat') {
          const order = cats.filter((c) => !c.k || c.k === bkk), okIds = new Set(order.map((c) => c.id));
          const rank = new Map(order.map((c, q) => [c.id, q])); rank.set('', order.length);
          const catBy = new Map(order.map((c) => [c.id, c]));
          gkey = (m) => (okIds.has(m.cat) ? m.cat : '');
          glabel = (key) => (catBy.has(key) ? `${catBy.get(key).icon} ${catBy.get(key).name}` : T('📂 未分類', '📂 Uncategorized'));
          ms = ms.slice().sort((a, b) => cmp([rank.get(gkey(a))].concat(posk(a)), [rank.get(gkey(b))].concat(posk(b))));
        } else {
          gkey = (m) => m.ch || (m.page ? `p.${m.page}` : '—');
          glabel = (key) => key;
        }
      }
      let j = 0;
      for (const m of ms) {
        j++; total++;
        const bk = bctx.get(m.k);
        if (group === 'cat' && m.k !== prev) { secs.push(`<h2 class="bk">📕 ${esc(bk.title)}${bk.author ? ` <small>${esc(bk.author)}</small>` : ''}</h2>`); prev = m.k; }
        if (group === 'book' && gkey(m) !== prev) {
          prev = gkey(m);
          const hid = `g${cno}_${sub.length + 1}`, cnt = ms.filter((x) => gkey(x) === prev).length;
          secs.push(`<h2 class="grp" id="${hid}">${esc(glabel(prev))} <small>🔖 ${cnt}</small></h2>`);
          sub.push([`${fn}#${hid}`, glabel(prev)]);
        }
        const [h, lbl] = await entry(m, bk, `b${cno}_${j}`, mixed);
        secs.push(h);
        if (group === 'cat') sub.push([`${fn}#b${cno}_${j}`, lbl]);
      }
      let head;
      if (group === 'cat') head = `<h1>${esc(ctitle)}</h1><p class="cnt">🔖 ${ms.length}${mixed ? ` ・ 📚 ${new Set(ms.map((m) => m.k)).size}` : ''}</p>`;
      else { const au = bctx.get(ms[0].k).author; head = `<h1>${esc(ctitle)}</h1>${au ? `<p class="au">${esc(au)}</p>` : ''}<p class="cnt">🔖 ${ms.length}</p>`; }
      files.push([fn, ctitle, head + secs.join('')]);
      nav.push([fn, ctitle, sub]);
    }
    const bookKeys = new Set(); for (const ch of chapters) for (const m of ch[2]) bookKeys.add(m.k);
    const oneBook = bookKeys.size === 1, bk0 = oneBook ? bctx.get([...bookKeys][0]) : null;
    const cover = oneBook ? bk0.cover : null, authors = oneBook ? [bk0.author] : [];
    let single = chapters.length === 1, btitle, fname;
    if (group === 'cat') {
      btitle = single ? `${T('しおり', 'Bookmarks')} — ${chapters[0][0]}` : T(`しおり集（${chapters.length} 分類）`, `Bookmarks (${chapters.length} categories)`);
      fname = single ? `Bookmarks - ${chapters[0][1]}` : `Bookmarks - ${chapters.length} categories`;
    } else {
      btitle = single ? `${T('しおり', 'Bookmarks')} — ${chapters[0][0]}` : T(`しおり集（${chapters.length} 冊）`, `Bookmarks (${chapters.length} books)`);
      fname = single ? `Bookmarks - ${chapters[0][1]}` : `Bookmarks - ${chapters.length} books`;
    }
    single = single && oneBook;
    const today = new Date();
    const css = 'body{font-family:serif;line-height:1.65;margin:0 4%}h1{font-size:1.45em;text-align:center;margin:1.2em 0 .2em}'
      + '.au{text-align:center;color:#666;margin:0}.cnt{text-align:center;color:#c97a06;margin:.2em 0 1.6em}'
      + '.bm{border-left:5px solid #f0a73a;padding:.2em 0 .4em .9em;margin:0 0 1.6em}'
      + '.meta{font-family:sans-serif;font-size:.78em;color:#777;margin:0 0 .4em}.main{margin:.2em 0}'
      + '.cmark{font-family:sans-serif;font-size:.72em;color:#999;margin:.9em 0 .2em;padding-top:.3em;border-top:1px dashed #ccc}'
      + '.ctx{margin:.2em 0;color:#555;font-size:.95em}.vi{color:#8a3b2e;margin:.1em 0 .5em}'
      + '.note{background:#fdf3e1;border-radius:6px;padding:.3em .8em;margin:.5em 0 0;font-family:sans-serif;font-size:.9em}'
      + '.note p{margin:.2em 0}.nl{color:#c97a06;font-weight:bold}.img{text-align:center}.img img{max-width:100%}'
      + 'h2.grp{font-family:sans-serif;font-size:1.05em;color:#466A5A;border-bottom:2px solid #dde3e5;padding-bottom:.25em;margin:1.8em 0 .9em}h2.grp small{color:#999;font-weight:normal;font-size:.8em}'
      + 'h2.bk{font-family:sans-serif;font-size:1em;color:#444;border-bottom:1px solid #ddd;padding-bottom:.2em;margin:1.6em 0 .8em}h2.bk small{color:#888;font-weight:normal}'
      + '.tp{text-align:center;margin-top:30%}.tp .big{font-size:3em;margin:0}.tp h1{font-size:1.6em}.tp p{color:#666}';
    const xhtml = (t, b) => '<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">'
      + `<head><meta charset="utf-8"/><title>${esc(t)}</title><link rel="stylesheet" href="../style.css"/></head><body>${b}</body></html>`;
    const tp = `<div class="tp"><p class="big">🔖</p><h1>${esc(btitle)}</h1>${files.length > 1 ? `<p>${esc(files.map((x) => x[1]).join(' ・ '))}</p>` : ''}`
      + `<p>${T(`しおり ${total} 件`, `${total} bookmarks`)} ・ ${ymd(today, '/')}</p></div>`;
    const uid = 'urn:uuid:' + (crypto.randomUUID ? crypto.randomUUID() : hex(32));
    const man = ['<item id="css" href="style.css" media-type="text/css"/>', '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
      '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>', '<item id="tp" href="text/title.xhtml" media-type="application/xhtml+xml"/>'];
    const spine = ['<itemref idref="tp"/>'];
    files.forEach(([fn], q) => { man.push(`<item id="ch${q + 1}" href="${fn}" media-type="application/xhtml+xml"/>`); spine.push(`<itemref idref="ch${q + 1}"/>`); });
    [...images.keys()].forEach((iname, q) => man.push(`<item id="im${q + 1}" href="${iname}" media-type="${ZipRead.mimeOf(iname).replace('application/octet-stream', 'image/jpeg')}"/>`));
    let coverMeta = '';
    if (cover) {
      const png = /png/.test(cover.type || ''), cname = 'images/cover' + (png ? '.png' : '.jpg');
      images.set(cname, cover);
      man.push(`<item id="cover" href="${cname}" media-type="${png ? 'image/png' : 'image/jpeg'}" properties="cover-image"/>`);
      coverMeta = '<meta name="cover" content="cover"/>';
    }
    const authorAll = single && authors[0] ? `<dc:creator>${esc(authors[0])}</dc:creator>` : '';
    const opf = '<?xml version="1.0" encoding="utf-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
      + `<dc:identifier id="uid">${uid}</dc:identifier><dc:title>${esc(btitle)}</dc:title><dc:language>vi</dc:language>${authorAll}`
      + `<meta property="dcterms:modified">${today.toISOString().replace(/\.\d+Z$/, 'Z')}</meta>${coverMeta}</metadata><manifest>${man.join('')}</manifest><spine toc="ncx">${spine.join('')}</spine></package>`;
    const navl = nav.map(([fn, t, sub]) => `<li><a href="${fn}">${esc(t)}</a><ol>${sub.map(([h, lbl]) => `<li><a href="${h}">${esc(lbl)}</a></li>`).join('')}</ol></li>`).join('');
    const navx = '<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">'
      + `<head><meta charset="utf-8"/><title>${esc(btitle)}</title></head><body><nav epub:type="toc" id="toc"><h1>${T('目次', 'Contents')}</h1><ol>${navl}</ol></nav></body></html>`;
    const pts = []; let po = 0;
    for (const [fn, t, sub] of nav) {
      po++; const top = po; let inr = '';
      for (const [h, lbl] of sub) { po++; inr += `<navPoint id="p${po}" playOrder="${po}"><navLabel><text>${esc(lbl)}</text></navLabel><content src="${h}"/></navPoint>`; }
      pts.push(`<navPoint id="p${top}" playOrder="${top}"><navLabel><text>${esc(t)}</text></navLabel><content src="${fn}"/>${inr}</navPoint>`);
    }
    const ncx = '<?xml version="1.0" encoding="utf-8"?>\n<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">'
      + `<head><meta name="dtb:uid" content="${uid}"/></head><docTitle><text>${esc(btitle)}</text></docTitle><navMap>${pts.join('')}</navMap></ncx>`;
    const safe = (fname.replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ').trim().slice(0, 90).replace(/[. ]+$/, '')) || 'しおり';
    const outName = `${safe} - ${ymd(today, '-')}.epub`;
    const z = new self.JSZip();
    z.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
    z.file('META-INF/container.xml', '<?xml version="1.0"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
      + '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
    const w = (n, s) => z.file('OEBPS/' + n, s);
    w('content.opf', opf); w('nav.xhtml', navx); w('toc.ncx', ncx); w('style.css', css); w('text/title.xhtml', xhtml(btitle, tp));
    for (const [fn, t, b] of files) w(fn, xhtml(t, b));
    for (const [iname, data] of images) w(iname, data);
    const blob = await z.generateAsync({ type: 'blob', mimeType: 'application/epub+zip', compression: 'DEFLATE' });
    const id = await importEpub(blob, outName, 'MyBookmarks');
    return { path: 'MyBookmarks/' + outName, name: outName, id, count: total, books: bookKeys.size, chapters: chapters.length, fallback: missing, folder: 'MyBookmarks' };
  }

  /* ---------- 🚏 ルーティング（server.py の do_GET / do_POST） ---------- */
  const NA = () => { throw new Error(L('iPhone 版ではまだ使えません（PC の Biblio で）', 'Not available on iPhone yet (use Biblio on the PC)')); };
  function route(p, q, b, method) {
    const post = method === 'POST';
    switch (p) {
      case '/api/pick': return pick(b);
      case '/api/auth': return authGet();
      case '/api/auth/login': return authLogin(b);
      case '/api/auth/delete': return authDelete();
      case '/api/auth/logout': return kvPut('user', null).then(() => { USER = null; return { ok: true }; });
      case '/api/auth/password': return NA();
      case '/api/user': return post ? userSave(b) : userGet();
      case '/api/ping': return { boot: 'iphone', restartable: false };
      case '/api/jobs': return { jobs: [] };
      case '/api/rd/library': return library();
      case '/api/rd/titles': return titles();
      case '/api/rd/book': return bookGet(q.get('id') || '');
      case '/api/rd/find': throw new Error(L('この本は iPhone の本棚にありません', 'This book is not on the iPhone shelf'));
      case '/api/rd/live-shelf': return { books: [] };
      case '/api/rd/bookmarks': return bookmarks();
      case '/api/rd/bookmark/save': return bookmarkSave(b);
      case '/api/rd/bookmark/delete': return bookmarkDelete(b);
      case '/api/rd/bookmark/cats': return bookmarkCats(b);
      case '/api/rd/bookmark/export': return bookmarkExport(b);
      case '/api/rd/reading': return post ? readingSave(b) : lock(readLoad);
      case '/api/rd/style': return post ? styleSave(b) : styleGet(q.get('k') || '');
      case '/api/rd/edit/open': return edOpen(b);
      case '/api/rd/edit/save': return edSave(b);
      case '/api/rd/edit/pic': return pkSave(b);
      case '/api/rd/edit/pic-add': return pkAdd(b);
      case '/api/rd/edit/undo': return edUndo(b);
      case '/api/rd/edit/undo-all': return edUndoAll(b);
      case '/api/rd/edit/list': return edList(b);
      case '/api/rd/edit/flush': return { ok: true };
      case '/api/rd/shelf/add': return shelfAdd(b);
      case '/api/rd/shelf/mkdir': return shelfMkdir(b);
      case '/api/rd/shelf/hide': return shelfHide(b);
      case '/api/rd/shelf/like': return shelfLike(b);
      case '/api/rd/shelf/fhide': return shelfFhide(b);
      case '/api/rd/shelf/cover': return shelfCover(b);
      case '/api/rd/shelf/names': return shelfNames(b);
      case '/api/rd/shelf/trash': return shelfTrash(b);
      case '/api/rd/share/targets': return shareTargets(q.get('k') || '');
      case '/api/rd/share/send': return shareSend(b);
      case '/api/rd/share/contact': return contactSave(b);
      case '/api/rd/share/inbox': return shareInbox();
      case '/api/rd/share/accept': return shareAccept(b);
      case '/api/rd/share/decline': return shareDecline(b);
      case '/api/open': return { ok: true };
      default: return NA();
    }
  }
  const jres = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  function handle(p, q, init) {
    let body = {};
    if (init && typeof init.body === 'string') { try { body = JSON.parse(init.body) || {}; } catch { body = {}; } }
    let pr;
    try { pr = Promise.resolve(route(p, q, body, String((init && init.method) || 'GET').toUpperCase())); } catch (e) { pr = Promise.reject(e); }
    return pr.then((d) => jres(200, d), (e) => jres(400, { error: (e && e.message) || String(e) }));
  }
  const apiPath = (input) => {
    let u;
    try { u = new URL(typeof input === 'string' ? input : input.url, location.href); } catch { return null; }
    if (u.origin !== location.origin) return null;
    const p = u.pathname.startsWith(BASE) ? '/' + u.pathname.slice(BASE.length) : u.pathname;
    return p.startsWith('/api/') ? [p, u.searchParams] : null;
  };
  const netFetch = self.fetch.bind(self);
  self.fetch = function (input, init) {
    const hit = apiPath(input);
    return hit ? handle(hit[0], hit[1], init) : netFetch(input, init);
  };
  const netBeacon = navigator.sendBeacon ? navigator.sendBeacon.bind(navigator) : null;
  navigator.sendBeacon = function (url, data) {     // ページを閉じるときの「読んだ位置」の保存
    const hit = apiPath(url);
    if (!hit) return netBeacon ? netBeacon(url, data) : false;
    Promise.resolve(data && data.text ? data.text() : String(data || '')).then((t) => handle(hit[0], hit[1], { method: 'POST', body: t }));
    return true;
  };

  /* mobile.js（同期）から使うもの */
  Object.assign(MB, { BASE, L, lock, user, uk, kvGet, kvPut, idOfFn, bmLoad, bmWrite, readLoad, readingSave, styleMerge, fhMerge, edOver, edMerge, edPayload, edPic, PIC_NAME, picFiles, picUp, picPayload, covAll, covPut, covMark, covName, covFiles, covPayload, nmAll, nmPut, nmDone, nmPayload, library, changed, hex, epubInfo, zipNames, swDrop, EMAIL });
})();
