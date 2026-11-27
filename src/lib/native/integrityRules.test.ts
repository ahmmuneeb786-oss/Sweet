import { describe, expect, it } from 'vitest';
import { ackAfterCheck, cleanKinds, integrityView } from './integrityRules';

describe('rooted phone rules (3e-d-1)', () => {
  it('keeps only known kinds, once, in a fixed order', () => {
    expect(cleanKinds(['hooking', 'su', 'su', 'nonsense', 5])).toEqual(['su', 'hooking']);
    expect(cleanKinds(null)).toEqual([]);
    expect(cleanKinds('su')).toEqual([]);
  });

  it('clean phone: no warning, no protective mode, no switch', () => {
    expect(integrityView([], [])).toEqual({ kinds: [], unacked: [], switchOn: false, protective: false });
    // an old "on" for a phone that is clean now changes nothing
    expect(integrityView([], ['su']).protective).toBe(false);
  });

  it('found + switch off: warning and protective mode', () => {
    const v = integrityView(['su'], []);
    expect(v.unacked).toEqual(['su']);
    expect(v.switchOn).toBe(false);
    expect(v.protective).toBe(true);
  });

  it('switch on: no warning, protective mode STAYS on', () => {
    const v = integrityView(['su', 'root_app'], ['root_app', 'su']);
    expect(v.unacked).toEqual([]);
    expect(v.switchOn).toBe(true);
    expect(v.protective).toBe(true);
  });

  it('a NEW kind of finding brings the warning back (Q-3e-d-3)', () => {
    const v = integrityView(['su', 'hooking'], ['su']);
    expect(v.unacked).toEqual(['hooking']);
    expect(v.switchOn).toBe(false);
  });

  it('un-rooted phone forgets the switch, so the warning returns if root comes back', () => {
    expect(ackAfterCheck([], ['su'])).toEqual([]);
    expect(ackAfterCheck(['su'], ['su'])).toEqual(['su']);
    expect(integrityView(['su'], ackAfterCheck([], ['su'])).unacked).toEqual(['su']);
  });
});
