import { expect, it } from 'vitest';
import { canonical, digest } from '../src/canonical';

it('canonicalizes nested object keys while preserving array order and scalar values', () => {
  expect(JSON.stringify(canonical({ z: [{ b: 2, a: 1 }, null], a: false })))
    .toBe('{"a":false,"z":[{"a":1,"b":2},null]}');
});

it('makes reordered arguments equivalent but detects changed values and array order', async () => {
  const a = { supplier: 1, lines: [{ product: 2, quantity: 3 }] };
  expect(await digest({ lines: [{ quantity: 3, product: 2 }], supplier: 1 })).toBe(await digest(a));
  expect(await digest({ ...a, supplier: 2 })).not.toBe(await digest(a));
  expect(await digest([1, 2])).not.toBe(await digest([2, 1]));
  expect(await digest(null)).toMatch(/^[a-f0-9]{64}$/);
});

it('accepts depth 16 and rejects deeper confirmation arguments before hashing', async () => {
  let value: unknown = 'leaf';
  for (let depth = 0; depth < 16; depth++) value = { child: value };
  expect(() => canonical(value)).not.toThrow();
  expect(() => canonical({ child: value })).toThrow('Invalid confirmation arguments.');
  await expect(digest({ child: value })).rejects.toThrow('Invalid confirmation arguments.');
});
