'use strict';

// ===== State =====
let mediaFiles = [];
let groups = [];
let scheduledPosts = [];
let stats = { total: 0, success: 0, failed: 0, pending: 0 };

// ===== Init =====
document.addEventListener('DOMContentLoaded', async () => {
  await loadFromStorage();
  initTabs();
  initPostTab();
  initGroupsTab();
  initScheduleTab();
  initDashboard();
  initCloudTab();
  updateStatusIndicator();
});

// ===== Storage =====
async function loadFromStorage() {
  const data = await chrome.storage.local.get(['groups', 'scheduledPosts', 'stats', 'draftPost']);
  groups = data.groups || [];
  scheduledPosts = data.scheduledPosts || [];
  stats = data.stats || { total: 0, success: 0, failed: 0, pending: 0 };
  if (data.draftPost) restoreDraft(data.draftPost);
}

async function saveToStorage(key, value) {
  await chrome.storage.local.set({ [key]: value });
}

// ===== Tabs =====
function initTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`tab-${target}`).classList.add('active');
    });
  });
}

// ===== Post Tab =====
function initPostTab() {
  const postText = document.getElementById('postText');
  const charCount = document.getElementById('charCount');
  const mediaUpload = document.getElementById('mediaUpload');
  const mediaInput = document.getElementById('mediaInput');
  const mediaPlaceholder = document.getElementById('mediaPlaceholder');
  const mediaPreview = document.getElementById('mediaPreview');
  const savePostBtn = document.getElementById('savePostBtn');

  postText.addEventListener('input', () => {
    charCount.textContent = postText.value.length;
    updatePreview();
    saveDraft();
  });

  mediaUpload.addEventListener('click', (e) => {
    if (!e.target.classList.contains('media-remove')) {
      mediaInput.click();
    }
  });

  mediaInput.addEventListener('change', () => {
    const newFiles = Array.from(mediaInput.files);
    const remaining = 10 - mediaFiles.length;
    const toAdd = newFiles.slice(0, remaining);
    toAdd.forEach(f => mediaFiles.push(f));
    if (newFiles.length > remaining) showToast(`ניתן להעלות עד 10 קבצים בלבד`, 'error');
    renderMediaPreview(mediaPlaceholder, mediaPreview);
    updatePreview();
    mediaInput.value = '';
  });

  savePostBtn.addEventListener('click', savePost);
}

function renderMediaPreview(placeholder, container) {
  if (mediaFiles.length === 0) {
    placeholder.hidden = false;
    container.hidden = true;
    container.innerHTML = '';
    return;
  }
  placeholder.hidden = true;
  container.hidden = false;
  container.innerHTML = '';
  mediaFiles.forEach((file, idx) => {
    const wrap = document.createElement('div');
    wrap.className = 'media-thumb-wrap';

    const url = URL.createObjectURL(file);
    const img = document.createElement('img');
    img.className = 'media-thumb';
    img.src = url;

    const removeBtn = document.createElement('button');
    removeBtn.className = 'media-remove';
    removeBtn.textContent = '×';
    removeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      mediaFiles.splice(idx, 1);
      renderMediaPreview(placeholder, container);
      updatePreview();
    });

    wrap.appendChild(img);
    wrap.appendChild(removeBtn);
    container.appendChild(wrap);
  });
}

function updatePreview() {
  const text = document.getElementById('postText').value;
  const previewBody = document.getElementById('previewBody');
  const previewImages = document.getElementById('previewImages');

  if (text.trim()) {
    previewBody.innerHTML = '';
    previewBody.appendChild(document.createTextNode(text));
  } else {
    previewBody.innerHTML = '<span class="preview-empty">הפוסט יופיע כאן...</span>';
  }

  previewImages.innerHTML = '';
  mediaFiles.slice(0, 4).forEach(file => {
    const img = document.createElement('img');
    img.src = URL.createObjectURL(file);
    previewImages.appendChild(img);
  });
}

function saveDraft() {
  const text = document.getElementById('postText').value;
  saveToStorage('draftPost', { text });
}

function restoreDraft(draft) {
  if (draft.text) {
    const postText = document.getElementById('postText');
    postText.value = draft.text;
    document.getElementById('charCount').textContent = draft.text.length;
    updatePreview();
  }
}

