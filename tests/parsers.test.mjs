import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parseHTML } from "linkedom";
import lmsParser from "../extension/parsers/lmsParser.js";
import famiParser from "../extension/parsers/famiParser.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXAMPLE_DIR = path.resolve(__dirname, "../example");

function loadDom(fileName) {
  const html = fs.readFileSync(path.join(EXAMPLE_DIR, fileName), "utf8");
  return parseHTML(html).document;
}

test("parseLmsCourseDocument extracts all 17 quizzes and classifies exam vs practice", () => {
  const doc = loadDom("trang-khoa-hoc-lms.html");
  const result = lmsParser.parseLmsCourseDocument(
    doc,
    "https://lms.hust.edu.vn/course/view.php?id=603"
  );

  assert.equal(result.courseId, "603");
  assert.equal(result.courseName, "BL-MI2020-172869 - Xác suất thống kê");
  assert.equal(result.items.length, 17);
  assert.equal(result.missingDateTargets.length, 0);

  const practiceItems = result.items.filter((item) => item.category === "practice");
  const examItems = result.items.filter((item) => item.category === "exam");
  assert.equal(practiceItems.length, 7);
  assert.equal(examItems.length, 10);

  const quiz8 = result.items.find((item) => item.external_id === "lms:603:87504");
  assert.ok(quiz8);
  assert.equal(quiz8.title, "Bài kiểm tra trắc nghiệm số 8");
  assert.equal(quiz8.category, "exam");
  assert.equal(quiz8.due_at, "2026-12-26T16:59:00.000Z");
});

test("parseLmsSingleActivityDocument extracts single quiz page details", () => {
  const doc = loadDom("bai-lt-lms-example.html");
  const item = lmsParser.parseLmsSingleActivityDocument(
    doc,
    "https://lms.hust.edu.vn/mod/quiz/view.php?id=87498"
  );

  assert.ok(item);
  assert.equal(item.external_id, "lms:603:87498");
  assert.equal(item.course_name, "BL-MI2020-172869 - Xác suất thống kê");
  assert.equal(item.title, "Bài kiểm tra trắc nghiệm số 7");
  assert.equal(item.category, "exam");
  assert.equal(item.due_at, "2026-12-12T16:59:00.000Z");
});

test("famiParser extracts chapters, completion scores, and exclusive end date from exam room", () => {
  const doc = loadDom("bai-lt-example.html");
  const chapters = famiParser.listFamiSidebarChapters(doc);
  assert.equal(chapters.length, 10);

  const cd1 = chapters.find((c) => c.chapterKey === "cd-1");
  const cd4 = chapters.find((c) => c.chapterKey === "cd-4");
  assert.ok(cd1 && cd1.isCompleted === true);
  assert.ok(cd4 && cd4.isCompleted === false);

  const activeItem = famiParser.parseFamiActiveChapter(
    doc,
    "https://fami.hust.edu.vn/sohoa/phong-hoc/kiem-tra/5499"
  );
  assert.ok(activeItem);
  assert.equal(activeItem.external_id, "fami:5499:cd-1");
  assert.equal(activeItem.course_name, "MI2010 - Phương pháp tính");
  assert.equal(activeItem.is_completed, true);
  assert.equal(activeItem.due_at, "2026-10-04T16:59:59.000Z");
});

test("parseFamiOverviewRooms extracts unique exam room links from thi-lt overview", () => {
  const doc = loadDom(
    "Thi LT - Hệ thống số hóa - Viện Toán Ứng dụng và Tin học - Đại học Bách khoa Hà Nội.html"
  );
  const rooms = famiParser.parseFamiOverviewRooms(doc, "https://fami.hust.edu.vn/sohoa/thi-lt");

  assert.equal(rooms.length, 2);
  assert.deepEqual(
    rooms.map((r) => r.roomId),
    ["5481", "5499"]
  );
  assert.equal(rooms[0].url, "https://fami.hust.edu.vn/sohoa/phong-hoc/kiem-tra/5481");
});

test("scanAllFamiChaptersInRoom expands submenu, clicks PDF checkbox label, and never copies stale dates", async () => {
  const doc = loadDom("bai-lt-example.html");
  const chapters = famiParser.listFamiSidebarChapters(doc);
  const headingEl = doc.querySelector(".detail-chapter .chapter-name");
  const periodCell = Array.from(doc.querySelectorAll("tr.ant-descriptions-row"))
    .find((tr) => tr.textContent.includes("Thời gian thi"))
    .querySelector("td.ant-descriptions-item-content span");

  const cd8 = chapters.find((c) => c.chapterKey === "cd-8");
  cd8.strongEl.addEventListener("click", () => {
    cd8.submenuLiEl.classList.add("ant-menu-submenu-open");
    cd8.element.setAttribute("aria-expanded", "true");
    const subUl = doc.createElement("ul");
    subUl.className = "ant-menu ant-menu-sub ant-menu-inline";
    const childLi = doc.createElement("li");
    childLi.className = "ant-menu-item";
    const label = doc.createElement("label");
    label.className = "ant-checkbox-wrapper";
    const input = doc.createElement("input");
    input.type = "checkbox";
    input.className = "ant-checkbox-input";
    const span = doc.createElement("span");
    span.textContent = "cd-09-least-square-method.pdf";
    label.appendChild(input);
    label.appendChild(span);
    childLi.appendChild(label);

    input.addEventListener("click", () => {
      headingEl.textContent = cd8.title;
      periodCell.textContent = "Từ ngày 07/12/2026 đến trước ngày 28/12/2026";
    });
    subUl.appendChild(childLi);
    cd8.submenuLiEl.appendChild(subUl);
  });

  const scanned = await famiParser.scanAllFamiChaptersInRoom(
    doc,
    "https://fami.hust.edu.vn/sohoa/phong-hoc/kiem-tra/5499",
    80
  );

  assert.equal(scanned.length, 2);
  const item1 = scanned.find((i) => i.external_id === "fami:5499:cd-1");
  const item8 = scanned.find((i) => i.external_id === "fami:5499:cd-8");
  assert.ok(item1 && item8);
  assert.equal(item1.due_at, "2026-10-04T16:59:59.000Z");
  assert.equal(item8.due_at, "2026-12-27T16:59:59.000Z");
});
