import { db } from "../firebase/firebase-config.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  where
} from "https://www.gstatic.com/firebasejs/12.0.0/firebase-firestore.js";

const $ = (id) => document.getElementById(id);


const searchInput = $("companySearch");
const companyGrid = $("companyGrid");
const favoriteGrid = $("favoriteCompanies");
const favoritesSection = $("favoritesSection");
const companyCount = $("companyCount");
const resultsHeading = $("resultsHeading");
const resultsCount = $("resultsCount");
const emptyState = $("emptyState");
const loadState = $("loadState");
const connectionState = $("connectionState");
const clearSearchButton = $("clearSearch");
const entryPanel = $("entryPanel");
const entryCompanyName = $("entryCompanyName");
const groupNumberInput = $("groupNumber");
const totalCountWrap = $("totalCountWrap");
const totalCountInput = $("totalCount");
const signatureCanvas = $("signatureCanvas");
const signatureMessage = $("signatureMessage");
const entryMessage = $("entryMessage");
const reviewEntryButton = $("reviewEntryButton");
const rosterSection = $("rosterSection");
const rosterList = $("rosterList");
const rosterCountLabel = $("rosterCount");
const rosterSearch = $("rosterSearch");
const rosterEmpty = $("rosterEmpty");
const calculatedCountLabel = $("calculatedCount");
const countHelp = $("countHelp");
const countInput = $("totalCount");
const decreaseCountButton = $("decreaseCount");
const increaseCountButton = $("increaseCount");


let companies = [];
let selectedCompany = null;
let rosterMembers = [];
let checkedRosterIds = new Set();
let sessionGroupNumbers = new Map();
let rosterLoadFailed = false;

function getKoreaSessionLabel() {
  const now = new Date();
  const date = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "long",
    day: "numeric"
  }).format(now);
  const hour = Number(new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul",
    hour: "2-digit",
    hourCycle: "h23"
  }).format(now));
  const meal = hour >= 16 ? "저녁" : "점심";
  return `${date} · ${meal}`;
}

$("mealSessionLabel").textContent = getKoreaSessionLabel();

function normalize(value) {
  return String(value ?? "").trim().toLocaleLowerCase("ko-KR");
}

function companySearchText(company) {
  const aliases = Array.isArray(company.aliases) ? company.aliases : [];
  return normalize([company.name, company.ledgerNumber, ...aliases].join(" "));
}

function sortCompanies(list) {
  return [...list].sort((a, b) => {
    const favoriteDiff = Number(Boolean(b.favorite)) - Number(Boolean(a.favorite));
    if (favoriteDiff) return favoriteDiff;

    const orderA = Number.isFinite(Number(a.sortOrder)) ? Number(a.sortOrder) : 9999;
    const orderB = Number.isFinite(Number(b.sortOrder)) ? Number(b.sortOrder) : 9999;
    if (orderA !== orderB) return orderA - orderB;

    return String(a.name ?? "").localeCompare(String(b.name ?? ""), "ko");
  });
}

function makeCompanyButton(company, { showStar = false } = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "company-card";
  button.setAttribute("aria-label", `${company.name} 선택`);

  if (showStar && company.favorite) {
    const star = document.createElement("span");
    star.className = "company-star";
    star.setAttribute("aria-hidden", "true");
    star.textContent = "★";
    button.append(star);
  }

  const name = document.createElement("span");
  name.className = "company-name";
  name.textContent = company.name || "이름 없는 거래처";
  button.append(name);

  const ledger = document.createElement("span");
  ledger.className = "company-number";
  ledger.textContent = company.ledgerNumber !== undefined && company.ledgerNumber !== null && String(company.ledgerNumber).trim() !== "" ? `번호 ${String(company.ledgerNumber).padStart(3, "0")}` : "";
  button.append(ledger);

  const chevron = document.createElement("span");
  chevron.className = "chevron";
  chevron.setAttribute("aria-hidden", "true");
  chevron.textContent = "›";
  button.append(chevron);

  button.addEventListener("click", () => chooseCompany(company));
  return button;
}

