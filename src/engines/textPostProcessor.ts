export interface ParsedVocabulary {
  replacements: Array<{ from: string; to: string }>;
  hotwords: string[];
}

export function parseVocabulary(csv: string): ParsedVocabulary {
  const replacements: Array<{ from: string; to: string }> = [];
  const hotwords: string[] = [];
  if (!csv) return { replacements, hotwords };

  for (const rawEntry of csv.split(/[,\n]/)) {
    const entry = rawEntry.trim();
    if (!entry) continue;

    const arrowMatch = entry.match(/->|=>/);
    if (arrowMatch && arrowMatch.index !== undefined) {
      const from = entry.slice(0, arrowMatch.index).trim();
      const to = entry.slice(arrowMatch.index + arrowMatch[0].length).trim();
      if (from && to) {
        replacements.push({ from, to });
      }
      continue;
    }

    hotwords.push(entry);
  }

  return { replacements, hotwords };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9_]/.test(ch);
}

function buildBoundaryPattern(term: string): string {
  const escaped = escapeRegex(term);
  const lead = isWordChar(term[0]) ? "(?<![A-Za-z0-9_])" : "";
  const tail = isWordChar(term[term.length - 1]) ? "(?![A-Za-z0-9_])" : "";
  return `${lead}${escaped}${tail}`;
}

function applyTermMap(text: string, entries: Array<{ from: string; to: string }>): string {
  if (entries.length === 0 || !text) return text;
  const sorted = [...entries].sort((a, b) => b.from.length - a.from.length);
  const lookup = new Map<string, string>();
  const patterns: string[] = [];

  for (const { from, to } of sorted) {
    const key = from.toLowerCase();
    if (lookup.has(key)) continue;
    lookup.set(key, to);
    patterns.push(buildBoundaryPattern(from));
  }

  const regex = new RegExp(patterns.join("|"), "gi");
  return text.replace(regex, (match) => lookup.get(match.toLowerCase()) ?? match);
}

export function applyVocabulary(text: string, customVocabulary: string): string {
  if (!text || !customVocabulary.trim()) return text;
  const { replacements, hotwords } = parseVocabulary(customVocabulary);
  const afterReplacements = applyTermMap(text, replacements);
  return applyTermMap(
    afterReplacements,
    hotwords.map((word) => ({ from: word, to: word }))
  );
}
