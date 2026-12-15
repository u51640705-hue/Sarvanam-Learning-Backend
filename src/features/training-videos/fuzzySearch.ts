// Fuzzy (typo-tolerant) search scoring for training videos.
//
// Ranking per token (lower is better):
//   0 = exact word match
//   1 = starts-with match (candidate word starts with the token)
//   2 = partial-word match (candidate word contains the token)
//   3 = fuzzy match (Damerau-Levenshtein within allowance, or the token is
//       a subsequence of the candidate word, e.g. "prnt" in "printing")
// Typo allowance by token length: up to 8 chars -> 1 mistake, longer -> 2.
// Every query token must match somewhere (strict AND semantics).

export interface FuzzyScore {
  maxRank: number;
  sumRank: number;
  titleSum: number;
}

export const normalizeWords = (text: string): string[] =>
  (text || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 0);

export const tokenizeQuery = (query: string): string[] =>
  (query || "")
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter(Boolean);

// Optimal-string-alignment (Damerau) distance: insertions, deletions,
// substitutions and adjacent transpositions each cost 1.
export function damerauDistance(a: string, b: string): number {
  const al = a.length;
  const bl = b.length;
  if (al === 0) return bl;
  if (bl === 0) return al;

  const dist: number[][] = Array.from({ length: al + 1 }, (_, i) =>
    Array.from({ length: bl + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
  );

  for (let i = 1; i <= al; i++) {
    for (let j = 1; j <= bl; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dist[i][j] = Math.min(
        dist[i - 1][j] + 1,
        dist[i][j - 1] + 1,
        dist[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dist[i][j] = Math.min(dist[i][j], dist[i - 2][j - 2] + 1);
      }
    }
  }
  return dist[al][bl];
}

const typoAllowance = (tokenLength: number): number =>
  tokenLength > 8 ? 2 : 1;

const isSubsequence = (needle: string, haystack: string): boolean => {
  let i = 0;
  for (const ch of haystack) {
    if (ch === needle[i]) i++;
    if (i === needle.length) return true;
  }
  return i === needle.length;
};

// Best rank (0..3) for one token against a list of candidate words,
// or Infinity when nothing matches.
export function tokenRank(token: string, words: string[]): number {
  let best = Infinity;
  for (const word of words) {
    if (word === token) return 0;
    if (word.startsWith(token)) best = Math.min(best, 1);
    else if (word.includes(token)) best = Math.min(best, 2);
    else if (token.length >= 2) {
      const allowed = typoAllowance(token.length);
      if (
        Math.abs(word.length - token.length) <= allowed &&
        damerauDistance(token, word) <= allowed
      ) {
        best = Math.min(best, 3);
      } else if (
        token.length >= 3 &&
        word.length > token.length &&
        isSubsequence(token, word)
      ) {
        best = Math.min(best, 3);
      }
    }
    if (best === 1) {
      // Cannot beat starts-with except exact (handled above); keep scanning
      // only for an exact match.
    }
  }
  return best;
}

// Score an item against query tokens. `titleWords` drive the titleSum
// tiebreak; `otherWords` covers course/lesson/description. Returns null
// when any token fails to match (strict AND).
export function scoreVideo(
  tokens: string[],
  titleWords: string[],
  otherWords: string[]
): FuzzyScore | null {
  let maxRank = 0;
  let sumRank = 0;
  let titleSum = 0;

  for (const token of tokens) {
    const tRank = tokenRank(token, titleWords);
    const oRank = tokenRank(token, otherWords);
    const rank = Math.min(tRank, oRank);
    if (!isFinite(rank)) return null;
    maxRank = Math.max(maxRank, rank);
    sumRank += rank;
    titleSum += isFinite(tRank) ? tRank : 3;
  }
  return { maxRank, sumRank, titleSum };
}

// Comparator: exact > starts-with > partial > fuzzy, then title relevance,
// then (stable) original order.
export function compareScores(a: FuzzyScore, b: FuzzyScore): number {
  if (a.maxRank !== b.maxRank) return a.maxRank - b.maxRank;
  if (a.sumRank !== b.sumRank) return a.sumRank - b.sumRank;
  return a.titleSum - b.titleSum;
}