function renderCompanies() {
  const keyword = normalize(searchInput.value);
  const sorted = sortCompanies(companies);
  const filtered = keyword
    ? sorted.filter((company) => companySearchText(company).includes(keyword))
    : sorted;

  const favorites = filtered.filter((company) => company.favorite);
  const showFavorites = !keyword && favorites.length > 0;

  favoritesSection.hidden = !showFavorites;
  favoriteGrid.replaceChildren();
  companyGrid.replaceChildren();

  if (showFavorites) {
    favorites.slice(0, 6).forEach((company) => {
      favoriteGrid.append(makeCompanyButton(company, { showStar: true }));
    });
  }

  filtered.forEach((company) => {
    companyGrid.append(makeCompanyButton(company, { showStar: true }));
  });

  companyCount.textContent = `등록 거래처 ${companies.length}개`;
  resultsHeading.textContent = keyword ? "검색 결과" : "전체 거래처";
  resultsCount.textContent = `${filtered.length}개`;
  emptyState.hidden = filtered.length > 0;
  clearSearchButton.hidden = !searchInput.value;
}

async function chooseCompany(company) {
  selectedCompany = company;
  rosterMembers = [];
  checkedRosterIds = new Set();
  rosterSection.hidden = true;
  entryPanel.hidden = false;
  entryMessage.hidden = true;
  entryCompanyName.textContent = company.name;
  configureEntryMode(company);
  clearSignatureForNewEntry();
  await loadNextGroupNumber(company);
  entryPanel.scrollIntoView({ behavior: "smooth", block: "start" });
  try {
    await loadRosterForCompany(company);
  } finally {
    resizeSignatureCanvas();
  }
}

function clearSignatureForNewEntry() {
  const ctx = signatureCanvas.getContext("2d");
  ctx.clearRect(0, 0, signatureCanvas.width, signatureCanvas.height);
  signatureHasInk = false;
  signatureMessage.textContent = "위 영역에 서명해 주세요.";
}

function getServicePeriod() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const part = (type) => parts.find((item) => item.type === type)?.value;
  const serviceDate = `${part("year")}-${part("month")}-${part("day")}`;
  const hour = Number(new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul",
    hour: "2-digit",
    hourCycle: "h23"
  }).format(new Date()));
  return { serviceDate, mealPeriod: hour >= 16 ? "dinner" : "lunch" };
}

function getRosterClaimScope(companyId, serviceDate, mealPeriod) {
  return `${companyId}_${serviceDate}_${mealPeriod}`;
}

async function loadNextGroupNumber(company) {
  const { serviceDate, mealPeriod } = getServicePeriod();
  const counterRef = doc(db, "mealEntryCounters", `${company.id}_${serviceDate}_${mealPeriod}`);
  try {
    const counterSnap = await getDoc(counterRef);
    const nextGroup = (Number(counterSnap.exists() ? counterSnap.data().lastGroupNumber : 0) || 0) + 1;
    groupNumberInput.value = String(nextGroup);
    sessionGroupNumbers.set(company.id, nextGroup);
  } catch (error) {
    console.error("오늘 방문 순서를 확인하지 못했습니다.", error);
    groupNumberInput.value = "확인 불가";
    entryMessage.hidden = false;
    entryMessage.textContent = "오늘 방문 순서를 불러오지 못했습니다. 저장 권한과 연결 상태를 확인해 주세요.";
  }
}

function resetCompanySelection() {
  selectedCompany = null;
  entryPanel.hidden = true;
  searchInput.value = "";
  renderCompanies();
  searchInput.focus();
}

