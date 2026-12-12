// Guarda a própria página no celular para abrir sem internet. Os dados NÃO passam por aqui
// (ficam no armazenamento da página). Subiu versão nova → mude VERSAO.
const VERSAO = 'agenda-20261212011059';
const ARQUIVOS = ['./', 'index.html', 'estilo.css', 'app.js', 'manifest.webmanifest', 'icone-192.png', 'icone-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSAO).then((c) => Promise.all(ARQUIVOS.map((u) => fetch(u, { cache: 'reload' }).then((r) => { if (!r.ok) throw new Error(u); return c.put(u, r); })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSAO).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;   // API do GitHub: direto, sem cache
  // abre na hora com o que está guardado e atualiza em segundo plano
  e.respondWith(caches.open(VERSAO).then(async (c) => {
    const guardado = await c.match(e.request, { ignoreSearch: true });
    const rede = fetch(e.request.url, { cache: 'reload' }).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => null);
    return guardado || (await rede) || new Response('Sem internet e a página ainda não foi guardada.', { status: 503 });
  }));
});
