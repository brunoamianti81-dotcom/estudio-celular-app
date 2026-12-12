'use strict';
// Agenda do Estúdio no celular.
// Lê a agenda que o Mac publica (leitura/agenda.json) e deixa "bilhetes" (entrada/<id>.json) num
// repositório privado do GitHub; o Mac aplica os bilhetes nos arquivos de verdade.
// Sem internet: mostra a última agenda guardada e segura o que você adicionar até conseguir enviar.

const BUILD = '12/12 01:10';

/* ---------- datas e textos ---------- */
const DIA = 864e5;
const DSEM = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const pad = (n) => String(n).padStart(2, '0');
const hoje0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const deIso = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const diasAte = (s) => Math.round((deIso(s) - hoje0()) / DIA);
const fmtData = (s) => { const d = deIso(s); return `${d.getDate()}/${d.getMonth() + 1}`; };
const fmtDia = (s) => `${DSEM[deIso(s).getDay()].toLowerCase()} ${fmtData(s)}`;
const fmtHora = (h) => { if (!h) return ''; const [a, b] = h.split(':'); return `${Number(a)}h${b === '00' ? '' : b}`; };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (n) => { const f = Number(n || 0) % 1 ? 2 : 0; return 'R$ ' + Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: f, maximumFractionDigits: f }); };

// "1.500,50" → 1500.5 · vazio → 0 · inválido → null
function parseValor(txt) {
  let t = String(txt || '').replace(/r\$|\s/gi, '');
  if (!t) return 0;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  const n = Number(t);
  return isNaN(n) || n < 0 ? null : Math.round(n * 100) / 100;
}

