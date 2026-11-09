import { normalizeWord } from './agents.js';

const WORD_RE = /[A-Za-zÀ-ÿœæç'’-]+/g;

export function tokenizeWords(text) {
  const words = [];
  let m;
  WORD_RE.lastIndex = 0;
  while ((m = WORD_RE.exec(text)) !== null) {
    words.push({ index: words.length, raw: m[0], start: m.index, normalized: normalizeWord(m[0]) });
  }
  return words;
}

function levenshtein(a, b) {
  if (a === b) return 0;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

function similarity(a, b) {
  if (!a || !b) return 0;
  const dist = levenshtein(a, b);
  return 1 - dist / Math.max(a.length, b.length);
}

// Aligns the expected text words to the transcript words with a DP alignment.
// Returns one entry per expected word: { index, word, spoken, status, score }
// status: 'correct' | 'needs-practice' | 'missed'
export function alignTranscript(expectedText, transcript) {
  const expected = tokenizeWords(expectedText).filter((w) => w.normalized.length > 0);
  const spoken = tokenizeWords(transcript).map((w) => w.normalized).filter(Boolean);
  const n = expected.length;
  const m = spoken.length;

  // dp over prefixes; cost of matching expected[i] to spoken[j]
  const cost = [];
  for (let i = 0; i <= n; i++) {
    cost.push(new Array(m + 1).fill(Infinity));
    cost[i][0] = i; // missed words
  }
  for (let j = 0; j <= m; j++) cost[0][j] = j; // extra spoken words
  const back = [];
  for (let i = 0; i <= n; i++) back.push(new Array(m + 1).fill(null));

  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const sim = similarity(expected[i - 1].normalized, spoken[j - 1]);
      const matchCost = cost[i - 1][j - 1] + (1 - sim);
      const missCost = cost[i - 1][j] + 1;
      const extraCost = cost[i][j - 1] + 1;
      let best = matchCost;
      let from = [i - 1, j - 1, sim];
      if (missCost < best) {
        best = missCost;
        from = [i - 1, j, null];
      }
      if (extraCost < best) {
        best = extraCost;
        from = [i, j - 1, null];
      }
      cost[i][j] = best;
      back[i][j] = from;
    }
  }

  const result = new Array(n).fill(null);
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const from = i > 0 && j >= 0 ? back[i][j] : null;
    if (i > 0 && j > 0 && from && from[0] === i - 1 && from[1] === j - 1) {
      const sim = from[2];
      const exp = expected[i - 1];
      result[exp.index] = {
        index: exp.index,
        word: exp.raw,
        spoken: spoken[j - 1],
        status: sim >= 0.85 ? 'correct' : 'needs-practice',
        score: Math.round(sim * 100) / 100,
      };
      i--;
      j--;
    } else if (i > 0 && (!from || from[0] === i - 1)) {
      const exp = expected[i - 1];
      result[exp.index] = { index: exp.index, word: exp.raw, spoken: null, status: 'missed', score: 0 };
      i--;
    } else {
      j--;
    }
  }
  return result;
}
