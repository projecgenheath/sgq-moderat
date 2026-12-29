#!/usr/bin/env node
/* Testes da sincronizacao em tempo real (Supabase Realtime) e do merge de 3 vias,
   sem navegador e sem rede real: WebSocket e API REST simulados. */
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

const ANON = 'sb_publishable_S-Wj7s-gdysgMq0UNo5xUw_bNyPhV3c';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (o) => JSON.parse(JSON.stringify(o));
const jsonRes = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
let tsSeq = 0;
const nextTs = () => new Date(Date.UTC(2030, 0, 1, 10, 0, 0) + (++tsSeq) * 1000).toISOString();
const T0 = nextTs(); const T1 = nextTs(); const T2 = nextTs(); const T3 = nextTs();

class FakeWS {
  static instances = [];
  constructor(url) {
    this.url = url; this.readyState = 0; this.sent = []; this.closedByClient = false;
    FakeWS.instances.push(this);
    setTimeout(() => { if (this.readyState === 0) { this.readyState = 1; if (this.onopen) this.onopen(); } }, 0);
  }
  send(data) { this.sent.push(JSON.parse(data)); }
  close() { if (this.readyState === 3) return; this.readyState = 3; if (this.onclose) this.onclose({ code: 1000 }); }
  /* simula o servidor derrubando a conexao */
  serverClose() { this.readyState = 3; if (this.onclose) this.onclose({ code: 1006 }); }
  joinMsg() { return this.sent.find((m) => m.event === 'phx_join'); }
  emit(obj) { if (this.onmessage) this.onmessage({ data: JSON.stringify(obj) }); }
  joinOk() {
    const j = this.joinMsg(); assert.ok(j, 'phx_join deveria ter sido enviado');
    this.emit({ topic: j.topic, event: 'phx_reply', ref: j.ref, payload: { status: 'ok', response: { postgres_changes: [{ id: 1, event: 'INSERT', schema: 'public', table: 'app_state_events', filter: 'workspace=eq.moderat' }] } } });
  }
  emitChange(rec) {
    const j = this.joinMsg();
    this.emit({ topic: j.topic, event: 'postgres_changes', payload: { data: { schema: 'public', table: 'app_state_events', type: 'INSERT', record: rec, columns: [] }, ids: [1] } });
  }
}

const store = new Map();
const idbMap = new Map();
const calls = [];
const toasts = [];
const flags = { confirm: 0, renders: 0, routes: 0 };
let server = null; // { data, updated_at, updated_by }
let patchOverride = null; // (url, opts, patchCount) => Response | null

const ctx = {
  AppError: class AppError extends Error { constructor(msg, code = 400) { super(msg); this.code = code; } },
  DB: { state: { meta: { version: 1, seq: {} }, users: [{ id: 'u1', email: 'rt@teste' }], equipment: [], settings: {} }, persist: async () => {} },
  Auth: { session: { user_id: 'u1' }, temp: false },
  isSeededEmpty: () => false,
  toast: (msg, type, ms) => { toasts.push({ msg, type }); },
  nowUTC: () => '2026-12-29T15:00:00Z',
  spDateTime: (v) => String(v),
  confirmDlg: async () => { flags.confirm++; return false; },
  defaultSettings: () => ({}),
  migrateSettings: (st) => st,
  renderShell: () => { flags.renders++; },
  route: () => { flags.routes++; },
  openModals: [],
  navigator: { onLine: true },
  WebSocket: FakeWS,
  setTimeout, clearTimeout, setInterval, clearInterval,
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  },
  idb: {
    db: {}, mem: null,
    get: async (st, k) => (idbMap.has(st + ':' + k) ? clone(idbMap.get(st + ':' + k)) : null),
    set: async (st, k, v) => { idbMap.set(st + ':' + k, clone(v)); },
    del: async (st, k) => { idbMap.delete(st + ':' + k); }
  },
  document: {
    visibilityState: 'visible', activeElement: null,
    addEventListener: () => {}, removeEventListener: () => {},
    getElementById: (id) => (id === 'app' ? {} : null),
    querySelector: () => null, createElement: () => ({ style: {}, setAttribute: () => {}, appendChild: () => {}, remove: () => {}, classList: { add: () => {} } }),
    body: { appendChild: () => {} }
  },
  window: { addEventListener: () => {} },
  fetch: async (url, opts = {}) => {
    const method = (opts.method || 'GET').toUpperCase();
    calls.push({ url, opts, method });
    const u = new URL(url);
    if (u.pathname === '/rest/v1/app_state' && method === 'GET') {
      if (!server || !server.data) return jsonRes([]);
      const select = u.searchParams.get('select') || 'data,updated_at,updated_by';
      if (!select.includes('data')) return jsonRes([{ updated_at: server.updated_at, updated_by: server.updated_by }]);
      return jsonRes([{ workspace: 'moderat', data: clone(server.data), updated_at: server.updated_at, updated_by: server.updated_by }]);
    }
    if (u.pathname === '/rest/v1/app_state' && method === 'PATCH') {
      const nPatch = calls.filter((c) => c.method === 'PATCH').length;
      if (patchOverride) { const r = patchOverride(url, opts, nPatch); if (r) return r; }
      const cond = (u.searchParams.get('updated_at') || '').replace(/^eq\./, '');
      if (cond && Date.parse(cond) !== Date.parse(server.updated_at)) return jsonRes([]); // trava otimista: corrida
      const body = JSON.parse(opts.body);
      server = { data: body.data, updated_at: nextTs(), updated_by: body.updated_by || 'rt@teste' };
      return jsonRes([{ workspace: 'moderat', data: clone(server.data), updated_at: server.updated_at, updated_by: server.updated_by }]);
    }
    return jsonRes({}, 404);
  }
};
ctx.globalThis = ctx;
const Cloud = vm.runInNewContext(`${cloudCode}; Cloud`, ctx);
Cloud._rtBackoffMs = 25;

