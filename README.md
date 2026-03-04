# Jolly Reward Engine

A flexible, data-driven reward engine that awards points to employees when they match configurable rules.

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Copy and configure environment
cp .env.example .env

# 3. Start the server (auto-seeds from data.json on first run)
npm run dev
```

The server runs on **http://localhost:3001** by default.

On first start it streams `data.json` through JSONStream and populates the SQLite database with 100 employees and ~8,000 events derived from visits. Subsequent starts skip seeding automatically.

---

## Environment Variables

| Variable   | Default       | Description                              |
|------------|---------------|------------------------------------------|
| `PORT`     | `3000`        | HTTP port                                |
| `DB_PATH`  | `./jolly.db`  | SQLite file path (`:memory:` for tests)  |
| `DATA_PATH`| `./data.json` | Path to seed data                        |

---

## API Reference

### Health

```
GET /health
→ { "status": "ok" }
```

---

### Employees

#### List all employees
```
GET /employees
```

#### Get employee details (with recent grants and events)
```
GET /employees/:id
```

---

### Rules

#### List rules
```
GET /rules
GET /rules?active=true
```

#### Get single rule
```
GET /rules/:id
```

#### Create rule
```
POST /rules
Content-Type: application/json

{
  "name": "Clock in on time",
  "description": "Award points when employee clocks in on time",
  "event_type": "clock_in",
  "condition": { "field": "metadata.on_time", "op": "==", "value": true },
  "points": 10,
  "active": true
}
```

#### Update rule
```
PUT /rules/:id
Content-Type: application/json

{ "points": 15, "active": false }
```

#### Delete rule
```
DELETE /rules/:id
```

---

### Events

#### Ingest a batch of events
```
POST /events/ingest
Content-Type: application/json

{
  "events": [
    {
      "id": "550e8400-e29b-41d4-a716-446655440000",
      "employee_id": "2daadc6e-22d1-4c54-b67b-a0db668c6585",
      "type": "clock_in",
      "timestamp": "2024-01-15T09:00:00.000Z",
      "metadata": { "correct_method": true, "on_time": true }
    }
  ]
}
```

Response:
```json
{
  "processed": 1,
  "grants_created": 2,
  "grants_skipped": 0,
  "grants_duplicate": 0,
  "total_points_awarded": 25
}
```

#### List events
```
GET /events
GET /events?employee_id=<uuid>&type=clock_in&limit=20
```

---

## Postman Collection

A ready-to-use Postman collection is included at the root of the project:

```
jolly-reward-engine.postman_collection.json
```

**To import:** open Postman → **Import** → select the file above.

The collection covers every endpoint, organized into folders (`Health`, `Employees`, `Rules`, `Events`), and ships with a `baseUrl` collection variable set to `http://localhost:3001`. All requests that depend on a specific ID use `{{employeeId}}` or `{{ruleId}}` variables — set them after running the list requests.

---

## Full Demo Flow (cURL)

### 1. Create rules

```bash
# Rule: +10 points for clocking in with the correct method
curl -s -X POST http://localhost:3001/rules \
  -H 'Content-Type: application/json' \
  -d '{
    "name": "Correct clock-in method",
    "event_type": "clock_in",
    "condition": { "field": "metadata.correct_method", "op": "==", "value": true },
    "points": 10
  }' | jq .

# Rule: +15 points for clocking in on time
curl -s -X POST http://localhost:3001/rules \
  -H 'Content-Type: application/json' \
  -d '{
    "name": "On-time clock-in",
    "event_type": "clock_in",
    "condition": { "field": "metadata.on_time", "op": "==", "value": true },
    "points": 15
  }' | jq .

# Rule: +20 points for both correct method AND on time (compound)
curl -s -X POST http://localhost:3001/rules \
  -H 'Content-Type: application/json' \
  -d '{
    "name": "Perfect clock-in",
    "event_type": "clock_in",
    "condition": {
      "and": [
        { "field": "metadata.correct_method", "op": "==", "value": true },
        { "field": "metadata.on_time", "op": "==", "value": true }
      ]
    },
    "points": 20
  }' | jq .

# Rule: +5 points for adding a note
curl -s -X POST http://localhost:3001/rules \
  -H 'Content-Type: application/json' \
  -d '{
    "name": "Note added",
    "event_type": "note_added",
    "condition": { "field": "metadata.has_documentation", "op": "==", "value": true },
    "points": 5
  }' | jq .
```

### 2. Check an employee's balance before

```bash
# List employees and pick one
curl -s http://localhost:3001/employees | jq '.[0]'
```

### 3. Ingest events

