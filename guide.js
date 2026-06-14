// AI案内人 — 効率的な回り方のプラン提案（内蔵アルゴリズム・外部送信なし）
// app.js のグローバル（PARKS / API_BASE / fmtTime / getWait / nextShowTime）を利用

// 選択状態：name -> "want" | "done"
const guideStates = new Map();
let guideParkIndex = 0;
let guideLiveData = []; // 選択パークの liveData
const guideParkCache = {}; // index -> liveData（再取得回避）

// DOM
const guideModal = document.getElementById("guideModal");
const openGuideBtn = document.getElementById("openGuideBtn");
const closeGuideBtn = document.getElementById("closeGuideBtn");
const guideParkSelect = document.getElementById("guideParkSelect");
const guidePicker = document.getElementById("guidePicker");
const generatePlanBtn = document.getElementById("generatePlanBtn");
const guideResult = document.getElementById("guideResult");

function initGuide() {
  // パーク選択肢
  guideParkSelect.innerHTML = "";
  PARKS.forEach((p, i) => {
    const opt = document.createElement("option");
    opt.value = String(i);
    opt.textContent = `${p.emoji} ${p.name}`;
    guideParkSelect.appendChild(opt);
  });

  if (openGuideBtn) openGuideBtn.addEventListener("click", openGuide);
  closeGuideBtn.addEventListener("click", closeGuide);
  // 下部ナビのミッキーボタンから開けるよう公開
  window.openGuide = openGuide;
  guideModal.addEventListener("click", (e) => {
    if (e.target === guideModal) closeGuide();
  });
  guideParkSelect.addEventListener("change", () => {
    guideParkIndex = Number(guideParkSelect.value);
    guideStates.clear();
    guideResult.innerHTML = "";
    loadGuidePark();
  });
  generatePlanBtn.addEventListener("click", generatePlan);
}

function openGuide() {
  // 現在表示中のパークを初期選択
  guideParkIndex = typeof currentParkIndex === "number" ? currentParkIndex : 0;
  guideParkSelect.value = String(guideParkIndex);
  guideStates.clear();
  guideResult.innerHTML = "";
  guideModal.classList.remove("hidden");
  loadGuidePark();
}

function closeGuide() {
  guideModal.classList.add("hidden");
}

// 選択パークの最新データを取得（キャッシュ優先）
async function loadGuidePark() {
  const park = PARKS[guideParkIndex];
  guidePicker.innerHTML = `<div class="guide-loading">${park.name}のアトラクション・ショーを読み込み中…</div>`;

  if (guideParkCache[guideParkIndex]) {
    guideLiveData = guideParkCache[guideParkIndex];
    renderPicker();
    return;
  }
  try {
    const res = await fetch(`${API_BASE}/entity/${park.id}/live`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    guideParkCache[guideParkIndex] = data.liveData || [];
    guideLiveData = guideParkCache[guideParkIndex];
    renderPicker();
  } catch (err) {
    guidePicker.innerHTML = `<div class="guide-empty">データの取得に失敗しました（${escapeHtml(err.message)}）</div>`;
  }
}

// 選択チップ（タップで want → done → 解除 を循環）
// 営業中のアトラクション・ショー/パレードのみを対象にする
function renderPicker() {
  const attractions = guideLiveData
    .filter((e) => e.entityType === "ATTRACTION" && e.status === "OPERATING")
    .sort((a, b) => a.name.localeCompare(b.name, "ja"));
  const shows = guideLiveData
    .filter((e) => e.entityType === "SHOW" && e.status === "OPERATING")
    .sort((a, b) => a.name.localeCompare(b.name, "ja"));

  guidePicker.innerHTML = "";

  if (attractions.length === 0 && shows.length === 0) {
    guidePicker.innerHTML = `<div class="guide-empty">現在営業中のアトラクション・ショーがありません。<br>開園時間中にお試しください。</div>`;
    return;
  }

  if (attractions.length) guidePicker.appendChild(buildSection("🎢 アトラクション", attractions));
  if (shows.length) guidePicker.appendChild(buildSection("🎭 ショー・パレード", shows));

  const legend = document.createElement("div");
  legend.className = "guide-hint";
  legend.textContent = "営業中のものだけ表示しています。タップで「🎯 体験したい」→「✓ 体験済み」→ 未選択 と切り替わります。";
  guidePicker.appendChild(legend);
}

function buildSection(title, items) {
  const wrap = document.createElement("div");
  const h = document.createElement("div");
  h.className = "guide-section-title";
  h.textContent = `${title}（${items.length}）`;
  wrap.appendChild(h);

  const chips = document.createElement("div");
  chips.className = "guide-chips";
  items.forEach((item) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "guide-chip";
    chip.dataset.name = item.name;
    renderChipLabel(chip, item.name);
    chip.addEventListener("click", () => cycleState(chip, item.name));
    chips.appendChild(chip);
  });
  wrap.appendChild(chips);
  return wrap;
}

