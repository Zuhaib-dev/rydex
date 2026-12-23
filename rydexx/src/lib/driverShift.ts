// Dispatch operates on India Standard Time, independent of the server timezone.
export function shiftStart(now: number) {
  const offset = 330 * 60000;
  const day = 86400000;
  return new Date(Math.floor((now + offset) / day) * day - offset);
}
