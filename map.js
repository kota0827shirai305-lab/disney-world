// マップビュー — 施設を地図上に表示（My Disney Experience 風）
// 位置情報: ThemeParks.wiki /children エンドポイント（緯度・経度）
// 待ち時間・ステータス: app.js の lastData（/live）を ID で結合
// 利用するグローバル: PARKS, API_BASE, currentParkIndex, lastData,
//                     getWait, nextShowTime, fmtTime, statusLabel

let mapActive = false;
let leafletMap = null;
let markerLayer = null;
let lastFitIndex = -1;
let userMarker = null; // 現在地マーカー
const childrenCache = {}; // index -> [{id,name,entityType,location}]
const activeTypes = new Set(["ATTRACTION", "SHOW", "RESTAURANT"]);

// DOM
const appShell = document.querySelector(".app-shell");
const mdxNav = document.getElementById("mdxNav");
const mapFilters = document.getElementById("mapFilters");
const mapStatusEl = document.getElementById("mapStatus");

function initMap() {
  // 下部ナビ（My Disney Experience 風）
  mdxNav.querySelectorAll(".navitem").forEach((btn) => {
    btn.addEventListener("click", () => handleNav(btn));
  });

  // 種別フィルタ（data-type を持つボタンのみ）
  mapFilters.querySelectorAll(".mf[data-type]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const t = btn.dataset.type;
      if (activeTypes.has(t)) activeTypes.delete(t);
      else activeTypes.add(t);
      btn.classList.toggle("active", activeTypes.has(t));
      renderMarkers();
    });
  });

  // 現在地ボタン
  const locateBtn = document.getElementById("locateBtn");
  if (locateBtn) locateBtn.addEventListener("click", locateUser);

  // app.js から呼ばれる更新フック / 外部公開
  window.mapRefresh = () => { if (mapActive) refreshMap(); };
  window.setView = setView;
}

// 現在地を取得して地図に表示
function locateUser() {
  ensureLeaflet();
  if (!navigator.geolocation) {
    mapStatusEl.textContent = "この端末では現在地を取得できません";
    return;
  }
  mapStatusEl.textContent = "現在地を取得中…";
  leafletMap.locate({ setView: true, maxZoom: 16, enableHighAccuracy: true });
}

// 下部ナビの操作
function handleNav(btn) {
  const action = btn.dataset.action;
  if (action === "guide") {
    if (window.openGuide) window.openGuide();
    return;
  }
  // サイド項目のアクティブ表示（中央ミッキーは対象外）
  mdxNav.querySelectorAll(".navitem").forEach((b) =>
    b.classList.toggle("active", b === btn)
  );
  if (action === "map") {
    setView("map");
  } else {
    setView("list");
    if (action === "home" && window.setCategory) window.setCategory("ATTRACTION");
    else if (action === "dining" && window.setCategory) window.setCategory("RESTAURANT");
    else if (action === "entertainment" && window.setCategory) window.setCategory("SHOW");
  }
}

// 一覧 / マップ 切替
function setView(view) {
  mapActive = view === "map";
  appShell.classList.toggle("map-mode", mapActive);
  if (mapActive) {
    ensureLeaflet();
    // 表示直後はサイズが確定していないので再計算してから描画
    setTimeout(() => {
      leafletMap.invalidateSize();
      refreshMap();
    }, 60);
  }
}

// Leaflet マップを一度だけ生成
function ensureLeaflet() {
  if (leafletMap) return;
  leafletMap = L.map("map", { zoomControl: true, attributionControl: true });
  L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png", {
    attribution: '&copy; OpenStreetMap &copy; CARTO',
    maxZoom: 19,
  }).addTo(leafletMap);
  markerLayer = L.layerGroup().addTo(leafletMap);
  leafletMap.setView([28.4177, -81.5812], 15); // 暫定: WDW 付近

  // 現在地イベント（一度だけ登録）
  leafletMap.on("locationfound", (e) => {
    const icon = L.divIcon({ html: '<div class="user-dot"></div>', className: "", iconSize: [18, 18], iconAnchor: [9, 9] });
    if (userMarker) {
      userMarker.setLatLng(e.latlng);
    } else {
      userMarker = L.marker(e.latlng, { icon, zIndexOffset: 1000 }).addTo(leafletMap);
      userMarker.bindPopup("現在地");
    }
    mapStatusEl.textContent = "📍 現在地を表示中";
  });
  leafletMap.on("locationerror", () => {
    mapStatusEl.textContent = "現在地を取得できませんでした（位置情報の許可をご確認ください）";
  });
}

