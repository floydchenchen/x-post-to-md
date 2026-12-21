/*
 * background.js — saves the Markdown file (and images) with chrome.downloads,
 * and forwards the toolbar / keyboard shortcut to the page.
 */
'use strict';

function cleanPart(s) {
  return (s || '')
    .replace(/[\u0000-\u001f\\/:*?"<>|~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|[. ]+$/g, '') || 'x-post';
}

function toDataUrl(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return 'data:text/markdown;charset=utf-8;base64,' + btoa(bin);
}

function download(opts) {
  return new Promise((resolve, reject) => {
    chrome.downloads.download(Object.assign({ saveAs: false, conflictAction: 'overwrite' }, opts), (id) => {
      if (chrome.runtime.lastError || id === undefined) {
        reject(new Error((chrome.runtime.lastError && chrome.runtime.lastError.message) || 'download failed'));
      } else {
        resolve(id);
      }
    });
  });
}

async function saveExport(msg) {
  const root = (msg.folder || '').split('/').map(cleanPart).filter(Boolean).join('/');
  const base = cleanPart(msg.baseName);
  const hasImages = msg.images && msg.images.length > 0;
  // With images: one folder per post (post.md + images/). Without: just the .md file.
  const dir = [root, hasImages ? base : ''].filter(Boolean).join('/');
  const mdPath = (dir ? dir + '/' : '') + base + '.md';

  await download({ url: toDataUrl(msg.markdown), filename: mdPath });

  const failed = [];
  if (hasImages) {
    await Promise.all(
      msg.images.map((img) =>
        download({ url: img.url, filename: dir + '/' + img.name }).catch(() => failed.push(img.url))
      )
    );
  }
  return { ok: true, path: mdPath, failed };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== 'x2md-download') return;
  saveExport(msg)
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, error: err.message }));
  return true;
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'export-page') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.id) chrome.tabs.sendMessage(tab.id, { type: 'x2md-export-page', mode: 'download' }).catch(() => {});
});
