import {
  getMenuHistory,
  getMenuLibrary,
  getWeeklyRecommendation,
  saveWeeklyRecommendationIfMissing
} from "../firebase/firestore.js";

const statusEl = document.getElementById("status");
const planEl = document.getElementById("weeklyPlan");
const weekRangeEl = document.getElementById("weekRange");
const generationInfoEl = document.getElementById("generationInfo");
const refreshButton = document.getElementById("refreshBtn");

const CATEGORY_CONFIG = [
  { key: "soup", label: "국 / 찌개", count: 1 },
  { key: "main", label: "메인 메뉴", count: 2 },
  { key: "side", label: "반찬", count: 6 }
];
const DAY_NAMES = ["월요일", "화요일", "수요일", "목요일", "금요일", "토요일"];

function koreaDate() {
  const value = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(new Date());
  return new Date(value + "T00:00:00Z");
}

function dateKey(date) {
  return date.toISOString().slice(0, 10);
}

function addDays(date, count) {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + count);
  return result;
}

function getTargetWeekStart() {
  const today = koreaDate();
  const day = today.getUTCDay();
  const daysSinceMonday = (day + 6) % 7;
  let monday = addDays(today, -daysSinceMonday);
  // 목요일부터는 다음 주 월~토 메뉴를 새로 추천합니다.
  if (day === 0 || day >= 4) monday = addDays(monday, 7);
  return dateKey(monday);
}

function formatDate(dateString) {
  const date = new Date(dateString + "T00:00:00Z");
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "UTC", month: "long", day: "numeric"
  }).format(date);
}

function normalizeCategory(category) {
  return category === "extra" ? "side" : category;
}

function asItems(value) {
  if (Array.isArray(value)) return value.filter(item => typeof item === "string").map(item => item.trim()).filter(Boolean);
  if (typeof value === "string") return value.split("\n").map(item => item.trim()).filter(Boolean);
  return [];
}

function getEntryDate(entry) {
  if (entry.menuDate) return String(entry.menuDate).slice(0, 10);
  const stamp = entry.savedAt;
  const date = stamp && typeof stamp.toDate === "function" ? stamp.toDate() : new Date(stamp || "");
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(date);
}

function collectUsage(history) {
  const usage = new Map();
  const add = (category, value, date) => {
    const normalizedCategory = normalizeCategory(category);
    if (!["soup", "main", "side"].includes(normalizedCategory)) return;
    for (const name of asItems(value)) {
      const key = normalizedCategory + "|" + name.toLocaleLowerCase("ko");
      const item = usage.get(key) || { count: 0, lastDate: "" };
      item.count += 1;
      if (date && (!item.lastDate || date > item.lastDate)) item.lastDate = date;
      usage.set(key, item);
    }
  };

  for (const entry of history) {
    if (!entry || entry.displayMode === "special") continue;
    const date = getEntryDate(entry);
    for (const category of ["soup", "main", "side", "extra"]) add(category, entry[category], date);
    const dinner = entry.dinner && typeof entry.dinner === "object" ? entry.dinner : {};
    for (const category of ["soup", "main", "side", "extra"]) add(category, dinner[category], date);
  }
  return usage;
}

