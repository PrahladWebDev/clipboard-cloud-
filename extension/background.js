import { send } from './api.js';

const MENUS = [
  { id: 'selection', title: 'Send selection to my devices', contexts: ['selection'] },
  { id: 'link', title: 'Send link to my devices', contexts: ['link'] },
  { id: 'image', title: 'Send picture address to my devices', contexts: ['image'] },
  { id: 'page', title: 'Send page to my devices', contexts: ['page'] },
];

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => MENUS.forEach((m) => chrome.contextMenus.create(m)));
});

function badge(text, color, title) {
  chrome.action.setBadgeBackgroundColor({ color });
  chrome.action.setBadgeText({ text });
  chrome.action.setTitle({ title });
  setTimeout(() => { chrome.action.setBadgeText({ text: '' }); chrome.action.setTitle({ title: 'Clipboard Cloud' }); }, 5000);
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  try {
    let text = { link: info.linkUrl, image: info.srcUrl, page: info.pageUrl, selection: info.selectionText }[info.menuItemId];
    if (info.menuItemId === 'selection' && tab?.id >= 0) {
      // The menu's own text has no line breaks, so read it from the page.
      const [found] = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [info.frameId || 0] }, func: () => String(getSelection()) }).catch(() => []);
      text = found?.result || text;
    }
    await send(text || '');
    badge('OK', '#1fa565', 'Sent');
  } catch (err) {
    badge('!', '#b3173a', err.message);
  }
});
