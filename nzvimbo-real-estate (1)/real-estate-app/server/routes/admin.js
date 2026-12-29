'use strict';
const db = require('../db');
const { sendJson, publicUser } = require('../util');

function requireAdmin(ctx, res) {
  if (!ctx.user || ctx.user.role !== 'admin') {
    sendJson(res, 403, { error: 'Admin only' });
    return false;
  }
  return true;
}

async function stats(req, res, ctx) {
  if (!requireAdmin(ctx, res)) return;
  const users = db.prepare('SELECT COUNT(*) c FROM users').get().c;
  const listings = db.prepare("SELECT COUNT(*) c FROM listings WHERE status != 'removed'").get().c;
  const pending = db.prepare("SELECT COUNT(*) c FROM listings WHERE status = 'pending'").get().c;
  const payments = db.prepare("SELECT COUNT(*) c, COALESCE(SUM(amount),0) total FROM payments WHERE status = 'completed'").get();
  sendJson(res, 200, {
    users, listings, pending_listings: pending,
    completed_payments: payments.c, completed_payments_total: payments.total,
  });
}

async function listUsers(req, res, ctx) {
  if (!requireAdmin(ctx, res)) return;
  const rows = db.prepare('SELECT * FROM users ORDER BY created_at DESC').all();
  sendJson(res, 200, { users: rows.map(publicUser) });
}

async function listPayments(req, res, ctx) {
  if (!requireAdmin(ctx, res)) return;
  const rows = db.prepare('SELECT * FROM payments ORDER BY created_at DESC').all();
  sendJson(res, 200, { payments: rows });
}

async function moderateListing(req, res, ctx) {
  if (!requireAdmin(ctx, res)) return;
  const { readJsonBody } = require('../util');
  const body = await readJsonBody(req);
  const status = body.status;
  if (!['active', 'pending', 'removed', 'sold', 'rented'].includes(status)) {
    return sendJson(res, 400, { error: 'Invalid status' });
  }
  db.prepare("UPDATE listings SET status = ?, updated_at = datetime('now') WHERE id = ?")
    .run(status, ctx.params.id);
  sendJson(res, 200, { ok: true });
}

// PATCH /api/admin/payments/:id — manually confirm/fail a payment.
// Stands in for a real provider webhook until you have live credentials
// wired into server/payments/providers.js. In production, a confirmed
// EcoCash/OneMoney/PayPal webhook should drive this instead of an admin click.
async function setPaymentStatus(req, res, ctx) {
  if (!requireAdmin(ctx, res)) return;
  const { readJsonBody } = require('../util');
  const { setPaymentStatus } = require('./payments');
  const body = await readJsonBody(req);
  if (!['completed', 'failed', 'pending'].includes(body.status)) {
    return sendJson(res, 400, { error: 'Invalid status' });
  }
  const updated = setPaymentStatus(ctx.params.id, body.status);
  if (!updated) return sendJson(res, 404, { error: 'Payment not found' });
  sendJson(res, 200, { payment: updated });
}

module.exports = { stats, listUsers, listPayments, moderateListing, setPaymentStatus };
