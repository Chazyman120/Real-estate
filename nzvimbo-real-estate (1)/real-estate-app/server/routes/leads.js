'use strict';
const db = require('../db');
const { sendJson, readJsonBody } = require('../util');
const { createAndInitiatePayment } = require('./payments');
const {
  LEAD_UNLOCK_PACK_SIZE,
  LEAD_UNLOCK_PACK_PRICE,
  LEAD_UNLOCK_PACK_CURRENCY,
} = require('../config');

function maskName(name) {
  if (!name) return name;
  return name.trim().split(/\s+/)
    .map(part => part[0] + '*'.repeat(Math.max(1, part.length - 1)))
    .join(' ');
}

function maskPhone(phone) {
  if (!phone) return phone;
  const digits = phone.replace(/\s+/g, '');
  if (digits.length <= 4) return '*'.repeat(digits.length);
  return '*'.repeat(digits.length - 4) + digits.slice(-4);
}

// What the landlord sees before spending a credit on this lead: proof that
// someone applied, with no personal detail actually readable.
function presentLead(lead) {
  if (lead.status === 'unlocked') return lead;
  return {
    ...lead,
    full_name: maskName(lead.full_name),
    phone: maskPhone(lead.phone),
    next_of_kin_name: lead.next_of_kin_name ? maskName(lead.next_of_kin_name) : null,
    next_of_kin_phone: lead.next_of_kin_phone ? maskPhone(lead.next_of_kin_phone) : null,
    current_location: lead.current_location ? '•••••• (unlock to view)' : null,
    occupation: lead.occupation ? '•••••• (unlock to view)' : null,
  };
}

function creditsRemaining(landlordId) {
  const row = db.prepare(
    `SELECT COALESCE(SUM(credits_remaining), 0) AS c FROM landlord_unlock_packs WHERE landlord_id = ?`
  ).get(landlordId);
  return row.c;
}

// POST /api/leads — a tenant applies/inquires on a listing
async function create(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const body = await readJsonBody(req);
  const {
    listing_id, full_name, phone, current_location,
    occupation, next_of_kin_name, next_of_kin_phone,
  } = body;

  if (!listing_id || !full_name || !phone) {
    return sendJson(res, 400, { error: 'listing_id, full_name and phone are required' });
  }

  const listing = db.prepare('SELECT * FROM listings WHERE id = ?').get(listing_id);
  if (!listing) return sendJson(res, 404, { error: 'Listing not found' });
  if (listing.owner_id === ctx.user.id) {
    return sendJson(res, 400, { error: "You can't apply to your own listing" });
  }
  if (!listing.owner_id) {
    return sendJson(res, 400, {
      error: 'This listing came from an external site — use the original listing link to apply.',
    });
  }

  const info = db.prepare(
    `INSERT INTO leads
      (listing_id, landlord_id, tenant_user_id, full_name, phone,
       current_location, occupation, next_of_kin_name, next_of_kin_phone)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    listing_id, listing.owner_id, ctx.user.id, full_name, phone,
    current_location || null, occupation || null,
    next_of_kin_name || null, next_of_kin_phone || null
  );

  const row = db.prepare('SELECT * FROM leads WHERE id = ?').get(info.lastInsertRowid);
  // Tenant sees their own submission unmasked (it's their own data).
  sendJson(res, 201, { lead: row });
}

// GET /api/leads/mine — landlord's incoming applications (masked unless unlocked)
async function mine(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const rows = db.prepare(
    `SELECT l.*, li.title AS listing_title FROM leads l
     JOIN listings li ON li.id = l.listing_id
     WHERE l.landlord_id = ? ORDER BY l.created_at DESC`
  ).all(ctx.user.id);
  sendJson(res, 200, {
    leads: rows.map(presentLead),
    credits_remaining: creditsRemaining(ctx.user.id),
  });
}

// GET /api/leads/credits
async function credits(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  sendJson(res, 200, {
    remaining: creditsRemaining(ctx.user.id),
    pack_size: LEAD_UNLOCK_PACK_SIZE,
    pack_price: LEAD_UNLOCK_PACK_PRICE,
    pack_currency: LEAD_UNLOCK_PACK_CURRENCY,
  });
}

// POST /api/leads/:id/unlock — spend 1 credit to reveal this one applicant
async function unlock(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(ctx.params.id);
  if (!lead) return sendJson(res, 404, { error: 'Lead not found' });
  if (lead.landlord_id !== ctx.user.id) return sendJson(res, 403, { error: 'Not your lead' });
  if (lead.status === 'unlocked') return sendJson(res, 200, { lead, credits_remaining: creditsRemaining(ctx.user.id) });

  // Spend from the oldest pack that still has credits.
  const pack = db.prepare(
    `SELECT * FROM landlord_unlock_packs
     WHERE landlord_id = ? AND credits_remaining > 0
     ORDER BY created_at ASC LIMIT 1`
  ).get(ctx.user.id);

  if (!pack) {
    return sendJson(res, 402, {
      error: 'No unlock credits remaining. Buy an unlock pack to view this applicant\u2019s details.',
    });
  }

  db.prepare('UPDATE landlord_unlock_packs SET credits_remaining = credits_remaining - 1 WHERE id = ?')
    .run(pack.id);
  db.prepare(
    `UPDATE leads SET status = 'unlocked', unlocked_via_pack_id = ?, unlocked_at = datetime('now') WHERE id = ?`
  ).run(pack.id, lead.id);

  const updated = db.prepare('SELECT * FROM leads WHERE id = ?').get(lead.id);
  sendJson(res, 200, { lead: updated, credits_remaining: creditsRemaining(ctx.user.id) });
}

// POST /api/leads/packs — buy a pack of LEAD_UNLOCK_PACK_SIZE unlock credits
async function buyPack(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const body = await readJsonBody(req);
  const { provider } = body;

  const result = await createAndInitiatePayment({
    user: ctx.user,
    provider,
    purpose: 'lead_unlock_pack',
    amount: LEAD_UNLOCK_PACK_PRICE,
    currency: LEAD_UNLOCK_PACK_CURRENCY,
  });
  if (result.error && !result.paymentRow) return sendJson(res, 400, { error: result.error });
  if (result.error) return sendJson(res, 502, { error: result.error, payment: result.paymentRow });

  const packInfo = db.prepare(
    `INSERT INTO landlord_unlock_packs (landlord_id, payment_id, credits_total, credits_remaining)
     VALUES (?, ?, 0, 0)`
  ).run(ctx.user.id, result.paymentRow.id);

  sendJson(res, 201, {
    payment: result.paymentRow,
    pack_id: packInfo.lastInsertRowid,
    pack_size: LEAD_UNLOCK_PACK_SIZE,
    note: result.note || 'This pack activates once the payment status is confirmed completed.',
  });
}

module.exports = { create, mine, credits, unlock, buyPack };
