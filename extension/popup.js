import { connect, connection, disconnect, send, setKey, site } from './api.js';

const $ = (id) => document.getElementById(id);
const status = (text) => { $('status').textContent = text; };

async function show() {
  const session = await connection();
  const needsKey = session?.encrypted && !session.key;
  $('join').hidden = Boolean(session);
  $('key').hidden = !needsKey;
  $('send').hidden = !session || needsKey;
  $('leave').hidden = !session;
  document.querySelector('form:not([hidden]) :is(input, textarea)')?.focus();
}

function run(work, done = '') {
  return async (event) => {
    event.preventDefault();
    status('');
    const buttons = document.querySelectorAll('button');
    buttons.forEach((b) => { b.disabled = true; });
    try { await work(); status(done); } catch (err) { status(err.message); }
    buttons.forEach((b) => { b.disabled = false; });
    show();
  };
}

$('site').href = site;
$('site').textContent = site.replace('https://', '');
$('join').addEventListener('submit', run(async () => {
  const code = $('code').value.replace(/\D/g, '');
  if (code.length !== 6) throw new Error('Type all 6 digits.');
  await connect(code);
}, 'Connected. You can also right-click on any page.'));
$('key').addEventListener('submit', run(() => setKey($('secret').value), 'Unlocked.'));
$('send').addEventListener('submit', run(async () => { await send($('text').value); $('text').value = ''; }, 'Sent.'));
$('page').addEventListener('click', run(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!/^https?:/.test(tab?.url || '')) throw new Error('This page can\'t be sent.');
  await send(tab.url);
}, 'Page sent.'));
$('leave').addEventListener('click', run(disconnect, 'Disconnected.'));
show();
