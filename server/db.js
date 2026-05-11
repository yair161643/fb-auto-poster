'use strict';
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');
const POSTS_FILE = path.join(DATA_DIR, 'posts.json');
const COOKIES_FILE = path.join(DATA_DIR, 'cookies.json');
const LOGS_FILE = path.join(DATA_DIR, 'logs.json');

// Ensure data directory exists
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// ===== Generic read/write =====
function readJson(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

// ===== Posts =====
function getPosts() { return readJson(POSTS_FILE, []); }

function getPost(id) { return getPosts().find(p => p.id === id) || null; }

function savePost(post) {
  const posts = getPosts();
  const idx = posts.findIndex(p => p.id === post.id);
  if (idx !== -1) posts[idx] = post;
  else posts.unshift(post);
  writeJson(POSTS_FILE, posts);
}

function updatePost(id, changes) {
  const posts = getPosts();
  const idx = posts.findIndex(p => p.id === id);
  if (idx === -1) return null;
  posts[idx] = { ...posts[idx], ...changes };
  writeJson(POSTS_FILE, posts);
  return posts[idx];
}

function updatePostResult(postId, groupId, status, message) {
  const posts = getPosts();
  const post = posts.find(p => p.id === postId);
  if (!post) return;
  const existing = post.results.find(r => r.groupId === groupId);
  if (existing) { existing.status = status; existing.message = message; existing.time = new Date().toISOString(); }
  else post.results.push({ groupId, status, message, time: new Date().toISOString() });
  writeJson(POSTS_FILE, posts);
}

function deletePost(id) {
  const posts = getPosts();
  const idx = posts.findIndex(p => p.id === id);
  if (idx === -1) return false;
  posts.splice(idx, 1);
  writeJson(POSTS_FILE, posts);
  return true;
}

// ===== Cookies =====
function getCookies() { return readJson(COOKIES_FILE, []); }

function saveCookies(cookies) {
  writeJson(COOKIES_FILE, cookies);
}

// ===== Logs =====
const MAX_LOGS = 200;

function getLogs() { return readJson(LOGS_FILE, []); }

function addLog(message, level = 'info') {
  const logs = getLogs();
  logs.unshift({ time: new Date().toISOString(), message, level });
  if (logs.length > MAX_LOGS) logs.splice(MAX_LOGS);
  writeJson(LOGS_FILE, logs);
  console.log(`[${level.toUpperCase()}] ${message}`);
}

module.exports = { getPosts, getPost, savePost, updatePost, updatePostResult, deletePost, getCookies, saveCookies, getLogs, addLog };
