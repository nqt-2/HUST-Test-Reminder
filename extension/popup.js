const DEFAULT_BACKEND_URL = "http://localhost:8000";

function setStatus(type, message) {
  const el = document.getElementById("status");
  el.className = type;
  el.textContent = message;
}

async function loadSettings() {
  const stored = await chrome.storage.local.get(["backendUrl", "syncToken"]);
  document.getElementById("backendUrl").value = stored.backendUrl || DEFAULT_BACKEND_URL;
  document.getElementById("syncToken").value = stored.syncToken || "";
}

async function saveSettings(backendUrl, syncToken) {
  await chrome.storage.local.set({ backendUrl, syncToken });
}

async function sendScanMessageWithAutoInject(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["parsers/lmsParser.js", "parsers/famiParser.js", "content.js"],
  });
  return await chrome.tabs.sendMessage(tabId, { action: "SCAN_CURRENT_PAGE" });
}

function waitForTabComplete(tabId, timeoutMs) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }, timeoutMs);

    function listener(updatedTabId, changeInfo) {
      if (updatedTabId === tabId && changeInfo.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }

    chrome.tabs.onUpdated.addListener(listener);
  });
}

async function scanFamiRoomsInBackgroundTabs(rooms) {
  const collected = [];
  for (let i = 0; i < rooms.length; i += 1) {
    const room = rooms[i];
    setStatus("info", `Đang quét phòng thi FaMI (${i + 1}/${rooms.length})...`);
    const tempTab = await chrome.tabs.create({ url: room.url, active: false });
    try {
      await waitForTabComplete(tempTab.id, 10000);
      const response = await sendScanMessageWithAutoInject(tempTab.id);
      if (response && response.ok && response.data && Array.isArray(response.data.items)) {
        collected.push(...response.data.items);
      }
    } finally {
      if (tempTab && tempTab.id) {
        await chrome.tabs.remove(tempTab.id).catch(() => {});
      }
    }
  }
  return collected;
}

async function postItemsToBackend(backendUrl, syncToken, items) {
  const normalizedBase = backendUrl.replace(/\/+$/, "");
  const response = await fetch(`${normalizedBase}/api/sync`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${syncToken}`,
    },
    body: JSON.stringify({ items }),
  });

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const errJson = await response.json();
      if (errJson && errJson.detail) {
        detail = errJson.detail;
      }
    } catch (_) {}
    throw new Error(`Lỗi từ Backend: ${detail}`);
  }
  return await response.json();
}

async function onSyncClick() {
  const backendUrl = document.getElementById("backendUrl").value.trim() || DEFAULT_BACKEND_URL;
  const syncToken = document.getElementById("syncToken").value.trim();
  const syncBtn = document.getElementById("syncBtn");

  if (!syncToken) {
    setStatus("error", "Vui lòng nhập Sync Token (gõ /start vào Telegram Bot để lấy).");
    return;
  }

  await saveSettings(backendUrl, syncToken);
  syncBtn.disabled = true;
  setStatus("info", "Đang quét danh sách bài kiểm tra trên trang...");

  try {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!activeTab || !activeTab.id) {
      throw new Error("Không xác định được tab hiện tại.");
    }

    const scanRes = await sendScanMessageWithAutoInject(activeTab.id);
    if (!scanRes || !scanRes.ok) {
      throw new Error((scanRes && scanRes.error) || "Không thể quét trang hiện tại.");
    }

    let items = scanRes.data.items || [];
    if (scanRes.data.mode === "fami_overview") {
      const rooms = scanRes.data.rooms || [];
      if (rooms.length === 0) {
        throw new Error("Không tìm thấy phòng thi nào trên trang /sohoa/thi-lt.");
      }
      items = await scanFamiRoomsInBackgroundTabs(rooms);
    }

    if (items.length === 0) {
      setStatus("info", "Không tìm thấy bài kiểm tra có hạn nộp trên trang này.");
      return;
    }

    setStatus("info", `Đã tìm thấy ${items.length} bài. Đang gửi về Backend...`);
    const summary = await postItemsToBackend(backendUrl, syncToken, items);
    const upcomingLine =
      typeof summary.upcoming === "number"
        ? `\n📌 Sắp tới hạn (chưa làm): ${summary.upcoming} bài`
        : "";
    setStatus(
      "success",
      `✅ Đồng bộ thành công ${summary.total} bài!\n• Thêm mới: ${summary.added} | Cập nhật: ${summary.updated} | Giữ nguyên: ${summary.unchanged}${upcomingLine}`
    );
  } catch (err) {
    setStatus("error", err.message || String(err));
  } finally {
    syncBtn.disabled = false;
  }
}

document.addEventListener("DOMContentLoaded", () => {
  loadSettings();
  document.getElementById("syncBtn").addEventListener("click", onSyncClick);
});
