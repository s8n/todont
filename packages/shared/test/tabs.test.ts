import { describe, expect, it } from 'vitest';
import { bottomTabs, toggleTab } from '../src/tabs';

const open = (id: string) => id.startsWith('p');

describe('bottom bar tabs', () => {
  it('defaults until something is chosen, and can be emptied', () => {
    expect(bottomTabs(undefined, open)).toEqual(['inbox', 'today', 'upcoming']);
    expect(bottomTabs(null, open)).toEqual(['inbox', 'today', 'upcoming']);
    expect(bottomTabs([], open)).toEqual([]);
  });

  it('passes over unknown projects, repeats and junk, and stops at four', () => {
    expect(bottomTabs(['gone', 'today', 'p1', 'p1', 7], open)).toEqual(['today', 'p1']);
    expect(bottomTabs(['gone', 'p1', 'p2', 'p3', 'p4', 'p5'], open)).toEqual(['p1', 'p2', 'p3', 'p4']);
  });

  it('switches tabs on and off, built-in ones first', () => {
    expect(toggleTab(['inbox', 'today', 'upcoming'], 'today', false)).toEqual(['inbox', 'upcoming']);
    expect(toggleTab(['upcoming', 'p1'], 'inbox', true)).toEqual(['inbox', 'upcoming', 'p1']);
    expect(toggleTab(['today', 'p2'], 'p1', true)).toEqual(['today', 'p2', 'p1']);
    expect(toggleTab(['today', 'p1', 'p2', 'p3'], 'inbox', true)).toEqual(['today', 'p1', 'p2', 'p3']);
  });
});
