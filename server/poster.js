'use strict';
const puppeteer = require('puppeteer');
const db = require('./db');

// ===== Main Entry Point =====
async function postToGroup(text, groupUrl, cookies) {
  let browser;
  try {
    browser = await launchBrowser();
    const page = await browser.newPage();

    await setFacebookCookies(page, cookies);
    await page.goto(groupUrl, { waitUntil: 'networkidle2', timeout: 30000 });
    await sleep(2000);

    // Verify we're logged in
    const isLoggedIn = await checkLoggedIn(page);
    if (!isLoggedIn) {
      return { success: false, error: 'לא מחובר לפייסבוק — יש לשלוח cookies מחדש' };
    }

    await openComposer(page);
    await sleep(1500);
    await typeText(page, text);
    await sleep(800);
    await clickPost(page);
    await sleep(3000);

    // Verify post appeared
    const posted = await verifyPost(page, text);
    return { success: true, posted };
  } catch (err) {
    db.addLog(`Puppeteer error: ${err.message}`, 'error');
    return { success: false, error: err.message };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

// ===== Launch Browser =====
function launchBrowser() {
  return puppeteer.launch({
    headless: 'new',
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-accelerated-2d-canvas',
      '--disable-gpu',
      '--window-size=1280,800',
      '--lang=he-IL,he',
    ],
    defaultViewport: { width: 1280, height: 800 }
  });
}

// ===== Inject Facebook Cookies =====
async function setFacebookCookies(page, cookies) {
  await page.goto('https://www.facebook.com', { waitUntil: 'domcontentloaded', timeout: 15000 });

  const formattedCookies = cookies
    .filter(c => c.domain && (c.domain.includes('facebook.com') || c.domain.includes('.facebook.com')))
    .map(c => ({
      name: c.name,
      value: c.value,
      domain: c.domain.startsWith('.') ? c.domain : '.' + c.domain.replace(/^https?:\/\//, ''),
      path: c.path || '/',
      secure: c.secure || false,
      httpOnly: c.httpOnly || false,
      sameSite: c.sameSite || 'None',
      ...(c.expirationDate ? { expires: c.expirationDate } : {})
    }));

  for (const cookie of formattedCookies) {
    await page.setCookie(cookie).catch(() => {});
  }
}

// ===== Check Login Status =====
async function checkLoggedIn(page) {
  try {
    const content = await page.content();
    // If we see the login form it means we're not logged in
    if (content.includes('id="email"') && content.includes('id="pass"')) return false;
    // Check for user-specific elements
    const loggedIn = await page.evaluate(() => {
      return !!(
        document.querySelector('[aria-label="Facebook"]') ||
        document.querySelector('[role="navigation"]') ||
        document.querySelector('div[data-pagelet="LeftRail"]')
      );
    });
    return loggedIn;
  } catch {
    return false;
  }
}

// ===== Open Composer =====
async function openComposer(page) {
  const selectors = [
    '[aria-label="כתוב משהו..."]',
    '[placeholder="כתוב משהו..."]',
    '[aria-label="Write something..."]',
    '[placeholder="Write something..."]',
    '[data-pagelet="GroupInlineComposer"] [role="button"]',
    'div[data-pagelet*="Composer"] [role="button"]',
  ];

  for (const sel of selectors) {
    try {
      const el = await page.$(sel);
      if (el) {
        const visible = await el.isVisible();
        if (visible) {
          await el.click();
          db.addLog(`Composer opened via: ${sel}`, 'info');
          return;
        }
      }
    } catch {}
  }

  // Fallback: look for button by text
  await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('[role="button"], button')];
    const btn = buttons.find(b => {
      const t = b.textContent.trim();
      return t.includes('כתוב משהו') || t.includes('Write something') || t.includes('מה בראשך');
    });
    if (btn) btn.click();
  });

  db.addLog('Composer opened via text search', 'info');
  await sleep(1000);
}

// ===== Type Text =====
async function typeText(page, text) {
  const editorSelectors = [
    'div[contenteditable="true"][role="textbox"]',
    'div[contenteditable="true"][aria-multiline="true"]',
    'div[contenteditable="true"]',
  ];

  let editor = null;
  for (const sel of editorSelectors) {
    try {
      await page.waitForSelector(sel, { timeout: 5000, visible: true });
      editor = await page.$(sel);
      if (editor) break;
    } catch {}
  }

  if (!editor) throw new Error('לא נמצא שדה עריכה');

  await editor.focus();
  await sleep(300);

  // Use clipboard for line-break preservation
  await page.evaluate((t) => {
    const el = document.querySelector('div[contenteditable="true"][role="textbox"], div[contenteditable="true"]');
    if (!el) return;
    el.focus();
    document.execCommand('selectAll');
    document.execCommand('insertText', false, t);
  }, text);

  // Fallback: type char by char
  const content = await page.evaluate(() => {
    const el = document.querySelector('div[contenteditable="true"][role="textbox"], div[contenteditable="true"]');
    return el ? el.textContent : '';
  });

  if (!content.includes(text.slice(0, 30))) {
    await editor.click({ clickCount: 3 });
    await page.keyboard.type(text, { delay: 20 });
  }

  db.addLog('Text entered into composer', 'info');
}

// ===== Click Post Button =====
async function clickPost(page) {
  const buttonSelectors = [
    '[aria-label="פרסם"]',
    '[aria-label="Post"]',
    'div[role="dialog"] [aria-label="פרסם"]',
    'div[role="dialog"] [aria-label="Post"]',
    'div[role="dialog"] button[type="submit"]',
  ];

  for (const sel of buttonSelectors) {
    try {
      const btn = await page.$(sel);
      if (btn) {
        const visible = await btn.isVisible();
        const disabled = await btn.evaluate(el => el.disabled || el.getAttribute('aria-disabled') === 'true');
        if (visible && !disabled) {
          await btn.click();
          db.addLog(`Clicked post button: ${sel}`, 'info');
          return;
        }
      }
    } catch {}
  }

  // Fallback: find by text
  const clicked = await page.evaluate(() => {
    const dialog = document.querySelector('div[role="dialog"]') || document;
    const buttons = [...dialog.querySelectorAll('button, [role="button"]')];
    const btn = buttons.find(b => {
      const t = b.textContent.trim();
      return (t === 'פרסם' || t === 'Post' || t === 'Share') && !b.disabled;
    });
    if (btn) { btn.click(); return true; }
    return false;
  });

  if (!clicked) throw new Error('לא נמצא כפתור פרסום');
  db.addLog('Clicked post button via text fallback', 'info');
}

// ===== Verify Post =====
async function verifyPost(page, text) {
  try {
    // Wait for dialog to close (sign that post was submitted)
    await page.waitForFunction(
      () => !document.querySelector('div[role="dialog"]'),
      { timeout: 8000 }
    );
    return true;
  } catch {
    // Dialog might still be there — check for error messages
    const hasError = await page.evaluate(() => {
      const errorSelectors = ['[data-testid="error-message"]', '.error', '[role="alert"]'];
      return errorSelectors.some(sel => document.querySelector(sel));
    });
    if (hasError) throw new Error('פייסבוק הציג שגיאה לאחר הגשה');
    return true;
  }
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

module.exports = { postToGroup };
