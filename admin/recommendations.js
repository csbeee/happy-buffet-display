import { getMenuHistory } from "../firebase/firestore.js";

const statusEl = document.getElementById("status");
const summaryEl = document.getElementById("summary");
const categoryStatsEl = document.getElementById("categoryStats");
const tabButtons = [...document.querySelectorAll("[data-meal-filter]")];

const CATEGORY_LABELS = {
  soup: "국 / 찌개",
  main: "메인 메뉴",
  side: "반찬",
  extra: "반찬"
};
const CATEGORY_ORDER = ["국 / 찌개", "메인 메뉴", "반찬"];
let allHistory = [];
let activeFilter = "lunch";

function dayOf(entry) {
  if (entry.menuDate) return String(entry.menuDate).slice(0, 10);
  const stamp = entry.savedAt;
  const date = stamp && typeof stamp.toDate === "function" ? stamp.toDate() : new Date(stamp || "");
  if (Number.isNaN(date.getTime())) return "unknown-" + (entry.id || "entry");
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(date);
}

function todayInSeoul() {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(new Date());
}

function daysBetween(fromDay, toDay) {
  const from = Date.parse(fromDay + "T00:00:00Z");
  const to = Date.parse(toDay + "T00:00:00Z");
  return Number.isFinite(from) && Number.isFinite(to)
    ? Math.max(0, Math.floor((to - from) / 86400000))
    : null;
}

function addLines(target, value, category) {
  const items = Array.isArray(value) ? value : typeof value === "string" ? value.split("\n") : [];
  for (const raw of items) {
    if (typeof raw !== "string") continue;
    const name = raw.trim();
    if (name && CATEGORY_LABELS[category]) {
      target.push({ name, category: CATEGORY_LABELS[category] });
    }
  }
}

function dishesForEntry(entry) {
  const result = [];
  if (entry.displayMode === "special") return result;

  if (activeFilter === "lunch") {
    if (entry.displayMode !== "lunch") return result;
    for (const key of ["soup", "main", "side", "extra"]) addLines(result, entry[key], key);
  } else {
    if (entry.displayMode !== "dinner") return result;
    const dinner = entry.dinner && typeof entry.dinner === "object" ? entry.dinner : {};
    for (const key of ["soup", "main", "side", "extra"]) addLines(result, dinner[key], key);
  }
  return result;
}

function showMetric(label, value, note) {
  const card = document.createElement("div");
  card.className = "metric";
  const l = document.createElement("div");
  l.className = "metric-label";
  l.textContent = label;
  const v = document.createElement("div");
  v.className = "metric-value";
  v.textContent = value;
  const n = document.createElement("div");
  n.className = "metric-note";
  n.textContent = note;
  card.append(l, v, n);
  summaryEl.appendChild(card);
}

function renderCategoryTable(category, entries) {
  const section = document.createElement("section");
  section.className = "panel category-panel";

  const heading = document.createElement("div");
  heading.className = "panel-heading";
  const title = document.createElement("h2");
  title.textContent = category;
  const description = document.createElement("p");
  description.textContent = "제공 횟수와 마지막 제공일 기준으로 확인합니다.";
  heading.append(title, description);
  section.appendChild(heading);

  if (!entries.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "해당 카테고리의 메뉴 이력이 없습니다.";
    section.appendChild(empty);
    return section;
  }

  const tableWrap = document.createElement("div");
  tableWrap.className = "stats-table-wrap";
  const table = document.createElement("table");
  table.className = "stats-table";
  const thead = document.createElement("thead");
  const headerRow = document.createElement("tr");
  ["메뉴명", "제공 횟수", "최근 제공일", "경과 일수"].forEach(label => {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = label;
    headerRow.appendChild(th);
  });
  thead.appendChild(headerRow);

  const tbody = document.createElement("tbody");
  for (const item of entries) {
    const row = document.createElement("tr");
    const name = document.createElement("th");
    name.scope = "row";
    name.className = "stats-menu-name";
    name.textContent = item.name;
    const count = document.createElement("td");
    count.textContent = item.count + "회";
    const last = document.createElement("td");
    last.textContent = item.lastDate;
    const elapsed = document.createElement("td");
    elapsed.className = "stats-elapsed";
    elapsed.textContent = item.elapsedDays === null ? "-" : item.elapsedDays + "일";
    row.append(name, count, last, elapsed);
    tbody.appendChild(row);
  }
  table.append(thead, tbody);
  tableWrap.appendChild(table);
  section.appendChild(tableWrap);
  return section;
}

