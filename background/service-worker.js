'use strict';

// ===== Constants =====
const ALARM_PREFIX = 'post_';
const CHECK_INTERVAL_MIN = 1;

// ===== Startup =====
chrome.runtime.onInstalled.addListener(() => {
  log('FB Auto Poster מותקן', 'info');
  chrome.alarms.create('scheduler_tick', { periodInMinutes: CHECK_INTERVAL_MIN });
  rescheduleAll();
});

chrome.runtime.onStartup.addListener(() => {
  log('FB Auto Poster הופעל', 'info');
  rescheduleAll();
});

// ===== Message Handler =====
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  switch (msg.type) {
    case 'SCHEDULE_POST':
      schedulePost(msg.post);
      sendResponse({ ok: true });
      break;
    case 'CANCEL_POST':
      cancelPost(msg.postId);
      sendResponse({ ok: true });
      break;
    case 'PAUSE_ALL':
      pauseAllPosts();
      sendResponse({ ok: true });
      break;
    case 'SEND_COOKIES_TO_SERVER':
      sendCookiesToServer(msg.serverUrl, msg.apiKey)
        .then(r => sendResponse(r))
        .catch(e => sendResponse({ ok: false, error: e.message }));
      return true; // async
    case 'LOG':
      relayToPopup(msg);
      break;
  }
  return false;
});

// ===== Alarm Handler =====
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'scheduler_tick') {
    await checkAndRunDuePosts();
    return;
  }
  if (alarm.name.startsWith(ALARM_PREFIX)) {
    const postId = alarm.name.slice(ALARM_PREFIX.length);
    await runPost(postId);
  }
});

// ===== Schedule a Post =====
async function schedulePost(post) {
  const runAt = post.schedule?.runAt;
  if (!runAt) return;

  // If cloud server is configured — sync post there and let server handle timing
  const cloudConfig = await getCloudConfig();
  if (cloudConfig) {
    const synced = await syncPostToCloud(post, cloudConfig);
    if (synced) {
      log(`פוסט ${post.id} סונכרן לשרת הענן`, 'info');
      return; // Server handles the schedule, not local alarms
    }
    log('סנכרון לשרת ענן נכשל — מתזמן מקומית', 'warning');
  }

  // Fallback: local alarm scheduling
  const delayMs = new Date(runAt).getTime() - Date.now();
  if (delayMs < 0) {
    log(`פוסט ${post.id} — זמן פרסום עבר, מפרסם עכשיו`, 'warning');
    await runPost(post.id);
    return;
  }

  const delayMins = Math.max(0.1, delayMs / 60000);
  chrome.alarms.create(`${ALARM_PREFIX}${post.id}`, { delayInMinutes: delayMins });
  log(`פוסט ${post.id} תוזמן מקומית ל-${new Date(runAt).toLocaleString('he-IL')}`, 'info');
}

// ===== Cloud: Get Config =====
async function getCloudConfig() {
  const data = await chrome.storage.local.get(['serverUrl', 'apiKey']);
  if (data.serverUrl && data.apiKey) return data;
  return null;
}