function showLoadError(message) {
  loadState.className = "status-panel error";
  loadState.replaceChildren();
  const text = document.createElement("span");
  text.textContent = message;
  loadState.append(text);
  loadState.hidden = false;
  connectionState.textContent = "거래처 연결 실패";
  companyCount.textContent = "목록을 불러오지 못했습니다";
}

async function loadCompanies() {
  loadState.hidden = false;
  connectionState.textContent = "Firebase 연결 중";

  try {
    const snapshot = await getDocs(collection(db, "companies"));
    companies = snapshot.docs
      .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }))
      .filter((company) => company.active !== false && typeof company.name === "string" && company.name.trim())
      .map((company) => ({
        ...company,
        name: company.name.trim(),
        aliases: Array.isArray(company.aliases) ? company.aliases : [],
        favorite: company.favorite === true
      }));

    loadState.hidden = true;
    connectionState.textContent = "Firebase 연결됨";
    renderCompanies();

    if (companies.length === 0) {
      loadState.className = "status-panel";
      loadState.textContent = "등록된 거래처가 없습니다. 관리자 화면에서 companies 컬렉션에 거래처를 등록한 후 다시 시도해 주세요.";
      loadState.hidden = false;
    }
  } catch (error) {
    console.error("거래처 목록을 불러오지 못했습니다.", error);
    const message = error?.code === "permission-denied"
      ? "Firestore 접근 권한이 없습니다. 보안 규칙과 인증 설정을 먼저 확인해야 합니다."
      : "거래처 목록을 불러오지 못했습니다. 인터넷 연결과 Firebase 설정을 확인해 주세요.";
    showLoadError(message);
  }
}

searchInput.addEventListener("input", renderCompanies);
clearSearchButton.addEventListener("click", () => {
  searchInput.value = "";
  renderCompanies();
  searchInput.focus();
});

const rosterNotice = $("rosterNotice");

function configureEntryMode(company) {
  groupNumberInput.value = String(sessionGroupNumbers.get(company.id) || 1);
  countInput.value = "0";
  updateEntryModeVisibility();
}

function updateEntryModeVisibility() {
  const usesRoster = rosterMembers.length > 0;
  totalCountWrap.hidden = false;
  rosterSection.hidden = !usesRoster;
  rosterNotice.hidden = true;
  countHelp.textContent = usesRoster
    ? "명단 체크 인원에 더할 추가 인원을 입력하세요."
    : "총 식수 인원을 입력하세요. + / − 버튼으로도 조절할 수 있습니다.";
  updateCalculatedCount();
}

async function loadRosterForCompany(company) {
  rosterMembers = [];
  checkedRosterIds = new Set();
  rosterLoadFailed = false;
  rosterList.replaceChildren();
  rosterSearch.value = "";
  try {
    const rosterQuery = query(collection(db, "companyRosters"), where("companyId", "==", company.id));
    const snapshot = await getDocs(rosterQuery);
    rosterMembers = snapshot.docs
      .map((item) => ({ id: item.id, ...item.data() }))
      .filter((member) => member.active !== false && typeof member.name === "string" && member.name.trim())
      .sort((a, b) => String(a.name).localeCompare(String(b.name), "ko"));
    rosterSection.hidden = rosterMembers.length === 0;
    updateEntryModeVisibility();
    renderRoster();
  } catch (error) {
    console.error("사전 등록 명단을 불러오지 못했습니다.", error);
    rosterLoadFailed = true;
    rosterSection.hidden = true;
    updateEntryModeVisibility();
    rosterEmpty.hidden = false;
    rosterEmpty.querySelector("strong").textContent = "명단을 불러오지 못했습니다.";
    rosterEmpty.querySelector("p").textContent = "Firestore 읽기 권한 또는 보안 규칙을 확인해 주세요.";
    rosterCountLabel.textContent = "불러오기 실패";
  }
}

