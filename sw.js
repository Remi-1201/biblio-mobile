/* Biblio iPhone 版 — Service Worker
   ① アプリの外側（PC と同じ reader.html・CSS・JS）をキャッシュ → オフラインでも開く
   ② rd/<本の id>/<EPUB の中のパス> を iPhone の中の EPUB から返す（PC の server.py の /rd/… と同じ役目）
   ③ 表紙・ダウンロード（<img> / <a> から直接呼ばれるもの）
   それ以外の /api/… はページ側の backend.js が答える。 */
importScripts('shared.js');

const VER = 'biblio-m2-20261209-105159';
const BASE = new URL('./', self.location).pathname;          // 例: /biblio-mobile/
const SHELL = ['index.html', 'reader.html', 'shared.js', 'backend.js', 'mobile.js', 'mobile.css', 'i18n.js', 'i18n_en.js', 'theme.css', 'emoji.js', 'tabs.js',
  'jszip.min.js', 'manifest.json', 'icon.png', 'favicon.ico', 'icons/reading_room.png'];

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
  const h = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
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
  let zip;
  try { zip = await getZip(id); } catch (e) { return json(500, { error: String(e && e.message || e) }); }
  if (!zip) return json(404, { error: '本が見つかりません' });
  const ent = zip.entries.get(inner);
  if (!ent) return json(404, { error: 'not in book' });
  let type = ZipRead.mimeOf(inner);
  if (/^text\/|xhtml/.test(type)) type += '; charset=utf-8';
  const key = id + '/' + inner;
  let b = BIG.get(key);
  if (!b) {
    b = await ZipRead.blob(zip, inner, type);
    if (ent.method !== 0 && /^(audio|video)\//.test(type)) { BIG.set(key, b); while (BIG.size > 3) BIG.delete(BIG.keys().next().value); }
  }
  return ranged(b, req, type);
}

/* ---------- 🖼️ 表紙・⬇️ ダウンロード ---------- */
async function apiRes(rel, url) {
  const id = url.searchParams.get('id') || '';
  if (rel === 'api/rd/cover') {
    const b = await MDB.get('books', id);
    if (!b || !b.cover) return json(404, { error: 'no cover' });
    return new Response(b.cover, { headers: { 'Content-Type': b.cover.type || 'image/jpeg', 'Cache-Control': 'no-store' } });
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
  e.respondWith(shell(rel, url.search));
});