function renderChipLabel(chip, name) {
  const state = guideStates.get(name);
  chip.classList.toggle("want", state === "want");
  chip.classList.toggle("done", state === "done");
  const mark = state === "want" ? "🎯" : state === "done" ? "✓" : "＋";
  chip.innerHTML = `<span class="chip-mark">${mark}</span>${escapeHtml(name)}`;
}

function cycleState(chip, name) {
  const cur = guideStates.get(name);
  if (!cur) guideStates.set(name, "want");
  else if (cur === "want") guideStates.set(name, "done");
  else guideStates.delete(name);
  renderChipLabel(chip, name);
}

// プラン作成
async function generatePlan() {
  const wants = [...guideStates.entries()].filter(([, s]) => s === "want").map(([n]) => n);
  const dones = [...guideStates.entries()].filter(([, s]) => s === "done").map(([n]) => n);

  if (wants.length === 0) {
    guideResult.innerHTML = `<div class="plan-card plan-error">「🎯 体験したい」ものを1つ以上選んでください。</div>`;
    return;
  }

  generatePlanBtn.disabled = true;
  generatePlanBtn.textContent = "🤔 プランを考え中…";
  guideResult.innerHTML = `<div class="plan-card"><div class="spinner"></div></div>`;

  try {
    const html = planWithAlgorithm(wants, dones);
    guideResult.innerHTML = `<div class="plan-card">${html}<div class="plan-source">⚙️ 内蔵アルゴリズムによる提案</div></div>`;
  } catch (err) {
    guideResult.innerHTML = `<div class="plan-card plan-error">プランの作成に失敗しました（${escapeHtml(err.message)}）</div>`;
  } finally {
    generatePlanBtn.disabled = false;
    generatePlanBtn.textContent = "🗺️ 効率プランを作成";
  }
}

// --- 内蔵アルゴリズム（外部送信なし・端末内で計算） ---
function planWithAlgorithm(wants, dones) {
  const entities = wants.map((n) => guideLiveData.find((x) => x.name === n)).filter(Boolean);

  // ショー：上演時刻が決まっている固定イベント
  const shows = entities
    .filter((e) => e.entityType === "SHOW")
    .map((e) => ({ entity: e, next: nextShowTime(e) }))
    .filter((s) => s.next)
    .sort((a, b) => a.next - b.next);

  // アトラクション：待ち時間が短い順（総待ち時間の最小化）。クローズは末尾。
  const attractions = entities
    .filter((e) => e.entityType === "ATTRACTION")
    .map((e) => ({ entity: e, wait: e.status === "OPERATING" ? getWait(e) : null }))
    .sort((a, b) => (a.wait ?? Infinity) - (b.wait ?? Infinity));

  const steps = [];
  let totalWait = 0;

  // ショーを時刻順に、その合間にアトラクションを差し込む簡易スケジューリング
  const showQueue = [...shows];
  const attrQueue = [...attractions];

  // まずアトラクションを待ち時間が短い順に消化しつつ、ショー時刻が来たら挟む
  // 簡易化のため：ショーを時刻順に並べ、各ショーの前にアトラクションを1〜2件入れる
  while (attrQueue.length || showQueue.length) {
    if (showQueue.length && (!attrQueue.length)) {
      const s = showQueue.shift();
      steps.push(showStep(s));
      continue;
    }
    if (attrQueue.length) {
      const a = attrQueue.shift();
      if (a.wait !== null) totalWait += a.wait;
      steps.push(attractionStep(a));
    }
    // アトラクションを2件入れるごとにショーを1件挟む
    if (showQueue.length && steps.length % 3 === 0) {
      const s = showQueue.shift();
      steps.push(showStep(s));
    }
  }

  let html = "<strong>🗺️ おすすめの回り方</strong><ol>";
  html += steps.map((s) => `<li>${s}</li>`).join("");
  html += "</ol>";
  const openAttr = attractions.filter((a) => a.wait !== null).length;
  html += `<p>合計の目安待ち時間：<strong>約${totalWait}分</strong>（営業中アトラクション${openAttr}件）。混雑が読みにくい人気アトラクションは開園直後か夜が狙い目です。ショーは時刻が固定なので、その前後で近くのアトラクションを回ると効率的です。</p>`;
  return html;
}

function attractionStep(a) {
  const name = escapeHtml(a.entity.name);
  if (a.wait === null) return `<strong>${name}</strong>（現在クローズ — 営業再開を確認）`;
  const tip = a.wait <= 20 ? "今が狙い目、すぐ乗れます" : a.wait <= 45 ? "待ち時間は標準的" : "人気で混雑中、時間帯をずらすのも手";
  return `<strong>${name}</strong> — 待ち約${a.wait}分（${tip}）`;
}

function showStep(s) {
  const name = escapeHtml(s.entity.name);
  const time = fmtTime(s.next.toISOString());
  return `🎭 <strong>${name}</strong> — ${time} 開演に合わせて鑑賞`;
}

// guide.js 専用のHTMLエスケープ（app.jsのものと衝突しないようローカル定義）
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

document.addEventListener("DOMContentLoaded", initGuide);
