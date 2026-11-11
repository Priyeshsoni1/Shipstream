const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

const shortId = (id) => String(id).slice(0, 8).toUpperCase();
const inr = (amount, currency = 'INR') =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(Number(amount));

const STATUS_COPY = {
  PICKED_UP: { title: 'Picked up', line: 'Your parcel has been picked up by the courier.' },
  IN_TRANSIT: { title: 'In transit', line: 'Your parcel is on its way.' },
  OUT_FOR_DELIVERY: { title: 'Out for delivery', line: 'Your parcel will reach you today.' },
  FAILED_ATTEMPT: {
    title: 'Delivery attempt failed',
    line: 'We could not deliver your parcel. We will try again.',
  },
  DELIVERED: { title: 'Delivered', line: 'Your parcel has been delivered. Enjoy!' },
  RTO: {
    title: 'Returning to seller',
    line: 'After repeated failed attempts, your parcel is being returned.',
  },
};

function layout({ heading, intro, rows = [], cta }) {
  const rowsHtml = rows
    .map(
      ([k, v]) =>
        `<tr><td style="padding:6px 0;color:#6b7280;font-size:14px">${esc(k)}</td><td style="padding:6px 0;text-align:right;font-size:14px;color:#111827;font-weight:600">${esc(v)}</td></tr>`,
    )
    .join('');
  const ctaHtml = cta
    ? `<a href="${esc(cta.href)}" style="display:inline-block;margin-top:20px;background:#2457d6;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:600;font-size:14px">${esc(cta.label)}</a>`
    : '';
  return `<!doctype html><html><body style="margin:0;background:#f3f4f6;font-family:Inter,Segoe UI,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 8px 30px rgba(17,24,39,.08)">
<tr><td style="background:#1a2232;border-bottom:4px solid #f2a900;padding:22px 28px;color:#fff;font-weight:800;font-size:18px;letter-spacing:.3px">ShipStream</td></tr>
<tr><td style="padding:28px">
<h1 style="margin:0 0 8px;font-size:22px;color:#111827">${esc(heading)}</h1>
<p style="margin:0 0 18px;color:#374151;font-size:15px;line-height:1.55">${esc(intro)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e5e7eb;border-bottom:1px solid #e5e7eb;padding:8px 0">${rowsHtml}</table>
${ctaHtml}
</td></tr>
<tr><td style="padding:16px 28px;background:#f9fafb;color:#9ca3af;font-size:12px">You are receiving this because you placed an order on ShipStream (demo project).</td></tr>
</table></td></tr></table></body></html>`;
}

const text = (heading, intro, rows) =>
  [heading, '', intro, '', ...rows.map(([k, v]) => `${k}: ${v}`)].join('\n');

/** Template registry: name → (payload, ctx) => { subject, html, text } */
export const templates = {
  ORDER_CONFIRMED(p, { appUrl }) {
    const rows = [
      ['Order', `#${shortId(p.orderId)}`],
      ['Items', String(p.items.reduce((n, i) => n + i.quantity, 0))],
      ['Total', inr(p.totalAmount, p.currency)],
      ['Ship to', `${p.shippingAddress.city}, ${p.shippingAddress.state}`],
    ];
    const heading = 'Your order is confirmed';
    const intro = 'Good news — the stock is reserved and your order is being packed.';
    return {
      subject: `Order #${shortId(p.orderId)} confirmed`,
      html: layout({
        heading,
        intro,
        rows,
        cta: { label: 'View order', href: `${appUrl}/orders/${p.orderId}` },
      }),
      text: text(heading, intro, rows),
    };
  },
  ORDER_CANCELLED(p, { appUrl }) {
    const rows = [
      ['Order', `#${shortId(p.orderId)}`],
      ['Reason', p.reason],
    ];
    const heading = 'Your order was cancelled';
    const intro = 'Any amount charged will be refunded to the original payment method.';
    return {
      subject: `Order #${shortId(p.orderId)} cancelled`,
      html: layout({
        heading,
        intro,
        rows,
        cta: { label: 'View order', href: `${appUrl}/orders/${p.orderId}` },
      }),
      text: text(heading, intro, rows),
    };
  },
  SHIPMENT_CREATED(p, { appUrl }) {
    const rows = [
      ['Order', `#${shortId(p.orderId)}`],
      ['Carrier', p.carrier],
      ['Tracking number', p.trackingNumber],
    ];
    const heading = 'Your shipment is ready';
    const intro = 'A shipping label has been created. You can follow your parcel live.';
    return {
      subject: `Shipment ${p.trackingNumber} created`,
      html: layout({
        heading,
        intro,
        rows,
        cta: { label: 'Track parcel', href: `${appUrl}/track/${p.trackingNumber}` },
      }),
      text: text(heading, intro, rows),
    };
  },
  SHIPMENT_UPDATE(p, { appUrl }) {
    const copy = STATUS_COPY[p.toStatus] ?? { title: p.toStatus, line: 'Your shipment status changed.' };
    const rows = [
      ['Tracking number', p.trackingNumber],
      ['Status', copy.title],
      ['Location', p.location ?? '—'],
    ];
    return {
      subject: `${copy.title}: ${p.trackingNumber}`,
      html: layout({
        heading: copy.title,
        intro: copy.line,
        rows,
        cta: { label: 'Track parcel', href: `${appUrl}/track/${p.trackingNumber}` },
      }),
      text: text(copy.title, copy.line, rows),
    };
  },
};

export function render(template, payload, ctx) {
  const fn = templates[template];
  if (!fn) throw new Error(`Unknown template ${template}`);
  return fn(payload, ctx);
}
