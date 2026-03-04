import OpenAI from 'openai';

const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
const OPENROUTER_MODEL = process.env.LLM_MODEL ?? 'arcee-ai/trinity-large-preview:free';

type JudgeFn = (prompt: string, text: string) => Promise<boolean>;

const defaultJudge: JudgeFn = async (prompt, text) => {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    console.warn('[llm-judge] OPENROUTER_API_KEY not set — defaulting to false');
    return false;
  }

  const openai = new OpenAI({ apiKey, baseURL: OPENROUTER_BASE_URL });
  const response = await openai.chat.completions.create({
    model: OPENROUTER_MODEL,
    messages: [
      {
        role: 'system',
        content:
          'You are evaluating employee notes. Answer only with the word "true" or "false", nothing else.',
      },
      {
        role: 'user',
        content: `${prompt}\n\nNote: "${text}"`,
      },
    ],
    max_tokens: 5,
    temperature: 0,
  });

  const answer = (response.choices[0]?.message?.content ?? '').trim().toLowerCase();
  return answer.startsWith('true');
};

export let judgeWithLLM: JudgeFn = defaultJudge;

export function setJudge(fn: JudgeFn) {
  judgeWithLLM = fn;
}

export function resetJudge() {
  judgeWithLLM = defaultJudge;
}
