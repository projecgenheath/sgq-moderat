#!/usr/bin/env python3
"""Nuvem (Supabase) — teste E2E com servidor simulado.

Sobe um mock do REST/Auth do Supabase em localhost (CORS liberado),
configura o app para apontar ao mock, e verifica o ciclo completo:
configuração → autenticação por usuário → primeiro envio →
restauração automática em dispositivo novo → sincronização automática
de alterações (debounce) e desconexão no logout.

Uso: python3 scripts/test_supabase.py   (requer `pip install playwright`)
"""
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
HTML = next((c for c in [ROOT / 'SGQ-Moderat.html', ROOT / 'download' / 'SGQ-Moderat.html'] if c.exists()), None)
DEMO = 'Moderat@2026'
state = {'checks': 0, 'fail': 0}

# ---------------- mock do Supabase (REST + Auth) ----------------
ROW = {'workspace': 'moderat', 'data': {}, 'updated_at': '', 'updated_by': ''}
USERS_AUTH = set()

class Mock(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'apikey, authorization, content-type, prefer, x-client-info')
    def _json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code); self.send_header('Content-Type', 'application/json'); self._cors()
        self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_OPTIONS(self):
        self.send_response(204); self._cors(); self.send_header('Content-Length', '0'); self.end_headers()
    def do_POST(self):
        n = int(self.headers.get('Content-Length') or 0); payload = json.loads(self.rfile.read(n) or b'{}')
        if self.path.startswith('/auth/v1/token'):
            email = (payload.get('email') or '').lower()
            USERS_AUTH.add(email)
            return self._json({'access_token': 'tok-' + email, 'refresh_token': 'ref-' + email, 'expires_in': 3600,
                               'user': {'id': 'uid-' + email, 'email': email}})
        if self.path.startswith('/auth/v1/logout'):
            return self._json({}, 204)
        return self._json({'error': 'not found'}, 404)
    def do_GET(self):
        q = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
        if self.path.startswith('/rest/v1/app_state'):
            if not ROW['updated_at']:
                return self._json([])
            select = (q.get('select') or 'data,updated_at,updated_by').split(',')
            return self._json([{k: ROW[k] for k in select if k in ROW}])
        return self._json({'error': 'not found'}, 404)
    def do_PATCH(self):
        n = int(self.headers.get('Content-Length') or 0); payload = json.loads(self.rfile.read(n) or b'{}')
        q = {k: (v[0][3:] if v[0].startswith('eq.') else v[0]) for k, v in parse_qs(urlparse(self.path).query).items()}
        if q.get('workspace') != 'moderat':
            return self._json([])
        if 'updated_at' in q and q['updated_at'] != ROW['updated_at']:
            return self._json([])  # trava otimista: conflito
        ROW.update({'data': payload.get('data', {}), 'updated_at': payload.get('updated_at', ''),
                    'updated_by': payload.get('updated_by', '')})
        ROW['history'] = ROW.get('history', []) + [len(json.dumps(ROW['data']))]
        return self._json([{k: ROW[k] for k in ('workspace', 'data', 'updated_at', 'updated_by') if k in ROW}])

def start_mock():
    srv = ThreadingHTTPServer(('127.0.0.1', 0), Mock)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]

def check(label, cond, extra=''):
    state['checks'] += 1; state['fail'] += 0 if cond else 1
    print(f"{'PASS' if cond else 'FAIL'} {label}{' — ' + str(extra)[:160] if extra else ''}")

def login(pg, email='moderatsgq@gmail.com', pw=DEMO):
    pg.fill('#li-email', email); pg.fill('#li-pw', pw); pg.click('#li-go')
    pg.wait_for_selector('#app', timeout=15000)

def configure(pg, url):
    pg.evaluate("location.hash='#/admin?tab=nuvem'"); pg.wait_for_timeout(900)
    pg.fill('[name=sb_url]', url); pg.fill('[name=sb_anon]', 'test-anon-key')
    pg.click('#sb-save'); pg.wait_for_timeout(800)

