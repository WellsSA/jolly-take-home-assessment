import Database from 'better-sqlite3';
import { describe, it, beforeEach, assert } from 'poku';
import { v4 as uuidv4 } from 'uuid';
import { setDb, getDb } from '../src/db/index';
import { processEvents } from '../src/engine/processor';
import { evaluate } from '../src/engine/evaluator';
import { setJudge } from '../src/engine/llm-judge';
import type { Condition } from '../src/types/index';

beforeEach(() => {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  setDb(db);
});

function createEmployee(id = uuidv4(), pointBalance = 0) {
  getDb()
    .prepare('INSERT INTO employees (id, name, point_balance, onboarded) VALUES (?, ?, ?, ?)')
    .run(id, 'Test Employee', pointBalance, 0);
  return id;
}

function createRule(overrides: {
  event_type?: string;
  condition?: Condition;
  points?: number;
  active?: number;
}) {
  const id = uuidv4();
  const now = new Date().toISOString();
  const condition: Condition = overrides.condition ?? {
    field: 'metadata.correct_method',
    op: '==',
    value: true,
  };
  getDb()
    .prepare(
      `INSERT INTO rules (id, name, description, event_type, condition, points, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      'Test Rule',
      null,
      overrides.event_type ?? 'clock_in',
      JSON.stringify(condition),
      overrides.points ?? 10,
      overrides.active ?? 1,
      now,
      now,
    );
  return id;
}

function makeEvent(employeeId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: uuidv4(),
    employee_id: employeeId,
    type: (overrides.type as string) ?? 'clock_in',
    timestamp: new Date().toISOString(),
    metadata: (overrides.metadata as Record<string, unknown>) ?? { correct_method: true },
  };
}

function getBalance(employeeId: string): number {
  const row = getDb()
    .prepare('SELECT point_balance FROM employees WHERE id = ?')
    .get(employeeId) as { point_balance: number };
  return row.point_balance;
}

function getGrantCount(employeeId: string): number {
  const row = getDb()
    .prepare('SELECT COUNT(*) as cnt FROM reward_grants WHERE employee_id = ?')
    .get(employeeId) as { cnt: number };
  return row.cnt;
}

describe('evaluate() — condition evaluator', () => {
  const event = { type: 'clock_in', metadata: { correct_method: true, on_time: true, score: 5 } };

  it('leaf == true matches', async () => {
    const cond: Condition = { field: 'metadata.correct_method', op: '==', value: true };
    assert.strictEqual(await evaluate(cond, event), true, 'leaf == true matches');
  });

  it('leaf == false does not match', async () => {
    const cond: Condition = { field: 'metadata.correct_method', op: '==', value: false };
    assert.strictEqual(await evaluate(cond, event), false, 'leaf == false does not match');
  });

  it('leaf != matches when values differ', async () => {
    const cond: Condition = { field: 'metadata.correct_method', op: '!=', value: false };
    assert.strictEqual(await evaluate(cond, event), true, 'leaf != matches when values differ');
  });

  it('leaf > matches numeric comparison', async () => {
    const cond: Condition = { field: 'metadata.score', op: '>', value: 3 };
    assert.strictEqual(await evaluate(cond, event), true, 'leaf > matches numeric comparison');
  });

  it('leaf > does not match when value is not greater', async () => {
    const cond: Condition = { field: 'metadata.score', op: '>', value: 10 };
    assert.strictEqual(await evaluate(cond, event), false, 'leaf > does not match');
  });

  it('leaf in matches when value is in array', async () => {
    const cond: Condition = { field: 'type', op: 'in', value: ['clock_in', 'clock_out'] };
    assert.strictEqual(await evaluate(cond, event), true, 'leaf in matches');
  });

  it('leaf exists matches when field is present', async () => {
    const cond: Condition = { field: 'metadata.on_time', op: 'exists', value: null };
    assert.strictEqual(await evaluate(cond, event), true, 'leaf exists matches');
  });

  it('leaf exists does not match missing field', async () => {
    const cond: Condition = { field: 'metadata.missing_field', op: 'exists', value: null };
    assert.strictEqual(await evaluate(cond, event), false, 'leaf exists no match');
  });

  it('and: both conditions true → match', async () => {
    const cond: Condition = {
      and: [
        { field: 'metadata.correct_method', op: '==', value: true },
        { field: 'metadata.on_time', op: '==', value: true },
      ],
    };
    assert.strictEqual(await evaluate(cond, event), true, 'and: both true');
  });

  it('and: one condition false → no match', async () => {
    const cond: Condition = {
      and: [
        { field: 'metadata.correct_method', op: '==', value: true },
        { field: 'metadata.on_time', op: '==', value: false },
      ],
    };
    assert.strictEqual(await evaluate(cond, event), false, 'and: one false');
  });

  it('or: one condition true → match', async () => {
    const cond: Condition = {
      or: [
        { field: 'metadata.correct_method', op: '==', value: false },
        { field: 'metadata.on_time', op: '==', value: true },
      ],
    };
    assert.strictEqual(await evaluate(cond, event), true, 'or: one true');
  });

  it('not: inverts a true condition', async () => {
    const cond: Condition = {
      not: { field: 'metadata.correct_method', op: '==', value: true },
    };
    assert.strictEqual(await evaluate(cond, event), false, 'not: inverts');
  });

  it('llm_judge: delegates to injected judge function', async () => {
    setJudge(async (_prompt, text) => text.includes('helpful'));
    const noteEvent = { type: 'note_added', metadata: { note_text: 'this is helpful content' } };
    const cond: Condition = { field: 'metadata.note_text', op: 'llm_judge', value: 'Is this helpful?' };
    assert.strictEqual(await evaluate(cond, noteEvent), true, 'llm_judge: text contains "helpful"');

    const badEvent = { type: 'note_added', metadata: { note_text: 'nothing' } };
    assert.strictEqual(await evaluate(cond, badEvent), false, 'llm_judge: text lacks keyword');
  });
});

async function processorTests() {
  await describe('processEvents() — reward processor', async () => {
    await it('happy path: matching event awards points and creates a grant', async () => {
      const employeeId = createEmployee();
      createRule({ event_type: 'clock_in', points: 10 });
      const result = await processEvents([makeEvent(employeeId, { metadata: { correct_method: true } })]);
      assert.strictEqual(result.grants_created, 1, 'grants_created');
      assert.strictEqual(result.total_points_awarded, 10, 'total_points_awarded');
      assert.strictEqual(getBalance(employeeId), 10, 'point_balance');
      assert.strictEqual(getGrantCount(employeeId), 1, 'grant count');
    });

    await it('no-match: wrong metadata does not award points', async () => {
      const employeeId = createEmployee();
      createRule({
        event_type: 'clock_in',
        condition: { field: 'metadata.correct_method', op: '==', value: true },
        points: 10,
      });
      const result = await processEvents([makeEvent(employeeId, { metadata: { correct_method: false } })]);
      assert.strictEqual(result.grants_created, 0, 'grants_created');
      assert.strictEqual(getBalance(employeeId), 0, 'point_balance');
    });

    await it('idempotency: same event twice does not double-award', async () => {
      const employeeId = createEmployee();
      createRule({ event_type: 'clock_in', points: 10 });
      const event = makeEvent(employeeId, { metadata: { correct_method: true } });
      await processEvents([event]);
      const result2 = await processEvents([event]);
      assert.strictEqual(result2.grants_created, 0, 'grants_created on second run');
      assert.strictEqual(result2.grants_skipped, 0, 'grants_skipped');
      assert.strictEqual(result2.grants_duplicate, 1, 'grants_duplicate');
      assert.strictEqual(getBalance(employeeId), 10, 'point_balance unchanged');
      assert.strictEqual(getGrantCount(employeeId), 1, 'grant rows');
    });

    await it('compound and: both fields must be true', async () => {
      const employeeId = createEmployee();
      createRule({
        event_type: 'clock_in',
        condition: {
          and: [
            { field: 'metadata.correct_method', op: '==', value: true },
            { field: 'metadata.on_time', op: '==', value: true },
          ],
        },
        points: 20,
      });
      const partial = await processEvents([
        makeEvent(employeeId, { metadata: { correct_method: true, on_time: false } }),
      ]);
      assert.strictEqual(partial.grants_created, 0, 'partial match grants_created');
      assert.strictEqual(getBalance(employeeId), 0, 'balance after partial match');
      const full = await processEvents([
        makeEvent(employeeId, { metadata: { correct_method: true, on_time: true } }),
      ]);
      assert.strictEqual(full.grants_created, 1, 'full match grants_created');
      assert.strictEqual(getBalance(employeeId), 20, 'balance after full match');
    });

    await it('inactive rules are not evaluated', async () => {
      const employeeId = createEmployee();
      createRule({ event_type: 'clock_in', points: 10, active: 0 });
      const result = await processEvents([makeEvent(employeeId, { metadata: { correct_method: true } })]);
      assert.strictEqual(result.grants_created, 0, 'grants_created');
      assert.strictEqual(getBalance(employeeId), 0, 'point_balance');
    });

    await it('multiple rules for same event type all fire independently', async () => {
      const employeeId = createEmployee();
      createRule({ event_type: 'clock_in', points: 5 });
      createRule({
        event_type: 'clock_in',
        condition: { field: 'metadata.on_time', op: '==', value: true },
        points: 15,
      });
      const result = await processEvents([
        makeEvent(employeeId, { metadata: { correct_method: true, on_time: true } }),
      ]);
      assert.strictEqual(result.grants_created, 2, 'grants_created');
      assert.strictEqual(result.total_points_awarded, 20, 'total_points_awarded');
      assert.strictEqual(getBalance(employeeId), 20, 'point_balance');
    });

    await it('batch processes events for multiple employees in parallel', async () => {
      const emp1 = createEmployee();
      const emp2 = createEmployee();
      createRule({ event_type: 'clock_in', points: 10 });
      const result = await processEvents([
        makeEvent(emp1, { metadata: { correct_method: true } }),
        makeEvent(emp2, { metadata: { correct_method: true } }),
      ]);
      assert.strictEqual(result.processed, 2, 'processed');
      assert.strictEqual(result.grants_created, 2, 'grants_created');
      assert.strictEqual(getBalance(emp1), 10, 'emp1 balance');
      assert.strictEqual(getBalance(emp2), 10, 'emp2 balance');
    });

    await it('llm_judge rule: awards points when judge returns true', async () => {
      setJudge(async (_prompt, text) => text.length > 10);
      const employeeId = createEmployee();
      createRule({
        event_type: 'note_added',
        condition: { field: 'metadata.note_text', op: 'llm_judge', value: 'Is this note helpful?' },
        points: 25,
      });
      const result = await processEvents([
        makeEvent(employeeId, {
          type: 'note_added',
          metadata: { note_text: 'Patient was responsive and cooperative during the visit.' },
        }),
      ]);
      assert.strictEqual(result.grants_created, 1, 'llm_judge grants_created');
      assert.strictEqual(result.total_points_awarded, 25, 'llm_judge points');
      assert.strictEqual(getBalance(employeeId), 25, 'llm_judge balance');
    });

    await it('llm_judge rule: no award when judge returns false', async () => {
      setJudge(async (_prompt, text) => text.length > 100);
      const employeeId = createEmployee();
      createRule({
        event_type: 'note_added',
        condition: { field: 'metadata.note_text', op: 'llm_judge', value: 'Is this note helpful?' },
        points: 25,
      });
      const result = await processEvents([
        makeEvent(employeeId, {
          type: 'note_added',
          metadata: { note_text: 'ok' },
        }),
      ]);
      assert.strictEqual(result.grants_created, 0, 'llm_judge no grant for short note');
      assert.strictEqual(getBalance(employeeId), 0, 'llm_judge no points');
    });
  });
}

processorTests().catch(err => {
  console.error(err);
  process.exit(1);
});
