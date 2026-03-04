import { Router } from 'express';
import { getDb } from '../db/index';
import { IngestBatchSchema } from '../types/index';
import { processEvents } from '../engine/processor';

const router = Router();

router.post('/ingest', async (req, res) => {
  const parsed = IngestBatchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ error: 'Validation failed', details: parsed.error.flatten() });
    return;
  }

  try {
    const result = await processEvents(parsed.data.events);
    res.status(200).json(result);
  } catch (err) {
    console.error('[events/ingest]', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/', (req, res) => {
  const db = getDb();
  const { employee_id, type, limit = '50' } = req.query as Record<string, string>;

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (employee_id) {
    conditions.push('employee_id = ?');
    params.push(employee_id);
  }
  if (type) {
    conditions.push('type = ?');
    params.push(type);
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM events ${where} ORDER BY timestamp DESC LIMIT ?`)
    .all(...params, Math.min(Number(limit), 500));

  res.json(
    (rows as { metadata: string }[]).map(r => ({ ...r, metadata: JSON.parse(r.metadata) })),
  );
});

export default router;
