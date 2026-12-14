(function initContentScript() {
  async function fetchHtmlAsDocument(url) {
    const response = await fetch(url, { credentials: "include" });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} khi tải ${url}`);
    }
    const htmlText = await response.text();
    return new DOMParser().parseFromString(htmlText, "text/html");
  }

  async function scanSingleLmsCourseDoc(doc, pageUrl) {
    const { parseLmsCourseDocument, parseLmsSingleActivityDocument } = globalThis.HustLmsParser;
    const parsed = parseLmsCourseDocument(doc, pageUrl);
    const items = [...parsed.items];

    for (const target of parsed.missingDateTargets) {
      try {
        const subDoc = await fetchHtmlAsDocument(target.url);
        const subItem = parseLmsSingleActivityDocument(
          subDoc,
          target.url,
          target.courseId,
          target.courseName
        );
        if (subItem) {
          items.push(subItem);
        }
      } catch (_) {}
    }
    return items;
  }

  async function scanLmsPage() {
    const { parseLmsSingleActivityDocument, extractLmsEnrolledCourseUrls } = globalThis.HustLmsParser;
    const path = location.pathname;

    if (path.includes("/course/view.php")) {
      const items = await scanSingleLmsCourseDoc(document, location.href);
      return { mode: "direct", items };
    }

    if (path.includes("/mod/quiz/view.php") || path.includes("/mod/assign/view.php")) {
      const single = parseLmsSingleActivityDocument(document, location.href);
      return { mode: "direct", items: single ? [single] : [] };
    }

    const courseUrls = extractLmsEnrolledCourseUrls(document, location.href);
    if (courseUrls.length === 0) {
      throw new Error("Không tìm thấy khóa học nào trên trang LMS này. Hãy mở trang khóa học rồi thử lại.");
    }

    const allItems = [];
    for (const courseUrl of courseUrls) {
      try {
        const courseDoc = await fetchHtmlAsDocument(courseUrl);
        const courseItems = await scanSingleLmsCourseDoc(courseDoc, courseUrl);
        allItems.push(...courseItems);
      } catch (_) {}
    }
    return { mode: "direct", items: allItems };
  }

  async function scanFamiPage() {
    const { scanAllFamiChaptersInRoom, parseFamiOverviewRooms } = globalThis.HustFamiParser;
    const path = location.pathname;

    if (path.includes("/sohoa/phong-hoc/kiem-tra/")) {
      const items = await scanAllFamiChaptersInRoom(document, location.href);
      return { mode: "direct", items };
    }

    if (path.includes("/sohoa/thi-lt")) {
      const rooms = parseFamiOverviewRooms(document, location.href);
      return { mode: "fami_overview", rooms, items: [] };
    }

    throw new Error("Hãy mở trang /sohoa/thi-lt hoặc trang phòng thi /sohoa/phong-hoc/kiem-tra/... để quét.");
  }

  async function handleScanRequest() {
    if (location.hostname === "lms.hust.edu.vn") {
      return await scanLmsPage();
    }
    if (location.hostname === "fami.hust.edu.vn") {
      return await scanFamiPage();
    }
    throw new Error("Trang hiện tại không phải LMS HUST hoặc FaMI Số hóa.");
  }

  if (globalThis.__hustReminderListenerRegistered) {
    return;
  }
  globalThis.__hustReminderListenerRegistered = true;

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.action !== "SCAN_CURRENT_PAGE") {
      return false;
    }
    handleScanRequest()
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  });
})();
