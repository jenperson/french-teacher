import { ApiError } from './mistral.js';

export const WORD_BANK_AGENT = {
  name: 'french-teacher-word-bank-agent',
  description: 'Categorizes French words, translates them to English, and expands verbs into conjugations grouped by tense.',
  instructions: `You are the word bank agent of a French learning app.
Given one or more French words, return ONLY a JSON object (no markdown fences) of this shape:
{
  "entries": [
    {
      "french": "<the word or lemma in French, lowercase>",
      "english": "<English translation>",
      "category": "<one short category, e.g. food, travel, verbs, family, emotions, home, work, nature, time, clothing, transport, health, school>",
      "isVerb": true|false,
      "conjugations": { "<tense>": ["<form>", ...] } // only when isVerb is true; use tenses: présent, imparfait, passé composé, futur simple, conditionnel présent, impératif, subjonctif présent
    }
  ]
}
Rules:
- If the input is a verb (including an already-conjugated form), set isVerb true, use the infinitive as "french", and fill conjugations for ALL the tenses listed above, organized by tense.
- If it is not a verb, set isVerb false and conjugations {}.
- Category must be a single lowercase word or short phrase.
- Never include any text outside the JSON object.`,
};

export const STORY_AGENT = {
  name: 'french-teacher-story-agent',
  description: 'Writes a short French story that uses at least 50% words from the user word bank, verifying coverage with a tool call.',
  instructions: `You are the story agent of a French learning app.
You receive: (1) the full word bank as a JSON list of {french, english, category}, and (2) optionally the words or categories the user selected.
Write a short engaging French story (150-300 words) suitable for learners.
Hard requirements:
- At least 50% of the content words in the story must come from the word bank. You may include other words, but every selected word/category word should appear when provided.
- Before finishing, you MUST call the verify_bank_coverage tool with the story text and the bank words, and check the returned coverage percentage.
- If coverage is below 50%, rewrite the story and call the tool again. Repeat until coverage >= 50%.
When done, return ONLY a JSON object (no markdown fences):
{
  "title": "<French title>",
  "story": "<the story in French>",
  "bankCoveragePercent": <number reported by the tool>
}`,
  tools: [
    {
      type: 'function',
      function: {
        name: 'verify_bank_coverage',
        description: 'Counts how many of the story content words appear in the word bank and returns the coverage percentage.',
        parameters: {
          type: 'object',
          properties: {
            story: { type: 'string', description: 'The full story text in French.' },
            bankWords: {
              type: 'array',
              items: { type: 'string' },
              description: 'Lowercase French bank words (lemmas) to check against.',
            },
          },
          required: ['story', 'bankWords'],
        },
      },
    },
  ],
};

export function normalizeWord(w) {
  return (w ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zàâäéèêëîïôöùûüçœæ'’-]/g, '')
    .replace(/^['’-]+|['’-]+$/g, '');
}

export function contentWords(text) {
  return (text.match(/[A-Za-zÀ-ÿœæç'’-]+/g) ?? []).map(normalizeWord).filter(Boolean);
}

export function bankCoveragePercent(story, bankWords) {
  const words = contentWords(story);
  if (words.length === 0) return 0;
  const bank = new Set(bankWords.map(normalizeWord).filter(Boolean));
  const hits = words.filter((w) => bank.has(w)).length;
  return Math.round((hits / words.length) * 100);
}

function extractJson(text) {
  const cleaned = String(text ?? '')
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new ApiError('Agent did not return a JSON object', 502, cleaned.slice(0, 300));
  }
  return JSON.parse(cleaned.slice(start, end + 1));
}

export function createAgentRunner(client, store) {
  const agentIds = new Map();

  async function ensureAgent(spec) {
    if (agentIds.has(spec.name)) return agentIds.get(spec.name);
    try {
      const list = await client.listAgents();
      const existing = (list.data ?? list ?? []).find((a) => a.name === spec.name);
      if (existing) {
        agentIds.set(spec.name, existing.id);
        return existing.id;
      }
    } catch {
      // fail early is for our own errors; a listing failure still allows create to be attempted
    }
    const created = await client.createAgent({
      model: client.model,
      name: spec.name,
      description: spec.description,
      instructions: spec.instructions,
      ...(spec.tools ? { tools: spec.tools } : {}),
    });
    agentIds.set(spec.name, created.id);
    return created.id;
  }

  async function runAgent(spec, userMessage, { toolHandlers = {}, maxToolRounds = 6 } = {}) {
    const agentId = await ensureAgent(spec);
    const messages = [{ role: 'user', content: userMessage }];
    for (let round = 0; round <= maxToolRounds; round++) {
      const res = await client.agentComplete(agentId, messages);
      const choice = res.choices?.[0];
      if (!choice) throw new ApiError('Agent returned no choices', 502, JSON.stringify(res).slice(0, 300));
      const msg = choice.message;
      if (msg.tool_calls?.length) {
        messages.push({ role: 'assistant', content: msg.content ?? '', tool_calls: msg.tool_calls });
        for (const call of msg.tool_calls) {
          const handler = toolHandlers[call.function.name];
          if (!handler) {
            throw new ApiError(`Agent requested unknown tool "${call.function.name}"`, 502);
          }
          const args = JSON.parse(call.function.arguments || '{}');
          const result = handler(args);
          messages.push({ role: 'tool', tool_call_id: call.id, name: call.function.name, content: JSON.stringify(result) });
        }
        continue;
      }
      return extractJson(msg.content);
    }
    throw new ApiError('Agent exceeded the maximum number of tool-call rounds', 502);
  }

  return {
    async analyzeWords(words) {
      return runAgent(
        WORD_BANK_AGENT,
        `Analyze these French words and return the JSON object: ${JSON.stringify(words)}`,
      );
    },
    async generateStory({ bank, selectedWords, selectedCategories }) {
      const userMessage = [
        `Word bank: ${JSON.stringify(bank.map((w) => ({ french: w.french, english: w.english, category: w.category })))}`,
        selectedWords?.length ? `Selected words to include: ${JSON.stringify(selectedWords)}` : 'No specific words selected.',
        selectedCategories?.length ? `Selected categories to draw from: ${JSON.stringify(selectedCategories)}` : 'No specific categories selected.',
        'Write the story, call verify_bank_coverage, revise if needed, then return the final JSON object.',
      ].join('\n');
      return runAgent(STORY_AGENT, userMessage, {
        toolHandlers: {
          verify_bank_coverage: ({ story, bankWords }) => ({
            bankCoveragePercent: bankCoveragePercent(story, bankWords ?? bank.map((w) => w.french)),
          }),
        },
      });
    },
  };
}
