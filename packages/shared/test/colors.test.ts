import { describe, expect, it } from 'vitest';
import { ACCENTS, darkPalette } from '../src/model';

// The Android app computes the same palette (Theme.kt); these values are checked there too.
describe('darkPalette', () => {
  it('gives the original violet-slate surfaces for grape', () => {
    expect(darkPalette(ACCENTS.grape!)).toEqual({
      bg: '#1c1924', surface: '#25212f', raised: '#2e2a3b', line: '#3a354b', lineSoft: '#2c2839', muted: '#9e98ae', p4: '#7e7891',
    });
  });
  it('tints with the accent hue, and stays neutral for grey', () => {
    expect(darkPalette(ACCENTS.green!).bg).toBe('#1c211c');
    expect(darkPalette(ACCENTS.grey!).bg).toBe('#1e1e1f');
  });
  it('keeps true black behind everything in the black theme', () => {
    expect(darkPalette(ACCENTS.grape!, true)).toMatchObject({ bg: '#000000', surface: '#0c0b0f', raised: '#19171e' });
  });
});
