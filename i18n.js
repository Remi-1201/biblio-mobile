/* i18n.js — 表示言語（日本語 / English）と ⚙️ 個人設定。
   各ページの <head> の最初で <script src="/i18n.js"></script> を読み込む。
   - 画面は日本語で書かれたまま。English のときは辞書 /i18n_en.js を読み、
     画面に出た日本語の文字（テキスト・title・placeholder など）を MutationObserver で英語に置き換える。
   - translate="no" の要素の中（本の本文・書名・しおりのメモなど）は置き換えない。
   - 言語・共有ライブラリ・しおりの保存先は server の user_settings.json（このパソコンだけの設定）。 */
(() => {
  const LS_KEY = 'tb.uilang';
  const JA = /[぀-ヿ㐀-鿿！-｠]/;
  const ATTRS = ['title', 'placeholder', 'aria-label', 'alt', 'data-tip', 'label'];
  const SKIP = 'script,style,textarea,pre,code,[translate="no"],[contenteditable="true"]';
  let lang = 'ja';
  try { lang = localStorage.getItem(LS_KEY) === 'en' ? 'en' : 'ja'; } catch { /* private mode */ }
  const qLang = new URLSearchParams(location.search).get('lang');      // ?lang=en / ?lang=ja = このページだけ一時的に切り替え
  if (qLang === 'en' || qLang === 'ja') lang = qLang;

  const I = window.TB_I18N = { lang, dict: null, t: (s) => s, setLang, openSettings, openLogin };   // openLogin: iPhone 版が Google の期限切れで使う
  document.documentElement.lang = lang;

  // ---------------- 翻訳 ----------------
  let exact = new Map(), patterns = [], phraseRe = null, phraseMap = new Map();
  const norm = (s) => s.replace(/\s+/g, ' ').trim();
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function load(dict) {
    I.dict = dict;
    const phrases = [];
    for (const [k, v] of Object.entries(dict)) {
      if (!v || v === k) continue;
      if (/\{\d+\}/.test(k)) {
        const parts = k.split(/(\{\d+\})/);
        const lits = parts.filter((p, i) => i % 2 === 0 && p);
        const longest = lits.reduce((a, b) => (b.length > a.length ? b : a), '');
        if (!JA.test(longest)) continue;
        const re = new RegExp('^' + parts.map((p, i) => (i % 2 ? '([\\s\\S]*?)' : esc(p))).join('') + '$');
        const order = parts.filter((p, i) => i % 2).map((p) => +p.slice(1, -1));
        patterns.push({ re, v, order, hint: longest });
      } else {
        exact.set(k, v);
        phrases.push(k);
      }
    }
    patterns.sort((a, b) => b.hint.length - a.hint.length);
    phrases.sort((a, b) => b.length - a.length);
    for (const p of phrases) phraseMap.set(p, exact.get(p).trim());
    phraseRe = phrases.length ? new RegExp(phrases.map(esc).join('|'), 'g') : null;
    I.t = (s) => tr(s) ?? s;
    start();
  }
  I.load = load;

  function tr(text) {
    if (!text || !JA.test(text)) return null;
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
    const lead = m[1], core = norm(m[2]), trail = m[3];
    const out = trCore(core);
    return out == null ? null : lead + out + trail;
  }

  function trCore(core) {
    const hit = exact.get(core);
    if (hit != null) return hit;
    for (const p of patterns) {
      if (!core.includes(p.hint)) continue;
      const mm = p.re.exec(core);
      if (!mm) continue;
      const caps = mm.slice(1);
      return p.v.replace(/\{(\d+)\}/g, (_, n) => {
        const c = caps[p.order.indexOf(+n)] ?? '';
        return JA.test(c) ? (trCore(norm(c)) ?? c) : c;
      });
    }
    // 部分置換: 知っている語句をつなぎ合わせる（日本語が 1 文字も残らないときだけ採用 → 書名などは触らない）
    if (!phraseRe) return null;
    const out = core.replace(phraseRe, (w, at, s) => {
      let r = phraseMap.get(w);
      if (/[A-Za-z0-9]$/.test(s.slice(0, at)) && /^[A-Za-z0-9]/.test(r)) r = ' ' + r;
      const after = s.slice(at + w.length);
      if (/[A-Za-z0-9]$/.test(r) && /^[A-Za-z0-9]/.test(after)) r += ' ';
      return r;
    });
    if (JA.test(out)) return null;
    return out.replace(/ {2,}/g, ' ');
  }

  const done = new WeakMap();   // node → 置き換え後の文字（自分の書き換えで再処理しない）
  function skip(el) { return !el || (el.closest && el.closest(SKIP)); }

  function doText(n) {
    if (done.get(n) === n.data || skip(n.parentElement)) return;
    const r = tr(n.data);
    if (r != null && r !== n.data) n.data = r;
    done.set(n, n.data);
  }
  function doAttrs(el) {
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (v && JA.test(v)) {
        const r = tr(v);
        if (r != null && r !== v) el.setAttribute(a, r);
      }
    }
    if (el.tagName === 'INPUT' && /^(button|submit|reset)$/i.test(el.type) && JA.test(el.value)) {
      const r = tr(el.value); if (r != null) el.value = r;
    }
  }
  function walk(root) {
    if (root.nodeType === 3) return doText(root);
    if (root.nodeType !== 1) return;
    if (skip(root)) { if (!root.closest('[translate="no"]')) doAttrs(root); return; }
    doAttrs(root);
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => {
        if (n.nodeType !== 1 || !n.matches(SKIP)) return NodeFilter.FILTER_ACCEPT;
        if (!n.closest('[translate="no"]')) doAttrs(n);   // textarea の placeholder などは訳す
        return NodeFilter.FILTER_REJECT;
      },
    });
    for (let n = tw.nextNode(); n; n = tw.nextNode()) (n.nodeType === 3 ? doText(n) : doAttrs(n));
  }

  let mo = null;
  function start() {
    if (mo) return;
    mo = new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === 'childList') m.addedNodes.forEach(walk);
        else if (m.type === 'characterData') doText(m.target);
        else if (m.type === 'attributes' && !m.target.closest('[translate="no"]')) doAttrs(m.target);
      }
    });
    mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS.concat('value') });
    walk(document.documentElement);
    // alert / confirm / prompt も英語に
    const wrap = (fn) => function (msg, ...rest) { return fn.call(window, msg == null ? msg : String(msg).split('\n').map((l) => I.t(l)).join('\n'), ...rest); };
    window.alert = wrap(window.alert); window.confirm = wrap(window.confirm); window.prompt = wrap(window.prompt);
  }

  if (lang === 'en') document.write('<script src="i18n_en.js"><\/script>');

  // ---------------- ⚙️ 設定（言語・共有ライブラリ・しおりの保存先） ----------------
  const L = (ja, en) => (lang === 'en' ? en : ja);
  let user = null;

  function setLang(v) {
    try { localStorage.setItem(LS_KEY, v); } catch { /* ignore */ }
    return saveUser({ ui_lang: v }).catch(() => {}).finally(() => location.reload());
  }
  async function post(path, body) {
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(I.t(d.error || 'HTTP ' + r.status));
    return d;
  }
  const hue = (s) => [...String(s)].reduce((a, c) => (a * 31 + c.codePointAt(0)) % 360, 7);
  const avatar = (name, size) => `<span class="tbav" style="--h:${hue(name)};width:${size}px;height:${size}px;font-size:${Math.round(size * 0.45)}px">${h([...name][0].toUpperCase())}</span>`;

  // ---------------- 👤 ログイン（最初の 1 回だけ。ブラウザが覚える） ----------------
  function openLogin(auth) {
    document.querySelector('.tblogin')?.remove();
    const bg = document.createElement('div');
    bg.className = 'tbset-bg tblogin';
    bg.setAttribute('translate', 'no');
    let mode = auth.users.length ? 'pick' : 'new', sel = null;
    const render = (err) => {
      const users = auth.users.map((u) => `<button class="tbuser ${sel === u.name ? 'on' : ''}" data-user="${h(u.name)}">
          ${avatar(u.name, 54)}<span class="n">${h(u.name)}</span>${u.has_pw ? '<span class="lk">🔒</span>' : ''}</button>`).join('');
      const selU = auth.users.find((u) => u.name === sel);
      bg.innerHTML = `<div class="tbset tblog" role="dialog" aria-modal="true">
        <div class="tblang">
          <button class="${lang === 'ja' ? 'on' : ''}" data-lang="ja">日本語</button><button class="${lang === 'en' ? 'on' : ''}" data-lang="en">English</button>
        </div>
        <div class="tbhero">📚</div>
        <h2 class="c">${L('ようこそ', 'Welcome')}</h2>
        <p class="hello c">${mode === 'new' ? L('名前を決めてはじめましょう', 'Pick a name to get started') : L('あなたはだれ？', 'Who are you?')}</p>
        ${auth.root_ok ? '' : `<div class="sec"><b>📁 ${L('TranslateBooks フォルダ（Google ドライブ）', 'TranslateBooks folder (Google Drive)')}</b>
          <div class="row"><input id="tblRoot" spellcheck="false" placeholder="G:\\My Drive\\TranslateBooks" value="${h(auth.root_set || '')}">
          <button data-pick="tblRoot">📂</button></div>
          <div class="st">${L('Ebook フォルダが入っている共有フォルダ', 'The shared folder that contains “Ebook”')}</div></div>`}
        ${mode === 'pick' ? `<div class="tbusers">${users}
            <button class="tbuser add" data-new><span class="tbav plus">＋</span><span class="n">${L('新しい人', 'New user')}</span></button></div>
          ${selU && selU.has_pw ? `<div class="sec"><div class="row"><input id="tblPw" type="password" placeholder="🔑 ${L('パスワード', 'Password')}" autocomplete="current-password">
            <button class="go" data-go>→</button></div></div>` : ''}`
        : `<div class="sec"><div class="row"><input id="tblName" maxlength="32" placeholder="👤 ${L('名前', 'Name')}" autocomplete="username"></div></div>
          <div class="sec"><div class="row"><input id="tblPw" type="password" placeholder="🔑 ${L('パスワード（なくても OK）', 'Password (optional)')}" autocomplete="new-password"></div></div>
          <div class="foot">${auth.users.length ? `<button class="lnk" data-back>← ${L('もどる', 'Back')}</button>` : ''}<button class="ok" data-create>✓ ${L('はじめる', 'Start')}</button></div>`}
        <div class="st bad c" id="tblErr">${err ? '⚠️ ' + h(err) : ''}</div>
        <div class="foot c"><span>☁️ ${L('しおり・設定の保存先', 'Your bookmarks & settings go to')}: ${h(auth.users_dir)}\\&lt;${L('名前', 'name')}&gt;</span></div>
      </div>`;
      (bg.querySelector('#tblPw') || bg.querySelector('#tblName'))?.focus();
    };
    const login = async (body) => {
      const root = bg.querySelector('#tblRoot');
      if (root) { body.root = root.value.trim(); auth.root_set = body.root; }
      try { await post('/api/auth/login', body); location.reload(); } catch (e) { render(e.message); }
    };
    bg.addEventListener('click', async (ev) => {
      const t = ev.target.closest('button');
      if (!t) return;
      if (t.dataset.lang) {
        try { localStorage.setItem(LS_KEY, t.dataset.lang); } catch { /* ignore */ }
        location.reload();
      } else if (t.dataset.user) {
        sel = t.dataset.user;
        const u = auth.users.find((x) => x.name === sel);
        if (u && !u.has_pw) return login({ name: sel });
        render();
      } else if (t.hasAttribute('data-go')) {
        login({ name: sel, password: bg.querySelector('#tblPw').value });
      } else if (t.hasAttribute('data-new')) {
        mode = 'new'; render();
      } else if (t.hasAttribute('data-back')) {
        mode = 'pick'; render();
      } else if (t.hasAttribute('data-create')) {
        login({ name: bg.querySelector('#tblName').value, password: bg.querySelector('#tblPw').value, create: true });
      } else if (t.dataset.pick) {
        const inp = bg.querySelector('#' + t.dataset.pick);
        try {
          const r = await post('/api/pick', { mode: 'dir', title: 'TranslateBooks', initial: inp.value });
          if (r.paths && r.paths[0]) { inp.value = r.paths[0]; auth.root_set = inp.value; }
        } catch { /* ignore */ }
      }
    });
    bg.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter') return;
      if (bg.querySelector('[data-create]')) bg.querySelector('[data-create]').click();
      else if (bg.querySelector('[data-go]')) bg.querySelector('[data-go]').click();
    });
    render();
    document.body.appendChild(bg);
  }
  async function saveUser(patch) {
    const r = await fetch('/api/user', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
    user = d;
    return d;
  }

  const CSS = `
  .tbset-btn { font-size: 15px; }
  .tbset-btn.icon-btn { width: auto; padding: 0 9px; font-size: 12.5px; font-weight: 800; white-space: nowrap; color: var(--muted, #6a7387); }
  .tbset-btn.float { position: fixed; left: 12px; bottom: 12px; z-index: 900; width: 38px; height: 38px; border-radius: 50%;
    border: 1px solid var(--line, #dce2ec); background: var(--surface, #fff); box-shadow: 0 2px 10px rgba(16,24,40,.15); cursor: pointer; }
  .tbset-bg { position: fixed; inset: 0; z-index: 2000; background: rgba(15,20,30,.45); display: grid; place-items: center; padding: 16px; }
  .tbset { width: min(560px, 100%); max-height: calc(100vh - 32px); overflow: auto; background: var(--surface, #fff); color: var(--text, #1b2232);
    border-radius: 18px; box-shadow: 0 20px 60px rgba(0,0,0,.3); padding: 20px 22px 18px; font: 14px/1.5 system-ui, "Segoe UI", "Yu Gothic UI", sans-serif; }
  .tbset h2 { margin: 0 0 4px; font-size: 18px; display: flex; align-items: center; gap: 8px; }
  .tbset h2 .x { margin-left: auto; border: 0; background: none; font-size: 18px; cursor: pointer; color: var(--muted, #6a7387); }
  .tbset .hello { margin: 0 0 12px; color: var(--muted, #6a7387); font-size: 13px; }
  .tbset .sec { margin-top: 16px; }
  .tbset .sec > b { display: flex; align-items: center; gap: 8px; font-size: 14px; margin-bottom: 8px; }
  .tbset .langs { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .tbset .lang { border: 2px solid var(--line, #dce2ec); border-radius: 14px; padding: 12px; background: var(--surface-2, #f0f3f9);
    cursor: pointer; display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 15px; color: inherit; }
  .tbset .lang .f { font-size: 26px; }
  .tbset .lang.on { border-color: var(--accent, #5b4ff0); background: var(--accent-weak, #eeecfe); }
  .tbset .row { display: flex; gap: 6px; }
  .tbset .row input { flex: 1; min-width: 0; padding: 8px 10px; border-radius: 10px; border: 1px solid var(--line, #dce2ec);
    background: var(--surface-2, #f0f3f9); color: inherit; font: 12.5px ui-monospace, Consolas, monospace; }
  .tbset .row button, .tbset .ok { border: 1px solid var(--line, #dce2ec); background: var(--surface, #fff); color: inherit; border-radius: 10px;
    padding: 6px 11px; cursor: pointer; font-size: 14px; }
  .tbset .st { font-size: 12px; margin-top: 4px; color: var(--muted, #6a7387); min-height: 16px; }
  .tbset .st.bad { color: #d23a2e; } .tbset .st.good { color: #14925a; }
  .tbset .foot { display: flex; align-items: center; gap: 8px; margin-top: 18px; color: var(--faint, #9aa3b5); font-size: 11.5px; }
  .tbset .ok { margin-left: auto; background: var(--accent, #5b4ff0); color: #fff; border-color: transparent; font-weight: 700; padding: 8px 18px; white-space: nowrap; flex: none; }
  .tbset .foot > span { min-width: 0; overflow-wrap: anywhere; }
  .tbset .c { text-align: center; justify-content: center; }
  .tbav { display: inline-grid; place-items: center; border-radius: 50%; flex: none; color: #fff; font-weight: 800;
    background: linear-gradient(135deg, hsl(var(--h) 70% 58%), hsl(calc(var(--h) + 40) 70% 46%)); }
  .tbav.plus { width: 54px; height: 54px; font-size: 26px; background: var(--surface-2, #f0f3f9); color: var(--muted, #6a7387); border: 2px dashed var(--line, #dce2ec); }
  .tblogin { background: var(--bg, #f3f5fa); }
  .tblog { width: min(520px, 100%); position: relative; padding-top: 26px; }
  .tblog .tbhero { font-size: 44px; text-align: center; line-height: 1; }
  .tblog h2 { font-size: 22px; margin-top: 6px; }
  .tblang { position: absolute; top: 14px; right: 14px; display: flex; border: 1px solid var(--line, #dce2ec); border-radius: 999px; overflow: hidden; }
  .tblang button { border: 0; background: none; padding: 4px 10px; font-size: 12px; font-weight: 700; color: var(--muted, #6a7387); cursor: pointer; }
  .tblang button.on { background: var(--accent, #5b4ff0); color: #fff; }
  .tbusers { display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 10px; margin-top: 14px; }
  .tbuser { position: relative; display: flex; flex-direction: column; align-items: center; gap: 7px; padding: 12px 6px 10px; border-radius: 16px;
    border: 2px solid transparent; background: var(--surface-2, #f0f3f9); cursor: pointer; color: inherit; font: inherit; }
  .tbuser:hover { border-color: var(--line, #dce2ec); }
  .tbuser.on { border-color: var(--accent, #5b4ff0); background: var(--accent-weak, #eeecfe); }
  .tbuser .n { font-weight: 700; font-size: 13px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tbuser .lk { position: absolute; top: 6px; right: 8px; font-size: 12px; }
  .tblog .row input { font: 15px system-ui, "Segoe UI", sans-serif; padding: 11px 12px; }
  .tblog .go { font-size: 18px; font-weight: 800; background: var(--accent, #5b4ff0) !important; color: #fff !important; border: 0 !important; padding: 0 16px !important; }
  .tbset .lnk { border: 0; background: none; color: var(--muted, #6a7387); cursor: pointer; font-size: 13px; }
  .tbset .acct { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 14px; background: var(--surface-2, #f0f3f9); margin-top: 10px; }
  .tbset .acct b { font-size: 15px; } .tbset .acct .sp { flex: 1; }
  .tbset .acct button { border: 1px solid var(--line, #dce2ec); background: var(--surface, #fff); color: inherit; border-radius: 10px; padding: 5px 10px; cursor: pointer; font-size: 13px; }
  .tbset .tbdanger { margin-top: 18px; padding-top: 10px; border-top: 1px dashed var(--line, #dce2ec); }
  .tbset .tbdanger .lnk { border: 0; background: none; padding: 4px 0; color: var(--muted, #6a7387); font-size: 12px; cursor: pointer; text-decoration: underline; }
  .tbset .tbdel { margin-top: 8px; } .tbset .tbdel .row { justify-content: flex-end; margin-top: 8px; }
  .tbset .tbdel input { font: 16px system-ui, sans-serif !important; }
  .tbset .tbdel button.del:disabled { opacity: .4; cursor: not-allowed; }
  .tbset .tbdel button { border: 1px solid var(--line, #dce2ec); background: var(--surface, #fff); color: inherit; border-radius: 10px; padding: 7px 14px; cursor: pointer; font-weight: 700; }
  .tbset .tbdel button.del { background: #e0453a; border-color: #e0453a; color: #fff; }
  .tbset .tbacc { display: flex; flex-direction: column; gap: 6px; }
  .tbset .tbacc button { display: flex; align-items: center; gap: 10px; padding: 7px 12px; border-radius: 12px; border: 2px solid var(--line, #dce2ec); background: var(--surface-2, #f0f3f9); color: inherit; cursor: pointer; font: inherit; text-align: left; }
  .tbset .tbacc button b { flex: 1; font-size: 14px; } .tbset .tbacc button span { font-size: 16px; }
  .tbset .tbacc button.on { border-color: var(--accent, #5b4ff0); background: var(--accent-weak, #eeecfe); }
  .tbset .tbacc button:disabled { cursor: default; opacity: .85; }
  .tbset .tbacr { display: flex; flex-direction: column; gap: 3px; }
  .tbset .tbacr input { margin-left: 12px; font: inherit; font-size: 12px; padding: 4px 8px; border-radius: 8px; border: 1px solid var(--line, #dce2ec); background: var(--surface, #fff); color: inherit; }
  .tbset .tbacr input.bad { border-color: #e0453a; }
  .tbset-btn .nm { display: inline-block; max-width: 110px; overflow: hidden; text-overflow: ellipsis; vertical-align: bottom; }`;

  function h(s) { return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  async function openSettings(first) {
    if (document.querySelector('.tbset-bg')) return;
    if (!user) user = await fetch('/api/user').then((r) => r.json()).catch(() => null);
    const u = user || { settings: {}, effective: {}, defaults: {} };
    const bg = document.createElement('div');
    bg.className = 'tbset-bg';
    bg.setAttribute('translate', 'no');
    bg.innerHTML = `<div class="tbset" role="dialog" aria-modal="true">
      <h2>⚙️ ${L('個人設定', 'My settings')}<button class="x" data-x title="${L('閉じる', 'Close')}">✕</button></h2>
      ${first ? `<p class="hello">👋 ${L('はじめに 3 つだけ決めてください（あとから ⚙️ で変更できます）', 'Welcome! Choose these 3 things (you can change them later with ⚙️)')}</p>` : ''}
      ${u.user ? `<div class="acct">${avatar(u.user, 38)}<b>${h(u.user)}</b><span class="sp"></span>
        <button data-pw>🔑 ${u.has_pw ? L('パスワード変更', 'Change password') : L('パスワード設定', 'Set password')}</button>
        <button data-logout>🚪 ${L('ログアウト', 'Log out')}</button></div>
        <div class="sec" id="tbsPwBox" hidden><div class="row">
          ${u.has_pw ? `<input id="tbsPwOld" type="password" placeholder="${L('いまのパスワード', 'Current password')}" autocomplete="current-password">` : ''}
          <input id="tbsPwNew" type="password" placeholder="${L('新しいパスワード（空欄 = なし）', 'New password (blank = none)')}" autocomplete="new-password">
          <button data-pwsave>✓</button></div><div class="st" id="tbsPwSt"></div></div>` : ''}
      <div class="sec"><b>🌐 ${L('表示言語', 'Display language')}</b>
        <div class="langs">
          <button class="lang ${lang === 'ja' ? 'on' : ''}" data-lang="ja"><span class="f">🇯🇵</span>日本語</button>
          <button class="lang ${lang === 'en' ? 'on' : ''}" data-lang="en"><span class="f">🇬🇧</span>English</button>
        </div></div>
      ${document.getElementById('themeBtn') ? `<div class="sec"><b>🌓 ${L('テーマ', 'Theme')}</b>
        <div class="langs"><button class="lang" data-theme><span class="f">☀️🌙</span>${L('明るい / 暗い を切り替え', 'Switch light / dark')}</button></div></div>` : ''}
      ${u.owner ? `<div class="sec"><b>🧰 ${L('工房を使える人（対訳・三言語・PDF → EPUB・ランチャー）', 'Who can use the studios (Bilingual, Trilingual, PDF → EPUB, Launcher)')}</b>
        <div class="tbacc">${(u.access || []).map((x) => `<div class="tbacr"><button class="${x.studio ? 'on' : ''}" data-acc="${h(x.name)}"${x.csv ? ` disabled title="${h(L('CSV で許可（Users/_private/studio_access.csv）', 'Allowed by CSV (Users/_private/studio_access.csv)'))}"` : ''}>${avatar(x.name, 26)}<b>${h(x.name)}</b><span>${x.csv ? '📄✅' : x.studio ? '✅' : '🚫'}</span></button>
          <input type="email" data-accmail="${h(x.name)}" spellcheck="false" autocomplete="off" placeholder="📧 ${L('メール（CSV と照らし合わせ）', 'Email (matched with the CSV)')}" value="${h(x.email || '')}"></div>`).join('') || `<div class="st">${L('ほかのユーザーはいません', 'No other users')}</div>`}</div></div>` : ''}
      <div class="sec"><b>📚 ${L('共有ライブラリ（Ebook フォルダ）', 'Shared library (Ebook folder)')}</b>
        <div class="row"><input id="tbsLib" spellcheck="false" placeholder="${h(u.defaults.library_dir)}" value="${h(u.settings.library_dir)}">
          <button data-pick="tbsLib" title="${L('フォルダを選ぶ', 'Choose folder')}">📂</button></div>
        <div class="st" id="tbsLibSt"></div></div>
      <div class="sec"><b>🔖 ${L('しおり EPUB の保存先（自分だけ）', 'Where to save bookmark EPUBs (just for you)')}</b>
        <div class="row"><input id="tbsBm" spellcheck="false" placeholder="${h(u.defaults.bookmark_dir)}" value="${h(u.settings.bookmark_dir)}">
          <button data-pick="tbsBm" title="${L('フォルダを選ぶ', 'Choose folder')}">📂</button></div>
        <div class="st" id="tbsBmSt"></div></div>
      <div class="foot"><span>☁️ ${L('自分のフォルダに保存', 'Saved in your own folder')} · ${h(u.file || '')}</span><button class="ok" data-x>✓ OK</button></div>
      ${u.can_delete && u.user ? `<div class="tbdanger"><button class="lnk" data-deluser>🗑️ ${L('このユーザーを削除…', 'Delete this user…')}</button>
        <div class="tbdel" id="tbsDel" hidden><div class="st bad">⚠️ ${L(`「${h(u.user)}」を この端末から消します（しおり・読んだ位置・設定・Google ログイン）。本は残ります。元に戻せません。`, `Delete “${h(u.user)}” from this device (bookmarks, reading positions, settings, Google sign-in). Books stay. This cannot be undone.`)}</div>
          <div class="st">${L(`確認のため、名前「${h(u.user)}」を入力してください`, `To confirm, type the name “${h(u.user)}”`)}</div>
          <div class="row"><input id="tbsDelName" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${h(u.user)}"></div>
          <div class="row"><button data-delno>✕ ${L('やめる', 'Cancel')}</button><button class="del" data-delyes disabled>🗑️ ${L('削除する', 'Delete')}</button></div></div></div>` : ''}
    </div>`;
    document.body.appendChild(bg);
    const $ = (id) => bg.querySelector('#' + id);
    const status = (d) => {
      const e = d.effective || {};
      $('tbsLibSt').className = 'st ' + (e.library_ok ? 'good' : 'bad');
      $('tbsLibSt').textContent = e.library_ok ? '✅ ' + e.library_dir : '⚠️ ' + L('フォルダが見つかりません: ', 'Folder not found: ') + e.library_dir;
      $('tbsBmSt').className = 'st';
      $('tbsBmSt').textContent = '📁 ' + (e.bookmark_dir || '');
    };
    status(u);
    // 入力は自動保存（変更・フォーカスが外れたとき）
    const save = async (id, key) => {
      const el = $(id), st = $(id + 'St');
      try { status(await saveUser({ [key]: el.value.trim() })); } catch (e) { st.className = 'st bad'; st.textContent = '⚠️ ' + e.message; }
    };
    $('tbsLib').addEventListener('change', () => save('tbsLib', 'library_dir'));
    if ($('tbsDelName')) $('tbsDelName').addEventListener('input', () => { bg.querySelector('[data-delyes]').disabled = $('tbsDelName').value.trim() !== u.user; });
    $('tbsBm').addEventListener('change', () => save('tbsBm', 'bookmark_dir'));
    bg.querySelectorAll('[data-accmail]').forEach((inp) => inp.addEventListener('change', async () => {   // 📧 自動で保存 → CSV にあれば ✅ になる
      inp.classList.remove('bad'); inp.title = '';
      try {
        user = await post('/api/access', { name: inp.dataset.accmail, email: inp.value.trim() });
        const x = (user.access || []).find((a) => a.name === inp.dataset.accmail), b = inp.parentNode.querySelector('button');
        if (x && b) {
          inp.value = x.email || ''; b.disabled = !!x.csv; b.classList.toggle('on', !!x.studio);
          b.title = x.csv ? L('CSV で許可（Users/_private/studio_access.csv）', 'Allowed by CSV (Users/_private/studio_access.csv)') : '';
          b.querySelector('span').textContent = x.csv ? '📄✅' : x.studio ? '✅' : '🚫';
        }
      } catch (e) { inp.classList.add('bad'); inp.title = '⚠️ ' + e.message; }
    }));
    bg.addEventListener('click', async (ev) => {
      const t = ev.target.closest('button');
      if (!t) return;
      if (t.dataset.acc) {
        const on = !t.classList.contains('on');
        try { const d = await post('/api/access', { name: t.dataset.acc, studio: on }); user = d; t.classList.toggle('on', on); t.querySelector('span').textContent = on ? '✅' : '🚫'; }
        catch (e) { alert('⚠️ ' + e.message); }
      } else if (t.hasAttribute('data-theme')) {
        const tb = document.getElementById('themeBtn'); if (tb) tb.click();
      } else if (t.dataset.lang) {
        if (t.dataset.lang === lang && !first) return;
        await setLang(t.dataset.lang);
      } else if (t.hasAttribute('data-logout')) {
        await post('/api/auth/logout').catch(() => {});
        location.reload();
      } else if (t.hasAttribute('data-deluser') || t.hasAttribute('data-delno')) {
        $('tbsDel').hidden = !$('tbsDel').hidden || t.hasAttribute('data-delno');
        $('tbsDelName').value = ''; bg.querySelector('[data-delyes]').disabled = true;
        if (!$('tbsDel').hidden) { $('tbsDelName').focus(); $('tbsDel').scrollIntoView({ block: 'nearest' }); }
      } else if (t.hasAttribute('data-delyes')) {
        if ($('tbsDelName').value.trim() !== u.user) return;
        try { await post('/api/auth/delete'); location.reload(); } catch (e) { $('tbsDel').querySelector('.st').textContent = '⚠️ ' + e.message; }
      } else if (t.hasAttribute('data-pw')) {
        $('tbsPwBox').hidden = !$('tbsPwBox').hidden;
      } else if (t.hasAttribute('data-pwsave')) {
        const st = $('tbsPwSt');
        try {
          const r = await post('/api/auth/password', { old: $('tbsPwOld') ? $('tbsPwOld').value : '', new: $('tbsPwNew').value });
          st.className = 'st good';
          st.textContent = r.has_pw ? '✅ ' + L('パスワードを保存しました', 'Password saved') : '✅ ' + L('パスワードなしにしました', 'Password removed');
          user = null;
        } catch (e) { st.className = 'st bad'; st.textContent = '⚠️ ' + e.message; }
      } else if (t.dataset.pick) {
        const inp = $(t.dataset.pick);
        try {
          const r = await fetch('/api/pick', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode: 'dir', title: L('フォルダを選択', 'Choose a folder'), initial: inp.value || inp.placeholder }) }).then((x) => x.json());
          if (r.paths && r.paths[0]) { inp.value = r.paths[0]; inp.dispatchEvent(new Event('change')); }
        } catch { /* ignore */ }
      } else if (t.hasAttribute('data-x')) {
        if (first) await saveUser({ ui_lang: lang }).catch(() => {});   // 初回: 設定ファイルを作る（次からは出ない）
        bg.remove();
        if (first) location.reload();
      }
    });
  }

  function mountButton() {
    const st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tbset-btn';
    b.title = L('⚙️ 個人設定（表示言語・ライブラリ）', '⚙️ My settings (language, library)');
    b.setAttribute('translate', 'no');
    b.textContent = '⚙️';
    b.addEventListener('click', () => openSettings(false));
    I.button = b;
    const theme = document.getElementById('themeBtn');
    if (theme && theme.parentNode) {
      b.className += ' ' + theme.className;
      theme.parentNode.insertBefore(b, theme);
    } else {
      b.className += ' float';
      document.body.appendChild(b);
    }
  }

  async function boot() {
    mountButton();
    try {
      const auth = await fetch('/api/auth').then((r) => r.json());
      I.user = auth.user;
      if (!auth.user) { openLogin(auth); return; }     // 未ログイン → ログイン画面（閉じられない）
      I.button.innerHTML = `⚙️ <span class="nm">${h(auth.user)}</span>`;
      user = await fetch('/api/user').then((r) => r.json());
      const srv = user.settings && user.settings.ui_lang;
      if (srv && srv !== lang && !qLang) {            // 別のブラウザで変えた言語に合わせる
        try { localStorage.setItem(LS_KEY, srv); } catch { /* ignore */ }
        location.reload();
        return;
      }
      if (user.first_run) openSettings(true);
    } catch { /* サーバー停止中 */ }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
