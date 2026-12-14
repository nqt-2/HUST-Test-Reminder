(function initFamiParser(root) {
  function vnDateToUtcIso(day, month, year, hour, minute, second) {
    return new Date(Date.UTC(year, month - 1, day, hour - 7, minute, second)).toISOString();
  }

  function slugifyVi(text) {
    return text
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64);
  }

  function buildFamiChapterKey(title, fallbackIndex) {
    const cdMatch = (title || "").match(/^\s*CĐ\s*(\d+)\b/i);
    if (cdMatch) {
      return `cd-${Number(cdMatch[1])}`;
    }
    const slug = slugifyVi(title || "");
    return slug || `item-${fallbackIndex}`;
  }

  function parseFamiExamPeriod(rawText) {
    if (!rawText || typeof rawText !== "string") {
      return { opensAt: null, dueAt: null };
    }
    const text = rawText.replace(/\s+/g, " ").trim();
    let opensAt = null;
    let dueAt = null;

    const fromMatch = text.match(/Từ\s+ngày\s+(\d{1,2})\/(\d{1,2})\/(\d{4})/i);
    if (fromMatch) {
      opensAt = vnDateToUtcIso(
        Number(fromMatch[1]),
        Number(fromMatch[2]),
        Number(fromMatch[3]),
        0,
        0,
        0
      );
    }

    const beforeMatch = text.match(/đến\s+trước\s+ngày\s+(\d{1,2})\/(\d{1,2})\/(\d{4})/i);
    if (beforeMatch) {
      dueAt = vnDateToUtcIso(
        Number(beforeMatch[1]),
        Number(beforeMatch[2]),
        Number(beforeMatch[3]),
        0,
        0,
        -1
      );
      return { opensAt, dueAt };
    }

    const inclusiveMatch = text.match(/đến\s+(?:hết\s+)?ngày\s+(\d{1,2})\/(\d{1,2})\/(\d{4})/i);
    if (inclusiveMatch) {
      dueAt = vnDateToUtcIso(
        Number(inclusiveMatch[1]),
        Number(inclusiveMatch[2]),
        Number(inclusiveMatch[3]),
        23,
        59,
        59
      );
    }

    return { opensAt, dueAt };
  }

  function extractFamiRoomId(pageUrl) {
    const match = (pageUrl || "").match(/\/sohoa\/phong-hoc\/kiem-tra\/(\d+)/);
    return match ? match[1] : null;
  }

  function getActiveChapterTitle(doc) {
    const activeHeadingEl = doc.querySelector(".detail-chapter .chapter-name");
    return activeHeadingEl ? (activeHeadingEl.textContent || "").replace(/\s+/g, " ").trim() : "";
  }

  function readFamiDescriptionsMap(doc) {
    const map = new Map();
    for (const row of doc.querySelectorAll("tr.ant-descriptions-row")) {
      const ths = row.querySelectorAll("th.ant-descriptions-item-label");
      const tds = row.querySelectorAll("td.ant-descriptions-item-content");
      const pairCount = Math.min(ths.length, tds.length);
      for (let i = 0; i < pairCount; i += 1) {
        const label = (ths[i].textContent || "").replace(/\s+/g, " ").trim().replace(/:$/, "");
        const value = (tds[i].textContent || "").replace(/\s+/g, " ").trim();
        if (label) {
          map.set(label.toLowerCase(), value);
        }
      }
    }
    return map;
  }

  function listFamiSidebarChapters(doc) {
    const itemNodes = doc.querySelectorAll(
      "ul.sidebar_chuDe div.ant-menu-submenu-title, ul.sidebar_chuDe > li.ant-menu-item, div.ant-menu-submenu-title"
    );
    const seenTitles = new Set();
    const chapters = [];

    itemNodes.forEach((el, index) => {
      const strong = el.querySelector("h3 strong");
      if (!strong) {
        return;
      }
      const title = (strong.textContent || "").replace(/\s+/g, " ").trim();
      if (!title || seenTitles.has(title)) {
        return;
      }
      seenTitles.add(title);
      const scoreTag = el.querySelector('span[title^="Điểm:"] .ant-tag, .ant-tag');
      const scoreRaw = scoreTag ? (scoreTag.textContent || "").trim() : "";
      const hasNumericScore = scoreRaw !== "" && !Number.isNaN(Number(scoreRaw));
      chapters.push({
        element: el,
        strongEl: strong,
        submenuLiEl: el.closest ? el.closest("li.ant-menu-submenu") : el.parentNode,
        title,
        chapterKey: buildFamiChapterKey(title, index + 1),
        isCompleted: hasNumericScore,
      });
    });
    return chapters;
  }

  function parseFamiActiveChapter(doc, pageUrl, overrideChapterMeta) {
    const roomId = extractFamiRoomId(pageUrl) || "unknown";
    const renderedTitle = getActiveChapterTitle(doc);
    if (!renderedTitle) {
      return null;
    }
    if (overrideChapterMeta && overrideChapterMeta.title && renderedTitle !== overrideChapterMeta.title) {
      return null;
    }

    const descMap = readFamiDescriptionsMap(doc);
    const courseCode = descMap.get("mã học phần") || "";
    const courseTitle = descMap.get("tên học phần") || "";
    const examPeriodText = descMap.get("thời gian thi") || "";
    const { opensAt, dueAt } = parseFamiExamPeriod(examPeriodText);
    if (!dueAt) {
      return null;
    }

    const chapters = listFamiSidebarChapters(doc);
    const matchedSidebar = chapters.find((ch) => ch.title === renderedTitle);
    const chapterKey =
      (overrideChapterMeta && overrideChapterMeta.chapterKey) ||
      (matchedSidebar && matchedSidebar.chapterKey) ||
      buildFamiChapterKey(renderedTitle, 1);
    const isCompleted =
      overrideChapterMeta && typeof overrideChapterMeta.isCompleted === "boolean"
        ? overrideChapterMeta.isCompleted
        : Boolean(matchedSidebar && matchedSidebar.isCompleted);

    const courseName = [courseCode, courseTitle].filter(Boolean).join(" - ") || "FaMI Số hóa";

    return {
      external_id: `fami:${roomId}:${chapterKey}`,
      source: "fami",
      course_name: courseName,
      title: renderedTitle,
      category: "exam",
      url: pageUrl,
      opens_at: opensAt,
      due_at: dueAt,
      is_completed: isCompleted,
    };
  }

  function triggerNativeClick(targetEl) {
    if (!targetEl) {
      return;
    }
    if (typeof targetEl.click === "function") {
      targetEl.click();
      return;
    }
    const win = (targetEl.ownerDocument && targetEl.ownerDocument.defaultView) || globalThis;
    if (typeof win.MouseEvent === "function" && typeof targetEl.dispatchEvent === "function") {
      targetEl.dispatchEvent(new win.MouseEvent("click", { bubbles: true, cancelable: true }));
    }
  }

  function waitForDomCondition(doc, predicate, timeoutMs) {
    if (predicate()) {
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      let finished = false;
      let observer = null;
      let pollTimer = null;

      function finish(result) {
        if (finished) {
          return;
        }
        finished = true;
        clearTimeout(timeoutTimer);
        if (pollTimer !== null) {
          clearInterval(pollTimer);
        }
        if (observer) {
          observer.disconnect();
        }
        resolve(result);
      }

      const timeoutTimer = setTimeout(() => finish(predicate()), timeoutMs);
      const win = doc.defaultView || globalThis;
      const ObserverCtor = win.MutationObserver || globalThis.MutationObserver;
      const observeRoot = doc.body || doc.documentElement;

      if (typeof ObserverCtor === "function" && observeRoot) {
        observer = new ObserverCtor(() => {
          if (predicate()) {
            finish(true);
          }
        });
        observer.observe(observeRoot, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
        });
      } else {
        pollTimer = setInterval(() => {
          if (predicate()) {
            finish(true);
          }
        }, 25);
      }
    });
  }

  function nextMicroTick() {
    if (typeof MessageChannel === "function") {
      return new Promise((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          channel.port1.close();
          channel.port2.close();
          resolve();
        };
        channel.port2.postMessage(null);
      });
    }
    return Promise.resolve();
  }

  function isSubmenuExpanded(chapter) {
    if (!chapter.submenuLiEl) {
      return true;
    }
    const hasOpenClass =
      chapter.submenuLiEl.classList &&
      chapter.submenuLiEl.classList.contains("ant-menu-submenu-open");
    const ariaOpen = chapter.element.getAttribute("aria-expanded") === "true";
    const hasChild = Boolean(chapter.submenuLiEl.querySelector("li.ant-menu-item"));
    return (hasOpenClass || ariaOpen) && hasChild;
  }

  async function activateFamiChapter(doc, chapter, stepTimeoutMs) {
    const readPeriod = () => readFamiDescriptionsMap(doc).get("thời gian thi") || "";
    const isChapterActiveWithDates = () =>
      getActiveChapterTitle(doc) === chapter.title && Boolean(readPeriod());

    if (isChapterActiveWithDates()) {
      return true;
    }

    const previousPeriod = readPeriod();

    if (!isSubmenuExpanded(chapter)) {
      triggerNativeClick(chapter.strongEl || chapter.element);
      await waitForDomCondition(
        doc,
        () =>
          isChapterActiveWithDates() ||
          Boolean(chapter.submenuLiEl && chapter.submenuLiEl.querySelector("li.ant-menu-item")),
        Math.min(1000, stepTimeoutMs)
      );
    }

    if (!isChapterActiveWithDates() && chapter.submenuLiEl) {
      const childItem = chapter.submenuLiEl.querySelector("li.ant-menu-item");
      if (childItem) {
        const fileNameSpan = childItem.querySelector("label.ant-checkbox-wrapper > span:last-child");
        const labelEl = childItem.querySelector("label.ant-checkbox-wrapper");
        const checkboxInput = childItem.querySelector("input.ant-checkbox-input");

        triggerNativeClick(fileNameSpan || labelEl || checkboxInput || childItem);

        const switchedByLabel = await waitForDomCondition(
          doc,
          isChapterActiveWithDates,
          Math.min(1200, stepTimeoutMs)
        );

        if (!switchedByLabel && checkboxInput) {
          triggerNativeClick(checkboxInput);
        }
      }
    }

    const activated = await waitForDomCondition(doc, isChapterActiveWithDates, stepTimeoutMs);
    if (!activated) {
      return false;
    }

    if (previousPeriod && readPeriod() === previousPeriod && !chapter.isCompleted) {
      await waitForDomCondition(
        doc,
        () => {
          const current = readPeriod();
          return Boolean(current && current !== previousPeriod);
        },
        300
      );
    } else {
      await nextMicroTick();
    }

    return isChapterActiveWithDates();
  }

  async function scanAllFamiChaptersInRoom(doc, pageUrl, stepTimeoutMs = 2500) {
    const ready = await waitForDomCondition(
      doc,
      () => listFamiSidebarChapters(doc).length > 0,
      4000
    );
    if (!ready) {
      const single = parseFamiActiveChapter(doc, pageUrl);
      return single ? [single] : [];
    }

    const chapters = listFamiSidebarChapters(doc);
    const results = [];

    for (const chapter of chapters) {
      const switched = await activateFamiChapter(doc, chapter, stepTimeoutMs);
      if (!switched) {
        continue;
      }
      const parsed = parseFamiActiveChapter(doc, pageUrl, chapter);
      if (parsed) {
        results.push(parsed);
      }
    }

    return results;
  }

  function parseFamiOverviewRooms(doc, pageUrl) {
    const seen = new Set();
    const rooms = [];
    for (const anchor of doc.querySelectorAll('a[href*="/sohoa/phong-hoc/kiem-tra/"]')) {
      const href = anchor.getAttribute("href") || "";
      const roomId = extractFamiRoomId(href);
      if (!roomId || seen.has(roomId)) {
        continue;
      }
      seen.add(roomId);
      let fullUrl = href;
      try {
        fullUrl = new URL(href, pageUrl).toString();
      } catch (_) {}
      rooms.push({ roomId, url: fullUrl });
    }
    return rooms;
  }

  const exported = {
    parseFamiExamPeriod,
    buildFamiChapterKey,
    listFamiSidebarChapters,
    parseFamiActiveChapter,
    scanAllFamiChaptersInRoom,
    parseFamiOverviewRooms,
  };

  root.HustFamiParser = exported;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
