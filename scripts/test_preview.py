#!/usr/bin/env python3
"""Simula o ambiente de pré-visualização (IndexedDB/localStorage bloqueados, como
iframes sandbox de apps de chat) e verifica que o app NÃO congela: cai para modo
memória, avisa o usuário e funciona na sessão.
Uso: python3 scripts/test_preview.py
"""
import sys, pathlib, time
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from test_smoke import HTML, DEMO_PASSWORD, log, results

BLOCK = """
Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('Access to storage is disallowed', 'SecurityError'); } });
Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Access to storage is disallowed', 'SecurityError'); } });
"""

def run():
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True)
        ctx = b.new_context(viewport={'width': 1280, 'height': 800})
        pg = ctx.new_page()
        errs = []
        pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.add_init_script(BLOCK)
        pg.goto(HTML.as_uri())
        pg.wait_for_selector('#li-go', timeout=8000)  # se congelar, falha aqui
        log('pré-visualização: tela de login aparece (não congela)', True, pg.evaluate("idb.mem") and 'memória' or 'indexeddb?')
        log('aviso de armazenamento bloqueado visível no login', pg.query_selector('#storage-warn') is not None and 'não serão salvos' in pg.inner_text('#storage-warn'))
        pg.fill('#li-pw', DEMO_PASSWORD); pg.click('#li-go')
        pg.wait_for_selector('#app', timeout=8000)
        log('login funciona em modo memória', True, pg.inner_text('#topbar .ws b')[:30])
        log('aviso fixo no shell após entrar', pg.query_selector('#storage-warn') is not None)
        pg.goto(HTML.as_uri() + '#/meu-dia?demo=1'); pg.wait_for_selector('#btn-demo'); pg.click('#btn-demo'); pg.wait_for_timeout(2500)
        log('conjunto de demonstração carrega em modo memória', pg.evaluate("DB.state.documents.length") == 5 and pg.evaluate("DB.state.users.length") == 7, f"{pg.evaluate('DB.state.documents.length')} documentos")
        pg.evaluate("location.hash='#/equipamentos'"); pg.wait_for_timeout(300)
        log('navegação normal em modo memória', 'Equipamentos' in pg.inner_text('#main')[:60])
        real = [e for e in errs if 'favicon' not in e]
        log('sem erros de console no modo memória', len(real) == 0, '\n'.join(real[:3]))
        # caminho normal (sem bloqueio): banner não deve existir
        pg2 = b.new_context().new_page()
        pg2.goto(HTML.as_uri()); pg2.wait_for_selector('#li-go', timeout=8000)
        log('modo normal (IndexedDB disponível): sem aviso', pg2.query_selector('#storage-warn') is None and not pg2.evaluate("!!idb.mem"))
        b.close()
    fails = [r for r in results if not r[1]]
    print(f'\n==== {len(results) - len(fails)} PASS / {len(fails)} FAIL ====')
    for f in fails: print('FAIL:', f[0], '—', f[2])


if __name__ == '__main__':
    run()
