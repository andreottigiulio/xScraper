/*
  xScraper — diagnosi della pagina
  Da incollare nella console DevTools di una pagina di X con i tweet visibili.
  Non serve tweetSaver: funziona da solo. Scarica xscraper-diagnosi.txt, il file
  che serve a chi mantiene lo script per capire se X ha cambiato struttura.
*/
(() => {
  const arts = [...document.querySelectorAll('article')];
  if (!arts.length) {
    console.error('Nessun <article> in pagina: apri x.com con i tweet visibili e riprova');
    return;
  }
  const a = arts[0];
  const q = (el, sel) => [...el.querySelectorAll(sel)];
  const uniq = arr => [...new Set(arr.filter(x => x !== null && x !== undefined && x !== ''))];

  const chain = [];
  for (let e = a, i = 0; e && i < 5; e = e.parentElement, i++) {
    chain.push(e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + [...e.classList].map(c => '.' + c).join(''));
  }

  const riepilogo = {
    url: location.href,
    titolo: document.title,
    browser: navigator.userAgent,
    quando: new Date().toISOString(),
    script: window.tweetSaver ? window.tweetSaver.version : 'non caricato',
    articleInPagina: arts.length,
    htmlLunghi: arts.slice(0, 4).map(x => x.outerHTML.length),
    timeDatetime: q(document, 'time[datetime]').length,
    attributiData: uniq(q(a, '*').flatMap(e => [...e.attributes].map(x => x.name).filter(n => n.startsWith('data-')))),
    testidNelTweet: uniq(q(a, '[data-testid]').map(e => e.getAttribute('data-testid'))),
    testidInPagina: uniq([...document.querySelectorAll('[data-testid]')].map(e => e.getAttribute('data-testid'))),
    classi: uniq(q(a, '*').flatMap(e => [...e.classList])).slice(0, 120),
    links: uniq(q(a, 'a').map(e => e.getAttribute('href'))).slice(0, 40),
    aria: uniq(q(a, '[aria-label]').map(e => e.getAttribute('aria-label'))).slice(0, 30),
    ruoli: uniq(q(a, '[role]').map(e => e.getAttribute('role'))),
    img: uniq(q(a, 'img').map(e => e.src)).slice(0, 10),
    video: q(a, 'video').map(v => ({ src: v.src, poster: v.getAttribute('poster') })),
    catenaGenitori: chain,
    testo: (a.innerText || '').replace(/\s+/g, ' ').slice(0, 600)
  };

  const file = [
    '=== RIEPILOGO ===',
    JSON.stringify(riepilogo, null, 1),
    '',
    '=== HTML COMPLETO ARTICLE #1 ===',
    a.outerHTML,
    '',
    '=== HTML COMPLETO ARTICLE #2 ===',
    arts[1] ? arts[1].outerHTML : '(nessun secondo article)'
  ].join('\n');

  // %s: senza di esso un %c dentro il markup verrebbe letto come direttiva della console
  console.log('%s', JSON.stringify(riepilogo, null, 1));

  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([file], { type: 'text/plain' }));
  link.download = 'xscraper-diagnosi.txt';
  document.body.appendChild(link);
  link.click();
  link.remove();
  console.log('scaricato xscraper-diagnosi.txt');
})();