function stableHash(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function buildCandidates(library, usage) {
  const result = { soup: [], main: [], side: [] };
  for (const menu of library) {
    const category = normalizeCategory(menu.category);
    if (!result[category] || menu.enabled === false || !menu.name?.trim()) continue;
    const name = menu.name.trim();
    const key = category + "|" + name.toLocaleLowerCase("ko");
    const stat = usage.get(key) || { count: 0, lastDate: "" };
    result[category].push({ name, count: stat.count, lastDate: stat.lastDate });
  }

  // 라이브러리에 없는 과거 메뉴도 후보로 보완합니다.
  for (const [key, stat] of usage.entries()) {
    const splitAt = key.indexOf("|");
    const category = key.slice(0, splitAt);
    const normalizedName = key.slice(splitAt + 1);
    if (!result[category].some(item => item.name.toLocaleLowerCase("ko") === normalizedName)) {
      result[category].push({
        name: normalizedName,
        count: stat.count,
        lastDate: stat.lastDate
      });
    }
  }
  return result;
}

function createWeeklyPlan(weekStart, candidates) {
  const weeklyUses = new Map();
  const slots = [];
  const today = koreaDate();
  const todayKey = dateKey(today);

  for (let dayIndex = 0; dayIndex < 6; dayIndex++) {
    const date = dateKey(addDays(new Date(weekStart + "T00:00:00Z"), dayIndex));
    const meals = dayIndex === 5 ? ["중식"] : ["중식", "석식"];
    for (const meal of meals) {
      const menus = {};
      for (const config of CATEGORY_CONFIG) {
        const pool = [...candidates[config.key]];
        const selected = [];
        for (let itemIndex = 0; itemIndex < config.count; itemIndex++) {
          const available = pool.filter(item => !selected.some(chosen =>
            chosen.name.toLocaleLowerCase("ko") === item.name.toLocaleLowerCase("ko")));
          const ranked = (available.length ? available : pool).sort((a, b) => {
            const aUses = weeklyUses.get(config.key + "|" + a.name.toLocaleLowerCase("ko")) || 0;
            const bUses = weeklyUses.get(config.key + "|" + b.name.toLocaleLowerCase("ko")) || 0;
            if (aUses !== bUses) return aUses - bUses;
            if (a.lastDate !== b.lastDate) {
              if (!a.lastDate) return -1;
              if (!b.lastDate) return 1;
              return a.lastDate.localeCompare(b.lastDate);
            }
            if (a.count !== b.count) return a.count - b.count;
            return stableHash(weekStart + meal + config.key + a.name) -
              stableHash(weekStart + meal + config.key + b.name);
          });
          const choice = ranked[0];
          if (!choice) continue;
          selected.push(choice);
          const key = config.key + "|" + choice.name.toLocaleLowerCase("ko");
          weeklyUses.set(key, (weeklyUses.get(key) || 0) + 1);
        }
        menus[config.key] = selected.map(item => item.name);
      }
      slots.push({ date, dayLabel: DAY_NAMES[dayIndex], meal, menus });
    }
  }

  return {
    weekStart,
    weekEnd: dateKey(addDays(new Date(weekStart + "T00:00:00Z"), 5)),
    slots,
    generationRule: "Thursday-next-week",
    generatedFor: todayKey
  };
}

function renderPlan(record) {
  planEl.replaceChildren();
  const grouped = new Map();
  for (const slot of record.slots || []) {
    if (!grouped.has(slot.date)) grouped.set(slot.date, []);
    grouped.get(slot.date).push(slot);
  }

  for (const [date, slots] of grouped.entries()) {
    const day = document.createElement("article");
    day.className = "weekly-day";
    const heading = document.createElement("div");
    heading.className = "weekly-day-heading";
    const title = document.createElement("h3");
    title.textContent = slots[0].dayLabel;
    const dateText = document.createElement("span");
    dateText.className = "weekly-date";
    dateText.textContent = formatDate(date);
    heading.append(title, dateText);

    const meals = document.createElement("div");
    meals.className = "weekly-meals";
    for (const slot of slots) {
      const meal = document.createElement("section");
      meal.className = "weekly-meal";
      const mealTitle = document.createElement("h4");
      mealTitle.textContent = slot.meal;
      meal.appendChild(mealTitle);
      for (const config of CATEGORY_CONFIG) {
        const row = document.createElement("div");
        row.className = "weekly-category";
        const label = document.createElement("span");
        label.className = "weekly-category-label";
        label.textContent = config.label;
        const items = document.createElement("span");
        items.className = "weekly-category-items";
        items.textContent = (slot.menus?.[config.key] || []).join(" · ") || "추천 후보 없음";
        row.append(label, items);
        meal.appendChild(row);
      }
      meals.appendChild(meal);
    }
    day.append(heading, meals);
    planEl.appendChild(day);
  }
}

async function load() {
  refreshButton.disabled = true;
  statusEl.textContent = "메뉴 이력과 라이브러리를 분석하고 있습니다.";
  planEl.innerHTML = '<div class="weekly-loading">추천메뉴를 준비하고 있습니다.</div>';

  try {
    const weekStart = getTargetWeekStart();
    const weekEnd = dateKey(addDays(new Date(weekStart + "T00:00:00Z"), 5));
    weekRangeEl.textContent = formatDate(weekStart) + " ~ " + formatDate(weekEnd);
    let record = await getWeeklyRecommendation(weekStart);
    let wasCreated = false;

    if (!record) {
      const [history, library] = await Promise.all([getMenuHistory(500), getMenuLibrary()]);
      const usage = collectUsage(history);
      const candidates = buildCandidates(library, usage);
      const plan = createWeeklyPlan(weekStart, candidates);
      record = await saveWeeklyRecommendationIfMissing({
        ...plan,
        createdBy: "admin-weekly-recommendations"
      });
      wasCreated = record.created === true;
    }

    renderPlan(record);
    const createdDate = record.generatedFor || "";
    statusEl.textContent = wasCreated
      ? "새 추천메뉴를 생성하고 저장했습니다."
      : "저장된 주간 추천메뉴를 불러왔습니다.";
    generationInfoEl.textContent = createdDate
      ? "생성 기준일 " + createdDate + " · 같은 주에는 추천 결과를 유지합니다."
      : "매주 목요일 다음 주 메뉴를 새롭게 추천합니다.";
  } catch (error) {
    console.error("주간 추천메뉴 생성 실패:", error);
    planEl.innerHTML = '<div class="weekly-error">추천메뉴를 불러오지 못했습니다. Firestore 읽기·쓰기 권한을 확인해 주세요.</div>';
    statusEl.textContent = "추천메뉴 생성에 실패했습니다.";
  } finally {
    refreshButton.disabled = false;
  }
}

refreshButton.addEventListener("click", load);
load();