let ok = 0;
const check = async (name, fn) => { await fn(); console.log('OK  ' + name); ok++; };

const state0 = () => ({
  meta: { version: 1, seq: { doc: 1 } },
  users: [{ id: 'u1', email: 'rt@teste', full_name: 'RT Teste' }],
  equipment: [{ id: 'e1', tag_code: 'OV.001', name: 'Overloque 01' }, { id: 'e2', tag_code: 'OV.002', name: 'Overloque 02' }],
  documents: [{ id: 'd1', code: 'POP-000', title: 'POP Inicial' }],
  audit_logs: [{ id: 'a1', seq: 1, action: 'create' }],
  notifications: [],
  settings: { ai: { provider: 'cloud', api_key: '' }, env: 'desenvolvimento' }
});
const login = () => {
  store.set('sb.session', JSON.stringify({ access_token: 'tok-rt', refresh_token: 'ref-rt', user: { email: 'rt@teste' }, expires_at: Date.now() + 3600000 }));
};
const reset = (baseTs = T0) => {
  Cloud.realtimeStop(); if (Cloud._timer) { clearTimeout(Cloud._timer); Cloud._timer = null; }
  Cloud._pushing = false; Cloud._pending = false; Cloud._pulling = false; Cloud._booting = false; Cloud._applyingRemote = false; Cloud._dirty = false; Cloud._remotePending = null; Cloud._lastPullCheck = 0; Cloud._ownTsMap = {};
  FakeWS.instances.length = 0; calls.length = 0; toasts.length = 0; flags.confirm = 0; flags.renders = 0; flags.routes = 0; patchOverride = null;
  idbMap.clear(); store.clear(); login(); server = null;
  if (baseTs) Cloud.setMeta({ base_ts: baseTs });
};

/* ---------- 1. conexao Realtime: URL, phx_join, assinatura, status ---------- */
await check('realtime conecta no WebSocket do Supabase e assina INSERT de app_state_events', async () => {
  reset(T0); const st = state0();
  ctx.DB.state = clone(st); server = { data: clone(st), updated_at: T0, updated_by: 'rt@teste' };
  Cloud.realtimeStart(); await sleep(15);
  assert.equal(FakeWS.instances.length, 1);
  const ws = FakeWS.instances[0];
  assert.equal(ws.url, 'wss://rkqjhfskacpolymkoqme.supabase.co/realtime/v1/websocket?apikey=' + encodeURIComponent(ANON) + '&vsn=1.0.0');
  assert.equal(Cloud.realtimeStatus(), 'connecting');
  const j = ws.joinMsg(); assert.ok(j);
  assert.match(j.topic, /^realtime:sgq:moderat:/);
  assert.equal(j.payload.access_token, 'tok-rt');
  assert.deepEqual(j.payload.config.postgres_changes, [{ event: 'INSERT', schema: 'public', table: 'app_state_events', filter: 'workspace=eq.moderat' }]);
  ws.joinOk();
  assert.equal(Cloud.realtimeStatus(), 'connected');
  assert.ok(Cloud.syncMeta().last_realtime);
  await sleep(10);
  // o join bem-sucedido forca uma checagem por REST; como base_ts == servidor, nada e adotado
  assert.equal(flags.renders, 0);
  Cloud.realtimeStop();
});

