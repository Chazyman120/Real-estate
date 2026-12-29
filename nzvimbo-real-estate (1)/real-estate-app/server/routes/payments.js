'use strict';
const db = require('../db');
const { sendJson, readJsonBody } = require('../util');
const { PROVIDERS } = require('../payments/providers');
const { LEAD_UNLOCK_PACK_SIZE } = require('../config');

const PURPOSES = ['listing_fee', 'deposit', 'full_payment', 'lead_unlock_pack'];

// Shared by the generic /api/payments endpoint and by routes/leads.js
// (buying an unlock pack is just a payment with purpose = 'lead_unlock_pack').
async function createAndInitiatePayment({ user, provider, purpose, amount, currency, listing_id }) {
  if (!PROVIDERS[provider]) {
    return { error: `provider must be one of ${Object.keys(PROVIDERS).join(', ')}` };
  }
  if (!PURPOSES.includes(purpose)) {
    return { error: `purpose must be one of ${PURPOSES.join(', ')}` };
  }
  if (!amount || amount <= 0) {
    return { error: 'amount must be a positive number' };
  }

  const info = db.prepare(
    `INSERT INTO payments (user_id, listing_id, provider, purpose, amount, currency, status)
     VALUES (?, ?, ?, ?, ?, ?, 'pending')`
  ).run(user.id, listing_id || null, provider, purpose, Number(amount), currency || 'USD');

  const paymentRow = db.prepare('SELECT * FROM payments WHERE id = ?').get(info.lastInsertRowid);

  let result;
  try {
    result = await PROVIDERS[provider].initiate(paymentRow);
  } catch (err) {
    db.prepare("UPDATE payments SET status = 'failed', updated_at = datetime('now') WHERE id = ?")
      .run(paymentRow.id);
    return { error: err.message, paymentRow: { ...paymentRow, status: 'failed' } };
  }

  db.prepare(
    `UPDATE payments SET status = ?, provider_ref = ?, updated_at = datetime('now') WHERE id = ?`
  ).run(result.status, result.provider_ref || null, paymentRow.id);

  const updated = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentRow.id);
  return { paymentRow: updated, note: result.note || null };
}

// Central place that applies a status change to a payment and triggers any
// side effect that depends on it (currently: activating a lead-unlock pack).
// Used by both the provider webhook and the admin "mark completed" action.
function setPaymentStatus(paymentId, status) {
  const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
  if (!payment) return null;

  db.prepare("UPDATE payments SET status = ?, updated_at = datetime('now') WHERE id = ?")
    .run(status, paymentId);

  if (payment.purpose === 'lead_unlock_pack' && status === 'completed') {
    const pack = db.prepare('SELECT * FROM landlord_unlock_packs WHERE payment_id = ?').get(paymentId);
    if (pack && !pack.activated_at) {
      db.prepare(
        `UPDATE landlord_unlock_packs
         SET credits_total = ?, credits_remaining = ?, activated_at = datetime('now')
         WHERE id = ?`
      ).run(LEAD_UNLOCK_PACK_SIZE, LEAD_UNLOCK_PACK_SIZE, pack.id);
    }
  }

  return db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
}

// POST /api/payments — initiate a payment
async function initiate(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const body = await readJsonBody(req);
  const { provider, purpose, amount, currency, listing_id } = body;

  const result = await createAndInitiatePayment({ user: ctx.user, provider, purpose, amount, currency, listing_id });
  if (result.error && !result.paymentRow) return sendJson(res, 400, { error: result.error });
  if (result.error) return sendJson(res, 502, { error: result.error, payment: result.paymentRow });
  sendJson(res, 201, { payment: result.paymentRow, note: result.note });
}

// GET /api/payments/mine
async function mine(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const rows = db.prepare('SELECT * FROM payments WHERE user_id = ? ORDER BY created_at DESC')
    .all(ctx.user.id);
  sendJson(res, 200, { payments: rows });
}

// POST /api/payments/:id/webhook — where a real provider notifies you of
// completion. Wire your provider's webhook signature verification here
// before trusting the payload in production — this endpoint currently
// trusts whatever status it's given, which is fine for local testing only.
async function webhook(req, res, ctx) {
  const body = await readJsonBody(req);
  const existing = db.prepare('SELECT status FROM payments WHERE id = ?').get(ctx.params.id);
  if (!existing) return sendJson(res, 404, { error: 'Payment not found' });
  const status = ['completed', 'failed', 'pending'].includes(body.status) ? body.status : existing.status;
  setPaymentStatus(ctx.params.id, status);
  sendJson(res, 200, { ok: true });
}

module.exports = { initiate, mine, webhook, createAndInitiatePayment, setPaymentStatus };
