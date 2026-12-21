const HAS_LETTERS = /[a-z]/i;

export function parseRetryAfter(
  value: string | null,
  now: number = Date.now(),
): number | undefined {
  const trimmed = value?.trim() ?? '';
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  if (!HAS_LETTERS.test(trimmed)) return undefined;
  const date = Date.parse(trimmed);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}
