'use strict';
const db = require('../db');
const { sendJson, readJsonBody } = require('../util');

// POST /api/messages — send an inquiry about a listing
async function send(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const body = await readJsonBody(req);
  const { listing_id, recipient_id, body: text } = body;
  if (!recipient_id || !text) {
    return sendJson(res, 400, { error: 'recipient_id and body are required' });
  }
  const info = db.prepare(
    `INSERT INTO messages (listing_id, sender_id, recipient_id, body)
     VALUES (?, ?, ?, ?)`
  ).run(listing_id || null, ctx.user.id, recipient_id, text);
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(info.lastInsertRowid);
  sendJson(res, 201, { message: row });
}

// GET /api/messages/thread/:userId?listing_id=
async function thread(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const otherId = Number(ctx.params.userId);
  const clauses = [
    '((sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?))',
  ];
  const params = [ctx.user.id, otherId, otherId, ctx.user.id];
  if (ctx.query.listing_id) {
    clauses.push('listing_id = ?');
    params.push(Number(ctx.query.listing_id));
  }
  const rows = db.prepare(
    `SELECT * FROM messages WHERE ${clauses.join(' AND ')} ORDER BY created_at ASC`
  ).all(...params);
  sendJson(res, 200, { messages: rows });
}

// GET /api/messages/inbox — list conversation partners with last message
async function inbox(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const rows = db.prepare(
    `SELECT m.*,
       CASE WHEN m.sender_id = ? THEN m.recipient_id ELSE m.sender_id END AS other_user_id
     FROM messages m
     WHERE m.sender_id = ? OR m.recipient_id = ?
     ORDER BY m.created_at DESC`
  ).all(ctx.user.id, ctx.user.id, ctx.user.id);

  const seen = new Set();
  const conversations = [];
  for (const m of rows) {
    if (seen.has(m.other_user_id)) continue;
    seen.add(m.other_user_id);
    const other = db.prepare('SELECT id, name, role FROM users WHERE id = ?').get(m.other_user_id);
    conversations.push({ with: other, lastMessage: m });
  }
  sendJson(res, 200, { conversations });
}

module.exports = { send, thread, inbox };
