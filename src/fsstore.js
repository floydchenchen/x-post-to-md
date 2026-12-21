/*
 * fsstore.js — remembers the folder the user picked (a FileSystemDirectoryHandle)
 * and pending export jobs in the extension's IndexedDB, and writes exports into it.
 * Loaded by the service worker (importScripts) and by pages/save.html.
 */
(function () {
  'use strict';

  const DB_NAME = 'x2md';
  const STORE = 'kv';

  function db() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function get(key) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const r = d.transaction(STORE).objectStore(STORE).get(key);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }

  async function set(key, value) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const tx = d.transaction(STORE, 'readwrite');
      if (value === undefined) tx.objectStore(STORE).delete(key);
      else tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  function cleanPart(s) {
    return (s || '')
      .replace(/[\u0000-\u001f\\/:*?"<>|~]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\.+|[. ]+$/g, '') || 'x-post';
  }

  async function writeFile(dir, name, data) {
    const fh = await dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write(data);
    await w.close();
  }

  /**
   * Write one export into the folder. With images: <base>/<base>.md + <base>/images/*,
   * without: <base>.md directly in the folder.
   */
  async function writeExport(root, job) {
    const base = cleanPart(job.baseName);
    const hasImages = job.images && job.images.length > 0;
    const dir = hasImages ? await root.getDirectoryHandle(base, { create: true }) : root;
    await writeFile(dir, base + '.md', new Blob([job.markdown], { type: 'text/markdown' }));

    const failed = [];
    if (hasImages) {
      const imgDir = await dir.getDirectoryHandle('images', { create: true });
      await Promise.all(
        job.images.map(async (img) => {
          try {
            const res = await fetch(img.url);
            if (!res.ok) throw new Error('HTTP ' + res.status);
            await writeFile(imgDir, img.name.replace(/^images\//, ''), await res.blob());
          } catch (_) {
            failed.push(img.url);
          }
        })
      );
    }
    const path = root.name + '/' + (hasImages ? base + '/' : '') + base + '.md';
    return { ok: true, path, failed };
  }

  async function hasPermission(handle, request) {
    const opts = { mode: 'readwrite' };
    if ((await handle.queryPermission(opts)) === 'granted') return true;
    if (request) return (await handle.requestPermission(opts)) === 'granted';
    return false;
  }

  globalThis.X2MDStore = {
    getFolder: () => get('folder'),
    setFolder: (h) => set('folder', h),
    getJob: (id) => get('job:' + id),
    setJob: (id, job) => set('job:' + id, job),
    deleteJob: (id) => set('job:' + id, undefined),
    writeExport,
    hasPermission,
    cleanPart,
  };
})();
