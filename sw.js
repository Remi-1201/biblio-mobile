/* Biblio iPhone 版 — Service Worker
   ① アプリの外側（PC と同じ reader.html・CSS・JS）をキャッシュ → オフラインでも開く
   ② rd/<本の id>/<EPUB の中のパス> を iPhone の中の EPUB から返す（PC の server.py の /rd/… と同じ役目）
   ③ 表紙・ダウンロード（<img> / <a> から直接呼ばれるもの）
   それ以外の /api/… はページ側の backend.js が答える。 */
importScripts('shared.js');

const VER = 'biblio-m2-20261222-182050';
const BASE = new URL('./', self.location).pathname;          // 例: /biblio-mobile/
const SHELL = ['index.html', 'reader.html', 'shared.js', 'epub_edit.js', 'backend.js', 'mobile.js', 'mobile.css', 'i18n.js', 'i18n_en.js', 'theme.css', 'emoji.js', 'cover.js', 'tabs.js',
  'jszip.min.js', 'manifest.json', 'icon.png', 'favicon.ico', 'icons/reading_room.png',
  'fonts/andika-italic-latin-cd0620.woff2', 'fonts/andika-italic-latin-ext-0180d7.woff2', 'fonts/andika-italic-vietnamese-ae12bd.woff2', 'fonts/andika-normal-latin-737b60.woff2', 'fonts/andika-normal-latin-ext-72626a.woff2', 'fonts/andika-normal-latin-ext-a6faf8.woff2', 'fonts/andika-normal-latin-fdbf6a.woff2', 'fonts/andika-normal-vietnamese-51a138.woff2', 'fonts/andika-normal-vietnamese-9a391d.woff2', 'fonts/bevietnampro-italic-latin-0869c1.woff2', 'fonts/bevietnampro-italic-latin-ext-dfb702.woff2', 'fonts/bevietnampro-italic-vietnamese-d4552a.woff2', 'fonts/bevietnampro-normal-latin-08d365.woff2', 'fonts/bevietnampro-normal-latin-8b6c7c.woff2', 'fonts/bevietnampro-normal-latin-b3cac1.woff2', 'fonts/bevietnampro-normal-latin-b7519c.woff2', 'fonts/bevietnampro-normal-latin-d84b96.woff2', 'fonts/bevietnampro-normal-latin-ext-486545.woff2', 'fonts/bevietnampro-normal-latin-ext-8e1fda.woff2', 'fonts/bevietnampro-normal-latin-ext-c45706.woff2', 'fonts/bevietnampro-normal-latin-ext-c4fb65.woff2', 'fonts/bevietnampro-normal-latin-ext-d172a7.woff2', 'fonts/bevietnampro-normal-vietnamese-55a865.woff2', 'fonts/bevietnampro-normal-vietnamese-ba5772.woff2', 'fonts/bevietnampro-normal-vietnamese-d6b61d.woff2', 'fonts/bevietnampro-normal-vietnamese-e58aff.woff2', 'fonts/bevietnampro-normal-vietnamese-ebe222.woff2', 'fonts/dancingscript-normal-latin-71ae82.woff2', 'fonts/dancingscript-normal-latin-ext-121ef2.woff2', 'fonts/dancingscript-normal-vietnamese-745ea7.woff2', 'fonts/inclusivesans-italic-latin-1f80c9.woff2', 'fonts/inclusivesans-italic-latin-ext-d92c5e.woff2', 'fonts/inclusivesans-italic-vietnamese-077a7e.woff2', 'fonts/inclusivesans-normal-latin-9e0c07.woff2', 'fonts/inclusivesans-normal-latin-ext-229745.woff2', 'fonts/inclusivesans-normal-vietnamese-57353a.woff2', 'fonts/inter-italic-latin-d3d70c.woff2', 'fonts/inter-italic-latin-ext-cf0d8f.woff2', 'fonts/inter-italic-vietnamese-d9a439.woff2', 'fonts/inter-normal-latin-307864.woff2', 'fonts/inter-normal-latin-ext-546cd0.woff2', 'fonts/inter-normal-vietnamese-34e7cc.woff2', 'fonts/jp.css', 'fonts/lexend-normal-latin-2be22f.woff2', 'fonts/lexend-normal-latin-ext-753ac0.woff2', 'fonts/lexend-normal-vietnamese-c1f31c.woff2', 'fonts/literata-italic-latin-22112a.woff2', 'fonts/literata-italic-latin-ext-60292f.woff2', 'fonts/literata-italic-vietnamese-558268.woff2', 'fonts/literata-normal-latin-a65693.woff2', 'fonts/literata-normal-latin-ext-a8f67d.woff2', 'fonts/literata-normal-vietnamese-f2adda.woff2', 'fonts/livvic-italic-latin-348d6e.woff2', 'fonts/livvic-italic-latin-ext-92b970.woff2', 'fonts/livvic-italic-vietnamese-735257.woff2', 'fonts/livvic-normal-latin-1f263f.woff2', 'fonts/livvic-normal-latin-bd50b1.woff2', 'fonts/livvic-normal-latin-ext-66397d.woff2', 'fonts/livvic-normal-latin-ext-f74e65.woff2', 'fonts/livvic-normal-vietnamese-247519.woff2', 'fonts/livvic-normal-vietnamese-a35aed.woff2', 'fonts/mali-italic-latin-a90223.woff2', 'fonts/mali-italic-latin-ext-32c7ed.woff2', 'fonts/mali-italic-vietnamese-a549c0.woff2', 'fonts/mali-normal-latin-711a59.woff2', 'fonts/mali-normal-latin-cd677a.woff2', 'fonts/mali-normal-latin-ext-277105.woff2', 'fonts/mali-normal-latin-ext-a5deed.woff2', 'fonts/mali-normal-vietnamese-0f1aeb.woff2', 'fonts/mali-normal-vietnamese-c0d59f.woff2', 'fonts/mynerve-normal-latin-35ccc9.woff2', 'fonts/mynerve-normal-latin-ext-700192.woff2', 'fonts/mynerve-normal-vietnamese-8475fd.woff2', 'fonts/nunito-italic-latin-7e41c2.woff2', 'fonts/nunito-italic-latin-ext-4e96eb.woff2', 'fonts/nunito-italic-vietnamese-5d9552.woff2', 'fonts/nunito-normal-latin-ext-9abf3b.woff2', 'fonts/nunito-normal-latin-ff573f.woff2', 'fonts/nunito-normal-vietnamese-4857e6.woff2', 'fonts/patrickhand-normal-latin-81044e.woff2', 'fonts/patrickhand-normal-latin-ext-cb9048.woff2', 'fonts/patrickhand-normal-vietnamese-026248.woff2', 'fonts/playpensans-normal-latin-86b42b.woff2', 'fonts/playpensans-normal-latin-ext-bab7b7.woff2', 'fonts/playpensans-normal-vietnamese-e086df.woff2', 'fonts/playwritevn-normal-fallback-fcbe1d.woff2', 'fonts/reader.css', 'fonts/smp-hachimarupop-400-9c004d.woff2', 'fonts/smp-kiwimaru-400-7a6973.woff2', 'fonts/smp-kleeone-400-55251d.woff2', 'fonts/smp-newtegomin-400-f8229e.woff2', 'fonts/smp-yomogi-400-49e800.woff2', 'fonts/smp-yujimai-400-81b761.woff2', 'fonts/smp-yujisyuku-400-d01c3a.woff2', 'fonts/smp-yuseimagic-400-645e18.woff2', 'fonts/smp-zenkakugothicantique-400-3328b6.woff2', 'fonts/smp-zenkurenaido-400-67e5cf.woff2', 'fonts/sourceserif4-italic-latin-6b0897.woff2', 'fonts/sourceserif4-italic-latin-ext-70d48d.woff2', 'fonts/sourceserif4-italic-vietnamese-d81669.woff2', 'fonts/sourceserif4-normal-latin-db4cae.woff2', 'fonts/sourceserif4-normal-latin-ext-f3926b.woff2', 'fonts/sourceserif4-normal-vietnamese-074d94.woff2', 'fonts/ui.css', 'fonts/ysabeauinfant-italic-latin-2c2a57.woff2', 'fonts/ysabeauinfant-italic-latin-ext-6e4964.woff2', 'fonts/ysabeauinfant-italic-vietnamese-eee1a2.woff2', 'fonts/ysabeauinfant-normal-latin-1d5020.woff2', 'fonts/ysabeauinfant-normal-latin-ext-a47cd1.woff2', 'fonts/ysabeauinfant-normal-vietnamese-06f94a.woff2'];   // ← build.py が fonts/ の字を足す（入れた時に全部しまう → ネットなしでも 読書用の字が選べる）

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VER).then((c) => Promise.all(SHELL.map((f) => c.add(new Request(BASE + f, { cache: 'reload' })).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VER && k !== 'biblio-fonts').map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

/* ---------- 📦 本の中身 ---------- */
const ZIPS = new Map();    // id → zip（最近の 3 冊）
const BIG = new Map();     // 'id/path' → 展開済み Blob（圧縮された音声を何度もシークするとき用・最近の 3 つ）
self.addEventListener('message', (e) => {
  const d = e.data || {};
  if (d.drop) { ZIPS.delete(d.drop); for (const k of [...BIG.keys()]) if (k.startsWith(d.drop + '/')) BIG.delete(k); }
});
async function getZip(id) {
  if (ZIPS.has(id)) { const z = ZIPS.get(id); ZIPS.delete(id); ZIPS.set(id, z); return z; }
  const file = await MDB.get('files', id);
  if (!file) return null;
  const zip = await ZipRead.open(file);
  ZIPS.set(id, zip);
  while (ZIPS.size > 3) ZIPS.delete(ZIPS.keys().next().value);
  return zip;
}
function norm(p) {
  const out = [];
  for (const s of p.split('/')) { if (!s || s === '.') continue; if (s === '..') out.pop(); else out.push(s); }
  return out.join('/');
}
const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

function ranged(b, req, type) {
  const h = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store',
    // 🔒 本の中の JavaScript は 動かさない（悪い EPUB が アプリのデータを 触れないように）
    'Content-Security-Policy': "script-src 'none'; object-src 'none'", 'X-Content-Type-Options': 'nosniff' };
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || '');
  if (!m || (m[1] === '' && m[2] === '')) return new Response(b, { status: 200, headers: Object.assign(h, { 'Content-Length': String(b.size) }) });
  const s = m[1] === '' ? Math.max(0, b.size - +m[2]) : +m[1];
  const e = m[1] !== '' && m[2] !== '' ? Math.min(+m[2], b.size - 1) : b.size - 1;
  if (s >= b.size || s > e) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${b.size}` } });
  return new Response(b.slice(s, e + 1, type), { status: 206, headers: Object.assign(h, { 'Content-Range': `bytes ${s}-${e}/${b.size}`, 'Content-Length': String(e - s + 1) }) });
}
async function rdFile(rest, req) {
  const cut = rest.indexOf('/');
  if (cut < 0) return json(404, { error: 'not in book' });
  const id = rest.slice(0, cut);
  let inner = rest.slice(cut + 1);
  try { inner = decodeURIComponent(inner); } catch { /* そのまま */ }
  inner = norm(inner);
  let type = ZipRead.mimeOf(inner);
  const media = /^(audio|video)\//.test(type);
  if (/^text\/|xhtml/.test(type)) type += '; charset=utf-8';
  /* iPhone: アプリを裏に置いたあと、前に開いた EPUB（IndexedDB の Blob）や IndexedDB の接続が 読めなくなって 固まることがある。
     固まったままだと Safari が あきらめて ネットへ取りに行き、GitHub の「File not found」が 本文の所に出る。
     → 時間を切り、だめなら 開き直して もう一度。それでもだめなら 印つきのエラーを返す（ページ側 mobile.js が 自分で EPUB から読む） */
  let r = null, err = null;
  const quick = Date.now() - (BADT.get(id) || 0) < 30000;   // さっき読めなかった本 → 長く待たない（ページ側が 自分で読む）
  for (let n = 0; n < (quick ? 1 : 2); n++) {
    try {
      const job = rdRead(id, inner, type, media);
      r = await (media ? job : withTimeout(job, quick ? 1000 : n ? 3000 : 2000));
      err = null; break;
    } catch (e) {
      err = e; ZIPS.delete(id); for (const k of [...BIG.keys()]) if (k.startsWith(id + '/')) BIG.delete(k);
      MDB.reset();
    }
  }
  if (err) { BADT.set(id, Date.now()); return rdFail(req, 503, String(err && err.message || err)); }
  BADT.delete(id);
  if (r.err) return rdFail(req, r.err, r.msg);
  return ranged(r.b, req, r.type || type);
}
const BADT = new Map();    // id → 読めなかった時刻
async function rdRead(id, inner, type, media) {
  const zip = await getZip(id);
  if (!zip) return { err: 404, msg: '本が見つかりません' };
  const ent = zip.entries.get(inner);
  if (!ent) {   // 🖼️ iPhone で足したばかりの絵（backend.js の edpic）→ まだ EPUB に入っていない
    const m = /(?:^|\/)bb-pics\/(p[0-9a-f]{10})\.\w+$/.exec(inner), f = m && (await MDB.get('kv', 'edpic:' + m[1]));
    return f ? { b: new Blob([f.buf], { type }) } : { err: 404, msg: 'not in book' };
  }
  if (/html/.test(type)) {   // ✏️ iPhone で直した章（backend.js の edov）→ EPUB より先
    const ov = await MDB.get('kv', 'edov:' + id);
    if (ov && ov[inner]) return { b: new Blob([ov[inner]], { type }) };
  }
  if (/^image\//.test(type)) {   // 🖼️ 選んだ表紙 → 本の中の表紙のページも 同じ絵に
    const c = await MDB.get('kv', 'cov:' + id);
    if (c && c.buf && ((await MDB.get('books', id)) || {}).coverPath === inner) return { b: new Blob([c.buf], { type: 'image/jpeg' }), type: 'image/jpeg' };
  }
  const key = id + '/' + inner;
  let b = BIG.get(key);
  if (!b) {
    b = await ZipRead.blob(zip, inner, type);
    if (ent.method !== 0 && media) { BIG.set(key, b); while (BIG.size > 3) BIG.delete(BIG.keys().next().value); }
    // 無圧縮の小さいもの = 元の EPUB の一部を指しているだけ → ここで実際に読んで 確かめる（返したあとで固まらないように）
    else if (ent.method === 0 && !media && b.size < 4 * 1024 * 1024) b = new Blob([await b.arrayBuffer()], { type });
  }
  return { b };
}
/* 本文（ページ）として読まれたときは 印つきの HTML、それ以外は JSON */
function rdFail(req, status, msg) {
  if (req.mode !== 'navigate' && req.destination !== 'iframe' && req.destination !== 'document') return json(status, { error: msg });
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return new Response(`<!doctype html><html><head><meta charset="utf-8"><meta name="biblio-error" content="${status}"><meta name="viewport" content="width=device-width, initial-scale=1"></head>`
    + `<body style="font-family:system-ui,sans-serif;padding:2em;color:#666;text-align:center">⏳<br><small>${esc(msg)}</small></body></html>`,
    { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

/* ---------- 🖼️ 表紙・⬇️ ダウンロード ---------- */
async function apiRes(rel, url) {
  const id = url.searchParams.get('id') || '';
  if (rel === 'api/rd/cover') {
    const c = await coverOf(id);
    if (!c) return json(404, { error: 'no cover' });
    return new Response(c, { headers: { 'Content-Type': c.type || 'image/jpeg', 'Cache-Control': 'no-store' } });
  }
  if (rel === 'api/rd/download') {
    const b = await MDB.get('books', id), f = await MDB.get('files', id);
    if (!b || !f) return json(404, { error: '本が見つかりません' });
    return new Response(f, { headers: { 'Content-Type': 'application/epub+zip', 'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(b.fn) } });
  }
  return json(404, { error: 'iPhone 版にはありません: /' + rel });
}

/* ---------- 🐚 アプリの外側（ネット優先 → だめならキャッシュ） ----------
   📴 オフライン（または少し前にネットが返ってこなかった）ときは、待たずにキャッシュから出す */
let OFF_UNTIL = 0;
const offline = () => !self.navigator.onLine || Date.now() < OFF_UNTIL;
function withTimeout(p, ms) { return new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout')), ms); p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); }); }); }
// search = ?v=<版>: GitHub の配信キャッシュ（最大 10 分古い）を通らず 新しいものを取る。キャッシュには ? なしで入れる（オフライン用）
async function shell(rel, search) {
  const key = BASE + (rel || 'index.html');
  const cache = await caches.open(VER);
  if (offline()) { const hit = await cache.match(key); if (hit) return hit; }
  let r;
  try {
    r = await withTimeout(fetch(key + (search || ''), { cache: 'no-cache' }), 3000);
    OFF_UNTIL = 0;
  } catch (e) {
    OFF_UNTIL = Date.now() + 30000;                   // ネットが返ってこない → しばらくはキャッシュを先に
    return (await cache.match(key)) || new Response('offline', { status: 503 });
  }
  if (!r.ok) return (await cache.match(key)) || r;
  cache.put(key, r.clone());
  return r;
}
async function fonts(req) {   // Google Fonts: 一度読んだものはオフラインでも使う。読めなければ iPhone の字で（画面を止めない）
  const cache = await caches.open('biblio-fonts');
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    if (offline()) throw new Error('offline');
    const r = await withTimeout(fetch(req), 3000);
    if (r.ok || r.type === 'opaque') cache.put(req, r.clone());
    return r;
  } catch (e) {
    return new URL(req.url).hostname === 'fonts.googleapis.com' ? new Response('', { headers: { 'Content-Type': 'text/css' } }) : new Response('', { status: 504 });
  }
}

// 手書き風の日本語フォント（1 つ 約 2 MB・名前に中身の番号つき）: 一度読んだら 版が変わっても残す。急がせない（3 秒で切らない）
async function jpFont(rel) {
  const cache = await caches.open('biblio-fonts'), key = BASE + rel;
  const hit = await cache.match(key);
  if (hit) return hit;
  const r = await fetch(key);
  if (r.ok) await cache.put(key, r.clone());
  return r;
}

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (url.origin !== self.location.origin) {
    if (req.method === 'GET' && /(^|\.)fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) e.respondWith(fonts(req).catch(() => new Response('', { status: 504 })));
    return;   // Google ログイン・Drive などは素通し
  }
  // PC のページは /api/… /theme.css のように「サイトの先頭から」のパスで書かれている → BASE の下のものとして扱う
  const rel = url.pathname.startsWith(BASE) ? url.pathname.slice(BASE.length) : url.pathname.slice(1);
  if (rel.startsWith('rd/')) { e.respondWith(rdFile(rel.slice(3), req).catch((err) => json(500, { error: String(err && err.message || err) }))); return; }
  if (rel.startsWith('api/')) { e.respondWith(apiRes(rel, url).catch((err) => json(500, { error: String(err && err.message || err) }))); return; }
  if (req.method !== 'GET') return;
  if (/^fonts\/jp-[^/]+\.woff2$/.test(rel)) { e.respondWith(jpFont(rel).catch(() => new Response('', { status: 504 }))); return; }
  e.respondWith(shell(rel, url.search));
});
