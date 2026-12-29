/* ============================================================================
 * SGQ MODERAT — Contrato Zod da extração estruturada (ingestão de POP/MAN/RQ)
 * Espelho TypeScript de schemas/ingestion.schema.json (JSON Schema 2020-12).
 * Uso no backend/adapter:
 *   import { IngestionOutput } from './schemas/ingestion.zod';
 *   const parsed = IngestionOutput.safeParse(json);
 *   if (!parsed.success) throw new AppError('Resposta fora do contrato: ' + parsed.error.issues.map(i => i.path.join('.') + ' ' + i.message).join('; '), 422);
 * Regra de ouro: o contrato NÃO possui campo para prazo legal/norma inventada —
 * `exact_rule` e `regulatory_deadline_rule` só carregam texto literal do documento.
 * ========================================================================== */
import { z } from 'zod';

const Confidence = z.number().min(0).max(1);
const DocCode = z.string().regex(/^(MAN|POP|RQ)-[0-9]{3}$/, 'código no formato POP-010 / RQ-022 / MAN-001');
const Revision = z.string().regex(/^R[0-9]{2}$/, 'revisão no formato R01');

export const SourceAnchor = z.object({
  page: z.number().int().optional(),
  block_id: z.string(),
  section: z.string().optional(),
  excerpt: z.string().min(1)
});

export const FREQUENCY_TYPES = ['daily_business', 'daily', 'weekly', 'biweekly', 'monthly', 'bimonthly', 'quarterly', 'semiannual', 'yearly', 'interval_days'] as const;
export const FIELD_TYPES = ['text', 'longtext', 'number', 'date', 'time', 'boolean', 'single_select', 'multi_select', 'checklist', 'table', 'photo', 'signature'] as const;
export const RELATION_TYPES = ['requires_record', 'related_procedure', 'references_manual'] as const;

const IsoDate = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/, 'AAAA-MM-DD').nullable().optional();

export const DocumentMetadata = z.object({
  code: DocCode,
  doc_type: z.enum(['MAN', 'POP', 'RQ']),
  title: z.string().min(2).max(200),
  revision: Revision,
  issue_date: IsoDate,
  expiry_date: IsoDate,
  applicable_areas: z.array(z.string()).optional(),
  responsible_roles: z.array(z.string()).optional(),
  revision_history: z.array(z.object({ revision: z.string(), description: z.string(), date: z.string() })).optional(),
  confidence: Confidence,
  source_anchor: SourceAnchor
});

export const Routine = z.object({
  title: z.string().min(1),
  frequency_type: z.enum(FREQUENCY_TYPES),
  interval_days: z.number().int().min(1),
  responsible_role: z.string().optional(),
  target_department: z.string().optional(),
  related_rq_codes: z.array(z.string()).optional(),
  exact_rule: z.string().min(5),
  start_at: z.string().nullable().optional(),
  confidence: Confidence,
  source_anchor: SourceAnchor
});

export const EventTrigger = z.object({
  trigger_event: z.string().min(1),
  mandatory_action: z.string().min(1),
  regulatory_deadline_rule: z.string().nullable().optional(),
  responsible_role: z.string().optional(),
  related_rq_codes: z.array(z.string()).optional(),
  confidence: Confidence,
  source_anchor: SourceAnchor
});

export const FormField = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  type: z.enum(FIELD_TYPES),
  required: z.boolean().optional(),
  unit: z.string().nullable().optional(),
  min: z.number().nullable().optional(),
  max: z.number().nullable().optional(),
  options: z.array(z.string()).optional()
});

export const FormTemplate = z.object({
  name: z.string().min(1),
  print_orientation: z.enum(['portrait', 'landscape']),
  rows_per_page: z.number().int().nullable().optional(),
  quick_mobile_mode: z.enum(['none', 'batch_grid', 'single_tap']),
  grid: z.object({ legend: z.array(z.string()).optional(), days: z.number().int(), description: z.string().optional() }).nullable().optional(),
  fields: z.array(FormField),
  confidence: Confidence,
  source_anchor: SourceAnchor
}).nullable();

export const EquipmentPlan = z.object({
  equipment_scope: z.string().min(1),
  equipment_tags: z.array(z.string()).optional(),
  maintenance_type: z.string().min(1),
  interval_days: z.number().int().min(1).nullable().optional(),
  acceptable_range: z.object({ min: z.number(), max: z.number(), unit: z.string().optional() }).nullable().optional(),
  confidence: Confidence,
  source_anchor: SourceAnchor
});

export const CrossReference = z.object({
  target_code: DocCode,
  relation: z.enum(RELATION_TYPES),
  confidence: Confidence
});

export const TrainingTarget = z.object({
  role_or_area: z.string().min(1),
  reason: z.string().min(1),
  confidence: Confidence
});

export const Kpi = z.object({
  name: z.string().min(1),
  target_value: z.number().nullable().optional(),
  unit: z.string().nullable().optional(),
  measure_rule: z.string().optional(),
  frequency: z.string().nullable().optional(),
  source_rq_codes: z.array(z.string()).optional(),
  confidence: Confidence,
  source_anchor: SourceAnchor
});

/** Saída completa esperada do provedor de IA (ou do motor local de regras). */
export const IngestionOutput = z
  .object({
    document_metadata: DocumentMetadata,
    routines: z.array(Routine),
    event_triggers: z.array(EventTrigger),
    form_template: FormTemplate,
    equipment_plans: z.array(EquipmentPlan),
    cross_references: z.array(CrossReference),
    training_targets: z.array(TrainingTarget),
    kpis: z.array(Kpi)
  })
  .strict(); // additionalProperties: false no nível raiz

export type IngestionOutputT = z.infer<typeof IngestionOutput>;
