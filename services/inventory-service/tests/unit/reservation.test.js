import { aggregateLines } from '../../src/services/reservationService.js';

describe('reservation line aggregation', () => {
  test('sums duplicate SKUs and sorts by sku id (deadlock-free lock order)', () => {
    const lines = aggregateLines([
      { skuId: 'c', quantity: 1 },
      { skuId: 'a', quantity: 2 },
      { skuId: 'c', quantity: 3 },
      { skuId: 'b', quantity: 1 },
    ]);
    expect(lines).toEqual([
      { skuId: 'a', quantity: 2 },
      { skuId: 'b', quantity: 1 },
      { skuId: 'c', quantity: 4 },
    ]);
  });
});