// Cores de estado (as mesmas dos widgets): vermelho = agora/atrasado, âmbar = em breve, cinza = informativo.
function quando(s, hora) {
  const d = diasAte(s), h = hora ? ' · ' + fmtHora(hora) : '';
  if (d < 0) return { txt: `atrasado ${-d}d`, cls: 'verm' };
  if (d === 0) return { txt: 'hoje' + h, cls: 'verm' };
  if (d === 1) return { txt: 'amanhã' + h, cls: 'ambar' };
  if (d <= 3) return { txt: `${fmtDia(s)}${h} (em ${d} dias)`, cls: 'ambar' };
  return { txt: fmtDia(s) + h, cls: 'suave' };
}
function prazoPend(s) {
  const n = diasAte(s);
  if (n < -1) return { txt: `atrasada ${-n} dias`, cls: 'verm' };
  if (n === -1) return { txt: 'venceu ontem', cls: 'verm' };
  if (n === 0) return { txt: 'hoje', cls: 'verm' };
  if (n === 1) return { txt: 'amanhã', cls: 'ambar' };
  if (n <= 3) return { txt: `${fmtDia(s)} · ${n} dias`, cls: 'ambar' };
  return { txt: fmtDia(s), cls: 'suave' };
}
function idadeTxt(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return 'agora';
  if (m < 60) return `há ${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `há ${h} h` : `há ${Math.floor(h / 24)} d`;
}

/* ---------- regras iguais às dos widgets ---------- */
const ETAPAS = ['reuniao', 'fotografar', 'editar', 'entregar', 'entregue'];
const ETAPA_TXT = { reuniao: 'reunião', fotografar: 'fotografar', editar: 'editar', entregar: 'pra entregar', entregue: 'entregue' };
const SECOES = [{ id: 'entrega', nome: 'Entregas' }, { id: 'trabalho', nome: 'Trabalho' }, { id: 'pessoal', nome: 'Pessoal' }];
const FORMATOS = ['Feed', 'Carrossel', 'Reels', 'Story'];
const entregaDe = (j) => j.entrega || j.prazo || null;
const saldo = (j) => Math.max(0, (j.valor || 0) - (j.recebido || 0));
function proxima(j) {
  if (j.etapa === 'reuniao' && j.reuniao) return { tipo: 'reuniao', data: j.reuniao, hora: j.reuniaoHora };
  if (['reuniao', 'fotografar'].includes(j.etapa) && j.ensaio) return { tipo: 'ensaio', data: j.ensaio, hora: j.ensaioHora };
  const e = entregaDe(j);
  return e ? { tipo: 'entrega', data: e, hora: j.entregaHora } : (j.ensaio ? { tipo: 'ensaio', data: j.ensaio, hora: j.ensaioHora } : null);
}

/* ---------- bilhetes ---------- */
const novoId = () => 'b-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6).padEnd(4, '0');
const bilhete = (tipo, campos) => ({ v: 1, id: novoId(), criado: new Date().toISOString(), tipo, ...campos });
const itemId = (b) => 'c' + b.id.slice(2);   // o Mac usa a mesma regra
// Impressão digital de uma anotação (FNV-1a 32 bits): a edição só entra no Mac se a nota ainda estiver como o celular viu. Igual à do sincroniza.py.
const impressao = (t, x, c) => { const s = (t || '') + '\0' + (x || '') + '\0' + (c || ''); let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); };

// Agenda como o Mac publicou + o que ainda não chegou lá (a enviar / enviado e aguardando o Mac).
function visao(snap, enviados, fila) {
  const s = snap || { jobs: [], pendencias: [], posts: [], ideias: [], estudo: [], notas: [], compras: [], lugares: [] };
  const jobs = s.jobs.map((x) => ({ ...x })), pend = s.pendencias.map((x) => ({ ...x }));
  const posts = s.posts.map((x) => ({ ...x })), ideias = s.ideias.map((x) => ({ ...x })), estudo = (s.estudo || []).map((x) => ({ ...x })), notas = (s.notas || []).map((x) => ({ ...x })), compras = (s.compras || []).map((x) => ({ ...x })), lugares = (s.lugares || []).map((x) => ({ ...x }));
  const tem = (l, id) => l.some((x) => x.id === id);
  const todos = [...enviados.map((e) => ({ b: e.b, local: 'enviado' })), ...fila.map((b) => ({ b, local: 'a enviar' }))];
  for (const { b, local } of todos) {
    const id = itemId(b);
    if (b.tipo === 'pendencia' && !tem(pend, id)) pend.push({ id, texto: b.texto, cat: b.cat, prazo: b.prazo, feito: null, prioridade: !!b.prioridade, local });
    else if (b.tipo === 'trabalho' && !tem(jobs, id)) jobs.push({ id, nome: b.nome, etapa: b.etapa, reuniao: b.reuniao, reuniaoHora: b.reuniaoHora, ensaio: b.ensaio,
      ensaioHora: b.ensaioHora, entrega: b.entrega, entregaHora: b.entregaHora, descricao: b.descricao, valor: b.valor || 0, recebido: b.sinal || 0, local });
    else if (b.tipo === 'post' && !tem(posts, id)) posts.push({ id, data: b.data, tipo: b.formato, titulo: b.titulo, status: 'editando', local });
    else if (b.tipo === 'ideia' && !tem(ideias, id)) ideias.push({ id, texto: b.texto, cat: b.cat || '', criado: String(b.criado || '').slice(0, 10), local });
    else if (b.tipo === 'estudo' && !tem(estudo, id)) estudo.push({ id, texto: b.texto, cat: b.cat || '', criado: String(b.criado || '').slice(0, 10), local });
    else if (b.tipo === 'lugar' && !tem(lugares, id)) lugares.push({ id, texto: b.texto, cat: b.cat || '', criado: String(b.criado || '').slice(0, 10), local });
    else if (b.tipo === 'nota' && !tem(notas, id)) notas.push({ id, titulo: b.titulo || '', texto: b.texto || '', cat: b.cat || '', criado: String(b.criado || '').slice(0, 10), local });
    else if (b.tipo === 'nota-edita') { const n = notas.find((x) => x.id === b.alvo); if (n) { n.titulo = b.titulo || ''; n.texto = b.texto || ''; n.cat = b.cat || ''; n.local = local; } }
    else if (b.tipo === 'compra' && !tem(compras, id)) compras.push({ id, texto: b.texto, cat: b.cat === 'equip' ? 'equip' : 'dia', feito: null, local });
    else if (b.tipo === 'compra-feita') { const it = compras.find((x) => x.id === b.alvo); if (it) { it.feito = b.feito ? Date.now() : null; it.local = local; } }
    else if (b.tipo === 'feita') { const it = pend.find((x) => x.id === b.alvo); if (it) { it.feito = b.feito ? Date.now() : null; it.local = local; } }
  }
  return { jobs, pend, posts, ideias, estudo, notas, compras, lugares };
}

// Quando o Mac já refletiu o que mandamos, o aviso "aguardando o Mac" sai.
function podar(enviados, snap) {
  if (!snap) return enviados;
  const s = snap;
  return enviados.filter((e) => {
    if (Date.now() - e.em > 36e5 * 24) return false;
    const b = e.b, id = itemId(b);
    if (b.tipo === 'pendencia') return !s.pendencias.some((x) => x.id === id);
    if (b.tipo === 'trabalho') return !s.jobs.some((x) => x.id === id);
    if (b.tipo === 'post') return !s.posts.some((x) => x.id === id);
    if (b.tipo === 'ideia') return !s.ideias.some((x) => x.id === id);
    if (b.tipo === 'estudo') return !(s.estudo || []).some((x) => x.id === id);
    if (b.tipo === 'lugar') return !(s.lugares || []).some((x) => x.id === id);
    if (b.tipo === 'nota') return !(s.notas || []).some((x) => x.id === id);
    if (b.tipo === 'nota-edita') { const n = (s.notas || []).find((x) => x.id === b.alvo); return !((n && impressao(n.titulo, n.texto, n.cat) === impressao(b.titulo, b.texto, b.cat)) || (s.notas || []).some((x) => x.id === id)); }
    if (b.tipo === 'compra') return !(s.compras || []).some((x) => x.id === id);
    if (b.tipo === 'compra-feita') { const it = (s.compras || []).find((x) => x.id === b.alvo); return !!it && (!!it.feito) !== b.feito; }
    if (b.tipo === 'feita') { const it = s.pendencias.find((x) => x.id === b.alvo); return !!it && (!!it.feito) !== b.feito; }
    return false;
  });
}

// Eventos do calendário por dia.
function eventosPorDia(v) {
  const m = {}, add = (dia, e) => { if (dia) (m[dia] = m[dia] || []).push(e); };
  const passou = (j, tipo) => ETAPAS.indexOf(j.etapa) > ETAPAS.indexOf(tipo === 'reuniao' ? 'reuniao' : tipo === 'ensaio' ? 'fotografar' : 'entregar');
  for (const j of v.jobs) {
    if (j.etapa === 'entregue' && !saldo(j)) continue;
    for (const [tipo, dia, hora] of [['reuniao', j.reuniao, j.reuniaoHora], ['ensaio', j.ensaio, j.ensaioHora], ['entrega', entregaDe(j), j.entregaHora]])
      add(dia, { tipo, hora, nome: j.nome, feito: passou(j, tipo) });
  }
  for (const i of v.pend) if (i.prazo && !i.feito) add(i.prazo, { tipo: 'pendencia', hora: null, nome: i.texto, feito: false });
  for (const p of v.posts) add(p.data, { tipo: 'post', hora: null, nome: `${p.tipo}: ${p.titulo}`, feito: p.status === 'postado' });
  for (const l of Object.values(m)) l.sort((a, b) => (a.hora || '99').localeCompare(b.hora || '99'));
  return m;
}

// Checklist: seções com os itens daquela aba (Viagem = tudo; itens exclusivos só nas abas deles)
function itensDaAba(ck, aba) {
  if (!ck) return [];
  const da = (id) => !ck.exclusivos[id] || ck.exclusivos[id].includes(aba);
  const lista = aba === ck.tudo ? null : new Set(ck.listas[aba] || []);
  return ck.secoes.map((s) => ({ nome: s.nome, itens: s.itens.filter(([id]) => da(id) && (aba === ck.tudo ? !ck.exclusivos[id] : lista.has(id) || (ck.exclusivos[id] || []).includes(aba))) }))
    .filter((s) => s.itens.length);
}

if (typeof module !== 'undefined') module.exports = { impressao, itensDaAba, parseValor, quando, prazoPend, visao, podar, eventosPorDia, bilhete, itemId, proxima, saldo, idadeTxt, esc };

/* ---------- a tela (só no navegador) ---------- */
if (typeof document !== 'undefined') (function () {
  const TIPO_TXT = { reuniao: 'Reunião', ensaio: 'Ensaio', entrega: 'Entrega', pendencia: 'Pendência', post: 'Post' };
  const guarda = {
    ler(k, pad) { try { const v = localStorage.getItem(k); return v == null ? pad : JSON.parse(v); } catch (e) { return pad; } },
    gravar(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
  };
  let cfg = guarda.ler('cfg', null), snap = guarda.ler('snap', null), fila = guarda.ler('fila', []), enviados = guarda.ler('enviados', []);
  let sel = null, folha = null, ocupado = false;
  let vista = guarda.ler('vista', 'agenda'), ckAba = guarda.ler('ckAba', 'mochila'), ckMarcas = guarda.ler('ckMarcas', {});
  const rede = { offline: false, erro: '', ultima: guarda.ler('ultima', 0), buscando: false };
  const $ = (s) => document.querySelector(s);
  const salva = () => { guarda.gravar('fila', fila); guarda.gravar('enviados', enviados); };
  const avisa = (t) => { const a = $('#aviso'); a.textContent = t; a.classList.add('on'); clearTimeout(avisa.t); avisa.t = setTimeout(() => a.classList.remove('on'), 2600); };
  const b64 = (s) => btoa(unescape(encodeURIComponent(s)));

  // URL de teste: ?api=http://127.0.0.1:PORT&repo=a/b&token=x (só preenche a configuração; nada a mais)
  const q = new URLSearchParams(location.search);
  const ehLocal = ['localhost', '127.0.0.1'].includes(location.hostname);   // gancho de teste: só na máquina local
  if (ehLocal && q.get('api') && q.get('repo')) { cfg = { repo: q.get('repo'), token: q.get('token') || 'teste', api: q.get('api') }; guarda.gravar('cfg', cfg); }

  async function api(caminho, opc = {}) {
    return fetch((cfg.api || 'https://api.github.com') + caminho, { cache: 'no-store', ...opc,
      headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + cfg.token, 'X-GitHub-Api-Version': '2022-11-28', ...(opc.headers || {}) } });
  }
  const falhaDeRede = (e) => { rede.offline = true; rede.erro = ''; };
  const falhaDeToken = () => { rede.erro = 'O GitHub não aceitou o token. Toque em ⚙ para colocar um novo.'; };

  async function buscar() {
    if (!cfg || rede.buscando) return;
    rede.buscando = true; render();
    try {
      const r = await api(`/repos/${cfg.repo}/contents/leitura/agenda.json`, { headers: { Accept: 'application/vnd.github.raw+json' } });
      if (r.ok) {
        snap = await r.json(); guarda.gravar('snap', snap);
        rede.offline = false; rede.erro = ''; rede.ultima = Date.now(); guarda.gravar('ultima', rede.ultima);
        enviados = podar(enviados, snap); salva();
      } else if (r.status === 404) { rede.offline = false; rede.erro = 'O Mac ainda não publicou a agenda. Ele precisa estar ligado e com internet.'; }
      else if (r.status === 401 || r.status === 403) falhaDeToken();
      else rede.erro = `O GitHub respondeu ${r.status}.`;
    } catch (e) { falhaDeRede(e); }
    rede.buscando = false; render();
  }

  async function enviar() {
    if (ocupado || !cfg || !fila.length) return;
    ocupado = true;
    try {
      while (fila.length) {
        const b = fila[0];
        let r = await api(`/repos/${cfg.repo}/contents/entrada/${b.id}.json`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: 'celular: ' + b.tipo, content: b64(JSON.stringify(b)) }) });
        if (r.status === 409) r = await api(`/repos/${cfg.repo}/contents/entrada/${b.id}.json`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: 'celular: ' + b.tipo, content: b64(JSON.stringify(b)) }) });
        let jaExiste = false;
        if (r.status === 422) { try { jaExiste = /sha/i.test((await r.clone().json()).message || ''); } catch (x) {} }   // 422 de "já existe" = já enviado
        if (r.ok || jaExiste) { fila.shift(); enviados.push({ b, em: Date.now() }); salva(); rede.offline = false; rede.erro = ''; }   // 422 = já estava lá
        else if (r.status === 401 || r.status === 403 || r.status === 404) { falhaDeToken(); if (r.status === 404) rede.erro = 'Não achei o repositório de dados. Confira o nome em ⚙.'; break; }
        else { rede.erro = `O GitHub respondeu ${r.status}; vou tentar de novo.`; break; }
      }
    } catch (e) { falhaDeRede(e); }
    ocupado = false; render();
  }
  const sincroniza = async () => { await enviar(); await buscar(); };

  /* ----- desenho ----- */
  const bola = (tipo, feito) => `<i class="bola ${tipo}${feito ? ' feito' : ''}" style="background:${tipo === 'pendencia' ? 'transparent' : `var(--${tipo})`}"></i>`;
  function topo(v) {
    const partes = [];
    if (rede.buscando) partes.push('<span>atualizando…</span>');
    if (snap && snap.geradoEm) {
      const idade = Date.now() - new Date(snap.geradoEm).getTime();
      partes.push(`<span class="${idade > 864e5 ? 'verm' : idade > 216e5 ? 'ambar' : ''}">Mac ${idadeTxt(idade)}</span>`);
    } else partes.push('<span class="ambar">sem agenda do Mac ainda</span>');
    if (rede.offline) partes.push('<span class="suave">sem internet</span>');
    if (fila.length) partes.push(`<span class="ambar">${fila.length} para enviar</span>`);
    if (rede.erro) partes.push(`<span class="verm">${esc(rede.erro)}</span>`);
    if (snap && snap.avisos) snap.avisos.forEach((x) => partes.push(`<span class="verm">${esc(x)}</span>`));
    return `<div class="topo"><div class="topo-linha"><h1>${{ checklist: 'Checklist', ideias: 'Ideias', estudo: 'Estudos', notas: 'Anotações', compras: 'Compras', lugares: 'Lugares a Visitar' }[vista] || 'Agenda e Notas'}</h1><span>${[['agenda', '📅', 'Agenda'], ['ideias', '💡', 'Ideias'], ['estudo', '🎓', 'Estudos'], ['notas', '📝', 'Anotações'], ['compras', '🛒', 'Compras'], ['lugares', '📍', 'Lugares a Visitar'], ['checklist', '☑', 'Checklist']].map(([v, ic, nome]) => `<button class="icone${vista === v ? ' ativo' : ''}" data-acao="vista" data-v="${v}" aria-label="${nome}"${vista === v ? ' aria-current="page"' : ''}>${ic}</button>`).join('')}<button class="icone" data-acao="atualizar" aria-label="Atualizar">↻</button><button class="icone" data-acao="config" aria-label="Configuração">⚙</button></span></div><div class="estado">${partes.join('')}</div></div>`;
  }
  function calendario(ev) {
    const h = hoje0(); let dias = '';
    for (let i = 0; i < 42; i++) {
      const d = new Date(h.getTime() + i * DIA + 36e5), s = iso(d), lista = ev[s] || [];
      dias += `<button class="dia${i === 0 ? ' hoje' : ''}${d.getDay() === 0 ? ' dom' : ''}${sel === s ? ' sel' : ''}" data-acao="dia" data-dia="${s}" aria-label="${fmtDia(s)}">
        <div class="dn">${i === 0 ? 'Hoje' : DSEM[d.getDay()]}</div><div class="dd">${d.getDate()}</div>${d.getDate() === 1 || i === 0 ? `<div class="mes">${MESES[d.getMonth()]}</div>` : ''}
        <div class="bolas">${lista.slice(0, 6).map((e) => bola(e.tipo, e.feito)).join('')}</div></button>`;
    }
    const leg = [['reuniao', 'reunião'], ['ensaio', 'ensaio'], ['entrega', 'entrega'], ['pendencia', 'pendência'], ['post', 'post']];
    return `<div class="cal">${dias}</div><div class="legenda">${leg.map(([t, n]) => `<span>${bola(t)}${n}</span>`).join('')}</div>`;
  }
  function painelDia(ev) {
    if (!sel) return '';
    const l = ev[sel] || [];
    return `<div class="painel"><h3>${esc(fmtDia(sel))}${diasAte(sel) === 0 ? ' · hoje' : ''}</h3>${l.length ? l.map((e) =>
      `<div class="ev">${bola(e.tipo, e.feito)}<span class="t">${e.hora ? `<b>${fmtHora(e.hora)}</b> ` : ''}${esc(e.nome)} <span class="suave">· ${TIPO_TXT[e.tipo]}</span></span></div>`).join('') : '<div class="vazio">Nada marcado neste dia.</div>'}
      <div class="botoes"><button class="btn sec" data-acao="novo-dia">+ adicionar neste dia</button></div></div>`;
  }
  const tagLocal = (x) => (x.local ? `<span class="local">${x.local === 'a enviar' ? '⏳ a enviar' : '✓ enviado · aguardando o Mac'}</span>` : '');
  function trabalhos(v) {
    const fila_ = v.jobs.filter((j) => j.etapa !== 'entregue').sort((a, b) => { const k = (j) => { const p = proxima(j); return p ? p.data + (p.hora || '99') : '9999'; }; return k(a).localeCompare(k(b)); });
    const receber = v.jobs.filter((j) => saldo(j) > 0), total = receber.reduce((a, j) => a + saldo(j), 0);
    const linhaJob = (j) => {
      const p = proxima(j), q = p ? quando(p.data, p.hora) : null;
      return `<div class="item"><div class="corpo"><div class="nome">${esc(j.nome)}${tagLocal(j)}</div>
        <div class="linha2">${q ? `<span class="${q.cls}">${TIPO_TXT[p.tipo]} · ${esc(q.txt)}</span>` : 'sem data'}</div>${j.descricao || j.combinado ? `<div class="desc">${esc(j.descricao || j.combinado)}</div>` : ''}</div>
        <span class="pilula p-${j.etapa}">${ETAPA_TXT[j.etapa] || ''}</span></div>`;
    };
    return `<section><h2><span>Trabalhos · ${fila_.length}</span></h2><div class="cartao">${fila_.length ? fila_.map(linhaJob).join('') : '<div class="vazio">Nada na fila.</div>'}</div></section>
      <section><h2><span>A receber</span><span class="total">${brl(total)}</span></h2><div class="cartao">${receber.length ? receber.map((j) => {
        const d = j.entregue ? Math.round((hoje0() - deIso(j.entregue)) / DIA) : null;
        const cls = d != null ? (d >= 15 ? 'verm' : d >= 7 ? 'ambar' : 'suave') : 'suave';
        return `<div class="item"><div class="corpo"><div class="nome">${esc(j.nome)}</div><div class="linha2 ${cls}">${d != null ? (d === 0 ? 'entregue hoje' : `entregue há ${d}d`) : (j.recebido > 0 ? 'sinal pago' : 'nada recebido')}</div></div><b>${brl(saldo(j))}</b></div>`;
      }).join('') : '<div class="vazio">Ninguém te devendo.</div>'}</div></section>`;
  }
  function pendencias(v) {
    const abertas = v.pend.filter((i) => !i.feito).length;
    const grupo = (s) => {
      const todos = v.pend.filter((i) => (SECOES.some((x) => x.id === i.cat) ? i.cat : 'trabalho') === s.id);
      const ordem = (a, b) => (a.prazo || '9999').localeCompare(b.prazo || '9999') || (b.prioridade ? 1 : 0) - (a.prioridade ? 1 : 0);
      const l = [...todos.filter((i) => !i.feito).sort(ordem), ...todos.filter((i) => i.feito)];
      return `<div class="grupo"><h4>${s.nome}${l.filter((i) => !i.feito).length ? ' · ' + l.filter((i) => !i.feito).length : ''}</h4>${l.length ? l.map((i) => {
        const p = i.prazo ? prazoPend(i.prazo) : (s.id === 'entrega' ? { txt: 'sem prazo', cls: 'suave' } : null);
        return `<div class="item${i.feito ? ' feita' : ''}"><button class="caixa${i.feito ? ' on' : ''}" data-acao="feita" data-id="${esc(i.id)}" aria-label="${i.feito ? 'Desmarcar' : 'Marcar como feita'}">${i.feito ? '✓' : ''}</button>
          <div class="corpo"><div class="nome">${i.prioridade && !i.feito ? '★ ' : ''}${esc(i.texto)}${tagLocal(i)}</div>${p && !i.feito ? `<div class="linha2 ${p.cls}">${esc(p.txt)}</div>` : ''}</div></div>`;
      }).join('') : '<div class="vazio">Nada aqui.</div>'}</div>`;
    };
    return `<section><h2><span>Pendências${abertas ? ' · ' + abertas : ''}</span></h2><div class="cartao">${SECOES.map(grupo).join('')}</div></section>`;
  }
  function instagram(v) {
    const prox = v.posts.filter((p) => p.status !== 'postado').sort((a, b) => a.data.localeCompare(b.data));
    return `<details class="sec"><summary><h2><span>Instagram · ${prox.length}</span></h2></summary><div class="cartao">${prox.map((p) =>
      `<div class="item"><div class="corpo"><div class="nome">${esc(p.titulo)}${tagLocal(p)}</div><div class="linha2">${esc(p.tipo)} · ${esc(quando(p.data).txt)} · ${esc(p.status)}</div></div></div>`).join('') || '<div class="vazio">Nada agendado.</div>'}
</div></details>`;
  }

  function checklist() {
    const ck = snap && snap.checklist;
    if (!ck) return '<div class="vazio">O checklist ainda não veio do Mac. Ele precisa estar ligado e com internet uma vez.</div>';
    if (!ck.abas.some(([id]) => id === ckAba)) ckAba = ck.abas[0][0];
    const secoes = itensDaAba(ck, ckAba), marc = new Set(ckMarcas[ckAba] || []);
    const total = secoes.reduce((a, x) => a + x.itens.length, 0), feitos = secoes.reduce((a, x) => a + x.itens.filter(([id]) => marc.has(id)).length, 0);
    const abas = `<div class="abas">${ck.abas.map(([id, nome]) => `<button class="aba${id === ckAba ? ' on' : ''}" data-acao="ck-aba" data-aba="${esc(id)}">${esc(nome)}</button>`).join('')}</div>`;
    const corpo = secoes.length ? secoes.map((x) => `<div class="grupo"><h4>${esc(x.nome)}</h4>${x.itens.map(([id, nome]) =>
      `<div class="item${marc.has(id) ? ' feita' : ''}" data-acao="ck" data-id="${esc(id)}"><button class="caixa${marc.has(id) ? ' on' : ''}" aria-label="${marc.has(id) ? 'Desmarcar' : 'Marcar'}">${marc.has(id) ? '✓' : ''}</button><div class="corpo"><div class="nome">${esc(nome)}</div></div></div>`).join('')}</div>`).join('')
      : '<div class="vazio">Esta lista está vazia. Escolha os itens no widget do Mac (✎ escolher itens).</div>';
    return `${abas}<section><h2><span class="${total && feitos === total ? 'verde' : ''}">${feitos} de ${total}${total && feitos === total ? ' · tudo conferido ✓' : ''}</span>${feitos ? '<button class="mini" data-acao="ck-zera">desmarcar tudo</button>' : ''}</h2><div class="cartao">${corpo}</div></section>
      <div class="dica">As marcas ficam só neste celular. As listas vêm do Mac (mude no widget).</div>`;
  }

  function ideiasTela(v) {
    const quando = (c) => { if (!c) return ''; const [y, m, d] = String(c).split('-'); return `${Number(d)}/${Number(m)}${Number(y) !== new Date().getFullYear() ? '/' + y.slice(2) : ''}`; };
    const cats = [...catsDe(v.ideias), ...(v.ideias.some((x) => !x.cat) ? [''] : [])];
    const bloco = (c) => { const l = v.ideias.filter((x) => (x.cat || '') === c).reverse(); return `<section><h2><span>${cats.length > 1 || c ? esc(c || 'Sem categoria') + ' · ' + l.length : l.length + (l.length === 1 ? ' ideia' : ' ideias')}</span></h2><div class="cartao">${l.map((i) =>
      `<div class="item"><div class="corpo"><div class="nome ideia-txt">${esc(i.texto)}${tagLocal(i)}</div></div>${maisCat('ideia', c)}</div>`).join('')}</div></section>`; };
    return (cats.length ? cats.map(bloco).join('') : '<section><div class="cartao"><div class="vazio">Nenhuma ideia ainda. Toque em + para anotar.</div></div></section>') +
      '<div class="dica">Editar, mudar de categoria e apagar ficam no widget do Mac (seção Ideias da Agenda).</div>';
  }

  // Anotações (substitui o Samsung Notes): lista por categoria; tocar abre a nota inteira para ler
  function comprasTela(v) {
    const grupo = (id, nome) => {
      const todos = v.compras.filter((i) => (i.cat === 'equip' ? 'equip' : 'dia') === id);
      const l = [...todos.filter((i) => !i.feito), ...todos.filter((i) => i.feito)];
      return `<section><h2><span>${nome}${todos.some((i) => !i.feito) ? ' · ' + todos.filter((i) => !i.feito).length : ''}</span><button class="mini" data-acao="nova-compra" data-cat="${id}" aria-label="Nova compra em ${nome}" style="font-size:20px;line-height:1;padding:2px 10px">+</button></h2><div class="cartao">${l.length ? l.map((i) =>
        `<div class="item${i.feito ? ' feita' : ''}"><button class="caixa${i.feito ? ' on' : ''}" data-acao="compra-feita" data-id="${esc(i.id)}" aria-label="${i.feito ? 'Desmarcar' : 'Marcar como comprado'}">${i.feito ? '✓' : ''}</button><div class="corpo"><div class="nome">${esc(i.texto)}${tagLocal(i)}</div></div></div>`).join('') : '<div class="vazio">Nada para comprar.</div>'}</div></section>`;
    };
    return grupo('dia', 'Dia a dia') + grupo('equip', 'Equipamentos') + '<div class="dica">Marque o que já comprou. Editar, mover e apagar ficam no widget do Mac (seção Compras da Agenda).</div>';
  }
  function notasTela(v) {
    const cats = [...catsDe(v.notas), ...(v.notas.some((x) => !x.cat) ? [''] : [])];
    const recente = (n) => String(n.editado || n.criado || '');
    const tit = (n) => n.titulo || String(n.texto || '').split('\n')[0] || 'Sem título';
    const previa = (n) => (n.titulo ? String(n.texto || '') : String(n.texto || '').split('\n').slice(1).join('\n')).split('\n').find((l) => l.trim()) || '';
    const bloco = (c) => { const l = v.notas.filter((x) => (x.cat || '') === c).reverse().sort((a, b) => recente(b).localeCompare(recente(a)));
      return `<section><h2><span>${cats.length > 1 || c ? esc(c || 'Sem categoria') + ' · ' + l.length : l.length + (l.length === 1 ? ' anotação' : ' anotações')}</span></h2><div class="cartao">${l.map((n) =>
        `<div class="item" data-acao="ver-nota" data-id="${esc(n.id)}" style="cursor:pointer"><div class="corpo"><div class="nome">${esc(tit(n))}${tagLocal(n)}</div>${previa(n) ? `<div class="linha2 nota-previa">${esc(previa(n))}</div>` : ''}</div>${maisCat('nota', c)}</div>`).join('')}</div></section>`; };
    return (cats.length ? cats.map(bloco).join('') : '<section><div class="cartao"><div class="vazio">Nenhuma anotação ainda. Toque em + para escrever.</div></div></section>') +
      '<div class="dica">Toque numa anotação para ler e editar. Apagar fica no widget do Mac (seção Anotações da Agenda).</div>';
  }

  /* ----- formulários ----- */
  // Estudo: categorias criadas por você no Mac ou aqui; links viram toque para abrir
  const linkifica = (t) => esc(t).replace(/https?:\/\/(?:(?!&quot;|&#39;|&lt;|&gt;)\S)+/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
  const maisCat = (tipo, c) => `<button class="mini" data-acao="nova-cat" data-tipo="${tipo}" data-cat="${esc(c)}" aria-label="Novo nesta categoria" style="align-self:center;font-size:20px;line-height:1;padding:2px 10px">＋</button>`;
  const catsDe = (l) => [...new Set(l.map((x) => x.cat).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt'));
  const catsEstudo = (v) => catsDe(v.estudo);
  const campoCat = (lista, valor) => `<label>Categoria</label><input id="f-cat" list="f-cats" value="${esc(valor || '')}" placeholder="Edição, Impressão em madeira…" autocomplete="off"><datalist id="f-cats">${catsDe(lista).map((c) => `<option value="${esc(c)}">`).join('')}</datalist>`;
  function estudoTela(v) {
    const cats = [...catsEstudo(v), ...(v.estudo.some((x) => !x.cat) ? [''] : [])];
    const lista = (c) => v.estudo.filter((x) => (x.cat || '') === c).reverse().sort((a, b) => (a.feito ? 1 : 0) - (b.feito ? 1 : 0));
    const corpo = cats.map((c) => { const l = lista(c); return `<section><h2><span>${esc(c || 'Sem categoria')} · ${l.length}</span></h2><div class="cartao">${l.map((i) =>
      `<div class="item"><div class="corpo"><div class="nome ideia-txt"${i.feito ? ' style="text-decoration:line-through;opacity:.55"' : ''}>${linkifica(i.texto)}${tagLocal(i)}</div></div>${maisCat('estudo', c)}</div>`).join('')}</div></section>`; }).join('');
    return (corpo || '<section><div class="cartao"><div class="vazio">Nada ainda. Toque em + para guardar um link ou uma técnica.</div></div></section>') +
      '<div class="dica">Marcar como aprendido, editar e apagar ficam no widget do Mac (seção Estudos da Agenda).</div>';
  }
  function lugaresTela(v) {
    const cats = [...catsDe(v.lugares), ...(v.lugares.some((x) => !x.cat) ? [''] : [])];
    const lista = (c) => v.lugares.filter((x) => (x.cat || '') === c).reverse().sort((a, b) => (a.feito ? 1 : 0) - (b.feito ? 1 : 0));
    const corpo = cats.map((c) => { const l = lista(c); return `<section><h2><span>${esc(c || 'Sem categoria')} · ${l.length}</span></h2><div class="cartao">${l.map((i) =>
      `<div class="item"><div class="corpo"><div class="nome ideia-txt"${i.feito ? ' style="text-decoration:line-through;opacity:.55"' : ''}>${linkifica(i.texto)}${tagLocal(i)}</div></div>${maisCat('lugar', c)}</div>`).join('')}</div></section>`; }).join('');
    return (corpo || '<section><div class="cartao"><div class="vazio">Nada ainda. Toque em + para guardar um lugar a visitar.</div></div></section>') +
      '<div class="dica">Marcar como visitado, editar e apagar ficam no widget do Mac (seção Lugares a Visitar da Agenda).</div>';
  }

  const optsEtapa = ETAPAS.slice(0, 4).map((e) => `<option value="${e}">${ETAPA_TXT[e]}</option>`).join('');
  const dataHora = (id, rotulo, dia) => `<label>${rotulo}</label><div class="duas"><input type="date" id="${id}" value="${dia || ''}"><input type="time" id="${id}H"></div>`;
  function folhaHtml() {
    if (!folha) return '';
    const dia = folha.dia || '';
    let corpo = '';
    if (folha.tipo === 'ver-nota') {
      const n = visao(snap, enviados, fila).notas.find((x) => x.id === folha.id);
      return `<div class="veu" data-acao="fechar-veu"><div class="folha" role="dialog" aria-modal="true">${n ? `<h3>${esc(n.titulo || 'Anotação')}</h3>${n.cat ? `<div class="suave">${esc(n.cat)}</div>` : ''}<div class="ideia-txt nota-corpo">${linkifica(n.texto || '')}</div>${tagLocal(n)}` : '<div class="vazio">Anotação não encontrada.</div>'}
        <div class="botoes"><button class="btn sec" data-acao="fechar">Fechar</button>${n && !n.local ? '<button class="btn" data-acao="editar-nota">Editar</button>' : ''}</div><div class="dica">${n && n.local ? 'Aguarde o envio chegar ao Mac para editar de novo.' : 'Apagar fica no widget do Mac.'}</div></div></div>`;
    }
    if (folha.tipo === 'menu') corpo = `<h3>${dia ? 'Adicionar em ' + esc(fmtData(dia)) : 'Adicionar'}</h3><div class="opcoes">
      <button class="opcao" data-acao="form" data-tipo="pendencia">Pendência</button><button class="opcao" data-acao="form" data-tipo="trabalho">Trabalho</button>
      <button class="opcao" data-acao="form" data-tipo="post">Post</button><button class="opcao" data-acao="form" data-tipo="ideia">Ideia</button></div>
      <div class="botoes"><button class="btn sec" data-acao="fechar">Cancelar</button></div>`;
    else {
      const campos = {
        pendencia: `<label>O que precisa ser feito</label><textarea id="f-texto" placeholder="Separe com ; para adicionar várias"></textarea>
          <label>Lista</label><select id="f-cat">${SECOES.map((s) => `<option value="${s.id}"${s.id === 'trabalho' ? ' selected' : ''}>${s.nome}</option>`).join('')}</select>
          <label>Prazo (opcional)</label><input type="date" id="f-prazo" value="${dia}">`,
        trabalho: `<label>Cliente e trabalho</label><input id="f-nome" placeholder="Pousada Flor · fotos do quarto" autocomplete="off">
          <label>Etapa</label><select id="f-etapa">${optsEtapa}</select>
          ${dataHora('f-reuniao', 'Reunião (se for o caso)', folha.padrao === 'reuniao' ? dia : '')}${dataHora('f-ensaio', 'Ensaio', folha.padrao === 'ensaio' || !folha.padrao ? dia : '')}${dataHora('f-entrega', 'Entrega', folha.padrao === 'entrega' ? dia : '')}
          <label>Descrição e combinado</label><textarea id="f-desc"></textarea>
          <div class="duas" style="grid-template-columns:1fr 1fr"><div><label>Valor total (R$)</label><input id="f-valor" inputmode="decimal" placeholder="0"></div><div><label>Sinal recebido (R$)</label><input id="f-sinal" inputmode="decimal" placeholder="0"></div></div>`,
        post: `<label>Data</label><input type="date" id="f-data" value="${dia || iso(hoje0())}"><label>Formato</label><select id="f-formato">${FORMATOS.map((f) => `<option>${f}</option>`).join('')}</select>
          <label>Sobre o quê</label><input id="f-titulo" placeholder="Carrossel da canoa havaiana" autocomplete="off">`,
        estudo: `${campoCat(visao(snap, enviados, fila).estudo, folha.cat)}
          <label>Link ou técnica</label><textarea id="f-texto" rows="4" placeholder="Cole o link ou escreva a técnica"></textarea>`,
        lugar: `${campoCat(visao(snap, enviados, fila).lugares, folha.cat)}
          <label>Lugar</label><textarea id="f-texto" rows="4" placeholder="Nome, cidade ou link do mapa"></textarea>`,
        nota: `${campoCat(visao(snap, enviados, fila).notas, folha.cat)}<label>Título</label><input id="f-titulo" placeholder="Opcional" autocomplete="off" value="${esc(folha.titulo || '')}">
          <label>Anotação</label><textarea id="f-texto" rows="10" placeholder="Escreva ou toque no microfone do teclado para ditar">${esc(folha.texto || '')}</textarea>`,
        compra: `<label>Categoria</label><select id="f-cat"><option value="dia"${folha.cat === 'equip' ? '' : ' selected'}>Dia a dia</option><option value="equip"${folha.cat === 'equip' ? ' selected' : ''}>Equipamentos</option></select>
          <label>O que comprar (um por linha)</label><textarea id="f-texto" rows="5" placeholder="Café&#10;Pilhas AA"></textarea>`,
        ideia: `${campoCat(visao(snap, enviados, fila).ideias, folha.cat)}<label>Ideia (fotografia, composição, projeto…)</label><textarea id="f-texto" rows="5" placeholder="Toque no microfone do teclado para ditar"></textarea>`,
      }[folha.tipo];
      corpo = `<h3>${{ pendencia: 'Nova pendência', trabalho: 'Novo trabalho', post: 'Novo post', ideia: 'Nova ideia', estudo: 'Novo estudo', lugar: 'Novo lugar', nota: folha.editaId ? 'Editar anotação' : 'Nova anotação', compra: 'Nova compra' }[folha.tipo]}</h3>${campos}<div class="erro" id="f-erro"></div>
        <div class="botoes"><button class="btn sec" data-acao="fechar">Cancelar</button><button class="btn" data-acao="salvar">Guardar</button></div>
        <div class="dica">Fica guardado no celular e vai para o Mac assim que houver internet.</div>`;
    }
    return `<div class="veu" data-acao="fechar-veu"><div class="folha" role="dialog" aria-modal="true">${corpo}</div></div>`;
  }
  const val = (id) => { const e = document.getElementById(id); return e ? e.value.trim() : ''; };
  const dh = (id) => ({ d: val(id) || null, h: val(id + 'H') || null });
  function lerFormulario() {   // devolve [bilhetes] ou texto de erro
    const t = folha.tipo;
    if (t === 'pendencia') {
      const textos = val('f-texto').split(';').map((s) => s.trim()).filter(Boolean);
      if (!textos.length) return 'Escreva o que precisa ser feito.';
      if (textos.some((x) => x.length > 500)) return 'Texto longo demais (máximo 500 letras).';
      return textos.map((texto) => bilhete('pendencia', { texto, cat: val('f-cat'), prazo: val('f-prazo') || null, prioridade: false }));
    }
    if (t === 'trabalho') {
      const nome = val('f-nome'); if (!nome) return 'Escreva o cliente e o trabalho.';
      const valor = parseValor(val('f-valor')), sinal = parseValor(val('f-sinal'));
      if (valor === null || sinal === null) return 'Valor inválido. Use números, como 1500 ou 1.500,50.';
      if (sinal > valor) return 'O sinal não pode ser maior que o valor total.';
      const r = dh('f-reuniao'), e = dh('f-ensaio'), g = dh('f-entrega');
      return [bilhete('trabalho', { nome, etapa: val('f-etapa'), reuniao: r.d, reuniaoHora: r.d ? r.h : null, ensaio: e.d, ensaioHora: e.d ? e.h : null,
        entrega: g.d, entregaHora: g.d ? g.h : null, descricao: val('f-desc'), valor, sinal })];
    }
    if (t === 'post') {
      if (!val('f-data')) return 'Escolha a data.'; if (!val('f-titulo')) return 'Escreva sobre o quê é o post.';
      return [bilhete('post', { data: val('f-data'), formato: val('f-formato'), titulo: val('f-titulo') })];
    }
    if (t === 'compra') {
      const linhas = val('f-texto').split(/\n|;/).map((x) => x.trim()).filter(Boolean);
      if (!linhas.length) return 'Escreva o que comprar.';
      if (linhas.length > 30) return 'Muitos itens de uma vez (máximo 30).';
      if (linhas.some((x) => x.length > 300)) return 'Item longo demais (máximo 300 letras).';
      return linhas.map((x) => bilhete('compra', { texto: x, cat: val('f-cat') === 'equip' ? 'equip' : 'dia' }));
    }
    if (t === 'estudo') {
      if (!val('f-texto')) return 'Escreva ou cole o que quer estudar.';
      if (val('f-texto').length > 3000) return 'Texto longo demais (máximo 3000 letras).';
      if (val('f-cat').length > 60) return 'Nome de categoria longo demais (máximo 60 letras).';
      return [bilhete('estudo', { texto: val('f-texto'), cat: val('f-cat') })];
    }
    if (t === 'lugar') {
      if (!val('f-texto')) return 'Escreva o lugar.';
      if (val('f-texto').length > 3000) return 'Texto longo demais (máximo 3000 letras).';
      if (val('f-cat').length > 60) return 'Nome de categoria longo demais (máximo 60 letras).';
      return [bilhete('lugar', { texto: val('f-texto'), cat: val('f-cat') })];
    }
    if (t === 'nota') {
      if (!val('f-texto') && !val('f-titulo')) return 'Escreva o título ou o texto da anotação.';
      if (val('f-titulo').length > 200) return 'Título longo demais (máximo 200 letras).';
      if (val('f-texto').length > 8000) return 'Anotação longa demais (máximo 8000 letras).';
      if (val('f-cat').length > 60) return 'Nome de categoria longo demais (máximo 60 letras).';
      if (folha.editaId) {
        if (impressao(val('f-titulo'), val('f-texto'), val('f-cat')) === folha.base) return [];   // nada mudou: nada a enviar
        const e = bilhete('nota-edita', { alvo: folha.editaId, base: folha.base, titulo: val('f-titulo'), texto: val('f-texto'), cat: val('f-cat') });
        if (new Blob([JSON.stringify(e)]).size > 19000) return 'Anotação grande demais para enviar de uma vez. Divida em duas.';
        return [e];
      }
      const b = bilhete('nota', { titulo: val('f-titulo'), texto: val('f-texto'), cat: val('f-cat') });
      if (new Blob([JSON.stringify(b)]).size > 19000) return 'Anotação grande demais para enviar de uma vez. Divida em duas.';
      return [b];
    }
    if (!val('f-texto')) return 'Escreva a ideia.';
    if (val('f-texto').length > 3000) return 'Ideia longa demais (máximo 3000 letras).';
    if (val('f-cat').length > 60) return 'Nome de categoria longo demais (máximo 60 letras).';
    return [bilhete('ideia', { texto: val('f-texto'), cat: val('f-cat') })];
  }

  /* ----- tela principal ----- */
  function telaConfig() {
    return `<div class="config"><h1>Conectar ao Mac</h1><ol><li>Repositório de dados (já preenchido, só confira).</li><li>Cole o token que o Claude te passou. Ele fica só neste celular.</li></ol>
      <div class="suave" style="margin:8px 0">Versão da página: ${esc(BUILD)}</div>
      <button class="btn sec" data-acao="recarregar" style="width:100%;margin-bottom:6px">Atualizar a página (mantém token e anotações)</button>
      <label>Repositório de dados</label><input id="c-repo" value="${esc((cfg && cfg.repo) || 'brunoamianti81-dotcom/estudio-celular')}" autocapitalize="off" autocomplete="off">
      <label>Token de acesso</label><input id="c-token" type="password" autocomplete="off" placeholder="github_pat_…" value="">
      <div class="erro" id="c-erro"></div><div class="botoes">${cfg ? '<button class="btn sec" data-acao="config-cancela">Voltar</button>' : ''}<button class="btn" data-acao="config-salva">Conectar</button></div></div>`;
  }
  let mostrandoConfig = false;
  function render() {
    const app = $('#app');
    if (!cfg || mostrandoConfig) { app.innerHTML = telaConfig(); return; }
    const aberto = document.querySelector('details.sec') && document.querySelector('details.sec').open;
    const scroll = window.scrollY, calScroll = (document.querySelector('.cal') || {}).scrollLeft || 0;
    const v = visao(snap, enviados, fila), ev = eventosPorDia(v);
    if (vista === 'checklist') { app.innerHTML = `<main>${topo(v)}${checklist()}</main>${folhaHtml()}`; window.scrollTo(0, scroll); return; }
    if (vista === 'notas') { app.innerHTML = `<main>${topo(v)}${notasTela(v)}</main><button class="fab" data-acao="nova-nota" aria-label="Nova anotação">+</button>${folhaHtml()}`; window.scrollTo(0, scroll); return; }
    if (vista === 'compras') { app.innerHTML = `<main>${topo(v)}${comprasTela(v)}</main><button class="fab" data-acao="nova-compra" aria-label="Nova compra">+</button>${folhaHtml()}`; window.scrollTo(0, scroll); return; }
    if (vista === 'estudo') { app.innerHTML = `<main>${topo(v)}${estudoTela(v)}</main><button class="fab" data-acao="nova-estudo" aria-label="Novo estudo">+</button>${folhaHtml()}`; window.scrollTo(0, scroll); return; }
    if (vista === 'lugares') { app.innerHTML = `<main>${topo(v)}${lugaresTela(v)}</main><button class="fab" data-acao="nova-lugar" aria-label="Novo lugar">+</button>${folhaHtml()}`; window.scrollTo(0, scroll); return; }
    if (vista === 'ideias') { app.innerHTML = `<main>${topo(v)}${ideiasTela(v)}</main><button class="fab" data-acao="nova-ideia" aria-label="Nova ideia">+</button>${folhaHtml()}`; window.scrollTo(0, scroll); return; }
    app.innerHTML = `<main>${topo(v)}${calendario(ev)}${painelDia(ev)}${trabalhos(v)}${pendencias(v)}${instagram(v)}</main><button class="fab" data-acao="novo" aria-label="Adicionar">+</button>${folhaHtml()}`;
    if (aberto) document.querySelector('details.sec').open = true;
    const c = document.querySelector('.cal'); if (c) c.scrollLeft = calScroll;
    window.scrollTo(0, scroll);
  }
  // não redesenha enquanto alguém digita num formulário
  const digitando = () => !!folha && folha.tipo !== 'menu';
  const redesenha = () => { if (!digitando()) render(); };

  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-acao]'); if (!el) return;
    const a = el.dataset.acao;
    if (a === 'fechar-veu') { if (e.target === el) { folha = null; render(); } return; }
    if (a === 'fechar') { folha = null; render(); }
    else if (a === 'atualizar') { sincroniza(); }
    else if (a === 'vista') { vista = el.dataset.v || 'agenda'; guarda.gravar('vista', vista); window.scrollTo(0, 0); render(); }
    else if (a === 'nova-cat') { folha = { tipo: el.dataset.tipo, dia: null, cat: el.dataset.cat || '' }; render(); }
    else if (a === 'editar-nota') {
      const n = visao(snap, enviados, fila).notas.find((x) => x.id === folha.id); if (!n || n.local) return;
      folha = { tipo: 'nota', dia: null, editaId: n.id, base: impressao(n.titulo, n.texto, n.cat), titulo: n.titulo || '', texto: n.texto || '', cat: n.cat || '' }; render();
    }
    else if (a === 'nova-compra') { folha = { tipo: 'compra', dia: null, cat: el.dataset.cat || 'dia' }; render(); }
    else if (a === 'compra-feita') {
      const it = visao(snap, enviados, fila).compras.find((x) => x.id === el.dataset.id); if (!it) return;
      fila.push(bilhete('compra-feita', { alvo: it.id, feito: !it.feito })); salva(); render(); enviar();
    }
    else if (a === 'nova-nota') { folha = { tipo: 'nota', dia: null }; render(); }
    else if (a === 'ver-nota') { folha = { tipo: 'ver-nota', id: el.dataset.id }; render(); }
    else if (a === 'nova-estudo') { folha = { tipo: 'estudo', dia: null }; render(); }
    else if (a === 'nova-lugar') { folha = { tipo: 'lugar', dia: null }; render(); }
    else if (a === 'nova-ideia') { folha = { tipo: 'ideia', dia: null }; render(); }
    else if (a === 'ck-aba') { ckAba = el.dataset.aba; guarda.gravar('ckAba', ckAba); render(); }
    else if (a === 'ck') { const l = new Set(ckMarcas[ckAba] || []); l.has(el.dataset.id) ? l.delete(el.dataset.id) : l.add(el.dataset.id); ckMarcas[ckAba] = [...l]; guarda.gravar('ckMarcas', ckMarcas); render(); }
    else if (a === 'ck-zera') { if (confirm('Desmarcar todos os itens desta lista?')) { ckMarcas[ckAba] = []; guarda.gravar('ckMarcas', ckMarcas); render(); } }
    else if (a === 'recarregar') {   // limpa só o cache da página (não mexe em token, fila nem dados) e baixa tudo de novo
      try { const rs = await navigator.serviceWorker.getRegistrations(); await Promise.all(rs.map((r) => r.unregister())); const ks = await caches.keys(); await Promise.all(ks.map((k) => caches.delete(k))); } catch (err) {}
      location.reload();
    }
    else if (a === 'config') { mostrandoConfig = true; render(); }
    else if (a === 'config-cancela') { mostrandoConfig = false; render(); }
    else if (a === 'config-salva') {
      const repo = val('c-repo'), token = val('c-token') || (cfg && cfg.token) || '';
      const erro = $('#c-erro');
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { erro.textContent = 'O repositório deve ser dono/nome.'; return; }
      if (!token) { erro.textContent = 'Cole o token.'; return; }
      erro.textContent = 'Conferindo…';
      const antigo = cfg; cfg = { ...(antigo || {}), repo, token };
      try {
        const r = await api(`/repos/${repo}/contents/entrada`);
        if (r.status === 401 || r.status === 403) { cfg = antigo; erro.textContent = 'O GitHub não aceitou esse token para esse repositório.'; return; }
        if (r.status === 404) { cfg = antigo; erro.textContent = 'Não achei o repositório (ou o token não enxerga ele).'; return; }
      } catch (x) { cfg = antigo; erro.textContent = 'Sem internet agora. Conecte e tente de novo.'; return; }
      guarda.gravar('cfg', cfg); mostrandoConfig = false; rede.erro = ''; render(); sincroniza();
    }
    else if (a === 'dia') { sel = sel === el.dataset.dia ? null : el.dataset.dia; render(); }
    else if (a === 'novo') { folha = { tipo: 'menu', dia: null }; render(); }
    else if (a === 'novo-dia') { folha = { tipo: 'menu', dia: sel }; render(); }
    else if (a === 'form') { folha = { tipo: el.dataset.tipo, dia: folha && folha.dia, padrao: null }; render(); }
    else if (a === 'salvar') {
      const r = lerFormulario();
      if (typeof r === 'string') { $('#f-erro').textContent = r; return; }
      if (!r.length) { folha = null; render(); return; }
      fila.push(...r); salva(); folha = null; render(); avisa(r.length > 1 ? `${r.length} itens guardados` : 'Guardado'); enviar();
    }
    else if (a === 'feita') {
      const v = visao(snap, enviados, fila), it = v.pend.find((x) => x.id === el.dataset.id); if (!it) return;
      fila.push(bilhete('feita', { alvo: it.id, feito: !it.feito })); salva(); render(); enviar();
    }
  });

  /* ----- partida ----- */
  window.addEventListener('online', () => { rede.offline = false; sincroniza(); });
  window.addEventListener('offline', () => { rede.offline = true; redesenha(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && cfg) sincroniza(); });
  setInterval(() => { if (!document.hidden && cfg && !digitando()) sincroniza(); else if (!document.hidden) redesenha(); }, 60000);
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) navigator.serviceWorker.register('sw.js').catch(() => {});
  render();
  if (cfg) sincroniza();
})();
