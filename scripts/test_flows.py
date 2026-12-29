#!/usr/bin/env python3
"""Fluxos E2E complementares do SGQ Moderat (CT-002/003/004/007/008/011/016/017 + módulos das Fases 2–4).
Uso: python3 scripts/test_flows.py
Requer o build atual em download/SGQ-Moderat.html e as amostras em work/samples/gen.
"""
import sys, os, json, pathlib, zipfile, io, time
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from test_smoke import HTML, SAMPLES, SHOTS, DEMO_PASSWORD, DEMO_PIN, log, results, approve_all
from pypdf import PdfReader

errors = []


def wait_status(page, prev_count, timeout=60):
    """Aguarda um novo job (além de prev_count) sair de queued/processing."""
    t0 = time.time()
    while time.time() - t0 < timeout:
        n, st = page.evaluate("(()=>{const l=DB.state.extraction_jobs;return [l.length,(l.slice(-1)[0]||{}).status]})()")
        if n > prev_count and st in ('ready_review', 'failed'): break
        page.wait_for_timeout(250)
    page.wait_for_timeout(300)
    return page.evaluate("""(()=>{const j=DB.state.extraction_jobs.slice(-1)[0];const u=DB.state.document_uploads.find(x=>x.id===j.upload_id);return {id:j.id,status:j.status,diff:j.diff_mode,code:u.detected_doc_code,ver:j.job_version,ocr:j.ocr_used,ocrq:j.ocr_quality_score,err:j.error_message,warn:j.warnings,stats:j.item_stats,masked:[...(j.masked_types||[])],upl:j.upload_id}})()""")


def sign_pw(page):
    page.wait_for_timeout(300)
    if page.query_selector('#use-pw'): page.click('#use-pw'); page.wait_for_timeout(200)
    page.fill('#sig-pw', DEMO_PASSWORD); page.click('.modal [data-act=ok]'); page.wait_for_timeout(900)


def sign_pin(page):
    for k in DEMO_PIN: page.click(f'#pinpad [data-k="{k}"]'); page.wait_for_timeout(40)
    page.click('.modal [data-act=ok]'); page.wait_for_timeout(800)


def login_as(page, email=None):
    page.evaluate("Auth.logout('troca de usuário no teste'); boot()"); page.wait_for_timeout(500)
    if email: page.fill('#li-email', email)
    page.fill('#li-pw', DEMO_PASSWORD); page.click('#li-go'); page.wait_for_selector('#app'); page.wait_for_timeout(200)


