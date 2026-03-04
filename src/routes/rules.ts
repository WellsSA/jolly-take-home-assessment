import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { getDb } from '../db/index';
import { CreateRuleSchema, UpdateRuleSchema } from '../types/index';
import type { RuleRow } from '../types/index';

const router = Router();

function rowToRule(row: RuleRow) {
  return {
    ...row,
    active: Boolean(row.active),
    condition: JSON.parse(row.condition),
  };
}

router.get('/', (req, res) => {
  const db = getDb();
  const { active } = req.query;

  let query = 'SELECT * FROM rules';
  const params: unknown[] = [];

  if (active !== undefined) {
    query += ' WHERE active = ?';
    params.push(active === 'true' ? 1 : 0);
  }

  query += ' ORDER BY created_at DESC';

  const rows = db.prepare(query).all(...params) as RuleRow[];
  res.json(rows.map(rowToRule));
});

router.get('/:id', (req, res) => {
  const db = getDb();
  const row = db.prepare('SELECT * FROM rules WHERE id = ?').get(req.params.id) as
    | RuleRow
    | undefined;

  if (!row) {
    res.status(404).json({ error: 'Rule not found' });
    return;
  }
  res.json(rowToRule(row));
});

router.post('/', (req, res) => {
  const parsed = CreateRuleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ error: 'Validation failed', details: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const now = new Date().toISOString();
  const id = uuidv4();

  getDb()
    .prepare(
      `INSERT INTO rules (id, name, description, event_type, condition, points, active, created_at, updated_at)
       VALUES (@id, @name, @description, @event_type, @condition, @points, @active, @created_at, @updated_at)`,
    )
    .run({
      id,
      name: data.name,
      description: data.description ?? null,
      event_type: data.event_type,
      condition: JSON.stringify(data.condition),
      points: data.points,
      active: data.active ? 1 : 0,
      created_at: now,
      updated_at: now,
    });

  const created = getDb().prepare('SELECT * FROM rules WHERE id = ?').get(id) as RuleRow;
  res.status(201).json(rowToRule(created));
});

router.put('/:id', (req, res) => {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM rules WHERE id = ?').get(req.params.id) as
    | RuleRow
    | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Rule not found' });
    return;
  }

  const parsed = UpdateRuleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ error: 'Validation failed', details: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE rules SET
      name        = COALESCE(@name,        name),
      description = COALESCE(@description, description),
      event_type  = COALESCE(@event_type,  event_type),
      condition   = COALESCE(@condition,   condition),
      points      = COALESCE(@points,      points),
      active      = COALESCE(@active,      active),
      updated_at  = @updated_at
     WHERE id = @id`,
  ).run({
    id: req.params.id,
    name: data.name ?? null,
    description: data.description ?? null,
    event_type: data.event_type ?? null,
    condition: data.condition ? JSON.stringify(data.condition) : null,
    points: data.points ?? null,
    active: data.active !== undefined ? (data.active ? 1 : 0) : null,
    updated_at: now,
  });

  const updated = db.prepare('SELECT * FROM rules WHERE id = ?').get(req.params.id) as RuleRow;
  res.json(rowToRule(updated));
});

router.delete('/:id', (req, res) => {
  const db = getDb();
  const existing = db.prepare('SELECT id FROM rules WHERE id = ?').get(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Rule not found' });
    return;
  }

  db.prepare('DELETE FROM rules WHERE id = ?').run(req.params.id);
  res.status(204).send();
});

export default router;
