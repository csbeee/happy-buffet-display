import { getMenuHistory } from "../firebase/firestore.js";

const statusEl = document.getElementById("status");
const summaryEl = document.getElementById("summary");
const popularEl = document.getElementById("popularList");
const categoryEl = document.getElementById("categoryList");
const tabButtons = [...document.querySelectorAll("[data-meal-filter]")];

const CATEGORY_LABELS = {
  soup: "국 / 찌개",
  main: "메인 메뉴",
  side: "반찬",
  extra: "반찬"
};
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
    for (const key of ["soup", "main", "side", "extra"]) {
      addLines(result, entry[key], key);
    }
  } else {
    if (entry.displayMode !== "dinner") return result;
    const dinner = entry.dinner && typeof entry.dinner === "object" ? entry.dinner : {};
    for (const key of ["soup", "main", "side", "extra"]) {
      addLines(result, dinner[key], key);
    }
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

function renderRank(container, entries, countLabel, emptyMessage) {
  container.replaceChildren();
  if (!entries.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = emptyMessage;
    container.appendChild(empty);
    return;
  }

  const max = Math.max(1, ...entries.map(item => item.count));
  entries.forEach(item => {
    const row = document.createElement("div");
    row.className = "rank-row";
    const name = document.createElement("div");
    name.className = "rank-name";
    name.textContent = item.name;
    const track = document.createElement("div");
    track.className = "bar-track";
    const fill = document.createElement("div");
    fill.className = "bar-fill";
    fill.style.width = Math.max(3, item.count / max * 100) + "%";
    track.appendChild(fill);
    const count = document.createElement("div");
    count.className = "rank-count";
    count.textContent = countLabel(item);
    row.append(name, track, count);
    container.appendChild(row);
  });
}

function renderSelectedStats() {
  const valid = allHistory.filter(entry => entry && typeof entry === "object");
  const days = new Set(valid.map(dayOf).filter(day => !day.startsWith("unknown-")));
  const specialDays = new Set(valid.filter(entry => entry.displayMode === "special")
    .map(dayOf).filter(day => !day.startsWith("unknown-")));
  const dishes = new Map();
  const categories = new Map();
  const dayDishSeen = new Set();
  const dayCategorySeen = new Set();
  const selectedDays = new Set();

  for (const entry of valid) {
    const day = dayOf(entry);
    if (day.startsWith("unknown-")) continue;

    for (const dish of dishesForEntry(entry)) {
      selectedDays.add(day);
      const normalizedName = dish.name.toLocaleLowerCase("ko");
      const dishKey = dish.category + "|" + normalizedName;
      const dedupeDishKey = day + "|" + dishKey;
      if (!dayDishSeen.has(dedupeDishKey)) {
        dayDishSeen.add(dedupeDishKey);
        const item = dishes.get(dishKey) || {
          name: dish.name, category: dish.category, count: 0
        };
        item.count += 1;
        dishes.set(dishKey, item);
      }

      const categoryKey = day + "|" + dish.category;
      if (!dayCategorySeen.has(categoryKey)) {
        dayCategorySeen.add(categoryKey);
        categories.set(dish.category, {
          name: dish.category,
          count: (categories.get(dish.category)?.count || 0) + 1
        });
      }
    }
  }

  const dishList = [...dishes.values()];
  const sortedPopular = [...dishList].sort((a, b) =>
    b.count - a.count || a.name.localeCompare(b.name, "ko"));
  const sortedCategories = [...categories.values()].sort((a, b) =>
    b.count - a.count || a.name.localeCompare(b.name, "ko"));

  summaryEl.replaceChildren();
  const mealLabel = activeFilter === "lunch" ? "점심" : "저녁";
  showMetric("분석 유형", mealLabel, "선택한 식사 유형만 집계");
  showMetric("기록된 날짜", String(selectedDays.size), "중복 날짜 제외");
  showMetric("서로 다른 메뉴", String(dishList.length), "국·찌개 / 메인 / 반찬");
  showMetric("가장 많이 제공된 메뉴", sortedPopular[0]?.name || "-",
    sortedPopular[0] ? sortedPopular[0].count + "일 기록" : "해당 유형 기록 없음");

  renderRank(popularEl, sortedPopular.slice(0, 20), item => item.count + "일",
    activeFilter === "dinner" ? "저녁 메뉴 이력이 없습니다." : "점심 메뉴 이력이 없습니다.");
  renderRank(categoryEl, sortedCategories, item => item.count + "일",
    "카테고리별 통계가 없습니다.");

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
    popularEl.replaceChildren();
    categoryEl.replaceChildren();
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
