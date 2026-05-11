'use strict';
const cron = require('node-cron');
const db = require('./db');
const poster = require('./poster');

// Active cron jobs: postId → task
const activeTasks = new Map();

// ===== Init: reschedule all pending posts on startup =====
function init() {
  db.addLog('Scheduler initializing...', 'info');

  // Tick every minute — catch any overdue posts
  cron.schedule('* * * * *', checkDuePosts);

  const posts = db.getPosts();
  let rescheduled = 0;
  posts.forEach(post => {
    if (post.status === 'pending' && post.schedule?.runAt) {
      schedulePost(post);
      rescheduled++;
    }
  });
  db.addLog(`Scheduler ready — ${rescheduled} posts rescheduled`, 'info');
}

// ===== Schedule a single post =====
function schedulePost(post) {
  const runAt = post.schedule?.runAt;
  if (!runAt) return;

  const ms = new Date(runAt).getTime() - Date.now();

  if (ms <= 0) {
    // Already overdue — run immediately
    db.addLog(`Post ${post.id} overdue by ${Math.abs(Math.round(ms / 1000))}s — running now`, 'warning');
    runPostNow(post.id);
    return;
  }

  // Cancel any existing timer for this post
  cancelPost(post.id);

  const timer = setTimeout(() => runPostNow(post.id), ms);
  activeTasks.set(post.id, { type: 'timeout', ref: timer });

  db.addLog(`Post ${post.id} scheduled in ${Math.round(ms / 1000)}s (${new Date(runAt).toLocaleString('he-IL')})`, 'info');
}

// ===== Check for overdue posts every minute =====
async function checkDuePosts() {
  const posts = db.getPosts();
  const now = Date.now();
  for (const post of posts) {
    if (post.status !== 'pending') continue;
    const runAt = post.schedule?.runAt ? new Date(post.schedule.runAt).getTime() : null;
    if (runAt && runAt <= now && !activeTasks.has(post.id)) {
      db.addLog(`Cron tick caught overdue post ${post.id}`, 'warning');
      await runPostNow(post.id);
    }
  }
}

// ===== Execute a post =====
async function runPostNow(postId) {
  const post = db.getPost(postId);
  if (!post) return;
  if (post.status !== 'pending') return;

  cancelPost(postId); // remove timer if exists

  db.addLog(`Starting post ${postId} — ${post.groups.length} groups`, 'info');
  db.updatePost(postId, { status: 'running' });

  const cookies = db.getCookies();
  if (!cookies.length) {
    db.addLog(`Post ${postId} failed — no Facebook cookies stored`, 'error');
    db.updatePost(postId, { status: 'error' });
    return;
  }

  const delay = (post.schedule?.delay || 15) * 1000;
  let successCount = 0;
  let failCount = 0;

  for (let i = 0; i < post.groups.length; i++) {
    const group = post.groups[i];
    if (i > 0) await sleep(delay);

    try {
      db.addLog(`Posting to "${group.name}"...`, 'info');
      const result = await poster.postToGroup(post.text, group.url, cookies);
      if (result.success) {
        successCount++;
        db.updatePostResult(postId, group.id, 'success', 'פורסם');
        db.addLog(`✓ Posted to "${group.name}"`, 'success');
      } else {
        failCount++;
        db.updatePostResult(postId, group.id, 'error', result.error);
        db.addLog(`✗ Failed "${group.name}": ${result.error}`, 'error');
      }
    } catch (err) {
      failCount++;
      db.updatePostResult(postId, group.id, 'error', err.message);
      db.addLog(`✗ Exception "${group.name}": ${err.message}`, 'error');
    }
  }

  // Determine final status
  const finalStatus = failCount === 0 ? 'done' : successCount === 0 ? 'error' : 'partial';

  // Reschedule if recurring
  if (post.schedule?.type === 'recurring') {
    const next = calculateNextRun(post.schedule.days, post.schedule.time);
    if (next) {
      const updated = db.updatePost(postId, {
        status: 'pending',
        schedule: { ...post.schedule, runAt: next, nextRun: next }
      });
      schedulePost(updated);
      db.addLog(`Post ${postId} rescheduled → ${new Date(next).toLocaleString('he-IL')}`, 'info');
      return;
    }
  }

  db.updatePost(postId, { status: finalStatus });
  db.addLog(`Post ${postId} done — ${successCount} ok, ${failCount} failed`, finalStatus === 'done' ? 'success' : 'warning');
}

// ===== Cancel =====
function cancelPost(postId) {
  const task = activeTasks.get(postId);
  if (!task) return;
  if (task.type === 'timeout') clearTimeout(task.ref);
  if (task.type === 'cron') task.ref.stop();
  activeTasks.delete(postId);
}

// ===== Calculate Next Run =====
function calculateNextRun(days, time) {
  if (!days?.length || !time) return null;
  const [h, m] = time.split(':').map(Number);
  const now = new Date();
  for (let i = 1; i <= 8; i++) {
    const d = new Date(now);
    d.setDate(d.getDate() + i);
    d.setHours(h, m, 0, 0);
    if (days.includes(d.getDay())) return d.toISOString();
  }
  return null;
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

module.exports = { init, schedulePost, cancelPost, runPostNow };
