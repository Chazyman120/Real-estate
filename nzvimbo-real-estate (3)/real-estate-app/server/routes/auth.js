'use strict';
const db = require('../db');
const { hashPassword, verifyPassword, createSession, destroySession } = require('../auth');
const { sendJson, readJsonBody, publicUser } = require('../util');

const VALID_ROLES = ['buyer', 'seller', 'agent', 'landlord', 'admin'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function register(req, res) {
  const body = await readJsonBody(req);
  const { name, email, phone, password, role } = body;

  if (!name || !email || !password) {
    return sendJson(res, 400, { error: 'name, email and password are required' });
  }
  if (!EMAIL_RE.test(email)) {
    return sendJson(res, 400, { error: 'Invalid email address' });
  }
  if (password.length < 8) {
    return sendJson(res, 400, { error: 'Password must be at least 8 characters' });
  }
  const finalRole = VALID_ROLES.includes(role) && role !== 'admin' ? role : 'buyer';

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email.toLowerCase());
  if (existing) {
    return sendJson(res, 409, { error: 'An account with that email already exists' });
  }

  const { hash, salt } = hashPassword(password);
  const info = db.prepare(
    `INSERT INTO users (name, email, phone, password_hash, password_salt, role)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(name, email.toLowerCase(), phone || null, hash, salt, finalRole);

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
  const token = createSession(user.id);
  sendJson(res, 201, { token, user: publicUser(user) });
}

async function login(req, res) {
  const body = await readJsonBody(req);
  const { email, password } = body;
  if (!email || !password) {
    return sendJson(res, 400, { error: 'email and password are required' });
  }
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase());
  if (!user || !verifyPassword(password, user.password_salt, user.password_hash)) {
    return sendJson(res, 401, { error: 'Invalid email or password' });
  }
  const token = createSession(user.id);
  sendJson(res, 200, { token, user: publicUser(user) });
}

async function logout(req, res, ctx) {
  if (ctx.token) destroySession(ctx.token);
  sendJson(res, 200, { ok: true });
}

async function me(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  sendJson(res, 200, { user: publicUser(ctx.user) });
}

module.exports = { register, login, logout, me };