function renderRoster() {
  const keyword = normalize(rosterSearch.value);
  const visible = rosterMembers.filter((member) => normalize(member.name).includes(keyword));
  rosterList.replaceChildren();
  visible.forEach((member) => {
    const label = document.createElement("label");
    label.className = "roster-member" + (checkedRosterIds.has(member.id) ? " checked" : "");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = checkedRosterIds.has(member.id);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) checkedRosterIds.add(member.id);
      else checkedRosterIds.delete(member.id);
      label.classList.toggle("checked", checkbox.checked);
      updateCalculatedCount();
      rosterCountLabel.textContent = `${checkedRosterIds.size}/${rosterMembers.length}명 선택`;
    });
    const name = document.createElement("span");
    name.textContent = member.name;
    label.append(checkbox, name);
    rosterList.append(label);
  });
  rosterEmpty.hidden = rosterMembers.length > 0;
  if (!rosterMembers.length) {
    rosterEmpty.querySelector("strong").textContent = "등록된 명단이 없습니다.";
    rosterEmpty.querySelector("p").textContent = "관리자 화면의 거래처 명단 관리에서 이름을 먼저 등록해 주세요.";
  }
  rosterCountLabel.textContent = `${checkedRosterIds.size}/${rosterMembers.length}명 선택`;
  updateCalculatedCount();
}

function getRosterCount() { return checkedRosterIds.size; }
function getAdditionalCount() {
  const value = Number(countInput.value);
  return Number.isInteger(value) && value >= 0 ? Math.min(value, 500) : 0;
}
function getCalculatedCount() {
  return getRosterCount() + getAdditionalCount();
}
function updateCalculatedCount() {
  calculatedCountLabel.textContent = `${getCalculatedCount()}명`;
  decreaseCountButton.disabled = getAdditionalCount() <= 0;
  increaseCountButton.disabled = getAdditionalCount() >= 500;
}
function adjustCount(delta) {
  const next = Math.max(0, Math.min(500, getAdditionalCount() + delta));
  countInput.value = String(next);
  updateCalculatedCount();
}
decreaseCountButton.addEventListener("click", () => adjustCount(-1));
increaseCountButton.addEventListener("click", () => adjustCount(1));
countInput.addEventListener("input", () => {
  const clean = String(countInput.value).replace(/[^0-9]/g, "").slice(0, 3);
  if (countInput.value !== clean) countInput.value = clean;
  if (Number(countInput.value) > 500) countInput.value = "500";
  updateCalculatedCount();
});
rosterSearch.addEventListener("input", renderRoster);
$("backToCompanyButton").addEventListener("click", () => {
  entryPanel.hidden = true;
  searchInput.focus();
});
function resizeSignatureCanvas() {
  if (entryPanel.hidden) return;
  const rect = signatureCanvas.getBoundingClientRect();
  if (!rect.width) return;
  const old = signatureCanvas.toDataURL();
  const ratio = Math.max(window.devicePixelRatio || 1, 1);
  signatureCanvas.width = Math.round(rect.width * ratio);
  signatureCanvas.height = Math.round(rect.height * ratio);
  const ctx = signatureCanvas.getContext("2d");
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.lineWidth = 2.5; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#173f35";
  if (old && old !== "data:,") { const img = new Image(); img.onload = () => ctx.drawImage(img, 0, 0, rect.width, rect.height); img.src = old; }
}
let signatureDrawing = false;
let signatureHasInk = false;
function signaturePoint(event) {
  const rect = signatureCanvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}
