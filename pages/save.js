'use strict';
const $ = (id) => document.getElementById(id);
const jobId = new URLSearchParams(location.search).get('job');

function setStatus(text, cls) {
  $('status').textContent = text;
  $('status').className = cls || '';
}

async function finish(result, job) {
  setStatus('Saved ' + result.path + (result.failed && result.failed.length ? ' (' + result.failed.length + ' image(s) failed)' : ''), 'ok');
  if (jobId) await X2MDStore.deleteJob(jobId);
  // Go back to the post and close this tab.
  setTimeout(async () => {
    if (job && job.sourceTabId) chrome.tabs.update(job.sourceTabId, { active: true }).catch(() => {});
    const tab = await chrome.tabs.getCurrent();
    if (tab) chrome.tabs.remove(tab.id);
  }, 1200);
}

async function saveJob(folder) {
  const job = jobId ? await X2MDStore.getJob(jobId) : null;
  if (!job) {
    setStatus('Folder saved. Future exports go here.', 'ok');
    return;
  }
  setStatus('Saving…');
  const result = await X2MDStore.writeExport(folder, job);
  await finish(result, job);
}

async function render() {
  const folder = await X2MDStore.getFolder();
  const job = jobId ? await X2MDStore.getJob(jobId) : null;

  if (jobId && !job) {
    $('what').textContent = 'This export was already saved.';
  } else if (job) {
    $('what').textContent = 'Saving “' + (job.title || job.baseName) + '”';
    $('downloads').hidden = false;
  } else {
    $('what').textContent = 'Choose the folder where exports are saved.';
  }

  if (folder) {
    $('current').hidden = false;
    $('folderName').textContent = folder.name;
    $('choose').textContent = 'Choose another folder…';
    $('choose').className = job ? '' : 'primary';
    $('allow').hidden = !job;
    if (job) $('hint').textContent = 'Chrome asks to confirm access to the folder again after it restarts. One click here does it.';
  }
}

$('choose').addEventListener('click', async () => {
  try {
    const folder = await window.showDirectoryPicker({ id: 'x2md', mode: 'readwrite' });
    if (!(await X2MDStore.hasPermission(folder, true))) throw new Error('Chrome did not allow writing to that folder.');
    await X2MDStore.setFolder(folder);
    await chrome.storage.sync.set({ saveTo: 'folder' });
    await render();
    await saveJob(folder);
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    setStatus(err.message, 'err');
  }
});

$('allow').addEventListener('click', async () => {
  try {
    const folder = await X2MDStore.getFolder();
    if (!(await X2MDStore.hasPermission(folder, true))) throw new Error('Access was not allowed. Choose the folder again.');
    await saveJob(folder);
  } catch (err) {
    setStatus(err.message, 'err');
  }
});

$('downloads').addEventListener('click', async () => {
  setStatus('Saving to Downloads…');
  const job = await X2MDStore.getJob(jobId);
  const result = await chrome.runtime.sendMessage({ type: 'x2md-download-fallback', job: jobId });
  if (result && result.ok) await finish(result, job);
  else setStatus((result && result.error) || 'Download failed', 'err');
});

render();
