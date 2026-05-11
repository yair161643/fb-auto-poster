'use strict';

// ===== Message Listener =====
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'POST_TO_GROUP') {
    postToGroup(msg.text, msg.groupUrl)
      .then(result => sendResponse({ success: true, result }))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true; // async
  }
  if (msg.type === 'PING') {
    sendResponse({ alive: true });
    return false;
  }
});

// ===== Main Post Function =====
async function postToGroup(text, groupUrl) {
  log('מתחיל פרסום בקבוצה: ' + groupUrl);

  // Navigate to group if not already there
  const currentUrl = location.href.replace(/\/$/, '');
  const targetUrl = groupUrl.replace(/\/$/, '');
  if (!currentUrl.startsWith(targetUrl)) {
    log('מנווט לקבוצה...');
    location.href = targetUrl;
    await waitForNavigation();
  }

  await sleep(2500);

  // Find and click the "Write something" / "כתוב משהו" composer trigger
  const composerOpened = await openComposer();
  if (!composerOpened) throw new Error('לא ניתן לפתוח את עורך הפוסטים');

  await sleep(1500);

  // Type the text
  const typed = await typePostText(text);
  if (!typed) throw new Error('לא ניתן להזין טקסט');

  await sleep(800);

  // Click the Post / פרסם button
  const posted = await clickPostButton();
  if (!posted) throw new Error('לא ניתן למצוא את כפתור הפרסום');

  await sleep(2000);
  log('פרסום הושלם בהצלחה');
  return 'success';
}

// ===== Open Composer =====
async function openComposer() {
  // Multiple selectors for different FB UI versions
  const selectors = [
    // Hebrew UI
    '[aria-label="כתוב משהו..."]',
    '[placeholder="כתוב משהו..."]',
    // English UI
    '[aria-label="Write something..."]',
    '[placeholder="Write something..."]',
    // Generic composer triggers
    '[data-testid="status-attachment-mentions-input"]',
    '[role="button"][tabindex="0"].x1i10hfl',
    'div[aria-label*="פוסט"]',
    'div[aria-label*="Post"]',
    // Fallback: any visible composer-like area in the group
    'form[method="POST"] div[role="button"]',
    'div[data-pagelet="GroupInlineComposer"] div[role="button"]',
    'div[data-pagelet*="Composer"] div[role="button"]',
  ];

  for (const sel of selectors) {
    const el = document.querySelector(sel);
    if (el && isVisible(el)) {
      el.click();
      log('פתח עורך עם selector: ' + sel);
      await sleep(1200);
      return true;
    }
  }

  // Try clicking any button-like element containing composer text
  const allButtons = document.querySelectorAll('[role="button"], button');
  for (const btn of allButtons) {
    const text = (btn.textContent || '').trim();
    if ((text.includes('כתוב משהו') || text.includes('Write something') || text.includes('מה בראשך')) && isVisible(btn)) {
      btn.click();
      log('פתח עורך דרך טקסט');
      await sleep(1200);
      return true;
    }
  }

  log('לא נמצא עורך פוסטים, מנסה fallback...');

  // Last resort: click on the page's main composer area
  const composerArea = document.querySelector(
    '[data-pagelet="GroupInlineComposer"], [data-pagelet="FeedComposer"], [aria-label*="composer"], [aria-label*="Composer"]'
  );
  if (composerArea) {
    const clickable = composerArea.querySelector('[role="button"]') || composerArea;
    clickable.click();
    await sleep(1200);
    return true;
  }

  return false;
}

// ===== Type Post Text =====
async function typePostText(text) {
  await sleep(500);

  // Find the active contenteditable or textarea in the dialog/composer
  const editorSelectors = [
    'div[contenteditable="true"][role="textbox"]',
    'div[contenteditable="true"][aria-label*="פוסט"]',
    'div[contenteditable="true"][aria-label*="Post"]',
    'div[contenteditable="true"][aria-multiline="true"]',
    'div[contenteditable="true"]',
    'textarea[name="xhpc_message"]',
  ];

  let editor = null;
  for (const sel of editorSelectors) {
    const candidates = document.querySelectorAll(sel);
    for (const el of candidates) {
      if (isVisible(el) && !el.closest('[aria-hidden="true"]')) {
        editor = el;
        break;
      }
    }
    if (editor) break;
  }

  if (!editor) {
    log('לא נמצא שדה עריכה');
    return false;
  }

  editor.focus();
  await sleep(300);

  // Use clipboard API for reliable text insertion (preserves line breaks)
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      editor.focus();
      document.execCommand('paste');
      await sleep(300);
      if (editor.textContent.includes(text.slice(0, 20))) {
        log('טקסט הוזן בהצלחה דרך clipboard');
        return true;
      }
    } catch { /* fallback */ }
  }

  // Fallback: insertText via execCommand
  editor.focus();
  const inserted = document.execCommand('insertText', false, text);
  if (inserted) {
    log('טקסט הוזן דרך execCommand');
    return true;
  }

  // Fallback: dispatch keyboard events
  editor.focus();
  editor.textContent = '';
  for (const char of text) {
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: char, bubbles: true }));
    editor.dispatchEvent(new InputEvent('input', { data: char, inputType: 'insertText', bubbles: true }));
    editor.dispatchEvent(new KeyboardEvent('keyup', { key: char, bubbles: true }));
  }

  // Set content directly as last resort
  editor.textContent = text;
  editor.dispatchEvent(new Event('input', { bubbles: true }));
  log('טקסט הוזן דרך textContent fallback');
  return true;
}

// ===== Click Post Button =====
async function clickPostButton() {
  await sleep(500);

  const buttonSelectors = [
    // Hebrew
    '[aria-label="פרסם"]',
    'button[type="submit"][aria-label*="פרסם"]',
    // English
    '[aria-label="Post"]',
    'button[type="submit"][aria-label*="Post"]',
    // Generic submit buttons in dialog
    'div[role="dialog"] button[type="submit"]',
    'div[role="dialog"] [role="button"][aria-label*="פרסם"]',
    'div[role="dialog"] [role="button"][aria-label*="Post"]',
  ];

  for (const sel of buttonSelectors) {
    const btn = document.querySelector(sel);
    if (btn && isVisible(btn) && !btn.disabled) {
      btn.click();
      log('לחץ על כפתור פרסום: ' + sel);
      return true;
    }
  }

  // Search all buttons for Post / פרסם text
  const allBtns = document.querySelectorAll('div[role="dialog"] button, div[role="dialog"] [role="button"]');
  for (const btn of allBtns) {
    const t = (btn.textContent || '').trim();
    if ((t === 'פרסם' || t === 'Post' || t === 'Share') && isVisible(btn) && !btn.disabled) {
      btn.click();
      log('לחץ על כפתור פרסום (טקסט)');
      return true;
    }
  }

  return false;
}

// ===== Utilities =====
function isVisible(el) {
  if (!el) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 &&
    getComputedStyle(el).visibility !== 'hidden' &&
    getComputedStyle(el).display !== 'none' &&
    getComputedStyle(el).opacity !== '0';
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitForNavigation() {
  return new Promise(resolve => {
    const observer = new MutationObserver(() => {
      observer.disconnect();
      resolve();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    setTimeout(resolve, 5000); // max wait
  });
}

function log(msg) {
  chrome.runtime.sendMessage({ type: 'LOG', message: msg, level: 'info' }).catch(() => {});
  console.log('[FB Auto Poster]', msg);
}
