// Tests only: the test calls zoomTo from this worker (puppeteer's worker.evaluate) to set the browser's own zoom of the
// active tab, as Ctrl and + or − set it.
globalThis.zoomTo = async (factor) => {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  await chrome.tabs.setZoom(tab.id, factor);
  return chrome.tabs.getZoom(tab.id);
};