// ===== Cloud: Sync Post to Server =====
async function syncPostToCloud(post, { serverUrl, apiKey }) {
  try {
    const res = await fetch(`${serverUrl}/api/posts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify({ text: post.text, groups: post.groups, schedule: post.schedule }),
      signal: AbortSignal.timeout(10000)
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ===== Cloud: Send Facebook Cookies =====
async function sendCookiesToServer(serverUrl, apiKey) {
  // Get all Facebook cookies from the browser
  const cookies = await chrome.cookies.getAll({ domain: 'facebook.com' });
  const mCookies = await chrome.cookies.getAll({ domain: '.facebook.com' });
  const allCookies = [...cookies, ...mCookies];

  if (!allCookies.length) {
    return { ok: false, error: 'לא נמצאו cookies של פייסבוק — יש להתחבר לפייסבוק תחילה' };
  }

  const res = await fetch(`${serverUrl}/api/auth/cookies`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
    body: JSON.stringify({ cookies: allCookies }),
    signal: AbortSignal.timeout(10000)
  });

  if (!res.ok) return { ok: false, error: `שגיאת שרת: ${res.status}` };
  return { ok: true, count: allCookies.length };
}

// ===== Run Post (local — when no cloud or cloud unreachable) =====
async function runPost(postId) {
  const data = await chrome.storage.local.get('scheduledPosts');
  const posts = data.scheduledPosts || [];
  const post = posts.find(p => p.id === postId);
  if (!post || post.status === 'done' || post.status === 'paused') return;

  post.status = 'running';
  await chrome.storage.local.set({ scheduledPosts: posts });
  notifyPopup({ type: 'POST_STATUS_UPDATE', postId, status: 'running' });
  log(`מתחיל פרסום מקומי פוסט ${postId}`, 'info');

  let successCount = 0;
  let failCount = 0;
  const delay = (post.schedule?.delay || 15) * 1000;

  for (let i = 0; i < post.groups.length; i++) {
    const group = post.groups[i];
    if (i > 0) await sleep(delay);

    try {
      log(`פרסום בקבוצה "${group.name}"...`, 'info');
      const result = await postToFacebookGroupLocal(post.text, group.url);
      if (result.success) {
        successCount++;
        notifyPopup({ type: 'POST_STATUS_UPDATE', postId, groupId: group.id, status: 'success', message: 'פורסם' });
        log(`✓ פורסם בקבוצה "${group.name}"`, 'success');
      } else {
        failCount++;
        notifyPopup({ type: 'POST_STATUS_UPDATE', postId, groupId: group.id, status: 'error', message: result.error });
        log(`✗ נכשל "${group.name}": ${result.error}`, 'error');
      }
    } catch (err) {
      failCount++;
      notifyPopup({ type: 'POST_STATUS_UPDATE', postId, groupId: group.id, status: 'error', message: err.message });
      log(`✗ שגיאה "${group.name}": ${err.message}`, 'error');
    }
  }

  const finalStatus = failCount === 0 ? 'done' : successCount === 0 ? 'error' : 'partial';
  post.status = finalStatus;

  if (post.schedule?.type === 'recurring') {
    const next = calculateNextRun(post.schedule.days, post.schedule.time);
    if (next) {
      post.schedule.nextRun = next;
      post.schedule.runAt = new Date(next).getTime();
      post.status = 'pending';
      schedulePost(post);
      log(`פוסט ${postId} מתוזמן מחדש ל-${new Date(next).toLocaleString('he-IL')}`, 'info');
    }
  }

  const statsData = await chrome.storage.local.get('stats');
  const stats = statsData.stats || { total: 0, success: 0, failed: 0, pending: 0 };
  stats.success += successCount;
  stats.failed += failCount;
  stats.pending = Math.max(0, stats.pending - post.groups.length);

  const freshData = await chrome.storage.local.get('scheduledPosts');
  const freshPosts = freshData.scheduledPosts || [];
  const idx = freshPosts.findIndex(p => p.id === postId);
  if (idx !== -1) freshPosts[idx] = post;
  await chrome.storage.local.set({ scheduledPosts: freshPosts, stats });

  notifyPopup({ type: 'POST_STATUS_UPDATE', postId, status: finalStatus });
  log(`פרסום הסתיים: ${successCount} הצליחו, ${failCount} נכשלו`, finalStatus === 'done' ? 'success' : 'warning');
}

// ===== Post via Local Tab (content script) =====
async function postToFacebookGroupLocal(text, groupUrl) {
  let tab;
  try {
    tab = await chrome.tabs.create({ url: groupUrl, active: false });
    await waitForTabLoad(tab.id);
    await sleep(2000);

    const result = await chrome.tabs.sendMessage(tab.id, { type: 'POST_TO_GROUP', text, groupUrl });
    return result || { success: false, error: 'אין תגובה מ-content script' };
  } catch (err) {
    return { success: false, error: err.message };
  } finally {
    if (tab) {
      await sleep(3000);
      chrome.tabs.remove(tab.id).catch(() => {});
    }
  }
}

// ===== Wait for Tab to Load =====
function waitForTabLoad(tabId) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error('timeout waiting for tab'));
    }, 30000);
    function listener(id, info) {
      if (id === tabId && info.status === 'complete') {
        clearTimeout(timeout);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}

// ===== Check Due Posts =====
async function checkAndRunDuePosts() {
  const data = await chrome.storage.local.get('scheduledPosts');
  const posts = data.scheduledPosts || [];
  const now = Date.now();
  for (const post of posts) {
    if (post.status !== 'pending') continue;
    const runAt = post.schedule?.runAt ? new Date(post.schedule.runAt).getTime() : null;
    if (runAt && runAt <= now) {
      await runPost(post.id);
      await sleep(2000);
    }
  }
}

// ===== Reschedule All on Startup =====
async function rescheduleAll() {
  const data = await chrome.storage.local.get('scheduledPosts');
  const posts = data.scheduledPosts || [];
  for (const post of posts) {
    if (post.status === 'pending' && post.schedule?.runAt) {
      await schedulePost(post);
    }
  }
}

// ===== Cancel Post =====
async function cancelPost(postId) {
  chrome.alarms.clear(`${ALARM_PREFIX}${postId}`);

  // Also cancel on cloud if configured
  const cloudConfig = await getCloudConfig();
  if (cloudConfig) {
    fetch(`${cloudConfig.serverUrl}/api/posts/${postId}`, {
      method: 'DELETE',
      headers: { 'x-api-key': cloudConfig.apiKey }
    }).catch(() => {});
  }

  const data = await chrome.storage.local.get('scheduledPosts');
  const posts = (data.scheduledPosts || []).filter(p => p.id !== postId);
  await chrome.storage.local.set({ scheduledPosts: posts });
  log(`פוסט ${postId} בוטל`, 'info');
}

// ===== Pause All =====
async function pauseAllPosts() {
  chrome.alarms.getAll(alarms => {
    alarms.filter(a => a.name.startsWith(ALARM_PREFIX)).forEach(a => chrome.alarms.clear(a.name));
  });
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

// ===== Utilities =====
function notifyPopup(msg) { chrome.runtime.sendMessage(msg).catch(() => {}); }
function relayToPopup(msg) { chrome.runtime.sendMessage(msg).catch(() => {}); }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function log(message, level = 'info') {
  console.log(`[FB Auto Poster SW] [${level.toUpperCase()}]`, message);
  notifyPopup({ type: 'LOG', message, level });
}
