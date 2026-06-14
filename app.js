// ウォルト・ディズニー・ワールド（フロリダ）待ち時間アプリ
// 待ち時間データ: ThemeParks.wiki API (https://api.themeparks.wiki/v1)
// 画像・解説リンク: Wikipedia API (https://en.wikipedia.org/w/api.php)

const API_BASE = "https://api.themeparks.wiki/v1";
const WIKI_API = "https://en.wikipedia.org/w/api.php";
const WIKI_CACHE_KEY = "wdw_wiki_cache_v3"; // v3: langlink方式（enUrl/jaUrl/jaName）

// 4パークのエンティティID（color/color2 はヘッダーのテーマカラー）
const PARKS = [
  { id: "75ea578a-adc8-4116-a54d-dccb60765ef9", name: "マジックキングダム", emoji: "🏰", color: "#5b6ee1", color2: "#8b5cf6" },
  { id: "47f90d2c-e191-4239-a466-5892ef59a88b", name: "エプコット", emoji: "🌐", color: "#1f9d8f", color2: "#3aa0d4" },
  { id: "288747d1-8b4f-4a64-867e-ea7c9b27bad8", name: "ハリウッドスタジオ", emoji: "🎬", color: "#d6446e", color2: "#f0883e" },
  { id: "1c84a229-8862-4648-9c71-378ddd2c7693", name: "アニマルキングダム", emoji: "🌳", color: "#3d9a55", color2: "#88b04b" },
];

const REFRESH_MS = 60 * 1000; // 60秒ごとに自動更新

// 各パークの定番人気アトラクション（PARKS と同じ並び順）。名前の部分一致で判定
const POPULAR = [
  // マジックキングダム
  ["Seven Dwarfs Mine Train", "TRON Lightcycle", "Space Mountain", "Big Thunder Mountain", "Haunted Mansion"],
  // エプコット
  ["Cosmic Rewind", "Test Track", "Frozen Ever After", "Remy's Ratatouille", "Soarin'"],
  // ハリウッドスタジオ
  ["Rise of the Resistance", "Slinky Dog Dash", "Smugglers Run", "Runaway Railway", "Tower of Terror"],
  // アニマルキングダム
  ["Flight of Passage", "Expedition Everest", "Kilimanjaro Safaris", "Na'vi River Journey", "Kali River Rapids"],
];

// 人気アトラクションなら順位(1..5)、そうでなければ 0 を返す
function popularRank(name) {
  const keys = POPULAR[currentParkIndex] || [];
  for (let i = 0; i < keys.length; i++) {
    if (name.includes(keys[i])) return i + 1;
  }
  return 0;
}
window.popularRank = popularRank; // map.js から利用

// 公式風アイコン（インラインSVG / currentColor で色追従）。map.js からも参照
const ICONS = {
  // アトラクション（観覧車）
  attraction:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.3"/><path d="M12 3v6.7M12 14.3V21M3 12h6.7M14.3 12H21M5.6 5.6l4.7 4.7M13.7 13.7l4.7 4.7M18.4 5.6l-4.7 4.7M10.3 13.7l-4.7 4.7"/></svg>',
  // レストラン（フォーク&ナイフ）
  restaurant:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3v7a2 2 0 0 0 4 0V3M8 10v11M16 3c-1.5 0-2.5 1.5-2.5 4s1 4 2.5 4M16 3v18"/></svg>',
  // パレード（きらめき）
  parade:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.8 4.7L18.5 9l-4.7 1.3L12 15l-1.8-4.7L5.5 9l4.7-1.3z"/><path d="M18 14l.8 2.2L21 17l-2.2.8L18 20l-.8-2.2L15 17l2.2-.8z"/><path d="M5.5 14l.7 1.8L8 16.5l-1.8.7L5.5 19l-.7-1.8L3 16.5l1.8-.7z"/></svg>',
  // マップ（ピン）
  map:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-6.5-5.5-6.5-10A6.5 6.5 0 0 1 12 4.5 6.5 6.5 0 0 1 18.5 11c0 4.5-6.5 10-6.5 10z"/><circle cx="12" cy="11" r="2.3"/></svg>',
};

