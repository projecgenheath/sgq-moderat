#!/usr/bin/env node
/* Testes unitários da nuvem (sem navegador): configuração padrão, cabeçalhos HTTP e teste de conexão. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'src', 'supabase.js'), 'utf8');
const cloudCode = source.slice(source.indexOf('/* Projeto público do SGQ'), source.indexOf('/* Envio automático a cada gravação local'));

const store = new Map();
const calls = [];
let nextResponse = () => new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
const ctx = {
  AppError: class AppError extends Error {},
  DB: { state: { users: [{ id: 'u1', email: 'rt@teste' }], meta: { schema: 1 }, settings: {} }, persist: async () => {} },
  Auth: { session: null },
  isSeededEmpty: () => true,
  toast: () => {},
  nowUTC: () => '2026-12-29T15:00:00Z',
  confirmDlg: async () => false,
  defaultSettings: () => ({}),
  migrateSettings: (st) => st,
  renderShell: () => {},
  route: () => {},
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  },
  fetch: async (url, opts = {}) => { calls.push({ url, opts }); return nextResponse(url, opts); }
};
const Cloud = vm.runInNewContext(`${cloudCode}; Cloud`, ctx);
let ok = 0;
const check = async (name, fn) => { await fn(); console.log('OK  ' + name); ok++; };

await check('configuração padrão do Supabase embutida', () => {
  const c = Cloud.cfg();
  assert.equal(c.url, 'https://rkqjhfskacpolymkoqme.supabase.co');
  assert.equal(c.anon, 'sb_publishable_S-Wj7s-gdysgMq0UNo5xUw_bNyPhV3c');
  assert.equal(Cloud.enabled(), true);
});

await check('sincronização PATCH mantém apikey, Authorization e Prefer', async () => {
  store.set('sb.session', JSON.stringify({ access_token: 'token-de-teste', user: { email: 'rt@teste' } }));
  calls.length = 0;
  nextResponse = () => new Response('[{"updated_at":"2026-12-29T00:00:00Z"}]', { status: 200 });
  const r = await Cloud._fetch('/rest/v1/app_state?workspace=eq.moderat', { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: '{}' });
  assert.equal(r.status, 200);
  const h = calls[0].opts.headers;
  assert.equal(h.apikey, Cloud.cfg().anon);
  assert.equal(h.Authorization, 'Bearer token-de-teste');
  assert.equal(h['Content-Type'], 'application/json');
  assert.equal(h.Prefer, 'return=representation');
  assert.equal(calls[0].opts.method, 'PATCH');
});

await check('chamada administrativa usa a chave secreta somente como apikey/Authorization', async () => {
  calls.length = 0;
  nextResponse = () => new Response('{"id":"u1"}', { status: 200 });
  await Cloud._fetch('/auth/v1/admin/users', { method: 'POST', apikey: 'chave-admin-teste', body: '{}' });
  const h = calls[0].opts.headers;
  assert.equal(h.apikey, 'chave-admin-teste');
  assert.equal(h.Authorization, 'Bearer chave-admin-teste');
  assert.equal(h['Content-Type'], 'application/json');
  assert.equal(calls[0].opts.apikey, undefined);
});

await check('teste de conexão aceita 401/42501 da RLS como tabela protegida e presente', async () => {
  nextResponse = () => new Response('{"code":"42501","message":"permission denied for table app_state"}', { status: 401 });
  assert.equal(await Cloud.testConnection(), true);
});

await check('teste de conexão recusa chave pública inválida', async () => {
  nextResponse = () => new Response('{"message":"Invalid API key"}', { status: 401 });
  await assert.rejects(() => Cloud.testConnection(), /recusada/);
});

await check('primeiro acesso com nuvem vazia envia o estado local e registra o base_ts', async () => {
  calls.length = 0;
  store.delete('sb.sync');
  nextResponse = (url, opts = {}) => {
    if ((opts.method || 'GET') === 'PATCH') return new Response('[{"workspace":"moderat","updated_at":"2026-12-29T15:00:01Z"}]', { status: 200 });
    return new Response('[{"workspace":"moderat","data":{},"updated_at":"2026-12-29T14:00:00Z","updated_by":"instalacao"}]', { status: 200 });
  };
  await Cloud.bootstrap();
  const patch = calls.find((c) => c.opts.method === 'PATCH');
  assert.ok(patch, 'deveria enviar PATCH quando a nuvem ainda está vazia');
  assert.equal(JSON.parse(patch.opts.body).data.users.length, 1);
  assert.equal(Cloud._readLS('sb.sync').base_ts, '2026-12-29T15:00:01Z');
});

await check('restauração em dispositivo novo religa a sessão ao usuário do workspace adotado', async () => {
  ctx.DB.state = { users: [{ id: 'local-u1', email: 'rt@teste' }], meta: { schema: 1 }, settings: {} };
  ctx.Auth.session = { user_id: 'local-u1', started_at: '2026-12-29T14:00:00Z' };
  store.set('sgq_session', JSON.stringify(ctx.Auth.session));
  store.delete('sb.sync');
  await Cloud.adopt({
    updated_at: '2026-12-29T15:10:00Z',
    data: { meta: { schema: 1 }, users: [{ id: 'servidor-u1', email: 'rt@teste' }], settings: {}, documents: [] }
  });
  assert.equal(ctx.Auth.session.user_id, 'servidor-u1');
  assert.equal(JSON.parse(store.get('sgq_session')).user_id, 'servidor-u1');
  assert.equal(ctx.DB.state.users[0].id, 'servidor-u1');
  assert.equal(Cloud._readLS('sb.sync').last_pull, '2026-12-29T15:00:00Z');
});

await check('sincronização nunca envia a chave de API de IA para a tabela compartilhada', async () => {
  ctx.DB.state = { users: [{ id: 'u1', email: 'rt@teste' }], meta: { schema: 1 }, settings: { ai: { provider: 'openai-compatible', api_key: 'sk-segredo-teste' } } };
  store.set('sb.session', JSON.stringify({ access_token: 'token-de-teste', user: { email: 'rt@teste' } }));
  store.delete('sb.sync');
  calls.length = 0;
  nextResponse = (url, opts = {}) => {
    if ((opts.method || 'GET') === 'PATCH') return new Response('[{"workspace":"moderat","updated_at":"2026-12-29T15:00:02Z"}]', { status: 200 });
    return new Response('[{"workspace":"moderat","data":{},"updated_at":"2026-12-29T15:00:00Z"}]', { status: 200 });
  };
  await Cloud.push(false);
  const patch = calls.find((c) => c.opts.method === 'PATCH');
  assert.ok(patch, 'deveria enviar PATCH');
  assert.equal(JSON.parse(patch.opts.body).data.settings.ai.api_key, '');
  assert.equal(ctx.DB.state.settings.ai.api_key, 'sk-segredo-teste');
});

await check('IA SGQ envia a chamada ao proxy autenticado com o token da sessão', async () => {
  store.set('sb.session', JSON.stringify({ access_token: 'token-de-teste', user: { email: 'rt@teste' } }));
  calls.length = 0;
  nextResponse = () => new Response('{"content":"{}","usage":{"input_tokens":10,"output_tokens":5},"model":"deepseek-v4.1-flash-1214","provider":"cloud"}', { status: 200 });
  const r = await Cloud.aiChat({ system: 's', prompt: 'p', temperature: 0 });
  assert.equal(r.model, 'deepseek-v4.1-flash-1214');
  const c = calls[0];
  assert.equal(c.url, 'https://rkqjhfskacpolymkoqme.supabase.co/functions/v1/ai-proxy');
  assert.equal(c.opts.method, 'POST');
  assert.equal(c.opts.headers.apikey, Cloud.cfg().anon);
  assert.equal(c.opts.headers.Authorization, 'Bearer token-de-teste');
  assert.deepEqual(JSON.parse(c.opts.body), { system: 's', prompt: 'p', temperature: 0 });
});

await check('IA SGQ sem sessão na nuvem orienta o login', async () => {
  store.delete('sb.session');
  await assert.rejects(() => Cloud.aiChat({ prompt: 'p' }), /conectado à nuvem/);
});

console.log(`${ok}/10 testes da nuvem OK`);
