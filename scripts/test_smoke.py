#!/usr/bin/env python3
"""Teste de fumaça E2E do SGQ Moderat em Chromium headless (Playwright).
Uso: python3 scripts/test_smoke.py [--headed]
"""
import sys, os, json, time, pathlib
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
HTML = ROOT / 'index.html'
SAMPLES = ROOT / 'exemplos'
SHOTS = ROOT / 'tests' / 'evidencias'
SHOTS.mkdir(parents=True, exist_ok=True)
DEMO_PASSWORD, DEMO_PIN = 'Moderat@2026', '123456'
errors, results = [], []


def log(name, ok, detail=''):
    results.append((name, ok, detail))
    print(('PASS ' if ok else 'FAIL ') + name + (f' — {detail}' if detail else ''))



def approve_all(page, job_id, limit=60):
    """Percorre abas, marca conferências, aprova e confirma diálogos."""
    n = 0
    while n < limit:
        n += 1
        chk = page.query_selector('[data-check]:not([checked])')
        if chk and not page.query_selector('[data-approve]:not([disabled])'):
            chk.check(); page.wait_for_timeout(80); continue
        btn = page.query_selector('[data-approve]:not([disabled])')
        if btn:
            btn.click(); page.wait_for_timeout(120)
            yes = page.query_selector('.modal [data-a=yes]')
            if yes: yes.click(); page.wait_for_timeout(120)
            continue
        tabs = [t for t in page.query_selector_all('[data-tab]:not([disabled])') if 'active' not in (t.get_attribute('class') or '')]
        if tabs:
            for t in tabs:
                t.click(); page.wait_for_timeout(80)
                if page.query_selector('[data-approve]:not([disabled])') or page.query_selector('[data-check]:not([checked])'): break
            else: break
        else: break
    return page.evaluate(f"DB.state.extracted_items.filter(i=>i.job_id==='{job_id}'&&i.review_status==='pending').length")