// 状態
let currentParkIndex = 0;
let refreshTimer = null;
let lastData = null; // 直近に取得した liveData（再描画用）

// Wikipedia 情報のキャッシュ（名前 -> {img, url} もしくは {none:true}）
let wikiCache = loadWikiCache();

// DOM 参照
const parkSelectEl = document.getElementById("parkSelect");
const contentEl = document.getElementById("content");
const lastUpdatedEl = document.getElementById("lastUpdated");
const parkHoursEl = document.getElementById("parkHours");
const refreshBtn = document.getElementById("refreshBtn");
const openOnlyEl = document.getElementById("openOnly");
const sortByEl = document.getElementById("sortBy");
const sortChipEl = sortByEl ? sortByEl.closest(".chip") : null;
const categorySelectEl = document.getElementById("categorySelect");

// 表示中のカテゴリ（ATTRACTION / SHOW / RESTAURANT）
let currentCategory = "ATTRACTION";
// パークのタイムゾーン（時刻をパーク現地時間で表示するため）
let parkTimezone = "America/New_York";

// --- 初期化 ---
function init() {
  renderTabs();
  refreshBtn.addEventListener("click", () => loadPark(currentParkIndex));
  openOnlyEl.addEventListener("change", renderFromCache);
  sortByEl.addEventListener("change", renderFromCache);

  // パーク切替（ドロップダウン）
  parkSelectEl.addEventListener("change", () => {
    const i = Number(parkSelectEl.value);
    if (i === currentParkIndex) return;
    currentParkIndex = i;
    loadPark(i);
  });

  // カテゴリ切替（プルダウン）
  categorySelectEl.addEventListener("change", () => {
    currentCategory = categorySelectEl.value;
    updateControlsVisibility();
    renderFromCache();
  });
  updateControlsVisibility();

  // 下部ナビ等から呼べるようカテゴリ切替を公開
  window.setCategory = (cat) => {
    currentCategory = cat;
    if (categorySelectEl) categorySelectEl.value = cat;
    updateControlsVisibility();
    renderFromCache();
  };

  // スプラッシュは約1.8秒でフェードアウト
  setTimeout(hideSplash, 1800);

  loadPark(0);
}

// スプラッシュ画面を消す（二重実行ガード）
let splashHidden = false;
function hideSplash() {
  if (splashHidden) return;
  splashHidden = true;
  const s = document.getElementById("splash");
  if (!s) return;
  s.classList.add("hide");
  setTimeout(() => s.remove(), 600);
}

// カテゴリに応じてコントロールの表示/選択肢を調整
function updateControlsVisibility() {
  // 並び替えはアトラクション/ショーで意味が変わる
  if (sortChipEl) sortChipEl.style.display = currentCategory === "RESTAURANT" ? "none" : "";
  if (sortByEl) {
    const waitOpts = currentCategory === "ATTRACTION";
    sortByEl.options[0].text = waitOpts ? "待ち時間が長い順" : "上演が近い順";
    sortByEl.options[1].text = waitOpts ? "待ち時間が短い順" : "上演が遅い順";
  }
}

// My Disney Experience 風に Disney ブルーで統一（パークに依存しない）
function applyTheme() {
  const root = document.documentElement.style;
  root.setProperty("--park-a", "#1f6fd6");
  root.setProperty("--park-b", "#114b9e");
}

// パーク選択ドロップダウンを生成
function renderTabs() {
  applyTheme();
  if (!parkSelectEl) return;
  parkSelectEl.innerHTML = "";
  PARKS.forEach((park, i) => {
    const opt = document.createElement("option");
    opt.value = String(i);
    opt.textContent = `${park.emoji} ${park.name}`;
    parkSelectEl.appendChild(opt);
  });
  parkSelectEl.value = String(currentParkIndex);
}