function renderSelectedStats() {
  const valid = allHistory.filter(entry => entry && typeof entry === "object");
  const days = new Set(valid.map(dayOf).filter(day => !day.startsWith("unknown-")));
  const specialDays = new Set(valid.filter(entry => entry.displayMode === "special")
    .map(dayOf).filter(day => !day.startsWith("unknown-")));
  const dishes = new Map();
  const selectedDays = new Set();

  for (const entry of valid) {
    const day = dayOf(entry);
    if (day.startsWith("unknown-")) continue;

    for (const dish of dishesForEntry(entry)) {
      selectedDays.add(day);
      const key = dish.category + "|" + dish.name.toLocaleLowerCase("ko");
      const item = dishes.get(key) || {
        name: dish.name, category: dish.category, dates: new Set()
      };
      item.dates.add(day);
      dishes.set(key, item);
    }
  }

  const today = todayInSeoul();
  const dishList = [...dishes.values()].map(item => {
    const sortedDates = [...item.dates].sort();
    const lastDate = sortedDates[sortedDates.length - 1];
    return {
      name: item.name,
      category: item.category,
      count: item.dates.size,
      lastDate,
      elapsedDays: daysBetween(lastDate, today)
    };
  });

  const sortedPopular = [...dishList].sort((a, b) =>
    b.count - a.count || a.name.localeCompare(b.name, "ko"));
  const byCategory = new Map(CATEGORY_ORDER.map(category => [category, []]));
  for (const item of dishList) byCategory.get(item.category).push(item);
  for (const items of byCategory.values()) {
    items.sort((a, b) =>
      (b.elapsedDays ?? -1) - (a.elapsedDays ?? -1) ||
      a.count - b.count || a.name.localeCompare(b.name, "ko"));
  }

  summaryEl.replaceChildren();
  const mealLabel = activeFilter === "lunch" ? "점심" : "저녁";
  showMetric("분석 유형", mealLabel, "선택한 식사 유형만 집계");
  showMetric("기록된 날짜", String(selectedDays.size), "중복 날짜 제외");
  showMetric("서로 다른 메뉴", String(dishList.length), "국·찌개 / 메인 / 반찬");
  showMetric("가장 많이 제공된 메뉴", sortedPopular[0]?.name || "-",
    sortedPopular[0] ? sortedPopular[0].count + "회 제공" : "해당 유형 기록 없음");

  categoryStatsEl.replaceChildren();
  for (const category of CATEGORY_ORDER) {
    categoryStatsEl.appendChild(renderCategoryTable(category, byCategory.get(category)));
  }

  statusEl.textContent = "통계 계산 완료 · " + valid.length + "건 분석 · " + mealLabel +
    " · 김치·후식 제외 · 같은 날짜 메뉴 중복 제거";
  const specialNote = document.getElementById("specialStatsNote");
  if (specialNote) {
    specialNote.textContent = "스페셜데이 기록 " + specialDays.size +
      "일은 일반 점심·저녁 통계에서 제외됩니다. 전체 기록 날짜 " + days.size + "일.";
  }
}

async function load() {
  statusEl.textContent = "최근 메뉴 이력을 불러와 통계를 계산하고 있습니다.";
  try {
    allHistory = await getMenuHistory(500);
    renderSelectedStats();
  } catch (error) {
    console.error("메뉴 통계 조회 실패:", error);
    statusEl.textContent = "통계를 불러오지 못했습니다. Firestore 읽기 권한을 확인해 주세요.";
    summaryEl.replaceChildren();
    categoryStatsEl.replaceChildren();
  }
}

tabButtons.forEach(button => button.addEventListener("click", () => {
  activeFilter = button.dataset.mealFilter;
  tabButtons.forEach(tab => {
    const selected = tab === button;
    tab.classList.toggle("active", selected);
    tab.setAttribute("aria-pressed", String(selected));
  });
  renderSelectedStats();
}));

document.getElementById("refreshBtn").addEventListener("click", load);
load();
