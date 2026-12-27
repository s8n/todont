import { describe, expect, it } from 'vitest';
import { placeOrders } from '../src/tree';

// The same cases as the Android app's InsertTest.kt.
const rows = (...orders: number[]) => orders.map((sortOrder, i) => ({ id: 'abcdef'[i]!, sortOrder }));
const at = (orders: number[], i: number) => Object.fromEntries(placeOrders(rows(...orders), 'x', i));

describe('placeOrders', () => {
  it('only touches the moved row when it fits', () => {
    expect(at([1, 2, 3], 1)).toEqual({ x: 1.5 });
    expect(at([1, 2, 3], 0)).toEqual({ x: 0 });
    expect(at([1, 2, 3], 3)).toEqual({ x: 4 });
    expect(at([], 0)).toEqual({ x: 1 });
  });
  it('numbers everything afresh between rows with the same order', () => {
    expect(at([1, 4, 4, 9], 2)).toEqual({ b: 2, x: 3, d: 5 });
  });
  it('does so too when the numbers have run out of room', () => {
    const tight = 1 + Number.EPSILON;
    expect(at([1, tight], 1)).toEqual({ x: 2, b: 3 });
  });
});
