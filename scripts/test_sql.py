#!/usr/bin/env python3
"""Executa as migrations SQL num PostgreSQL real (pgserver temporário em /tmp) e testa RLS, trilha e append-only."""
import os, sys, pathlib, subprocess, re, shutil
import pgserver
from pgserver.postgres_server import POSTGRES_BIN_PATH
ROOT = pathlib.Path(__file__).resolve().parent.parent
MIG = ROOT / 'migrations'
os.makedirs('/tmp/render', exist_ok=True)
shutil.rmtree('/tmp/render/pgdata_mod', ignore_errors=True)  # sempre parte de um banco limpo
srv = pgserver.get_server('/tmp/render/pgdata_mod', cleanup_mode='stop')
URI = srv.get_uri()
PSQL = str(POSTGRES_BIN_PATH / 'psql')
results = []
def log(n, ok, d=''): results.append((n, bool(ok), d)); print(('PASS ' if ok else 'FAIL ') + n + (' — ' + str(d) if d else ''))
def psql(script, **vars):
    """Roda um script SQL via psql (ON_ERROR_STOP). Retorna (rc, out, err)."""
    cmd = [PSQL, URI, '-v', 'ON_ERROR_STOP=1', '-X', '-q', '-A', '-t']
    for k, v in vars.items(): cmd += ['-v', f'{k}={v}']
    r = subprocess.run(cmd, input=script.encode(), capture_output=True)
    return r.returncode, r.stdout.decode(), r.stderr.decode()
def q(sql, **vars):
    rc, out, err = psql(sql, **vars); return out.strip() if rc == 0 else None
def session(uid, body, commit=False):
    """Simula sessão 'authenticated' com JWT do usuário; retorna (ok, erro)."""
    script = f"""\\set ON_ERROR_STOP on
select set_config('request.jwt.claim.sub', '{uid}', false), set_config('request.jwt.claims', '{{"sub":"{uid}"}}', false);
set role authenticated;
begin;
{body}
{'commit' if commit else 'rollback'};
"""
    rc, out, err = psql(script); return rc == 0, (err.strip().splitlines()[-1] if err.strip() else '')
