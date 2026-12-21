/*
 * background.js — saves the export into the folder the user picked (File System
 * Access API), or into Downloads with chrome.downloads, and forwards the
 * keyboard shortcut to the page.
 */
'use strict';

importScripts('fsstore.js');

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

async function saveToDownloads(msg) {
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

/**
 * Save into the chosen folder when we already have write access to it.
 * Otherwise (first export, or Chrome asks again after a restart) open the
 * save page, where one click picks the folder or grants access, then saves.
 */
async function saveExport(msg, sender) {
  const { saveTo } = await chrome.storage.sync.get({ saveTo: 'folder' });
  if (saveTo === 'downloads') return saveToDownloads(msg);

  try {
    const folder = await X2MDStore.getFolder();
    if (folder && (await X2MDStore.hasPermission(folder, false))) {
      return await X2MDStore.writeExport(folder, msg);
    }
  } catch (err) {
    console.warn('[x2md] direct folder write failed, asking on the save page', err);
  }

  const id = String(Date.now()) + Math.random().toString(36).slice(2, 8);
  await X2MDStore.setJob(id, {
    baseName: msg.baseName,
    markdown: msg.markdown,
    images: msg.images,
    folder: msg.folder,
    title: msg.title || msg.baseName,
    sourceTabId: sender && sender.tab ? sender.tab.id : null,
  });
  await chrome.tabs.create({ url: chrome.runtime.getURL('pages/save.html?job=' + id) });
  return { ok: true, pending: true };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return;
  if (msg.type === 'x2md-download') {
    saveExport(msg, sender)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
  if (msg.type === 'x2md-download-fallback') {
    // From the save page: put this export in Downloads instead.
    X2MDStore.getJob(msg.job)
      .then((job) => saveToDownloads(job))
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'export-page') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.id) chrome.tabs.sendMessage(tab.id, { type: 'x2md-export-page', mode: 'download' }).catch(() => {});
});