/* ---------- 2. evento de outro dispositivo: busca estado, adota, atualiza a tela, sem eco ---------- */
await check('evento em tempo real de outro dispositivo atualiza o estado e a tela sem reenviar eco', async () => {
  reset(T0); const st = state0();
  ctx.DB.state = clone(st); server = { data: clone(st), updated_at: T0, updated_by: 'rt@teste' };
  Cloud.realtimeStart(); await sleep(15); const ws = FakeWS.instances[0]; ws.joinOk(); await sleep(25);
  // outra pessoa (GQ) adicionou um equipamento e uma notificacao na nuvem depois que conectamos
  const remote = clone(st); remote.equipment.push({ id: 'e3', tag_code: 'OV.003', name: 'Overloque 03' }); remote.notifications.push({ id: 'n1', user_id: 'u1', title: 'Nova', read: false });
  server = { data: remote, updated_at: T1, updated_by: 'gq@moderat.com' };
  calls.length = 0; toasts.length = 0; flags.renders = 0;
  ws.emitChange({ id: 9, workspace: 'moderat', updated_at: T1, updated_by: 'gq@moderat.com' });
  await sleep(80);
  assert.equal(ctx.DB.state.equipment.length, 3);
  assert.equal(ctx.DB.state.equipment[2].tag_code, 'OV.003');
  assert.ok(Cloud._sameTs(Cloud.syncMeta().base_ts, T1));
  assert.equal(flags.renders, 1, 'deveria redesenhar a tela uma vez');
  assert.ok(toasts.some((t) => t.msg.includes('Atualizado em tempo real')));
  assert.equal(calls.filter((c) => c.method === 'PATCH').length, 0, 'adotar estado remoto nao pode reenviar PATCH');
  assert.equal(Cloud._dirty, false);
  await sleep(800);
  assert.equal(calls.filter((c) => c.method === 'PATCH').length, 0, 'nenhum eco depois do debounce');
  // base persistida para futuros merges = exatamente o que esta na nuvem
  const b = idbMap.get('kv:cloud_base'); assert.ok(b && Cloud._sameTs(b.ts, T1)); assert.equal(b.state.equipment.length, 3);
  Cloud.realtimeStop();
});

/* ---------- 3. eco do proprio envio e evento duplicado sao ignorados ---------- */
await check('eco do proprio PATCH e evento com o mesmo base_ts sao ignorados (sem busca redundante)', async () => {
  reset(T0); const st = state0(); ctx.DB.state = clone(st); server = { data: clone(st), updated_at: T0, updated_by: 'rt@teste' };
  Cloud.realtimeStart(); await sleep(15); const ws = FakeWS.instances[0]; ws.joinOk(); await sleep(15);
  calls.length = 0; flags.renders = 0;
  Cloud._ownAdd(T1);
  Cloud._onRealtimeChange({ workspace: 'moderat', updated_at: T1, updated_by: 'rt@teste' }); // eco
  Cloud._onRealtimeChange({ workspace: 'moderat', updated_at: T0, updated_by: 'gq@moderat.com' }); // ja conhecido
  await sleep(50);
  assert.equal(calls.length, 0); assert.equal(flags.renders, 0);
  Cloud.realtimeStop();
});

