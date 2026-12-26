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
    '<path fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" d="M6.9 8.8l4.4 6.4M11.3 8.8l-4.4 6.4M15.9 8.6v6.6M13.8 13.3l2.1 2.1 2.1-2.1"/>' +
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
      title: result.title,
      baseName: result.baseName,
      markdown: result.markdown,
      images: result.images,
    });
    result.pending = !!(resp && resp.pending);
    if (resp && resp.ok && resp.pending) {
      toast('Pick where to save in the new tab');
    } else if (resp && resp.ok) {
      toast('Saved ' + resp.path + (result.images.length ? ' + ' + result.images.length + ' image(s)' : ''));
    } else {
      throw new Error((resp && resp.error) || 'Download failed');
    }
    return result;
  }

  function makeButton(article) {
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
    return wrap;
  }

  /** The post an element belongs to; an Article's read view is part of its post. */
  function ownerArticle(el) {
    let a = el.closest('article');
    while (a && a.getAttribute('data-testid') === 'twitterArticleReadView' && a.parentElement) {
      const outer = a.parentElement.closest('article');
      if (!outer) break;
      a = outer;
    }
    return a;
  }

  /**
   * Put a button in every action bar of this post (not of a quoted post).
   * X Articles have two bars: one under the title and one at the end.
   */
  function addButtons(article) {
    const bars = Array.from(article.querySelectorAll('[role="group"]')).filter(
      (g) =>
        ownerArticle(g) === article &&
        g.querySelector('[data-testid="reply"], [data-testid="like"], [data-testid="unlike"], [data-testid="retweet"]')
    );
    for (const bar of bars) {
      if (bar.querySelector(':scope > .' + BTN_CLASS + '-wrap')) continue;
      bar.appendChild(makeButton(article));
    }
  }

  function scan() {
    for (const a of X2MD.tweetArticles()) addButtons(a);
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
      .then((r) => sendResponse({ ok: true, title: r.title, images: r.images.length, pending: r.pending }))
      .catch((err) => {
        toast('Export failed: ' + err.message, true);
        sendResponse({ ok: false, error: err.message });
      });
    return true;
  });
})();
