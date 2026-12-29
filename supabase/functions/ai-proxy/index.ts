/* ============================================================
   SGQ MODERAT — IA SGQ (Supabase Edge Function: ai-proxy)
   ------------------------------------------------------------
   Intermediário seguro entre o app e o provedor de IA
   (endpoint compatível com OpenAI / Alibaba Model Studio).
   - A chave da API fica somente nos secrets do Supabase
     (AI_API_KEY, AI_MODEL, AI_BASE_URL, AI_MAX_TOKENS).
   - Somente usuários autenticados no Supabase Auth podem chamar.
   - Nunca devolve a chave nem detalhes internos do provedor.
   Implantação: ver README.md na raiz do projeto (seção IA).
   ============================================================ */

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '86400'
};

const DEFAULT_BASE_URL = 'https://ws-3hv7d5looisysov1.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1';
const DEFAULT_MODEL = 'deepseek-v4.1-flash-1214';
const MAX_PROMPT_CHARS = 400000; // ~100k tokens; documentos maiores devem ser divididos
const UPSTREAM_TIMEOUT_MS = 115000;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

/* Valida o token do usuário no Supabase Auth (funciona com chaves legadas e novas). */
async function authenticate(req: Request): Promise<{ id: string; email?: string } | null> {
  const auth = req.headers.get('Authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;
  const url = (Deno.env.get('SUPABASE_URL') || '').replace(/\/+$/, '');
  const apikey = Deno.env.get('SUPABASE_ANON_KEY') || Deno.env.get('SUPABASE_PUBLISHABLE_KEY') || '';
  if (!url) return null;
  try {
    const r = await fetch(`${url}/auth/v1/user`, {
      headers: apikey ? { Authorization: `Bearer ${token}`, apikey } : { Authorization: `Bearer ${token}` }
    });
    if (!r.ok) return null;
    const u = await r.json().catch(() => null);
    return u && u.id ? { id: String(u.id), email: u.email } : null;
  } catch {
    return null;
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Método não permitido.' });

  const user = await authenticate(req);
  if (!user) return json(401, { error: 'Entre no SGQ com um usuário conectado à nuvem para usar a IA.' });

  const key = (Deno.env.get('AI_API_KEY') || '').trim();
  const model = (Deno.env.get('AI_MODEL') || DEFAULT_MODEL).trim();
  const base = (Deno.env.get('AI_BASE_URL') || DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
  const maxTokens = Math.min(32768, Math.max(1024, Number(Deno.env.get('AI_MAX_TOKENS') || 16384) || 16384));
  if (!key) return json(503, { error: 'IA SGQ não configurada no servidor: falta o secret AI_API_KEY no Supabase.' });

  let payload: Record<string, unknown>;
  try {
    payload = await req.json();
  } catch {
    return json(400, { error: 'Requisição inválida (JSON malformado).' });
  }
  const system = typeof payload.system === 'string' ? payload.system : '';
  const prompt = typeof payload.prompt === 'string' ? payload.prompt : '';
  if (!prompt.trim()) return json(400, { error: 'Prompt vazio.' });
  if (prompt.length + system.length > MAX_PROMPT_CHARS) {
    return json(413, { error: 'Documento muito grande para uma única chamada de IA. Divida o arquivo em partes e envie novamente.' });
  }
  const temperature = Number.isFinite(Number(payload.temperature)) ? Math.max(0, Math.min(1, Number(payload.temperature))) : 0;

  const body = {
    model,
    temperature,
    max_tokens: maxTokens,
    messages: [
      ...(system ? [{ role: 'system', content: system }] : []),
      { role: 'user', content: prompt }
    ],
    response_format: { type: 'json_object' }
  };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const r = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
    const text = await r.text();
    if (!r.ok) {
      // Mensagens seguras: não repassa corpo do provedor (pode conter detalhes internos).
      const status = r.status;
      let message = `Provedor de IA respondeu com erro HTTP ${status}.`;
      if (status === 401 || status === 403) message = 'Chave de IA recusada pelo provedor. Verifique o secret AI_API_KEY no Supabase.';
      else if (status === 429) message = 'O provedor de IA limitou as requisições (429). Tente novamente em instantes.';
      else if (status === 400 && /model|not found|not exist/i.test(text)) message = `O provedor recusou o modelo "${model}". Verifique o secret AI_MODEL no Supabase.`;
      return json(status === 429 ? 429 : 502, { error: message, retry: status === 429 || status >= 500 });
    }
    const data = JSON.parse(text);
    const choice = data?.choices?.[0];
    const rawContent = choice?.message?.content;
    const content = typeof rawContent === 'string' ? rawContent : '';
    if (!content.trim()) {
      const reason = choice?.finish_reason === 'length'
        ? 'A IA atingiu o limite de tamanho da resposta antes de concluir. Tente novamente ou divida o documento.'
        : 'A IA não retornou conteúdo. Tente novamente.';
      return json(502, { error: reason, retry: true });
    }
    const usage = data?.usage || {};
    return json(200, {
      content,
      usage: { input_tokens: Number(usage.prompt_tokens) || 0, output_tokens: Number(usage.completion_tokens) || 0 },
      model: data?.model || model,
      provider: 'cloud'
    });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') return json(504, { error: 'Tempo esgotado ao consultar a IA (115 s). Tente novamente.', retry: true });
    return json(502, { error: 'Falha ao conectar ao provedor de IA. Tente novamente em instantes.', retry: true });
  } finally {
    clearTimeout(timer);
  }
});
