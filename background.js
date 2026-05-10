// MindCracks Background Service Worker v2.1

chrome.runtime.onInstalled.addListener((details) => {
  // Only set defaults on very first install — not on every reload/update
  if (details.reason === "install") {
    chrome.storage.local.set({
      isMonitoring: false,
      userName: "",
      stressEvents: [],
      lastStressTime: 0
    });
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {

  if (message.type === "STRESS_DETECTED") {
    handleStressDetected(message.source, sender.tab);
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "GET_STATUS") {
    chrome.storage.local.get(["isMonitoring", "userName", "stressEvents"], (data) => {
      sendResponse(data);
    });
    return true;
  }

  if (message.type === "SET_MONITORING") {
    chrome.storage.local.set({ isMonitoring: message.value }, () => {
      broadcastToTabs({ type: "MONITORING_CHANGED", value: message.value });
      sendResponse({ ok: true });
    });
    return true;
  }

  if (message.type === "SAVE_USER") {
    chrome.storage.local.set({ userName: message.name, isMonitoring: true }, () => {
      broadcastToTabs({ type: "MONITORING_CHANGED", value: true });
      sendResponse({ ok: true });
    });
    return true;
  }

  return false;
});

function broadcastToTabs(msg) {
  chrome.tabs.query({}, (tabs) => {
    for (const tab of tabs) {
      if (tab.id) {
        chrome.tabs.sendMessage(tab.id, msg, () => {
          if (chrome.runtime.lastError) { /* no listener on this tab — normal */ }
        });
      }
    }
  });
}

function handleStressDetected(source, tab) {
  chrome.storage.local.get(["stressEvents", "lastStressTime"], (data) => {
    const now = Date.now();
    if (now - (data.lastStressTime || 0) < 15000) return;

    const events = Array.isArray(data.stressEvents) ? data.stressEvents : [];
    events.push({ source, time: now });
    if (events.length > 50) events.shift();

    chrome.storage.local.set({ stressEvents: events, lastStressTime: now });

    if (tab && tab.id) {
      chrome.tabs.sendMessage(tab.id, { type: "SHOW_BREATHING", source }, () => {
        if (chrome.runtime.lastError) { /* tab closed */ }
      });
    }
  });
}