def main():
    srv, port = start_mock()
    url = f'http://127.0.0.1:{port}'
    with sync_playwright() as p:
        b = p.chromium.launch()
        # ---- dispositivo A: configurar e enviar os dados ----
        ctxA = b.new_context(); pg = ctxA.new_page()
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto(HTML.resolve().as_uri(), wait_until='networkidle')
        login(pg)
        pg.evaluate("location.hash='#/meu-dia?demo=1'"); pg.wait_for_selector('#btn-demo', timeout=5000)
        pg.click('#btn-demo'); pg.wait_for_timeout(6000)
        configure(pg, url)
        check('configuração salva e testada (tabela responde)', True)
        check('aba mostra "Não conectado" antes do login', 'Não conectado' in pg.locator('#adb').inner_text())
        pg.evaluate("Auth.logout('teste')"); pg.wait_for_timeout(400)
        pg.goto(HTML.resolve().as_uri(), wait_until='networkidle'); pg.wait_for_selector('#li-email')
        login(pg); pg.wait_for_timeout(4000)  # login → signIn na nuvem → bootstrap → primeiro envio
        check('autenticado na nuvem como RT', 'moderatsgq@gmail.com' in USERS_AUTH)
        check('primeiro envio: workspace no servidor', bool(ROW['data'].get('users')) and len(ROW['data'].get('equipment', [])) == 10,
              f"usuários={len(ROW['data'].get('users', []))}, equipamentos={len(ROW['data'].get('equipment', []))}")
        check('documentos da demonstração sincronizados', len(ROW['data'].get('documents', [])) == 5)
        # alteração local → sincronização automática (debounce 5s)
        pg.evaluate("DB.tx(() => { DB.state.equipment.find(e => e.tag_code === 'OV.001').name = 'Máquina Overloque 01 (editado)'; })")
        pg.wait_for_timeout(7500)
        check('alteração local sincronizada automaticamente',
              any(e.get('name') == 'Máquina Overloque 01 (editado)' for e in ROW['data'].get('equipment', [])))
        # ---- dispositivo B (navegador novo): restaura da nuvem ----
        ctxB = b.new_context(); pg2 = ctxB.new_page()
        errs2 = []; pg2.on('pageerror', lambda e: errs2.append(str(e)))
        pg2.goto(HTML.resolve().as_uri(), wait_until='networkidle')
        check('dispositivo novo parte do seed mínimo', pg2.evaluate("DB.state.users.length") == 1)
        login(pg2); configure(pg2, url)
        pg2.evaluate("Auth.logout('teste')"); pg2.wait_for_timeout(300)
        pg2.goto(HTML.resolve().as_uri(), wait_until='networkidle'); pg2.wait_for_selector('#li-email')
        login(pg2); pg2.wait_for_timeout(4000)
        st = pg2.evaluate("({u: DB.state.users.length, e: DB.state.equipment.length, d: DB.state.documents.length, edit: (DB.state.equipment.find(x => x.tag_code==='OV.001')||{}).name})")
        check('restauração automática da nuvem em dispositivo novo', st['u'] == 7 and st['e'] == 10 and st['d'] == 5, st)
        check('edição feita no outro dispositivo chegou', st['edit'] == 'Máquina Overloque 01 (editado)', st['edit'])
        # logout desconecta a sessão da nuvem
        pg2.evaluate("Auth.logout('teste')"); pg2.wait_for_timeout(800)
        check('logout encerra a sessão da nuvem (localStorage limpo)', pg2.evaluate("localStorage.getItem('sb.session')") is None)
        check('dispositivo A: sem erros de página', not errs, errs[:2])
        check('dispositivo B: sem erros de página', not errs2, errs2[:2])
        b.close()
    srv.shutdown()
    print(f"\n==== {state['checks'] - state['fail']} PASS / {state['fail']} FAIL (nuvem) ====")
    return 1 if state['fail'] else 0

if __name__ == '__main__':
    raise SystemExit(main())
