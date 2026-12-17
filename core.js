/*
 * 小鲸账本 · 核心逻辑
 * 这个文件不碰 DOM 数据，也不发任何网络请求。
 * 浏览器里挂在 window.LedgerCore；Node 里可以 require 来做测试。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.LedgerCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const APP_NAME = '小鲸账本';
  const APP_VERSION = '1.2.0';
  const DATA_VERSION = 1;
  const STORAGE_KEY = 'xiaojing-ledger:data:v1';
  const BACKUP_KEY = 'xiaojing-ledger:backup:v1';
  const LARGE_THRESHOLD_CENTS = 30000; // 必要开支里，单笔 ≥ 300 元标为“大额”
  const SMALL_UTILITY_THRESHOLD_CENTS = 5000; // 单笔 < 50 元的水费/电费/饮水，按日常小额处理

  const BUCKETS = {
    daily: {
      id: 'daily',
      name: '日常',
      hint: '吃饭、通勤、日用',
      countsInFree: true,
      color: '#3b82f6'
    },
    wish: {
      id: 'wish',
      name: '心愿',
      hint: '娱乐、社交、兴趣',
      countsInFree: true,
      color: '#ec4899'
    },
    necessary: {
      id: 'necessary',
      name: '必要',
      hint: '固定与大额，单列，不占自在额度',
      countsInFree: false,
      color: '#64748b'
    },
    transfer: {
      id: 'transfer',
      name: '不计',
      hint: '内部转账/充值，不计支出',
      countsInFree: false,
      color: '#94a3b8'
    }
  };
  const BUCKET_ORDER = ['daily', 'wish', 'necessary', 'transfer'];

  const CATEGORIES = [
    { id: 'food', name: '吃饭', bucket: 'daily', emoji: '🍚', color: '#f59e0b' },
    { id: 'water', name: '饮水/水费', bucket: 'daily', emoji: '💧', color: '#06b6d4' },
    { id: 'snack', name: '零食饮料', bucket: 'daily', emoji: '🥤', color: '#fb923c' },
    { id: 'transport', name: '交通', bucket: 'daily', emoji: '🚌', color: '#38bdf8' },
    { id: 'daily', name: '日用', bucket: 'daily', emoji: '🧴', color: '#34d399' },
    { id: 'fruit', name: '水果', bucket: 'daily', emoji: '🍎', color: '#a3e635' },
    { id: 'study', name: '学习用品', bucket: 'daily', emoji: '📒', color: '#60a5fa' },
    { id: 'otherDaily', name: '其他日常', bucket: 'daily', emoji: '✨', color: '#94a3b8' },
    { id: 'fun', name: '娱乐', bucket: 'wish', emoji: '🎮', color: '#f472b6' },
    { id: 'social', name: '社交人情', bucket: 'wish', emoji: '🍻', color: '#c084fc' },
    { id: 'hobby', name: '兴趣心愿', bucket: 'wish', emoji: '🎨', color: '#a78bfa' },
    { id: 'gift', name: '礼物', bucket: 'wish', emoji: '🎁', color: '#fb7185' },
    { id: 'otherWish', name: '其他心愿', bucket: 'wish', emoji: '🌷', color: '#e879f9' },
    { id: 'housing', name: '住（房租/宿舍）', bucket: 'necessary', emoji: '🏠', color: '#64748b' },
    { id: 'tuition', name: '学费/考试', bucket: 'necessary', emoji: '🎓', color: '#475569' },
    { id: 'medical', name: '医疗/药品', bucket: 'necessary', emoji: '💊', color: '#0d9488' },
    { id: 'family', name: '给家里', bucket: 'necessary', emoji: '🏡', color: '#7c8aa0' },
    { id: 'fixed', name: '固定缴费', bucket: 'necessary', emoji: '📱', color: '#6b7280' },
    { id: 'otherNecessary', name: '其他必要', bucket: 'necessary', emoji: '🧾', color: '#94a3b8' },
    { id: 'transfer', name: '内部转账/充值', bucket: 'transfer', emoji: '🔄', color: '#94a3b8' }
  ];
  const CATEGORY_MAP = Object.fromEntries(CATEGORIES.map(function (c) { return [c.id, c]; }));

  const CHANNELS = [
    { id: 'wechat', name: '微信', color: '#22c55e' },
    { id: 'alipay', name: '支付宝', color: '#3b82f6' },
    { id: 'douyin', name: '抖音支付', color: '#111827' },
    { id: 'bank', name: '银行卡', color: '#8b5cf6' },
    { id: 'campus', name: '校园卡', color: '#f59e0b' },
    { id: 'cash', name: '现金', color: '#10b981' },
    { id: 'credit', name: '花呗/白条', color: '#ec4899' },
    { id: 'other', name: '其他', color: '#94a3b8' }
  ];
  const CHANNEL_MAP = Object.fromEntries(CHANNELS.map(function (c) { return [c.id, c]; }));

  // 购物平台只是从账单商户名里识别出来的标签，不是新的支付渠道。
  // 拼多多 / 京东 / 抖音的订单不需要单独导出，也不用截图；付款流水里通常已经带了平台名。
  const PLATFORMS = [
    { id: 'pdd', name: '拼多多', emoji: '🛒', color: '#e02e24', pattern: /拼多多|多多买菜|寻梦信息技术|pinduoduo/i },
    { id: 'jd', name: '京东', emoji: '📦', color: '#e1251b', pattern: /京东|jingdong|jd\.com/i },
    { id: 'taobao', name: '淘宝/天猫', emoji: '🛍️', color: '#ff5000', pattern: /淘宝|天猫|淘特|阿里巴巴|阿里健康|1688/i },
    { id: 'douyin', name: '抖音', emoji: '🎵', color: '#111827', pattern: /抖音|抖店|巨量|字节跳动|douyin/i },
    { id: 'meituan', name: '美团', emoji: '🍱', color: '#f59e0b', pattern: /美团|meituan/i },
    { id: 'eleme', name: '饿了么', emoji: '🥡', color: '#0284c7', pattern: /饿了么|ele\.me/i },
    { id: 'dewu', name: '得物', emoji: '👟', color: '#0f172a', pattern: /得物/i },
    { id: 'vip', name: '唯品会', emoji: '💎', color: '#db2777', pattern: /唯品会|vipshop/i },
    { id: 'xhs', name: '小红书', emoji: '📕', color: '#e11d48', pattern: /小红书|xhs/i },
    { id: 'xianyu', name: '闲鱼', emoji: '🐟', color: '#ca8a04', pattern: /闲鱼|goofish/i },
    { id: 'hema', name: '盒马', emoji: '🦐', color: '#0284c7', pattern: /盒马/i },
    { id: 'sam', name: '山姆', emoji: '🧺', color: '#1d4ed8', pattern: /山姆|samsclub/i }
  ];

  const DEFAULT_CATEGORY = { daily: 'otherDaily', wish: 'otherWish', necessary: 'otherNecessary', transfer: 'transfer' };

  /* ------------------------------------------------------------------ *
   * 基础工具
   * ------------------------------------------------------------------ */

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function localDateStr(d) {
    const date = d instanceof Date ? d : new Date(d == null ? Date.now() : d);
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  function localTimeStr(d) {
    const date = d instanceof Date ? d : new Date(d == null ? Date.now() : d);
    return pad2(date.getHours()) + ':' + pad2(date.getMinutes());
  }

  function isValidDateStr(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const parts = s.split('-').map(Number);
    const dt = new Date(parts[0], parts[1] - 1, parts[2]);
    return dt.getFullYear() === parts[0] && dt.getMonth() === parts[1] - 1 && dt.getDate() === parts[2];
  }

  function isValidMonthKey(s) {
    return typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
  }

  function monthKeyOf(dateStr) {
    return String(dateStr || '').slice(0, 7);
  }

  function shiftMonth(monthKey, delta) {
    const parts = String(monthKey).split('-').map(Number);
    const d = new Date(parts[0], parts[1] - 1 + delta, 1);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1);
  }

  function shiftDate(dateStr, delta) {
    const parts = String(dateStr).split('-').map(Number);
    const d = new Date(parts[0], parts[1] - 1, parts[2] + delta);
    return localDateStr(d);
  }

  function monthDays(monthKey) {
    const parts = String(monthKey).split('-').map(Number);
    return new Date(parts[0], parts[1], 0).getDate();
  }

  function monthLabel(monthKey) {
    const parts = String(monthKey).split('-').map(Number);
    return parts[0] + '年' + parts[1] + '月';
  }

  function weekdayCN(dateStr) {
    const parts = String(dateStr).split('-').map(Number);
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    return '周' + '日一二三四五六'[d.getDay()];
  }

  function formatDateCN(dateStr) {
    const parts = String(dateStr).split('-').map(Number);
    return parts[1] + '月' + parts[2] + '日';
  }

  function parseAmountToCents(value) {
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return null;
      return Math.round(value * 100);
    }
    if (value == null) return null;
    let s = String(value).normalize('NFKC').trim();
    s = s.replace(/[¥￥$,\s]/g, '').replace(/元$/i, '');
    if (!/^-?\d+(?:\.\d+)?$/.test(s)) return null;
    const n = Number(s);
    if (!Number.isFinite(n)) return null;
    return Math.round(n * 100);
  }

  function formatMoney(cents) {
    const n = Math.round(Number(cents) || 0);
    const abs = Math.abs(n);
    const major = Math.floor(abs / 100);
    const minor = abs % 100;
    let out = '¥' + major.toLocaleString('en-US');
    if (minor !== 0) out += '.' + pad2(minor);
    return (n < 0 ? '-' : '') + out;
  }

  function normalizeText(s) {
    return String(s == null ? '' : s)
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, '');
  }

  function cmpTransDesc(a, b) {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    if (a.time && b.time && a.time !== b.time) return a.time < b.time ? 1 : -1;
    return (b.createdAt || 0) - (a.createdAt || 0);
  }

  function sortTransactions(list) {
    return (list || []).slice().sort(cmpTransDesc);
  }

  function genId() {
    return 'tx_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 9);
  }

  function sumCents(list, predicate) {
    let total = 0;
    for (const tx of list) if (!predicate || predicate(tx)) total += tx.amountCents;
    return total;
  }

  /* ------------------------------------------------------------------ *
   * 分类、账户与数据校验
   * ------------------------------------------------------------------ */

  function getCategory(categoryId) {
    return CATEGORY_MAP[categoryId] || CATEGORY_MAP.otherDaily;
  }

  function getChannel(channelId) {
    return CHANNEL_MAP[channelId] || CHANNEL_MAP.other;
  }

  function detectPlatform(text) {
    const value = String(text == null ? '' : text).normalize('NFKC');
    for (const platform of PLATFORMS) {
      if (platform.pattern.test(value)) return platform;
    }
    return null;
  }

  function platformOf(tx) {
    return detectPlatform(tx && tx.note);
  }

  function bucketOf(tx) {
    return getCategory(tx.categoryId).bucket;
  }

  function categoryIdForBucket(bucket, fallback) {
    if (fallback && CATEGORY_MAP[fallback] && CATEGORY_MAP[fallback].bucket === bucket) return fallback;
    return DEFAULT_CATEGORY[bucket] || 'otherDaily';
  }

  function createEmptySettings() {
    return {
      monthlyFreeBudgetCents: null,
      budgetHistory: [],
      vaultStartMonth: null,
      lastChannel: 'wechat',
      onboarded: false,
      lastBackupAt: null
    };
  }

  function createEmptyData() {
    return {
      version: DATA_VERSION,
      settings: createEmptySettings(),
      transactions: [],
      importBatches: [],
      vaultWithdrawals: []
    };
  }

  function toBudgetCents(value) {
    if (value == null) return null;
    const cents = Number.isInteger(value) ? value : parseAmountToCents(value);
    if (cents == null || !Number.isFinite(cents) || cents <= 0) return null;
    if (cents > 9999999999) return null;
    return Math.round(cents);
  }

  // 记录“从哪个月开始，自在额度是多少”。金库按历史额度回算，
  // 所以以后调整额度不会把已经过去的月份一起改掉。
  function sanitizeBudgetHistory(raw) {
    if (!Array.isArray(raw)) return [];
    const byMonth = new Map();
    for (const item of raw) {
      if (!item || typeof item !== 'object' || !isValidMonthKey(item.month)) continue;
      let cents = null;
      if (Number.isInteger(item.cents)) cents = item.cents;
      else if (item.cents != null) cents = parseAmountToCents(item.cents);
      if (cents == null || !Number.isFinite(cents) || cents < 0 || cents > 9999999999) continue;
      byMonth.set(item.month, Math.round(cents));
    }
    return Array.from(byMonth.entries())
      .sort(function (a, b) { return a[0] < b[0] ? -1 : 1; })
      .map(function (pair) { return { month: pair[0], cents: pair[1] }; })
      .slice(-240);
  }

  // 某一个月的自在额度：当前月用现在的设置，过去月份用当时记下的额度。
  // 老数据没有 budgetHistory 时，退回当前额度，保持原来的行为。
  function budgetForMonth(settings, month, currentMonth) {
    const src = settings || {};
    const current = toBudgetCents(src.monthlyFreeBudgetCents);
    if (currentMonth && month === currentMonth) return current;
    const history = sanitizeBudgetHistory(src.budgetHistory);
    let found = null;
    for (const item of history) {
      if (item.month <= month) found = item;
      else break;
    }
    if (found) return found.cents > 0 ? found.cents : null;
    return current;
  }

  function sanitizeVaultWithdrawals(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    const seen = new Set();
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      let cents = null;
      if (Number.isInteger(item.amountCents)) cents = item.amountCents;
      else if (item.amountCents != null) cents = parseAmountToCents(item.amountCents);
      if (cents == null || !Number.isFinite(cents) || cents <= 0 || cents > 9999999999) continue;
      if (!isValidDateStr(item.date)) continue;
      let id = item.id != null && String(item.id).trim() ? String(item.id).trim().slice(0, 100) : genId();
      if (seen.has(id)) id = genId();
      seen.add(id);
      const createdAt = Number.isFinite(Number(item.createdAt)) && Number(item.createdAt) > 0 ? Number(item.createdAt) : Date.now();
      out.push({
        id: id,
        amountCents: Math.round(cents),
        date: item.date,
        note: String(item.note == null ? '' : item.note).trim().slice(0, 200),
        createdAt: createdAt
      });
    }
    return out.slice(-500);
  }

  function sanitizeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const out = createEmptySettings();
    out.monthlyFreeBudgetCents = toBudgetCents(src.monthlyFreeBudgetCents);
    out.budgetHistory = sanitizeBudgetHistory(src.budgetHistory);
    out.vaultStartMonth = isValidMonthKey(src.vaultStartMonth) ? src.vaultStartMonth : null;
    out.lastChannel = CHANNEL_MAP[src.lastChannel] ? src.lastChannel : 'wechat';
    out.onboarded = !!src.onboarded;
    out.lastBackupAt = Number.isFinite(Number(src.lastBackupAt)) && Number(src.lastBackupAt) > 0 ? Number(src.lastBackupAt) : null;
    return out;
  }

  function sanitizeTransaction(raw, sourceFallback) {
    if (!raw || typeof raw !== 'object') return null;

    let cents = null;
    if (Number.isInteger(raw.amountCents)) cents = raw.amountCents;
    else if (raw.amountCents != null) cents = parseAmountToCents(raw.amountCents);
    else if (raw.amount != null) cents = parseAmountToCents(raw.amount);
    if (cents == null || !Number.isFinite(cents) || cents <= 0) return null;

    let date = raw.date;
    if (!isValidDateStr(date)) return null;

    const rawCategory = getCategory(raw.categoryId);
    let categoryId = rawCategory.id;
    if (!CATEGORY_MAP[raw.categoryId]) {
      categoryId = categoryIdForBucket(raw.bucket, raw.categoryId);
    }

    const id = raw.id != null && String(raw.id).trim() ? String(raw.id).trim().slice(0, 100) : genId();
    const source = ['manual', 'import', 'backup'].indexOf(raw.source) >= 0 ? raw.source : (sourceFallback || 'manual');
    const now = Date.now();
    const createdAt = Number.isFinite(Number(raw.createdAt)) && Number(raw.createdAt) > 0 ? Number(raw.createdAt) : now;
    const updatedAt = Number.isFinite(Number(raw.updatedAt)) && Number(raw.updatedAt) > 0 ? Number(raw.updatedAt) : createdAt;
    let time = '';
    if (typeof raw.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw.time.trim())) time = raw.time.trim();

    return {
      id: id,
      amountCents: Math.round(cents),
      categoryId: categoryId,
      date: date,
      time: time,
      channel: CHANNEL_MAP[raw.channel] ? raw.channel : 'other',
      note: String(raw.note == null ? '' : raw.note).trim().slice(0, 200),
      source: source,
      externalId: String(raw.externalId == null ? '' : raw.externalId).replace(/\s+/g, '').slice(0, 120),
      createdAt: createdAt,
      updatedAt: updatedAt
    };
  }

  function sanitizeImportBatches(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const added = Number(item.added);
      if (!Number.isFinite(added) || added < 0) continue;
      out.push({
        fileName: String(item.fileName || '').slice(0, 120),
        importedAt: Number.isFinite(Number(item.importedAt)) ? Number(item.importedAt) : Date.now(),
        added: Math.round(added),
        skipped: Number.isFinite(Number(item.skipped)) ? Math.round(Number(item.skipped)) : 0
      });
    }
    return out.slice(-50);
  }

  function normalizeData(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const out = createEmptyData();
    out.settings = sanitizeSettings(src.settings);
    const seenIds = new Set();
    if (Array.isArray(src.transactions)) {
      for (const item of src.transactions) {
        const tx = sanitizeTransaction(item, 'backup');
        if (!tx) continue;
        while (seenIds.has(tx.id)) tx.id = genId();
        seenIds.add(tx.id);
        out.transactions.push(tx);
      }
    }
    out.importBatches = sanitizeImportBatches(src.importBatches);
    out.vaultWithdrawals = sanitizeVaultWithdrawals(src.vaultWithdrawals);
    return out;
  }

  /* ------------------------------------------------------------------ *
   * 月度汇总
   * ------------------------------------------------------------------ */

  function transactionsInMonth(transactions, monthKey) {
    return (transactions || []).filter(function (tx) { return monthKeyOf(tx.date) === monthKey; });
  }

  function filterTransactions(transactions, options) {
    const opts = options || {};
    const list = (transactions || []).filter(function (tx) {
      if (opts.month && monthKeyOf(tx.date) !== opts.month) return false;
      const bucket = bucketOf(tx);
      const wantBucket = opts.bucket || 'all';
      if (wantBucket === 'all') {
        if (!opts.includeTransfers && bucket === 'transfer') return false;
      } else if (bucket !== wantBucket) {
        return false;
      }
      if (opts.channel && opts.channel !== 'all' && tx.channel !== opts.channel) return false;
      if (opts.query) {
        const q = normalizeText(opts.query);
        if (q) {
          const hay = normalizeText([tx.note, getCategory(tx.categoryId).name, getChannel(tx.channel).name].join(' '));
          if (hay.indexOf(q) === -1) return false;
        }
      }
      return true;
    });
    return sortTransactions(list);
  }

  function summarize(transactions, monthKey, settings, todayStr) {
    const today = isValidDateStr(todayStr) ? todayStr : localDateStr();
    const month = isValidMonthKey(monthKey) ? monthKey : monthKeyOf(today);
    const todayMonth = monthKeyOf(today);
    const rawList = transactionsInMonth(transactions, month);
    const budgetCents = budgetForMonth(settings, month, todayMonth);
    const totalDays = monthDays(month);
    const days = [];
    for (let i = 1; i <= totalDays; i++) {
      days.push({
        date: month + '-' + pad2(i),
        day: i,
        freeCents: 0,
        necessaryCents: 0,
        totalCents: 0,
        count: 0
      });
    }

    const categoryAgg = new Map();
    const channelAgg = new Map();
    const platformAgg = new Map();
    const necessaryList = [];
    const transferList = [];
    const list = [];
    const recordedDates = new Set();
    let totalCents = 0;
    let dailyCents = 0;
    let wishCents = 0;
    let necessaryCents = 0;
    let transferCents = 0;

    for (const tx of rawList) {
      const cat = getCategory(tx.categoryId);
      const bucket = cat.bucket;
      const amount = tx.amountCents;
      if (bucket === 'transfer') {
        transferCents += amount;
        transferList.push(tx);
        continue;
      }
      list.push(tx);
      totalCents += amount;
      recordedDates.add(tx.date);
      if (bucket === 'necessary') {
        necessaryCents += amount;
        necessaryList.push(tx);
      } else if (bucket === 'wish') {
        wishCents += amount;
      } else {
        dailyCents += amount;
      }

      const dayIdx = Number(tx.date.slice(8, 10)) - 1;
      if (days[dayIdx]) {
        days[dayIdx].totalCents += amount;
        days[dayIdx].count += 1;
        if (bucket === 'necessary') days[dayIdx].necessaryCents += amount;
        else days[dayIdx].freeCents += amount;
      }

      if (!categoryAgg.has(cat.id)) {
        categoryAgg.set(cat.id, { categoryId: cat.id, name: cat.name, emoji: cat.emoji, color: cat.color, bucket: bucket, cents: 0, count: 0 });
      }
      const ca = categoryAgg.get(cat.id);
      ca.cents += amount;
      ca.count += 1;

      const ch = getChannel(tx.channel);
      if (!channelAgg.has(ch.id)) {
        channelAgg.set(ch.id, { channelId: ch.id, name: ch.name, color: ch.color, cents: 0, count: 0 });
      }
      const cha = channelAgg.get(ch.id);
      cha.cents += amount;
      cha.count += 1;

      const platform = detectPlatform(tx.note);
      if (platform) {
        if (!platformAgg.has(platform.id)) {
          platformAgg.set(platform.id, {
            platformId: platform.id,
            name: platform.name,
            emoji: platform.emoji,
            color: platform.color,
            cents: 0,
            count: 0,
            freeCents: 0,
            necessaryCents: 0
          });
        }
        const pa = platformAgg.get(platform.id);
        pa.cents += amount;
        pa.count += 1;
        if (bucket === 'necessary') pa.necessaryCents += amount;
        else pa.freeCents += amount;
      }
    }

    const freeCents = dailyCents + wishCents;
    const categoryRows = Array.from(categoryAgg.values()).map(function (row) {
      const base = row.bucket === 'necessary' ? necessaryCents : freeCents;
      return Object.assign({}, row, {
        share: base > 0 ? row.cents / base : 0
      });
    });
    const freeCategories = categoryRows.filter(function (r) { return r.bucket !== 'necessary'; }).sort(function (a, b) { return b.cents - a.cents || b.count - a.count; });
    const necessaryCategories = categoryRows.filter(function (r) { return r.bucket === 'necessary'; }).sort(function (a, b) { return b.cents - a.cents || b.count - a.count; });
    const channelRows = Array.from(channelAgg.values()).sort(function (a, b) { return b.cents - a.cents; });
    const platformRows = Array.from(platformAgg.values()).sort(function (a, b) { return b.cents - a.cents || b.count - a.count; });
    necessaryList.sort(function (a, b) { return b.amountCents - a.amountCents || (b.date > a.date ? 1 : b.date < a.date ? -1 : 0); });
    const largeNecessary = necessaryList.filter(function (tx) { return tx.amountCents >= LARGE_THRESHOLD_CENTS; });

    let remainingCents = null;
    let overCents = 0;
    let progress = null;
    let budgetState = 'unset';
    let dailyAllowanceCents = null;
    const isCurrentMonth = month === todayMonth;
    let daysRemaining = 0;
    if (month === todayMonth) daysRemaining = totalDays - Number(today.slice(8, 10)) + 1;
    else if (month > todayMonth) daysRemaining = totalDays;

    if (budgetCents != null) {
      remainingCents = budgetCents - freeCents;
      overCents = Math.max(0, freeCents - budgetCents);
      progress = budgetCents > 0 ? freeCents / budgetCents : 0;
      if (overCents > 0) budgetState = 'over';
      else if (progress >= 0.85) budgetState = 'near';
      else budgetState = 'within';
      if (isCurrentMonth && remainingCents > 0 && daysRemaining > 0) {
        dailyAllowanceCents = Math.floor(remainingCents / daysRemaining);
      }
    }

    const topCategory = freeCategories[0] || necessaryCategories[0] || null;
    const largestFree = list
      .filter(function (tx) { return bucketOf(tx) !== 'necessary'; })
      .slice()
      .sort(function (a, b) { return b.amountCents - a.amountCents; })[0] || null;

    return {
      month: month,
      isCurrentMonth: isCurrentMonth,
      transactions: list,
      count: list.length,
      transferList: sortTransactions(transferList),
      transferCount: transferList.length,
      transferCents: transferCents,
      totalCents: totalCents,
      freeCents: freeCents,
      dailyCents: dailyCents,
      wishCents: wishCents,
      necessaryCents: necessaryCents,
      budgetCents: budgetCents,
      remainingCents: remainingCents,
      overCents: overCents,
      progress: progress,
      budgetState: budgetState,
      freeCategories: freeCategories,
      necessaryCategories: necessaryCategories,
      categoryRows: categoryRows,
      channelRows: channelRows,
      platformRows: platformRows,
      days: days,
      necessaryList: necessaryList,
      largeNecessary: largeNecessary,
      largeThresholdCents: LARGE_THRESHOLD_CENTS,
      topCategory: topCategory,
      largestFree: largestFree,
      daysRecorded: recordedDates.size,
      daysInMonth: totalDays,
      daysRemaining: daysRemaining,
      dailyAllowanceCents: dailyAllowanceCents
    };
  }

  /* ------------------------------------------------------------------ *
   * 记账习惯
   * ------------------------------------------------------------------ */

  function expenseOnly(transactions) {
    return (transactions || []).filter(function (tx) { return bucketOf(tx) !== 'transfer'; });
  }

  function computeStreak(transactions, todayStr) {
    const today = isValidDateStr(todayStr) ? todayStr : localDateStr();
    const dates = new Set(expenseOnly(transactions).map(function (tx) { return tx.date; }));
    let cursor = dates.has(today) ? today : shiftDate(today, -1);
    let streak = 0;
    while (dates.has(cursor)) {
      streak += 1;
      cursor = shiftDate(cursor, -1);
    }
    return streak;
  }

  function computeHabit(transactions, todayStr) {
    const today = isValidDateStr(todayStr) ? todayStr : localDateStr();
    const list = expenseOnly(transactions);
    const dates = new Set(list.map(function (tx) { return tx.date; }));
    const last7 = [];
    for (let i = 6; i >= 0; i--) {
      const d = shiftDate(today, -i);
      last7.push({
        date: d,
        day: Number(d.slice(8, 10)),
        weekday: weekdayCN(d),
        isToday: d === today,
        recorded: dates.has(d)
      });
    }
    const todayMonth = monthKeyOf(today);
    let recordedThisMonth = 0;
    for (const d of dates) if (monthKeyOf(d) === todayMonth) recordedThisMonth += 1;
    return {
      today: today,
      hasToday: dates.has(today),
      last7: last7,
      streak: computeStreak(list, today),
      recordedThisMonth: recordedThisMonth,
      totalCount: list.length,
      totalDays: dates.size
    };
  }

  /* ------------------------------------------------------------------ *
   * 金库：每月没花完的自在额度，自动攒起来
   * ------------------------------------------------------------------ */

  // 金库不依赖“月底存档”这个动作：已经结束的月份，按当时的历史额度回算结余，
  // 再减去手动取用。这样后来补记了上个月的账单，金库也能跟着回到真实值。
  function vaultSummary(data, todayStr) {
    const today = isValidDateStr(todayStr) ? todayStr : localDateStr();
    const currentMonth = monthKeyOf(today);
    const source = data && typeof data === 'object' ? data : {};
    const settings = source.settings && typeof source.settings === 'object' ? source.settings : {};
    const transactions = Array.isArray(source.transactions) ? source.transactions : [];
    const startMonth = isValidMonthKey(settings.vaultStartMonth) ? settings.vaultStartMonth : null;
    const withdrawals = sanitizeVaultWithdrawals(source.vaultWithdrawals).sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return b.createdAt - a.createdAt;
    });
    const months = [];
    let depositedCents = 0;
    if (startMonth && startMonth < currentMonth) {
      let m = startMonth;
      let guard = 0;
      while (m < currentMonth && guard < 240) {
        guard += 1;
        const monthSummary = summarize(transactions, m, settings, today);
        const leftoverCents = monthSummary.budgetCents != null
          ? Math.max(0, monthSummary.budgetCents - monthSummary.freeCents)
          : 0;
        if (leftoverCents > 0) {
          months.push({
            month: m,
            budgetCents: monthSummary.budgetCents,
            freeCents: monthSummary.freeCents,
            leftoverCents: leftoverCents
          });
          depositedCents += leftoverCents;
        }
        m = shiftMonth(m, 1);
      }
    }
    let withdrawnCents = 0;
    for (const entry of withdrawals) withdrawnCents += entry.amountCents;
    return {
      startMonth: startMonth,
      currentMonth: currentMonth,
      months: months,
      withdrawals: withdrawals,
      depositedCents: depositedCents,
      withdrawnCents: withdrawnCents,
      balanceCents: depositedCents - withdrawnCents
    };
  }

  function withdrawFromVault(data, amountCents, options) {
    const opts = options || {};
    const cents = Number.isInteger(amountCents) ? amountCents : parseAmountToCents(amountCents);
    if (cents == null || !Number.isFinite(cents) || cents <= 0 || cents > 9999999999) {
      return { ok: false, error: '先填一个大于 0 的金额。' };
    }
    const today = isValidDateStr(opts.date) ? opts.date : localDateStr();
    const summary = vaultSummary(data, today);
    if (cents > summary.balanceCents) {
      return {
        ok: false,
        error: summary.balanceCents > 0
          ? '金库里只有 ' + formatMoney(summary.balanceCents) + '，不能取这么多。'
          : '金库里还没有可以取用的结余。'
      };
    }
    const out = normalizeData(data);
    const entry = {
      id: genId(),
      amountCents: Math.round(cents),
      date: today,
      note: String(opts.note == null ? '' : opts.note).trim().slice(0, 200) || '心愿 / 大额取用',
      createdAt: Date.now()
    };
    out.vaultWithdrawals.push(entry);
    return {
      ok: true,
      data: out,
      entry: entry,
      balanceCents: summary.balanceCents - Math.round(cents)
    };
  }

  /* ------------------------------------------------------------------ *
   * 签名与查重
   * ------------------------------------------------------------------ */

  function makeSignature(tx) {
    return [
      tx.channel || 'other',
      tx.date || '',
      tx.amountCents || 0,
      normalizeText(tx.note || '')
    ].join('|');
  }

  function makeExternalKey(tx) {
    if (!tx || !tx.externalId) return '';
    return (tx.channel || 'other') + '|id:' + String(tx.externalId).replace(/\s+/g, '');
  }

  function buildImportCandidates(candidates, existingTransactions) {
    const existing = existingTransactions || [];
    const existingExt = new Set();
    const existingSigs = new Set();
    const existingDateAmount = new Map();
    for (const t of existing) {
      const ext = makeExternalKey(t);
      if (ext) existingExt.add(ext);
      existingSigs.add(makeSignature(t));
      const da = t.date + '|' + t.amountCents;
      if (!existingDateAmount.has(da)) existingDateAmount.set(da, []);
      existingDateAmount.get(da).push(t);
    }
    const fileExt = new Set();
    const fileSigs = new Set();
    const fileDateAmount = new Map();
    const out = [];
    for (const raw of candidates || []) {
      const c = Object.assign({}, raw);
      const ext = makeExternalKey(c);
      const sig = makeSignature(c);
      const da = c.date + '|' + c.amountCents;
      const existingMatches = existingDateAmount.get(da) || [];
      const fileMatches = fileDateAmount.get(da) || [];
      const platform = detectPlatform(c.note || '');
      let status = 'new';
      let reason = '';
      if (ext && existingExt.has(ext)) {
        status = 'duplicate';
        reason = '账本里已有同一笔订单';
      } else if (existingSigs.has(sig)) {
        status = 'duplicate';
        reason = '同一天、同金额、同备注';
      } else if (existingMatches.length) {
        status = 'possible';
        const otherChannel = existingMatches.some(function (t) { return (t.channel || 'other') !== (c.channel || 'other'); });
        const samePlatform = !!platform && existingMatches.some(function (t) {
          const p = detectPlatform(t.note || '');
          return !!p && p.id === platform.id;
        });
        if (otherChannel) {
          reason = samePlatform
            ? '同一天、同金额、同一平台；可能是另一渠道的同一笔（比如银行卡代扣支付宝）'
            : '同一天、同金额；可能是另一渠道的同一笔，也可能真是两笔';
        } else {
          reason = '同一天、同金额（可能已手动记过）';
        }
      } else if ((ext && fileExt.has(ext)) || fileSigs.has(sig)) {
        status = 'duplicate';
        reason = '文件内重复';
      } else if (fileMatches.length) {
        status = 'possible';
        reason = '文件内同一天、同金额（可能确实是两笔）';
      }
      if (ext) fileExt.add(ext);
      fileSigs.add(sig);
      if (!fileDateAmount.has(da)) fileDateAmount.set(da, []);
      fileDateAmount.get(da).push(c);
      c.status = status;
      c.reason = reason;
      c.selected = status === 'new';
      out.push(c);
    }
    return out;
  }

  /* ------------------------------------------------------------------ *
   * 账单解析 · CSV
   * ------------------------------------------------------------------ */

  function decodeTextBytes(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) {
      return new TextDecoder('utf-8').decode(u8.subarray(3));
    }
    if (u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xfe) {
      return new TextDecoder('utf-16le').decode(u8.subarray(2));
    }
    if (u8.length >= 2 && u8[0] === 0xfe && u8[1] === 0xff) {
      return new TextDecoder('utf-16be').decode(u8.subarray(2));
    }
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(u8);
    } catch (e) {
      return new TextDecoder('gb18030').decode(u8);
    }
  }

  function detectCsvDelimiter(text) {
    const lines = String(text).split(/\r?\n/).slice(0, 80);
    for (const line of lines) {
      const compact = line.replace(/\s+/g, '');
      if (compact.indexOf('交易时间') >= 0 && compact.indexOf('金额') >= 0) {
        const tabs = (line.match(/\t/g) || []).length;
        const commas = (line.match(/,/g) || []).length;
        return tabs > commas ? '\t' : ',';
      }
    }
    return ',';
  }

  function parseDelimited(text, delimiter) {
    const src = String(text);
    const delim = delimiter || ',';
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (inQuotes) {
        if (ch === '"') {
          if (src[i + 1] === '"') {
            cell += '"';
            i += 1;
          } else {
            inQuotes = false;
          }
        } else {
          cell += ch;
        }
        continue;
      }
      if (ch === '"' && cell === '') {
        inQuotes = true;
      } else if (ch === delim) {
        row.push(cell);
        cell = '';
      } else if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && src[i + 1] === '\n') i += 1;
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
    if (cell !== '' || row.length > 0) {
      row.push(cell);
      rows.push(row);
    }
    return rows;
  }

  function parseCsv(text) {
    const src = String(text).replace(/^\uFEFF/, '');
    return parseDelimited(src, detectCsvDelimiter(src));
  }

  /* ------------------------------------------------------------------ *
   * 账单解析 · 公共
   * ------------------------------------------------------------------ */

  const HEADER_ALIASES = {
    time: ['交易时间', '付款时间', '创建时间', '记账时间'],
    date: ['交易日期', '记账日期', '日期', '交易日'],
    categoryName: ['交易分类', '交易类型', '业务类型'],
    counterparty: ['交易对方', '对方户名', '对方名称', '对方账户名称', '商户名称', '交易对象', '交易地点'],
    item: ['商品说明', '商品', '商品名称', '摘要', '交易摘要', '用途', '附言'],
    direction: ['收/支', '收支', '收支标志', '借贷标志', '借贷', '交易方向', '资金方向', '收付标志'],
    amount: ['金额', '金额(元)', '金额（元）', '交易金额', '交易金额(元)', '交易金额（元）', '发生额', '交易额'],
    debit: ['支出', '支出金额', '借方金额', '借方发生额'],
    credit: ['收入', '收入金额', '贷方金额', '贷方发生额'],
    payMethod: ['收/付款方式', '支付方式', '交易渠道', '渠道'],
    status: ['交易状态', '当前状态', '状态'],
    orderId: ['交易订单号', '交易单号', '交易流水号', '流水号', '交易序号', '凭证号'],
    merchantOrderId: ['商家订单号', '商户单号', '商户订单号'],
    note: ['备注', '附言', '备注信息']
  };

  function normHeader(s) {
    return String(s == null ? '' : s).normalize('NFKC').replace(/\s+/g, '').replace(/（/g, '(').replace(/）/g, ')');
  }

  function mapHeaderRow(row) {
    const map = {};
    (row || []).forEach(function (cell, idx) {
      const h = normHeader(cell);
      if (!h) return;
      for (const field of Object.keys(HEADER_ALIASES)) {
        if (map[field] != null) continue;
        if (HEADER_ALIASES[field].some(function (a) { return normHeader(a) === h; })) {
          map[field] = idx;
          return;
        }
      }
      if (map.amount == null && h.indexOf('金额') === 0) map.amount = idx;
    });
    return map;
  }

  function findBillHeader(rows) {
    const limit = Math.min(rows.length, 100);
    for (let i = 0; i < limit; i++) {
      const map = mapHeaderRow(rows[i]);
      const hasDate = map.time != null || map.date != null;
      const hasAmount = map.amount != null || map.debit != null || map.credit != null;
      if (hasDate && hasAmount) {
        return { headerIndex: i, map: map, headerRow: rows[i] };
      }
    }
    return null;
  }

  function detectChannelFromHeader(headerRow, allText, filename) {
    const headers = (headerRow || []).map(normHeader);
    const hasBankMarker =
      headers.indexOf('交易日期') >= 0 ||
      headers.indexOf('记账日期') >= 0 ||
      headers.indexOf('余额') >= 0 ||
      headers.indexOf('账户余额') >= 0 ||
      headers.indexOf('对方户名') >= 0 ||
      headers.indexOf('借贷标志') >= 0 ||
      headers.indexOf('借方发生额') >= 0 ||
      headers.indexOf('贷方发生额') >= 0 ||
      headers.indexOf('摘要') >= 0 ||
      headers.indexOf('交易金额') >= 0;
    if (headers.indexOf('交易订单号') >= 0 || (headers.indexOf('交易分类') >= 0 && !hasBankMarker)) return 'alipay';
    if (headers.indexOf('交易单号') >= 0 || headers.indexOf('商户单号') >= 0) return 'wechat';
    if (hasBankMarker) return 'bank';
    const hint = String(allText || '') + ' ' + String(filename || '');
    if (/支付宝|alipay/i.test(hint)) return 'alipay';
    if (/微信|wechat|weixin/i.test(hint)) return 'wechat';
    if (/银行|bank/i.test(hint)) return 'bank';
    return 'other';
  }

  function excelSerialToDateTime(serial) {
    const whole = Math.floor(serial);
    const frac = serial - whole;
    const utcMs = Math.round((whole - 25569) * 86400000);
    const d = new Date(utcMs);
    if (isNaN(d.getTime())) return null;
    const date = d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
    let time = '';
    const totalMinutes = Math.round(frac * 24 * 60);
    if (totalMinutes > 0 && totalMinutes < 24 * 60) {
      time = pad2(Math.floor(totalMinutes / 60)) + ':' + pad2(totalMinutes % 60);
    }
    return { date: date, time: time };
  }

  function parseBillDateTime(raw) {
    const s = String(raw == null ? '' : raw).normalize('NFKC').trim();
    if (/^\d{5}(\.\d+)?$/.test(s)) {
      const serial = Number(s);
      if (serial > 20000 && serial < 90000) return excelSerialToDateTime(serial);
    }
    const compact = s.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (compact) {
      const date = compact[1] + '-' + compact[2] + '-' + compact[3];
      return isValidDateStr(date) ? { date: date, time: '' } : null;
    }
    const m = s.match(/(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})日?(?:[\sT]+(\d{1,2}):(\d{2})(?::\d{2})?)?/);
    if (!m) return null;
    const date = m[1] + '-' + pad2(Number(m[2])) + '-' + pad2(Number(m[3]));
    if (!isValidDateStr(date)) return null;
    let time = '';
    if (m[4] != null) {
      const hh = Number(m[4]);
      const mm = Number(m[5]);
      if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) time = pad2(hh) + ':' + pad2(mm);
    }
    return { date: date, time: time };
  }

  // 银行流水常把“交易日期”和“交易时间”拆成两列；支付宝 / 微信则是一列完整时间。
  function parseBillDateTimeParts(dateRaw, timeRaw) {
    const dateText = String(dateRaw == null ? '' : dateRaw).normalize('NFKC').trim();
    const timeText = String(timeRaw == null ? '' : timeRaw).normalize('NFKC').trim();
    const datePart = parseBillDateTime(dateText);
    if (!datePart) {
      const fallback = parseBillDateTime(timeText);
      return fallback || null;
    }
    let time = datePart.time || '';
    if (!time && timeText) {
      const fullTime = parseBillDateTime(timeText);
      if (fullTime && fullTime.time) {
        time = fullTime.time;
      } else {
        const clock = timeText.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
        if (clock) {
          const hh = Number(clock[1]);
          const mm = Number(clock[2]);
          if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) time = pad2(hh) + ':' + pad2(mm);
        } else if (/^0?\.\d+$/.test(timeText)) {
          const total = Math.round(Number(timeText) * 24 * 60);
          if (total > 0 && total < 24 * 60) time = pad2(Math.floor(total / 60)) + ':' + pad2(total % 60);
        }
      }
    }
    return { date: datePart.date, time: time };
  }

  function parseDirectionKind(direction) {
    const d = String(direction == null ? '' : direction).normalize('NFKC').replace(/\s+/g, '').toUpperCase();
    if (!d) return '';
    if (/不计|中性|其他/.test(d)) return 'skip';
    if (/收入|贷方|转入|入账/.test(d) || d === '贷' || d === 'C' || d === '收') return 'income';
    if (/支出|借方|转出|出账/.test(d) || d === '借' || d === 'D' || d === '付') return 'expense';
    return 'unknown';
  }

  function suggestCategory(raw) {
    const detailText = [raw.counterparty, raw.item, raw.note].filter(Boolean).join(' ');
    const text = [raw.categoryName, detailText].filter(Boolean).join(' ');
    const amountCents = raw.amountCents != null && Number.isFinite(Number(raw.amountCents)) ? Math.abs(Number(raw.amountCents)) : null;
    // 给饭卡 / 校园卡 / 一卡通充值是内部转账，不是消费；不为了“好看”把它算成支出
    if (
      /(饭卡|校园卡|校园一卡通|一卡通|完美校园|新开普|水卡|电卡|饮水卡|食堂|学校|大学|学院)/.test(text) &&
      /(充值|圈存|转入|充饭卡|充校园卡|充一卡通)/.test(text)
    ) {
      return { bucket: 'transfer', categoryId: 'transfer' };
    }
    // 按次的小额水费 / 电费 / 饮水不是“必要大额”，归日常
    if (
      amountCents != null && amountCents > 0 && amountCents < SMALL_UTILITY_THRESHOLD_CENTS &&
      /水费|电费|水电|燃气|饮水|开水|直饮水|热水|水卡|水站|纯净水|桶装水/.test(text)
    ) {
      return { bucket: 'daily', categoryId: 'water' };
    }
    // 食堂/餐饮优先：学校的“食堂”消费不能被“教育培训”分类带偏成“学费/考试”
    if (/餐饮|美食|外卖|食堂|餐厅|饭店|饭堂|饭厅|档口|窗口|早餐|午餐|晚餐|晚饭|午饭|早饭|宵夜|小吃|饭/.test(text)) {
      return { bucket: 'daily', categoryId: 'food' };
    }
    const rules = [
      { re: /医院|医疗|药品|药店|诊所|挂号|体检|医保|牙科|眼科|买药/, bucket: 'necessary', id: 'medical' },
      { re: /学费|学杂费|住宿费|考试|报名费|补考|重修|培训|课程/, bucket: 'necessary', id: 'tuition', detailOnly: true },
      { re: /房租|租金|宿舍|物业|水电|水费|电费|燃气|公寓/, bucket: 'necessary', id: 'housing' },
      { re: /给家里|家用|父母|妈妈|爸爸|家里|孝敬/, bucket: 'necessary', id: 'family' },
      { re: /话费|流量|宽带|保险|社保|公积金|月租/, bucket: 'necessary', id: 'fixed' },
      { re: /礼物|鲜花|花束|送礼/, bucket: 'wish', id: 'gift' },
      { re: /游戏|电影|演出|会员|视频|音乐|追剧|娱乐|KTV|剧本杀|桌游/, bucket: 'wish', id: 'fun' },
      { re: /请客|聚餐|人情|份子|社交|朋友|红包/, bucket: 'wish', id: 'social' },
      { re: /手办|模型|兴趣|爱好|画材|乐器|运动|健身|旅游|景点|周边|文创|盲盒/, bucket: 'wish', id: 'hobby' },
      { re: /水果|果切|香蕉|苹果|橙|西瓜|葡萄|草莓|蓝莓|芒果/, bucket: 'daily', id: 'fruit' },
      { re: /奶茶|咖啡|饮料|零食|冰淇淋|甜品|蛋糕|面包|雪糕|可乐|矿泉水|元气森林|下午茶/, bucket: 'daily', id: 'snack' },
      { re: /交通|地铁|公交|打车|滴滴|出行|单车|停车|加油|充电|高铁|火车|机票|车票/, bucket: 'daily', id: 'transport' },
      { re: /图书|书店|文具|打印|复印|教材|资料|笔记本|本子|笔/, bucket: 'daily', id: 'study' },
      { re: /超市|便利店|日用|百货|洗护|纸巾|家居|杂货|美妆|护肤|洗漱|洗衣|理发|快递/, bucket: 'daily', id: 'daily' }
    ];
    for (const rule of rules) {
      if (rule.re.test(rule.detailOnly ? detailText : text)) return { bucket: rule.bucket, categoryId: rule.id };
    }
    return { bucket: 'daily', categoryId: 'otherDaily' };
  }

  function parseBillGrid(rows, options) {
    const opts = options || {};
    const found = findBillHeader(rows);
    if (!found) {
      throw new Error('没有找到账单表头。请确认上传的是支付宝、微信或银行导出的 CSV / XLSX 账单文件。');
    }
    const map = found.map;
    const allText = rows.slice(0, found.headerIndex + 2).map(function (r) { return (r || []).join(' '); }).join(' ');
    const channel = opts.channel && CHANNEL_MAP[opts.channel] && opts.channel !== 'other'
      ? opts.channel
      : detectChannelFromHeader(found.headerRow, allText, opts.filename);

    const skipped = { income: 0, notExpense: 0, refundOrClosed: 0, invalid: 0 };
    const candidates = [];
    let dataRowCount = 0;
    let tempSeq = 0;
    const hasSplitColumns = map.debit != null || map.credit != null;

    for (let r = found.headerIndex + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      if (!row.some(function (c) { return String(c == null ? '' : c).trim() !== ''; })) continue;
      dataRowCount += 1;
      const get = function (idx) { return idx == null ? '' : String(row[idx] == null ? '' : row[idx]).trim(); };
      const direction = get(map.direction).normalize('NFKC').replace(/\s+/g, '');
      const status = get(map.status);
      const dt = map.date != null
        ? parseBillDateTimeParts(get(map.date), map.time != null ? get(map.time) : '')
        : (map.time != null ? parseBillDateTime(get(map.time)) : null);
      const dirKind = parseDirectionKind(direction);
      let amountCents = null;
      let isIncome = false;
      let isNotExpense = false;

      if (map.amount != null) {
        amountCents = parseAmountToCents(get(map.amount));
        if (dirKind === 'income') {
          isIncome = true;
        } else if (dirKind === 'expense') {
          if (amountCents != null) amountCents = Math.abs(amountCents);
        } else if (dirKind === 'skip' || dirKind === 'unknown') {
          isNotExpense = true;
        } else if (amountCents != null && amountCents < 0) {
          // 没有“收/支”列时，银行流水常见的写法是负数=支出
          amountCents = Math.abs(amountCents);
        } else if (amountCents != null) {
          isIncome = true;
        }
      } else if (hasSplitColumns) {
        const debitCents = map.debit != null ? parseAmountToCents(get(map.debit)) : null;
        const creditCents = map.credit != null ? parseAmountToCents(get(map.credit)) : null;
        const debit = debitCents != null ? Math.abs(debitCents) : 0;
        const credit = creditCents != null ? Math.abs(creditCents) : 0;
        if (dirKind === 'expense') {
          amountCents = debit > 0 ? debit : (credit > 0 ? credit : 0);
        } else if (dirKind === 'income') {
          isIncome = true;
        } else if (dirKind === 'skip' || dirKind === 'unknown') {
          isNotExpense = true;
        } else if (debit > 0 && credit > 0) {
          amountCents = null;
        } else if (credit > 0) {
          isIncome = true;
        } else if (debit > 0) {
          amountCents = debit;
        } else {
          amountCents = null;
        }
      }

      if (isIncome) { skipped.income += 1; continue; }
      if (isNotExpense) { skipped.notExpense += 1; continue; }
      if (/退款|关闭|失败|取消|撤销/.test(status)) { skipped.refundOrClosed += 1; continue; }
      if (amountCents == null || amountCents === 0 || !dt) { skipped.invalid += 1; continue; }

      // 微信账单的“备注”列经常是“/”，不能让它变成备注里的噪音
      const cleanPart = function (value) {
        const s = String(value == null ? '' : value).trim();
        if (!s) return '';
        const lower = s.toLowerCase();
        if (s === '/' || s === '\\' || s === '-' || s === '—' || s === '无' || lower === 'n/a' || lower === 'none') return '';
        return s;
      };
      const counterparty = cleanPart(get(map.counterparty));
      const item = cleanPart(get(map.item));
      const noteRaw = cleanPart(get(map.note));
      const parts = [];
      if (counterparty) parts.push(counterparty);
      if (item && item !== counterparty) parts.push(item);
      if (noteRaw && parts.indexOf(noteRaw) === -1) parts.push(noteRaw);
      let note = parts.join(' · ').replace(/\s+/g, ' ').trim();
      if (!note) note = '导入的支出';
      if (note.length > 200) note = note.slice(0, 200);

      const suggestion = suggestCategory({
        categoryName: get(map.categoryName),
        counterparty: counterparty,
        item: item,
        note: noteRaw,
        amountCents: Math.abs(Math.round(amountCents))
      });
      const externalId = (get(map.orderId) || get(map.merchantOrderId) || '').replace(/\s+/g, '');
      tempSeq += 1;
      candidates.push({
        tempId: 'imp_' + tempSeq + '_' + Math.random().toString(36).slice(2, 7),
        amountCents: Math.abs(Math.round(amountCents)),
        categoryId: suggestion.categoryId,
        date: dt.date,
        time: dt.time,
        channel: channel,
        note: note,
        source: 'import',
        externalId: externalId
      });
    }

    return {
      channel: channel,
      headerIndex: found.headerIndex,
      dataRowCount: dataRowCount,
      candidates: candidates,
      skipped: skipped
    };
  }

  function parseBillText(text, options) {
    const opts = options || {};
    const rows = parseCsv(text);
    return parseBillGrid(rows, opts);
  }

  /* ------------------------------------------------------------------ *
   * 账单解析 · 微信 xlsx（本地 ZIP + XML）
   * ------------------------------------------------------------------ */

  function readZipEntries(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eocd = -1;
    const min = Math.max(0, u8.length - 65557);
    for (let i = u8.length - 22; i >= min; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('不是有效的 xlsx 文件（缺少 ZIP 结构）。');
    const totalEntries = dv.getUint16(eocd + 10, true);
    let offset = dv.getUint32(eocd + 16, true);
    const entries = new Map();
    for (let n = 0; n < totalEntries; n++) {
      if (dv.getUint32(offset, true) !== 0x02014b50) throw new Error('xlsx 文件结构异常（中央目录损坏）。');
      const method = dv.getUint16(offset + 10, true);
      const compSize = dv.getUint32(offset + 20, true);
      const uncompSize = dv.getUint32(offset + 24, true);
      const nameLen = dv.getUint16(offset + 28, true);
      const extraLen = dv.getUint16(offset + 30, true);
      const commentLen = dv.getUint16(offset + 32, true);
      const localOffset = dv.getUint32(offset + 42, true);
      if (compSize === 0xffffffff || uncompSize === 0xffffffff || localOffset === 0xffffffff) {
        throw new Error('xlsx 文件过大或使用了不支持的 ZIP64 格式。');
      }
      const name = new TextDecoder('utf-8').decode(u8.subarray(offset + 46, offset + 46 + nameLen));
      entries.set(name, { method: method, compSize: compSize, uncompSize: uncompSize, localOffset: localOffset });
      offset += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  }

  async function inflateRaw(compressed) {
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([compressed]).stream().pipeThrough(ds);
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }

  async function readZipText(u8, entry) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (dv.getUint32(entry.localOffset, true) !== 0x04034b50) throw new Error('xlsx 文件结构异常（本地文件头损坏）。');
    const nameLen = dv.getUint16(entry.localOffset + 26, true);
    const extraLen = dv.getUint16(entry.localOffset + 28, true);
    const dataStart = entry.localOffset + 30 + nameLen + extraLen;
    const compressed = u8.subarray(dataStart, dataStart + entry.compSize);
    let bytes;
    if (entry.method === 0) bytes = compressed;
    else if (entry.method === 8) bytes = await inflateRaw(compressed);
    else throw new Error('xlsx 使用了不支持的压缩方式。');
    return new TextDecoder('utf-8').decode(bytes);
  }

  function parseXmlDocument(xml) {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const err = doc.getElementsByTagName('parsererror')[0];
    if (err) throw new Error('xlsx 内的 XML 无法解析。');
    return doc;
  }

  function parseSharedStrings(xml) {
    const doc = parseXmlDocument(xml);
    const out = [];
    const items = doc.getElementsByTagName('si');
    for (let i = 0; i < items.length; i++) {
      const texts = items[i].getElementsByTagName('t');
      let s = '';
      for (let j = 0; j < texts.length; j++) s += texts[j].textContent || '';
      out.push(s);
    }
    return out;
  }

  function colLettersToIndex(letters) {
    let n = 0;
    const s = String(letters).toUpperCase();
    for (let i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64);
    return n - 1;
  }

  function parseWorksheetRows(xml, sharedStrings) {
    const doc = parseXmlDocument(xml);
    const out = [];
    const rowEls = doc.getElementsByTagName('row');
    for (let i = 0; i < rowEls.length; i++) {
      const rowEl = rowEls[i];
      const rAttr = parseInt(rowEl.getAttribute('r'), 10);
      const rowIndex = Number.isFinite(rAttr) && rAttr > 0 ? rAttr - 1 : out.length;
      const row = [];
      let fallbackCol = 0;
      const cells = rowEl.getElementsByTagName('c');
      for (let j = 0; j < cells.length; j++) {
        const c = cells[j];
        const ref = c.getAttribute('r');
        let colIdx = fallbackCol;
        if (ref) {
          const m = /^([A-Z]+)\d+$/i.exec(ref);
          if (m) colIdx = colLettersToIndex(m[1]);
        }
        fallbackCol = colIdx + 1;
        const t = c.getAttribute('t');
        let val = '';
        if (t === 'inlineStr') {
          const isEl = c.getElementsByTagName('is')[0];
          if (isEl) {
            const ts = isEl.getElementsByTagName('t');
            for (let k = 0; k < ts.length; k++) val += ts[k].textContent || '';
          }
        } else {
          const v = c.getElementsByTagName('v')[0];
          const raw = v ? (v.textContent || '') : '';
          if (t === 's') val = sharedStrings[parseInt(raw, 10)] || '';
          else if (t === 'b') val = raw === '1' ? 'TRUE' : 'FALSE';
          else val = raw;
        }
        while (row.length < colIdx) row.push('');
        row[colIdx] = val;
      }
      while (out.length < rowIndex) out.push([]);
      out[rowIndex] = row;
    }
    return out;
  }

  async function parseBillXlsx(buffer, options) {
    if (typeof DecompressionStream === 'undefined' || typeof DOMParser === 'undefined') {
      throw new Error('当前浏览器不支持解析 xlsx，请用新版 Chrome 打开，或把账单另存为 CSV 再导入。');
    }
    const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const entries = readZipEntries(u8);
    let sharedStrings = [];
    if (entries.has('xl/sharedStrings.xml')) {
      sharedStrings = parseSharedStrings(await readZipText(u8, entries.get('xl/sharedStrings.xml')));
    }
    const sheetNames = Array.from(entries.keys())
      .filter(function (name) { return /^xl\/worksheets\/sheet\d+\.xml$/i.test(name); })
      .sort(function (a, b) {
        const na = parseInt((a.match(/sheet(\d+)\.xml$/i) || [])[1] || '0', 10);
        const nb = parseInt((b.match(/sheet(\d+)\.xml$/i) || [])[1] || '0', 10);
        return na - nb;
      });
    if (!sheetNames.length) throw new Error('xlsx 里没有找到工作表。');
    let lastError = null;
    for (const sheetName of sheetNames) {
      try {
        const rows = parseWorksheetRows(await readZipText(u8, entries.get(sheetName)), sharedStrings);
        return parseBillGrid(rows, options || {});
      } catch (e) {
        lastError = e;
      }
    }
    throw lastError || new Error('xlsx 里没有找到可识别的账单。');
  }

  /* ------------------------------------------------------------------ *
   * 备份、合并、CSV 导出
   * ------------------------------------------------------------------ */

  function buildBackup(data) {
    return {
      app: APP_NAME,
      appVersion: APP_VERSION,
      dataVersion: DATA_VERSION,
      exportedAt: new Date().toISOString(),
      data: normalizeData(data)
    };
  }

  function parseBackupObject(obj) {
    if (!obj || typeof obj !== 'object') throw new Error('备份文件内容不是有效的 JSON 对象。');
    const rawData = obj.data && typeof obj.data === 'object' ? obj.data : obj;
    if (!Array.isArray(rawData.transactions)) throw new Error('备份里没有找到记账记录。');
    return normalizeData(rawData);
  }

  function parseBackupText(text) {
    let obj;
    try {
      obj = JSON.parse(String(text).replace(/^\uFEFF/, ''));
    } catch (e) {
      throw new Error('备份文件不是有效的 JSON。');
    }
    return parseBackupObject(obj);
  }

  function mergeBackupData(base, incoming) {
    const out = normalizeData(base);
    const inc = normalizeData(incoming);
    const ids = new Set(out.transactions.map(function (t) { return t.id; }));
    const exts = new Set(out.transactions.map(makeExternalKey).filter(Boolean));
    const sigs = new Set(out.transactions.map(makeSignature));
    let added = 0;
    let skipped = 0;
    for (const t of inc.transactions) {
      const ext = makeExternalKey(t);
      const sig = makeSignature(t);
      if (ids.has(t.id) || (ext && exts.has(ext)) || sigs.has(sig)) {
        skipped += 1;
        continue;
      }
      out.transactions.push(t);
      ids.add(t.id);
      if (ext) exts.add(ext);
      sigs.add(sig);
      added += 1;
    }
    const withdrawalIds = new Set(out.vaultWithdrawals.map(function (w) { return w.id; }));
    for (const item of inc.vaultWithdrawals) {
      if (withdrawalIds.has(item.id)) continue;
      out.vaultWithdrawals.push(item);
      withdrawalIds.add(item.id);
    }
    return { data: out, added: added, skipped: skipped };
  }

  function replaceWithBackup(incoming) {
    const out = normalizeData(incoming);
    out.settings.onboarded = true;
    return out;
  }

  function csvCell(value) {
    let s = String(value == null ? '' : value);
    if (/^[=+\-@]/.test(s)) s = "'" + s; // 防止表格软件把备注当公式
    if (/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function sourceLabel(source) {
    if (source === 'manual') return '手动';
    if (source === 'import') return '账单导入';
    return '备份';
  }

  function transactionsToCsv(transactions, month) {
    const list = sortTransactions((transactions || []).filter(function (tx) {
      return !month || monthKeyOf(tx.date) === month;
    }));
    const lines = [['日期', '时间', '类型', '分类', '金额(元)', '支付方式', '备注', '来源'].join(',')];
    for (const tx of list) {
      const cat = getCategory(tx.categoryId);
      lines.push([
        tx.date,
        tx.time || '',
        bucketOf(tx) === 'transfer' ? '内部转账' : BUCKETS[bucketOf(tx)].name,
        cat.name,
        (tx.amountCents / 100).toFixed(2),
        getChannel(tx.channel).name,
        tx.note || '',
        sourceLabel(tx.source)
      ].map(csvCell).join(','));
    }
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }

  return {
    APP_NAME: APP_NAME,
    APP_VERSION: APP_VERSION,
    DATA_VERSION: DATA_VERSION,
    STORAGE_KEY: STORAGE_KEY,
    BACKUP_KEY: BACKUP_KEY,
    LARGE_THRESHOLD_CENTS: LARGE_THRESHOLD_CENTS,
    SMALL_UTILITY_THRESHOLD_CENTS: SMALL_UTILITY_THRESHOLD_CENTS,
    BUCKETS: BUCKETS,
    BUCKET_ORDER: BUCKET_ORDER,
    CATEGORIES: CATEGORIES,
    CATEGORY_MAP: CATEGORY_MAP,
    CHANNELS: CHANNELS,
    CHANNEL_MAP: CHANNEL_MAP,
    PLATFORMS: PLATFORMS,
    pad2: pad2,
    localDateStr: localDateStr,
    localTimeStr: localTimeStr,
    isValidDateStr: isValidDateStr,
    isValidMonthKey: isValidMonthKey,
    monthKeyOf: monthKeyOf,
    shiftMonth: shiftMonth,
    shiftDate: shiftDate,
    monthDays: monthDays,
    monthLabel: monthLabel,
    weekdayCN: weekdayCN,
    formatDateCN: formatDateCN,
    parseAmountToCents: parseAmountToCents,
    formatMoney: formatMoney,
    normalizeText: normalizeText,
    sortTransactions: sortTransactions,
    genId: genId,
    getCategory: getCategory,
    getChannel: getChannel,
    detectPlatform: detectPlatform,
    platformOf: platformOf,
    bucketOf: bucketOf,
    categoryIdForBucket: categoryIdForBucket,
    budgetForMonth: budgetForMonth,
    sanitizeBudgetHistory: sanitizeBudgetHistory,
    createEmptyData: createEmptyData,
    sanitizeSettings: sanitizeSettings,
    sanitizeTransaction: sanitizeTransaction,
    normalizeData: normalizeData,
    transactionsInMonth: transactionsInMonth,
    filterTransactions: filterTransactions,
    summarize: summarize,
    computeStreak: computeStreak,
    computeHabit: computeHabit,
    vaultSummary: vaultSummary,
    withdrawFromVault: withdrawFromVault,
    makeSignature: makeSignature,
    makeExternalKey: makeExternalKey,
    buildImportCandidates: buildImportCandidates,
    decodeTextBytes: decodeTextBytes,
    detectCsvDelimiter: detectCsvDelimiter,
    parseDelimited: parseDelimited,
    parseCsv: parseCsv,
    parseBillDateTime: parseBillDateTime,
    parseBillDateTimeParts: parseBillDateTimeParts,
    suggestCategory: suggestCategory,
    parseBillGrid: parseBillGrid,
    parseBillText: parseBillText,
    parseBillXlsx: parseBillXlsx,
    buildBackup: buildBackup,
    parseBackupObject: parseBackupObject,
    parseBackupText: parseBackupText,
    mergeBackupData: mergeBackupData,
    replaceWithBackup: replaceWithBackup,
    transactionsToCsv: transactionsToCsv
  };
});
