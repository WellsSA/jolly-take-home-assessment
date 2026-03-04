import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { v4 as uuidv4 } from 'uuid';
import Database from 'better-sqlite3';
import { getDb } from './index';

const DATA_PATH = process.env.DATA_PATH ?? path.resolve(process.cwd(), 'data.json');

interface RawProfile {
  id: string;
  name: string;
  pointBalance: number;
  onboarded: boolean;
}

interface RawVisit {
  id: string;
  profileId: string;
  clockInTime: string | null;
  clockOutTime: string | null;
  scheduledStartTime: string;
  scheduledEndTime: string;
  correctClockInMethod: boolean;
  documentation: string | null;
}

function isSeeded(db: Database.Database): boolean {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM employees').get() as { cnt: number };
  return row.cnt > 0;
}

function hasRules(db: Database.Database): boolean {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM rules').get() as { cnt: number };
  return row.cnt > 0;
}

export async function seedDatabase(): Promise<void> {
  const db = getDb();

  if (!isSeeded(db)) {
    console.log('[seed] Streaming data.json → database…');
    await seedProfiles(db);
    await seedVisits(db);
  } else {
    console.log('[seed] Employees already seeded, skipping profiles/visits.');
  }

  if (!hasRules(db)) {
    seedDefaultRules(db);
  }

  console.log('[seed] Done.');
}

function seedDefaultRules(db: Database.Database): void {
  const now = new Date().toISOString();
  const insert = db.prepare(`
    INSERT OR IGNORE INTO rules (id, name, description, event_type, condition, points, active, created_at, updated_at)
    VALUES (@id, @name, @description, @event_type, @condition, @points, 1, @created_at, @updated_at)
  `);

  const rules = [
    {
      id: uuidv4(),
      name: 'Clock in on time',
      description: 'Award points when an employee clocks in on or before the scheduled start time.',
      event_type: 'clock_in',
      condition: JSON.stringify({ field: 'metadata.on_time', op: '==', value: true }),
      points: 10,
    },
    {
      id: uuidv4(),
      name: 'Correct clock-in method',
      description: 'Award points when the employee uses the correct clock-in method.',
      event_type: 'clock_in',
      condition: JSON.stringify({ field: 'metadata.correct_method', op: '==', value: true }),
      points: 15,
    },
    {
      id: uuidv4(),
      name: 'Clock in on time with correct method',
      description: 'Award bonus points when both conditions are met simultaneously.',
      event_type: 'clock_in',
      condition: JSON.stringify({
        and: [
          { field: 'metadata.on_time', op: '==', value: true },
          { field: 'metadata.correct_method', op: '==', value: true },
        ],
      }),
      points: 25,
    },
    {
      id: uuidv4(),
      name: 'Visit note added',
      description: 'Award points whenever a visit note is submitted.',
      event_type: 'note_added',
      condition: JSON.stringify({ field: 'metadata.has_documentation', op: '==', value: true }),
      points: 5,
    },
    {
      id: uuidv4(),
      name: 'Helpful visit note (AI-judged)',
      description: 'Award points when an LLM judges the visit note as helpful and informative.',
      event_type: 'note_added',
      condition: JSON.stringify({
        field: 'metadata.note_text',
        op: 'llm_judge',
        value: 'Is this visit note helpful and informative for a caregiver context?',
      }),
      points: 25,
    },
  ];

  const insertAll = db.transaction(() => {
    for (const rule of rules) {
      insert.run({ ...rule, created_at: now, updated_at: now });
    }
  });

  insertAll();
  console.log(`[seed] Inserted ${rules.length} default rules.`);
}

async function seedProfiles(db: Database.Database): Promise<void> {
  const insert = db.prepare(`
    INSERT OR IGNORE INTO employees (id, name, point_balance, onboarded)
    VALUES (@id, @name, @point_balance, @onboarded)
  `);
  const insertMany = db.transaction((profiles: RawProfile[]) => {
    for (const p of profiles) {
      insert.run({
        id: p.id,
        name: p.name,
        point_balance: p.pointBalance,
        onboarded: p.onboarded ? 1 : 0,
      });
    }
  });

  const BATCH = 50;
  const buffer: RawProfile[] = [];

  for await (const profile of streamJsonArray<RawProfile>(DATA_PATH, 'profiles')) {
    buffer.push(profile);
    if (buffer.length >= BATCH) insertMany(buffer.splice(0));
  }

  if (buffer.length) insertMany(buffer.splice(0));
  console.log('[seed] Profiles done.');
}