```bash
# Replace EMPLOYEE_ID with a real UUID from step 2
EMPLOYEE_ID="2daadc6e-22d1-4c54-b67b-a0db668c6585"

curl -s -X POST http://localhost:3001/events/ingest \
  -H 'Content-Type: application/json' \
  -d "{
    \"events\": [
      {
        \"id\": \"$(uuidgen | tr '[:upper:]' '[:lower:]')\",
        \"employee_id\": \"$EMPLOYEE_ID\",
        \"type\": \"clock_in\",
        \"timestamp\": \"$(date -u +%Y-%m-%dT%H:%M:%S.000Z)\",
        \"metadata\": { \"correct_method\": true, \"on_time\": true }
      },
      {
        \"id\": \"$(uuidgen | tr '[:upper:]' '[:lower:]')\",
        \"employee_id\": \"$EMPLOYEE_ID\",
        \"type\": \"note_added\",
        \"timestamp\": \"$(date -u +%Y-%m-%dT%H:%M:%S.000Z)\",
        \"metadata\": { \"has_documentation\": true }
      }
    ]
  }" | jq .
```

Expected response (with 3 clock_in rules and 1 note rule):
```json
{
  "processed": 2,
  "grants_created": 4,
  "grants_skipped": 0,
  "grants_duplicate": 0,
  "total_points_awarded": 50
}
```

### 4. See updated balance

```bash
curl -s http://localhost:3001/employees/$EMPLOYEE_ID | jq '{name, point_balance, recent_grants}'
```

---

## Rule DSL

Rules store conditions as JSON. The evaluator resolves **dot-notation field paths** against the event context `{ type, metadata }`.

### Leaf condition

```json
{ "field": "metadata.correct_method", "op": "==", "value": true }
```

| Operator  | Description                       |
|-----------|-----------------------------------|
| `==`      | Strict equality                   |
| `!=`      | Strict inequality                 |
| `>`       | Greater than (numbers)            |
| `<`       | Less than (numbers)               |
| `>=`      | Greater than or equal (numbers)   |
| `<=`      | Less than or equal (numbers)      |
| `in`      | Value is in array: `"value": [..]`|
| `exists`  | Field is not null/undefined       |
| `llm_judge` | Calls an LLM to evaluate the field value against the prompt in `value`. Requires `OPENAI_API_KEY`. |

### llm_judge operator

Awards points based on an LLM's assessment of a text field:

```json
{
  "name": "Helpful visit note",
  "event_type": "note_added",
  "condition": {
    "field": "metadata.note_text",
    "op": "llm_judge",
    "value": "Is this visit note detailed and helpful for care continuity?"
  },
  "points": 25
}
```

The `field` path resolves the text to judge; `value` is the prompt sent to the LLM.
If `OPENAI_API_KEY` is not set, the operator returns `false` with a warning.
Uses `gpt-4o-mini` with `temperature: 0` for deterministic results.

Can be combined with other operators:

```json
{
  "and": [
    { "field": "metadata.note_text", "op": "llm_judge", "value": "Is this note helpful?" },
    { "field": "metadata.on_time", "op": "==", "value": true }
  ]
}
```

### Compound conditions

```json
{ "and": [ <condition>, <condition>, ... ] }
{ "or":  [ <condition>, <condition>, ... ] }
{ "not": <condition> }
```

Compounds are nestable to any depth:

```json
{
  "and": [
    { "field": "metadata.correct_method", "op": "==", "value": true },
    {
      "or": [
        { "field": "metadata.on_time", "op": "==", "value": true },
        { "field": "metadata.score", "op": ">=", "value": 80 }
      ]
    }
  ]
}
```

### Available event fields

| Event type   | Metadata fields                                      |
|--------------|------------------------------------------------------|
| `clock_in`   | `correct_method` (bool), `on_time` (bool), `visit_id`|
| `clock_out`  | `on_time` (bool), `visit_id`                         |
| `note_added` | `has_documentation` (true), `visit_id`               |

---

## Tests

```bash
npm test
```

19 tests covering:
- Leaf operators (`==`, `!=`, `>`, `in`, `exists`)
- Compound conditions (`and`, `or`, `not`)
- Happy path grant creation
- No-match (wrong metadata)
- Idempotency (same event twice = no double award)
- Inactive rules are ignored
- Multiple rules firing on one event
- Batch processing across multiple employees

---

## Architecture

```
src/
├── index.ts          # Entry point — seeds DB, starts server
├── server.ts         # Express app factory
├── db/
│   ├── index.ts      # SQLite connection + schema migrations
│   └── seed.ts       # Stream data.json via JSONStream → DB
├── engine/
│   ├── evaluator.ts  # Recursive DSL condition evaluator
│   └── processor.ts  # Batch processor (stream rules + Promise.all)
├── routes/
│   ├── employees.ts
│   ├── rules.ts
│   └── events.ts
└── types/index.ts    # Shared TypeScript types + Zod schemas
```

### Batch processing design

1. Active rules are read from SQLite using `stmt.iterate()` — a lazy cursor that avoids loading all rules into memory.
2. Rules are grouped into a `Map<event_type, Rule[]>` for O(1) lookup.
3. Each event in the batch is evaluated in parallel using `Promise.all`.
4. Matched grants are persisted in a single SQLite transaction with `INSERT OR IGNORE` ensuring idempotency at the DB level.
5. `point_balance` is only incremented when the grant `INSERT` actually wrote a new row (`changes > 0`).