def run():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless='--headed' not in sys.argv)
        ctx = browser.new_context(viewport={'width': 1280, 'height': 800}, accept_downloads=True)
        page = ctx.new_page()
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(HTML.as_uri())
        page.wait_for_selector('#login')
        log('login screen', True)
        page.fill('#li-pw', DEMO_PASSWORD)
        page.click('#li-go')
        page.wait_for_selector('#app', timeout=8000)
        log('login RT', True, page.inner_text('#topbar .ws b'))
        page.click('[data-href="#/meu-dia?demo=1"]') if page.query_selector('[data-href="#/meu-dia?demo=1"]') else None
        page.goto(HTML.as_uri() + '#/meu-dia?demo=1')
        page.wait_for_selector('#btn-demo', timeout=5000)
        page.click('#btn-demo')
        page.wait_for_timeout(2500)
        n_docs = page.evaluate("DB.state.documents.length")
        log('demo carregado', n_docs >= 5, f'{n_docs} documentos, {page.evaluate("DB.state.users.length")} usuários, {page.evaluate("DB.state.routines.length")} rotinas')
        page.screenshot(path=str(SHOTS / '01_meudia.png'), full_page=False)
        routes = ['meu-dia', 'ingestao', 'documentos', 'agenda', 'agenda?tab=calendario', 'agenda?tab=anual', 'agenda?tab=eventos', 'equipamentos', 'formularios', 'producao', 'producao?tab=insumos', 'fornecedores', 'treinamentos', 'treinamentos?tab=pend', 'nc-capas', 'nc-capas?tab=capas', 'nc-capas?tab=mudancas', 'reclamacoes', 'auditorias', 'auditorias?tab=fmea', 'kpis', 'kpis?tab=gerencial', 'dossie', 'dossie?tab=acesso', 'dossie?tab=trilha', 'admin', 'admin?tab=parametros', 'admin?tab=ia', 'admin?tab=backup']
        for r in routes:
            page.evaluate(f"location.hash='#/{r}'")
            page.wait_for_timeout(350)
            alert = page.query_selector('#main .alert.err')
            empty = page.evaluate("document.getElementById('main').innerText.trim().length")
            log(f'route {r}', alert is None and empty > 50, (alert.inner_text()[:160] if alert else f'{empty} chars'))
        for r, name in [('ingestao', '02_ingestao'), ('documentos', '03_documentos'), ('equipamentos', '04_equip'), ('agenda?tab=calendario', '05_agenda'), ('formularios', '06_forms'), ('kpis', '07_kpis'), ('dossie', '08_dossie')]:
            page.evaluate(f"location.hash='#/{r}'"); page.wait_for_timeout(300); page.screenshot(path=str(SHOTS / f'{name}.png'))
        # ---------- refinamentos: tema escuro, contagem de tabela, sparkline, acessibilidade ----------
        light_bg = page.evaluate("getComputedStyle(document.body).backgroundColor")
        page.click('#btn-theme'); page.wait_for_timeout(150)
        dark = page.evaluate("({t:document.documentElement.dataset.theme, bg:getComputedStyle(document.body).backgroundColor, card:getComputedStyle(document.querySelector('#main .card')||document.body).backgroundColor})")
        page.screenshot(path=str(SHOTS / '16_dark.png'), full_page=False)
        log('tema escuro: paleta muda ao alternar', dark['t'] == 'dark' and dark['bg'] != light_bg and dark['bg'].startswith('rgb(13'), f"bg {light_bg} → {dark['bg']}")
        page.reload(); page.wait_for_selector('#app', timeout=8000)
        log('tema escuro persiste após recarregar', page.evaluate("document.documentElement.dataset.theme") == 'dark')
        page.click('#btn-theme'); page.wait_for_timeout(150)
        log('tema volta ao claro', page.evaluate("document.documentElement.dataset.theme") == 'light')
        log('botão de tema acessível (aria-label)', (page.get_attribute('#btn-theme', 'aria-label') or '').lower().startswith('alternar'))
        page.evaluate("location.hash='#/documentos'"); page.wait_for_timeout(300)
        foot = page.evaluate("(document.querySelector('.tbl-foot .muted')||{}).innerText||''")
        n = page.evaluate("DB.state.documents.length")
        log('tabelas mostram contagem de registros', foot.startswith(str(n)), f'{foot} ({n} documentos)')
        page.evaluate("location.hash='#/kpis'"); page.wait_for_timeout(300); page.click('#recalc'); page.wait_for_timeout(500)
        page.evaluate("location.hash='#/kpis'"); page.wait_for_timeout(300)
        nspark = page.evaluate("document.querySelectorAll('#main .spark svg').length")
        log('mini-gráficos de tendência nos KPIs', nspark >= 1, f'{nspark} sparkline(s)')
        page.evaluate("location.hash='#/kpis?kpi=' + DB.state.kpis.find(k=>k.measurements&&k.measurements.length>=2).id"); page.wait_for_timeout(300)
        log('gráfico de barras do KPI com cores do tema', page.evaluate("document.querySelectorAll('#main .chart rect').length") >= 2)
        focus_ok = page.evaluate("(()=>{for(const sh of document.styleSheets){for(const r of sh.cssRules){if(String(r.selectorText||'').includes('focus-visible'))return true}}return false})()")
        log('acessibilidade: foco visível definido', focus_ok)

        # ---------- ingestão: nova revisão R04 (CT-005 diff) ----------
        page.evaluate("location.hash='#/ingestao'"); page.wait_for_timeout(300)
        page.set_input_files('#files', str(SAMPLES / 'POP-010_Manutencao_R04.docx'))
        page.wait_for_timeout(2500)
        job_id = page.evaluate("DB.state.extraction_jobs.slice(-1)[0].id")
        job = page.evaluate(f"(()=>{{const j=DB.state.extraction_jobs.find(x=>x.id==='{job_id}');return {{status:j.status,diff:j.diff_mode,err:j.error_message,stats:j.item_stats}}}})()")
        log('CT-005 upload R04 → diff', job['status'] == 'ready_review' and job['diff'] is True, json.dumps(job, ensure_ascii=False))
        page.evaluate(f"location.hash='#/ingestao/{job_id}'"); page.wait_for_timeout(400)
        page.screenshot(path=str(SHOTS / '09_review_diff.png'))
        # aprovar todos (media/baixa exigem confirmação)
        page.click('#approve-high'); page.wait_for_timeout(200)
        pending = approve_all(page, job_id)
        log('revisão concluída', pending == 0, f'{pending} pendentes')
        page.click('#finish'); page.wait_for_timeout(300)
        page.click('.modal [data-a=sign]'); page.wait_for_timeout(300)
        page.fill('#sig-pw', DEMO_PASSWORD); page.click('.modal [data-act=ok]'); page.wait_for_timeout(1500)
        doc = page.evaluate("(()=>{const d=DB.state.documents.find(x=>x.code==='POP-010');const vs=DB.state.document_versions.filter(v=>v.document_id===d.id);return {revs:vs.map(v=>v.revision_code+':'+v.status), acks:DB.state.training_acknowledgments.filter(a=>a.status==='pending').length, hash:location.hash}})()")
        log('CT-005 ativação R04 (R03 obsoleta + nova ciência)', 'R04:active' in ':'.join(doc['revs']) and 'R03:obsolete' in ':'.join(doc['revs']) and doc['acks'] > 0, json.dumps(doc, ensure_ascii=False))
        page.screenshot(path=str(SHOTS / '10_doc_ativado.png'))
        # ---------- CT-001: novo POP (POP-008) + referências pendentes ----------
        page.evaluate("location.hash='#/ingestao'"); page.wait_for_timeout(300)
        page.set_input_files('#files', str(SAMPLES / 'POP-008_Higiene_Saneamento_R01.docx')); page.wait_for_timeout(2200)
        j2 = page.evaluate("(()=>{const j=DB.state.extraction_jobs.slice(-1)[0];return {id:j.id,status:j.status,diff:j.diff_mode,code:DB.state.document_uploads.find(u=>u.id===j.upload_id).detected_doc_code}})()")
        log('CT-001 upload POP novo', j2['status'] == 'ready_review' and j2['code'] == 'POP-008', json.dumps(j2))
        page.evaluate(f"location.hash='#/ingestao/{j2['id']}'"); page.wait_for_timeout(300)
        page.click('#approve-high'); page.wait_for_timeout(150)
        approve_all(page, j2['id'])
        page.click('#finish'); page.wait_for_timeout(300); page.click('.modal [data-a=sign]'); page.wait_for_timeout(300)
        page.fill('#sig-pw', DEMO_PASSWORD); page.click('.modal [data-act=ok]'); page.wait_for_timeout(1200)
        unres = page.evaluate("DB.state.unresolved_references.filter(r=>r.status==='open').map(r=>r.referenced_code+'<-'+(DB.state.documents.find(d=>d.id===r.source_document_id)||{}).code)")
        log('CT-006 referências pendentes criadas', len(unres) > 0, ', '.join(sorted(set(unres))))
        # ---------- CT-002: RQ em xlsx ----------
        page.evaluate("location.hash='#/ingestao'"); page.wait_for_timeout(300)
        page.set_input_files('#files', str(SAMPLES / 'RQ-025_Programa_Manutencao_R01.docx')); page.wait_for_timeout(2200)
        j3 = page.evaluate("(()=>{const j=DB.state.extraction_jobs.slice(-1)[0];return {id:j.id,status:j.status,code:DB.state.document_uploads.find(u=>u.id===j.upload_id).detected_doc_code}})()")
        log('CT-006 upload RQ-025', j3['status'] == 'ready_review' and j3['code'] == 'RQ-025', json.dumps(j3))
        page.evaluate(f"location.hash='#/ingestao/{j3['id']}'"); page.wait_for_timeout(300); page.click('#approve-high'); page.wait_for_timeout(150)
        approve_all(page, j3['id'])
        page.click('#finish'); page.wait_for_timeout(300); page.click('.modal [data-a=sign]'); page.wait_for_timeout(300)
        page.fill('#sig-pw', DEMO_PASSWORD); page.click('.modal [data-act=ok]'); page.wait_for_timeout(1200)
        resolved = page.evaluate("DB.state.unresolved_references.filter(r=>r.status==='resolved'&&r.referenced_code==='RQ-025').length")
        open_refs = page.evaluate("DB.state.unresolved_references.filter(r=>r.status==='open').length")
        log('CT-006 resolução automática', resolved > 0, f'{resolved} resolvida(s) para RQ-025; ainda abertas: {open_refs}')
        # CT-007: arquivo inválido e duplicata
        page.evaluate("location.hash='#/ingestao'"); page.wait_for_timeout(300)
        bad = SHOTS / 'ruim.docx'; bad.write_bytes(b'isto nao e um docx')
        page.set_input_files('#files', str(bad)); page.wait_for_timeout(600)
        t1 = page.evaluate("document.getElementById('toasts').innerText")
        log('CT-007 arquivo corrompido rejeitado', 'formato' in t1.lower() or 'inv' in t1.lower(), t1[:120].replace('\n', ' '))
        page.set_input_files('#files', str(SAMPLES / 'POP-008_Higiene_Saneamento_R01.docx')); page.wait_for_timeout(600)
        t2 = page.evaluate("document.getElementById('toasts').innerText")
        log('Etapa1 duplicidade (hash) bloqueada', 'duplicidade' in t2.lower() or 'já foi enviado' in t2.lower(), t2[:120].replace('\n', ' '))
        # ---------- CT-009/CT-010: equipamentos ----------
        page.evaluate("location.hash='#/equipamentos'"); page.wait_for_timeout(300)
        ov1 = page.evaluate("(()=>{const e=DB.state.equipment.find(x=>x.tag_code==='OV.001');const ps=DB.state.equipment_maintenance_plans.filter(p=>p.equipment_id===e.id);return ps.map(p=>[p.maintenance_type,p.last_done_at])})()")
        mod = page.evaluate("DB.state.equipment.find(x=>x.tag_code==='MOD.001').id")
        page.evaluate(f"registerMaintenanceUI(DB.state.equipment.find(x=>x.id==='{mod}'))"); page.wait_for_timeout(200)
        page.fill('[name=value]', '220'); page.click('.modal [data-a=ok]'); page.wait_for_timeout(200)
        # PIN pad do RT (tem PIN) → usar senha
        if page.query_selector('#use-pw'): page.click('#use-pw'); page.wait_for_timeout(200)
        page.fill('#sig-pw', DEMO_PASSWORD); page.click('.modal [data-act=ok]'); page.wait_for_timeout(600)
        alert_txt = page.evaluate("(document.querySelector('.modal .alert.err')||{}).innerText||''")
        log('CT-010 alerta térmico 220 °C', 'faixa aceitável' in alert_txt and '220' in alert_txt, alert_txt[:100].replace('\n', ' '))
        page.click('.modal [data-a=nc]'); page.wait_for_timeout(800)
        st = page.evaluate(f"(()=>{{const e=DB.state.equipment.find(x=>x.id==='{mod}');return e.status+'|'+DB.state.non_conformities.filter(n=>n.equipment_id===e.id).length}})()")
        log('CT-010 interdição + NC automática', st.startswith('Interditado|1'), st)
        ov1b = page.evaluate("(()=>{const e=DB.state.equipment.find(x=>x.tag_code==='OV.001');const ps=DB.state.equipment_maintenance_plans.filter(p=>p.equipment_id===e.id);return ps.map(p=>[p.maintenance_type,p.last_done_at])})()")
        log('CT-009 planos independentes intactos', ov1 == ov1b, f'{ov1} == {ov1b}')
        # ---------- corretiva sob demanda (sem plano prévio) ----------
        ov1id = page.evaluate("DB.state.equipment.find(x=>x.tag_code==='OV.001').id")
        tok = page.evaluate("DB.state.equipment.find(x=>x.tag_code==='OV.001').qr_token")
        nplans0 = page.evaluate(f"DB.state.equipment_maintenance_plans.filter(p=>p.equipment_id==='{ov1id}'&&p.maintenance_type==='corrective').length")
        nlogs0 = page.evaluate(f"DB.state.equipment_maintenance_logs.filter(l=>l.equipment_id==='{ov1id}'&&l.maintenance_type==='corrective').length")
        page.evaluate(f"location.hash='#/qr/{tok}'"); page.wait_for_timeout(300)
        log('QR oferece ação "Abrir chamado corretivo"', page.query_selector('a[href*="tipo=corrective"]') is not None)
        page.click('a[href*="tipo=corrective"]'); page.wait_for_timeout(500)
        sel_txt = page.evaluate("(document.querySelector('.modal [name=plan]')||{}).innerText||''")
        page.fill('[name=os]', 'OS-7777'); page.fill('[name=notes]', 'Quebra de agulha e carroço travado — troca urgente.')
        page.click('.modal [data-a=ok]'); page.wait_for_timeout(300)
        if page.query_selector('#use-pw'): page.click('#use-pw'); page.wait_for_timeout(200)
        page.fill('#sig-pw', DEMO_PASSWORD); page.click('.modal [data-act=ok]'); page.wait_for_timeout(700)
        corr = page.evaluate(f"(()=>{{const pl=DB.state.equipment_maintenance_plans.find(p=>p.equipment_id==='{ov1id}'&&p.maintenance_type==='corrective');const lg=DB.state.equipment_maintenance_logs.filter(l=>l.equipment_id==='{ov1id}'&&l.maintenance_type==='corrective').slice(-1)[0];return {{plan:!!pl, interval:pl?pl.interval_days:null, logs:lg?lg.os_number:null, via:lg?lg.result_status:null}}}})()")
        log('corretiva sob demanda: plano "por evento" criado e registro assinado com OS', nplans0 == 0 and corr['plan'] and corr['interval'] is None and corr['logs'] == 'OS-7777', f"{nplans0} plano(s) antes → OS {corr['logs']}, intervalo {corr['interval']}")
        log('modal oferece "Manutenção Corretiva (por evento)"', 'Corretiva' in sel_txt, sel_txt.replace('\n', ' | ')[:90])
        page.evaluate(f"location.hash='#/equipamentos/{ov1id}'"); page.wait_for_timeout(300)
        log('ficha tem botão dedicado "Registrar corretiva"', page.query_selector('#reg-corr') is not None)
        page.wait_for_timeout(4600)  # aguardar o toast da operação anterior sair de cima do botão
        page.click('#reg-corr'); page.wait_for_timeout(400)
        pre = page.evaluate("(document.querySelector('.modal [name=plan]')||{value:''}).value")
        page.click('.modal [data-a=c]'); page.wait_for_timeout(200)
        page.evaluate(f"location.hash='#/equipamentos'"); page.wait_for_timeout(300)
        hdr = page.evaluate("document.querySelector('#mx thead').innerText")
        log('matriz de agendados segue sem coluna de corretiva (por evento)', 'orret' not in hdr, hdr.replace('\n', ' ')[:80])
        page.evaluate("location.hash='#/equipamentos'"); page.wait_for_timeout(300); page.screenshot(path=str(SHOTS / '11_equip_matrix.png'))
        # ---------- CT-011: lançamento rápido em lote ----------
        page.evaluate("location.hash='#/formularios'"); page.wait_for_timeout(300)
        sql = page.evaluate("DB.state.form_templates.find(t=>t.is_active&&t.quick_mobile_mode==='batch_grid').id")
        page.evaluate(f"location.hash='#/registros/rapido/{sql}'"); page.wait_for_timeout(300)
        page.click('#allok'); page.wait_for_timeout(100); page.click('#done'); page.wait_for_timeout(200)
        if page.query_selector('#use-pw'): page.click('#use-pw'); page.wait_for_timeout(200)
        page.fill('#sig-pw', DEMO_PASSWORD); page.click('.modal [data-act=ok]'); page.wait_for_timeout(700)
        sgl = page.evaluate("DB.state.form_templates.find(t=>t.is_active&&t.quick_mobile_mode==='single_tap').id")
        page.evaluate(f"location.hash='#/registros/rapido/{sgl}'"); page.wait_for_timeout(300)
        page.fill('#os', 'OS-9999'); page.check('#antes'); page.check('#depois'); page.click('#go'); page.wait_for_timeout(200)
        if page.query_selector('#use-pw'): page.click('#use-pw'); page.wait_for_timeout(200)
        page.fill('#sig-pw', DEMO_PASSWORD); page.click('.modal [data-act=ok]'); page.wait_for_timeout(600)
        cnt = page.evaluate(f"DB.state.form_submissions.filter(x=>x.form_template_id==='{sgl}'&&x.status==='signed').length")
        log('CT-011 1 toque pós-venda', cnt >= 15, f'{cnt} registros no RQ-033')
        # ---------- CT-012: bloqueio pós-assinatura e retificação ----------
        sub = page.evaluate(f"DB.state.form_submissions.filter(x=>x.form_template_id==='{sgl}'&&x.status==='signed').slice(-1)[0].id")
        page.evaluate(f"location.hash='#/registros/{sub}'"); page.wait_for_timeout(300)
        locked = page.evaluate("!!document.querySelector('.locked')")
        page.click('#ret'); page.wait_for_timeout(200); page.fill('#why', 'Correção da OS informada'); page.click('.modal [data-a=ok]'); page.wait_for_timeout(500)
        rect = page.evaluate("DB.state.form_submissions.filter(x=>x.parent_submission_id).length")
        log('CT-012 bloqueio + retificação', locked and rect >= 1, f'locked={locked} retificações={rect}')
        # ---------- CT-013: RBAC ----------
        page.evaluate("Auth.logout('teste'); boot()"); page.wait_for_timeout(500)
        op = page.evaluate("DB.state.users.find(u=>u.role==='OPERADOR'&&u.department==='Produção').email")
        page.fill('#li-email', op); page.fill('#li-pw', DEMO_PASSWORD); page.click('#li-go'); page.wait_for_selector('#app'); page.wait_for_timeout(300)
        page.evaluate("(()=>{try{require('ingestao','A','aprovar extração');require('admin','E','editar usuário');require('documentos','A','aprovar POP')}catch(e){window.__e=e.message}})()")
        msg = page.evaluate("window.__e||''"); opnav = page.evaluate("[...document.querySelectorAll('#sidebar nav a')].map(a=>a.dataset.m)")
        denied = page.evaluate("DB.state.audit_logs.filter(l=>l.action==='access.denied').length")
        log('CT-013 RBAC: operador → 403 + trilha', '403' in msg and 'ingestao' not in opnav and 'admin' not in opnav and denied > 0, msg[:90] + ' | nav: ' + ','.join(opnav))
        page.evaluate("location.hash='#/equipamentos'"); page.wait_for_timeout(300)
        page.evaluate("(()=>{try{require('equipamentos','E','editar cadastro')}catch(e){window.__e2=e.message}})()")
        log('CT-013 operador: editar equipamento negado, registrar limpeza permitido', '403' in page.evaluate("window.__e2||''") and page.evaluate("can('equipamentos','C')") is True)
        page.evaluate("Auth.logout('teste'); boot()"); page.wait_for_timeout(500)
        page.fill('#li-pw', DEMO_PASSWORD); page.click('#li-go'); page.wait_for_selector('#app'); page.wait_for_timeout(300)
        # ---------- CT-015: importação ERP + FEFO ----------
        page.evaluate("location.hash='#/producao'"); page.wait_for_timeout(300)
        page.click('#import'); page.wait_for_timeout(200)
        page.set_input_files('.modal #file', str(SAMPLES / 'OPs_ERP_SGC_Litos_exemplo.xlsx')); page.wait_for_timeout(500)
        okbtn = page.query_selector('.modal [data-a=ok]')
        log('CT-015 pré-visualização válida', okbtn is not None and not okbtn.is_disabled())
        page.click('.modal [data-a=ok]'); page.wait_for_timeout(600)
        lots = page.evaluate("DB.state.production_batches.length")
        log('CT-015 importação de lotes', lots == 4, f'{lots} lotes')
        # ---------- PDF/ZIP ----------
        page.evaluate("location.hash='#/documentos'"); page.wait_for_timeout(300)
        with page.expect_download(timeout=8000) as dl: page.click('#csv')
        pdfp = SHOTS / 'lista_mestra.pdf'; dl.value.save_as(str(pdfp))
        from pypdf import PdfReader
        rd = PdfReader(str(pdfp)); log('PDF Lista Mestra válido', len(rd.pages) >= 1 and 'Moderat' in rd.pages[0].extract_text(), f'{len(rd.pages)} pág, {pdfp.stat().st_size} B')
        page.evaluate("location.hash='#/dossie'"); page.wait_for_timeout(300)
        with page.expect_download(timeout=20000) as dz: page.click('#gen')
        page.wait_for_timeout(500)
        zp = SHOTS / 'dossie.zip'; dz.value.save_as(str(zp))
        import zipfile
        names = zipfile.ZipFile(str(zp)).namelist(); log('CT-018 Dossiê ZIP', len(names) > 5 and any('Indice' in n for n in names), f'{len(names)} arquivos: {sorted(set(n.split("/")[0] for n in names))}')
        idxp = SHOTS / 'indice.pdf'; open(str(idxp), 'wb').write(zipfile.ZipFile(str(zp)).read([n for n in names if 'Indice' in n][0]))
        idx_pages = len(PdfReader(str(idxp)).pages)
        log('Índice PDF válido', idx_pages >= 1, f'{idx_pages} páginas')
        # ---------- CT-016: CAPA exige eficácia ----------
        page.evaluate("location.hash='#/nc-capas'"); page.wait_for_timeout(300)
        nc = page.evaluate("DB.state.non_conformities.slice(-1)[0].id")
        page.evaluate(f"location.hash='#/nc-capas/{nc}'"); page.wait_for_timeout(300)
        page.click('#close'); page.wait_for_timeout(300)
        t = page.evaluate("document.getElementById('toasts').innerText")
        log('CT-016 encerramento bloqueado sem eficácia', 'RN-011' in t, t[:100].replace('\n', ' '))
        # ---------- CT-017: reclamação notificável ----------
        page.evaluate("location.hash='#/reclamacoes'"); page.wait_for_timeout(300)
        await0 = page.evaluate("(()=>{const r=DB.state.complaints.slice(-1)[0];return r.code})()")
        page.evaluate(f"location.hash='#/reclamacoes'; (()=>{{ const c=DB.state.complaints.slice(-1)[0]; DB.tx(()=>{{ c.is_notivisa_reportable=true; }}); }})()")
        log('CT-017 (regra de prazo não configurada → sem número inventado)', page.evaluate("S().notivisa_rule_days") == '')
        # ---------- CT-014: agenda + atraso ----------
        page.evaluate("location.hash='#/agenda'"); page.wait_for_timeout(300)
        ag = page.evaluate("({routines:DB.state.routines.filter(r=>r.is_active).length, execs:DB.state.routine_executions.length, overdue:DB.state.routine_executions.filter(e=>e.status==='overdue').length})")
        log('CT-014 agenda gerada', ag['routines'] > 0 and ag['execs'] > ag['routines'] * 5, json.dumps(ag))
        # ---------- auditor temporário (CT-013) ----------
        page.evaluate("location.hash='#/dossie?tab=acesso'"); page.wait_for_timeout(300)
        page.click('#new-ta'); page.wait_for_timeout(200); page.fill('[name=name]', 'Fiscal VISA'); page.click('.modal [data-a=ok]'); page.wait_for_timeout(300)
        code = page.evaluate("DB.state.temp_access.slice(-1)[0].code"); page.click('.modal [data-a=c]'); page.wait_for_timeout(200)
        page.evaluate("Auth.logout('teste'); boot()"); page.wait_for_timeout(500)
        page.fill('#li-code', code); page.click('#li-aud'); page.wait_for_timeout(700)
        page.evaluate("(()=>{try{require('documentos','C','criar');require('formularios','C','preencher');require('dossie','R','exportar')}catch(e){window.__a=e.message}})()"); m2 = page.evaluate("window.__a||'sem bloqueio'")
        nav = page.evaluate("[...document.querySelectorAll('#sidebar nav a')].map(a=>a.dataset.m)")
        log('CT-013/CT-046 auditor externo somente leitura', '403' in m2 and 'admin' not in nav and 'formularios' in nav, m2[:90] + ' | nav: ' + ','.join(nav))
        page.evaluate("(()=>{const t=DB.state.temp_access.slice(-1)[0]; DB.tx(()=>{t.expires_at='2000-01-01T00:00:00Z'})})()")
        expired = page.evaluate("(()=>{try{Auth.loginTemp('%s').then(()=>{},()=>{}); return 'ok'}catch(e){return e.message}})()" % code)
        page.evaluate("Auth.logout('t'); boot()"); page.wait_for_timeout(400)
        page.fill('#li-code', code); page.click('#li-aud'); page.wait_for_timeout(500)
        still_login = page.evaluate("!!document.getElementById('login')")
        log('CT-046 acesso temporário expirado é recusado', still_login)
        page.screenshot(path=str(SHOTS / '12_auditor.png'))
        # ---------- mobile ----------
        page.set_viewport_size({'width': 390, 'height': 800})
        page.fill('#li-pw', DEMO_PASSWORD); page.click('#li-go'); page.wait_for_selector('#app'); page.wait_for_timeout(300)
        page.evaluate("location.hash='#/equipamentos'"); page.wait_for_timeout(300); page.screenshot(path=str(SHOTS / '13_mobile.png'))
        page.evaluate("location.hash='#/meu-dia'"); page.wait_for_timeout(300); page.screenshot(path=str(SHOTS / '14_mobile_meudia.png'))
        page.set_viewport_size({'width': 1280, 'height': 800})
        real_errors = [e for e in errors if 'favicon' not in e and 'ERR_BLOCKED' not in e and 'cdn.jsdelivr' not in e and 'cdnjs' not in e]
        log('sem erros de console/pageerror', len(real_errors) == 0, '\n'.join(real_errors[:8]))
        open(SHOTS / 'console_errors.json', 'w').write(json.dumps(errors, ensure_ascii=False, indent=1))
        browser.close()
    fails = [r for r in results if not r[1]]
    print(f'\n==== {len(results) - len(fails)} PASS / {len(fails)} FAIL ====')
    for f in fails: print('FAIL:', f[0], '—', f[2])


if __name__ == '__main__':
    run()
