(function initLmsParser(root) {
  const MONTH_MAP = {
    january: 0,
    february: 1,
    march: 2,
    april: 3,
    may: 4,
    june: 5,
    july: 6,
    august: 7,
    september: 8,
    october: 9,
    november: 10,
    december: 11,
  };

  function vnLocalToUtcIso(year, monthIndex, day, hour24, minute, second) {
    return new Date(Date.UTC(year, monthIndex, day, hour24 - 7, minute, second)).toISOString();
  }

  function parseLmsDateText(rawText) {
    if (!rawText || typeof rawText !== "string") {
      return null;
    }
    const cleaned = rawText.replace(/\s+/g, " ").trim();

    const enMatch = cleaned.match(
      /(\d{1,2})\s+([A-Za-z]+)\s+(\d{4}),?\s+(\d{1,2}):(\d{2})(?:\s*([AaPp][Mm]))?/
    );
    if (enMatch) {
      const day = Number(enMatch[1]);
      const monthIndex = MONTH_MAP[enMatch[2].toLowerCase()];
      const year = Number(enMatch[3]);
      let hour = Number(enMatch[4]);
      const minute = Number(enMatch[5]);
      const meridiem = enMatch[6] ? enMatch[6].toUpperCase() : null;
      if (monthIndex === undefined) {
        return null;
      }
      if (meridiem === "PM" && hour < 12) {
        hour += 12;
      } else if (meridiem === "AM" && hour === 12) {
        hour = 0;
      }
      return vnLocalToUtcIso(year, monthIndex, day, hour, minute, 0);
    }

    const viMatch = cleaned.match(
      /(\d{1,2})\s+tháng\s+(\d{1,2})(?:\s+năm)?\s+(\d{4}),?\s+(\d{1,2}):(\d{2})(?:\s*([AaPp][Mm]))?/i
    );
    if (viMatch) {
      const day = Number(viMatch[1]);
      const monthIndex = Number(viMatch[2]) - 1;
      const year = Number(viMatch[3]);
      let hour = Number(viMatch[4]);
      const minute = Number(viMatch[5]);
      const meridiem = viMatch[6] ? viMatch[6].toUpperCase() : null;
      if (monthIndex < 0 || monthIndex > 11) {
        return null;
      }
      if (meridiem === "PM" && hour < 12) {
        hour += 12;
      } else if (meridiem === "AM" && hour === 12) {
        hour = 0;
      }
      return vnLocalToUtcIso(year, monthIndex, day, hour, minute, 0);
    }

    return null;
  }

  function classifyLmsCategory(title) {
    return /ôn\s*tập|luyện\s*tập|practice/i.test(title) ? "practice" : "exam";
  }

  function extractDatesFromRegion(datesEl) {
    if (!datesEl) {
      return { opensAt: null, dueAt: null };
    }
    let opensAt = null;
    let dueAt = null;
    const rows = datesEl.querySelectorAll("div");
    for (const row of rows) {
      const text = (row.textContent || "").replace(/\s+/g, " ").trim();
      const openMatch = text.match(/^(?:opened|opens|mở)\s*:\s*(.+)$/i);
      if (openMatch) {
        opensAt = parseLmsDateText(openMatch[1]);
        continue;
      }
      const closeMatch = text.match(/^(?:closed|closes|due|đóng|hạn\s*chót)\s*:\s*(.+)$/i);
      if (closeMatch) {
        dueAt = parseLmsDateText(closeMatch[1]);
      }
    }
    return { opensAt, dueAt };
  }

  function extractLmsCourseMeta(doc, pageUrl) {
    let courseId = null;
    try {
      const parsedUrl = new URL(pageUrl);
      if (parsedUrl.pathname.includes("/course/view.php")) {
        courseId = parsedUrl.searchParams.get("id");
      }
    } catch (_) {}

    if (!courseId && doc.body) {
      const bodyMatch = (doc.body.className || "").match(/\bcourse-(\d+)\b/);
      if (bodyMatch) {
        courseId = bodyMatch[1];
      }
    }

    const brandEl = doc.querySelector(".course-brand p[title], .course-brand p");
    let courseName = brandEl
      ? (brandEl.getAttribute("title") || brandEl.textContent || "").trim()
      : "";

    if (!courseName) {
      const h1 = doc.querySelector("#page-header h1");
      if (h1) {
        courseName = (h1.textContent || "").trim();
      }
    }

    if (!courseName && doc.title) {
      courseName = doc.title
        .replace(/^Course:\s*/i, "")
        .replace(/\s*\|\s*LMS HUST.*$/i, "")
        .trim();
    }

    return {
      courseId: courseId || "unknown",
      courseName: courseName || `LMS Course ${courseId || ""}`.trim(),
    };
  }

  function extractCleanInstanceName(activityEl) {
    const card = activityEl.querySelector('[data-region="activity-card"]');
    const attrName = card ? card.getAttribute("data-activityname") : null;
    if (attrName && attrName.trim()) {
      return attrName.trim();
    }
    const inst = activityEl.querySelector(".instancename");
    if (!inst) {
      return "";
    }
    const clone = inst.cloneNode(true);
    for (const hidden of clone.querySelectorAll(".accesshide")) {
      hidden.remove();
    }
    return (clone.textContent || "").replace(/\s+/g, " ").trim();
  }

  function isActivityMarkedDone(containerEl) {
    const undoBtn = containerEl.querySelector(
      '[data-region="completion-info"] button[data-toggletype="manual:undo"]'
    );
    if (undoBtn) {
      return true;
    }
    const successBadge = containerEl.querySelector('[data-region="completion-info"] .badge-success');
    return Boolean(successBadge && /done|hoàn thành/i.test(successBadge.textContent || ""));
  }

  function resolveUrl(href, baseUrl) {
    try {
      return new URL(href, baseUrl).toString();
    } catch (_) {
      return href;
    }
  }

  function extractCmIdFromUrl(urlStr) {
    try {
      return new URL(urlStr).searchParams.get("id");
    } catch (_) {
      return null;
    }
  }

  function parseLmsCourseDocument(doc, pageUrl) {
    const { courseId, courseName } = extractLmsCourseMeta(doc, pageUrl);
    const activityNodes = doc.querySelectorAll("li.activity.modtype_quiz, li.activity.modtype_assign");
    const items = [];
    const missingDateTargets = [];

    for (const li of activityNodes) {
      const linkEl = li.querySelector(".activityname a[href], a.aalink[href]");
      const rawHref = linkEl ? linkEl.getAttribute("href") : "";
      const url = rawHref ? resolveUrl(rawHref, pageUrl) : pageUrl;
      const cmId = li.getAttribute("data-id") || extractCmIdFromUrl(url);
      const title = extractCleanInstanceName(li);
      if (!cmId || !title) {
        continue;
      }

      const datesRegion = li.querySelector('[data-region="activity-dates"]');
      const { opensAt, dueAt } = extractDatesFromRegion(datesRegion);
      const isCompleted = isActivityMarkedDone(li);
      const category = classifyLmsCategory(title);
      const externalId = `lms:${courseId}:${cmId}`;

      if (!dueAt) {
        if (rawHref) {
          missingDateTargets.push({ url, courseId, courseName, cmId, title, isCompleted });
        }
        continue;
      }

      items.push({
        external_id: externalId,
        source: "lms",
        course_name: courseName,
        title,
        category,
        url,
        opens_at: opensAt,
        due_at: dueAt,
        is_completed: isCompleted,
      });
    }

    return { courseId, courseName, items, missingDateTargets };
  }

  function parseLmsSingleActivityDocument(doc, pageUrl, fallbackCourseId, fallbackCourseName) {
    const meta = extractLmsCourseMeta(doc, pageUrl);
    const courseId = fallbackCourseId || meta.courseId;
    const courseName = fallbackCourseName || meta.courseName;

    let cmId = extractCmIdFromUrl(pageUrl);
    if (!cmId && doc.body) {
      const cmMatch = (doc.body.className || "").match(/\bcmid-(\d+)\b/);
      if (cmMatch) {
        cmId = cmMatch[1];
      }
    }

    const infoEl = doc.querySelector('[data-region="activity-information"][data-activityname]');
    const h1El = doc.querySelector(".page-header-headings h1, h1");
    const title = (
      (infoEl && infoEl.getAttribute("data-activityname")) ||
      (h1El && h1El.textContent) ||
      ""
    ).trim();

    if (!cmId || !title) {
      return null;
    }

    const datesRegion = doc.querySelector('[data-region="activity-dates"]');
    const { opensAt, dueAt } = extractDatesFromRegion(datesRegion);
    if (!dueAt) {
      return null;
    }

    return {
      external_id: `lms:${courseId}:${cmId}`,
      source: "lms",
      course_name: courseName,
      title,
      category: classifyLmsCategory(title),
      url: pageUrl,
      opens_at: opensAt,
      due_at: dueAt,
      is_completed: isActivityMarkedDone(doc),
    };
  }

  function extractLmsEnrolledCourseUrls(doc, pageUrl) {
    const seen = new Set();
    const urls = [];
    for (const anchor of doc.querySelectorAll('a[href*="/course/view.php?id="]')) {
      const fullUrl = resolveUrl(anchor.getAttribute("href"), pageUrl);
      const courseId = extractCmIdFromUrl(fullUrl);
      if (courseId && !seen.has(courseId)) {
        seen.add(courseId);
        urls.push(`https://lms.hust.edu.vn/course/view.php?id=${courseId}`);
      }
    }
    return urls;
  }

  const exported = {
    parseLmsDateText,
    classifyLmsCategory,
    extractLmsCourseMeta,
    parseLmsCourseDocument,
    parseLmsSingleActivityDocument,
    extractLmsEnrolledCourseUrls,
  };

  root.HustLmsParser = exported;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