def run():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        ctx = browser.new_context(viewport={'width': 1280, 'height': 900}, accept_downloads=True)
        page = ctx.new_page()
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(HTML.as_uri()); page.fill('#li-pw', DEMO_PASSWORD); page.click('#li-go'); page.wait_for_selector('#app')
        page.goto(HTML.as_uri() + '#/meu-dia?demo=1'); page.wait_for_selector('#btn-demo'); page.click('#btn-demo'); page.wait_for_timeout(2500)

        def upload(path):
            page.evaluate("location.hash='#/ingestao'"); page.wait_for_timeout(300)
            n0 = page.evaluate("DB.state.extraction_jobs.length")
            page.set_input_files('#files', str(path))
            page.wait_for_timeout(1100)  # navegação automática para a revisão (900 ms) após envio único
            return wait_status(page, n0)

        # ---------- CT-002: RQ em .xlsx (RQ-022 já ativo → modo diff; ativação vira R03) ----------
        act0 = page.evaluate("(()=>{const d=activeDocByCode('RQ-022');const v=activeVersionOf(d);return {rev:v.revision_code,nf:(v.structured_json.form_template||{}).fields.length,ver:v.id}})()")
        j = upload(SAMPLES / 'RQ-022_Limpeza_Maquinas_R02.xlsx')
        log('CT-002 RQ .xlsx extraído (modo diff, campos de grade)', j['status'] == 'ready_review' and j['code'] == 'RQ-022' and j['diff'], json.dumps({k: j[k] for k in ('status', 'code', 'diff', 'err', 'stats')}, ensure_ascii=False)[:220])
        nfields = page.evaluate(f"DB.state.extracted_items.filter(i=>i.job_id==='{j['id']}'&&i.item_type==='form_template_field').length")
        log('CT-002 campos de formulário lidos da planilha', nfields >= 4, f'{nfields} campos')
        page.evaluate(f"location.hash='#/ingestao/{j['id']}'"); page.wait_for_timeout(300)
        page.click('#approve-high'); page.wait_for_timeout(200); approve_all(page, j['id'])
        page.click('#finish'); page.wait_for_timeout(300); page.click('.modal [data-a=sign]'); sign_pw(page); page.wait_for_timeout(900)
        act1 = page.evaluate("(()=>{const d=activeDocByCode('RQ-022');const v=activeVersionOf(d);return {rev:v.revision_code,nf:(v.structured_json.form_template||{}).fields.length,ver:v.id,obs:DB.state.document_versions.filter(x=>x.document_id===d.id&&x.status==='obsolete').map(x=>x.revision_code),tpl:DB.state.form_templates.filter(t=>t.document_id===d.id&&t.is_active).length}})()")
        log('CT-002 ativação: revisão anterior obsoleta (RN-002) e revisão incrementada', act1['rev'] == 'R03' and act1['ver'] != act0['ver'] and act0['rev'] in act1['obs'] and act1['tpl'] == 1, json.dumps({**act1, **{'antes': act0['rev']}}))
        # ---------- CT-003: PDF digital com texto (parser próprio, sem OCR) ----------
        jpdf = upload(SAMPLES / 'POP-021_Ajuste_PosVenda_R02.pdf')
        log('CT-003 PDF digital com texto (parser de PDF próprio, sem OCR)', jpdf['status'] == 'ready_review' and jpdf['code'] == 'POP-021' and not jpdf['ocr'], json.dumps({k: jpdf[k] for k in ('status', 'code', 'ocr', 'err')}, ensure_ascii=False)[:200])
        # ---------- CT-003: foto → OCR (motor Tesseract.js via CDN; exige internet) ----------
        jimg = upload(SAMPLES / 'foto_POP-021.png')
        if jimg['status'] == 'ready_review' and jimg['ocr']:
            log('CT-003 foto de POP → OCR → documento reconhecido', jimg['code'] == 'POP-021', f"qualidade OCR {jimg['ocrq']} · {jimg['stats']}")
        else:
            log('CT-003 foto de POP → OCR (motor via CDN)', False, (jimg['err'] or '')[:160])
        # ---------- CT-004/CT-007: reprocessar cria nova versão do job ----------
        n0 = page.evaluate("DB.state.extraction_jobs.filter(j=>j.upload_id==='%s').length" % jpdf['upl'])
        ver = page.evaluate(f"(async()=>{{const nj=await reprocessJob(DB.state.extraction_jobs.find(x=>x.id==='{jpdf['id']}'));return nj.job_version}})()")
        page.wait_for_timeout(1500)
        n1 = page.evaluate("DB.state.extraction_jobs.filter(j=>j.upload_id==='%s').length" % jpdf['upl'])
        log('CT-007 reprocessar → nova versão de job (histórico preservado)', ver == n0 + 1 and n1 == n0 + 1, f'versões {n0}→{n1}')
        # ---------- CT-008: mascaramento LGPD e política de não treinamento ----------
        m = page.evaluate("(()=>{const m=maskPII('Paciente: João da Silva, CPF 123.456.789-09, tel (51) 99999-1234, email joao@x.com'); return {text:m.text, applied:[...m.applied]}})()")
        log('CT-008 mascaramento LGPD antes do provedor', all(x not in m['text'] for x in ['123.456.789', 'João da Silva', '99999-1234', 'joao@x.com']) and set(m['applied']) >= {'cpf', 'phone', 'email', 'patient'}, m['text'])
        page.evaluate("DB.tx(()=>{const a=S().ai; a.provider='openai'; a.model='gpt-4o-mini'; a.api_key='chave-de-teste'; a.no_training=false;})")
        block = page.evaluate("(async()=>{try{await AIProviderAdapter.run([{id:'p1',type:'p',text:'POP-999 R01'}]);return 'chamou'}catch(e){return e.message}})()")
        log('CT-008 provedor externo sem declaração de não treinamento é bloqueado (Decisão 6)', 'não treinamento' in block and 'Decisão 6' in block, block[:150])
        page.evaluate("DB.tx(()=>{const a=S().ai; a.provider='local'; a.model='local-rules'; a.api_key=''; a.no_training=false;})")
        loc = page.evaluate("(async()=>{const r=await AIProviderAdapter.run([{id:'p1',type:'p',text:'Procedimento de Teste (POP-999) Revisão R01. A limpeza das máquinas deve ser realizada semanalmente.'}]);return r.provider+'/'+r.model+' rotinas='+r.out.routines.length})()")
        log('CT-008 motor local (regras) funciona sem provedor externo', 'local/local-rules rotinas=1' in loc, loc)
        # ---------- RF-017: etiquetas QR em PDF ----------
        page.evaluate("location.hash='#/equipamentos'"); page.wait_for_timeout(300)
        with page.expect_download(timeout=8000) as dl: page.click('#qrs')
        qp = SHOTS / 'etiquetas_qr.pdf'; dl.value.save_as(str(qp)); rd = PdfReader(str(qp))
        log('RF-017 etiquetas QR Code em PDF (4 por folha, 10 equipamentos)', len(rd.pages) == 3, f'{len(rd.pages)} páginas, {os.path.getsize(qp)} B')
        # ---------- CT-011: PIN de 6 dígitos no celular (operador) — lançamento em lote ----------
        page.set_viewport_size({'width': 390, 'height': 800})
        op = page.evaluate("DB.state.users.find(u=>u.role==='OPERADOR'&&u.department==='Produção').email")
        login_as(page, op)
        page.evaluate("location.hash='#/admin'"); page.wait_for_timeout(400)
        denied = page.evaluate("(()=>{const l=DB.state.audit_logs.filter(l=>l.action==='access.denied').slice(-1)[0];return l?JSON.parse(l.after_json||'{}').module+'/'+JSON.parse(l.after_json||'{}').letter+'/'+l.actor_role:'nenhum'})()")
        log('CT-013 operador em rota restrita → 403 registrado na trilha', denied == 'admin/V/OPERADOR', denied)
        sql = page.evaluate("DB.state.form_templates.find(t=>t.is_active&&t.quick_mobile_mode==='batch_grid').id")
        page.evaluate(f"location.hash='#/registros/rapido/{sql}'"); page.wait_for_timeout(300)
        page.screenshot(path=str(SHOTS / '15_mobile_batch.png'), full_page=False)
        before = page.evaluate(f"DB.state.form_submissions.filter(x=>x.form_template_id==='{sql}').length")
        page.click('#allok'); page.wait_for_timeout(150); page.click('#done'); page.wait_for_timeout(300)
        pin_ok = page.query_selector('#pinpad') is not None
        if pin_ok: sign_pin(page)
        else: sign_pw(page)
        after = page.evaluate(f"DB.state.form_submissions.filter(x=>x.form_template_id==='{sql}').length")
        sigm = page.evaluate(f"(DB.state.form_submissions.filter(x=>x.form_template_id==='{sql}').slice(-1)[0]||{{}}).signature_id ? 'assinado' : 'sem assinatura'")
        log('CT-011 PIN 6 dígitos (operador) lança lote de 20+ máquinas', pin_ok and after == before + 1 and sigm == 'assinado', f'pinpad={pin_ok} · {before}→{after}')
        # ---------- RF-030: ciência de POP assinada com PIN pelo operador ----------
        page.evaluate("location.hash='#/treinamentos?tab=pend'"); page.wait_for_timeout(300)
        mine = page.evaluate("DB.state.training_acknowledgments.filter(a=>a.status==='pending'&&a.user_id===Auth.current().id).length")
        btn = page.query_selector('[data-ack]')
        if btn:
            n_signed0 = page.evaluate("DB.state.training_acknowledgments.filter(a=>a.status==='signed').length")
            btn.click(); page.wait_for_timeout(200); page.click('.modal [data-a=ok]'); page.wait_for_timeout(250)
            if page.query_selector('#pinpad'):
                for k in '000000': page.click(f'#pinpad [data-k="{k}"]')  # PIN errado
                page.click('.modal [data-act=ok]'); page.wait_for_timeout(500)
                tt = page.evaluate("document.getElementById('toasts').innerText")
                log('RF-007 PIN incorreto é recusado e registrado (ALCOA+)', 'PIN incorreto' in tt and page.evaluate("DB.state.audit_logs.filter(l=>l.action==='esign.failed').length") >= 1, tt[:80].replace('\n', ' '))
                page.click('#pinpad [data-k="C"]'); sign_pin(page)
            else: sign_pw(page)
            n_signed1 = page.evaluate("DB.state.training_acknowledgments.filter(a=>a.status==='signed').length")
            log('RF-030 ciência de documento lida e assinada com PIN', n_signed1 == n_signed0 + 1, f'{mine} pendentes antes')
        else: log('RF-030 ciência de documento lida e assinada com PIN', False, f'operador sem pendência ({mine})')
        page.set_viewport_size({'width': 1280, 'height': 900})
        login_as(page)  # RT
        # ---------- RF-032/033 e CT-016: NC → CAPA → eficácia ----------
        page.evaluate("location.hash='#/nc-capas'"); page.wait_for_timeout(300); page.click('#new-nc'); page.wait_for_timeout(200)
        page.fill('.modal [name=description]', 'Lote L2026/0451 com costura fora do padrão detectada na inspeção final.'); page.select_option('[name=severity]', 'Alta'); page.click('.modal [data-a=ok]'); page.wait_for_timeout(600)
        nc = page.evaluate("DB.state.non_conformities.slice(-1)[0]")
        log('RF-032 NC com numeração automática e CAPA criada', nc['code'].startswith('NC-') and '/' in nc['code'] and page.evaluate(f"!!DB.state.capas.find(c=>c.nc_id==='{nc['id']}')"), nc['code'])
        page.evaluate(f"location.hash='#/nc-capas/{nc['id']}'"); page.wait_for_timeout(300)
        page.fill('[name=containment]', 'Lote segregado na área de retrabalho'); page.click('#save-cont'); page.wait_for_timeout(400)
        page.fill('[name=root]', '1) Ponto saltado; 2) tensão da linha irregular; 3) regulagem fora do padrão; 4) máquina sem preventiva em dia; 5) plano de manutenção não cumprido'); page.click('#save-root'); page.wait_for_timeout(400)
        page.fill('#a-what', 'Revisar regulagem da OV.001'); page.fill('#a-who', 'Líder de Produção'); page.click('#add-act'); page.wait_for_timeout(400)
        page.click('[data-done]'); page.wait_for_timeout(500)
        eff = page.evaluate(f"(()=>{{const c=DB.state.capas.find(x=>x.nc_id==='{nc['id']}');return {{st:c.status,due:c.efficacy_due_date,exp:addDays(todayISO(),S().efficacy_days)}}}})()")
        log('RF-033 verificação de eficácia agendada automaticamente (RN-011)', eff['st'] == 'verifying' and eff['due'] == eff['exp'], json.dumps(eff))
        page.click('#close'); page.wait_for_timeout(300)
        t = page.evaluate("document.getElementById('toasts').innerText")
        log('CT-016 encerramento bloqueado sem evidência de eficácia', 'RN-011' in t, t[:90].replace('\n', ' '))
        page.fill('#evidence', 'Monitorados 30 dias após a revisão da regulagem: 0 novas ocorrências em 148 peças inspecionadas.'); page.click('#save-ev'); page.wait_for_timeout(300)
        page.click('#close'); page.wait_for_timeout(300); sign_pw(page); page.wait_for_timeout(600)
        st = page.evaluate(f"(()=>{{const n=DB.state.non_conformities.find(x=>x.id==='{nc['id']}');return n.status+'|'+(n.efficacy_verified_at?'ok':'')+ '|'+(signatureFor('non_conformities',n.id)?signatureFor('non_conformities',n.id).auth_method:'')}})()")
        log('CT-016 CAPA encerrada com evidência e assinatura do RT', st.startswith('closed|ok'), st)
        # ---------- CT-017: reclamação grave → escalonamento + prazo (regra configurada) ----------
        page.evaluate("DB.tx(()=>{S().notivisa_rule_days=10})")
        out0 = page.evaluate("DB.state.email_outbox.length")
        page.evaluate("location.hash='#/reclamacoes'"); page.wait_for_timeout(300); page.click('#new'); page.wait_for_timeout(200)
        page.fill('[name=product_name]', 'Cinta CA-02'); page.select_option('[name=severity]', 'Grave'); page.fill('.modal [name=description]', 'Paciente relatou dor intensa e lesão na pele pela compressão excessiva da cinta.'); page.click('.modal [data-a=ok]'); page.wait_for_timeout(700)
        c = page.evaluate(f"(()=>{{const c=DB.state.complaints.slice(-1)[0];return {{code:c.code,rep:c.is_notivisa_reportable,deadline:c.notivisa_deadline,exp:addDays(todayISO(),10),out:DB.state.email_outbox.length-{out0}}}}})()")
        log('CT-017 reclamação grave → notificável + prazo pela regra configurada + escalonamento (RN-012)', c['rep'] and c['deadline'] and c['deadline'][:10] == c['exp'] and c['out'] >= 1, json.dumps(c))
        cid = page.evaluate("DB.state.complaints.slice(-1)[0].id")
        page.evaluate(f"location.hash='#/reclamacoes/{cid}'"); page.wait_for_timeout(300)
        log('CT-017 alerta fixado na tela da reclamação grave', page.evaluate("!!document.querySelector('.alert.err')"))
        # ---------- RF-028/RN-009: inspeção de recebimento e fornecedor ----------
        page.evaluate("location.hash='#/fornecedores'"); page.wait_for_timeout(300)
        sid = page.evaluate("DB.state.suppliers[0].id")
        page.evaluate(f"location.hash='#/fornecedores/{sid}'"); page.wait_for_timeout(300)
        n0 = page.evaluate("DB.state.non_conformities.length")
        page.click('#insp'); page.wait_for_timeout(200); page.select_option('[name=result]', 'Reprovado'); page.click('.modal [data-a=ok]'); page.wait_for_timeout(700)
        link = page.evaluate(f"(()=>{{const r=DB.state.receiving_inspections.slice(-1)[0];return r.result+'|'+(r.nc_id?'nc':'')+'|'+(DB.state.non_conformities.find(n=>n.id===r.nc_id)||{{}}).severity}})()")
        log('RF-028 inspeção de recebimento reprovada → NC automática vinculada', page.evaluate("DB.state.non_conformities.length") == n0 + 1 and link.startswith('Reprovado|nc'), link)
        page.click('#eval'); page.wait_for_timeout(200); page.fill('[name=score]', '0'); page.click('.modal [data-a=ok]'); page.wait_for_timeout(500)
        sup = page.evaluate(f"(()=>{{const s=DB.state.suppliers.find(x=>x.id==='{sid}');return {{score:s.annual_score,status:supplierStatus(s)}}}})()")
        log('RN-009 nota abaixo da meta → Reavaliação / Restrição', sup['score'] < 70 and 'Reavaliação' in sup['status'], json.dumps(sup, ensure_ascii=False))
        # ---------- RF-038/039: auditoria → NCs + relatório assinado ----------
        page.evaluate("location.hash='#/auditorias'"); page.wait_for_timeout(300)
        aid = page.evaluate("DB.state.audits[0].id")
        page.evaluate(f"location.hash='#/auditorias/{aid}'"); page.wait_for_timeout(300)
        page.evaluate("(()=>{const a=DB.state.audits[0]; DB.tx(()=>{a.checklist[0].status='nao_conforme'; a.checklist[1].status='conforme';});})()")
        n1 = page.evaluate("DB.state.non_conformities.length")
        page.click('#gen-nc'); page.wait_for_timeout(700)
        gen = page.evaluate(f"DB.state.non_conformities.slice({n1}).map(n=>n.origin_type+':'+n.code)")
        log('RF-039 NC gerada de item não conforme da auditoria', page.evaluate("DB.state.non_conformities.length") == n1 + 1 and 'Auditoria' in gen[0], ', '.join(gen))
        with page.expect_download(timeout=10000) as dl2: page.click('#rep'); sign_pw(page)
        ap = SHOTS / 'auditoria.pdf'; dl2.value.save_as(str(ap)); apg = len(PdfReader(str(ap)).pages)
        log('RF-038 relatório de auditoria assinado (PDF)', page.evaluate("!!DB.state.audits[0].report_signed") and apg >= 1, f'{apg} página(s), {os.path.getsize(ap)} B')
        # ---------- RF-040: FMEA ----------
        rpn = page.evaluate("(()=>{const r=DB.state.risk_assessments[0];return r.matrix_json.map(m=>[rpn(m.s,m.o,m.d),rpn(m.s2,m.o2,m.d2)])})()")
        log('RF-040 FMEA com RPN antes/depois calculado', rpn[0] == [84, 28] and rpn[1] == [36, 12], json.dumps(rpn))
        # ---------- RF-043: Revisão Gerencial compilada pelo RT (antes de trocar de usuário) ----------
        page.evaluate("location.hash='#/kpis?tab=gerencial'"); page.wait_for_timeout(300); page.click('#mr-new'); page.wait_for_timeout(800)
        mid = page.evaluate("DB.state.management_reviews.slice(-1)[0].id")
        mrd = page.evaluate(f"(()=>{{const m=DB.state.management_reviews.find(x=>x.id==='{mid}');return m.status+'|'+m.data.kpis.length+' KPIs/'+m.data.ncs.length+' NCs/'+m.data.capas.length+' CAPAs/'+m.data.audits.length+' auditorias/'+m.data.changes.length+' mudanças'}})()")
        log('RF-043 Revisão Gerencial compilada automaticamente a partir dos módulos', mrd.startswith('draft|') and '/0 NCs/' not in mrd and '/0 CAPAs/' not in mrd, mrd)
        page.click(f'[data-mr="{mid}"]'); page.wait_for_timeout(200); page.fill('#dec', 'Contratar auxiliar de qualidade e reforçar calendário preventivo.'); page.click('.modal [data-a=save]'); page.wait_for_timeout(400)
        log('RF-043 decisões da Diretoria registradas antes da assinatura', page.evaluate(f"(DB.state.management_reviews.find(x=>x.id==='{mid}').decisions||'').length") > 20)
        # ---------- RF-034: controle de mudança RT + Diretoria ----------
        page.evaluate("location.hash='#/nc-capas?tab=mudancas'"); page.wait_for_timeout(300); page.click('#new-cc'); page.wait_for_timeout(200)
        page.fill('[name=title]', 'Troca do fornecedor de elástico'); page.fill('.modal [name=description]', 'Substituição do fornecedor atual por novo fornecedor homologado.')
        for k in ['produto', 'processo', 'validacao', 'documentacao', 'equipamentos', 'anvisa']: page.select_option(f'[data-imp={k}]', 'nao')
        page.click('.modal [data-a=ok]'); page.wait_for_timeout(600)
        cc = page.evaluate("DB.state.change_controls.slice(-1)[0]")
        log('RF-034 mudança aguarda aprovação do RT e da Diretoria', cc['status'] == 'pending_approval', cc['code'])
        page.evaluate(f"location.hash='#/nc-capas?tab=mudancas&cc={cc['id']}'"); page.wait_for_timeout(500)
        page.click('.modal [data-a=approve]'); sign_pw(page); page.wait_for_timeout(500)
        st1 = page.evaluate(f"DB.state.change_controls.find(x=>x.id==='{cc['id']}').status")
        log('RF-034 1ª aprovação (RT) — ainda não aprovada', st1 == 'pending_approval', st1)
        login_as(page, 'diretoria@moderat.demo')
        nav = page.evaluate("[...document.querySelectorAll('#sidebar nav a')].map(a=>a.dataset.m)")
        log('RBAC Diretoria: enxerga ingestão (V) e não enxerga Configurações ( matriz Seção 3.1 )', 'ingestao' in nav and 'admin' not in nav and page.evaluate("can('admin','V')") is False, ','.join(nav))
        page.evaluate(f"location.hash='#/nc-capas?tab=mudancas&cc={cc['id']}'"); page.wait_for_timeout(500)
        page.click('.modal [data-a=approve]'); sign_pw(page); page.wait_for_timeout(500)
        st2 = page.evaluate(f"(()=>{{const c=DB.state.change_controls.find(x=>x.id==='{cc['id']}');return c.status+'|'+c.approvals.length+'|'+c.approvals.map(a=>a.role).sort().join('+')}})()")
        log('RF-034 aprovação da Diretoria → mudança aprovada (2 assinaturas)', st2 == 'approved|2|DIRETORIA+RT', st2)
        # Diretoria assina a Revisão Gerencial (1ª de 2 assinaturas)
        page.evaluate("location.hash='#/kpis?tab=gerencial'"); page.wait_for_timeout(300)
        page.click(f'[data-mr="{mid}"]'); page.wait_for_timeout(200)
        page.click('.modal [data-a=sign]'); sign_pw(page); page.wait_for_timeout(600)
        mr1 = page.evaluate(f"(()=>{{const m=DB.state.management_reviews.find(x=>x.id==='{mid}');return m.status+'|'+m.signatures.map(s=>s.role).join('+')}})()")
        log('RF-043 Revisão Gerencial assinada pela Diretoria (rascunho até o RT assinar)', mr1 == 'draft|DIRETORIA', mr1)
        login_as(page)  # RT
        page.evaluate("location.hash='#/kpis?tab=gerencial'"); page.wait_for_timeout(300); page.click(f'[data-mr="{mid}"]'); page.wait_for_timeout(200)
        with page.expect_download(timeout=8000) as dlm: page.click('.modal [data-a=pdf]')
        mrp = SHOTS / 'revisao_gerencial.pdf'; dlm.value.save_as(str(mrp))
        page.click('.modal [data-a=sign]'); sign_pw(page); page.wait_for_timeout(600)
        mr2 = page.evaluate(f"(()=>{{const m=DB.state.management_reviews.find(x=>x.id==='{mid}');return m.status+'|'+m.signatures.map(s=>s.role).sort().join('+')}})()")
        log('RF-043 assinatura do RT completa a dupla assinatura + PDF', mr2 == 'signed|DIRETORIA+RT' and len(PdfReader(str(mrp)).pages) >= 1, f'{mr2} · PDF {len(PdfReader(str(mrp)).pages)} pág.')
        # ---------- RF-041: métricas automáticas ----------
        # ---------- RF-041: métricas automáticas ----------
        page.evaluate("location.hash='#/kpis'"); page.wait_for_timeout(300); page.click('#recalc'); page.wait_for_timeout(500)
        kvals = page.evaluate("DB.state.kpis.filter(k=>k.auto_key).map(k=>[k.auto_key,kpiCurrent(k).value])")
        log('RF-041 métricas automáticas recalculadas', len(kvals) >= 5 and all(v is not None for _, v in kvals), f'{len(kvals)} métricas · ' + json.dumps(kvals)[:160])
        # ---------- aviso de expiração de sessão com botão de estender ----------
        page.evaluate("DB.tx(()=>{Auth.session.last_activity = Date.now() - (S().session_timeout_min*60000 - 60000);})")
        page.wait_for_timeout(31000)
        warn = page.query_selector('.toast.warn')
        log('aviso de sessão 2 min antes de expirar', warn is not None and 'expira' in page.evaluate("(document.querySelector('.toast.warn')||{innerText:''}).innerText"))
        btn = page.query_selector('.toast.warn button')
        log('botão "Continuar sessão" estende a sessão', btn is not None and page.evaluate("Auth.remaining()") is not None)
        if btn:
            rem0 = page.evaluate("Auth.remaining()"); btn.click(); page.wait_for_timeout(300)
            rem1 = page.evaluate("Auth.remaining()")
            log('sessão estendida ao clicar', rem1 > rem0 and rem1 > 1500000, f'{rem0} → {rem1} ms restantes')

        # ---------- RNF-007: backup + trilha ----------
        page.evaluate("location.hash='#/admin?tab=backup'"); page.wait_for_timeout(300)
        with page.expect_download(timeout=10000) as dl3: page.click('#exp')
        bp = SHOTS / 'backup.json'; dl3.value.save_as(str(bp)); bj = json.load(open(bp, encoding='utf-8'))
        log('RNF-007 backup exportado (JSON completo com arquivos)', bj.get('app') == 'SGQ-Moderat' and len(bj['state']['users']) == 7 and len(bj['state']['audit_logs']) > 50, f"{os.path.getsize(bp) // 1024} KB · {len(bj['state']['audit_logs'])} eventos · {len(bj.get('files', {}))} arquivos")
        acts = page.evaluate("[...new Set(DB.state.audit_logs.map(l=>l.action))].sort()")
        log('RF-047 trilha cobre esign/esign.failed/denied/export/activate/ai_call/ingest.reprocess', all(a in acts for a in ['esign', 'esign.failed', 'access.denied', 'export', 'activate', 'ai_call', 'ingest.reprocess', 'status']), ', '.join(acts)[:230])
        acts2 = page.evaluate("(()=>{const a=DB.state.audit_logs.find(l=>l.action==='ai_call');return a?Object.keys(JSON.parse(a.after_json||'{}')).join(','):'vazio'})()")
        log('5.8 auditoria de uso de IA registra provedor/modelo/hash/tokens', 'provider' in acts2 and 'model' in acts2 and 'hash' in acts2 and 'input_tokens' in acts2, acts2)
        nfuncs = page.evaluate("Object.getOwnPropertyNames(window).filter(k=>/^(delete|destroy|purge|erase)/i.test(k)&&typeof window[k]==='function').length")
        nobs = page.evaluate("DB.state.document_versions.filter(v=>v.status==='obsolete').length")
        log('RN-003 nenhuma função de exclusão física; revisões antigas preservadas', nfuncs == 0 and nobs >= 1, f'{nfuncs} funções globais de exclusão, {nobs} revisão(ões) obsoleta(s) preservada(s)')
        # ---------- RN-004: ocorrências de rotina guardam POP de origem ----------
        ex = page.evaluate("(()=>{const e=DB.state.routine_executions.find(e=>e.status==='pending'); const r=by(DB.state.routines,e.routine_id); const p=popOfRoutine(r); return {hasPop:!!p, pop:p?p.doc.code:null, sv:e.source_version_id===r.source_version_id}})()")
        log('RN-004 ocorrência vinculada à rotina e ao POP de origem', ex['hasPop'] and ex['sv'], json.dumps(ex))
        real_errors = [e for e in errors if 'favicon' not in e and 'Failed to load resource' not in e and 'ERR_BLOCKED' not in e and 'net::ERR' not in e]
        log('sem erros de console (fluxos)', len(real_errors) == 0, '\n'.join(real_errors[:6]))
        open(SHOTS / 'console_errors_flows.json', 'w').write(json.dumps(errors, ensure_ascii=False, indent=1))
        browser.close()
    fails = [r for r in results if not r[1]]
    print(f'\n==== {len(results) - len(fails)} PASS / {len(fails)} FAIL ====')
    for f in fails: print('FAIL:', f[0], '—', f[2])


if __name__ == '__main__':
    run()
