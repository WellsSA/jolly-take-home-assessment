import { z } from 'zod';

export const OperatorSchema = z.enum(['==', '!=', '>', '<', '>=', '<=', 'in', 'exists', 'llm_judge']);
export type Operator = z.infer<typeof OperatorSchema>;

export type LeafCondition = {
  field: string;
  op: Operator;
  value?: unknown;
};

export type Condition =
  | LeafCondition
  | { and: Condition[] }
  | { or: Condition[] }
  | { not: Condition };

export const ConditionSchema: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z.object({
      field: z.string().min(1),
      op: OperatorSchema,
      value: z.unknown(),
    }),
    z.object({ and: z.array(ConditionSchema).min(1) }),
    z.object({ or: z.array(ConditionSchema).min(1) }),
    z.object({ not: ConditionSchema }),
  ]),
);

export interface Employee {
  id: string;
  name: string;
  point_balance: number;
  onboarded: boolean;
}

export interface Rule {
  id: string;
  name: string;
  description: string | null;
  event_type: string;
  condition: Condition;
  points: number;
  active: boolean;
  created_at: string;
  updated_at: string;
}

/** Raw DB row — condition + active stored as primitives */
export interface RuleRow {
  id: string;
  name: string;
  description: string | null;
  event_type: string;
  condition: string;
  points: number;
  active: number;
  created_at: string;
  updated_at: string;
}

export interface Event {
  id: string;
  employee_id: string;
  type: string;
  timestamp: string;
  metadata: Record<string, unknown>;
}

export interface EventRow {
  id: string;
  employee_id: string;
  type: string;
  timestamp: string;
  metadata: string;
}

export interface RewardGrant {
  id: string;
  rule_id: string;
  employee_id: string;
  event_id: string;
  points: number;
  created_at: string;
}

export const CreateRuleSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  event_type: z.string().min(1),
  condition: ConditionSchema,
  points: z.number().int().positive(),
  active: z.boolean().optional().default(true),
});
export type CreateRuleInput = z.infer<typeof CreateRuleSchema>;

export const UpdateRuleSchema = CreateRuleSchema.partial();
export type UpdateRuleInput = z.infer<typeof UpdateRuleSchema>;

export const IngestEventSchema = z.object({
  id: z.string().uuid(),
  employee_id: z.string().uuid(),
  type: z.string().min(1),
  timestamp: z.string().datetime(),
  metadata: z.record(z.unknown()).optional().default({}),
});
export type IngestEventInput = z.infer<typeof IngestEventSchema>;

export const IngestBatchSchema = z.object({
  events: z.array(IngestEventSchema).min(1),
});
export type IngestBatchInput = z.infer<typeof IngestBatchSchema>;

export interface GrantResult {
  event_id: string;
  rule_id: string;
  employee_id: string;
  points: number;
  skipped: boolean;
}

export interface BatchResult {
  processed: number;
  grants_created: number;
  grants_skipped: number;
  grants_duplicate: number;
  total_points_awarded: number;
}