signatureCanvas.addEventListener("pointerdown", (event) => {
  event.preventDefault(); signatureDrawing = true; signatureCanvas.setPointerCapture(event.pointerId);
  const p = signaturePoint(event); const ctx = signatureCanvas.getContext("2d"); ctx.beginPath(); ctx.moveTo(p.x, p.y);
});
signatureCanvas.addEventListener("pointermove", (event) => {
  if (!signatureDrawing) return;
  event.preventDefault(); const p = signaturePoint(event); const ctx = signatureCanvas.getContext("2d"); ctx.lineTo(p.x, p.y); ctx.stroke();
  signatureHasInk = true; signatureMessage.textContent = "서명이 입력되었습니다. 아직 저장되지는 않았습니다.";
});
function finishSignature() { signatureDrawing = false; }
signatureCanvas.addEventListener("pointerup", finishSignature);
signatureCanvas.addEventListener("pointercancel", finishSignature);
signatureCanvas.addEventListener("lostpointercapture", finishSignature);
$("clearSignature").addEventListener("click", () => {
  const ctx = signatureCanvas.getContext("2d"); ctx.clearRect(0, 0, signatureCanvas.width, signatureCanvas.height);
  signatureHasInk = false; signatureMessage.textContent = "서명이 지워졌습니다.";
});
let savingEntry = false;