async function savePost() {
  const text = document.getElementById('postText').value.trim();
  if (!text) { showToast('נא להזין תוכן לפוסט', 'error'); return; }

  const selectedGroups = groups.filter(g => g.selected);
  if (selectedGroups.length === 0) {
    showToast('נא לבחור קבוצות בטאב "קבוצות"', 'error');
    return;
  }

  const scheduleConfig = getScheduleConfig();
  const postId = Date.now().toString();

  const newPost = {
    id: postId,
    text,
    mediaCount: mediaFiles.length,
    groups: selectedGroups.map(g => ({ id: g.id, name: g.name, url: g.url })),
    schedule: scheduleConfig,
    status: 'pending',
    createdAt: new Date().toISOString(),
    nextRun: scheduleConfig.nextRun,
    results: []
  };

  scheduledPosts.unshift(newPost);
  stats.total += selectedGroups.length;
  stats.pending += selectedGroups.length;

  await saveToStorage('scheduledPosts', scheduledPosts);
  await saveToStorage('stats', stats);

  chrome.runtime.sendMessage({ type: 'SCHEDULE_POST', post: newPost });

  renderPostsList();
  updateStats();
  addLog(`פוסט חדש נוסף — ${selectedGroups.length} קבוצות`, 'success');
  showToast('הפוסט נשמר ותוזמן בהצלחה!', 'success');
}

// ===== Groups Tab =====
function initGroupsTab() {
  document.getElementById('addGroupBtn').addEventListener('click', addGroup);
  document.getElementById('selectAllBtn').addEventListener('click', () => setAllGroupsSelected(true));
  document.getElementById('deselectAllBtn').addEventListener('click', () => setAllGroupsSelected(false));
  document.getElementById('groupSearch').addEventListener('input', renderGroupsList);
  renderGroupsList();
}

async function addGroup() {
  const nameInput = document.getElementById('newGroupName');
  const urlInput = document.getElementById('newGroupUrl');
  const name = nameInput.value.trim();
  const url = urlInput.value.trim();

  if (!name) { showToast('נא להזין שם קבוצה', 'error'); return; }
  if (!url || !url.includes('facebook.com')) {
    showToast('נא להזין קישור תקין לקבוצת פייסבוק', 'error');
    return;
  }

  const group = {
    id: Date.now().toString(),
    name,
    url: normalizeGroupUrl(url),
    selected: true,
    addedAt: new Date().toISOString()
  };

  groups.push(group);
  await saveToStorage('groups', groups);
  nameInput.value = '';
  urlInput.value = '';
  renderGroupsList();
  showToast(`קבוצה "${name}" נוספה`, 'success');
}

function normalizeGroupUrl(url) {
  try {
    const u = new URL(url.startsWith('http') ? url : 'https://' + url);
    return u.origin + u.pathname.replace(/\/$/, '');
  } catch {
    return url;
  }
}

function setAllGroupsSelected(val) {
  groups.forEach(g => g.selected = val);
  saveToStorage('groups', groups);
  renderGroupsList();
}

