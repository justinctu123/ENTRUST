const FILTER_SEPARATORS = "[\\s\\p{P}\\p{S}\\p{Z}\\p{Cf}]*";

function normalizeTerm(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}\p{Z}\p{Cf}]/gu, "");
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function countCharacters(value: string) {
  return Array.from(value).length;
}

export function findBlockedTerm(value: string, terms: string[]) {
  const normalizedValue = value.normalize("NFKC").toLowerCase();

  for (const term of terms) {
    const normalizedTerm = normalizeTerm(term);
    if (!normalizedTerm) continue;

    const pattern = Array.from(normalizedTerm)
      .map(escapeRegex)
      .join(FILTER_SEPARATORS);
    const expression = /^[a-z0-9]+$/iu.test(normalizedTerm)
      ? new RegExp(`(^|[^\\p{L}\\p{N}])${pattern}(?=$|[^\\p{L}\\p{N}])`, "iu")
      : new RegExp(pattern, "iu");
    if (expression.test(normalizedValue)) return term;
  }

  return null;
}
