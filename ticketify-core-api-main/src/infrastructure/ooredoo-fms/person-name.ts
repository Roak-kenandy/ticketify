/**
 * FMS stores the whole name in both the first-name and last-name fields, then
 * displays them joined, so a new connection was registered as "Ali Hossain Ali Hossain".
 * A repeated multi-word name collapses to one copy. A two-word name such as
 * "Ali Ali" is left as entered.
 */
export function undoublePersonName(name: string | null | undefined): string {
  const trimmed = (name ?? '').trim().replace(/\s+/g, ' ');
  const parts = trimmed.split(' ').filter(Boolean);
  if (parts.length < 4 || parts.length % 2 !== 0) return trimmed;
  const half = parts.length / 2;
  const left = parts.slice(0, half);
  const right = parts.slice(half);
  const same = left.every(
    (word, index) => word.toLowerCase() === right[index]?.toLowerCase(),
  );
  return same ? left.join(' ') : trimmed;
}
