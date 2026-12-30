-- Funções públicas (SECURITY DEFINER) para leitura e validação de equipamentos via QR Code.
-- Mantém a tabela public.app_state protegida por RLS (sem acesso anônimo direto).

create or replace function public.get_equipment_by_qr(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_data jsonb;
  v_eq jsonb;
  v_eq_id text;
  v_plans jsonb;
  v_logs jsonb;
begin
  select data into v_data from public.app_state where workspace = 'moderat' limit 1;
  if v_data is null then
    return null;
  end if;

  select e into v_eq
  from jsonb_array_elements(coalesce(v_data->'equipment', '[]'::jsonb)) e
  where e->>'qr_token' = p_token
  limit 1;

  if v_eq is null then
    return null;
  end if;

  v_eq_id := v_eq->>'id';

  select coalesce(jsonb_agg(p), '[]'::jsonb) into v_plans
  from jsonb_array_elements(coalesce(v_data->'equipment_maintenance_plans', '[]'::jsonb)) p
  where p->>'equipment_id' = v_eq_id
    and coalesce((p->>'is_applicable')::boolean, true) = true;

  select coalesce(jsonb_agg(sub.l), '[]'::jsonb) into v_logs
  from (
    select jsonb_build_object(
      'executed_date', l->>'executed_date',
      'maintenance_type', l->>'maintenance_type',
      'result_status', l->>'result_status',
      'measured_value', l->'measured_value',
      'operator_name', coalesce(l->>'operator_name', ''),
      'via_qr', coalesce((l->>'via_qr')::boolean, false)
    ) as l
    from jsonb_array_elements(coalesce(v_data->'equipment_maintenance_logs', '[]'::jsonb)) l
    where l->>'equipment_id' = v_eq_id
    order by coalesce(l->>'executed_date', '') desc, coalesce(l->>'created_at', '') desc
    limit 5
  ) sub;

  return jsonb_build_object(
    'equipment', jsonb_build_object(
      'id', v_eq->>'id',
      'tag_code', v_eq->>'tag_code',
      'name', v_eq->>'name',
      'category', v_eq->>'category',
      'department', v_eq->>'department',
      'status', v_eq->>'status',
      'critical_params_json', coalesce(v_eq->'critical_params_json', '{}'::jsonb),
      'qr_token', v_eq->>'qr_token'
    ),
    'plans', v_plans,
    'logs', v_logs
  );
end;
$$;

create or replace function public.submit_equipment_qr_log(
  p_token text,
  p_maintenance_type text,
  p_operator_name text,
  p_result_status text default 'Conforme',
  p_measured_value numeric default null,
  p_os_number text default '',
  p_notes text default '',
  p_executed_date text default null,
  p_executed_time text default '10:00:00'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_data jsonb;
  v_eq jsonb;
  v_eq_id text;
  v_tag text;
  v_plans jsonb;
  v_new_plans jsonb := '[]'::jsonb;
  v_plan jsonb;
  v_target_plan_id text;
  v_target_interval int;
  v_target_last text;
  v_found_plan boolean := false;
  v_date text;
  v_next_due text := null;
  v_now text;
  v_log_id text;
  v_log jsonb;
  v_audit jsonb;
  v_os text;
  v_year text;
  v_max_os int := 0;
  v_num int;
begin
  if coalesce(trim(p_operator_name), '') = '' then
    return jsonb_build_object('ok', false, 'error', 'Informe seu nome completo.');
  end if;

  select data into v_data from public.app_state where workspace = 'moderat' for update;
  if v_data is null then
    return jsonb_build_object('ok', false, 'error', 'Workspace não encontrado.');
  end if;

  select e into v_eq
  from jsonb_array_elements(coalesce(v_data->'equipment', '[]'::jsonb)) e
  where e->>'qr_token' = p_token
  limit 1;

  if v_eq is null then
    return jsonb_build_object('ok', false, 'error', 'Equipamento não encontrado para este QR Code.');
  end if;

  v_eq_id := v_eq->>'id';
  v_tag := coalesce(v_eq->>'tag_code', '');
  v_date := coalesce(nullif(trim(p_executed_date), ''), to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM-DD'));
  v_now := to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_plans := coalesce(v_data->'equipment_maintenance_plans', '[]'::jsonb);

  for v_plan in select value from jsonb_array_elements(v_plans) loop
    if v_plan->>'equipment_id' = v_eq_id and v_plan->>'maintenance_type' = p_maintenance_type then
      v_found_plan := true;
      v_target_plan_id := v_plan->>'id';
      v_target_interval := nullif(v_plan->>'interval_days', '')::int;
      -- v2.6.5: se o plano conhecido ficou sem intervalo (cadastro manual antigo), aplica a
      -- periodicidade padrão antes de calcular a próxima data (limpeza diária=1, semanal=7,
      -- óleo anual=365, preventiva=180, calibração=365, verificação térmica=30).
      if (v_target_interval is null or v_target_interval <= 0) then
        v_target_interval := case p_maintenance_type
          when 'cleaning_daily' then 1
          when 'cleaning_weekly' then 7
          when 'oil_change_yearly' then 365
          when 'preventive' then 180
          when 'calibration' then 365
          when 'thermal_check' then 30
          else null
        end;
        if v_target_interval is not null then
          v_plan := jsonb_set(v_plan, '{interval_days}', to_jsonb(v_target_interval));
        end if;
      end if;
      v_target_last := v_plan->>'last_done_at';
      if v_target_last is null or v_target_last < v_date then
        v_plan := jsonb_set(v_plan, '{last_done_at}', to_jsonb(v_date));
        if v_target_interval is not null and v_target_interval > 0 then
          v_next_due := to_char((v_date::date + v_target_interval), 'YYYY-MM-DD');
          v_plan := jsonb_set(v_plan, '{next_due_at}', to_jsonb(v_next_due));
        end if;
      else
        if v_target_interval is not null and v_target_interval > 0 and (v_plan->>'next_due_at' is null or v_plan->>'next_due_at' = '') then
          v_next_due := to_char((coalesce(v_target_last, v_date)::date + v_target_interval), 'YYYY-MM-DD');
          v_plan := jsonb_set(v_plan, '{next_due_at}', to_jsonb(v_next_due));
        else
          v_next_due := v_plan->>'next_due_at';
        end if;
      end if;
    end if;
    v_new_plans := v_new_plans || jsonb_build_array(v_plan);
  end loop;

  if not v_found_plan and p_maintenance_type = 'corrective' then
    v_target_plan_id := gen_random_uuid()::text;
    v_plan := jsonb_build_object(
      'id', v_target_plan_id,
      'equipment_id', v_eq_id,
      'maintenance_type', 'corrective',
      'interval_days', null,
      'is_applicable', true,
      'acceptable_range_json', null,
      'last_done_at', v_date,
      'next_due_at', null,
      'source_version_id', null,
      'created_at', v_now
    );
    v_new_plans := v_new_plans || jsonb_build_array(v_plan);
    v_found_plan := true;
  end if;

  if not v_found_plan then
    return jsonb_build_object('ok', false, 'error', 'Tipo de manutenção não configurado para este equipamento.');
  end if;

  v_os := coalesce(trim(p_os_number), '');
  if v_os = '' and p_maintenance_type in ('preventive', 'corrective') then
    v_year := left(v_date, 4);
    select coalesce(max(substring(l->>'os_number' from ('^OS-' || v_year || '-([0-9]+)$'))::int), 0)
    into v_max_os
    from jsonb_array_elements(coalesce(v_data->'equipment_maintenance_logs', '[]'::jsonb)) l
    where (l->>'os_number') ~ ('^OS-' || v_year || '-[0-9]+$');
    v_os := 'OS-' || v_year || '-' || lpad((v_max_os + 1)::text, 4, '0');
  end if;

  v_log_id := gen_random_uuid()::text;
  v_log := jsonb_build_object(
    'id', v_log_id,
    'equipment_id', v_eq_id,
    'plan_id', v_target_plan_id,
    'maintenance_type', p_maintenance_type,
    'executed_at', v_date || 'T' || coalesce(nullif(trim(p_executed_time), ''), '10:00:00') || '-03:00',
    'executed_date', v_date,
    'executed_by', null,
    'operator_name', trim(p_operator_name),
    'via_qr', true,
    'result_status', coalesce(nullif(trim(p_result_status), ''), 'Conforme'),
    'measured_value', p_measured_value,
    'os_number', v_os,
    'certificate_path', null,
    'notes', coalesce(trim(p_notes), ''),
    'signature_id', null,
    'routine_execution_id', null,
    'form_submission_id', null,
    'created_at', v_now
  );

  v_audit := jsonb_build_object(
    'id', gen_random_uuid()::text,
    'action', 'create',
    'entity_name', 'equipment_maintenance_logs',
    'entity_id', v_log_id,
    'actor_name', trim(p_operator_name) || ' (QR)',
    'sp_time', v_now,
    'summary', 'Validação via QR: ' || p_maintenance_type || ' — ' || v_tag
  );

  v_data := jsonb_set(v_data, '{equipment_maintenance_plans}', v_new_plans);
  v_data := jsonb_set(v_data, '{equipment_maintenance_logs}', coalesce(v_data->'equipment_maintenance_logs', '[]'::jsonb) || jsonb_build_array(v_log));
  v_data := jsonb_set(v_data, '{audit_logs}', coalesce(v_data->'audit_logs', '[]'::jsonb) || jsonb_build_array(v_audit));

  update public.app_state
  set data = v_data,
      updated_at = now(),
      updated_by = 'qr:' || left(trim(p_operator_name), 60)
  where workspace = 'moderat';

  return jsonb_build_object('ok', true, 'log_id', v_log_id, 'os_number', v_os, 'next_due_at', v_next_due);
end;
$$;

revoke all on function public.get_equipment_by_qr(text) from public;
revoke all on function public.submit_equipment_qr_log(text, text, text, text, numeric, text, text, text, text) from public;
grant execute on function public.get_equipment_by_qr(text) to anon, authenticated;
grant execute on function public.submit_equipment_qr_log(text, text, text, text, numeric, text, text, text, text) to anon, authenticated;