/* ---------- 4. push concorrente: mescla em vez de perguntar ---------- */
await check('push com a nuvem alterada por outro dispositivo mescla as duas versoes e reenvia (sem dialogo)', async () => {
  reset(T0); const base = state0(); ctx.DB.state = clone(base);
  Cloud._rememberBase(T0, base); // ultima versao sincronizada
  // alteracao local ainda nao enviada
  ctx.DB.state.equipment.find((e) => e.id === 'e1').name = 'Overloque 01 (local)';
  // nuvem foi alterada por outro dispositivo
  const remote = clone(base); remote.equipment.find((e) => e.id === 'e2').name = 'Overloque 02 (remoto)'; remote.audit_logs.push({ id: 'a2', seq: 2, action: 'update' }); remote.notifications.push({ id: 'n2', user_id: 'u1', title: 'Remota' });
  server = { data: remote, updated_at: T1, updated_by: 'gq@moderat.com' };
  await Cloud.push(true);
  assert.equal(flags.confirm, 0, 'nao pode abrir dialogo de conflito');
  const e1 = ctx.DB.state.equipment.find((e) => e.id === 'e1'), e2 = ctx.DB.state.equipment.find((e) => e.id === 'e2');
  assert.equal(e1.name, 'Overloque 01 (local)'); assert.equal(e2.name, 'Overloque 02 (remoto)');
  assert.equal(Array.from(ctx.DB.state.audit_logs, (a) => a.id).join(','), 'a1,a2');
  assert.ok(ctx.DB.state.notifications.some((n) => n.id === 'n2'));
  const patches = calls.filter((c) => c.method === 'PATCH');
  assert.equal(patches.length, 1);
  assert.ok(patches[0].url.includes('updated_at=eq.' + encodeURIComponent(T1)), 'PATCH deve usar a trava da versao remota');
  const sent = JSON.parse(patches[0].opts.body).data;
  assert.equal(sent.equipment.find((e) => e.id === 'e1').name, 'Overloque 01 (local)');
  assert.equal(sent.equipment.find((e) => e.id === 'e2').name, 'Overloque 02 (remoto)');
  assert.ok(server.data.equipment.find((e) => e.id === 'e1').name === 'Overloque 01 (local)');
  assert.ok(Cloud._sameTs(Cloud.syncMeta().base_ts, server.updated_at));
});

/* ---------- 5. corrida no PATCH (retorna vazio): busca, mescla, tenta de novo ---------- */
await check('corrida entre a checagem e o PATCH e resolvida com merge e nova tentativa', async () => {
  reset(T0); const base = state0(); ctx.DB.state = clone(base); Cloud._rememberBase(T0, base);
  ctx.DB.state.documents[0].title = 'POP editado localmente';
  const remote = clone(base); remote.documents.push({ id: 'd2', code: 'POP-001', title: 'POP criado no outro aparelho' });
  server = { data: clone(remote), updated_at: T1, updated_by: 'gq@moderat.com' };
  patchOverride = (url, opts, nPatch) => {
    if (nPatch === 1) {
      // simula outro dispositivo gravando imediatamente antes do nosso PATCH
      server = { data: clone(remote), updated_at: T2, updated_by: 'lider@moderat.com' };
      return jsonRes([]); // trava otimista falhou
    }
    return null;
  };
  await Cloud.push(true);
  assert.equal(flags.confirm, 0);
  assert.equal(calls.filter((c) => c.method === 'PATCH').length, 2);
  assert.equal(ctx.DB.state.documents.length, 2);
  assert.equal(ctx.DB.state.documents.find((d) => d.id === 'd1').title, 'POP editado localmente');
  assert.equal(ctx.DB.state.documents.find((d) => d.id === 'd2').code, 'POP-001');
  assert.equal(server.data.documents.length, 2);
  assert.equal(server.data.documents.find((d) => d.id === 'd1').title, 'POP editado localmente');
  assert.equal(flags.confirm, 0);
});

/* ---------- 6. bootstrap com divergencia offline: combina sozinho ---------- */
await check('bootstrap com alteracoes offline de dois lados combina tudo automaticamente e envia', async () => {
  reset(T0); const base = state0(); ctx.DB.state = clone(base);
  Cloud._rememberBase(T0, base);
  // este navegador editou offline e recarregou
  ctx.DB.state.equipment.find((e) => e.id === 'e1').name = 'Overloque 01 (offline)';
  // nuvem tem alteracao de outro dispositivo e base_ts antigo
  const remote = clone(base); remote.equipment.find((e) => e.id === 'e2').name = 'Overloque 02 (nuvem)'; remote.documents.push({ id: 'd9', code: 'POP-009', title: 'Novo na nuvem' });
  server = { data: remote, updated_at: T1, updated_by: 'gq@moderat.com' };
  await Cloud.bootstrap();
  assert.equal(flags.confirm, 0, 'bootstrap nao pode abrir dialogo de conflito');
  const e1 = ctx.DB.state.equipment.find((e) => e.id === 'e1'), e2 = ctx.DB.state.equipment.find((e) => e.id === 'e2');
  assert.equal(e1.name, 'Overloque 01 (offline)'); assert.equal(e2.name, 'Overloque 02 (nuvem)');
  assert.ok(ctx.DB.state.documents.some((d) => d.id === 'd9'));
  assert.ok(toasts.some((t) => t.msg.includes('Dados combinados')));
  await sleep(450); // schedulePush(250) do bootstrap
  assert.ok(server.data.equipment.find((e) => e.id === 'e1').name === 'Overloque 01 (offline)', 'estado combinado deve ser reenviado');
  assert.ok(server.data.equipment.find((e) => e.id === 'e2').name === 'Overloque 02 (nuvem)');
  assert.ok(server.data.documents.some((d) => d.id === 'd9'));
  assert.equal(flags.confirm, 0);
  Cloud.realtimeStop();
});

