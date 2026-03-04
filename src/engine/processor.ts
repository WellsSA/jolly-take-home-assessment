import { v4 as uuidv4 } from 'uuid';
import { getDb } from '../db/index';
import { evaluate } from './evaluator';
import type {
  IngestEventInput,
  RuleRow,
  Condition,
  GrantResult,
  BatchResult,
} from '../types/index';

export async function processEvents(rawEvents: IngestEventInput[]): Promise<BatchResult> {
  const db = getDb();

  const rulesByType = streamRulesGrouped();

  const upsertEvent = db.prepare(`
    INSERT OR IGNORE INTO events (id, employee_id, type, timestamp, metadata)
    VALUES (@id, @employee_id, @type, @timestamp, @metadata)
  `);

  const upsertEvents = db.transaction((events: IngestEventInput[]) => {
    for (const e of events) {
      upsertEvent.run({
        id: e.id,
        employee_id: e.employee_id,
        type: e.type,
        timestamp: e.timestamp,
        metadata: JSON.stringify(e.metadata ?? {}),
      });
    }
  });

  upsertEvents(rawEvents);

  const grantResults = await Promise.all(
    rawEvents.map(event => evaluateEvent(event, rulesByType)),
  );

  const allGrants = grantResults.flat();

  const { inserted, duplicates, pointsAwarded } = applyGrants(allGrants);

  return {
    processed: rawEvents.length,
    grants_created: inserted,
    grants_skipped: allGrants.filter(g => g.skipped).length,
    grants_duplicate: duplicates,
    total_points_awarded: pointsAwarded,
  };
}

function streamRulesGrouped(): Map<string, Array<RuleRow & { conditionParsed: Condition }>> {
  const db = getDb();
  const stmt = db.prepare('SELECT * FROM rules WHERE active = 1');
  const map = new Map<string, Array<RuleRow & { conditionParsed: Condition }>>();

  for (const row of stmt.iterate() as IterableIterator<RuleRow>) {
    let conditionParsed: Condition;
    try {
      conditionParsed = JSON.parse(row.condition) as Condition;
    } catch {
      console.warn(`[processor] Rule ${row.id} has invalid condition JSON, skipping.`);
      continue;
    }

    const enriched = { ...row, conditionParsed };
    const bucket = map.get(row.event_type) ?? [];
    bucket.push(enriched);
    map.set(row.event_type, bucket);
  }

  return map;
}

async function evaluateEvent(
  event: IngestEventInput,
  rulesByType: Map<string, Array<RuleRow & { conditionParsed: Condition }>>,
): Promise<GrantResult[]> {
  const rules = rulesByType.get(event.type) ?? [];
  const metadata = event.metadata ?? {};

  const results = await Promise.all(
    rules.map(async rule => {
      const matches = await evaluate(rule.conditionParsed, { type: event.type, metadata });
      return {
        event_id: event.id,
        rule_id: rule.id,
        employee_id: event.employee_id,
        points: rule.points,
        skipped: !matches,
      } satisfies GrantResult;
    }),
  );

  return results;
}

interface ApplyResult {
  inserted: number;
  duplicates: number;
  pointsAwarded: number;
}

function applyGrants(grants: GrantResult[]): ApplyResult {
  const db = getDb();

  const insertGrant = db.prepare(`
    INSERT OR IGNORE INTO reward_grants (id, rule_id, employee_id, event_id, points, created_at)
    VALUES (@id, @rule_id, @employee_id, @event_id, @points, @created_at)
  `);

  const updateBalance = db.prepare(`
    UPDATE employees SET point_balance = point_balance + @points WHERE id = @id
  `);

  let inserted = 0;
  let duplicates = 0;
  let pointsAwarded = 0;

  const apply = db.transaction((pendingGrants: GrantResult[]) => {
    for (const g of pendingGrants) {
      if (g.skipped) continue;

      const info = insertGrant.run({
        id: uuidv4(),
        rule_id: g.rule_id,
        employee_id: g.employee_id,
        event_id: g.event_id,
        points: g.points,
        created_at: new Date().toISOString(),
      });

      if (info.changes > 0) {
        updateBalance.run({ points: g.points, id: g.employee_id });
        inserted++;
        pointsAwarded += g.points;
      } else {
        duplicates++;
      }
    }
  });

  apply(grants);
  return { inserted, duplicates, pointsAwarded };
}
