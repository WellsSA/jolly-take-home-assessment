import { judgeWithLLM } from './llm-judge';
import type { Condition, Operator, LeafCondition } from '../types/index';

export async function evaluate(
  condition: Condition,
  event: { type: string; metadata: Record<string, unknown> },
): Promise<boolean> {
  if ('and' in condition) {
    const results = await Promise.all(condition.and.map(c => evaluate(c, event)));
    return results.every(Boolean);
  }
  if ('or' in condition) {
    const results = await Promise.all(condition.or.map(c => evaluate(c, event)));
    return results.some(Boolean);
  }
  if ('not' in condition) {
    return !(await evaluate(condition.not, event));
  }

  const leaf = condition as LeafCondition;
  const context: Record<string, unknown> = { type: event.type, metadata: event.metadata };
  const actual = resolvePath(context, leaf.field);
  return compare(actual, leaf.op, leaf.value);
}

function resolvePath(obj: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((current, key) => {
    if (current !== null && typeof current === 'object') {
      return (current as Record<string, unknown>)[key];
    }
    return undefined;
  }, obj);
}

async function compare(actual: unknown, op: Operator, expected: unknown): Promise<boolean> {
  switch (op) {
    case '==':
      return actual === expected;
    case '!=':
      return actual !== expected;
    case '>':
      return typeof actual === 'number' && typeof expected === 'number' && actual > expected;
    case '<':
      return typeof actual === 'number' && typeof expected === 'number' && actual < expected;
    case '>=':
      return typeof actual === 'number' && typeof expected === 'number' && actual >= expected;
    case '<=':
      return typeof actual === 'number' && typeof expected === 'number' && actual <= expected;
    case 'in':
      return Array.isArray(expected) && expected.includes(actual);
    case 'exists':
      return actual !== undefined && actual !== null;
    case 'llm_judge':
      return judgeWithLLM(String(expected ?? ''), String(actual ?? ''));
    default:
      return false;
  }
}
