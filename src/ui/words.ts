/** A length of time in words, from milliseconds. */
export function seconds(ms: number): string {
  const whole = Math.round(ms / 1000);
  return ms < 950 ? 'under a second' : whole < 60 ? `${whole} s` : `${Math.floor(whole / 60)} min ${whole % 60} s`;
}
