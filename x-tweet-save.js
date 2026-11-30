/* x-tweet-save.js
 * Incolla tutto il file nella console DevTools di x.com (F12 -> Console), Invio.
 *
 * Tweet singoli: clicca i tweet da salvare, ESC per terminare.
 *
 * Ricerca / hashtag (tutti i risultati):
 *   await tweetSaver.saveAll({ mode: 'single' })              // un solo file con tutti i tweet
 *   await tweetSaver.saveAll({ mode: 'pager', perPage: 20 })  // file unico impaginato
 *   await tweetSaver.saveAll({ mode: 'files' })               // un file per tweet + indice impaginato + json
 *   opzioni: max (default 200), json (default true), download (default true)
 *   ESC durante la raccolta interrompe lo scroll e salva quello che ha gia' raccolto.
 *
 * Altri comandi: tweetSaver.collect() · tweetSaver.saveVisible() · tweetSaver.setTheme('#000000')
 *                tweetSaver.stop()
 */
(() => {
  /* ---------------------------- helpers ---------------------------- */

  const esc = s => String(s ?? '').replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const luminance = css => {
    const s = String(css || '').trim();
    let r, g, b;
    if (s.startsWith('#')) {
      let h = s.slice(1);
      if (h.length === 3) h = h.replace(/./g, c => c + c);
      if (h.length < 6) return 1;
      r = parseInt(h.slice(0, 2), 16);
      g = parseInt(h.slice(2, 4), 16);
      b = parseInt(h.slice(4, 6), 16);
    } else {
      const m = s.match(/-?[\d.]+/g);
      if (!m || m.length < 3) return 1;
      [r, g, b] = m.map(Number);
    }
    if ([r, g, b].some(Number.isNaN)) return 1;
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  };

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  const slugify = s => String(s || '').toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);

  const fmtDate = iso => {
    if (!iso) return '';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('it-IT');
  };

  const excerpt = (s, n) => {
    const t = String(s || '').replace(/\s+/g, ' ').trim();
    return t.length > n ? t.slice(0, n - 1) + '…' : t;
  };

  const METRIC_LABELS = { reply: 'risposte', retweet: 'repost', like: 'like', bookmark: 'salvataggi' };

  const metricsLine = metrics => Object.entries(metrics || {}).map(([k, v]) => {
    const num = (String(v).match(/\d+([.,]\d+)?/) || [String(v)])[0];
    return `${num} ${METRIC_LABELS[k] || k}`;
  }).join(' · ');

  const VERSION = '2026-11-30.2';
  let forcedBg = null;
  let debug = true;
  let capSeq = 0;
  const imgCache = new Map();

  const dlog = (...args) => console.log('%c[debug]', 'color:#71767b;font-weight:700', ...args);

  function blobToDataURL(blob) {
    return new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.onerror = () => rej(fr.error);
      fr.readAsDataURL(blob);
    });
  }

  async function fetchDataURL(url) {
    if (imgCache.has(url)) return imgCache.get(url);
    let out = null;
    try {
      const res = await fetch(url, { credentials: 'omit' });
      if (res.ok) out = await blobToDataURL(await res.blob());
    } catch { }
    imgCache.set(url, out);
    return out;
  }

  function downloadFile(name, content, type) {
    const blob = new Blob([content], { type: type + ';charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 20000);
  }

  function pageBackground(el) {
    for (let n = el; n; n = n.parentElement) {
      const c = getComputedStyle(n).backgroundColor;
      const m = (c || '').match(/-?[\d.]+/g);
      if (!m || m.length < 3) continue;
      const alpha = m.length > 3 ? Number(m[3]) : 1;
      if (alpha < 0.95) continue;
      return c;
    }
    return '#ffffff';
  }

  function searchQuery() {
    try {
      const q = new URL(location.href).searchParams.get('q');
      if (q) return q;
    } catch { }
    const tag = (location.pathname.match(/^\/hashtag\/([^/?#]+)/) || [])[1];
    if (tag) {
      try { return '#' + decodeURIComponent(tag); } catch { return '#' + tag; }
    }
    return (document.title || '').replace(/\s*[/|]\s*X$/, '').trim();
  }

  /* ---------------------------- capture ---------------------------- */

  const PROPS = `display position top right bottom left z-index float clear
box-sizing width height min-width min-height max-width max-height
margin-top margin-right margin-bottom margin-left
padding-top padding-right padding-bottom padding-left
flex flex-direction flex-wrap flex-grow flex-shrink flex-basis order
align-items align-self align-content justify-content justify-items justify-self
gap row-gap column-gap grid-template-columns grid-template-rows grid-auto-flow grid-column grid-row grid-area
overflow overflow-x overflow-y object-fit object-position
font-family font-size font-weight font-style line-height letter-spacing word-spacing
text-align text-decoration-line text-decoration-color text-transform text-indent text-shadow
white-space word-break overflow-wrap vertical-align direction
color background-color background-image background-position background-size background-repeat background-clip
border-top-width border-right-width border-bottom-width border-left-width
border-top-style border-right-style border-bottom-style border-left-style
border-top-color border-right-color border-bottom-color border-left-color
border-top-left-radius border-top-right-radius border-bottom-right-radius border-bottom-left-radius
box-shadow opacity transform transform-origin filter mix-blend-mode isolation
list-style-type -webkit-line-clamp -webkit-box-orient -webkit-text-fill-color -webkit-text-stroke
fill stroke stroke-width`.split(/\s+/).filter(Boolean);

  const PSEUDO_PROPS = ['content', 'display', 'position', 'top', 'right', 'bottom', 'left',
    'font-family', 'font-size', 'font-style', 'font-weight', 'line-height', 'color',
    'background', 'width', 'height', 'margin', 'padding', 'border', 'border-radius',
    'transform', 'vertical-align'];

  function buildDoc({ title, bg, fg, rules = [], css = '', head = '', body }) {
    const dark = luminance(bg) <= 0.5;
    return `<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${head}
<style>
  *{box-sizing:border-box}
  html{color-scheme:${dark ? 'dark' : 'light'}}
  html,body{margin:0;padding:0}
  body{background:${bg};color:${fg};padding:24px 16px;display:flex;justify-content:center;
       font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
  .wrap{width:100%;max-width:600px}
  .foot{margin-top:16px;font-size:12px;line-height:1.5;opacity:.6;word-break:break-word}
  .foot a{color:inherit}
${css}
${rules.join('\n')}
</style>
</head>
<body>
<div class="wrap">
${body}
</div>
</body>
</html>`;
  }

  /* --------------------- struttura e metadati --------------------- */

  /*
    X serve due markup diversi a gruppi di account (test A/B):
      "classica" -> article[data-testid="tweet"], time[datetime], data-testid sui pulsanti
      "nuova"    -> classi Tailwind, data-post-avatar, data-engagement-action,
                    nessun data-testid e nessun time[datetime]
    I metadati si leggono con un fallback per struttura: se nessuno dei due pattern
    corrisponde, structureOf() torna null e la pagina va diagnosticata con diagnosi.js.
  */
  function structureOf(article) {
    if (article.matches('article[data-testid="tweet"]') || article.querySelector('time[datetime]')) return 'classica';
    if (article.querySelector('[data-post-avatar]') && article.querySelector('[data-engagement-action]')) return 'nuova';
    return null;
  }

  function statusUrl(article) {
    const fromTime = article.querySelector('time[datetime]')?.closest('a')?.href;
    if (fromTime) return fromTime.replace(/\/analytics\/?$/, '');
    const hit = [...article.querySelectorAll('a[href]')]
      .map(a => a.href)
      .find(h => /\/status\/\d+(\/analytics\/?)?([?#]|$)/.test(h));
    return hit ? hit.replace(/\/analytics\/?$/, '').split(/[?#]/)[0] : '';
  }

  // l'id del post e' uno snowflake: i primi bit sono il timestamp di creazione in ms
  function isoFromId(id) {
    if (!/^\d{15,20}$/.test(String(id))) return '';
    try { return new Date(Number(BigInt(id) >> 22n) + 1288834974657).toISOString(); } catch { return ''; }
  }

  function authorOf(article, url) {
    const src = article.querySelector('[data-testid="User-Name"]') || article.querySelector('.x-middot-group');
    const lines = (src?.innerText || '').split('\n').map(s => s.trim()).filter(Boolean);
    let handle = lines.find(s => /^@[A-Za-z0-9_]{1,15}$/.test(s)) || '';
    if (!handle) {
      const m = url.match(/\/([A-Za-z0-9_]+)\/status\/\d+/);
      if (m) handle = '@' + m[1];
    }
    const name = (article.querySelector('.x-middot-group [class*="font-bold"]')?.innerText || '').trim()
      || lines.find(s => !s.startsWith('@')) || '';
    return { name, handle };
  }

  function textOf(article) {
    const el = article.querySelector('[data-testid="tweetText"]')
      || article.querySelector('div[dir="auto"][class*="whitespace-pre-wrap"]');
    return el?.innerText || '';
  }

  function metricOf(article, key) {
    const el = article.querySelector(`[data-testid="${key}"]`) || article.querySelector(`[data-engagement-action="${key}"]`);
    if (!el) return '';
    const num = el.querySelector('.x-animated-count-visual')?.innerText?.trim();
    return num || (el.getAttribute('aria-label') || el.innerText || '').trim();
  }

  function isPromoted(article) {
    if (article.querySelector('[data-testid="placementTracking"]')) return true;
    return /\b(Annuncio|Ad|Promoted|Sponsorizzato|Boosted)\b/i.test(article.querySelector('.x-middot-group')?.innerText || '');
  }

  async function capture(article, { download: doDownload = true, doc: wantDoc = doDownload, bg = null, verbose = debug } = {}) {
    const clone = article.cloneNode(true);
    const rules = [];
    const seq = capSeq++;
    const stats = { nodes: 0, imgs: 0, inline: 0, remote: 0, videos: 0 };
    const t0 = performance.now();
    let uid = 0;

    // 1. stili calcolati inline (sovrascrivono qualsiasi CSS esterno)
    (function inline(a, b) {
      stats.nodes++;
      const cs = getComputedStyle(a);
      let decl = '';
      for (const p of PROPS) decl += `${p}:${cs.getPropertyValue(p)};`;
      b.setAttribute('style', decl);

      for (const which of ['::before', '::after']) {
        const ps = getComputedStyle(a, which);
        const content = ps.getPropertyValue('content');
        if (content && content !== 'none' && content !== 'normal') {
          const attr = which === '::before' ? 'data-b' : 'data-a';
          const key = `p${seq}_${uid++}`;
          b.setAttribute(attr, key);
          let r = `[${attr}="${key}"]${which}{`;
          for (const p of PSEUDO_PROPS) r += `${p}:${ps.getPropertyValue(p)};`;
          rules.push(r + '}');
        }
      }
      for (let i = 0; i < a.children.length; i++) inline(a.children[i], b.children[i]);
    })(article, clone);

    // 2. immagini -> data URL (avatar, foto, emoji); la cache evita di riscaricare lo stesso avatar
    const srcImgs = article.querySelectorAll('img');
    const dstImgs = clone.querySelectorAll('img');
    await Promise.all([...srcImgs].map(async (img, i) => {
      const dst = dstImgs[i];
      if (!dst) return;
      ['srcset', 'crossorigin', 'loading', 'decoding'].forEach(k => dst.removeAttribute(k));
      const raw = img.currentSrc || img.src;
      stats.imgs++;
      if (!raw) { stats.remote++; return; }
      if (raw.startsWith('data:')) { stats.inline++; dst.setAttribute('src', raw); return; }

      let u;
      try { u = new URL(raw, location.href); } catch { stats.remote++; return; }
      const candidates = [];
      const orig = new URL(u.href);
      if (orig.searchParams.has('name')) {
        orig.searchParams.set('name', 'orig');
        candidates.push(orig.href);
      }
      candidates.push(u.href);

      for (const cand of candidates) {
        const data = await fetchDataURL(cand);
        if (data) { stats.inline++; dst.setAttribute('src', data); return; }
      }
      stats.remote++;
      dst.setAttribute('src', u.href);
    }));

    // 3. video: il file e' un blob non recuperabile -> uso il poster
    const liveVideos = article.querySelectorAll('video');
    stats.videos = liveVideos.length;
    clone.querySelectorAll('video').forEach((v, i) => {
      const poster = liveVideos[i]?.getAttribute('poster') || v.getAttribute('poster');
      const box = document.createElement('div');
      box.setAttribute('style', v.getAttribute('style') || '');
      const img = document.createElement('img');
      img.setAttribute('style', 'display:block;width:100%;height:100%;object-fit:cover;');
      if (poster) {
        img.setAttribute('src', poster);
        fetchDataURL(poster).then(d => { if (d) img.setAttribute('src', d); });
      }
      box.appendChild(img);
      v.replaceWith(box);
    });

    // 4. link assoluti
    clone.querySelectorAll('a[href]').forEach(a => {
      try { a.setAttribute('href', new URL(a.getAttribute('href'), location.href).href); } catch {}
    });

    // 5. metadati
    const structure = structureOf(article);
    const url = statusUrl(article) || location.href;
    const id = (url.match(/status\/(\d+)/) || [])[1] || `tmp-${seq}`;
    const { name, handle } = authorOf(article, url);
    const text = textOf(article);
    const datetime = article.querySelector('time[datetime]')?.getAttribute('datetime') || isoFromId(id);

    const metrics = {};
    for (const k of ['reply', 'retweet', 'like', 'bookmark']) {
      const v = metricOf(article, k);
      if (v) metrics[k] = v;
    }

    const meta = { id, url, author: name, handle, datetime, text, metrics, structure, captured: new Date().toISOString() };
    if (!structure) console.warn('struttura del tweet non riconosciuta: il file verra salvato ma i metadati potrebbero essere vuoti (usa diagnosi.js)');
    const fname = `x-${(handle || 'tweet').replace(/^@/, '').replace(/[^A-Za-z0-9_]/g, '')}-${id}.html`;
    const result = { meta, bodyHtml: clone.outerHTML, rules, fname };

    if (wantDoc) {
      const background = bg || forcedBg || pageBackground(article);
      const fg = luminance(background) <= 0.5 ? '#e7e9ea' : '#0f1419';
      result.doc = buildDoc({
        title: `${name}${handle ? ' ' + handle : ''}`.trim(),
        bg: background,
        fg,
        rules,
        head: `<meta name="x-source" content="${esc(url)}">
<meta name="x-author" content="${esc(name)}">
<meta name="x-handle" content="${esc(handle)}">
<meta name="x-published" content="${esc(datetime)}">
<meta name="x-captured" content="${meta.captured}">
<meta name="description" content="${esc(text)}">`,
        body: `${clone.outerHTML}
<p class="foot">Sorgente: <a href="${esc(url)}">${esc(url)}</a><br>Salvato il ${esc(fmtDate(meta.captured))}</p>`,
      });
      if (doDownload) downloadFile(fname, result.doc, 'text/html');
    }

    if (verbose) {
      const kb = Math.round((result.doc || clone.outerHTML).length / 1024);
      const warns = [];
      if (stats.remote) warns.push(`${stats.remote} img non incorporate`);
      if (stats.videos) warns.push(`${stats.videos} video -> poster`);
      if (!text) warns.push('TESTO VUOTO: selettori cambiati?');
      if (!name && !handle) warns.push('AUTORE VUOTO: selettori cambiati?');
      if (!structure) warns.push('STRUTTURA IGNOTA: guarda diagnosi.js');
      dlog(`${fname} · ${structure || '?'} · ${stats.nodes} nodi · img ${stats.inline}/${stats.imgs} · ${rules.length} pseudo` +
        ` · ${kb} KB · ${Math.round(performance.now() - t0)} ms` +
        (warns.length ? ' · ⚠ ' + warns.join(' · ') : ''));
    }
    return result;
  }

  /* ---------------------------- raccolta ---------------------------- */

  function tweetKey(article) {
    const url = statusUrl(article);
    const id = (url.match(/status\/(\d+)/) || [])[1];
    if (id) return id;
    if (url) return url;
    return 'txt:' + (article.innerText || '').slice(0, 120);
  }

  async function collect({ max = 200, skipAds = true, debug: perItem = false } = {}) {
    const items = [];
    const seen = new Set();
    if (!tweetArticles().length) {
      reportStructures();
      return items;
    }

    let cancelled = false;
    const onEsc = e => { if (e.key === 'Escape') { cancelled = true; } };
    window.addEventListener('keydown', onEsc, true);

    let idle = 0;
    let lastCount = 0;
    let lastHeight = 0;

    try {
      while (!cancelled && items.length < max) {
        for (const a of tweetArticles()) {
          if (items.length >= max || cancelled) break;
          if (skipAds && isPromoted(a)) continue;
          const key = tweetKey(a);
          if (seen.has(key)) continue;
          seen.add(key);
          try {
            items.push(await capture(a, { download: false, doc: false, verbose: perItem }));
          } catch (err) {
            console.error('tweet saltato', err);
          }
        }

        console.log(`raccolti ${items.length} tweet`);

        const h = document.documentElement.scrollHeight;
        if (items.length === lastCount && h === lastHeight) idle++; else idle = 0;
        lastCount = items.length;
        lastHeight = h;
        if (idle >= 4) break;

        window.scrollTo(0, document.documentElement.scrollHeight);
        await sleep(900 + Math.random() * 500);
      }
    } finally {
      window.removeEventListener('keydown', onEsc, true);
    }

    if (cancelled) console.log('raccolta interrotta da ESC');
    return items;
  }

  /* ---------------------------- export ---------------------------- */

  function pagerScript(perPage) {
    return `<div id="pager"></div>
<script>
(function () {
  var per = ${perPage};
  var items = [].slice.call(document.querySelectorAll('.pg-item'));
  var pages = Math.max(1, Math.ceil(items.length / per));
  var page = 1;
  var bar = document.getElementById('pager');
  var sizes = [10, 20, 50, 100];
  if (sizes.indexOf(per) < 0) sizes.push(per);
  sizes.sort(function (a, b) { return a - b; });

  function draw() {
    items.forEach(function (el, i) {
      el.hidden = !(i >= (page - 1) * per && i < page * per);
    });
    bar.innerHTML = '';
    if (items.length > per) {
      bar.appendChild(mkbtn('‹', page - 1, page > 1));
      var s = document.createElement('span');
      s.textContent = page + ' / ' + pages;
      bar.appendChild(s);
      bar.appendChild(mkbtn('›', page + 1, page < pages));
    }
    var sel = document.createElement('select');
    sizes.forEach(function (n) {
      var o = document.createElement('option');
      o.value = n;
      o.textContent = n + ' per pagina';
      if (n === per) o.selected = true;
      sel.appendChild(o);
    });
    sel.onchange = function () { per = +sel.value; page = 1; draw(); };
    bar.appendChild(sel);
    var tot = document.createElement('span');
    tot.textContent = items.length + ' tweet';
    bar.appendChild(tot);
  }

  function mkbtn(label, to, on) {
    var b = document.createElement('button');
    b.textContent = label;
    b.disabled = !on;
    b.onclick = function () { page = to; draw(); window.scrollTo(0, 0); };
    return b;
  }

  draw();
})();
</script>`;
  }

  const PAGER_CSS = `#pager{display:flex;gap:8px;align-items:center;justify-content:center;margin:24px 0 8px;font-size:13px;flex-wrap:wrap}
#pager button{background:transparent;border:1px solid currentColor;color:inherit;border-radius:999px;padding:3px 12px;cursor:pointer;font:inherit;opacity:.85}
#pager button:disabled{opacity:.3;cursor:default}
#pager select{background:transparent;color:inherit;border:1px solid currentColor;border-radius:6px;padding:3px 6px;font:inherit}
.hdr{margin:0 0 20px}
.hdr h1{margin:0 0 4px;font-size:20px;line-height:1.25;font-weight:700}
.hdr p{margin:0;font-size:13px;opacity:.65}
.hdr a{color:inherit}`;

  const CATALOG_CSS = `${PAGER_CSS}
.cat-item{display:block;padding:14px 0;border-bottom:1px solid rgba(128,128,128,.35);color:inherit;text-decoration:none}
.cat-item:hover{opacity:.85}
.cat-item:hover .who{text-decoration:underline}
.cat-item .who{font-weight:700;font-size:15px}
.cat-item .who .at{font-weight:400;opacity:.6}
.cat-item .meta{font-size:12px;opacity:.6;margin-top:2px}
.cat-item .txt{margin-top:6px;font-size:14px;line-height:1.45;white-space:pre-wrap}`;

  function headerBlock({ title, count, sourceUrl, extra = '' }) {
    return `<header class="hdr">
  <h1>${esc(title)}</h1>
  <p>${count} tweet · salvati il ${esc(new Date().toLocaleString('it-IT'))}${extra} · <a href="${esc(sourceUrl)}">apri su X</a></p>
</header>`;
  }

  function buildSinglePage(items, { title, bg, fg, sourceUrl }) {
    const body = `${headerBlock({ title, count: items.length, sourceUrl })}
${items.map(it => it.bodyHtml).join('\n')}
<p class="foot">Sorgente: <a href="${esc(sourceUrl)}">${esc(sourceUrl)}</a></p>`;
    return buildDoc({ title: `${title} (${items.length} tweet)`, bg, fg, rules: items.flatMap(i => i.rules), body });
  }

  function buildPagerPage(items, { title, bg, fg, sourceUrl, perPage }) {
    const body = `${headerBlock({ title, count: items.length, sourceUrl })}
${items.map(it => `<div class="pg-item" id="t-${esc(it.meta.id)}">${it.bodyHtml}</div>`).join('\n')}
${pagerScript(perPage)}
<p class="foot">Sorgente: <a href="${esc(sourceUrl)}">${esc(sourceUrl)}</a></p>`;
    return buildDoc({
      title: `${title} (${items.length} tweet)`,
      bg, fg, css: PAGER_CSS,
      rules: items.flatMap(i => i.rules),
      body,
    });
  }

  function buildCatalogPage(items, { title, bg, fg, sourceUrl, perPage, jsonName }) {
    const rows = items.map(it => {
      const m = it.meta;
      return `<a class="cat-item pg-item" href="${esc(it.name || it.fname)}">
  <div class="who">${esc(m.author)} <span class="at">${esc(m.handle)}</span></div>
  <div class="meta">${esc(fmtDate(m.datetime))}${metricsLine(m.metrics) ? ' · ' + esc(metricsLine(m.metrics)) : ''}</div>
  <div class="txt">${esc(excerpt(m.text, 240))}</div>
</a>`;
    }).join('\n');

    const data = JSON.stringify(items.map(i => i.meta)).replace(/</g, '\\u003c');
    const body = `${headerBlock({ title, count: items.length, sourceUrl, extra: ' · clicca un tweet per aprire il file' })}
${rows}
${pagerScript(perPage)}
<p class="foot">Indice di ${items.length} tweet${jsonName ? ` · dati completi in <code>${esc(jsonName)}</code>` : ''}</p>
<script type="application/json" id="x-data">${data}</script>`;
    return buildDoc({ title: `Indice: ${title}`, bg, fg, css: CATALOG_CSS, body });
  }

  async function saveAll({ mode = 'single', perPage = 20, max = 200, json = true, download = true, skipAds = true, debug: perItem = false } = {}) {
    const bg = forcedBg || pageBackground(tweetArticles()[0] || document.body);
    const fg = luminance(bg) <= 0.5 ? '#e7e9ea' : '#0f1419';
    const query = searchQuery();
    const slug = slugify(query) || 'x';
    const sourceUrl = location.href;

    const items = await collect({ max, skipAds, debug: perItem });
    if (!items.length) {
      console.warn('Nessun tweet raccolto: nessun file scritto');
      return { count: 0, files: [] };
    }

    const title = query || 'Tweet salvati';
    const metas = items.map(i => i.meta);
    const jsonName = json ? `dati-${slug}.json` : '';
    const files = [];

    if (mode === 'files') {
      items.forEach((it, i) => { it.name = `${String(i + 1).padStart(4, '0')}-${it.fname}`; });

      for (const it of items) {
        files.push({
          name: it.name,
          type: 'text/html',
          content: buildDoc({
            title: `${it.meta.author} ${it.meta.handle}`.trim(),
            bg, fg, rules: it.rules,
            head: `<meta name="x-source" content="${esc(it.meta.url)}">
<meta name="x-published" content="${esc(it.meta.datetime)}">
<meta name="description" content="${esc(it.meta.text)}">`,
            body: `${it.bodyHtml}
<p class="foot">Sorgente: <a href="${esc(it.meta.url)}">${esc(it.meta.url)}</a><br>Salvato il ${esc(fmtDate(it.meta.captured))}</p>`,
          }),
        });
      }
      files.push({
        name: `indice-${slug}.html`,
        type: 'text/html',
        content: buildCatalogPage(items, { title, bg, fg, sourceUrl, perPage, jsonName }),
      });
    } else {
      const content = mode === 'pager'
        ? buildPagerPage(items, { title, bg, fg, sourceUrl, perPage })
        : buildSinglePage(items, { title, bg, fg, sourceUrl });
      files.push({ name: `${slug}-${items.length}tweet.html`, type: 'text/html', content });
    }

    if (json) {
      files.push({ name: jsonName, type: 'application/json', content: JSON.stringify(metas, null, 2) });
    }

    if (download) {
      const bulk = files.length > 1;
      if (bulk) console.log('Chrome/Edge chiedera\' di consentire piu\' download: accetta una volta sola');
      for (const f of files) {
        downloadFile(f.name, f.content, f.type);
        await sleep(150);
      }
    }

    console.log(`%c${items.length} tweet salvati in ${files.length} file`,
      'background:#00ba7c;color:#000;padding:2px 6px;border-radius:4px;font-weight:600');
    return { count: items.length, files };
  }

  /* ---------------------------- interazione ---------------------------- */

  const isTweetEl = a => structureOf(a) !== null;

  // un tweet citato ha un <article> dentro l'altro: si tiene solo il contenitore
  function tweetArticles(root = document) {
    const found = [...root.querySelectorAll('article')].filter(isTweetEl);
    return found.filter(a => !found.some(o => o !== a && o.contains(a)));
  }

  function scanStructures(root = document) {
    const out = { articles: 0, classica: 0, nuova: 0, ignota: 0 };
    for (const a of root.querySelectorAll('article')) {
      out.articles++;
      const s = structureOf(a);
      out[s || 'ignota']++;
    }
    return out;
  }

  function articleAt(x, y) {
    let best = null, bestArea = 0;
    for (const a of tweetArticles()) {
      const r = a.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        const area = r.width * r.height;
        if (area > bestArea) { best = a; bestArea = area; }
      }
    }
    return best;
  }

  function findTweet(e) {
    const direct = e.target?.closest?.('article');
    if (direct && isTweetEl(direct)) return direct;
    return articleAt(e.clientX, e.clientY);
  }

  let active = false;

  async function onClick(e) {
    if (e.button !== 0) return;
    const art = findTweet(e);
    if (!art) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    art.style.outline = '2px solid #f59e0b';
    try {
      const { fname, meta } = await capture(art);
      art.style.outline = '2px solid #00ba7c';
      console.log(`%c salvato ${fname}`, 'color:#00ba7c', meta.url);
    } catch (err) {
      art.style.outline = '2px solid #f4212e';
      console.error('salvataggio fallito', err);
    }
  }

  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); stop(); }
  }

  function reportStructures() {
    const s = scanStructures();
    const ok = s.classica + s.nuova;
    if (ok) {
      const parti = [s.classica ? `${s.classica} classica` : '', s.nuova ? `${s.nuova} nuova` : ''].filter(Boolean);
      console.log(`riconosciuti ${ok} tweet (${parti.join(' + ')})`);
      if (s.ignota) console.log(`${s.ignota} <article> senza cartellini di tweet: di solito sono menu e banner, normale`);
      return 'ok';
    }
    if (s.articles) {
      console.error(`STRUTTURA NON SUPPORTATA: ${s.articles} <article> in pagina, ma nessuno ha i cartellini che so leggere. Struttura classica = data-testid="tweet" o <time datetime>; struttura nuova = data-post-avatar + data-engagement-action. X ne ha pubblicata un'altra: incolla diagnosi.js in console e manda xscraper-diagnosi.txt che scarica.`);
      return 'unsupported';
    }
    console.error("NESSUN TWEET IN PAGINA: non c'è nessun <article>. Controlla di essere su x.com logato con i risultati visibili; se la pagina stava ancora caricando, riprova con tweetSaver.start()");
    return 'loading';
  }

  function start() {
    if (active) return;
    active = true;
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
    console.log(`%cTweet Saver ${VERSION} attivo — clicca i tweet da salvare, ESC per terminare`,
      'background:#00ba7c;color:#000;padding:2px 6px;border-radius:4px;font-weight:600');
    if (reportStructures() === 'loading') setTimeout(() => { if (active) reportStructures(); }, 1500);
    console.log('Se qualcosa non va: tweetSaver.diagnose()');
  }

  function stop() {
    if (!active) return;
    active = false;
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKey, true);
    console.log('Tweet Saver disattivato');
  }

  async function saveVisible() {
    const seen = new Set();
    let n = 0;
    for (const a of tweetArticles()) {
      const k = tweetKey(a);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      try { await capture(a); n++; } catch (err) { console.error(err); }
      await sleep(300);
    }
    console.log(`Salvati ${n} tweet visibili`);
  }

  function setTheme(color) {
    forcedBg = color || null;
    console.log(forcedBg ? `Sfondo forzato: ${forcedBg}` : 'Sfondo: rilevato automaticamente dal tema di x.com');
  }

  function diagnose() {
    const arts = [...document.querySelectorAll('article')];
    const tweets = tweetArticles();
    const testids = new Map();
    document.querySelectorAll('[data-testid]').forEach(e => {
      const v = e.getAttribute('data-testid');
      testids.set(v, (testids.get(v) || 0) + 1);
    });
    const top = [...testids.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25)
      .map(([k, v]) => `${k}:${v}`).join(', ');
    const sample = tweets[0]
      ? tweets[0].outerHTML.replace(/\s+/g, ' ').slice(0, 600)
      : (arts[0] ? arts[0].outerHTML.replace(/\s+/g, ' ').slice(0, 600) : '(nessun <article> nel DOM)');

    const s = scanStructures();
    const report = [
      `xScraper ${VERSION} · ${new Date().toISOString()}`,
      `url: ${location.href}`,
      `titolo: ${document.title}`,
      `browser: ${navigator.userAgent}`,
      `<article>: ${s.articles} · riconosciuti ${s.classica + s.nuova} (classica ${s.classica}, nuova ${s.nuova}, ignoti ${s.ignota})`,
      `time[datetime]: ${document.querySelectorAll('time[datetime]').length} · data-post-avatar: ${document.querySelectorAll('[data-post-avatar]').length} · data-engagement-action: ${document.querySelectorAll('[data-engagement-action]').length}`,
      `data-testid piu comuni: ${top || '(nessuno)'}`,
      `sfondo rilevato: ${pageBackground(tweets[0] || arts[0] || document.body)} · click attivo: ${active} · debug: ${debug}`,
      '',
      '--- frammento di un tweet (primi 600 caratteri) ---',
      sample,
    ].join('\n');

    // %s evita che un %c nel markup del tweet venga interpretato come direttiva
    console.log('%s', report);
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(report)
        .then(() => console.log('report copiato negli appunti'))
        .catch(() => console.log('appunti bloccati: seleziona il report qui sopra e copialo'));
    }
    return report;
  }

  const api = { save: capture, saveVisible, collect, saveAll, setTheme, diagnose, start, stop, version: VERSION };
  Object.defineProperty(api, 'debug', {
    get: () => debug,
    set: v => {
      debug = !!v;
      console.log(`debug ${debug ? 'attivo: un rigo di dettagli per ogni tweet salvato' : 'disattivo: solo i messaggi essenziali'}`);
    },
    enumerable: true,
  });

  window.tweetSaver = api;
  start();
})();