// 指定パークのライブデータを取得
async function loadPark(index) {
  clearTimeout(refreshTimer);
  const park = PARKS[index];
  if (parkSelectEl) parkSelectEl.value = String(index);
  lastData = null;
  contentEl.innerHTML = `<div class="loading"><div class="spinner"></div><p>${park.name}を読み込み中…</p></div>`;
  parkHoursEl.textContent = "";
  refreshBtn.disabled = true;

  try {
    const res = await fetch(`${API_BASE}/entity/${park.id}/live`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    // タブ切り替えで別パークに移っていたら破棄
    if (index !== currentParkIndex) return;

    if (data.timezone) parkTimezone = data.timezone;
    lastData = data.liveData || [];
    renderFromCache();
    updateStatusLine();
  } catch (err) {
    if (index !== currentParkIndex) return;
    contentEl.innerHTML = `<div class="error">⚠️ データの取得に失敗しました。<br>${escapeHtml(err.message)}<br><br>しばらくしてから「↻ 更新」をお試しください。</div>`;
    lastUpdatedEl.textContent = "更新失敗";
  } finally {
    refreshBtn.disabled = false;
    // 自動更新を再スケジュール
    refreshTimer = setTimeout(() => loadPark(currentParkIndex), REFRESH_MS);
  }
}

// ステータス行（最終更新・件数）を表示
function updateStatusLine(count) {
  const now = new Date();
  const t = now.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  lastUpdatedEl.textContent = `最終更新: ${t}`;

  const open = (lastData || []).filter((e) => e.entityType === currentCategory && e.status === "OPERATING").length;
  const labels = { ATTRACTION: "アトラクション", SHOW: "ショー・パレード", RESTAURANT: "レストラン" };
  const emoji = { ATTRACTION: "🎢", SHOW: "🎭", RESTAURANT: "🍴" };
  if (open === 0) {
    parkHoursEl.textContent = "🌙 現在このパークは閉園中です";
  } else {
    parkHoursEl.textContent = `${emoji[currentCategory]} 営業中の${labels[currentCategory]}: ${open}件`;
  }
}

// キャッシュ済みデータから描画（カテゴリ・フィルタ・並び替え変更時に再利用）
function renderFromCache() {
  if (!lastData) return;
  // マップ表示中なら地図側も更新
  if (window.mapRefresh) window.mapRefresh();
  if (currentCategory === "SHOW") return renderShows();
  if (currentCategory === "RESTAURANT") return renderRestaurants();
  return renderAttractions();
}

// --- アトラクション ---
function renderAttractions() {
  let items = lastData.filter((e) => e.entityType === "ATTRACTION");

  if (openOnlyEl.checked) {
    items = items.filter((e) => e.status === "OPERATING");
  }

  const sortMode = sortByEl.value;
  items.sort((a, b) => {
    const wa = getWait(a);
    const wb = getWait(b);
    if (sortMode === "name") return a.name.localeCompare(b.name, "ja");
    if (sortMode === "waitAsc") return (wa ?? Infinity) - (wb ?? Infinity);
    return (wb ?? -1) - (wa ?? -1);
  });

  if (!paintGrid(items, "表示できるアトラクションがありません。", renderCard)) return;
  enrichWithWikipedia(items);
}

// --- ショー・パレード ---
function renderShows() {
  let items = lastData.filter((e) => e.entityType === "SHOW");
  if (openOnlyEl.checked) items = items.filter((e) => e.status === "OPERATING");

  const sortMode = sortByEl.value;
  items.sort((a, b) => {
    if (sortMode === "name") return a.name.localeCompare(b.name, "ja");
    const na = nextShowTime(a);
    const nb = nextShowTime(b);
    // 次の上演が近い順（予定なしは最後）
    const va = na ? na.getTime() : Infinity;
    const vb = nb ? nb.getTime() : Infinity;
    return sortMode === "waitAsc" ? vb - va : va - vb;
  });

  if (!paintGrid(items, "本日のショー・パレード情報はありません。", renderShowCard)) return;
  enrichWithWikipedia(items);
}

// --- レストラン ---
function renderRestaurants() {
  let items = lastData.filter((e) => e.entityType === "RESTAURANT");
  if (openOnlyEl.checked) items = items.filter((e) => e.status === "OPERATING");
  items.sort((a, b) => a.name.localeCompare(b.name, "ja"));

  contentEl.innerHTML = "";
  const note = document.createElement("div");
  note.className = "dining-note";
  note.textContent = "ℹ️ レストランのリアルタイム待ち時間は提供されていないため、営業状況とメニュー・予約情報へのリンクを表示しています。";
  contentEl.appendChild(note);

  if (items.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "表示できるレストランがありません。";
    contentEl.appendChild(empty);
    updateStatusLine();
    return;
  }

  const grid = document.createElement("div");
  grid.className = "attraction-grid";
  items.forEach((r) => grid.appendChild(renderRestaurantCard(r)));
  contentEl.appendChild(grid);
  updateStatusLine();
  enrichWithWikipedia(items);
}

// グリッドを描画する共通処理（空なら空表示）。描画したら true
function paintGrid(items, emptyMsg, cardFn) {
  if (items.length === 0) {
    contentEl.innerHTML = `<div class="empty">${emptyMsg}</div>`;
    updateStatusLine();
    return false;
  }
  const grid = document.createElement("div");
  grid.className = "attraction-grid";
  items.forEach((a) => grid.appendChild(cardFn(a)));
  contentEl.innerHTML = "";
  contentEl.appendChild(grid);
  updateStatusLine();
  return true;
}

// 標準待ち時間を取得（なければ null）
function getWait(entity) {
  const w = entity.queue?.STANDBY?.waitTime;
  return typeof w === "number" ? w : null;
}

// 1アトラクションのカードを生成
function renderCard(a) {
  const card = document.createElement("div");
  card.className = "card";
  card.dataset.name = a.name;
  card.dataset.type = "ATTRACTION";

  // 定番人気アトラクションの王冠バッジ（画像差し替えの影響を受けないようカード直下に配置）
  if (popularRank(a.name)) {
    const badge = document.createElement("div");
    badge.className = "rank-badge";
    badge.innerHTML = "<span>👑</span>人気";
    card.appendChild(badge);
  }

  // サムネイル画像（初期はプレースホルダ、後で Wikipedia 画像に差し替え）
  const thumb = document.createElement("div");
  thumb.className = "card-thumb placeholder";
  thumb.innerHTML = ICONS.attraction;
  card.appendChild(thumb);

  const body = document.createElement("div");
  body.className = "card-body";

  // 名前（リンクが付けば <a> に差し替え）
  const nameEl = document.createElement("div");
  nameEl.className = "card-name";
  nameEl.textContent = a.name;
  body.appendChild(nameEl);

  // サブ行：ライトニングレーン バッジ ＋ シングルライダー
  const sub = document.createElement("div");
  sub.className = "card-sub";
  const ll = buildLLBadge(a);
  if (ll) sub.appendChild(ll);
  const meta = buildMeta(a);
  if (meta) {
    const metaEl = document.createElement("span");
    metaEl.className = "card-meta";
    metaEl.textContent = meta;
    sub.appendChild(metaEl);
  }
  if (sub.children.length) body.appendChild(sub);
  card.appendChild(body);

  card.appendChild(renderWaitOrStatus(a));
  return card;
}

// 待ち時間 or ステータスバッジを生成
function renderWaitOrStatus(a) {
  const wait = getWait(a);

  if (a.status === "OPERATING" && wait !== null) {
    const el = document.createElement("div");
    el.className = "wait " + waitLevel(wait);
    el.innerHTML = `<div class="wait-num">${wait}</div><div class="wait-unit">分待ち</div>`;
    return el;
  }

  const badge = document.createElement("div");
  badge.className = "status-badge " + statusClass(a.status);
  badge.textContent = statusLabel(a.status, wait);
  return badge;
}

// 補足情報（シングルライダーのみ。LLは buildLLBadge で別表示）
function buildMeta(a) {
  const single = a.queue?.SINGLE_RIDER?.waitTime;
  return typeof single === "number" ? `シングルライダー ${single}分` : "";
}

// ライトニングレーン（ジーニープラス）バッジ要素。なければ null
function buildLLBadge(a) {
  const ret = a.queue?.PAID_RETURN_TIME;
  if (!(ret && ret.state === "AVAILABLE" && ret.returnStart)) return null;
  const el = document.createElement("span");
  el.className = "ll-badge";
  el.innerHTML = `<span class="ll-bolt">⚡</span>ライトニングレーン ${fmtTime(ret.returnStart)}〜`;
  return el;
}

// ISO時刻をパーク現地時間の "HH:MM" に整形
function fmtTime(iso) {
  return new Date(iso).toLocaleTimeString("ja-JP", {
    hour: "2-digit", minute: "2-digit", hour12: false, timeZone: parkTimezone,
  });
}

// ショーの次回上演時刻（今より後の最初の開始時刻）を返す
function nextShowTime(show) {
  const now = Date.now();
  const times = (show.showtimes || [])
    .map((s) => new Date(s.startTime))
    .filter((d) => !isNaN(d))
    .sort((a, b) => a - b);
  return times.find((d) => d.getTime() >= now) || null;
}

// --- ショー・パレードのカード ---
function renderShowCard(show) {
  const card = document.createElement("div");
  card.className = "card";
  card.dataset.name = show.name;
  card.dataset.type = "SHOW";

  const thumb = document.createElement("div");
  thumb.className = "card-thumb placeholder";
  thumb.innerHTML = ICONS.parade;
  card.appendChild(thumb);

  const body = document.createElement("div");
  body.className = "card-body";

  const nameEl = document.createElement("div");
  nameEl.className = "card-name";
  nameEl.textContent = show.name;
  body.appendChild(nameEl);

  const times = (show.showtimes || [])
    .map((s) => new Date(s.startTime))
    .filter((d) => !isNaN(d))
    .sort((a, b) => a - b);

  if (times.length > 0) {
    const now = Date.now();
    const next = times.find((d) => d.getTime() >= now);
    const wrap = document.createElement("div");
    wrap.className = "showtimes";
    times.forEach((d) => {
      const chip = document.createElement("span");
      const isNext = next && d.getTime() === next.getTime();
      chip.className = "showtime" + (isNext ? " next" : d.getTime() < now ? " past" : "");
      chip.textContent = fmtTime(d.toISOString());
      wrap.appendChild(chip);
    });
    body.appendChild(wrap);
    // 上演タイプ（Parade など Performance Time 以外のとき表示）
    const type = show.showtimes.find((s) => s.type && s.type !== "Performance Time")?.type;
    if (type) {
      const typeEl = document.createElement("div");
      typeEl.className = "show-type";
      typeEl.textContent = `🎬 ${type}`;
      body.appendChild(typeEl);
    }
  } else {
    const metaEl = document.createElement("div");
    metaEl.className = "card-meta";
    metaEl.textContent = "本日の上演予定なし";
    body.appendChild(metaEl);
  }
  card.appendChild(body);

  // 右側：次回時刻 or ステータス
  const next = nextShowTime(show);
  if (next && show.status === "OPERATING") {
    const nl = document.createElement("div");
    nl.className = "next-label";
    nl.innerHTML = `<div class="nl-cap">次回</div><div class="nl-time">${fmtTime(next.toISOString())}</div>`;
    card.appendChild(nl);
  } else {
    const badge = document.createElement("div");
    badge.className = "status-badge " + statusClass(show.status);
    badge.textContent = show.status === "OPERATING" ? "上演終了" : statusLabel(show.status, null);
    card.appendChild(badge);
  }
  return card;
}

// --- レストランのカード ---
function renderRestaurantCard(r) {
  const card = document.createElement("div");
  card.className = "card";
  card.dataset.name = r.name;
  card.dataset.type = "RESTAURANT";

  const thumb = document.createElement("div");
  thumb.className = "card-thumb placeholder";
  thumb.innerHTML = ICONS.restaurant;
  card.appendChild(thumb);

  const body = document.createElement("div");
  body.className = "card-body";
  const nameEl = document.createElement("div");
  nameEl.className = "card-name";
  nameEl.textContent = r.name;
  body.appendChild(nameEl);

  const metaEl = document.createElement("div");
  metaEl.className = "card-meta";
  metaEl.textContent = r.status === "OPERATING" ? "🟢 営業中" : "⚪ 営業時間外";
  body.appendChild(metaEl);
  card.appendChild(body);

  // 右側：公式の検索リンク（メニュー・予約）
  const link = document.createElement("a");
  link.className = "dining-action";
  link.target = "_blank";
  link.rel = "noopener";
  link.href = "https://disneyworld.disney.go.com/dining/#/search/" + encodeURIComponent(r.name);
  link.innerHTML = "予約・<br>メニュー";
  card.appendChild(link);
  return card;
}

// --- Wikipedia 画像・リンク補完 ---
async function enrichWithWikipedia(attractions) {
  // 重複名を除いて未取得のものだけ問い合わせ
  const names = [...new Set(attractions.map((a) => a.name))];
  for (const name of names) {
    const cached = wikiCache[name];
    if (cached) {
      applyWiki(name, cached);
      continue;
    }
    // キャッシュなし → 取得（並列に投げる）
    fetchWiki(name).then((info) => {
      wikiCache[name] = info || { none: true };
      saveWikiCache();
      applyWiki(name, wikiCache[name]);
    }).catch(() => {});
  }
}

// Wikipedia から画像・ページURL・日本語名を取得
// 英語版を検索し、その記事の言語間リンク(langlinks→ja)から日本語名/URLを取得。
// langlink は 1:1 対応なので無関係な記事を拾わない（無ければ日本語名なし）。
async function fetchWiki(name) {
  const params = new URLSearchParams({
    action: "query",
    generator: "search",
    gsrsearch: `${name} Walt Disney World`,
    gsrlimit: "1",
    prop: "pageimages|info|langlinks",
    inprop: "url",
    lllang: "ja",
    lllimit: "1",
    llprop: "url",
    piprop: "thumbnail",
    pithumbsize: "400",
    format: "json",
    formatversion: "2",
    origin: "*",
    redirects: "1",
  });
  try {
    const res = await fetch(`${WIKI_API}?${params}`);
    if (!res.ok) return null;
    const json = await res.json();
    const pages = json?.query?.pages;
    if (!pages) return null;
    const page = Array.isArray(pages) ? pages[0] : Object.values(pages)[0];
    if (!page) return null;
    const ja = page.langlinks && page.langlinks[0];
    const jaName = ja && ja.lang === "ja" ? ja.title || null : null;
    const jaUrl = ja && ja.url ? ja.url : null;
    return {
      img: page.thumbnail?.source || null,
      enUrl: page.fullurl || null,
      jaName,
      jaUrl,
    };
  } catch {
    return null;
  }
}

// 取得済み Wikipedia 情報を該当カードへ反映
function applyWiki(name, info) {
  if (!info || info.none) return;
  const cards = contentEl.querySelectorAll(`.card[data-name="${cssEscape(name)}"]`);
  cards.forEach((card) => {
    const isAttraction = card.dataset.type === "ATTRACTION";
    // リンク先：アトラクションは日本語版優先、それ以外は英語版
    // 第三者(Wikipedia)由来のURLは https のみ許可（javascript: 等を防止）
    const linkUrl = safeHttpUrl((isAttraction && info.jaUrl) ? info.jaUrl : info.enUrl);
    const imgUrl = safeHttpUrl(info.img);

    // 画像
    if (imgUrl) {
      const thumb = card.querySelector(".card-thumb");
      if (thumb && !thumb.dataset.loaded) {
        thumb.dataset.loaded = "1";
        const placeholder = thumb.innerHTML; // 元のSVGプレースホルダを保持
        thumb.classList.remove("placeholder");
        thumb.textContent = "";
        const img = document.createElement("img");
        img.src = imgUrl;
        img.alt = name;
        img.loading = "lazy";
        img.onerror = () => {
          thumb.classList.add("placeholder");
          thumb.innerHTML = placeholder;
        };
        thumb.appendChild(img);
      }
    }
    // 名前をリンク化
    if (linkUrl) {
      const nameEl = card.querySelector(".card-name");
      if (nameEl && nameEl.tagName !== "A") {
        const a = document.createElement("a");
        a.className = "card-name";
        a.href = linkUrl;
        a.target = "_blank";
        a.rel = "noopener";
        a.textContent = nameEl.textContent;
        nameEl.replaceWith(a);
      }
      // 画像もクリックでページへ
      const thumb = card.querySelector(".card-thumb img");
      if (thumb && !thumb.parentElement.dataset.linked) {
        thumb.parentElement.dataset.linked = "1";
        thumb.style.cursor = "pointer";
        thumb.addEventListener("click", () => window.open(linkUrl, "_blank", "noopener"));
      }
    }
    // 日本語名は「アトラクションのみ」名前の下に小さく表示（英語名と異なる場合）
    if (isAttraction && info.jaName && info.jaName !== name) {
      const nameEl = card.querySelector(".card-name");
      if (nameEl && !card.querySelector(".card-ja")) {
        const ja = document.createElement("div");
        ja.className = "card-ja";
        ja.textContent = info.jaName;
        nameEl.insertAdjacentElement("afterend", ja);
      }
    }
  });
}

// --- ユーティリティ ---

// 第三者由来のURLは https のみ許可（javascript:/data: 等のスキームを除外）
function safeHttpUrl(u) {
  return typeof u === "string" && /^https:\/\//i.test(u) ? u : null;
}

// 待ち時間の長さで色分けレベルを返す
function waitLevel(w) {
  if (w <= 30) return "low";
  if (w <= 60) return "mid";
  return "high";
}

// ステータス → CSS クラス
function statusClass(status) {
  switch (status) {
    case "DOWN": return "status-down";
    case "REFURBISHMENT":
    case "CLOSED": return "status-closed";
    default: return "status-special";
  }
}

// ステータス → 日本語ラベル
function statusLabel(status, wait) {
  switch (status) {
    case "OPERATING": return wait === null ? "運営中" : `${wait}分`;
    case "DOWN": return "一時停止";
    case "CLOSED": return "クローズ";
    case "REFURBISHMENT": return "改修中";
    default: return status || "—";
  }
}

// CSS セレクタ用のエスケープ
function cssEscape(s) {
  if (window.CSS && CSS.escape) return CSS.escape(s);
  return s.replace(/["\\]/g, "\\$&");
}

// HTML エスケープ
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

// Wikipedia キャッシュの読み書き
function loadWikiCache() {
  try {
    return JSON.parse(localStorage.getItem(WIKI_CACHE_KEY)) || {};
  } catch {
    return {};
  }
}
function saveWikiCache() {
  try {
    localStorage.setItem(WIKI_CACHE_KEY, JSON.stringify(wikiCache));
  } catch {}
}

// ページ離脱時にタイマー停止
window.addEventListener("beforeunload", () => clearTimeout(refreshTimer));

document.addEventListener("DOMContentLoaded", init);