async function seedVisits(db: Database.Database): Promise<void> {
  const insertEvent = db.prepare(`
    INSERT OR IGNORE INTO events (id, employee_id, type, timestamp, metadata)
    VALUES (@id, @employee_id, @type, @timestamp, @metadata)
  `);
  const insertBatch = db.transaction((rows: Parameters<typeof insertEvent.run>[0][]) => {
    for (const row of rows) insertEvent.run(row);
  });

  const BATCH = 100;
  const buffer: Parameters<typeof insertEvent.run>[0][] = [];

  const flush = () => {
    if (buffer.length) insertBatch(buffer.splice(0));
  };

  for await (const visit of streamJsonArray<RawVisit>(DATA_PATH, 'visits')) {
    buffer.push(...visitToEvents(visit));
    if (buffer.length >= BATCH) flush();
  }

  flush();
  console.log('[seed] Visits done.');
}

async function* streamJsonArray<T>(filePath: string, arrayKey: string): AsyncGenerator<T> {
  const rl = readline.createInterface({
    input: fs.createReadStream(filePath),
    crlfDelay: Infinity,
  });

  type State = 'seeking_key' | 'in_array';
  let state: State = 'seeking_key';
  let depth = 0;
  let objectLines: string[] = [];

  for await (const line of rl) {
    const trimmed = line.trim();

    if (state === 'seeking_key') {
      if (trimmed.includes(`"${arrayKey}"`)) {
        state = 'in_array';
      }
      continue;
    }

    if (depth === 0) {
      if (trimmed === '' || trimmed === '[') continue;
      if (trimmed[0] === ']') break;
      if (trimmed[0] === '{') {
        objectLines = [line];
        depth += bracketDelta(line);
        if (depth === 0) {
          yield* tryParse<T>(objectLines);
          objectLines = [];
        }
      }
    } else {
      objectLines.push(line);
      depth += bracketDelta(line);
      if (depth === 0) {
        yield* tryParse<T>(objectLines);
        objectLines = [];
      }
    }
  }

  rl.close();
}

function bracketDelta(line: string): number {
  let delta = 0;
  let inString = false;
  let escape = false;

  for (const ch of line) {
    if (escape) { escape = false; continue; }
    if (ch === '\\') { escape = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === '{') delta++;
    else if (ch === '}') delta--;
  }

  return delta;
}

function* tryParse<T>(lines: string[]): Generator<T> {
  const raw = lines.join('\n').trim().replace(/,$/, '');
  if (!raw) return;
  try {
    yield JSON.parse(raw) as T;
  } catch (err) {
    console.warn('[seed] Skipping malformed JSON object:', (err as Error).message);
  }
}

function visitToEvents(visit: RawVisit) {
  const rows: {
    id: string;
    employee_id: string;
    type: string;
    timestamp: string;
    metadata: string;
  }[] = [];

  if (visit.clockInTime) {
    const onTime = visit.clockInTime <= visit.scheduledStartTime;
    rows.push({
      id: uuidv4(),
      employee_id: visit.profileId,
      type: 'clock_in',
      timestamp: visit.clockInTime,
      metadata: JSON.stringify({
        visit_id: visit.id,
        correct_method: visit.correctClockInMethod,
        on_time: onTime,
      }),
    });
  }

  if (visit.clockOutTime) {
    const onTime = visit.clockOutTime <= visit.scheduledEndTime;
    rows.push({
      id: uuidv4(),
      employee_id: visit.profileId,
      type: 'clock_out',
      timestamp: visit.clockOutTime,
      metadata: JSON.stringify({
        visit_id: visit.id,
        on_time: onTime,
      }),
    });
  }

  if (visit.documentation) {
    rows.push({
      id: uuidv4(),
      employee_id: visit.profileId,
      type: 'note_added',
      timestamp: visit.clockInTime ?? visit.clockOutTime ?? visit.scheduledStartTime,
      metadata: JSON.stringify({
        visit_id: visit.id,
        has_documentation: true,
        note_text: visit.documentation,
      }),
    });
  }

  return rows;
}