function showSaveToast() {
  let toast = document.getElementById("mealSaveToast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "mealSaveToast";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");
    Object.assign(toast.style, {
      position: "fixed",
      top: "calc(16px + env(safe-area-inset-top, 0px))",
      left: "50%",
      transform: "translateX(-50%)",
      zIndex: "99999",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      gap: "9px",
      minWidth: "190px",
      maxWidth: "calc(100vw - 32px)",
      boxSizing: "border-box",
      padding: "15px 24px",
      borderRadius: "14px",
      background: "#15803d",
      color: "#fff",
      fontSize: "17px",
      fontWeight: "700",
      textAlign: "center",
      boxShadow: "0 4px 18px rgba(0,0,0,.22)",
      opacity: "0",
      pointerEvents: "none",
      transition: "opacity 150ms ease"
    });
    const icon = document.createElement("span");
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "✓";
    icon.style.fontSize = "21px";
    toast.append(icon, document.createTextNode("저장되었습니다."));
    document.body.append(toast);
  }
  toast.style.opacity = "1";
  if (toast._hideTimer) clearTimeout(toast._hideTimer);
  toast._hideTimer = setTimeout(() => {
    toast.style.opacity = "0";
  }, 1500);
}
reviewEntryButton.textContent = "식수 접수 저장";
reviewEntryButton.addEventListener("click", async () => {
  if (savingEntry) return;
  entryMessage.hidden = false;
  const count = getCalculatedCount();
  if (rosterLoadFailed && checkedRosterIds.size > 0) { entryMessage.textContent = "명단을 불러오지 못했습니다. 인원수로 접수해 주세요."; return; }

  if (getRosterCount() === 0 && (!Number.isInteger(Number(countInput.value)) || Number(countInput.value) < 1 || Number(countInput.value) > 500)) {
    entryMessage.textContent = "식수 인원은 1~500명 사이의 정수로 입력해 주세요."; countInput.focus(); return;
  }
  if (count < 1 || count > 500) { entryMessage.textContent = "계산된 식수는 1~500명이어야 합니다."; return; }
  // Firestore transactions allow at most 500 writes; two writes are reserved
  // for the visit counter and meal entry.
  if (checkedRosterIds.size > 498) {
    entryMessage.textContent = "한 번에 선택할 수 있는 사전 명단은 최대 498명입니다. 나머지는 추가 인원으로 입력해 주세요.";
    return;
  }
  if (!signatureHasInk) { entryMessage.textContent = "서명을 입력해 주세요."; return; }

  const mode = rosterMembers.length > 0 ? "mixed" : "total";
  const groupNo = Number(groupNumberInput.value) || 1;
  const signatureDataUrl = signatureCanvas.toDataURL("image/png");
  if (!signatureDataUrl.startsWith("data:image/png;base64,") || signatureDataUrl.length > 200000) {
    entryMessage.textContent = "서명 이미지가 너무 큽니다. 서명을 지우고 간단하게 다시 입력해 주세요.";
    return;
  }
  savingEntry = true;
  reviewEntryButton.disabled = true;
  reviewEntryButton.textContent = "저장 중…";
  try {
    const { serviceDate, mealPeriod } = getServicePeriod();
    const submissionId = crypto.randomUUID();
    const entryRef = doc(collection(db, "mealEntries"));
    const counterRef = doc(db, "mealEntryCounters", `${selectedCompany.id}_${serviceDate}_${mealPeriod}`);
    const savedMealPrice = Number(selectedCompany.mealPrice ?? 7000);
    if (!Number.isInteger(savedMealPrice) || savedMealPrice < 0 || savedMealPrice > 1000000) {
      throw new Error("거래처의 1인 식대 설정을 확인해 주세요.");
    }
    const savedTotalAmount = savedMealPrice * count;
    const savedGroupNo = await runTransaction(db, async (transaction) => {
      const counterSnap = await transaction.get(counterRef);
      const nextGroup = (Number(counterSnap.exists() ? counterSnap.data().lastGroupNumber : 0) || 0) + 1;
      transaction.set(counterRef, {
        companyId: selectedCompany.id,
        serviceDate,
        mealPeriod,
        lastGroupNumber: nextGroup,
        updatedAt: serverTimestamp()
      }, { merge: true });

      // Claim each selected roster member in the same transaction as the meal entry.
      // Claims are write-only for tablet users: an existing claim makes this create fail
      // under Firestore rules without exposing another visitor's identity or visit details.
      const rosterIds = [...new Set(checkedRosterIds)];
      const claimScope = getRosterClaimScope(selectedCompany.id, serviceDate, mealPeriod);
      rosterIds.forEach((rosterId) => {
        const claimRef = doc(db, "mealRosterClaims", claimScope, "members", rosterId);
        transaction.set(claimRef, {
          companyId: selectedCompany.id,
          serviceDate,
          mealPeriod,
          rosterId,
          entryId: entryRef.id,
          createdAt: serverTimestamp()
        });
      });

      transaction.set(entryRef, {
        companyId: selectedCompany.id,
        companyName: selectedCompany.name,
        serviceDate,
        mealPeriod,
        groupNumber: nextGroup,
        entryMode: mode,
        headcount: count,
        rosterIds,
        representativeName: "",
        signatureDataUrl,
        submissionId,
        mealPrice: savedMealPrice,
        totalAmount: savedTotalAmount,
        status: "confirmed",
        createdAt: serverTimestamp(),
        source: "meal-management-tablet"
      });
      return nextGroup;
    });
    showSaveToast();
    sessionGroupNumbers.set(selectedCompany.id, savedGroupNo + 1);
    entryPanel.hidden = true;
    searchInput.value = "";
    renderCompanies();
    $("companyHeading").scrollIntoView({ behavior: "smooth", block: "start" });
    searchInput.focus();
    countInput.value = "0";
    checkedRosterIds = new Set();
    signatureCanvas.getContext("2d").clearRect(0, 0, signatureCanvas.width, signatureCanvas.height);
    signatureHasInk = false;
    signatureMessage.textContent = "위 영역에 서명해 주세요.";
    groupNumberInput.value = String(savedGroupNo + 1);
    updateCalculatedCount();
  } catch (error) {
    console.error("식수 기록 저장 실패:", error);
    entryMessage.textContent = error?.code === "permission-denied"
      ? "선택한 사전 명단이 이미 접수되었거나 저장 권한을 확인할 수 없습니다. 명단을 확인해 주세요. 입력 내용은 유지됩니다."
      : error?.message || "저장하지 못했습니다. 입력 내용은 유지했으니 연결 상태를 확인한 뒤 다시 시도해 주세요.";
  } finally {
    savingEntry = false;
    reviewEntryButton.disabled = false;
    reviewEntryButton.textContent = "식수 접수 저장";
  }
});
window.addEventListener("resize", () => { if (!entryPanel.hidden) resizeSignatureCanvas(); });

loadCompanies();