/* ---------- 7. alteracao local pendente + evento em tempo real: nao perde o que foi digitado ---------- */
await check('evento em tempo real com alteracao local pendente mescla e preserva os dois lados', async () => {
  reset(T0); const base = state0(); ctx.DB.state = clone(base); Cloud._rememberBase(T0, base);
  server = { data: clone(base), updated_at: T0, updated_by: 'rt@teste' };
  Cloud.realtimeStart(); await sleep(15); const ws = FakeWS.instances[0]; ws.joinOk(); await sleep(25);
  // usuario local altera e DB.persist agenda o envio (debounce 700ms)
  ctx.DB.state.equipment.find((e) => e.id === 'e1').name = 'Overloque 01 (agora)';
  await ctx.DB.persist();
  assert.equal(Cloud._dirty, true);
  // outro dispositivo grava e o evento chega antes do envio local
  const remote = clone(base); remote.equipment.find((e) => e.id === 'e2').name = 'Overloque 02 (tempo real)';
  server = { data: remote, updated_at: T1, updated_by: 'gq@moderat.com' };
  await sleep(15); // deixa o pull do join terminar
  ws.emitChange({ id: 10, workspace: 'moderat', updated_at: T1, updated_by: 'gq@moderat.com' });
  await sleep(80);
  assert.equal(ctx.DB.state.equipment.find((e) => e.id === 'e1').name, 'Overloque 01 (agora)');
  assert.equal(ctx.DB.state.equipment.find((e) => e.id === 'e2').name, 'Overloque 02 (tempo real)');
  assert.ok(toasts.some((t) => t.msg.includes('Dados combinados em tempo real')));
  await sleep(900);
  const sent = server.data.equipment;
  assert.equal(sent.find((e) => e.id === 'e1').name, 'Overloque 01 (agora)');
  assert.equal(sent.find((e) => e.id === 'e2').name, 'Overloque 02 (tempo real)');
  Cloud.realtimeStop();
});

/* ---------- 8. reconexao automatica ---------- */
await check('queda do WebSocket: status muda, reconecta sozinho com backoff e reassina', async () => {
  reset(T0); const st = state0(); ctx.DB.state = clone(st); server = { data: clone(st), updated_at: T0, updated_by: 'rt@teste' };
  Cloud.realtimeStart(); await sleep(15); const ws1 = FakeWS.instances[0]; ws1.joinOk(); assert.equal(Cloud.realtimeStatus(), 'connected');
  ws1.serverClose();
  assert.equal(Cloud.realtimeStatus(), 'connecting');
  await sleep(90);
  assert.equal(FakeWS.instances.length, 2, 'deveria abrir uma nova conexao');
  const ws2 = FakeWS.instances[1]; assert.ok(ws2.joinMsg(), 'nova conexao deve reassinar');
  ws2.joinOk(); assert.equal(Cloud.realtimeStatus(), 'connected');
  Cloud.realtimeStop();
});

/* ---------- 9. logout encerra o tempo real e limpa a base ---------- */
await check('signOutLocal encerra o WebSocket, para reconexoes e limpa a base local', async () => {
  reset(T0); const st = state0(); ctx.DB.state = clone(st); server = { data: clone(st), updated_at: T1, updated_by: 'gq@moderat.com' };
  Cloud.realtimeStart(); await sleep(15); const ws = FakeWS.instances[0]; ws.joinOk();
  idbMap.set('kv:cloud_base', { ts: T0, state: st });
  Cloud.signOutLocal();
  assert.equal(ws.readyState, 3);
  assert.equal(Cloud.realtimeStatus(), 'offline');
  assert.equal(FakeWS.instances.length, 1, 'nao pode reconectar depois do logout');
  assert.equal(store.has('sb.session'), false); assert.equal(store.has('sb.sync'), false);
  await sleep(20); assert.equal(idbMap.has('kv:cloud_base'), false);
});

