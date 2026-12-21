'use strict';
const DEFAULTS = { imageMode: 'local', thread: true, frontMatter: true, folder: 'X Posts', saveTo: 'folder' };
const $ = (id) => document.getElementById(id);

function showSaveTo() {
  const dl = $('saveTo').value === 'downloads';
  $('dlRow').hidden = !dl;
  $('folderRow').hidden = dl;
}

X2MDStore.getFolder().then((f) => {
  if (f) $('folderName').textContent = '📁 ' + f.name;
});

$('changeFolder').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('pages/save.html') });
  window.close();
});

chrome.storage.sync.get(DEFAULTS, (s) => {
  $('saveTo').value = s.saveTo;
  showSaveTo();
  $('imageMode').value = s.imageMode;
  $('folder').value = s.folder;
  $('thread').checked = s.thread;
  $('frontMatter').checked = s.frontMatter;
});

function save() {
  chrome.storage.sync.set({
    saveTo: $('saveTo').value,
    imageMode: $('imageMode').value,
    folder: $('folder').value.trim(),
    thread: $('thread').checked,
    frontMatter: $('frontMatter').checked,
  });
}
$('saveTo').addEventListener('change', showSaveTo);
['saveTo', 'imageMode', 'folder', 'thread', 'frontMatter'].forEach((id) => $(id).addEventListener('change', save));

async function run(mode) {
  const status = $('status');
  status.className = '';
  status.textContent = 'Working…';
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !/^https:\/\/(mobile\.)?(x|twitter)\.com\//.test(tab.url || '')) {
    status.className = 'err';
    status.textContent = 'Open a post on x.com first.';
    return;
  }
  try {
    const r = await chrome.tabs.sendMessage(tab.id, { type: 'x2md-export-page', mode });
    if (!r || !r.ok) throw new Error((r && r.error) || 'no response');
    status.textContent = (mode === 'copy' ? 'Copied: ' : r.pending ? 'Choose a folder in the new tab: ' : 'Saved: ') + r.title + (r.images ? ' (' + r.images + ' images)' : '');
  } catch (e) {
    status.className = 'err';
    status.textContent = /Receiving end/.test(e.message) ? 'Reload the X tab and try again.' : 'Failed: ' + e.message;
  }
}
$('save').addEventListener('click', () => run('download'));
$('copy').addEventListener('click', () => run('copy'));