// 選択パークの children（位置情報）を取得（キャッシュ優先）
async function getChildren(index) {
  if (childrenCache[index]) return childrenCache[index];
  const park = PARKS[index];
  const res = await fetch(`${API_BASE}/entity/${park.id}/children`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const list = (data.children || []).filter(
    (c) => c.location && c.location.latitude && ["ATTRACTION", "SHOW", "RESTAURANT"].includes(c.entityType)
  );
  childrenCache[index] = list;
  return list;
}

// データ取得 → マーカー描画
async function refreshMap() {
  ensureLeaflet();
  const index = currentParkIndex;
  mapStatusEl.textContent = "地図データを読み込み中…";
  try {
    await getChildren(index);
    renderMarkers();
  } catch (err) {
    mapStatusEl.textContent = `地図データの取得に失敗しました（${err.message}）`;
  }
}

// マーカーを再描画（フィルタ変更時にも呼ぶ）
function renderMarkers() {
  if (!leafletMap) return;
  const index = currentParkIndex;
  const children = childrenCache[index];
  if (!children) return;

  // ID → ライブ情報
  const liveById = {};
  (lastData || []).forEach((e) => { liveById[e.id] = e; });

  markerLayer.clearLayers();
  const pts = [];
  let counts = { ATTRACTION: 0, SHOW: 0, RESTAURANT: 0 };

  children.forEach((c) => {
    if (!activeTypes.has(c.entityType)) return;
    const live = liveById[c.id];
    const lat = c.location.latitude;
    const lng = c.location.longitude;
    const m = L.marker([lat, lng], { icon: markerIcon(c, live) });
    m.bindPopup(popupHtml(c, live));
    markerLayer.addLayer(m);
    pts.push([lat, lng]);
    counts[c.entityType]++;
  });

  mapStatusEl.textContent = `🎢 ${counts.ATTRACTION}　🎭 ${counts.SHOW}　🍴 ${counts.RESTAURANT}`;

  // パークが変わったら全体が収まるようにズーム
  if (pts.length && lastFitIndex !== index) {
    leafletMap.fitBounds(pts, { padding: [30, 30] });
    lastFitIndex = index;
  }
}

// マーカーアイコン
function markerIcon(child, live) {
  let html, size;
  if (child.entityType === "ATTRACTION") {
    const wait = live && live.status === "OPERATING" ? getWait(live) : null;
    if (wait !== null) {
      // 待ち時間を常時見える色付きピルで表示
      html = `<div class="mk-pill ${waitLvl(wait)}"><b>${wait}</b><i>分</i></div>`;
      size = [46, 24];
    } else {
      html = `<div class="mk mk-pin mk-closed"><span>${ICONS.attraction}</span></div>`;
      size = [30, 30];
    }
  } else if (child.entityType === "SHOW") {
    html = `<div class="mk mk-pin mk-show"><span>${ICONS.parade}</span></div>`;
    size = [30, 30];
  } else {
    html = `<div class="mk mk-pin mk-food"><span>${ICONS.restaurant}</span></div>`;
    size = [30, 30];
  }

  // 定番人気アトラクションは王冠を上に重ねる
  const popular = child.entityType === "ATTRACTION" && window.popularRank && window.popularRank(child.name);
  if (popular) {
    const h = size[1] + 14; // 王冠分だけ高さを拡張
    const wrapped = `<div class="mk-wrap"><span class="mk-crown">👑</span>${html}</div>`;
    return L.divIcon({ html: wrapped, className: "", iconSize: [size[0], h], iconAnchor: [size[0] / 2, h], popupAnchor: [0, -h] });
  }

  return L.divIcon({ html, className: "", iconSize: size, iconAnchor: [size[0] / 2, size[1]], popupAnchor: [0, -size[1]] });
}

// ポップアップ内容
function popupHtml(child, live) {
  const typeLabel = { ATTRACTION: "アトラクション", SHOW: "ショー・パレード", RESTAURANT: "レストラン" }[child.entityType] || "";
  let meta;
  if (child.entityType === "ATTRACTION") {
    if (live && live.status === "OPERATING") {
      const w = getWait(live);
      meta = w !== null ? `<span class="pop-wait ${waitLvl(w)}">${w}分待ち</span>` : "運営中";
    } else {
      meta = statusLabel(live ? live.status : "CLOSED", null);
    }
    // ライトニングレーン（あれば強調表示）
    const ret = live && live.queue && live.queue.PAID_RETURN_TIME;
    if (ret && ret.state === "AVAILABLE" && ret.returnStart) {
      meta += `<br><span class="pop-ll">⚡ ライトニングレーン ${fmtTime(ret.returnStart)}〜</span>`;
    }
  } else if (child.entityType === "SHOW") {
    const times = ((live && live.showtimes) || []).map((s) => fmtTime(s.startTime));
    meta = times.length ? `本日の上演: ${times.join("、 ")}` : "本日の上演予定なし";
  } else {
    meta = live && live.status === "OPERATING" ? "🟢 営業中" : "⚪ 営業時間外";
  }
  // 日本語名（アトラクションのみ・Wikipediaキャッシュにあれば）
  const cached = (typeof wikiCache !== "undefined" && wikiCache) ? wikiCache[child.name] : null;
  const jaLine = child.entityType === "ATTRACTION" && cached && cached.jaName && cached.jaName !== child.name
    ? `<div class="pop-ja">${escapeHtmlMap(cached.jaName)}</div>` : "";

  // 道案内ボタン（スマホの地図アプリを徒歩ルートで起動）
  const lat = child.location.latitude;
  const lng = child.location.longitude;
  const dir = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=walking`;
  const dirBtn = `<a class="pop-dir" href="${dir}" target="_blank" rel="noopener">🧭 ここへ行く</a>`;

  return `<div class="pop-name">${escapeHtmlMap(child.name)}</div>${jaLine}<div class="pop-meta">${typeLabel}<br>${meta}</div>${dirBtn}`;
}

function waitLvl(w) {
  if (w <= 30) return "low";
  if (w <= 60) return "mid";
  return "high";
}

function escapeHtmlMap(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

document.addEventListener("DOMContentLoaded", initMap);
