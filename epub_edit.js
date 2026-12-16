/* ✏️ 文を直す — launcher/epub_edit.py の前半（章の XHTML を「直した段落の中だけ」書き換える）を JavaScript に移したもの。
   ⚠️ 段落の番号 e・直す画面の文字（text）は PC と まったく同じでなければならない（同期で PC が この 2 つで同じ段落を探す）。
      epub_edit.py の scan / units / to_text / apply_text を直したら ここも合わせる。テスト: 同じ段落を両方に通して比べる。 */
(function (g) {
  'use strict';
  const set = (s) => new Set(s.split(' '));
  const BLOCKS = set('h1 h2 h3 h4 h5 h6 p li blockquote pre figcaption dt dd img');
  const EDITS = new Set([...BLOCKS].filter((x) => x !== 'img').concat(['div', 'td', 'th', 'caption', 'address', 'center']));
  const VOID = set('area base br col embed hr img input link meta source track wbr');
  const ATOM = set('svg math video audio object iframe table script style select button textarea');
  const PIC = '〔🖼〕';
  const TOK = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<![A-Za-z](?:[^<>[]|\[[\s\S]*?\])*>|<\/?[A-Za-z_](?:[^<>"']|"[^"]*"|'[^']*')*>|&(?:#\w+|[\p{L}\p{N}_]+);|[^<&]+|[<&]/gu;
  const RUBY_SRC = '｜([^｜《》\\n]+)《([^《》\\n]*)》';
  const err = (m) => Object.assign(new Error(m), { edit: true });
  const BROKEN = 'この段落は 形がこわれているので 直せません';

  let box = null;
  function unesc(t) {   // 文字参照 → 文字（Python の html.unescape と同じ）
    if (!t.includes('&')) return t;
    box = box || document.createElement('textarea'); box.innerHTML = t.replace(/</g, '&lt;'); return box.value;
  }
  const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const toks = (s) => s.match(TOK) || [];
  function tag(t) {   // → [名前, 'o' 開く / 'c' 閉じる / 'v' 中身なし] / null
    if (t[0] !== '<' || t.length < 3 || t[1] === '!' || t[1] === '?') return null;
    const m = /^<\/?([^\s/>]+)/.exec(t); if (!m) return null;
    const name = m[1].split(':').pop().toLowerCase();
    return t[1] === '/' ? [name, 'c'] : [name, t.endsWith('/>') || VOID.has(name) ? 'v' : 'o'];
  }
  function plain(inner, rt = true) {
    const out = []; let skip = 0;
    for (const t of toks(inner)) {
      const k = tag(t);
      if (k) { if (!rt && (k[0] === 'rt' || k[0] === 'rp') && k[1] !== 'v') skip += k[1] === 'o' ? 1 : -1; }
      else if (t.startsWith('<![CDATA[')) out.push(t.slice(9, -3));
      else if (t[0] !== '<' && !skip) out.push(unesc(t));
    }
    return out.join('').split(/\s+/).filter(Boolean).join(' ');
  }
  const squash = (t) => String(t || '').replace(/[\s\ufeff]+/g, '');

  function scan(src) {   // 章 → 直せる要素 [{tag, s, e, leaf, n}]（文書の順）
    const out = [], st = []; let body = false, n = 0;
    TOK.lastIndex = 0;
    for (let m; (m = TOK.exec(src));) {
      const k = tag(m[0]); if (!k) continue;
      const [name, kind] = k;
      if (!body) { if (name === 'body' && kind === 'o') { body = true; st.push([name, null]); } continue; }
      if (kind === 'c') {
        if (!st.length || st[st.length - 1][0] !== name) { TOK.lastIndex = 0; throw err('この章は 形がこわれているので 直せません'); }
        const it = st.pop()[1]; if (it) it.e = m.index;
        if (!st.length) break;
        continue;
      }
      let it = null;
      if (EDITS.has(name)) {
        for (const x of st) if (x[1]) x[1].leaf = false;
        it = { tag: name, s: m.index + m[0].length, e: m.index + m[0].length, leaf: kind === 'o', n };
        out.push(it);
      }
      if (BLOCKS.has(name)) n++;
      if (kind === 'o') st.push([name, it]);
    }
    TOK.lastIndex = 0;
    return out;
  }

  /* ---------- 段落 ⇄ 直す画面の文字 ---------- */
  const U = (d, src, st, vis = true, keep = false) => ({ d, src, st, vis, keep });
  const ws1 = (t) => t.replace(/[ \t\r\n]+/g, ' ').trim();
  function ruby(ts) {
    const out = []; let base = '', rt = null, skip = 0, rtag = '<rt>';
    for (const t of ts) {
      const k = tag(t);
      if (k) {
        const [name, kind] = k;
        if (name === 'rt' && kind === 'o') { rt = ''; rtag = t; }
        else if (name === 'rt' && kind === 'c') { out.push([base, rt || '', rtag]); base = ''; rt = null; }
        else if (name === 'rp') skip += { o: 1, c: -1 }[kind] || 0;
        else if (name === 'rtc' || name === 'ruby' || name === 'img' || ATOM.has(name)) return null;
        continue;
      }
      if (t[0] === '<' || skip) continue;
      const x = unesc(t);
      if (rt === null) base += x; else rt += x;
    }
    const r = out.map(([b, y, q]) => [ws1(b), ws1(y), q]).concat(base.trim() ? [[base.trim(), null, '']] : []);
    return !r.length || r.some(([b, y]) => !b || /[｜《》]/.test(b + (y || ''))) ? null : r;
  }
  function units(inner, pre) {
    const ts = toks(inner), us = [], elems = [], mark = []; let st = [], i = 0;
    const subtree = (a) => {
      const name = tag(ts[a])[0]; let depth = 0;
      for (let j = a; j < ts.length; j++) { const k = tag(ts[j]); if (k && k[0] === name) { depth += { o: 1, c: -1, v: 0 }[k[1]]; if (!depth) return j; } }
      throw err(BROKEN);
    };
    const chars = (s) => { for (const c of s) us.push(U(c, esc(c), st)); };
    for (; i < ts.length; i++) {
      const t = ts[i], k = tag(t);
      if (k) {
        const [name, kind] = k;
        if (name === 'br') { us.push(U('\n', t, st)); if (kind === 'o') i = subtree(i); }
        else if (kind === 'v') { const pic = name === 'img' || name === 'image' || name === 'embed'; us.push(U(pic ? PIC : '', t, st, pic, true)); }
        else if (kind === 'o' && (name === 'ruby' || ATOM.has(name))) {
          const j = subtree(i), raw = ts.slice(i, j + 1).join(''), prs = name === 'ruby' ? ruby(ts.slice(i + 1, j)) : null;
          if (!prs) us.push(U(name !== 'ruby' ? PIC : '〔' + plain(raw, false) + '〕', raw, st, true, true));
          else if (prs.length === 1 && prs[0][1]) us.push(U(`｜${prs[0][0]}《${prs[0][1]}》`, raw, st));
          else for (const [b, r, rtag] of prs) { if (r) us.push(U(`｜${b}《${r}》`, `${t}${esc(b)}${rtag}${esc(r)}</rt></ruby>`, st)); else chars(b); }
          i = j;
        } else if (kind === 'o') { elems.push([t, t]); st = st.concat(elems.length - 1); mark.push(us.length); }
        else {
          if (!st.length) throw err(BROKEN);
          const q = st[st.length - 1], a = mark.pop(); st = st.slice(0, -1); elems[q] = [elems[q][0], t];
          if (us.length === a) us.push(U('', elems[q][0] + t, st, false, true));
        }
      } else if (t.startsWith('<![CDATA[')) chars(t.slice(9, -3));
      else if (t[0] === '<' && t.length > 1) us.push(U('', t, st, false, true));
      else if (t[0] === '&' && t.length > 1) { const x = unesc(t), shy = x === '\xad'; us.push(U(shy ? '' : x, t, st, !shy, shy)); }
      else if (pre) chars(t);
      else {
        let p = 0;
        for (const m of t.matchAll(/[ \t\r\n]+/g)) { chars(t.slice(p, m.index)); us.push(U(' ', m[0], st)); p = m.index + m[0].length; }
        chars(t.slice(p));
      }
    }
    if (st.length) throw err(BROKEN);
    if (!pre) {   // 画面に出ない空白は 見えない部品に
      let last = null;
      for (const u of us) {
        if (!u.vis) continue;
        if (u.d === ' ' && (!last || last.d === ' ' || last.d === '\n')) { u.vis = false; u.d = ''; continue; }
        if (u.d === '\n' && last && last.d === ' ') { last.vis = false; last.d = ''; }
        last = u;
      }
      if (last && last.d === ' ') { last.vis = false; last.d = ''; }
    }
    return [us, elems];
  }
  const toText = (inner, pre) => units(inner, pre)[0].map((u) => u.d).join('');
  const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const stripSp = (s) => s.replace(/^ +| +$/g, '');
  function split(text, pre, pics) {
    text = text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f\ufffe\uffff\ud800-\udfff]/gu, '');
    if (!pre) text = text.replace(/\t/g, ' ').split('\n').map(stripSp).join('\n');
    const out = [], nl = pre ? '\n' : '<br/>';
    const pat = new RegExp([RUBY_SRC, ...[...pics].sort((a, b) => b.length - a.length).map(reEsc)].join('|'), 'gu');
    const ch = (s) => { for (const c of s) out.push([c, c === '\n' ? nl : esc(c)]); };
    let p = 0;
    for (const m of text.matchAll(pat)) {
      ch(text.slice(p, m.index));
      if (m[1]) { const b = m[1], r = m[2].trim(); if (r) out.push([`｜${b}《${r}》`, `<ruby>${esc(b)}<rt>${esc(r)}</rt></ruby>`]); else ch(b); }
      else out.push([m[0], null]);
      p = m.index + m[0].length;
    }
    ch(text.slice(p));
    return out;
  }
  const common = (a, b) => { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n++; return a.slice(0, n); };

  function opcodes(a, b) {   // Python の difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes() と同じ
    const b2j = new Map(); b.forEach((x, j) => { const l = b2j.get(x); if (l) l.push(j); else b2j.set(x, [j]); });
    const find = (alo, ahi, blo, bhi) => {
      let bi = alo, bj = blo, bs = 0, j2 = new Map();
      for (let i = alo; i < ahi; i++) {
        const nj = new Map();
        for (const j of b2j.get(a[i]) || []) {
          if (j < blo) continue; if (j >= bhi) break;
          const k = (j2.get(j - 1) || 0) + 1; nj.set(j, k);
          if (k > bs) { bi = i - k + 1; bj = j - k + 1; bs = k; }
        }
        j2 = nj;
      }
      while (bi > alo && bj > blo && a[bi - 1] === b[bj - 1]) { bi--; bj--; bs++; }
      while (bi + bs < ahi && bj + bs < bhi && a[bi + bs] === b[bj + bs]) bs++;
      return [bi, bj, bs];
    };
    const q = [[0, a.length, 0, b.length]], ms = [];
    while (q.length) {
      const [alo, ahi, blo, bhi] = q.pop(), [i, j, k] = find(alo, ahi, blo, bhi);
      if (!k) continue;
      ms.push([i, j, k]);
      if (alo < i && blo < j) q.push([alo, i, blo, j]);
      if (i + k < ahi && j + k < bhi) q.push([i + k, ahi, j + k, bhi]);
    }
    ms.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    const out = []; let i = 0, j = 0;
    for (const [ai, bj, size] of ms.concat([[a.length, b.length, 0]])) {
      const op = i < ai && j < bj ? 'replace' : i < ai ? 'delete' : j < bj ? 'insert' : '';
      if (op) out.push([op, i, ai, j, bj]);
      i = ai + size; j = bj + size;
      if (size) out.push(['equal', ai, i, bj, j]);
    }
    return out;
  }

  function applyText(inner, text, pre) {   // 段落の中身 + 直した文字 → 新しい中身（変わっていない所は 元の XHTML のまま）
    const [us, elems] = units(inner, pre), vis = [];
    us.forEach((u, k) => { if (u.vis) vis.push(k); });
    const pics = new Set(vis.filter((k) => us[k].keep).map((k) => us[k].d)), a = vis.map((k) => us[k].d);
    if (!pre) {
      if (a[0] !== '\n') text = text.replace(/^[\r\n ]+/, '');
      if (a[a.length - 1] !== '\n') text = text.replace(/[\r\n ]+$/, '');
    }
    const nw = split(text, pre, pics), b = nw.map((x) => x[0]), eq = (x, y) => x.length === y.length && x.every((v, k) => v === y[k]);
    if (eq(a, b)) return inner;
    if (!eq(split(a.join(''), pre, pics).map((x) => x[0]), a)) throw err('この段落には 特別な記号（｜《》）があるので ここでは直せません');
    let head = 0, tail = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head++;
    while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
    const ops = [['equal', 0, head, 0, head]];
    for (const [op, i1, i2, j1, j2] of opcodes(a.slice(head, a.length - tail), b.slice(head, b.length - tail))) ops.push([op, i1 + head, i2 + head, j1 + head, j2 + head]);
    ops.push(['equal', a.length - tail, a.length, b.length - tail, b.length]);
    const out = []; let pos = 0;
    const add = (j1, j2, st) => { for (const [, x] of nw.slice(j1, j2)) out.push([st, x || '']); };
    const insStack = (i) => {
      const p = i > 0 ? us[vis[i - 1]].st : null, q = i < vis.length ? us[vis[i]].st : null;
      if (!p && !q) return us.length ? us[0].st : [];
      if (!p) return q;
      if (!q) {
        let all = us[vis[0]].st; for (const k of vis) all = common(all, us[k].st);
        const cut = p.findIndex((k) => ['a', 'sup', 'sub'].includes(tag(elems[k][0])[0]) && !all.includes(k));
        return cut < 0 ? p : p.slice(0, cut);
      }
      return common(p, q);
    };
    const keepTo = (end) => { while (pos < end) { out.push([us[pos].st, us[pos].src]); pos++; } };
    for (const [op, i1, i2, j1, j2] of ops) {
      if (op === 'insert') {
        if (i1 < vis.length || pos < us.length) keepTo(i1 ? vis[i1 - 1] + 1 : 0);
        add(j1, j2, insStack(i1)); continue;
      }
      for (let k = i1; k < i2; k++) {
        keepTo(vis[k]);
        const u = us[vis[k]]; pos++;
        if (op === 'equal' || u.keep) out.push([u.st, u.src]);
        if (op === 'replace') { const q = k - i1; add(j1 + q, k === i2 - 1 ? j2 : Math.min(j1 + q + 1, j2), u.st); }
      }
    }
    keepTo(us.length);
    let res = '', cur = [];
    for (const [st, x] of out) {
      const c = common(cur, st);
      res += cur.slice(c.length).reverse().map((k) => elems[k][1]).join('') + st.slice(c.length).map((k) => elems[k][0]).join('') + x;
      cur = st;
    }
    return res + cur.slice().reverse().map((k) => elems[k][1]).join('');
  }
  const xmlOk = (s) => !new DOMParser().parseFromString(s.replace(/&(?!amp;|lt;|gt;|quot;|apos;|#)\w+;/g, ' ').replace(/^\ufeff/, ''), 'application/xhtml+xml').getElementsByTagName('parsererror').length;
  function checkXml(src, was) { if (xmlOk(was) && !xmlOk(src)) throw err('直した文を 本の形に できませんでした（保存していません）'); }
  // 画面で そのまま描けるように（XHTML では &nbsp; などの名前が使えない）
  const forPage = (h) => h.replace(/&(?!amp;|lt;|gt;|quot;|apos;)([A-Za-z]\w*);/g, (m) => [...unesc(m)].map((c) => `&#${c.codePointAt(0)};`).join(''));
  function at(src, e) {
    const its = scan(src);
    if (!Number.isInteger(e) || e < 0 || e >= its.length || !its[e].leaf) throw err('ここは 直せません');
    return its[e];
  }
  g.EpubEdit = { scan, at, plain, squash, toText, applyText, checkXml, forPage, err };
})(self);
