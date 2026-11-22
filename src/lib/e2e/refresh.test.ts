import { describe, expect, it } from 'vitest';
import { shortDuration } from './refresh';

describe('Refresh keys time labels', () => {
  it('rounds up to whole minutes, then hours, then days', () => {
    expect(shortDuration(0)).toBe('1 min');
    expect(shortDuration(37 * 60_000 + 1)).toBe('38 min');
    expect(shortDuration(59 * 60_000)).toBe('59 min');
    expect(shortDuration(2 * 3_600_000 + 5 * 60_000)).toBe('2 h');
    expect(shortDuration(26 * 3_600_000)).toBe('1 day');
    expect(shortDuration(5 * 86_400_000)).toBe('5 days');
  });
});