/* ---------- 10. merge de 3 vias (detalhes) ---------- */
await check('merge de 3 vias: conflito no mesmo campo mantem a nuvem; listas por id sao unidas; api_key local preservada', async () => {
  reset(null);
  const b = { meta: { seq: { a: 1 } }, users: [{ id: 'u1', full_name: 'Nome' }], equipment: [{ id: 'e1', name: 'A' }], documents: [{ id: 'd1', title: 'T', content: 'v1' }], audit_logs: [], settings: { ai: { api_key: '', model: 'm1' } } };
  const l = clone(b); l.equipment[0].name = 'A local'; l.users[0].full_name = 'Nome local'; l.documents.push({ id: 'd-local', title: 'So local' }); l.audit_logs.push({ id: 'l1' }); l.settings.ai.api_key = 'sk-so-local'; l.settings.ai.model = 'm2';
  const r = clone(b); r.equipment[0].name = 'A nuvem'; r.users[0].full_name = 'Nome nuvem'; r.documents.push({ id: 'd-remoto', title: 'So nuvem' }); r.audit_logs.push({ id: 'r1' }); r.settings.ai.model = 'm3'; r.settings.ai.provider = 'cloud';
  l.settings.ai.api_key = 'sk-so-local'; r.settings.ai.api_key = '';
  const info = Cloud._mergeStates(l, r, b);
  assert.equal(info.changed, true);
  const m = info.state;
  assert.equal(m.equipment[0].name, 'A nuvem', 'mesmo campo alterado nos dois lados: nuvem prevalece');
  assert.equal(m.users[0].full_name, 'Nome nuvem');
  assert.equal(info.conflicts, 3); // equipment.name, users.full_name e settings.ai.model
  assert.equal(Array.from(m.documents, (d) => d.id).sort().join(','), 'd-local,d-remoto,d1');
  assert.equal(Array.from(m.audit_logs, (a) => a.id).sort().join(','), 'l1,r1');
  assert.equal(m.settings.ai.api_key, 'sk-so-local');
  assert.equal(m.settings.ai.model, 'm3');
  assert.equal(m.settings.ai.provider, 'cloud');
  // sem base: remoto prevalece nos campos existentes, registros novos locais sao acrescentados
  const info2 = Cloud._mergeStates(l, r, null);
  assert.equal(info2.state.equipment[0].name, 'A nuvem');
  assert.ok(info2.state.documents.some((d) => d.id === 'd-local'));
  assert.ok(info2.state.documents.some((d) => d.id === 'd-remoto'));
  assert.equal(info2.state.settings.ai.api_key, 'sk-so-local');
  // sem alteracao local: nada a reenviar
  const info3 = Cloud._mergeStates(clone(b), r, b);
  assert.equal(info3.changed, false);
  assert.equal(info3.state.equipment[0].name, 'A nuvem');
});

/* ---------- 11. checagem por REST ao voltar o foco (fallback sem Realtime) ---------- */
await check('pullIfNewer por REST tambem adota novidades sem pedir confirmacao', async () => {
  reset(T0); const st = state0(); ctx.DB.state = clone(st); Cloud._rememberBase(T0, st);
  const remote = clone(st); remote.equipment.push({ id: 'e9', tag_code: 'OV.009', name: 'Overloque 09' });
  server = { data: remote, updated_at: T1, updated_by: 'lider@moderat.com' };
  const r = await Cloud.pullIfNewer(true);
  assert.equal(r, true);
  assert.equal(ctx.DB.state.equipment.length, 3);
  assert.ok(toasts.some((t) => t.msg.includes('Atualizado em tempo real')));
  assert.equal(calls.filter((c) => c.method === 'PATCH').length, 0);
  // chamada seguinte com o mesmo servidor so confere o timestamp (GET select=updated_at), sem baixar o estado
  calls.length = 0; flags.renders = 0;
  assert.equal(await Cloud.pullIfNewer(true), false);
  assert.equal(calls.length, 1); assert.ok(calls[0].url.includes('select=updated_at'));
  assert.equal(calls.filter((c) => c.method === 'PATCH').length, 0); assert.equal(flags.renders, 0);
});