try:
    print(q('select version()')[:70])
    for f in ['001_schema.sql', '002_rls.sql']:
        rc, out, err = psql((MIG / f).read_text(encoding='utf-8')); log(f'executado {f}', rc == 0, err.strip().splitlines()[-1][:200] if rc else '')
    seed = (MIG / '003_seed.sql').read_text(encoding='utf-8')
    rc, out, err = psql(seed); log('executado 003_seed.sql', rc == 0, (err.strip().splitlines()[-1][:200] if rc else out.strip()))
    rc, out, err = psql(seed); log('003 reexecutável (idempotente)', rc == 0, (err.strip().splitlines()[-1][:200] if rc else out.strip()))
    rc, out, err = psql("select count(*) from users where professional_registry='CRBM3-23578'"); log('exatamente 1 administrador RT', out.strip()=='1', out.strip())
    n = q("select (select count(*) from roles)||'|'||(select count(*) from users where role_key='RT')||'|'||(select count(*) from equipment)||'|'||(select count(*) from settings)")
    log('seed: 6 perfis, 1 RT, 10 equipamentos, 1 settings', n == '6|1|10|1', n)
    nt = q("select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE'")
    log('tabelas criadas', int(nt) == 46, f'{nt} tabelas')
    log('RLS habilitado em todas as tabelas', q("select count(*) from pg_tables where schemaname='public' and rowsecurity") == nt)
    npol = int(q("select count(*) from pg_policies where schemaname='public'")); log('políticas RLS criadas', npol >= 100, f'{npol} políticas')
    ntrig = int(q("select count(*) from pg_trigger where not tgisinternal")); log('gatilhos (auditoria, append-only, guards)', ntrig >= 95, f'{ntrig} gatilhos')
    ids = {}
    for key in ['RT', 'DIRETORIA', 'GQ', 'LIDER', 'OPERADOR', 'AUDITOR']:
        ids[key] = q(f"insert into users (full_name, email, role_key) values ('Teste {key}', 'teste.{key.lower()}@x', '{key}') returning id")
    ids['RT'] = q("select id from users where professional_registry='CRBM3-23578'")
    log('app.has_perm do RT = VCEAX em ingestão', q(f"select app.has_perm('ingestao','A') from (select set_config('request.jwt.claim.sub','{ids['RT']}',false)) s") == 't')
    log('Diretoria sem Configurações (matriz)', q("select coalesce((select permissions->>'admin' from roles where key='DIRETORIA'),'vazio')") == 'vazio')
    ok, e = session(ids['RT'], "insert into documents (code, doc_type, title) values ('POP-010','POP','Procedimento de Manutenção');", commit=True); log('RT insere documento', ok, e)
    ok, e = session(ids['OPERADOR'], "insert into documents (code, doc_type, title) values ('POP-011','POP','X');"); log('OPERADOR não insere documento (RLS nega)', not ok and 'row-level security' in e.lower(), e)
    ok, e = session(ids['OPERADOR'], "insert into non_conformities (code, origin_type, description, severity) values ('NC-T1/2026','Produção','teste','Baixa');", commit=True); log('OPERADOR abre NC (C em nc_capa)', ok, e)
    ok, e = session(ids['GQ'], """insert into document_uploads (original_filename, mime_type, file_size_bytes, storage_path, sha256_hash) values ('a.docx','application/docx', 10, 's3://a', repeat('a',64));
insert into extraction_jobs (upload_id) select id from document_uploads returning id \\gset
insert into extraction_approvals (job_id, upload_id, approved_by) values (:'id', (select upload_id from extraction_jobs where id = :'id'), '%s');""" % ids['GQ']); log('GQ não ativa aprovação de ingestão (exige A do RT)', not ok and 'row-level security' in e.lower(), e)
    ok, e = session(ids['RT'], "delete from documents where code='POP-010';"); log('DELETE físico negado mesmo ao RT (RN-003)', not ok and ('Exclusão física' in e or 'permission denied' in e), e)
    ok, e = session(ids['RT'], "update audit_logs set reason='x';"); log('audit_logs append-only (UPDATE bloqueado ao RT)', not ok and ('append-only' in e or 'permission denied' in e), e)
    ok, e = session(ids['RT'], "update electronic_signatures set meaning='x';"); log('assinaturas append-only (UPDATE bloqueado)', not ok and ('append-only' in e or 'permission denied' in e), e)
    ok, e = session(ids['RT'], "update non_conformities set severity='Alta' where code='NC-T1/2026';", commit=True); log('RT edita NC (E)', ok, e)
    ok, e = session(ids['AUDITOR'], "update non_conformities set severity='Crítica' where code='NC-T1/2026';"); sev = q("select severity from non_conformities where code='NC-T1/2026'")
    log('Auditor externo não altera dados (RLS: 0 linhas afetadas)', ok and sev == 'Alta', f'severidade segue {sev} ({e})')
    ok, e = session(ids['RT'], "select count(*) from audit_logs;"); log('trilha visível ao RT', ok, e)
    n = q("select count(*) from audit_logs where entity_name in ('non_conformities','documents') and actor_role is not null")
    upd = q("select count(*) from audit_logs where action='update' and entity_name='non_conformities' and before_json is not null and after_json is not null and before_json->>'severity' = 'Baixa' and after_json->>'severity' = 'Alta'")
    log('gatilho de auditoria grava atos com ator, perfil, antes e depois (ALCOA+)', int(n) >= 3 and upd == '1', f'{n} eventos com ator; update com antes/depois: {upd}')
    # RN-002 / RN-011 em nível de banco
    rc, out, err = psql("begin; insert into documents (code, doc_type, title) values ('RQ-022','RQ','Limpeza') returning id \\gset\ninsert into document_versions (document_id, revision_code, status, issue_date) values (:'id','R01','active','2026-01-01');\ninsert into document_versions (document_id, revision_code, status, issue_date) values (:'id','R02','active','2026-02-01');\nrollback;")
    log('RN-002 uma revisão ativa por documento (índice único)', rc != 0 and 'unique' in err.lower(), err.strip().splitlines()[-1][:110] if rc else '')
    rc, out, err = psql("begin; insert into non_conformities (code, origin_type, description, severity) values ('NC-T2/2026','Interno','t','Baixa') returning id \\gset\ninsert into capas (code, nc_id, status) values ('CAPA-T1', :'id', 'closed');\nrollback;")
    log('CAPA fechada sem evidência de eficácia é recusada (RN-011)', rc != 0 and 'efficacy' in err.lower(), err.strip().splitlines()[-1][:110] if rc else '')
    rc, out, err = psql("begin; insert into roles values ('X','x','x','{}'); rollback;"); log('CHECK impede 7º perfil fora da matriz', rc != 0 and 'check' in err.lower(), err.strip().splitlines()[-1][:100] if rc else '')
    rc, out, err = psql("begin; insert into routine_executions (routine_id, due_date) values ('00000000-0000-0000-0000-000000000000','2026-01-01'); rollback;"); log('FK impede execução de rotina inexistente', rc != 0 and 'foreign key' in err.lower(), err.strip().splitlines()[-1][:100] if rc else '')
except Exception as ex:
    import traceback; traceback.print_exc(); log('execução das migrations', False, str(ex)[:200])
fails = [r for r in results if not r[1]]
print(f'\n==== {len(results) - len(fails)} PASS / {len(fails)} FAIL ====')
srv.cleanup()
sys.exit(1 if fails else 0)
