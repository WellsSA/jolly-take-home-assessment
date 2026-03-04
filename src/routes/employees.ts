import { Router } from 'express';
import { getDb } from '../db/index';
import type { Employee, EventRow, RewardGrant } from '../types/index';

const router = Router();

router.get('/', (_req, res) => {
  const db = getDb();
  const employees = db.prepare('SELECT * FROM employees ORDER BY name ASC').all() as Employee[];
  res.json(
    employees.map(e => ({
      ...e,
      onboarded: Boolean(e.onboarded),
    })),
  );
});

router.get('/:id', (req, res) => {
  const db = getDb();
  const employee = db
    .prepare('SELECT * FROM employees WHERE id = ?')
    .get(req.params.id) as Employee | undefined;

  if (!employee) {
    res.status(404).json({ error: 'Employee not found' });
    return;
  }

  const grants = db
    .prepare(
      `SELECT rg.*, r.name as rule_name
       FROM reward_grants rg
       JOIN rules r ON rg.rule_id = r.id
       WHERE rg.employee_id = ?
       ORDER BY rg.created_at DESC
       LIMIT 50`,
    )
    .all(req.params.id) as (RewardGrant & { rule_name: string })[];

  const events = db
    .prepare(
      'SELECT * FROM events WHERE employee_id = ? ORDER BY timestamp DESC LIMIT 20',
    )
    .all(req.params.id) as EventRow[];

  res.json({
    ...employee,
    onboarded: Boolean(employee.onboarded),
    recent_grants: grants,
    recent_events: events.map(e => ({ ...e, metadata: JSON.parse(e.metadata) })),
  });
});

export default router;