function renderGroupsList() {
  const list = document.getElementById('groupsList');
  const query = document.getElementById('groupSearch').value.toLowerCase();
  const filtered = groups.filter(g => g.name.toLowerCase().includes(query) || g.url.toLowerCase().includes(query));

  if (filtered.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <svg width="40" height="40" viewBox="0 0 24 24" fill="currentColor" opacity="0.3"><path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3z"/></svg>
        <p>${groups.length === 0 ? 'אין קבוצות שמורות' : 'לא נמצאו תוצאות'}</p>
        <p class="empty-hint">${groups.length === 0 ? 'הוסף קבוצות בעזרת הטופס למעלה' : 'נסה מילות חיפוש אחרות'}</p>
      </div>`;
    updateSelectedCount();
    return;
  }

  list.innerHTML = '';
  filtered.forEach(group => {
    const item = document.createElement('div');
    item.className = `group-item${group.selected ? ' selected' : ''}`;
    item.innerHTML = `
      <input type="checkbox" class="group-checkbox" ${group.selected ? 'checked' : ''} data-id="${group.id}" />
      <div class="group-info">
        <div class="group-name">${escapeHtml(group.name)}</div>
        <div class="group-url">${escapeHtml(group.url)}</div>
      </div>
      <button class="group-delete" data-id="${group.id}" title="מחק קבוצה">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>
      </button>`;

    item.querySelector('.group-checkbox').addEventListener('change', (e) => {
      const g = groups.find(x => x.id === e.target.dataset.id);
      if (g) { g.selected = e.target.checked; saveToStorage('groups', groups); renderGroupsList(); }
    });

    item.querySelector('.group-delete').addEventListener('click', async (e) => {
      const id = e.currentTarget.dataset.id;
      groups = groups.filter(x => x.id !== id);
      await saveToStorage('groups', groups);
      renderGroupsList();
      showToast('קבוצה הוסרה', 'success');
    });

    list.appendChild(item);
  });

  updateSelectedCount();
}

function updateSelectedCount() {
  const count = groups.filter(g => g.selected).length;
  document.getElementById('selectedCount').textContent = count;
}

// ===== Schedule Tab =====
function initScheduleTab() {
  const schedOnce = document.getElementById('schedOnce');
  const schedRecurring = document.getElementById('schedRecurring');
  const onceGroup = document.getElementById('onceGroup');
  const recurringGroup = document.getElementById('recurringGroup');
  const delayRange = document.getElementById('delayRange');
  const delayVal = document.getElementById('delayVal');
  const saveBtn = document.getElementById('saveScheduleBtn');

  schedOnce.addEventListener('change', () => {
    onceGroup.style.display = 'block';
    recurringGroup.style.display = 'none';
  });
  schedRecurring.addEventListener('change', () => {
    onceGroup.style.display = 'none';
    recurringGroup.style.display = 'block';
  });

  delayRange.addEventListener('input', () => {
    delayVal.textContent = delayRange.value;
  });

  saveBtn.addEventListener('click', async () => {
    const postText = document.getElementById('postText').value.trim();
    if (!postText) {
      showToast('נא ליצור פוסט תחילה', 'error');
      document.querySelector('[data-tab="post"]').click();
      return;
    }
    const selectedGroups = groups.filter(g => g.selected);
    if (selectedGroups.length === 0) {
      showToast('נא לבחור קבוצות תחילה', 'error');
      document.querySelector('[data-tab="groups"]').click();
      return;
    }
    await savePost();
    showToast('תזמון הופעל בהצלחה!', 'success');
  });

  const now = new Date();
  now.setMinutes(now.getMinutes() + 5);
  document.getElementById('scheduleDateTime').value = now.toISOString().slice(0, 16);
}

function getScheduleConfig() {
  const isOnce = document.getElementById('schedOnce').checked;
  const delay = parseInt(document.getElementById('delayRange').value);
  const randomize = document.getElementById('randomizeTime').checked;

  if (isOnce) {
    const dt = document.getElementById('scheduleDateTime').value;
    return { type: 'once', runAt: dt ? new Date(dt).getTime() : Date.now() + 60000, nextRun: dt, delay, randomize };
  }

  const days = Array.from(document.querySelectorAll('.day-chip input:checked')).map(el => parseInt(el.value));
  const time = document.getElementById('scheduleTime').value;
  const freq = document.getElementById('scheduleFreq').value;

  const nextRun = calculateNextRun(days, time);
  return { type: 'recurring', days, time, freq, delay, randomize, nextRun, runAt: nextRun };
}

function calculateNextRun(days, time) {
  if (!days.length || !time) return null;
  const [h, m] = time.split(':').map(Number);
  const now = new Date();
  for (let i = 0; i <= 7; i++) {
    const d = new Date(now);
    d.setDate(d.getDate() + i);
    d.setHours(h, m, 0, 0);
    const dayOfWeek = d.getDay();
    if (days.includes(dayOfWeek) && d > now) {
      return d.toISOString();
    }
  }
  return null;
}

// ===== Dashboard =====
function initDashboard() {
  document.getElementById('pauseAllBtn').addEventListener('click', pauseAll);
  document.getElementById('clearDoneBtn').addEventListener('click', clearDone);
  document.getElementById('clearLogBtn').addEventListener('click', () => {
    document.getElementById('logBody').innerHTML = '';
  });

  renderPostsList();
  updateStats();

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'POST_STATUS_UPDATE') {
      updatePostStatus(msg.postId, msg.groupId, msg.status, msg.message);
    }
    if (msg.type === 'LOG') {
      addLog(msg.message, msg.level);
    }
  });
}

function renderPostsList() {
  const list = document.getElementById('postsList');
  if (scheduledPosts.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <svg width="40" height="40" viewBox="0 0 24 24" fill="currentColor" opacity="0.3"><path d="M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z"/></svg>
        <p>אין פרסומים מתוזמנים</p>
        <p class="empty-hint">צור פוסט חדש ותזמן אותו</p>
      </div>`;
    return;
  }

  list.innerHTML = '';
  scheduledPosts.slice(0, 20).forEach(post => {
    const item = document.createElement('div');
    item.className = 'post-item';
    item.dataset.id = post.id;
    const statusClass = post.status === 'done' ? 'success' : post.status === 'error' ? 'error' : post.status === 'running' ? 'running' : 'pending';
    const statusLabel = { pending: 'ממתין', done: 'הושלם', error: 'נכשל', running: 'פועל...' }[post.status] || post.status;
    const nextRun = post.schedule?.nextRun ? formatDateTime(post.schedule.nextRun) : '—';

    item.innerHTML = `
      <div class="post-status-dot ${statusClass}"></div>
      <div class="post-info">
        <div class="post-text-preview">${escapeHtml(post.text.slice(0, 60))}${post.text.length > 60 ? '...' : ''}</div>
        <div class="post-meta">${statusLabel} · ${post.groups.length} קבוצות · הבא: ${nextRun}</div>
      </div>
      <div class="post-actions">
        <button class="post-action-btn delete" data-id="${post.id}" title="מחק">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12z"/></svg>
        </button>
      </div>`;

    item.querySelector('.delete').addEventListener('click', async () => {
      chrome.runtime.sendMessage({ type: 'CANCEL_POST', postId: post.id });
      scheduledPosts = scheduledPosts.filter(p => p.id !== post.id);
      await saveToStorage('scheduledPosts', scheduledPosts);
      renderPostsList();
      showToast('פוסט בוטל', 'success');
    });

    list.appendChild(item);
  });
}

