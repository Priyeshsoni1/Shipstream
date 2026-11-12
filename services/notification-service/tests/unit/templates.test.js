import { render, templates } from '../../src/templates/index.js';
import { backoffSeconds, EVENT_TEMPLATES } from '../../src/services/notificationService.js';

const ctx = { appUrl: 'https://shipstream.example' };

describe('email templates', () => {
  test('every consumed event maps to a template', () => {
    for (const t of Object.values(EVENT_TEMPLATES)) expect(templates[t]).toBeDefined();
  });

  test('order confirmed renders totals and a link', () => {
    const out = render(
      'ORDER_CONFIRMED',
      {
        orderId: 'abcdef12-0000-4000-8000-000000000000',
        items: [{ quantity: 2 }, { quantity: 1 }],
        totalAmount: '2499.00',
        currency: 'INR',
        shippingAddress: { city: 'Pune', state: 'MH' },
      },
      ctx,
    );
    expect(out.subject).toBe('Order #ABCDEF12 confirmed');
    expect(out.html).toContain('https://shipstream.example/orders/abcdef12');
    expect(out.text).toContain('Items: 3');
  });

  test('user-controlled values are HTML-escaped', () => {
    const out = render('ORDER_CANCELLED', { orderId: 'x', reason: '<script>alert(1)</script>' }, ctx);
    expect(out.html).not.toContain('<script>');
    expect(out.html).toContain('&lt;script&gt;');
  });

  test('shipment updates use friendly copy', () => {
    const out = render(
      'SHIPMENT_UPDATE',
      { trackingNumber: 'SS0000000000', toStatus: 'RTO', location: 'Hub' },
      ctx,
    );
    expect(out.subject).toBe('Returning to seller: SS0000000000');
  });

  test('unknown template throws', () => {
    expect(() => render('NOPE', {}, ctx)).toThrow(/Unknown template/);
  });
});

describe('send backoff', () => {
  test('grows exponentially and is capped at one hour', () => {
    expect([1, 2, 3].map(backoffSeconds)).toEqual([10, 20, 40]);
    expect(backoffSeconds(20)).toBe(3600);
  });
});
