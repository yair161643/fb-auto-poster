'use strict';
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const { v4: uuid } = require('uuid');
const db = require('./db');
const scheduler = require('./scheduler');

const app = express();
const PORT = process.env.PORT || 3000;
const API_KEY = process.env.API_KEY || 'change-this-secret-key';

app.use(cors());
app.use(express.json({ limit: '10mb' }));

// ===== Auth Middleware =====
function auth(req, res, next) {
  const key = req.headers['x-api-key'];
  if (key !== API_KEY) return res.status(401).json({ error: 'Unauthorized' });
  next();
}

// ===== Health Check (public) =====
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

// ===== Facebook Cookies =====
// Extension sends the user's FB session cookies so the server can post on their behalf
app.post('/api/auth/cookies', auth, async (req, res) => {
  const { cookies } = req.body;
  if (!cookies || !Array.isArray(cookies)) return res.status(400).json({ error: 'cookies array required' });
  await db.saveCookies(cookies);
  res.json({ ok: true, count: cookies.length });
});

app.get('/api/auth/cookies/status', auth, (_req, res) => {
  const cookies = db.getCookies();
  const hasFbCookies = cookies.some(c => c.domain && c.domain.includes('facebook'));
  res.json({ hasCookies: hasFbCookies, count: cookies.length });
});

// ===== Posts =====
app.get('/api/posts', auth, (_req, res) => {
  res.json(db.getPosts());
});

app.post('/api/posts', auth, async (req, res) => {
  const { text, groups, schedule } = req.body;
  if (!text || !groups?.length) return res.status(400).json({ error: 'text and groups required' });

  const post = {
    id: uuid(),
    text,
    groups,
    schedule,
    status: 'pending',
    createdAt: new Date().toISOString(),
    results: []
  };

  db.savePost(post);
  scheduler.schedulePost(post);
  res.json({ ok: true, post });
});

app.delete('/api/posts/:id', auth, (req, res) => {
  const removed = db.deletePost(req.params.id);
  if (!removed) return res.status(404).json({ error: 'Not found' });
  scheduler.cancelPost(req.params.id);
  res.json({ ok: true });
});

// Manually trigger a post immediately
app.post('/api/posts/:id/run', auth, async (req, res) => {
  const post = db.getPost(req.params.id);
  if (!post) return res.status(404).json({ error: 'Not found' });
  res.json({ ok: true, message: 'Post triggered' });
  scheduler.runPostNow(post.id); // async, don't await
});

// ===== Stats =====
app.get('/api/stats', auth, (_req, res) => {
  const posts = db.getPosts();
  const stats = posts.reduce((acc, p) => {
    acc.total += p.groups.length;
    p.results.forEach(r => {
      if (r.status === 'success') acc.success++;
      else if (r.status === 'error') acc.failed++;
    });
    if (p.status === 'pending') acc.pending += p.groups.length;
    return acc;
  }, { total: 0, success: 0, failed: 0, pending: 0 });
  res.json(stats);
});

// ===== Logs =====
app.get('/api/logs', auth, (_req, res) => {
  res.json(db.getLogs());
});

// ===== Start =====
app.listen(PORT, () => {
  console.log(`[FB Auto Poster] Server running on port ${PORT}`);
  scheduler.init();
});

module.exports = app;
