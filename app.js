(() => {
  'use strict';

  const STORAGE_KEY = 'cold_allergy_med_records_v1';
  const BRANDS_STORAGE_KEY = 'cold_allergy_med_brands_v1';
  const GITHUB_SYNC_KEY = 'cold_allergy_github_sync_v1';
  const MAX_TOMBSTONES = 200;
  const DEFAULT_BRANDS = ['艾來', '舒敏寧'];
  const SCHEMA_VERSION = '1.0.0';
  const APP_NAME = '冷因性過敏抗組織胺用藥記錄表';
  const VALID_REASONS = ['癢得受不了', '運動前預防', '其他'];
  const VALID_TRIGGERS = ['冷氣', '吹風', '冷水', '溫差', '其他'];
  const CSV_HEADERS = [
    'id',
    'takenAt',
    'medName',
    'dose',
    'reasons',
    'tempC',
    'trigger',
    'severity',
    'note',
    'intervalHoursFromPrev',
  ];

  const HOUR_MS = 3600 * 1000;
  const DAY_MS = 24 * HOUR_MS;

  /** @type {Array<object>} */
  let records = [];
  /** @type {Array<string>} */
  let customBrands = [];
  let syncConfig = {
    repo: '',
    branch: 'main',
    path: 'data/records.json',
    token: '',
    autoSync: false,
    lastSyncedAt: null,
    deletedIds: {},
  };
  let autoSyncTimer = null;
  let isSyncBusy = false;
  let selectedBrand = DEFAULT_BRANDS[0];
  let quickReason = '癢得受不了';
  let chartMode = 'week';
  let toastTimer = null;

  /* =========================================================
   * 純函式：日期、格式、驗證、週期計算、CSV
   * ========================================================= */

  function generateId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return 'rec_' + crypto.randomUUID();
    }
    return 'rec_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function toLocalDateInput(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }

  function toLocalTimeInput(date) {
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  }

  function formatDisplayDateTime(isoString) {
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return isoString;
    const weekDays = ['日', '一', '二', '三', '四', '五', '六'];
    return {
      dateTime: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`,
      weekLabel: `週${weekDays[d.getDay()]}`,
      monthKey: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`,
    };
  }

  function formatDurationHours(hours) {
    if (hours === null || hours === undefined || Number.isNaN(hours)) return '--';
    if (hours < 0) return '0 小時';
    if (hours < 24) {
      return `${round1(hours)} 小時`;
    }
    const days = Math.floor(hours / 24);
    const remHours = round1(hours - days * 24);
    if (remHours <= 0) {
      return `${days} 天`;
    }
    return `${days} 天 ${remHours} 小時`;
  }

  function round1(n) {
    return Math.round(n * 10) / 10;
  }

  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  function sanitizeRecord(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const takenAtDate = new Date(raw.takenAt);
    if (Number.isNaN(takenAtDate.getTime())) return null;

    const reasons = Array.isArray(raw.reasons)
      ? Array.from(new Set(raw.reasons.filter((r) => VALID_REASONS.includes(r))))
      : [];
    if (reasons.length === 0) {
      reasons.push('其他');
    }

    const tempVal =
      raw.tempC === '' || raw.tempC === null || raw.tempC === undefined
        ? null
        : Number(raw.tempC);
    const tempC = tempVal !== null && Number.isFinite(tempVal) ? tempVal : null;

    const trigger = VALID_TRIGGERS.includes(raw.trigger) ? raw.trigger : null;

    const sevVal =
      raw.severity === '' || raw.severity === null || raw.severity === undefined
        ? null
        : Number(raw.severity);
    const severity =
      sevVal !== null && Number.isInteger(sevVal) && sevVal >= 1 && sevVal <= 5
        ? sevVal
        : null;

    const medName = String(raw.medName ?? '抗組織胺').trim() || '抗組織胺';
    const dose = String(raw.dose ?? '1 顆').trim() || '1 顆';
    const note = String(raw.note ?? '').trim();
    const id = String(raw.id ?? '').trim() || generateId();

    const updatedRaw = raw.updatedAt ? new Date(raw.updatedAt) : null;
    const updatedAt =
      updatedRaw && !Number.isNaN(updatedRaw.getTime())
        ? updatedRaw.toISOString()
        : takenAtDate.toISOString();

    return {
      id,
      takenAt: takenAtDate.toISOString(),
      updatedAt,
      medName,
      dose,
      reasons,
      tempC,
      trigger,
      severity,
      note,
    };
  }

  /**
   * 依 takenAt 升冪（同時間依 id 升冪）排序並計算相鄰間隔（小時）
   */
  function sortAndEnrichRecords(list) {
    const sorted = [...list].sort((a, b) => {
      const diff = new Date(a.takenAt).getTime() - new Date(b.takenAt).getTime();
      if (diff !== 0) return diff;
      return String(a.id).localeCompare(String(b.id));
    });

    return sorted.map((rec, idx) => {
      if (idx === 0) {
        return { ...rec, intervalHoursFromPrev: null };
      }
      const prevMs = new Date(sorted[idx - 1].takenAt).getTime();
      const currMs = new Date(rec.takenAt).getTime();
      const intervalHours = Math.max(0, (currMs - prevMs) / HOUR_MS);
      return { ...rec, intervalHoursFromPrev: round2(intervalHours) };
    });
  }

  function average(nums) {
    if (!nums.length) return null;
    return nums.reduce((sum, n) => sum + n, 0) / nums.length;
  }

  /**
   * 核心統計演算法（純函式，方便測試）
   */
  function computeStats(list, now = new Date()) {
    const nowMs = now.getTime();
    const enriched = sortAndEnrichRecords(list);
    const total = enriched.length;

    const hasFuture = enriched.some((r) => new Date(r.takenAt).getTime() > nowMs);
    const pastOrNow = enriched.filter((r) => new Date(r.takenAt).getTime() <= nowMs);
    const lastRecord = pastOrNow.length ? pastOrNow[pastOrNow.length - 1] : null;
    const sinceLastHours = lastRecord
      ? Math.max(0, (nowMs - new Date(lastRecord.takenAt).getTime()) / HOUR_MS)
      : null;

    const allIntervals = enriched
      .filter((r) => r.intervalHoursFromPrev !== null)
      .map((r) => r.intervalHoursFromPrev);

    const window7Start = nowMs - 7 * DAY_MS;
    const window30Start = nowMs - 30 * DAY_MS;

    const records7d = pastOrNow.filter((r) => new Date(r.takenAt).getTime() >= window7Start);
    const records30d = pastOrNow.filter((r) => new Date(r.takenAt).getTime() >= window30Start);

    const intervals7d = records7d
      .filter((r) => r.intervalHoursFromPrev !== null)
      .map((r) => r.intervalHoursFromPrev);

    const intervals30d = records30d
      .filter((r) => r.intervalHoursFromPrev !== null)
      .map((r) => r.intervalHoursFromPrev);

    let minInterval = null;
    let maxInterval = null;
    let minRecord = null;
    let maxRecord = null;

    for (const r of enriched) {
      if (r.intervalHoursFromPrev === null) continue;
      if (minInterval === null || r.intervalHoursFromPrev < minInterval) {
        minInterval = r.intervalHoursFromPrev;
        minRecord = r;
      }
      if (maxInterval === null || r.intervalHoursFromPrev > maxInterval) {
        maxInterval = r.intervalHoursFromPrev;
        maxRecord = r;
      }
    }

    const byReason = {};
    for (const reason of VALID_REASONS) {
      const matched = enriched.filter((r) => r.reasons.includes(reason));
      const rIntervals = [];
      for (let i = 1; i < matched.length; i++) {
        const diffHours =
          (new Date(matched[i].takenAt).getTime() - new Date(matched[i - 1].takenAt).getTime()) /
          HOUR_MS;
        rIntervals.push(Math.max(0, diffHours));
      }
      byReason[reason] = {
        count: matched.length,
        sharePct: total > 0 ? round1((matched.length / total) * 100) : 0,
        avgIntervalHours: average(rIntervals),
      };
    }

    return {
      enriched,
      total,
      hasFuture,
      lastRecord,
      sinceLastHours,
      avgAllHours: average(allIntervals),
      avg7dHours: average(intervals7d),
      count7d: records7d.length,
      avg30dHours: average(intervals30d),
      count30d: records30d.length,
      minInterval,
      maxInterval,
      minRecord,
      maxRecord,
      byReason,
    };
  }

  function escapeCsvField(value) {
    if (value === null || value === undefined) return '';
    const str = String(value);
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function buildCsvContent(list) {
    const enriched = sortAndEnrichRecords(list);
    const lines = [CSV_HEADERS.join(',')];
    for (const r of enriched) {
      const row = [
        r.id,
        r.takenAt,
        r.medName,
        r.dose,
        r.reasons.join(';'),
        r.tempC ?? '',
        r.trigger ?? '',
        r.severity ?? '',
        r.note ?? '',
        r.intervalHoursFromPrev ?? '',
      ];
      lines.push(row.map(escapeCsvField).join(','));
    }
    // 加上 UTF-8 BOM，確保 Windows Excel 開啟繁體中文不亂碼
    return '\uFEFF' + lines.join('\r\n');
  }

  function getIsoWeekKey(date) {
    const temp = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const dayNum = temp.getDay() || 7;
    temp.setDate(temp.getDate() + 4 - dayNum);
    const yearStart = new Date(temp.getFullYear(), 0, 1);
    const weekNo = Math.ceil(((temp - yearStart) / DAY_MS + 1) / 7);
    return `${temp.getFullYear()}-W${pad2(weekNo)}`;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getReasonBadgeClass(reason) {
    if (reason === '癢得受不了') return 'badge-itch';
    if (reason === '運動前預防') return 'badge-exercise';
    return 'badge-other';
  }

  /* =========================================================
   * localStorage 讀寫
   * ========================================================= */

  function loadRecords() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && Array.isArray(parsed.records)
          ? parsed.records
          : [];
      return list.map(sanitizeRecord).filter(Boolean);
    } catch {
      return [];
    }
  }

  function saveRecords() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
    } catch {
      showToast('儲存失敗：瀏覽器空間可能已滿或停用 localStorage', true);
    }
  }

  function getAllBrands() {
    return [...DEFAULT_BRANDS, ...customBrands];
  }

  function loadCustomBrands() {
    try {
      const raw = localStorage.getItem(BRANDS_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return Array.from(
        new Set(
          parsed
            .map((b) => String(b ?? '').trim())
            .filter((b) => b.length > 0 && !DEFAULT_BRANDS.includes(b))
        )
      );
    } catch {
      return [];
    }
  }

  function saveCustomBrands() {
    try {
      localStorage.setItem(BRANDS_STORAGE_KEY, JSON.stringify(customBrands));
    } catch {
      showToast('廠牌儲存失敗：瀏覽器可能停用 localStorage', true);
    }
  }

  function renderBrandChips() {
    const container = document.getElementById('brand-chips');
    if (!container) return;
    const currentMed = (document.getElementById('input-med')?.value || '').trim();
    const allBrands = getAllBrands();

    container.innerHTML = allBrands
      .map((brand) => {
        const isCustom = !DEFAULT_BRANDS.includes(brand);
        const isActive = currentMed === brand;
        const safe = escapeHtml(brand);
        return `
          <span class="brand-chip-wrap ${isActive ? 'is-active' : ''}">
            <button type="button" class="brand-chip-btn" data-select-brand="${safe}">${safe}</button>
            ${isCustom ? `<button type="button" class="brand-chip-del" data-remove-brand="${safe}" title="移除自訂廠牌「${safe}」" aria-label="移除自訂廠牌 ${safe}">×</button>` : ''}
          </span>
        `;
      })
      .join('');
  }

  function updateQuickLogButtonLabel() {
    const labelEl = document.getElementById('btn-quick-log-text');
    if (labelEl) {
      labelEl.textContent = `現在吃藥（${selectedBrand} 1 顆）`;
    }
  }

  function selectBrand(brand) {
    const clean = String(brand ?? '').trim();
    if (!clean) return;
    selectedBrand = clean;
    document.getElementById('input-med').value = clean;
    renderBrandChips();
    updateQuickLogButtonLabel();
  }

  function addCustomBrand() {
    const input = document.getElementById('input-new-brand');
    const name = input.value.trim();
    if (!name) {
      showToast('請先輸入要新增的廠牌名稱', true);
      input.focus();
      return;
    }
    const existing = getAllBrands();
    if (existing.includes(name)) {
      selectBrand(name);
      input.value = '';
      showToast(`已切換至既有廠牌「${name}」`);
      return;
    }
    customBrands.push(name);
    saveCustomBrands();
    input.value = '';
    selectBrand(name);
    showToast(`已新增自訂廠牌「${name}」`);
    scheduleAutoSync();
  }

  function removeCustomBrand(name) {
    if (DEFAULT_BRANDS.includes(name)) return;
    customBrands = customBrands.filter((b) => b !== name);
    saveCustomBrands();
    if (selectedBrand === name) {
      selectedBrand = DEFAULT_BRANDS[0];
    }
    const medInput = document.getElementById('input-med');
    if (medInput.value.trim() === name) {
      medInput.value = selectedBrand;
    }
    renderBrandChips();
    updateQuickLogButtonLabel();
    showToast(`已移除自訂廠牌「${name}」`);
    scheduleAutoSync();
  }

  /* =========================================================
   * GitHub Private Repo 同步（UTF-8 Base64 + 雙向安全合併）
   * ========================================================= */

  function utf8ToBase64(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function base64ToUtf8(b64) {
    const cleaned = String(b64 || '').replace(/\s+/g, '');
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8').decode(bytes);
  }

  function normalizeRepoPath(rawPath) {
    return String(rawPath || '')
      .trim()
      .replace(/^\/+|\/+$/g, '');
  }

  function isValidRepoSlug(repo) {
    return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(String(repo || '').trim());
  }

  function isValidSyncPath(path) {
    const p = normalizeRepoPath(path);
    return p.length > 0 && !p.includes('..');
  }

  function pruneDeletedIds(map) {
    const entries = Object.entries(map || {}).filter(([, ts]) => {
      const d = new Date(ts);
      return !Number.isNaN(d.getTime());
    });
    entries.sort((a, b) => new Date(b[1]).getTime() - new Date(a[1]).getTime());
    const pruned = {};
    for (const [id, ts] of entries.slice(0, MAX_TOMBSTONES)) {
      pruned[id] = new Date(ts).toISOString();
    }
    return pruned;
  }

  function loadSyncConfig() {
    const defaults = {
      repo: '',
      branch: 'main',
      path: 'data/records.json',
      token: '',
      autoSync: false,
      lastSyncedAt: null,
      deletedIds: {},
    };
    try {
      const raw = localStorage.getItem(GITHUB_SYNC_KEY);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return defaults;
      return {
        repo: String(parsed.repo || '').trim(),
        branch: String(parsed.branch || 'main').trim() || 'main',
        path: normalizeRepoPath(parsed.path || 'data/records.json') || 'data/records.json',
        token: String(parsed.token || '').trim(),
        autoSync: Boolean(parsed.autoSync),
        lastSyncedAt: parsed.lastSyncedAt || null,
        deletedIds: pruneDeletedIds(parsed.deletedIds),
      };
    } catch {
      return defaults;
    }
  }

  function saveSyncConfig() {
    try {
      syncConfig.deletedIds = pruneDeletedIds(syncConfig.deletedIds);
      localStorage.setItem(GITHUB_SYNC_KEY, JSON.stringify(syncConfig));
    } catch {
      showToast('同步設定儲存失敗：瀏覽器空間可能已滿', true);
    }
  }

  function recordDeletedId(id) {
    if (!id) return;
    syncConfig.deletedIds = pruneDeletedIds({
      ...syncConfig.deletedIds,
      [id]: new Date().toISOString(),
    });
    saveSyncConfig();
  }

  function clearDeletedId(id) {
    if (!id || !syncConfig.deletedIds[id]) return;
    delete syncConfig.deletedIds[id];
    saveSyncConfig();
  }

  function mergeDeletedIds(localMap, remoteMap) {
    const merged = { ...(localMap || {}) };
    for (const [id, remoteTs] of Object.entries(remoteMap || {})) {
      const rMs = new Date(remoteTs).getTime();
      if (Number.isNaN(rMs)) continue;
      const lMs = merged[id] ? new Date(merged[id]).getTime() : -1;
      if (rMs > lMs) {
        merged[id] = new Date(rMs).toISOString();
      }
    }
    return pruneDeletedIds(merged);
  }

  function mergeRecords(localList, remoteList, mergedDeletedIds) {
    const byId = new Map();
    const consider = (raw) => {
      const clean = sanitizeRecord(raw);
      if (!clean) return;
      const prev = byId.get(clean.id);
      if (!prev) {
        byId.set(clean.id, clean);
        return;
      }
      const prevTs = new Date(prev.updatedAt || prev.takenAt).getTime();
      const currTs = new Date(clean.updatedAt || clean.takenAt).getTime();
      if (currTs >= prevTs) {
        byId.set(clean.id, clean);
      }
    };

    (localList || []).forEach(consider);
    (remoteList || []).forEach(consider);

    const result = [];
    for (const rec of byId.values()) {
      const delTsStr = mergedDeletedIds && mergedDeletedIds[rec.id];
      if (delTsStr) {
        const delMs = new Date(delTsStr).getTime();
        const recMs = new Date(rec.updatedAt || rec.takenAt).getTime();
        if (delMs >= recMs) continue;
      }
      result.push(rec);
    }
    return result;
  }

  function mergeBrands(localBrands, remoteBrands) {
    const out = [];
    const seen = new Set(DEFAULT_BRANDS);
    for (const raw of [...(localBrands || []), ...(remoteBrands || [])]) {
      const name = String(raw ?? '').trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      out.push(name);
    }
    return out;
  }

  function isSyncConfigured(cfg = syncConfig) {
    return (
      isValidRepoSlug(cfg.repo) &&
      String(cfg.branch || '').trim().length > 0 &&
      isValidSyncPath(cfg.path) &&
      String(cfg.token || '').trim().length > 0
    );
  }

  function readSyncFormInputs() {
    const repo = document.getElementById('sync-repo').value.trim();
    const branch = document.getElementById('sync-branch').value.trim() || 'main';
    const path = normalizeRepoPath(document.getElementById('sync-path').value) || 'data/records.json';
    const token = document.getElementById('sync-token').value.trim();
    const autoSync = document.getElementById('sync-auto').checked;
    return { repo, branch, path, token, autoSync };
  }

  function populateSyncFormInputs() {
    document.getElementById('sync-repo').value = syncConfig.repo;
    document.getElementById('sync-branch').value = syncConfig.branch || 'main';
    document.getElementById('sync-path').value = syncConfig.path || 'data/records.json';
    document.getElementById('sync-token').value = syncConfig.token;
    document.getElementById('sync-auto').checked = Boolean(syncConfig.autoSync);
    updateSyncStatusUI();
  }

  function setSyncInlineStatus(message, tone = 'info') {
    const box = document.getElementById('sync-status-msg');
    if (!box) return;
    if (!message) {
      box.hidden = true;
      box.textContent = '';
      box.className = 'sync-status-msg';
      return;
    }
    box.hidden = false;
    box.textContent = message;
    box.className = `sync-status-msg ${tone === 'ok' ? 'is-ok' : tone === 'warn' ? 'is-warn' : tone === 'error' ? 'is-error' : ''}`;
  }

  function updateSyncStatusUI(state = null, customLabel = null) {
    const badge = document.getElementById('header-sync-badge');
    const badgeText = document.getElementById('header-sync-text');
    const pill = document.getElementById('sync-summary-pill');
    const lastEl = document.getElementById('sync-last-time');

    const configured = isSyncConfigured();
    const effectiveState = state || (isSyncBusy ? 'syncing' : configured ? (syncConfig.lastSyncedAt ? 'ok' : 'idle') : 'idle');

    badge.classList.remove('is-ok', 'is-syncing', 'is-error', 'is-idle');
    badge.classList.add(`is-${effectiveState}`);

    pill.classList.remove('is-ok', 'is-error');
    if (effectiveState === 'ok') pill.classList.add('is-ok');
    if (effectiveState === 'error') pill.classList.add('is-error');

    if (customLabel) {
      badgeText.textContent = customLabel;
      pill.textContent = customLabel;
    } else if (effectiveState === 'syncing') {
      badgeText.textContent = '同步中...';
      pill.textContent = '同步中';
    } else if (!configured) {
      badgeText.textContent = '未啟用雲端同步';
      pill.textContent = '未設定';
    } else if (effectiveState === 'error') {
      badgeText.textContent = '同步異常';
      pill.textContent = '同步失敗';
    } else if (syncConfig.lastSyncedAt) {
      badgeText.textContent = syncConfig.autoSync ? '自動同步中' : '已同步';
      pill.textContent = syncConfig.autoSync ? '已啟用自動同步' : '已設定';
    } else {
      badgeText.textContent = '同步已設定';
      pill.textContent = '待同步';
    }

    if (syncConfig.lastSyncedAt) {
      const fmt = formatDisplayDateTime(syncConfig.lastSyncedAt);
      lastEl.textContent = `上次同步：${typeof fmt === 'object' ? fmt.dateTime : syncConfig.lastSyncedAt}`;
    } else {
      lastEl.textContent = configured ? '尚未執行同步' : '僅連線您自己的 Private Repo';
    }
  }

  function validateSyncConfigOrNotify(cfg) {
    if (!isValidRepoSlug(cfg.repo)) {
      setSyncInlineStatus('Repo 格式錯誤，請填寫 owner/repo（例如：yourname/my-med-data）。', 'error');
      return false;
    }
    if (!cfg.branch) {
      setSyncInlineStatus('請填寫分支名稱（預設 main）。', 'error');
      return false;
    }
    if (!isValidSyncPath(cfg.path)) {
      setSyncInlineStatus('檔案路徑格式無效，不可為空白或包含 .. 。', 'error');
      return false;
    }
    if (!cfg.token) {
      setSyncInlineStatus('請先填入 GitHub Fine-grained Token。', 'error');
      return false;
    }
    return true;
  }

  function formatGithubHttpError(status, context = 'sync') {
    if (status === 401) return '401 驗證失敗：Token 無效或已過期，請重新產生 Fine-grained Token。';
    if (status === 403) return '403 權限不足：請確認 Token 已勾選該 Repo 的 Contents: Read and write，或稍候再試。';
    if (status === 404) {
      return context === 'repo'
        ? '404 找不到 Repo：請確認 owner/repo 名稱是否正確，以及 Token 是否授權存取該 Private Repo。'
        : '404 找不到遠端檔案或分支：請確認分支與路徑（若是首次使用，請先按「推送到 GitHub」建立檔案）。';
    }
    if (status === 409) return '409 遠端版本衝突：請再試一次推送。';
    return `GitHub API 回傳錯誤（HTTP ${status}）。`;
  }

  function buildGithubHeaders(token) {
    return {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
    };
  }

  function encodeRepoPath(path) {
    return normalizeRepoPath(path)
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
  }

  function parseRemotePayload(text) {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) {
      return { records: parsed, brands: [], deletedIds: {} };
    }
    if (parsed && typeof parsed === 'object') {
      return {
        records: Array.isArray(parsed.records) ? parsed.records : [],
        brands: Array.isArray(parsed.brands) ? parsed.brands : [],
        deletedIds: parsed.deletedIds && typeof parsed.deletedIds === 'object' ? parsed.deletedIds : {},
      };
    }
    throw new Error('遠端 JSON 格式不符');
  }

  async function githubGetFile(cfg) {
    const [owner, repo] = cfg.repo.split('/');
    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodeRepoPath(cfg.path)}?ref=${encodeURIComponent(cfg.branch)}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: buildGithubHeaders(cfg.token),
      cache: 'no-store',
    });
    if (res.status === 404) {
      return { exists: false, sha: null, payload: null };
    }
    if (!res.ok) {
      const err = new Error(formatGithubHttpError(res.status, 'file'));
      err.status = res.status;
      throw err;
    }
    const data = await res.json();
    const rawText = base64ToUtf8(data.content || '');
    const payload = parseRemotePayload(rawText);
    return { exists: true, sha: data.sha || null, payload };
  }

  async function githubPutFile(cfg, payload, sha) {
    const [owner, repo] = cfg.repo.split('/');
    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodeRepoPath(cfg.path)}`;
    const body = {
      message: `sync: 更新冷因性過敏用藥紀錄 (${new Date().toISOString().slice(0, 16).replace('T', ' ')})`,
      content: utf8ToBase64(JSON.stringify(payload, null, 2)),
      branch: cfg.branch,
    };
    if (sha) body.sha = sha;
    const res = await fetch(url, {
      method: 'PUT',
      headers: {
        ...buildGithubHeaders(cfg.token),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const err = new Error(formatGithubHttpError(res.status, 'file'));
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  function applySyncFormToConfig(showFeedback = true) {
    const form = readSyncFormInputs();
    syncConfig = {
      ...syncConfig,
      ...form,
    };
    saveSyncConfig();
    updateSyncStatusUI();
    if (showFeedback) {
      if (isSyncConfigured(syncConfig)) {
        setSyncInlineStatus('已儲存同步設定（僅存於此瀏覽器本機）。', 'ok');
        showToast('已儲存 GitHub 同步設定');
      } else {
        setSyncInlineStatus('設定已暫存；請完整填寫 Repo、分支、路徑與 Token 後即可連線。', 'warn');
      }
    }
    return syncConfig;
  }

  async function testGithubConnection() {
    const cfg = applySyncFormToConfig(false);
    if (!validateSyncConfigOrNotify(cfg)) return;

    isSyncBusy = true;
    updateSyncStatusUI('syncing', '測試連線中...');
    setSyncInlineStatus('正在測試 GitHub Repo 連線...', 'info');
    try {
      const [owner, repo] = cfg.repo.split('/');
      const res = await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, {
        method: 'GET',
        headers: buildGithubHeaders(cfg.token),
        cache: 'no-store',
      });
      if (!res.ok) {
        const err = new Error(formatGithubHttpError(res.status, 'repo'));
        err.status = res.status;
        throw err;
      }
      const repoData = await res.json();
      if (!repoData.private) {
        setSyncInlineStatus('警告：此 Repo 為「公開（Public）」！強烈建議改用 Private Repo 儲存個人用藥紀錄。', 'warn');
        updateSyncStatusUI('ok', '連線成功（非私人）');
        showToast('提醒：目標 Repo 不是 Private！', true);
      } else {
        setSyncInlineStatus(`連線成功！已驗證 Private Repo：${repoData.full_name}（預設分支：${repoData.default_branch}）。`, 'ok');
        updateSyncStatusUI('ok', '連線正常');
        showToast('GitHub Private Repo 連線成功');
      }
    } catch (err) {
      const msg = err && err.status ? err.message : '無法連線至 GitHub，請檢查網路狀態。';
      setSyncInlineStatus(msg, 'error');
      updateSyncStatusUI('error', '連線失敗');
      showToast(msg, true);
    } finally {
      isSyncBusy = false;
    }
  }

  async function pullFromGitHub() {
    const cfg = applySyncFormToConfig(false);
    if (!validateSyncConfigOrNotify(cfg)) return;
    if (isSyncBusy) return;

    isSyncBusy = true;
    updateSyncStatusUI('syncing', '拉取中...');
    setSyncInlineStatus('正在從 GitHub 私人 Repo 拉取並合併資料...', 'info');
    try {
      const remote = await githubGetFile(cfg);
      if (!remote.exists) {
        setSyncInlineStatus('找不到遠端資料檔（404）：若這是新 Repo，請先按「推送到 GitHub」建立檔案。', 'warn');
        updateSyncStatusUI('idle', '遠端尚無檔案');
        return;
      }
      const mergedDeleted = mergeDeletedIds(syncConfig.deletedIds, remote.payload.deletedIds);
      const mergedRecords = mergeRecords(records, remote.payload.records, mergedDeleted);
      const mergedBrands = mergeBrands(customBrands, remote.payload.brands);

      syncConfig.deletedIds = mergedDeleted;
      syncConfig.lastSyncedAt = new Date().toISOString();
      records = mergedRecords;
      customBrands = mergedBrands;
      saveRecords();
      saveCustomBrands();
      saveSyncConfig();
      renderBrandChips();
      renderAll();

      setSyncInlineStatus(`拉取合併完成！目前共 ${records.length} 筆紀錄、${customBrands.length} 個自訂廠牌。`, 'ok');
      updateSyncStatusUI('ok');
      showToast(`已從 GitHub 拉取並合併（${records.length} 筆）`);
    } catch (err) {
      const msg = err && err.status ? err.message : (err && err.message ? err.message : '無法連線至 GitHub，本機資料已安全保留。');
      setSyncInlineStatus(msg, 'error');
      updateSyncStatusUI('error');
      showToast('拉取失敗，本機資料未更動', true);
    } finally {
      isSyncBusy = false;
    }
  }

  async function pushToGitHub(options = {}) {
    const { silent = false, retry = true } = options;
    const cfg = silent ? syncConfig : applySyncFormToConfig(false);
    if (!isSyncConfigured(cfg)) {
      if (!silent) validateSyncConfigOrNotify(cfg);
      return;
    }
    if (isSyncBusy && retry) return;

    isSyncBusy = true;
    updateSyncStatusUI('syncing', '推送中...');
    if (!silent) setSyncInlineStatus('正在讀取遠端版本並安全合併推送...', 'info');
    try {
      const remote = await githubGetFile(cfg);
      const mergedDeleted = remote.exists
        ? mergeDeletedIds(syncConfig.deletedIds, remote.payload.deletedIds)
        : pruneDeletedIds(syncConfig.deletedIds);
      const mergedRecords = remote.exists
        ? mergeRecords(records, remote.payload.records, mergedDeleted)
        : records.map(sanitizeRecord).filter(Boolean);
      const mergedBrands = remote.exists
        ? mergeBrands(customBrands, remote.payload.brands)
        : [...customBrands];

      const payload = {
        schemaVersion: SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        appName: APP_NAME,
        records: sortAndEnrichRecords(mergedRecords),
        brands: mergedBrands,
        deletedIds: mergedDeleted,
      };

      await githubPutFile(cfg, payload, remote.sha);

      syncConfig.deletedIds = mergedDeleted;
      syncConfig.lastSyncedAt = new Date().toISOString();
      records = mergedRecords;
      customBrands = mergedBrands;
      saveRecords();
      saveCustomBrands();
      saveSyncConfig();
      renderBrandChips();
      renderAll();

      setSyncInlineStatus(`推送成功！已安全同步 ${records.length} 筆紀錄與 ${customBrands.length} 個自訂廠牌。`, 'ok');
      updateSyncStatusUI('ok');
      if (!silent) showToast(`已推送到 GitHub（${records.length} 筆）`);
    } catch (err) {
      if (err && err.status === 409 && retry) {
        isSyncBusy = false;
        setSyncInlineStatus('偵測到 409 版本衝突，正在自動重新拉取合併並重試...', 'warn');
        await pushToGitHub({ silent, retry: false });
        return;
      }
      const msg = err && err.status ? err.message : (err && err.message ? err.message : '網路離線或無法連線至 GitHub，資料已安全保留於本機。');
      setSyncInlineStatus(msg, 'error');
      updateSyncStatusUI('error');
      showToast(silent ? '自動同步失敗，本機資料已保留' : '推送失敗，本機資料已保留', true);
    } finally {
      isSyncBusy = false;
    }
  }

  function scheduleAutoSync() {
    if (!syncConfig.autoSync || !isSyncConfigured()) return;
    if (autoSyncTimer) clearTimeout(autoSyncTimer);
    updateSyncStatusUI('syncing', '排程同步中...');
    autoSyncTimer = setTimeout(() => {
      autoSyncTimer = null;
      pushToGitHub({ silent: true, retry: true });
    }, 1500);
  }

  function clearLocalToken() {
    if (!syncConfig.token && !document.getElementById('sync-token').value) {
      showToast('目前本機沒有儲存 Token');
      return;
    }
    if (!confirm('確定要清除儲存在本機瀏覽器的 GitHub Token 並關閉自動同步嗎？')) return;
    syncConfig.token = '';
    syncConfig.autoSync = false;
    saveSyncConfig();
    populateSyncFormInputs();
    setSyncInlineStatus('已清除本機 Token 並關閉自動同步（您的用藥紀錄仍安全保留於本機）。', 'info');
    showToast('已清除本機 GitHub Token');
  }

  /* =========================================================
   * UI 渲染
   * ========================================================= */

  function showToast(message, isError = false) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = message;
    el.classList.toggle('is-error', isError);
    el.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 3200);
  }

  function renderHero(stats) {
    const valueEl = document.getElementById('hero-since-last');
    const subEl = document.getElementById('hero-last-time');
    if (!stats.lastRecord) {
      valueEl.textContent = '尚未記錄';
      subEl.textContent = `點擊右側按鈕即可快速記錄現在服藥（預設：${selectedBrand} 1 顆）`;
      return;
    }
    const fmt = formatDisplayDateTime(stats.lastRecord.takenAt);
    valueEl.textContent = formatDurationHours(stats.sinceLastHours);
    subEl.textContent = `上次服藥：${fmt.dateTime}（${stats.lastRecord.medName} ${stats.lastRecord.dose}・${stats.lastRecord.reasons.join('、')}）`;
  }

  function renderDashboard(stats) {
    document.getElementById('kpi-total').textContent = String(stats.total);

    if (stats.total > 0) {
      const first = formatDisplayDateTime(stats.enriched[0].takenAt).dateTime.slice(0, 10);
      const last = formatDisplayDateTime(stats.enriched[stats.total - 1].takenAt).dateTime.slice(0, 10);
      document.getElementById('kpi-date-range').textContent = first === last ? first : `${first} ～ ${last}`;
    } else {
      document.getElementById('kpi-date-range').textContent = '尚無紀錄';
    }

    document.getElementById('kpi-avg-all').textContent = formatDurationHours(stats.avgAllHours);
    document.getElementById('kpi-avg-all-sub').textContent =
      stats.avgAllHours === null ? '需至少 2 筆紀錄' : `共 ${stats.total - 1} 段間隔`;

    document.getElementById('kpi-avg-7d').textContent = formatDurationHours(stats.avg7dHours);
    document.getElementById('kpi-avg-7d-sub').textContent = `近 7 天 ${stats.count7d} 次`;

    document.getElementById('kpi-avg-30d').textContent = formatDurationHours(stats.avg30dHours);
    document.getElementById('kpi-avg-30d-sub').textContent = `近 30 天 ${stats.count30d} 次`;

    document.getElementById('kpi-min').textContent = formatDurationHours(stats.minInterval);
    document.getElementById('kpi-min-sub').textContent = stats.minRecord
      ? formatDisplayDateTime(stats.minRecord.takenAt).dateTime.slice(5)
      : '--';

    document.getElementById('kpi-max').textContent = formatDurationHours(stats.maxInterval);
    document.getElementById('kpi-max-sub').textContent = stats.maxRecord
      ? formatDisplayDateTime(stats.maxRecord.takenAt).dateTime.slice(5)
      : '--';

    const mapping = [
      { key: '癢得受不了', prefix: 'itch' },
      { key: '運動前預防', prefix: 'exercise' },
      { key: '其他', prefix: 'other' },
    ];
    for (const item of mapping) {
      const s = stats.byReason[item.key];
      document.getElementById(`stat-${item.prefix}-count`).textContent = String(s.count);
      document.getElementById(`stat-${item.prefix}-share`).textContent = `${s.sharePct}%`;
      document.getElementById(`stat-${item.prefix}-avg`).textContent = formatDurationHours(s.avgIntervalHours);
      document.getElementById(`stat-${item.prefix}-bar`).style.width = `${Math.min(100, s.sharePct)}%`;
    }
  }

  function renderCountChart(enriched) {
    const container = document.getElementById('count-chart');
    if (!enriched.length) {
      container.innerHTML = '<div class="chart-empty">尚無資料，新增紀錄後將自動顯示次數統計圖</div>';
      return;
    }

    const buckets = new Map();
    for (const r of enriched) {
      const d = new Date(r.takenAt);
      const key =
        chartMode === 'month'
          ? `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`
          : getIsoWeekKey(d);
      if (!buckets.has(key)) {
        buckets.set(key, { key, total: 0, itch: 0, exercise: 0, other: 0 });
      }
      const b = buckets.get(key);
      b.total += 1;
      if (r.reasons.includes('癢得受不了')) b.itch += 1;
      else if (r.reasons.includes('運動前預防')) b.exercise += 1;
      else b.other += 1;
    }

    const items = Array.from(buckets.values()).sort((a, b) => a.key.localeCompare(b.key)).slice(-10);
    const maxTotal = Math.max(1, ...items.map((b) => b.total));

    const barsHtml = items
      .map((b) => {
        const heightPct = Math.max(8, Math.round((b.total / maxTotal) * 100));
        const label = chartMode === 'month' ? b.key.slice(2) : b.key.slice(5);
        const itchH = (b.itch / b.total) * 100;
        const exH = (b.exercise / b.total) * 100;
        const otherH = (b.other / b.total) * 100;
        return `
          <div class="bar-col" title="${escapeHtml(b.key)}：共 ${b.total} 次（癢:${b.itch} / 預防:${b.exercise} / 其他:${b.other}）">
            <span class="bar-value">${b.total}</span>
            <div class="bar-stack" style="height: ${heightPct}%">
              ${b.itch ? `<div class="bar-seg-itch" style="height: ${itchH}%"></div>` : ''}
              ${b.exercise ? `<div class="bar-seg-exercise" style="height: ${exH}%"></div>` : ''}
              ${b.other ? `<div class="bar-seg-other" style="height: ${otherH}%"></div>` : ''}
            </div>
            <span class="bar-label">${escapeHtml(label)}</span>
          </div>
        `;
      })
      .join('');

    container.innerHTML = `
      <div class="bar-chart" role="img" aria-label="各${chartMode === 'month' ? '月' : '週'}用藥次數長條圖">${barsHtml}</div>
      <div class="chart-legend-row">
        <span><i class="swatch" style="background: var(--itch)"></i>癢得受不了</span>
        <span><i class="swatch" style="background: var(--exercise)"></i>運動前預防</span>
        <span><i class="swatch" style="background: var(--other)"></i>其他</span>
      </div>
    `;
  }

  function renderIntervalChart(stats) {
    const container = document.getElementById('interval-chart');
    const points = stats.enriched
      .filter((r) => r.intervalHoursFromPrev !== null)
      .slice(-16);

    if (!points.length) {
      container.innerHTML = '<div class="chart-empty">需至少 2 筆紀錄才能繪製服藥間隔趨勢</div>';
      return;
    }

    const w = 480;
    const h = 196;
    const padL = 42;
    const padR = 16;
    const padT = 18;
    const padB = 34;
    const innerW = w - padL - padR;
    const innerH = h - padT - padB;

    const values = points.map((p) => p.intervalHoursFromPrev);
    const maxVal = Math.max(12, ...values, stats.avgAllHours || 0) * 1.12;

    const xOf = (i) =>
      points.length === 1 ? padL + innerW / 2 : padL + (i / (points.length - 1)) * innerW;
    const yOf = (val) => padT + innerH - (val / maxVal) * innerH;

    const polyline = points.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.intervalHoursFromPrev).toFixed(1)}`).join(' ');
    const avgY = stats.avgAllHours !== null ? yOf(stats.avgAllHours) : null;

    const yTicks = [0, 0.5, 1].map((t) => {
      const val = Math.round(maxVal * t);
      const y = yOf(val);
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="#e6eef6" stroke-width="1" />
        <text x="${padL - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#7f91a6">${val}h</text>
      `;
    }).join('');

    const dots = points
      .map((p, i) => {
        const cx = xOf(i).toFixed(1);
        const cy = yOf(p.intervalHoursFromPrev).toFixed(1);
        const label = formatDisplayDateTime(p.takenAt).dateTime.slice(5, 10);
        const showLabel = points.length <= 8 || i === 0 || i === points.length - 1 || i % Math.ceil(points.length / 6) === 0;
        return `
          <g>
            <circle cx="${cx}" cy="${cy}" r="4" fill="#2563eb" stroke="#ffffff" stroke-width="1.5">
              <title>${escapeHtml(formatDisplayDateTime(p.takenAt).dateTime)}：距前次 ${p.intervalHoursFromPrev} 小時</title>
            </circle>
            ${showLabel ? `<text x="${cx}" y="${h - 10}" text-anchor="middle" font-size="10" fill="#7f91a6">${escapeHtml(label)}</text>` : ''}
          </g>
        `;
      })
      .join('');

    const avgLine =
      avgY !== null
        ? `<line x1="${padL}" y1="${avgY.toFixed(1)}" x2="${w - padR}" y2="${avgY.toFixed(1)}" stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="5 4" />
           <text x="${w - padR}" y="${(avgY - 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#b45309">平均 ${round1(stats.avgAllHours)}h</text>`
        : '';

    container.innerHTML = `
      <svg class="chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="服藥間隔趨勢折線圖">
        ${yTicks}
        ${avgLine}
        <polyline fill="none" stroke="#2563eb" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" points="${polyline}" />
        ${dots}
      </svg>
    `;
  }

  function updateMonthFilterOptions(enriched) {
    const select = document.getElementById('filter-month');
    const prevValue = select.value;
    const months = Array.from(
      new Set(enriched.map((r) => formatDisplayDateTime(r.takenAt).monthKey))
    ).sort((a, b) => b.localeCompare(a));

    select.innerHTML = '<option value="all">全部月份</option>' +
      months.map((m) => `<option value="${m}">${m}</option>`).join('');

    if (prevValue === 'all' || months.includes(prevValue)) {
      select.value = prevValue;
    } else {
      select.value = 'all';
    }
  }

  function renderTable(stats) {
    updateMonthFilterOptions(stats.enriched);

    const monthFilter = document.getElementById('filter-month').value;
    const reasonFilter = document.getElementById('filter-reason').value;
    const sortDir = document.getElementById('filter-sort').value;

    let filtered = stats.enriched.filter((r) => {
      if (monthFilter !== 'all' && formatDisplayDateTime(r.takenAt).monthKey !== monthFilter) {
        return false;
      }
      if (reasonFilter !== 'all' && !r.reasons.includes(reasonFilter)) {
        return false;
      }
      return true;
    });

    if (sortDir === 'desc') {
      filtered = [...filtered].reverse();
    }

    const futureWarning = document.getElementById('future-warning');
    futureWarning.hidden = !stats.hasFuture;

    const countText = document.getElementById('list-count-text');
    if (stats.total === filtered.length) {
      countText.textContent = `共 ${stats.total} 筆紀錄`;
    } else {
      countText.textContent = `顯示 ${filtered.length} 筆（總共 ${stats.total} 筆）`;
    }

    const tableWrap = document.getElementById('table-wrap');
    const emptyState = document.getElementById('empty-state');
    const tbody = document.getElementById('records-tbody');

    if (stats.total === 0) {
      tableWrap.hidden = true;
      emptyState.hidden = false;
      tbody.innerHTML = '';
      return;
    }

    tableWrap.hidden = false;
    emptyState.hidden = true;

    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--text-soft);padding:24px;">目前篩選條件下沒有符合的紀錄</td></tr>';
      return;
    }

    tbody.innerHTML = filtered
      .map((r) => {
        const dt = formatDisplayDateTime(r.takenAt);
        let intervalBadge = '<span class="badge badge-interval-first">首筆紀錄</span>';
        if (r.intervalHoursFromPrev !== null) {
          const isShort = r.intervalHoursFromPrev < 12;
          intervalBadge = `<span class="badge ${isShort ? 'badge-interval-short' : 'badge-interval'}">${escapeHtml(formatDurationHours(r.intervalHoursFromPrev))}</span>`;
        }

        const reasonBadges = r.reasons
          .map((rs) => `<span class="badge ${getReasonBadgeClass(rs)}">${escapeHtml(rs)}</span>`)
          .join('');

        const envParts = [];
        if (r.trigger) envParts.push(escapeHtml(r.trigger));
        if (r.tempC !== null) envParts.push(`${r.tempC}°C`);
        if (r.severity !== null) envParts.push(`癢感 ${r.severity}/5`);
        const envText = envParts.length ? envParts.join('・') : '—';

        return `
          <tr>
            <td data-label="日期時間" class="cell-time">
              ${escapeHtml(dt.dateTime)}
              <span class="cell-date-sub">${escapeHtml(dt.weekLabel)}</span>
            </td>
            <td data-label="距前次間隔">${intervalBadge}</td>
            <td data-label="藥品／劑量">
              <strong>${escapeHtml(r.medName)}</strong>
              <span class="cell-date-sub">${escapeHtml(r.dose)}</span>
            </td>
            <td data-label="原因"><div class="cell-reasons">${reasonBadges}</div></td>
            <td data-label="冷源／氣溫／癢感" class="cell-env">${envText}</td>
            <td data-label="備註" class="cell-note">${r.note ? escapeHtml(r.note) : '—'}</td>
            <td class="col-actions">
              <div class="row-actions">
                <button type="button" class="btn-link" data-edit-id="${escapeHtml(r.id)}">編輯</button>
                <button type="button" class="btn-link btn-link-danger" data-delete-id="${escapeHtml(r.id)}">刪除</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  function renderAll() {
    const stats = computeStats(records);
    renderHero(stats);
    renderDashboard(stats);
    renderCountChart(stats.enriched);
    renderIntervalChart(stats);
    renderTable(stats);
  }

  /* =========================================================
   * 表單操作
   * ========================================================= */

  function setDefaultDateTime() {
    const now = new Date();
    document.getElementById('input-date').value = toLocalDateInput(now);
    document.getElementById('input-time').value = toLocalTimeInput(now);
  }

  function setSeverityUI(value) {
    document.getElementById('input-severity').value = value;
    document.querySelectorAll('.sev-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.severity === String(value));
    });
  }

  function resetForm() {
    document.getElementById('editing-id').value = '';
    document.getElementById('form-title').textContent = '手動新增／補登紀錄';
    document.getElementById('btn-submit-form').textContent = '新增紀錄';
    document.getElementById('btn-cancel-edit').hidden = true;
    document.getElementById('record-form-section').classList.remove('is-editing');
    document.getElementById('form-error').textContent = '';

    setDefaultDateTime();
    document.getElementById('input-med').value = selectedBrand;
    document.getElementById('input-dose').value = '1 顆';
    document.getElementById('input-temp').value = '';
    document.getElementById('input-trigger').value = '';
    document.getElementById('input-note').value = '';
    setSeverityUI('');
    renderBrandChips();

    document.querySelectorAll('input[name="reason"]').forEach((cb) => {
      cb.checked = cb.value === '癢得受不了';
    });
  }

  function startEdit(id) {
    const rec = records.find((r) => r.id === id);
    if (!rec) return;
    const d = new Date(rec.takenAt);

    document.getElementById('editing-id').value = rec.id;
    document.getElementById('form-title').textContent = '編輯用藥紀錄';
    document.getElementById('btn-submit-form').textContent = '儲存變更';
    document.getElementById('btn-cancel-edit').hidden = false;
    document.getElementById('record-form-section').classList.add('is-editing');
    document.getElementById('form-error').textContent = '';

    document.getElementById('input-date').value = toLocalDateInput(d);
    document.getElementById('input-time').value = toLocalTimeInput(d);
    document.getElementById('input-med').value = rec.medName;
    renderBrandChips();
    document.getElementById('input-dose').value = rec.dose;
    document.getElementById('input-temp').value = rec.tempC ?? '';
    document.getElementById('input-trigger').value = rec.trigger ?? '';
    document.getElementById('input-note').value = rec.note ?? '';
    setSeverityUI(rec.severity === null ? '' : String(rec.severity));

    document.querySelectorAll('input[name="reason"]').forEach((cb) => {
      cb.checked = rec.reasons.includes(cb.value);
    });

    document.getElementById('record-form-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function handleFormSubmit(event) {
    event.preventDefault();
    const errorEl = document.getElementById('form-error');
    errorEl.textContent = '';

    const dateStr = document.getElementById('input-date').value;
    const timeStr = document.getElementById('input-time').value;
    if (!dateStr || !timeStr) {
      errorEl.textContent = '請選擇完整的服藥日期與時間。';
      return;
    }

    const parsedDate = new Date(`${dateStr}T${timeStr}`);
    if (Number.isNaN(parsedDate.getTime())) {
      errorEl.textContent = '日期或時間格式無效。';
      return;
    }

    const selectedReasons = Array.from(
      document.querySelectorAll('input[name="reason"]:checked')
    ).map((el) => el.value);

    if (selectedReasons.length === 0) {
      errorEl.textContent = '請至少勾選 1 項用藥原因。';
      return;
    }

    const medName = document.getElementById('input-med').value.trim() || selectedBrand;
    const dose = document.getElementById('input-dose').value.trim() || '1 顆';
    const tempRaw = document.getElementById('input-temp').value.trim();
    const tempC = tempRaw === '' ? null : Number(tempRaw);
    if (tempC !== null && !Number.isFinite(tempC)) {
      errorEl.textContent = '氣溫請輸入有效數字。';
      return;
    }

    const trigger = document.getElementById('input-trigger').value || null;
    const sevRaw = document.getElementById('input-severity').value;
    const severity = sevRaw === '' ? null : Number(sevRaw);
    const note = document.getElementById('input-note').value.trim();
    const editingId = document.getElementById('editing-id').value;

    const candidate = sanitizeRecord({
      id: editingId || generateId(),
      takenAt: parsedDate.toISOString(),
      updatedAt: new Date().toISOString(),
      medName,
      dose,
      reasons: selectedReasons,
      tempC,
      trigger,
      severity,
      note,
    });

    if (!candidate) {
      errorEl.textContent = '紀錄資料驗證失敗，請檢查欄位。';
      return;
    }

    if (editingId) {
      const idx = records.findIndex((r) => r.id === editingId);
      if (idx >= 0) records[idx] = candidate;
      clearDeletedId(candidate.id);
      showToast('已更新用藥紀錄');
    } else {
      records.push(candidate);
      clearDeletedId(candidate.id);
      showToast('已新增用藥紀錄');
    }

    saveRecords();
    renderAll();
    resetForm();
    scheduleAutoSync();
  }

  function handleQuickLog() {
    const now = new Date();
    const rec = sanitizeRecord({
      id: generateId(),
      takenAt: now.toISOString(),
      updatedAt: now.toISOString(),
      medName: selectedBrand,
      dose: '1 顆',
      reasons: [quickReason],
      tempC: null,
      trigger: null,
      severity: null,
      note: '快速打卡',
    });
    if (!rec) return;
    records.push(rec);
    clearDeletedId(rec.id);
    saveRecords();
    renderAll();
    showToast(`已快速打卡：${toLocalTimeInput(now)}（${selectedBrand}・${quickReason}）`);
    scheduleAutoSync();
  }

  /* =========================================================
   * 範例資料 / 匯出 / 匯入 / 清空
   * ========================================================= */

  function createSampleRecords() {
    const now = new Date();
    const makePast = (daysAgo, hh, mm, opts) => {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, hh, mm, 0);
      return sanitizeRecord({
        id: generateId(),
        takenAt: d.toISOString(),
        medName: '抗組織胺',
        dose: '1 顆',
        ...opts,
      });
    };

    return [
      makePast(21, 8, 15, { reasons: ['癢得受不了'], tempC: 17, trigger: '冷氣', severity: 4, note: '範例：進辦公室冷氣太強手肘起疹' }),
      makePast(18, 18, 0, { reasons: ['運動前預防'], tempC: 19, trigger: '吹風', severity: null, note: '範例：河濱夜跑前 30 分鐘預防' }),
      makePast(15, 22, 40, { reasons: ['癢得受不了'], tempC: 16, trigger: '溫差', severity: 3, note: '範例：洗澡後溫差大發癢' }),
      makePast(12, 12, 30, { reasons: ['運動前預防'], tempC: 20, trigger: '冷氣', severity: null, note: '範例：健身房訓練前預防' }),
      makePast(9, 17, 50, { reasons: ['癢得受不了'], tempC: 15.5, trigger: '吹風', severity: 5, note: '範例：騎車吹冷風全身癢' }),
      makePast(6, 18, 20, { reasons: ['運動前預防', '癢得受不了'], tempC: 18, trigger: '冷水', severity: 3, note: '範例：游泳前預防兼些微發癢' }),
      makePast(3, 8, 0, { reasons: ['癢得受不了'], tempC: 16.5, trigger: '冷氣', severity: 4, note: '範例：早晨起床微癢' }),
      makePast(1, 18, 10, { reasons: ['運動前預防'], tempC: 21, trigger: '溫差', severity: null, note: '範例：慢跑前預防' }),
    ].filter(Boolean);
  }

  function downloadBlob(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function exportJson() {
    if (!records.length) {
      showToast('目前沒有可匯出的紀錄', true);
      return;
    }
    const payload = {
      schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      appName: APP_NAME,
      records: sortAndEnrichRecords(records),
    };
    const stamp = toLocalDateInput(new Date());
    downloadBlob(JSON.stringify(payload, null, 2), `med_records_${stamp}.json`, 'application/json;charset=utf-8');
    showToast(`已匯出 JSON（共 ${records.length} 筆）`);
  }

  function exportCsv() {
    if (!records.length) {
      showToast('目前沒有可匯出的紀錄', true);
      return;
    }
    const csv = buildCsvContent(records);
    const stamp = toLocalDateInput(new Date());
    downloadBlob(csv, `med_records_${stamp}.csv`, 'text/csv;charset=utf-8');
    showToast(`已匯出 CSV（含 UTF-8 BOM，共 ${records.length} 筆）`);
  }

  function importJsonFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const list = Array.isArray(parsed)
          ? parsed
          : parsed && Array.isArray(parsed.records)
            ? parsed.records
            : null;
        if (!list) {
          showToast('JSON 格式不符，請選擇本工具匯出的備份檔', true);
          return;
        }
        const cleaned = list.map(sanitizeRecord).filter(Boolean);
        if (!cleaned.length) {
          showToast('檔案中沒有有效的用藥紀錄', true);
          return;
        }
        if (records.length > 0) {
          const replaceAll = confirm(
            `偵測到 ${cleaned.length} 筆紀錄。\n按「確定」取代現有 ${records.length} 筆資料；\n按「取消」則合併（略過相同 ID）。`
          );
          if (replaceAll) {
            records = cleaned;
          } else {
            const existingIds = new Set(records.map((r) => r.id));
            let added = 0;
            for (const item of cleaned) {
              if (!existingIds.has(item.id)) {
                records.push(item);
                existingIds.add(item.id);
                added += 1;
              }
            }
            saveRecords();
            renderAll();
            showToast(`已合併匯入 ${added} 筆新紀錄`);
            scheduleAutoSync();
            return;
          }
        } else {
          records = cleaned;
        }
        saveRecords();
        renderAll();
        showToast(`已匯入 ${records.length} 筆紀錄`);
        scheduleAutoSync();
      } catch {
        showToast('無法解析 JSON 檔案，請確認檔案格式正確', true);
      }
    };
    reader.readAsText(file, 'utf-8');
  }

  /* =========================================================
   * 事件綁定與初始化
   * ========================================================= */

  function bindEvents() {
    document.querySelectorAll('[data-quick-reason]').forEach((btn) => {
      btn.addEventListener('click', () => {
        quickReason = btn.dataset.quickReason;
        document.querySelectorAll('[data-quick-reason]').forEach((b) => {
          b.classList.toggle('is-active', b === btn);
        });
      });
    });

    document.getElementById('btn-quick-log').addEventListener('click', handleQuickLog);

    document.getElementById('brand-chips').addEventListener('click', (event) => {
      const removeBtn = event.target.closest('[data-remove-brand]');
      if (removeBtn) {
        removeCustomBrand(removeBtn.dataset.removeBrand);
        return;
      }
      const selectBtn = event.target.closest('[data-select-brand]');
      if (selectBtn) {
        selectBrand(selectBtn.dataset.selectBrand);
      }
    });

    document.getElementById('btn-add-brand').addEventListener('click', addCustomBrand);
    document.getElementById('input-new-brand').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        addCustomBrand();
      }
    });

    document.getElementById('input-med').addEventListener('input', (event) => {
      const val = event.target.value.trim();
      if (val && getAllBrands().includes(val)) {
        selectedBrand = val;
        updateQuickLogButtonLabel();
      }
      renderBrandChips();
    });

    document.querySelectorAll('[data-date-offset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const offset = Number(btn.dataset.dateOffset || 0);
        const d = new Date();
        d.setDate(d.getDate() + offset);
        document.getElementById('input-date').value = toLocalDateInput(d);
      });
    });

    document.querySelectorAll('[data-time-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('input-time').value = btn.dataset.timePreset;
      });
    });

    document.querySelectorAll('.sev-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        setSeverityUI(btn.dataset.severity);
      });
    });

    document.getElementById('record-form').addEventListener('submit', handleFormSubmit);
    document.getElementById('btn-reset-form').addEventListener('click', resetForm);
    document.getElementById('btn-cancel-edit').addEventListener('click', resetForm);

    document.querySelectorAll('[data-chart-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        chartMode = btn.dataset.chartMode;
        document.querySelectorAll('[data-chart-mode]').forEach((b) => {
          const active = b === btn;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-selected', String(active));
        });
        renderCountChart(sortAndEnrichRecords(records));
      });
    });

    document.getElementById('filter-month').addEventListener('change', () => renderTable(computeStats(records)));
    document.getElementById('filter-reason').addEventListener('change', () => renderTable(computeStats(records)));
    document.getElementById('filter-sort').addEventListener('change', () => renderTable(computeStats(records)));

    document.getElementById('records-tbody').addEventListener('click', (event) => {
      const editBtn = event.target.closest('[data-edit-id]');
      if (editBtn) {
        startEdit(editBtn.dataset.editId);
        return;
      }
      const delBtn = event.target.closest('[data-delete-id]');
      if (delBtn) {
        const id = delBtn.dataset.deleteId;
        if (!confirm('確定要刪除這筆用藥紀錄嗎？')) return;
        records = records.filter((r) => r.id !== id);
        recordDeletedId(id);
        if (document.getElementById('editing-id').value === id) {
          resetForm();
        }
        saveRecords();
        renderAll();
        showToast('已刪除紀錄');
        scheduleAutoSync();
      }
    });

    const loadSampleAction = () => {
      if (records.length > 0 && !confirm('目前已有紀錄，確定要追加 8 筆範例資料嗎？')) {
        return;
      }
      records = [...records, ...createSampleRecords()];
      saveRecords();
      renderAll();
      showToast('已載入 8 筆冷因性過敏範例資料');
    };
    document.getElementById('btn-load-sample').addEventListener('click', loadSampleAction);
    document.getElementById('btn-empty-sample').addEventListener('click', loadSampleAction);

    document.getElementById('btn-clear-all').addEventListener('click', () => {
      if (!records.length) {
        showToast('目前沒有資料可清空');
        return;
      }
      if (!confirm(`確定要清空全部 ${records.length} 筆用藥紀錄嗎？此動作無法復原，建議先匯出備份。`)) {
        return;
      }
      const nowIso = new Date().toISOString();
      const updatedTombstones = { ...syncConfig.deletedIds };
      for (const r of records) {
        updatedTombstones[r.id] = nowIso;
      }
      syncConfig.deletedIds = pruneDeletedIds(updatedTombstones);
      saveSyncConfig();
      records = [];
      saveRecords();
      resetForm();
      renderAll();
      showToast('已清空所有用藥紀錄');
      scheduleAutoSync();
    });

    document.getElementById('btn-export-csv').addEventListener('click', exportCsv);
    document.getElementById('btn-export-json').addEventListener('click', exportJson);

    const fileInput = document.getElementById('input-import-file');
    document.getElementById('btn-import-json').addEventListener('click', () => {
      fileInput.value = '';
      fileInput.click();
    });
    fileInput.addEventListener('change', () => {
      if (fileInput.files && fileInput.files[0]) {
        importJsonFile(fileInput.files[0]);
      }
    });

    // GitHub 私人雲端同步事件
    document.getElementById('header-sync-badge').addEventListener('click', () => {
      const details = document.getElementById('github-sync-details');
      details.open = true;
      details.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    document.getElementById('btn-toggle-token').addEventListener('click', (event) => {
      const input = document.getElementById('sync-token');
      const showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      event.currentTarget.textContent = showing ? '顯示' : '隱藏';
    });

    document.getElementById('btn-sync-save').addEventListener('click', () => {
      applySyncFormToConfig(true);
    });
    document.getElementById('btn-sync-test').addEventListener('click', testGithubConnection);
    document.getElementById('btn-sync-pull').addEventListener('click', pullFromGitHub);
    document.getElementById('btn-sync-push').addEventListener('click', () => pushToGitHub({ silent: false, retry: true }));
    document.getElementById('btn-sync-clear-token').addEventListener('click', clearLocalToken);
  }

  function init() {
    records = loadRecords();
    customBrands = loadCustomBrands();
    syncConfig = loadSyncConfig();
    selectedBrand = DEFAULT_BRANDS[0];
    document.getElementById('input-med').value = selectedBrand;
    renderBrandChips();
    updateQuickLogButtonLabel();
    populateSyncFormInputs();
    setDefaultDateTime();
    bindEvents();
    renderAll();
    // 每分鐘更新一次「距上次服藥」文字
    setInterval(() => {
      renderHero(computeStats(records));
    }, 60 * 1000);
  }

  init();
})();
