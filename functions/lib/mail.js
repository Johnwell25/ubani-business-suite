/* Order emails through Resend (https://resend.com). With no key set, emails are skipped, never faked. */
const aed = fils => `AED ${(fils / 100).toLocaleString('en-AE', { minimumFractionDigits: fils % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function send({ apiKey, from }, to, subject, html) {
  if (!apiKey || apiKey === 'none' || !to) return { skipped: true };
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [to], subject, html }),
  });
  if (!r.ok) throw new Error(`email ${r.status}`);
  return { sent: true };
}

function orderConfirmation(cfg, o) {
  const first = esc((o.customer.name || '').split(' ')[0] || 'there');
  const rows = o.lines.map(l => `<tr><td style="padding:6px 0">${esc(l.number)} ${esc(l.name)} × ${l.qty}</td><td style="text-align:right">${aed(l.price * l.qty)}</td></tr>`).join('');
  const how = o.fulfilment.type === 'pickup'
    ? 'Collect it at the boutique in Flamingo Mall, Al Zorah, Ajman, any day from 10:00 to 22:00. Bring this email or your order number.'
    : 'We deliver by courier in about two business days. You will get the tracking number by email when it leaves.';
  const html = `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#1c110a">
    <p style="letter-spacing:.3em;font-size:13px">UBANI</p>
    <h1 style="font-weight:400;font-size:24px">Thank you, ${first}.</h1>
    <p>Your order <b>${esc(o.number)}</b> is confirmed.</p>
    <table style="width:100%;border-collapse:collapse;border-top:1px solid #ddd;border-bottom:1px solid #ddd">${rows}
      ${o.discount ? `<tr><td>Discount</td><td style="text-align:right">−${aed(o.discount)}</td></tr>` : ''}
      <tr><td>Delivery</td><td style="text-align:right">${o.deliveryFee ? aed(o.deliveryFee) : 'Free'}</td></tr>
      <tr><td style="padding:8px 0"><b>Total</b></td><td style="text-align:right"><b>${aed(o.total)}</b></td></tr></table>
    <p>${how}</p>
    ${o.gift && o.gift.is ? '<p>Gift order: we include your message with the bottle.</p>' : ''}
    <p style="color:#777;font-size:13px">Not for you? Bring it back while the scent is still above the line on the shoulder for full store credit.</p>
  </div>`;
  return send(cfg, o.customer.email, `Your UBANI order ${o.number}`, html);
}

module.exports = { send, orderConfirmation, aed };