function updateStats() {
  document.getElementById('statTotal').textContent = stats.total;
  document.getElementById('statSuccess').textContent = stats.success;
  document.getElementById('statFailed').textContent = stats.failed;
  document.getElementById('statPending').textContent = stats.pending;
}

async function pauseAll() {
  chrome.runtime.sendMessage({ type: 'PAUSE_ALL' });
  scheduledPosts.forEach(p => { if (p.status === 'pending') p.status = 'paused'; });
  await saveToStorage('scheduledPosts', scheduledPosts);
  renderPostsList();
  addLog('כל הפרסומים הושהו', 'warning');
  showToast('כל הפרסומים הושהו', 'success');
}

async function clearDone() {
  scheduledPosts = scheduledPosts.filter(p => p.status !== 'done' && p.status !== 'error');
  await saveToStorage('scheduledPosts', scheduledPosts);
  renderPostsList();
  showToast('פרסומים שהושלמו נמחקו', 'success');
}

function updatePostStatus(postId, groupId, status, message) {
  const post = scheduledPosts.find(p => p.id === postId);
  if (!post) return;
  if (groupId) {
    let result = post.results.find(r => r.groupId === groupId);
    if (!result) { result = { groupId, status, message }; post.results.push(result); }
    else { result.status = status; result.message = message; }
  } else {
    post.status = status;
  }
  if (status === 'success') { stats.success++; stats.pending = Math.max(0, stats.pending - 1); }
  if (status === 'error') { stats.failed++; stats.pending = Math.max(0, stats.pending - 1); }
  saveToStorage('scheduledPosts', scheduledPosts);
  saveToStorage('stats', stats);
  renderPostsList();
  updateStats();
}

function addLog(message, level = 'info') {
  const logBody = document.getElementById('logBody');
  const entry = document.createElement('div');
  entry.className = `log-entry log-${level}`;
  entry.dataset.time = new Date().toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  entry.appendChild(document.createTextNode(message));
  logBody.insertBefore(entry, logBody.firstChild);
  while (logBody.children.length > 50) logBody.removeChild(logBody.lastChild);
}

function updateStatusIndicator() {
  const hasPending = scheduledPosts.some(p => p.status === 'pending' || p.status === 'running');
  const dot = document.getElementById('statusDot');
  const text = document.getElementById('statusText');
  if (hasPending) {
    dot.className = 'status-dot active';
    text.textContent = 'פעיל';
  } else {
    dot.className = 'status-dot';
    text.textContent = 'לא פעיל';
  }
}

