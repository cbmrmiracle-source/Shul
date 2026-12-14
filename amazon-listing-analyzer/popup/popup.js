const $ = (id) => document.getElementById(id);

chrome.storage.sync.get({ autoShow: true }, ({ autoShow }) => { $('autoShow').checked = autoShow; });
$('autoShow').addEventListener('change', (e) => chrome.storage.sync.set({ autoShow: e.target.checked }));

$('show').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: 'ala-show' });
    if (res && res.ok) window.close();
    else $('msg').textContent = 'This doesn\'t look like an Amazon product page.';
  } catch {
    $('msg').textContent = 'Open an Amazon product page (amazon.com, .co.uk, .ca or .com.au) first. If you just installed the extension, reload the page.';
  }
});

$('clear').addEventListener('click', async () => {
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter((k) => k.startsWith('ala:'));
  await chrome.storage.local.remove(keys);
  $('clear').textContent = `Cleared ${keys.length} cached listings`;
});
