/*
 * content.js — adds a "Markdown" button to every post on x.com and handles
 * export requests from the popup / keyboard shortcut.
 */
(function () {
  'use strict';

  const BTN_CLASS = 'x2md-btn';
  const DEFAULTS = { imageMode: 'local', thread: true, frontMatter: true, folder: 'X Posts' };

  const ICON =
    '<svg viewBox="0 0 24 24" width="18.75" height="18.75" aria-hidden="true">' +
    '<path fill="currentColor" d="M3 5.5A2.5 2.5 0 0 1 5.5 3h13A2.5 2.5 0 0 1 21 5.5v13a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 18.5v-13zM5.5 5a.5.5 0 0 0-.5.5v13a.5.5 0 0 0 .5.5h13a.5.5 0 0 0 .5-.5v-13a.5.5 0 0 0-.5-.5h-13z"/>' +
    '<path fill="currentColor" d="M6.5 15.5v-7h1.8l1.7 2.3 1.7-2.3h1.8v7h-1.8v-4.4l-1.7 2.2-1.7-2.2v4.4H6.5zM16.2 15.7l-2.6-3h1.7V8.5h1.8v4.2H18.8l-2.6 3z"/>' +
    '</svg>';

  function getSettings() {
    return new Promise((resolve) => {
      try {
        chrome.storage.sync.get(DEFAULTS, (s) => resolve(Object.assign({}, DEFAULTS, s || {})));
      } catch (_) {
        resolve(Object.assign({}, DEFAULTS));
      }
    });
  }

  function toast(msg, isError) {
    let el = document.getElementById('x2md-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'x2md-toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.className = isError ? 'x2md-error' : '';
    el.style.opacity = '1';
    clearTimeout(el._t);
    el._t = setTimeout(() => (el.style.opacity = '0'), 3500);
  }

  /** Expand "Show more" on long posts so the full text is exported. */
  async function expandShowMore(article) {
    const more = article.querySelectorAll('[data-testid="tweet-text-show-more-link"]');
    let clicked = false;
    for (const m of more) {
      if (m.tagName === 'BUTTON') {
        m.click();
        clicked = true;
      }
    }
    if (clicked) await new Promise((r) => setTimeout(r, 400));
  }

  async function runExport(article, mode) {
    const settings = await getSettings();
    if (article) await expandShowMore(article);
    const result = X2MD.exportPost(article, settings);

    if (mode === 'copy') {
      await navigator.clipboard.writeText(result.markdown);
      toast('Markdown copied to clipboard');
      return result;
    }

    const resp = await chrome.runtime.sendMessage({
      type: 'x2md-download',
      folder: settings.folder,
      baseName: result.baseName,
      markdown: result.markdown,
      images: result.images,
    });
    if (resp && resp.ok) {
      toast('Saved ' + resp.path + (result.images.length ? ' + ' + result.images.length + ' image(s)' : ''));
    } else {
      throw new Error((resp && resp.error) || 'Download failed');
    }
    return result;
  }

  function addButton(article) {
    if (article.querySelector(':scope .' + BTN_CLASS)) return;
    // The action bar of this post (not of a quoted post).
    const groups = Array.from(article.querySelectorAll('[role="group"]')).filter((g) => g.closest('article') === article);
    const bar = groups[groups.length - 1];
    if (!bar) return;

    const wrap = document.createElement('div');
    wrap.className = BTN_CLASS + '-wrap';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = BTN_CLASS;
    btn.title = 'Save as Markdown (Shift+click: copy)';
    btn.setAttribute('aria-label', 'Save as Markdown');
    btn.innerHTML = ICON;
    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      btn.disabled = true;
      try {
        await runExport(article, e.shiftKey ? 'copy' : 'download');
      } catch (err) {
        console.error('[x2md]', err);
        toast('Export failed: ' + err.message, true);
      } finally {
        btn.disabled = false;
      }
    });
    wrap.appendChild(btn);
    bar.appendChild(wrap);
  }

  function scan() {
    for (const a of X2MD.tweetArticles()) addButton(a);
  }

  let pending = false;
  new MutationObserver(() => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      scan();
    });
  }).observe(document.documentElement, { childList: true, subtree: true });
  scan();

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || msg.type !== 'x2md-export-page') return;
    runExport(null, msg.mode)
      .then((r) => sendResponse({ ok: true, title: r.title, images: r.images.length }))
      .catch((err) => {
        toast('Export failed: ' + err.message, true);
        sendResponse({ ok: false, error: err.message });
      });
    return true;
  });
})();