// ===== Cloud Tab =====
function initCloudTab() {
  const serverUrlInput = document.getElementById('serverUrl');
  const apiKeyInput = document.getElementById('apiKey');
  const saveServerBtn = document.getElementById('saveServerBtn');
  const testConnectionBtn = document.getElementById('testConnectionBtn');
  const sendCookiesBtn = document.getElementById('sendCookiesBtn');
  const toggleApiKey = document.getElementById('toggleApiKey');

  // Load saved server config
  chrome.storage.local.get(['serverUrl', 'apiKey'], (data) => {
    if (data.serverUrl) serverUrlInput.value = data.serverUrl;
    if (data.apiKey) apiKeyInput.value = data.apiKey;
    if (data.serverUrl && data.apiKey) {
      sendCookiesBtn.disabled = false;
      checkServerConnection(data.serverUrl, data.apiKey);
    }
  });

  // Toggle API key visibility
  toggleApiKey.addEventListener('click', () => {
    apiKeyInput.type = apiKeyInput.type === 'password' ? 'text' : 'password';
  });

  // Save server settings
  saveServerBtn.addEventListener('click', async () => {
    const url = serverUrlInput.value.trim().replace(/\/$/, '');
    const key = apiKeyInput.value.trim();
    if (!url) { showToast('נא להזין כתובת שרת', 'error'); return; }
    if (!key) { showToast('נא להזין API Key', 'error'); return; }

    await chrome.storage.local.set({ serverUrl: url, apiKey: key });
    sendCookiesBtn.disabled = false;
    showToast('הגדרות שרת נשמרו', 'success');
    checkServerConnection(url, key);
  });

  // Test connection
  testConnectionBtn.addEventListener('click', async () => {
    const url = serverUrlInput.value.trim().replace(/\/$/, '');
    const key = apiKeyInput.value.trim();
    if (!url || !key) { showToast('נא למלא כתובת ו-API Key תחילה', 'error'); return; }
    testConnectionBtn.textContent = '...';
    testConnectionBtn.disabled = true;
    await checkServerConnection(url, key);
    testConnectionBtn.textContent = 'בדוק';
    testConnectionBtn.disabled = false;
  });

  // Send Facebook cookies to server
  sendCookiesBtn.addEventListener('click', async () => {
    const { serverUrl, apiKey } = await chrome.storage.local.get(['serverUrl', 'apiKey']);
    if (!serverUrl || !apiKey) { showToast('נא לשמור הגדרות שרת תחילה', 'error'); return; }

    sendCookiesBtn.disabled = true;
    sendCookiesBtn.textContent = 'שולח...';

    try {
      // Ask service worker to extract and send FB cookies
      const result = await chrome.runtime.sendMessage({ type: 'SEND_COOKIES_TO_SERVER', serverUrl, apiKey });
      if (result?.ok) {
        updateCookieStatus(true, result.count);
        showToast(`${result.count} cookies נשלחו לשרת`, 'success');
      } else {
        showToast(result?.error || 'שגיאה בשליחת cookies', 'error');
      }
    } catch (err) {
      showToast('שגיאה: ' + err.message, 'error');
    } finally {
      sendCookiesBtn.disabled = false;
      sendCookiesBtn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M17 7l-1.41 1.41L18.17 11H8v2h10.17l-2.58 2.58L17 17l5-5zM4 5h8V3H4c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h8v-2H4V5z"/></svg>שלח Cookies לשרת`;
    }
  });
}

async function checkServerConnection(serverUrl, apiKey) {
  const banner = document.getElementById('cloudBanner');
  const title = document.getElementById('cloudBannerTitle');
  const sub = document.getElementById('cloudBannerSub');

  try {
    const res = await fetch(`${serverUrl}/health`, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    // Also check cookies status
    const cookiesRes = await fetch(`${serverUrl}/api/auth/cookies/status`, {
      headers: { 'x-api-key': apiKey },
      signal: AbortSignal.timeout(6000)
    });
    const cookiesData = cookiesRes.ok ? await cookiesRes.json() : null;

    banner.className = 'cloud-banner connected';
    title.textContent = 'מחובר לשרת';
    sub.textContent = cookiesData?.hasCookies ? `Cookies פעילים (${cookiesData.count})` : 'נדרש לשלוח Cookies';
    updateCookieStatus(cookiesData?.hasCookies, cookiesData?.count);
  } catch (err) {
    banner.className = 'cloud-banner error';
    title.textContent = 'שרת לא זמין';
    sub.textContent = err.message.includes('timeout') ? 'timeout — בדוק שהשרת פועל' : err.message;
  }
}

function updateCookieStatus(hasCookies, count) {
  const el = document.getElementById('cookieStatus');
  const titleEl = document.getElementById('cookieTitle');
  const subEl = document.getElementById('cookieSub');
  if (hasCookies) {
    el.className = 'cookie-status has-cookies';
    titleEl.textContent = `Cookies פעילים${count ? ` (${count})` : ''}`;
    subEl.textContent = 'השרת יכול לפרסם בשמך גם כשהמחשב כבוי';
  } else {
    el.className = 'cookie-status';
    titleEl.textContent = 'Cookies לא נשלחו';
    subEl.textContent = 'השרת צריך את ה-session שלך כדי לפרסם';
  }
}

// ===== Helpers =====
function escapeHtml(str) {
  const d = document.createElement('div');
  d.appendChild(document.createTextNode(str));
  return d.innerHTML;
}

function formatDateTime(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('he-IL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch { return iso; }
}

function showToast(msg, type = 'info') {
  const toast = document.getElementById('toast');
  toast.textContent = msg;
  toast.className = `toast show${type !== 'info' ? ' ' + type : ''}`;
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => { toast.className = 'toast'; }, 3000);
}
