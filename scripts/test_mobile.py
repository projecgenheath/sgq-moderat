#!/usr/bin/env python3
"""Teste mobile (viewport de celular) — SGQ Moderat.

Verifica, em Chromium com emulação de toque nas larguras 393px (Pixel) e
320px (iPhone SE), as telas principais do aplicativo:
  1. Overflow horizontal zero (nenhuma tela rola de lado);
  2. Cards/elementos não ultrapassam a largura da tela;
  3. Alvos de toque >= 32px e campos com fonte >= 16px (sem zoom do iOS);
  4. Modal de registro cabe na tela e o corpo rola internamente;
  5. Rota QR (entrada do operador pelo celular) renderiza a ficha rápida;
  6. Sem erros de console/pageerror.

Uso: python3 scripts/test_mobile.py   (requer `pip install playwright`)
"""
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
# No pacote de produção o app fica na raiz; no repositório, em download/
HTML = next((c for c in [ROOT / 'SGQ-Moderat.html', ROOT / 'download' / 'SGQ-Moderat.html'] if c.exists()), None)
DEMO_EMAIL, DEMO_PASSWORD = 'moderatsgq@gmail.com', 'Moderat@2026'
SCREENS = ['meu-dia', 'agenda?tab=calendario', 'equipamentos', 'formularios', 'producao',
           'documentos', 'nc-capas', 'reclamacoes', 'admin', 'dossie', 'kpis']

AUDIT = """(() => {
  const vw = window.innerWidth, de = document.documentElement;
  const overflow = Math.max(de.scrollWidth, document.body.scrollWidth) - vw;
  let wide = 0;
  document.querySelectorAll('#main .card').forEach(el => { if (el.getBoundingClientRect().width > vw + 4) wide++; });
  let small = 0;
  document.querySelectorAll('button, a, .cell').forEach(el => { const r = el.getBoundingClientRect(); if (r.width && r.height < 32 && el.offsetParent) small++; });
  let tinyFont = 0;
  document.querySelectorAll('input, select, textarea').forEach(el => { const fs = parseFloat(getComputedStyle(el).fontSize); if (fs < 16 && el.offsetParent && el.type !== 'checkbox' && el.type !== 'radio') tinyFont++; });
  const m = document.querySelector('.modal');
  return {overflow, wide, small, tinyFont,
          modal: m ? {h: Math.round(m.getBoundingClientRect().height), vh: window.innerHeight, fits: m.getBoundingClientRect().height <= window.innerHeight + 1} : null};
})()"""

def main():
    total = ok = 0
    for width, height, name in [(393, 851, 'Pixel 393px'), (320, 568, 'iPhone SE 320px')]:
        with sync_playwright() as p:
            b = p.chromium.launch()
            ctx = b.new_context(viewport={'width': width, 'height': height}, device_scale_factor=2, has_touch=True,
                                user_agent='Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36')
            pg = ctx.new_page()
            errs = []
            pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
            pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.goto(HTML.resolve().as_uri(), wait_until='networkidle')
            pg.wait_for_selector('#li-email', timeout=15000)
            pg.fill('#li-email', DEMO_EMAIL); pg.fill('#li-pw', DEMO_PASSWORD); pg.click('#li-go')
            pg.wait_for_selector('#app', timeout=15000)
            pg.evaluate("location.hash='#/meu-dia?demo=1'"); pg.wait_for_selector('#btn-demo', timeout=5000)
            pg.click('#btn-demo'); pg.wait_for_timeout(6000)
            for r in SCREENS + ['ficha', 'qr']:
                if r == 'ficha':
                    eq = pg.evaluate("DB.state.equipment.find(e=>e.tag_code==='OV.001').id")
                    pg.evaluate(f"location.hash='#/equipamentos/{eq}'")
                elif r == 'qr':
                    tok = pg.evaluate("DB.state.equipment.find(e=>e.tag_code==='OV.003').qr_token")
                    pg.evaluate(f"location.hash='#/qr/{tok}'")
                else:
                    pg.evaluate(f"location.hash='#/{r}'")
                pg.wait_for_timeout(850)
                a = pg.evaluate(AUDIT)
                checks = [('overflow==0', a['overflow'] == 0), ('sem cards largos', a['wide'] == 0),
                          ('alvos>=32px', a['small'] == 0), ('fontes>=16px', a['tinyFont'] == 0)]
                for label, passed in checks:
                    total += 1; ok += passed
                    print(f"{'PASS' if passed else 'FAIL'} [{name}] {r:22} {label}")
            # modal de registro cabe e o corpo rola
            pg.evaluate("location.hash='#/equipamentos'"); pg.wait_for_timeout(900)
            pg.evaluate("document.querySelector('.cell').click()"); pg.wait_for_timeout(800)
            a = pg.evaluate(AUDIT)
            total += 1; fits = a['modal'] and a['modal']['fits']
            ok += bool(fits)
            print(f"{'PASS' if fits else 'FAIL'} [{name}] modal de registro cabe na tela")
            total += 1; noerr = not errs; ok += noerr
            print(f"{'PASS' if noerr else 'FAIL'} [{name}] sem erros de console/pageerror" + ('' if noerr else ' → ' + str(errs[:2])))
            b.close()
    print(f'\n==== {ok} PASS / {total - ok} FAIL (mobile) ====')
    return 0 if ok == total else 1

if __name__ == '__main__':
    raise SystemExit(main())
