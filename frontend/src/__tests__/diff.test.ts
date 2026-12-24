import { diffLines } from '@/lib/diff';

it('does not count an unchanged last line as changed', () => {
  expect(diffLines('one\ntwo words\nthree', 'one\ntwo birds\nthree\nfour').stats).toEqual({ additions: 2, removals: 1, unchanged: 2 });
  expect(diffLines('same\r\ntext', 'same\ntext\n').identical).toBe(true);
});