/* ---------- 12. push durante um pull em andamento aguarda a mescla (nao sobrescreve) ---------- */
await check('push chamado durante um pull em andamento aguarda a mescla e reenvia o estado combinado', async () => {
  reset(T0); const base = state0(); ctx.DB.state = clone(base); Cloud._rememberBase(T0, base);
  // alteracao local pendente
  ctx.DB.state.equipment.find((e) => e.id === 'e1').name = 'Overloque 01 (local pendente)';
  Cloud._dirty = true;
  // nuvem ja tem alteracao de outro dispositivo
  const remote = clone(base); remote.equipment.find((e) => e.id === 'e2').name = 'Overloque 02 (remoto)';
  server = { data: remote, updated_at: T1, updated_by: 'gq@moderat.com' };
  const pullP = Cloud.pullIfNewer(true);
  const pushP = Cloud.push(false); // chega enquanto o pull esta em andamento
  await Promise.all([pullP, pushP]);
  assert.equal(calls.filter((c) => c.method === 'PATCH').length, 0, 'o push nao pode ter enviado antes do pull/merge terminar');
  await sleep(450); // schedulePush(300) disparado pela mescla
  const patches = calls.filter((c) => c.method === 'PATCH');
  assert.equal(patches.length, 1);
  const sent = JSON.parse(patches[0].opts.body).data;
  assert.equal(sent.equipment.find((e) => e.id === 'e1').name, 'Overloque 01 (local pendente)');
  assert.equal(sent.equipment.find((e) => e.id === 'e2').name, 'Overloque 02 (remoto)');
  assert.equal(ctx.DB.state.equipment.find((e) => e.id === 'e1').name, 'Overloque 01 (local pendente)');
  assert.equal(ctx.DB.state.equipment.find((e) => e.id === 'e2').name, 'Overloque 02 (remoto)');
  assert.ok(server.data.equipment.find((e) => e.id === 'e1').name === 'Overloque 01 (local pendente)');
  assert.equal(Cloud._dirty, false);
});

/* ---------- 13. volta da rede: reconecta na hora, sem esperar o backoff ---------- */
await check('realtimeReconnectNow cancela o backoff e reabre o WebSocket imediatamente', async () => {
  reset(T0); const st = state0(); ctx.DB.state = clone(st); server = { data: clone(st), updated_at: T0, updated_by: 'rt@teste' };
  Cloud._rtBackoffMs = 1000; // backoff inicial de 1s
  Cloud.realtimeStart(); await sleep(15); const ws1 = FakeWS.instances[0]; ws1.joinOk(); assert.equal(Cloud.realtimeStatus(), 'connected');
  ws1.serverClose(); // agenda reconexao para daqui a 1s
  assert.ok(Cloud._rt.retryTimer, 'deveria haver um timer de backoff');
  Cloud.realtimeReconnectNow();
  assert.equal(Cloud._rt.retryTimer, null, 'o backoff deve ser cancelado');
  await sleep(25);
  assert.equal(FakeWS.instances.length, 2, 'deveria abrir a nova conexao na hora');
  const ws2 = FakeWS.instances[1]; assert.ok(ws2.joinMsg()); ws2.joinOk();
  assert.equal(Cloud.realtimeStatus(), 'connected');
  await sleep(60);
  assert.equal(FakeWS.instances.length, 2, 'o timer antigo nao pode abrir uma terceira conexao');
  Cloud._rtBackoffMs = 25; Cloud.realtimeStop();
});

/* ---------- 14. migrate do setup: SQL contem tabela de eventos, gatilho e publicacao ---------- */
await check('migracao 005 define app_state_events, trigger, RLS e publicacao Realtime idempotente', async () => {
  const sql = readFileSync(join(root, 'migrations', '005_realtime_sync.sql'), 'utf8');
  assert.ok(sql.includes('create table if not exists public.app_state_events'));
  assert.ok(sql.includes('enable row level security'));
  assert.ok(sql.includes('app_state_touch_event'));
  assert.ok(sql.includes('after insert or update on public.app_state'));
  assert.ok(sql.includes('alter publication supabase_realtime add table public.app_state_events'));
  assert.ok(sql.includes('grant select on public.app_state_events to authenticated'));
});

console.log(`\n${ok}/14 testes de tempo real e merge OK`);
process.exit(0);
