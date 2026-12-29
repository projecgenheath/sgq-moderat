#!/usr/bin/env node
/* Testes da recuperação de conflitos da nuvem sobre a sincronização em tempo real v2.3 (sem navegador):
   merge de 3 vias, jobs/uploads ativos e cancelamento, bootstrap sem base, workspace de preview,
   INSERT quando a linha não existe, push sem base_ts, pullIfNewer e regras de merge. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'src', 'supabase.js'), 'utf8');
const startMark = source.indexOf('/* Projeto público do SGQ');
const endMark = source.indexOf("document.addEventListener('visibilitychange'");
assert.ok(startMark > 0 && endMark > startMark, 'nao encontrei os marcadores do bloco Cloud em supabase.js');
const cloudCode = source.slice(startMark, endMark);

const clone = (v) => JSON.parse(JSON.stringify(v));
const stable = (v) => {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map((x) => stable(x)).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
};
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const store = new Map();
const kv = new Map();
const calls = [];
const toasts = [];
const timers = [];
const realTimers = new Set();
let confirmCalls = 0;
let renderCount = 0;
let routeCount = 0;
let activeIds = new Set();
let server = null;

const ctx = {
  AppError: class AppError extends Error { constructor(msg, code) { super(msg); this.code = code; } },
  DB: { state: null, persist: async () => {} },
  Auth: { session: { user_id: 'u1' }, temp: false },
  isSeededEmpty: () => false,
  toast: (msg, type) => { toasts.push({ msg, type }); },
  nowUTC: () => new Date().toISOString(),
  spDateTime: (x) => String(x),
  confirmDlg: async () => { confirmCalls++; return false; },
  defaultSettings: () => ({}),
  migrateSettings: (st) => st,
  renderShell: () => { renderCount++; },
  route: () => { routeCount++; },
  activeIngestionJobIds: () => activeIds,
  navigator: { onLine: true },
  location: { hostname: 'projecgenheath.github.io' },
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  },
  idb: {
    db: {}, mem: null,
    get: async (st, k) => (kv.has(st + ':' + k) ? clone(kv.get(st + ':' + k)) : null),
    set: async (st, k, v) => { kv.set(st + ':' + k, clone(v)); },
    del: async (st, k) => { kv.delete(st + ':' + k); }
  },
  setTimeout: (fn, ms) => {
    if (ms <= 1000) { const id = globalThis.setTimeout(fn, 1); realTimers.add(id); return id; }
    const id = 100000 + timers.length;
    timers.push({ id, fn, ms });
    return id;
  },
  clearTimeout: (id) => {
    if (id >= 100000) { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); }
    else if (realTimers.has(id)) { globalThis.clearTimeout(id); realTimers.delete(id); }
  },
  fetch: async (url, opts = {}) => { calls.push({ url: String(url), opts }); return server.fetch(String(url), opts); }
};
const Cloud = vm.runInNewContext(`${cloudCode}; Cloud`, ctx);

function makeServer(seedRows) {
  const srv = { rows: new Map(), calls: [], writes: [], seq: 0, autoConflict: false, deleteOnPatch: false };
  (seedRows || []).forEach((r) => srv.rows.set(r.workspace || 'moderat', {
    workspace: r.workspace || 'moderat', data: clone(r.data), updated_at: r.updated_at, updated_by: r.updated_by || 'instalacao'
  }));
  srv.nextTs = () => { srv.seq++; return new Date(Date.now() + srv.seq * 60000).toISOString(); };
  srv.otherDeviceWrite = (ws = 'moderat') => {
    const row = srv.rows.get(ws); if (!row) return;
    row.data.ai_usage = row.data.ai_usage || [];
    const n = row.data.ai_usage.filter((x) => /^srv-outro-/.test(x.id)).length + 1;
    row.data.ai_usage.push({ id: 'srv-outro-' + n, feature: 'assistant_chat', created_at: srv.nextTs() });
    row.updated_at = srv.nextTs();
  };
  srv.fetch = async (url, opts = {}) => {
    srv.calls.push({ url, opts });
    const u = new URL(url);
    const method = (opts.method || 'GET').toUpperCase();
    const body = opts.body ? JSON.parse(opts.body) : null;
    const ws = (u.searchParams.get('workspace') || '').replace(/^eq\./, '');
    if (u.pathname !== '/rest/v1/app_state') return json({}, 404);
    if (method === 'GET') {
      const row = srv.rows.get(ws);
      if (!row) return json([]);
      const select = u.searchParams.get('select') || 'data,updated_at,updated_by';
      if (!select.includes('data')) {
        if (select === 'updated_at') return json([{ updated_at: row.updated_at }]);
        return json([{ updated_at: row.updated_at, updated_by: row.updated_by }]);
      }
      return json([{ workspace: ws, data: clone(row.data), updated_at: row.updated_at, updated_by: row.updated_by }]);
    }
    if (method === 'PATCH') {
      if (srv.deleteOnPatch) { srv.rows.delete(ws); srv.deleteOnPatch = false; return json([]); }
      if (srv.autoConflict) { srv.otherDeviceWrite(ws); return json([]); }
      const row = srv.rows.get(ws);
      const cond = u.searchParams.get('updated_at') || '';
      if (!row || cond !== 'eq.' + row.updated_at) return json([]);
      const saved = { workspace: ws, data: clone(body.data), updated_at: body.updated_at, updated_by: body.updated_by };
      srv.rows.set(ws, saved);
      srv.writes.push(clone(saved));
      return json([clone(saved)]);
    }
    if (method === 'POST') {
      const newWs = body.workspace;
      if (srv.rows.has(newWs)) return json({ code: '23505', message: 'duplicate key value violates unique constraint' }, 409);
      const saved = { workspace: newWs, data: clone(body.data), updated_at: body.updated_at, updated_by: body.updated_by };
      srv.rows.set(newWs, saved);
      srv.writes.push(clone(saved));
      return json([clone(saved)], 201);
    }
    return json({}, 404);
  };
  return srv;
}

function reset(seedRows) {
  if (Cloud.realtimeStop) Cloud.realtimeStop();
  Object.keys(ctx).forEach((k) => { if (Array.isArray(ctx[k]) && k === 'toasts') ctx[k].length = 0; });
  store.clear(); kv.clear(); calls.length = 0; toasts.length = 0; timers.length = 0;
  realTimers.forEach((id) => globalThis.clearTimeout(id)); realTimers.clear();
  confirmCalls = 0; renderCount = 0; routeCount = 0; activeIds = new Set();
  ctx.DB.state = null; ctx.DB.persist = async () => {};
  ctx.Auth.session = { user_id: 'u1' }; ctx.location.hostname = 'projecgenheath.github.io';
  ctx.isSeededEmpty = () => false;
  Object.assign(Cloud, {
    _pushing: false, _pending: false, _pulling: false, _booting: false, _applyingRemote: false, _dirty: false,
    _changeSeq: 0, _remotePending: null, _ownTsMap: {}, _base: null, _baseTs: null, _baseWs: null, _timer: null,
    _lastPullCheck: 0, _epoch: 0, _pendingUiReason: null, _typingWatch: null, _rt: null
  });
  server = makeServer(seedRows);
  store.set('sb.session', JSON.stringify({ access_token: 'tok-teste', refresh_token: 'ref', user: { email: 'rt@teste' }, expires_at: Date.now() + 3600000 }));
}

const TS0 = '2026-12-29T15:00:00.000Z';
function makeBase() {
  return {
    meta: { version: 1, seq: { doc: 1 }, created_at: '2026-12-01T10:00:00.000Z' },
    settings: { ai: { provider: 'cloud', model: 'deepseek-v4.1-flash-1214', api_key: '', temperature: 0, mask_pii: true } },
    roles: [{ key: 'RT', name: 'RT' }],
    users: [{ id: 'u1', full_name: 'Alisson', email: 'rt@teste', updated_at: '2026-12-01T10:00:00.000Z' }],
    ai_usage: [{ id: 'u-base', created_at: '2026-12-29T14:40:00.000Z' }],
    extraction_jobs: [
      { id: 'jobA', upload_id: 'upA', job_version: 1, status: 'processing', progress_pct: 65, step: 'Interpretação por IA', started_at: '2026-12-29T14:50:00.000Z', created_at: '2026-12-29T14:49:00.000Z', input_tokens: 0, output_tokens: 0, structured_output_json: null },
      { id: 'jobB', upload_id: 'upB', job_version: 1, status: 'queued', progress_pct: 0, step: 'Na fila', created_at: '2026-12-29T14:49:30.000Z' }
    ],
    document_uploads: [
      { id: 'upA', upload_status: 'queued', original_filename: 'POP-020.pdf', created_at: '2026-12-29T14:49:00.000Z' },
      { id: 'upB', upload_status: 'queued', original_filename: 'POP-021.pdf', created_at: '2026-12-29T14:49:30.000Z' }
    ],
    documents: [{ id: 'doc1', code: 'POP-019', title: 'Original', created_at: '2026-12-01T10:00:00.000Z' }],
    routines: []
  };
}

let ok = 0;
const check = async (name, fn) => { await fn(); console.log('OK  ' + name); ok++; };

await check('conflito no push (manual) combina os dois lados sem diálogo, mantém job/upload ativos (mesmo objeto) e reenvia', async () => {
  const base = makeBase(); reset([{ workspace: 'moderat', data: base, updated_at: TS0 }]);
  ctx.DB.state = clone(base);
  Cloud._rememberBase(TS0, base); Cloud.setMeta({ base_ts: TS0 });
  const jobA = ctx.DB.state.extraction_jobs[0], upA = ctx.DB.state.document_uploads[0];
  activeIds = new Set(['jobA']);
  jobA.progress_pct = 78; jobA.step = 'Consultando IA SGQ'; jobA.input_tokens = 123;
  ctx.DB.state.ai_usage.push({ id: 'u-local', created_at: '2026-12-29T15:00:10.000Z' });
  ctx.DB.state.documents[0].title = 'Editado local';
  ctx.DB.state.routines.push({ id: 'r-local', title: 'Nova rotina local', created_at: '2026-12-29T15:00:11.000Z' });
  ctx.DB.state.settings.ai.api_key = 'sk-minha-chave-local';
  const row = server.rows.get('moderat');
  row.data.ai_usage.push({ id: 'u-srv', created_at: '2026-12-29T15:00:05.000Z' });
  row.data.documents.push({ id: 'doc2', code: 'POP-020', title: 'Do servidor', created_at: '2026-12-29T15:00:04.000Z' });
  row.data.users[0].full_name = 'Alisson S.'; row.data.users[0].updated_at = '2026-12-29T15:00:06.000Z';
  row.data.extraction_jobs[1].status = 'processing'; row.data.extraction_jobs[1].progress_pct = 20; row.data.extraction_jobs[1].step = 'Upload validado';
  row.data.meta.seq.doc = 7;
  row.data.settings.ai.mask_pii = false;
  const ts1 = server.nextTs(); row.updated_at = ts1;

  const r = await Cloud.push(true);
  assert.equal(r, true);
  assert.equal(confirmCalls, 0, 'merge automático não abre diálogo de conflito');
  const patches = server.calls.filter((c) => (c.opts.method || 'GET') === 'PATCH');
  assert.equal(patches.length, 1, 'já grava direto na versão recém-lida');
  assert.ok(patches[0].url.includes('workspace=eq.moderat'));
  assert.ok(patches[0].url.includes('updated_at=eq.' + encodeURIComponent(ts1)));
  assert.equal(server.writes.length, 1);
  const st = ctx.DB.state, srv = server.rows.get('moderat').data;
  assert.equal(st.extraction_jobs[0], jobA, 'job ativo mantém a identidade do objeto');
  assert.equal(jobA.status, 'processing'); assert.equal(jobA.progress_pct, 78);
  assert.equal(st.document_uploads[0], upA, 'upload do job ativo mantém a identidade do objeto');
  const jobB = st.extraction_jobs.find((j) => j.id === 'jobB');
  assert.equal(jobB.status, 'processing'); assert.equal(jobB.progress_pct, 20);
  assert.equal(st.ai_usage.map((x) => x.id).sort().join(','), 'u-base,u-local,u-srv');
  assert.ok(st.documents.some((d) => d.id === 'doc2')); assert.equal(st.documents.find((d) => d.id === 'doc1').title, 'Editado local');
  assert.ok(st.routines.some((x) => x.id === 'r-local')); assert.equal(st.users[0].full_name, 'Alisson S.');
  assert.equal(st.meta.seq.doc, 7); assert.equal(st.settings.ai.mask_pii, false);
  assert.equal(st.settings.ai.api_key, 'sk-minha-chave-local', 'chave local não é perdida');
  assert.equal(srv.settings.ai.api_key, '', 'chave nunca vai para a nuvem');
  assert.equal(srv.extraction_jobs[0].progress_pct, 78); assert.ok(srv.documents.some((d) => d.id === 'doc2'));
  assert.equal(srv.ai_usage.map((x) => x.id).sort().join(','), 'u-base,u-local,u-srv');
  assert.equal(Cloud.syncMeta().base_ts, server.rows.get('moderat').updated_at); assert.equal(Cloud._dirty, false);
  assert.ok(toasts.some((t) => /Enviado para a nuvem/.test(t.msg)));
  assert.ok(!toasts.some((t) => /muitas alterações|ao mesmo tempo/i.test(t.msg)), 'recuperação automática não assusta com aviso de conflito');
  const savedBase = kv.get('kv:cloud_base');
  assert.equal(stable(savedBase.state), stable(srv), 'base local guardada corresponde à versão sincronizada');
  assert.equal(savedBase.ts, server.rows.get('moderat').updated_at);
});

await check('cancelamento vindo do servidor é aplicado no job ativo local (interrompe o processamento) e no upload', async () => {
  const base = makeBase(); reset([{ workspace: 'moderat', data: base, updated_at: TS0 }]);
  ctx.DB.state = clone(base);
  Cloud._rememberBase(TS0, base); Cloud.setMeta({ base_ts: TS0 });
  const jobA = ctx.DB.state.extraction_jobs[0], upA = ctx.DB.state.document_uploads[0];
  activeIds = new Set(['jobA']);
  jobA.progress_pct = 82; jobA.step = 'Quase lá'; upA.upload_status = 'processing';
  const row = server.rows.get('moderat');
  const ts1 = server.nextTs();
  row.data.extraction_jobs[0].status = 'cancelled'; row.data.extraction_jobs[0].cancelled_at = '2026-12-29T15:10:00.000Z';
  row.data.extraction_jobs[0].cancelled_by = 'u1'; row.data.extraction_jobs[0].cancel_reason = 'duplicado'; row.data.extraction_jobs[0].step = 'Excluído da fila';
  row.data.document_uploads[0].upload_status = 'cancelled'; row.data.document_uploads[0].cancelled_at = '2026-12-29T15:10:00.000Z';
  row.data.document_uploads[0].cancel_reason = 'duplicado';
  row.updated_at = ts1;

  const r = await Cloud.push(true);
  assert.equal(r, true);
  assert.equal(ctx.DB.state.extraction_jobs[0], jobA, 'referência do job ativo preservada');
  assert.equal(jobA.status, 'cancelled'); assert.equal(jobA.cancel_reason, 'duplicado'); assert.equal(jobA.step, 'Excluído da fila');
  assert.equal(ctx.DB.state.document_uploads[0], upA, 'referência do upload preservada');
  assert.equal(upA.upload_status, 'cancelled'); assert.equal(upA.cancel_reason, 'duplicado');
  assert.equal(server.rows.get('moderat').data.extraction_jobs[0].status, 'cancelled');
  assert.equal(server.rows.get('moderat').data.document_uploads[0].upload_status, 'cancelled');
  assert.equal(Cloud.syncMeta().base_ts, ts1, 'base alinhada à versão do servidor que trouxe o cancelamento');
});

await check('cancelamento local prevalece sobre snapshot antigo em processamento do servidor e é reenviado', async () => {
  const base = makeBase(); reset([{ workspace: 'moderat', data: base, updated_at: TS0 }]);
  ctx.DB.state = clone(base);
  Cloud._rememberBase(TS0, base); Cloud.setMeta({ base_ts: TS0 });
  const jobA = ctx.DB.state.extraction_jobs[0], upA = ctx.DB.state.document_uploads[0];
  activeIds = new Set(['jobA']);
  jobA.status = 'cancelled'; jobA.cancelled_at = '2026-12-29T15:20:00.000Z'; jobA.cancel_reason = 'excluído aqui'; jobA.step = 'Excluído da fila';
  upA.upload_status = 'cancelled'; upA.cancelled_at = '2026-12-29T15:20:00.000Z'; upA.cancel_reason = 'excluído aqui';
  const row = server.rows.get('moderat');
  const ts1 = server.nextTs();
  row.data.extraction_jobs[0].progress_pct = 95; row.data.extraction_jobs[0].step = 'Quase concluindo';
  row.data.document_uploads[0].upload_status = 'processing';
  row.updated_at = ts1;

  const r = await Cloud.push(true);
  assert.equal(r, true);
  assert.equal(ctx.DB.state.extraction_jobs[0], jobA);
  assert.equal(jobA.status, 'cancelled');
  assert.equal(upA.upload_status, 'cancelled');
  const srv = server.rows.get('moderat').data;
  assert.equal(srv.extraction_jobs[0].status, 'cancelled'); assert.equal(srv.extraction_jobs[0].cancel_reason, 'excluído aqui');
  assert.equal(srv.document_uploads[0].upload_status, 'cancelled');
  assert.equal(server.writes.length, 1);
});

await check('bootstrap com estados divergentes e sem base local combina sozinho, preserva job já extraído localmente e envia', async () => {
  const base = makeBase(); reset([{ workspace: 'moderat', data: base, updated_at: TS0 }]);
  ctx.DB.state = clone(base); // sem base_ts nem snapshot: atualização de versão antiga / metadados perdidos
  const jobA = ctx.DB.state.extraction_jobs[0];
  jobA.status = 'ready_review'; jobA.progress_pct = 100; jobA.finished_at = '2026-12-29T15:05:00.000Z'; jobA.output_tokens = 999;
  jobA.structured_output_json = { routines: [{ title: 'Limpeza diária' }] };
  ctx.DB.state.document_uploads[0].upload_status = 'ready_review';
  ctx.DB.state.ai_usage.push({ id: 'u-local-ing', feature: 'ingestion', created_at: '2026-12-29T15:05:01.000Z' });
  const row = server.rows.get('moderat');
  const ts1 = server.nextTs();
  row.data.ai_usage.push({ id: 'u-srv-assist', feature: 'assistant_chat', created_at: '2026-12-29T15:03:00.000Z' });
  row.data.documents.push({ id: 'doc-srv', code: 'POP-020', title: 'Servidor', created_at: '2026-12-29T15:02:00.000Z' });
  row.updated_at = ts1;

  await Cloud.bootstrap();
  assert.equal(confirmCalls, 0, 'não pergunta nem oferece restaurar descartando o local');
  const st = ctx.DB.state;
  const mergedJob = st.extraction_jobs.find((j) => j.id === 'jobA');
  assert.equal(mergedJob.status, 'ready_review'); assert.equal(mergedJob.output_tokens, 999);
  assert.equal(JSON.stringify(mergedJob.structured_output_json), JSON.stringify({ routines: [{ title: 'Limpeza diária' }] }));
  assert.equal(st.document_uploads.find((u) => u.id === 'upA').upload_status, 'ready_review');
  assert.ok(st.ai_usage.some((x) => x.id === 'u-local-ing')); assert.ok(st.ai_usage.some((x) => x.id === 'u-srv-assist'));
  assert.ok(st.documents.some((d) => d.id === 'doc-srv'));
  assert.ok(toasts.some((t) => /Dados combinados/.test(t.msg)));
  await wait(80); // schedulePush(250) do bootstrap
  const srv = server.rows.get('moderat').data;
  assert.equal(srv.extraction_jobs.find((j) => j.id === 'jobA').status, 'ready_review');
  assert.equal(srv.extraction_jobs.find((j) => j.id === 'jobA').output_tokens, 999);
  assert.ok(srv.ai_usage.some((x) => x.id === 'u-local-ing')); assert.ok(srv.ai_usage.some((x) => x.id === 'u-srv-assist'));
  assert.ok(srv.documents.some((d) => d.id === 'doc-srv'));
  assert.equal(Cloud.syncMeta().base_ts, server.rows.get('moderat').updated_at);
});

await check('conflito persistente não sobrescreve o servidor, preserva o local, avisa uma vez e agenda nova tentativa', async () => {
  const base = makeBase(); reset([{ workspace: 'moderat', data: base, updated_at: TS0 }]);
  ctx.DB.state = clone(base);
  Cloud._rememberBase(TS0, base); Cloud.setMeta({ base_ts: TS0 });
  const jobA = ctx.DB.state.extraction_jobs[0], upA = ctx.DB.state.document_uploads[0];
  activeIds = new Set(['jobA']);
  jobA.progress_pct = 80; jobA.step = 'Quase lá';
  server.autoConflict = true;
  const r = await Cloud.push(false);
  assert.equal(r, false);
  assert.equal(server.calls.filter((c) => (c.opts.method || 'GET') === 'PATCH').length, 5, 'tenta 5 vezes antes de desistir nesta rodada');
  assert.equal(server.rows.get('moderat').data.extraction_jobs[0].progress_pct, 65, 'servidor não foi sobrescrito');
  assert.equal(ctx.DB.state.extraction_jobs[0], jobA); assert.equal(jobA.progress_pct, 80);
  assert.equal(ctx.DB.state.document_uploads[0], upA);
  assert.equal(ctx.DB.state.ai_usage.filter((x) => /^srv-outro-/.test(x.id)).length, 5, 'cada rodada agregou as novidades do servidor');
  assert.equal(Cloud.syncMeta().base_ts, server.rows.get('moderat').updated_at);
  assert.equal(toasts.filter((t) => /muitas alterações simultâneas/i.test(t.msg)).length, 1);
  assert.ok(timers.some((t) => t.ms >= 12000), 'nova tentativa automática agendada');
  server.autoConflict = false;
  const r2 = await Cloud.push(false);
  assert.equal(r2, true, 'na rodada seguinte o envio se recupera');
  assert.equal(server.rows.get('moderat').data.extraction_jobs[0].progress_pct, 80);
  assert.equal(ctx.DB.state.extraction_jobs[0], jobA);
  assert.equal(server.rows.get('moderat').data.ai_usage.filter((x) => /^srv-outro-/.test(x.id)).length, 5);
  assert.equal(Cloud._dirty, false);
});

await check('workspace novo é criado por INSERT e o preview local usa workspace separado sem tocar em produção', async () => {
  const base = makeBase(); const prodBase = makeBase(); prodBase.documents[0].title = 'Produção intacta';
  reset([{ workspace: 'moderat', data: prodBase, updated_at: TS0 }]);
  const prodBefore = clone(server.rows.get('moderat'));
  ctx.location.hostname = '127.0.0.1';
  ctx.DB.state = clone(base);
  assert.equal(Cloud.workspace(), 'moderat-dev');
  const r = await Cloud.push(false);
  assert.equal(r, true);
  const post = server.calls.find((c) => c.opts.method === 'POST'); assert.ok(post, 'deveria criar a linha com POST');
  const postBody = JSON.parse(post.opts.body);
  assert.equal(postBody.workspace, 'moderat-dev'); assert.ok(server.rows.has('moderat-dev'));
  assert.equal(stable(server.rows.get('moderat')), stable(prodBefore), 'linha de produção não foi alterada');
  assert.equal(server.calls.filter((c) => (c.opts.method || 'GET') === 'PATCH').length, 0);
  assert.ok(!store.has('sb.sync'), 'metadados de produção não são misturados');
  assert.ok(store.has('sb.sync.moderat-dev'));
  assert.ok(kv.has('kv:cloud_base.moderat-dev')); assert.ok(!kv.has('kv:cloud_base'));
  assert.equal(Cloud.syncMeta().base_ts, server.rows.get('moderat-dev').updated_at);
  const r2 = await Cloud.push(false); assert.equal(r2, true);
  const patches = server.calls.filter((c) => c.opts.method === 'PATCH');
  assert.equal(patches.length, 1);
  assert.ok(patches[0].url.includes('workspace=eq.moderat-dev')); assert.ok(patches[0].url.includes('updated_at=eq.'));
  ctx.location.hostname = 'localhost'; assert.equal(Cloud.workspace(), 'moderat-dev');
  ctx.location.hostname = '192.168.0.10'; assert.equal(Cloud.workspace(), 'moderat-dev');
  ctx.location.hostname = ''; assert.equal(Cloud.workspace(), 'moderat-dev');
  ctx.location.hostname = 'projecgenheath.github.io'; assert.equal(Cloud.workspace(), 'moderat');
  store.set('sb.workspace', 'moderat-teste'); assert.equal(Cloud.workspace(), 'moderat-teste');
  store.delete('sb.workspace'); assert.equal(Cloud.workspace(), 'moderat');
});

await check('linha removida durante o PATCH: INSERT recria o workspace em vez de falhar para sempre', async () => {
  const base = makeBase(); reset([{ workspace: 'moderat', data: base, updated_at: TS0 }]);
  ctx.DB.state = clone(base);
  ctx.DB.state.documents[0].title = 'Alteração local';
  Cloud._rememberBase(TS0, base); Cloud.setMeta({ base_ts: TS0 });
  server.deleteOnPatch = true;
  const r = await Cloud.push(false);
  assert.equal(r, true);
  assert.equal(server.calls.filter((c) => (c.opts.method || 'GET') === 'PATCH').length, 1);
  const posts = server.calls.filter((c) => c.opts.method === 'POST');
  assert.equal(posts.length, 1);
  assert.equal(JSON.parse(posts[0].opts.body).workspace, 'moderat');
  const row = server.rows.get('moderat');
  assert.ok(row); assert.equal(row.data.documents[0].title, 'Alteração local');
  assert.equal(Cloud.syncMeta().base_ts, row.updated_at);
});

await check('push sem base_ts lê e combina a versão atual antes de gravar (não sobrescreve às cegas)', async () => {
  const base = makeBase(); reset([{ workspace: 'moderat', data: base, updated_at: TS0 }]);
  ctx.DB.state = clone(base);
  ctx.DB.state.ai_usage.push({ id: 'u-local', created_at: '2026-12-29T15:00:10.000Z' });
  const jobA = ctx.DB.state.extraction_jobs[0]; activeIds = new Set(['jobA']); jobA.progress_pct = 80;
  const row = server.rows.get('moderat');
  const ts1 = server.nextTs();
  row.data.ai_usage.push({ id: 'u-srv', created_at: '2026-12-29T15:00:05.000Z' });
  row.data.documents.push({ id: 'doc-srv', title: 'Servidor', created_at: '2026-12-29T15:00:04.000Z' });
  row.updated_at = ts1;

  const r = await Cloud.push(false);
  assert.equal(r, true);
  const patches = server.calls.filter((c) => (c.opts.method || 'GET') === 'PATCH');
  assert.equal(patches.length, 1, 'já grava direto na versão atual depois de combinar');
  assert.ok(patches[0].url.includes('updated_at=eq.' + encodeURIComponent(ts1)));
  assert.equal(ctx.DB.state.extraction_jobs[0], jobA); assert.equal(jobA.progress_pct, 80);
  assert.ok(ctx.DB.state.ai_usage.some((x) => x.id === 'u-srv')); assert.ok(ctx.DB.state.ai_usage.some((x) => x.id === 'u-local'));
  assert.ok(ctx.DB.state.documents.some((d) => d.id === 'doc-srv'));
  assert.equal(server.rows.get('moderat').data.ai_usage.map((x) => x.id).sort().join(','), 'u-base,u-local,u-srv');
  assert.equal(server.rows.get('moderat').data.extraction_jobs[0].progress_pct, 80);
  assert.ok(server.rows.get('moderat').data.documents.some((d) => d.id === 'doc-srv'));
});

await check('pullIfNewer com alterações locais pendentes combina e envia; sem pendências restaura do servidor', async () => {
  const base = makeBase(); reset([{ workspace: 'moderat', data: base, updated_at: TS0 }]);
  ctx.DB.state = clone(base);
  Cloud._rememberBase(TS0, base); Cloud.setMeta({ base_ts: TS0 });
  const jobA = ctx.DB.state.extraction_jobs[0];
  jobA.status = 'ready_review'; jobA.progress_pct = 100; jobA.finished_at = '2026-12-29T15:05:00.000Z';
  ctx.DB.state.ai_usage.push({ id: 'u-local', created_at: '2026-12-29T15:05:01.000Z' });
  Cloud._dirty = true;
  const row = server.rows.get('moderat');
  const ts1 = server.nextTs();
  row.data.documents.push({ id: 'doc-srv-1', title: 'Servidor 1', created_at: '2026-12-29T15:04:00.000Z' });
  row.data.ai_usage.push({ id: 'u-srv-1', created_at: '2026-12-29T15:04:01.000Z' });
  row.updated_at = ts1;

  const got = await Cloud.pullIfNewer(true);
  assert.equal(got, true);
  assert.equal(ctx.DB.state.extraction_jobs.find((j) => j.id === 'jobA').status, 'ready_review');
  assert.ok(ctx.DB.state.documents.some((d) => d.id === 'doc-srv-1'));
  assert.ok(toasts.some((t) => /Dados combinados em tempo real/.test(t.msg)));
  await wait(80); // schedulePush(300) após a mescla
  let srv = server.rows.get('moderat').data;
  assert.equal(srv.extraction_jobs.find((j) => j.id === 'jobA').status, 'ready_review');
  assert.ok(srv.ai_usage.some((x) => x.id === 'u-srv-1')); assert.ok(srv.ai_usage.some((x) => x.id === 'u-local'));
  assert.equal(Cloud._dirty, false);
  // Sem alterações pendentes: o comportamento de atualização em tempo real continua igual.
  const renderBefore = renderCount;
  const ts2 = server.nextTs();
  server.rows.get('moderat').data.documents.push({ id: 'doc-srv-2', title: 'Servidor 2', created_at: '2026-12-29T15:06:00.000Z' });
  server.rows.get('moderat').updated_at = ts2; Cloud._lastPullCheck = 0;
  const got2 = await Cloud.pullIfNewer(true);
  assert.equal(got2, true); assert.equal(renderCount, renderBefore + 1);
  assert.ok(ctx.DB.state.documents.some((d) => d.id === 'doc-srv-2'));
  assert.ok(toasts.some((t) => /Atualizado em tempo real/.test(t.msg)));
});

await check('pullIfNewer sem pendências mas com job ativo preserva o objeto do job e envia o progresso combinado', async () => {
  const base = makeBase(); reset([{ workspace: 'moderat', data: base, updated_at: TS0 }]);
  ctx.DB.state = clone(base);
  Cloud._rememberBase(TS0, base); Cloud.setMeta({ base_ts: TS0 });
  const jobA = ctx.DB.state.extraction_jobs[0], upA = ctx.DB.state.document_uploads[0];
  activeIds = new Set(['jobA']); jobA.progress_pct = 80; jobA.step = 'Gravando'; upA.upload_status = 'processing'; Cloud._dirty = false;
  const row = server.rows.get('moderat');
  const ts1 = server.nextTs();
  row.data.documents.push({ id: 'doc-srv-3', title: 'Servidor 3', created_at: '2026-12-29T15:04:00.000Z' });
  row.data.extraction_jobs[0].progress_pct = 65; // snapshot antigo do próprio job
  row.data.document_uploads[0].upload_status = 'queued';
  row.updated_at = ts1;

  const got = await Cloud.pullIfNewer(true);
  assert.equal(got, true);
  assert.equal(ctx.DB.state.extraction_jobs[0], jobA, 'job ativo continua sendo o mesmo objeto');
  assert.equal(ctx.DB.state.document_uploads[0], upA, 'upload do job ativo continua sendo o mesmo objeto');
  assert.equal(jobA.progress_pct, 80); assert.equal(jobA.step, 'Gravando'); assert.equal(upA.upload_status, 'processing');
  assert.ok(ctx.DB.state.documents.some((d) => d.id === 'doc-srv-3'));
  await wait(80);
  const srv = server.rows.get('moderat').data;
  assert.equal(srv.extraction_jobs[0].progress_pct, 80, 'progresso local reenviado');
  assert.equal(srv.document_uploads[0].upload_status, 'processing');
  assert.ok(srv.documents.some((d) => d.id === 'doc-srv-3'));
  assert.equal(Cloud._dirty, false);
});

await check('regras de merge: job ativo, status avançado, cancelamento, upload ativo e api_key da nuvem ignorada', () => {
  reset(null);
  const mkJob = (id, status, extra = {}) => ({ id, upload_id: 'up-' + id, status, progress_pct: 0, step: 'x', created_at: '2026-12-29T14:00:00.000Z', ...extra });
  const base = {
    meta: { seq: {} }, users: [{ id: 'u1' }], settings: { ai: { api_key: 'sk-local', model: 'm1' } },
    documents: [{ id: 'd1', title: 'Base', updated_at: '2026-12-29T14:00:00.000Z' }],
    extraction_jobs: [
      mkJob('jAtivo', 'processing', { progress_pct: 50 }),
      mkJob('jLocalPronto', 'processing', { progress_pct: 60 }),
      mkJob('jCancelRemoto', 'processing', { progress_pct: 40 }),
      mkJob('jCancelLocal', 'processing', { progress_pct: 45 })
    ],
    document_uploads: [
      { id: 'up-jAtivo', upload_status: 'queued' },
      { id: 'up-jCancelRemoto', upload_status: 'queued' }
    ]
  };
  const local = clone(base), remote = clone(base);
  activeIds = new Set(['jAtivo']);
  local.extraction_jobs[0].progress_pct = 80;
  remote.extraction_jobs[0].progress_pct = 65;
  local.extraction_jobs[1].status = 'ready_review'; local.extraction_jobs[1].progress_pct = 100; local.extraction_jobs[1].finished_at = '2026-12-29T15:10:00.000Z';
  remote.extraction_jobs[1].progress_pct = 30;
  remote.extraction_jobs[2].status = 'cancelled'; remote.extraction_jobs[2].cancelled_at = '2026-12-29T15:11:00.000Z'; remote.extraction_jobs[2].cancel_reason = 'remoto';
  local.extraction_jobs[2].progress_pct = 70;
  local.extraction_jobs[3].status = 'cancelled'; local.extraction_jobs[3].cancelled_at = '2026-12-29T15:12:00.000Z'; local.extraction_jobs[3].cancel_reason = 'local';
  remote.extraction_jobs[3].progress_pct = 75;
  local.document_uploads[0].upload_status = 'processing';
  local.document_uploads[1].upload_status = 'processing';
  remote.document_uploads[1].upload_status = 'cancelled'; remote.document_uploads[1].cancelled_at = '2026-12-29T15:13:00.000Z';
  local.documents[0].title = 'Local'; local.documents[0].updated_at = '2026-12-29T15:00:00.000Z';
  remote.documents[0].title = 'Remoto'; remote.documents[0].updated_at = '2026-12-29T15:05:00.000Z';
  local.settings.ai.api_key = 'sk-local';

  const info = Cloud._mergeStates(local, remote, base);
  const j = (id) => info.state.extraction_jobs.find((x) => x.id === id);
  const u = (id) => info.state.document_uploads.find((x) => x.id === id);
  assert.equal(j('jAtivo').progress_pct, 80, 'job ativo local prevalece');
  assert.equal(j('jLocalPronto').status, 'ready_review', 'job concluído localmente não regride para processing');
  assert.equal(j('jLocalPronto').progress_pct, 100);
  assert.equal(j('jCancelRemoto').status, 'cancelled'); assert.equal(j('jCancelRemoto').cancel_reason, 'remoto');
  assert.equal(j('jCancelLocal').status, 'cancelled'); assert.equal(j('jCancelLocal').cancel_reason, 'local');
  assert.equal(u('up-jAtivo').upload_status, 'processing', 'upload ligado a job ativo mantém o estado local');
  assert.equal(u('up-jCancelRemoto').upload_status, 'cancelled', 'cancelamento do upload na nuvem prevalece');
  assert.equal(info.state.documents[0].title, 'Remoto', 'conflito no mesmo campo geral: nuvem prevalece (v2.3)');
  assert.equal(info.state.settings.ai.api_key, 'sk-local');
  assert.equal(info.changed, true);

  const local2 = clone(base); local2.settings.ai.api_key = '';
  const remote2 = clone(base); remote2.settings.ai.api_key = 'sk-injetada-na-nuvem'; remote2.settings.ai.model = 'm2';
  const info2 = Cloud._mergeStates(local2, remote2, clone(base));
  assert.equal(info2.state.settings.ai.api_key, '', 'chave de API nunca é adotada da nuvem');
  assert.equal(info2.state.settings.ai.model, 'm2');
});

await check('aba antiga com estado anterior não desfaz reparo de job/upload na nuvem nem ressuscita itens removidos', async () => {
  const base = makeBase();
  base.extraction_jobs = [
    { id: 'jobFix', upload_id: 'upFix', job_version: 1, status: 'ready_review', progress_pct: 100, step: 'Aguardando revisão', diff_mode: true, items_ids: ['old-meta', 'old-rem'], item_stats: { total: 2, added: 1, removed: 1, modified: 0 }, warnings: ['Código POP-000 não aparece no documento'], structured_output_json: { document_metadata: { code: 'POP-000', title: 'Ajustes de malhas pós cirúrgicas no pós-venda', confidence: 0.7 } }, created_at: '2026-12-29T14:49:00.000Z', finished_at: '2026-12-29T14:55:00.000Z' },
    { id: 'jobDone', upload_id: 'upDone', job_version: 1, status: 'approved', progress_pct: 100, step: 'Aprovado', diff_mode: true, items_ids: ['done-meta'], item_stats: { total: 1, added: 1, removed: 0, modified: 0 }, warnings: ['Código POP-000 não aparece no documento'], structured_output_json: { document_metadata: { code: 'POP-000', title: 'Revisão gerencial', confidence: 0.65 } }, created_at: '2026-12-29T14:49:10.000Z', finished_at: '2026-12-29T14:56:00.000Z' }
  ];
  base.document_uploads = [
    { id: 'upFix', upload_status: 'ready_review', original_filename: 'POP-021 - Ajuste de Malha Pós-Cirúrgica no Pós-Venda - R02.docx', detected_doc_code: 'RQ-033', created_at: '2026-12-29T14:48:00.000Z' },
    { id: 'upDone', upload_status: 'approved', original_filename: 'POP-001 - Revisão Gerencial - R02.docx', detected_doc_code: 'RQ-002', created_at: '2026-12-29T14:48:10.000Z' }
  ];
  base.extracted_items = [
    { id: 'old-meta', job_id: 'jobFix', item_type: 'metadata', diff_type: 'new', review_status: 'approved', proposed_payload: { code: 'POP-000' } },
    { id: 'old-rem', job_id: 'jobFix', item_type: 'routine', diff_type: 'removed', review_status: 'pending', proposed_payload: { title: 'Antigo removido' } },
    { id: 'done-meta', job_id: 'jobDone', item_type: 'metadata', diff_type: 'new', review_status: 'approved', proposed_payload: { code: 'POP-000' } }
  ];
  reset([{ workspace: 'moderat', data: base, updated_at: TS0 }]);
  ctx.DB.state = clone(base);
  Cloud._rememberBase(TS0, base); Cloud.setMeta({ base_ts: TS0 });
  // Aba antiga: nada mudou em jobs/uploads/itens, mas há uma alteração local pendente em outro lugar.
  ctx.DB.state.ai_usage.push({ id: 'u-local-aba-antiga', created_at: '2026-12-29T15:00:10.000Z' });
  Cloud._dirty = true;
  // Reparo autorizado gravado direto na nuvem enquanto a aba antiga continua aberta.
  const row = server.rows.get('moderat'); const srv = row.data;
  srv.ai_usage.push({ id: 'u-srv', created_at: '2026-12-29T15:00:05.000Z' });
  const jf = srv.extraction_jobs.find((j) => j.id === 'jobFix');
  jf.diff_mode = false; jf.items_ids = ['new-meta', 'new-ev']; jf.item_stats = { total: 2, added: 2, removed: 0, modified: 0 };
  jf.warnings = ['Código POP-000 não é o código próprio do documento; usado o código do arquivo (POP-021).'];
  jf.structured_output_json = { document_metadata: { code: 'POP-021', title: 'Ajuste de Malha Pós-Cirúrgica no Pós-Venda', confidence: 0.55 } };
  const jd = srv.extraction_jobs.find((j) => j.id === 'jobDone');
  jd.warnings = ['Código corrigido no reparo: POP-000 → POP-001.'];
  jd.structured_output_json = { document_metadata: { code: 'POP-001', title: 'Revisão Gerencial', confidence: 0.65 } };
  srv.document_uploads.find((u) => u.id === 'upFix').detected_doc_code = 'POP-021';
  srv.document_uploads.find((u) => u.id === 'upDone').detected_doc_code = 'POP-001';
  srv.extracted_items = srv.extracted_items.filter((i) => !['old-meta', 'old-rem', 'done-meta'].includes(i.id)).concat([
    { id: 'new-meta', job_id: 'jobFix', item_type: 'metadata', diff_type: 'new', review_status: 'pending', proposed_payload: { code: 'POP-021' } },
    { id: 'new-ev', job_id: 'jobFix', item_type: 'event_trigger', diff_type: 'new', review_status: 'pending', proposed_payload: { title: 'Novo evento' } },
    { id: 'done-meta', job_id: 'jobDone', item_type: 'metadata', diff_type: 'new', review_status: 'approved', proposed_payload: { code: 'POP-001' } }
  ]);
  const ts1 = server.nextTs(); row.updated_at = ts1;

  const r = await Cloud.push(true);
  assert.equal(r, true);
  const pushed = server.rows.get('moderat').data;
  const pj = pushed.extraction_jobs.find((j) => j.id === 'jobFix');
  assert.equal(pj.structured_output_json.document_metadata.code, 'POP-021', 'job em revisão não volta para POP-000');
  assert.equal(pj.structured_output_json.document_metadata.confidence, 0.55);
  assert.equal(pj.diff_mode, false); assert.deepEqual(pj.items_ids, ['new-meta', 'new-ev']);
  assert.deepEqual(pj.item_stats, { total: 2, added: 2, removed: 0, modified: 0 });
  assert.equal(pj.warnings[0], 'Código POP-000 não é o código próprio do documento; usado o código do arquivo (POP-021).');
  assert.equal(pushed.extraction_jobs.find((j) => j.id === 'jobDone').structured_output_json.document_metadata.code, 'POP-001');
  assert.equal(pushed.document_uploads.find((u) => u.id === 'upFix').detected_doc_code, 'POP-021');
  assert.equal(pushed.document_uploads.find((u) => u.id === 'upDone').detected_doc_code, 'POP-001');
  assert.deepEqual(pushed.extracted_items.map((i) => i.id).sort(), ['done-meta', 'new-ev', 'new-meta'], 'itens antigos removidos não voltam misturados aos novos');
  assert.ok(pushed.ai_usage.some((x) => x.id === 'u-local-aba-antiga'));
  assert.ok(pushed.ai_usage.some((x) => x.id === 'u-srv'));
  assert.ok(ctx.DB.state.extracted_items.every((i) => !['old-meta', 'old-rem'].includes(i.id)));
  assert.equal(ctx.DB.state.extraction_jobs.find((j) => j.id === 'jobFix').structured_output_json.document_metadata.code, 'POP-021');
});

await check('aprovação local em aba antiga mantém metadados reparados da nuvem no mesmo job', async () => {
  const base = makeBase();
  base.extraction_jobs = [
    { id: 'jobFix', upload_id: 'upFix', job_version: 1, status: 'ready_review', progress_pct: 100, step: 'Aguardando revisão', diff_mode: true, items_ids: ['old-meta'], warnings: ['Código POP-000 não aparece no documento'], structured_output_json: { document_metadata: { code: 'POP-000', confidence: 0.7 } }, created_at: '2026-12-29T14:49:00.000Z', finished_at: '2026-12-29T14:55:00.000Z' }
  ];
  base.document_uploads = [
    { id: 'upFix', upload_status: 'ready_review', original_filename: 'POP-021 - Ajuste de Malha - R02.docx', detected_doc_code: 'RQ-033', created_at: '2026-12-29T14:48:00.000Z' }
  ];
  base.extracted_items = [{ id: 'old-meta', job_id: 'jobFix', item_type: 'metadata', diff_type: 'new', review_status: 'pending', proposed_payload: { code: 'POP-000' } }];
  reset([{ workspace: 'moderat', data: base, updated_at: TS0 }]);
  ctx.DB.state = clone(base);
  Cloud._rememberBase(TS0, base); Cloud.setMeta({ base_ts: TS0 });
  const lj = ctx.DB.state.extraction_jobs[0];
  lj.status = 'approved'; lj.step = 'Aprovado localmente'; lj.finished_at = '2026-12-29T15:00:10.000Z';
  ctx.DB.state.document_uploads[0].upload_status = 'approved';
  Cloud._dirty = true;
  const row = server.rows.get('moderat'); const srv = row.data;
  const sj = srv.extraction_jobs[0];
  sj.diff_mode = false; sj.items_ids = ['new-meta']; sj.warnings = ['Código do arquivo usado: POP-021.'];
  sj.structured_output_json = { document_metadata: { code: 'POP-021', confidence: 0.55 } };
  srv.document_uploads[0].detected_doc_code = 'POP-021';
  srv.extracted_items = [{ id: 'new-meta', job_id: 'jobFix', item_type: 'metadata', diff_type: 'new', review_status: 'pending', proposed_payload: { code: 'POP-021' } }];
  const ts1 = server.nextTs(); row.updated_at = ts1;

  const r = await Cloud.push(true);
  assert.equal(r, true);
  const pushed = server.rows.get('moderat').data;
  const pj = pushed.extraction_jobs[0];
  assert.equal(pj.status, 'approved', 'andamento local vencedor preservado');
  assert.equal(pj.step, 'Aprovado localmente');
  assert.equal(pj.structured_output_json.document_metadata.code, 'POP-021', 'reparo de metadados da nuvem preservado');
  assert.equal(pj.structured_output_json.document_metadata.confidence, 0.55);
  assert.equal(pj.diff_mode, false); assert.deepEqual(pj.items_ids, ['new-meta']);
  assert.equal(pushed.document_uploads[0].upload_status, 'approved');
  assert.equal(pushed.document_uploads[0].detected_doc_code, 'POP-021');
  assert.deepEqual(pushed.extracted_items.map((i) => i.id), ['new-meta']);
});

console.log(`${ok}/${ok} testes de conflito da nuvem OK`);
process.exit(0);
