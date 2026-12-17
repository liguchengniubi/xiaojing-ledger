/* 小鲸账本 · 界面与交互 */
(function () {
  'use strict';

  const C = window.LedgerCore;
  if (!C) {
    const view = document.getElementById('view');
    if (view) view.innerHTML = '<div class="card empty"><p>核心脚本没有加载成功，请刷新页面再试。</p></div>';
    return;
  }

  const $ = function (sel, root) { return (root || document).querySelector(sel); };
  const $$ = function (sel, root) { return Array.from((root || document).querySelectorAll(sel)); };
  const QUICK_ADD = ['food', 'transport', 'daily', 'fun', 'medical'];
  const ENCOURAGE = [
    '记好了，心里更有底了一点。',
    '这一笔已经放好，不用再惦记了。',
    '清楚了，就轻松一点。',
    '好，今天又更了解自己一点。',
    '记下了，剩下的交给月底的小结。'
  ];
  const CHANNEL_HINTS = {
    wechat: '在哪个 App 里结账选了微信，就记这里；零钱和绑定的银行卡都算在微信里。',
    alipay: '在哪个 App 里结账选了支付宝，就记这里；抖音里选支付宝也是它。',
    douyin: '抖音支付绑的银行卡只记这一笔，不用再加一笔银行卡。',
    bank: '直接用银行卡 / 银行 App / 云闪付付款时才选这个；抖音支付绑的卡不选这里。',
    credit: '花呗 / 白条单独记，月底能看到用了多少信用消费。',
    campus: '食堂、校园超市刷校园卡时选这个。',
    cash: '现金付款时选这个。',
    other: '不好归类的支付方式，选这个。'
  };
  const FALLBACK_CATEGORY = { daily: 'food', wish: 'fun', necessary: 'otherNecessary', transfer: 'transfer' };
  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  let data = null;
  let backupMirrorDay = '';
  let toastTimer = null;
  const state = {
    tab: 'today',
    month: '',
    txFilter: 'all',
    entry: null,
    importSession: null,
    backupSession: null,
    installPrompt: null
  };

  /* ------------------------------------------------------------------ *
   * 本地存储
   * ------------------------------------------------------------------ */

  function readStored(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function loadData() {
    const primary = readStored(C.STORAGE_KEY);
    if (primary) {
      try { return C.normalizeData(primary); } catch (e) { /* 尝试安全备份 */ }
    }
    const backup = readStored(C.BACKUP_KEY);
    if (backup) {
      try {
        const restored = C.normalizeData(backup);
        restored.settings.onboarded = true;
        return restored;
      } catch (e) { /* 忽略损坏的备份 */ }
    }
    return C.createEmptyData();
  }

  function persist() {
    let serialized;
    try {
      serialized = JSON.stringify(data);
      localStorage.setItem(C.STORAGE_KEY, serialized);
    } catch (e) {
      showToast('保存失败：手机存储空间可能不足，请先导出备份。', 'error');
      return false;
    }
    try {
      const day = C.localDateStr();
      if (backupMirrorDay !== day) {
        localStorage.setItem(C.BACKUP_KEY, serialized);
        backupMirrorDay = day;
      }
    } catch (e) { /* 镜像备份失败不影响主数据 */ }
    return true;
  }

  /* ------------------------------------------------------------------ *
   * 小工具
   * ------------------------------------------------------------------ */

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) { return ESC_MAP[ch]; });
  }

  function currentMonthKey() {
    return C.monthKeyOf(C.localDateStr());
  }

  function setBudgetHistory(month, cents) {
    const history = Array.isArray(data.settings.budgetHistory) ? data.settings.budgetHistory.slice() : [];
    const next = history.filter(function (item) { return item && item.month !== month; });
    next.push({ month: month, cents: Math.max(0, Math.round(cents || 0)) });
    next.sort(function (a, b) { return a.month < b.month ? -1 : 1; });
    data.settings.budgetHistory = next.slice(-240);
  }

  function ensureVaultState() {
    if (data.settings.monthlyFreeBudgetCents == null) return false;
    let changed = false;
    const current = currentMonthKey();
    if (!C.isValidMonthKey(data.settings.vaultStartMonth)) {
      data.settings.vaultStartMonth = current;
      changed = true;
    }
    if (!Array.isArray(data.settings.budgetHistory) || !data.settings.budgetHistory.length) {
      setBudgetHistory(current, data.settings.monthlyFreeBudgetCents);
      changed = true;
    }
    return changed;
  }

  function greetWord() {
    const h = new Date().getHours();
    if (h < 5) return '夜深了';
    if (h < 11) return '早上好';
    if (h < 14) return '中午好';
    if (h < 18) return '下午好';
    return '晚上好';
  }

  function formatStamp(ts) {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return '';
    const d = new Date(n);
    return d.getFullYear() + '-' + C.pad2(d.getMonth() + 1) + '-' + C.pad2(d.getDate()) + ' ' + C.pad2(d.getHours()) + ':' + C.pad2(d.getMinutes());
  }

  function centsToInput(cents) {
    return (cents / 100).toFixed(2).replace(/\.?0+$/, '');
  }

  function isStandalone() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
  }

  function showToast(message, type) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = message;
    el.className = 'toast show' + (type === 'error' ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = 'toast'; }, 2800);
  }

  function closeDialog(selector) {
    const dlg = typeof selector === 'string' ? $(selector) : selector;
    if (dlg && dlg.open) dlg.close();
  }

  function openDialog(selector) {
    const dlg = typeof selector === 'string' ? $(selector) : selector;
    if (dlg && !dlg.open) dlg.showModal();
  }

  function triggerDownload(filename, blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  function emptyHTML(title, sub, whale) {
    return '<div class="card empty"><div class="empty-whale">' + (whale || '🐳') + '</div><p>' + esc(title) + '</p><span>' + esc(sub) + '</span></div>';
  }

  function txRowHTML(tx) {
    const cat = C.getCategory(tx.categoryId);
    const bucket = cat.bucket;
    const ch = C.getChannel(tx.channel);
    const title = tx.note ? tx.note : cat.name;
    const meta = [];
    if (tx.note) meta.push(cat.name);
    meta.push(ch.name);
    if (tx.time) meta.push(tx.time);
    const large = bucket === 'necessary' && tx.amountCents >= C.LARGE_THRESHOLD_CENTS;
    const tag = bucket === 'transfer' ? '<span class="tag transfer">不计</span>' : (large ? '<span class="tag large">大额</span>' : '');
    return '<button type="button" class="tx-row" data-action="edit-tx" data-id="' + esc(tx.id) + '">' +
      '<span class="tx-emoji" style="background:' + cat.color + '1f">' + cat.emoji + '</span>' +
      '<span class="tx-main"><span class="tx-title">' + esc(title) + '</span>' +
      '<span class="tx-meta"><span class="tx-meta-text">' + esc(meta.join(' · ')) + '</span>' + tag + '</span></span>' +
      '<span class="tx-amount ' + bucket + '">' + C.formatMoney(tx.amountCents) + '</span>' +
      '</button>';
  }

  function monthSwitchHTML() {
    const cur = currentMonthKey();
    const canNext = state.month < cur;
    return '<div class="month-switch">' +
      '<button type="button" class="icon-btn" data-action="prev-month" aria-label="上个月">‹</button>' +
      '<div class="month-label">' + C.monthLabel(state.month) + (state.month === cur ? '<span class="current-badge">本月</span>' : '') + '</div>' +
      '<button type="button" class="icon-btn" data-action="next-month" aria-label="下个月"' + (canNext ? '' : ' disabled') + '>›</button>' +
      '</div>';
  }

  function budgetProgressHTML(s) {
    if (s.budgetCents == null) return '';
    const pct = Math.max(0, Math.min(100, Math.round((s.progress || 0) * 100)));
    let remain;
    if (s.remainingCents > 0) remain = '还剩 ' + C.formatMoney(s.remainingCents);
    else if (s.remainingCents === 0) remain = '额度刚好用完';
    else remain = '已超出 ' + C.formatMoney(s.overCents);
    let extra = '';
    if (s.isCurrentMonth && s.dailyAllowanceCents != null) extra = '接下来每天约 ' + C.formatMoney(s.dailyAllowanceCents);
    else if (s.isCurrentMonth && s.remainingCents != null && s.remainingCents <= 0) extra = '按自己的节奏来';
    return '<div class="progress" aria-hidden="true"><i style="width:' + pct + '%"></i></div>' +
      '<div class="budget-foot"><span>' + remain + '</span>' + (extra ? '<span>' + extra + '</span>' : '') + '</div>';
  }

  function setView(html) {
    const view = $('#view');
    if (view) view.innerHTML = html;
  }

  /* ------------------------------------------------------------------ *
   * 渲染 · 今天
   * ------------------------------------------------------------------ */

  function renderToday() {
    const today = C.localDateStr();
    const month = C.monthKeyOf(today);
    const s = C.summarize(data.transactions, month, data.settings, today);
    const habit = C.computeHabit(data.transactions, today);
    const vault = C.vaultSummary(data, today);
    const todayTx = C.sortTransactions(data.transactions.filter(function (tx) {
      return tx.date === today && C.bucketOf(tx) !== 'transfer';
    }));
    const todayFree = todayTx.reduce(function (sum, tx) { return sum + (C.bucketOf(tx) === 'necessary' ? 0 : tx.amountCents); }, 0);
    const todayNec = todayTx.reduce(function (sum, tx) { return sum + (C.bucketOf(tx) === 'necessary' ? tx.amountCents : 0); }, 0);
    const hasBudget = s.budgetCents != null;

    const todayParts = [];
    if (todayTx.length) {
      todayParts.push('今天已记 ' + todayTx.length + ' 笔');
      if (todayFree > 0) todayParts.push('自在 ' + C.formatMoney(todayFree));
      if (todayNec > 0) todayParts.push('必要 ' + C.formatMoney(todayNec));
    }
    const todayLine = todayTx.length ? todayParts.join(' · ') : '想到就记一笔，10 秒就好；忘了也可以补。';

    const dots = habit.last7.map(function (d) {
      return '<div class="day-dot' + (d.recorded ? ' done' : '') + (d.isToday ? ' today' : '') + '">' +
        '<span class="dot-mark">' + (d.recorded ? '✓' : '·') + '</span>' +
        '<small>' + d.weekday.replace('周', '') + '</small></div>';
    }).join('');

    const quickChips = QUICK_ADD.map(function (id) {
      const cat = C.getCategory(id);
      return '<button type="button" class="quick-chip" data-action="quick-add" data-category="' + cat.id + '" data-date="today">' +
        '<span>' + cat.emoji + '</span>' + esc(cat.name) + '</button>';
    }).join('') + '<button type="button" class="quick-chip more" data-action="add"><span>＋</span>其他</button>';

    const todayList = todayTx.length
      ? '<div class="card tx-list">' + todayTx.map(txRowHTML).join('') + '</div>'
      : emptyHTML('今天还没有记录', '不急着补，想起来再记也一样。');

    return '' +
      '<div class="page-head">' +
        '<div><p class="eyebrow">' + C.formatDateCN(today) + ' · ' + C.weekdayCN(today) + '</p><h1>' + greetWord() + '，福程</h1></div>' +
        '<span class="privacy-pill" title="所有记录只存在这台手机的浏览器里">🔒 只存本机</span>' +
      '</div>' +

      '<section class="card budget-card state-' + s.budgetState + '">' +
        '<div class="card-top">' +
          '<div><p class="card-kicker">本月自在消费（日常 + 心愿）</p>' +
          '<div class="money-big">' + C.formatMoney(s.freeCents) + (hasBudget ? '<span class="money-of"> / ' + C.formatMoney(s.budgetCents) + '</span>' : '') + '</div></div>' +
          '<button type="button" class="link-btn" data-action="edit-budget">' + (hasBudget ? '改额度' : '设个额度') + '</button>' +
        '</div>' +
        (hasBudget ? budgetProgressHTML(s) : '<p class="muted" style="margin:10px 0 0">设一个让自己舒服的数，只算日常和心愿。必要大额不进这里。</p>') +
        '<div class="mini-breakdown">' +
          '<span><i class="dot daily"></i>日常 ' + C.formatMoney(s.dailyCents) + '</span>' +
          '<span><i class="dot wish"></i>心愿 ' + C.formatMoney(s.wishCents) + '</span>' +
          '<span><i class="dot necessary"></i>必要 ' + C.formatMoney(s.necessaryCents) + '（单列）</span>' +
        '</div>' +
        (vault.balanceCents !== 0
          ? '<p class="tiny vault-inline">🐳 金库 ' + C.formatMoney(vault.balanceCents) + (vault.balanceCents > 0 ? ' · 在「我的」里可取用' : '（补记账单后会回到真实值）') + '</p>'
          : '') +
      '</section>' +

      '<section class="card checkin-card">' +
        '<div class="checkin-top">' +
          '<div><h2>' + (habit.hasToday ? '今天记好了' : '今天还没记') + '</h2><p>' + todayLine + '</p></div>' +
          '<div class="habit-count"><strong>' + habit.recordedThisMonth + '</strong><span>本月已记</span></div>' +
        '</div>' +
        '<div class="week-dots" aria-label="最近七天记账情况">' + dots + '</div>' +
        (!habit.hasToday
          ? '<div class="checkin-actions">' +
              '<button type="button" class="btn primary soft" data-action="quick-add" data-category="food" data-date="today">记今天一笔</button>' +
              '<button type="button" class="btn ghost" data-action="quick-add" data-category="food" data-date="yesterday">补记昨天</button>' +
            '</div>'
          : '') +
        '<p class="tiny">这个月已经记了 ' + habit.recordedThisMonth + ' 天。断一天没关系，回来接着记就好。</p>' +
      '</section>' +

      '<section class="quick-add">' +
        '<div class="section-head"><h2>快速记一笔</h2><span class="tiny">点一下，填金额就好</span></div>' +
        '<div class="quick-chips">' + quickChips + '</div>' +
      '</section>' +

      '<div class="section-head"><h2>今天的记录</h2>' + (todayTx.length ? '<span class="tiny">' + todayTx.length + ' 笔</span>' : '') + '</div>' +
      todayList;
  }

  /* ------------------------------------------------------------------ *
   * 渲染 · 月度
   * ------------------------------------------------------------------ */

  function catRowHTML(cat) {
    const pct = Math.round((cat.share || 0) * 100);
    return '<div class="cat-row">' +
      '<div class="cat-icon" style="background:' + cat.color + '1f">' + cat.emoji + '</div>' +
      '<div class="cat-main">' +
        '<div class="cat-line"><span class="cat-name">' + esc(cat.name) + '</span><span class="cat-amount">' + C.formatMoney(cat.cents) + '</span></div>' +
        '<div class="mini-bar"><i style="width:' + Math.max(3, pct) + '%;background:' + cat.color + '"></i></div>' +
        '<div class="cat-sub"><span>' + cat.count + ' 笔</span><span>' + pct + '%</span></div>' +
      '</div>' +
      '</div>';
  }

  function renderMonthly() {
    const today = C.localDateStr();
    const s = C.summarize(data.transactions, state.month, data.settings, today);
    const habit = C.computeHabit(data.transactions, today);
    const vault = C.vaultSummary(data, today);
    const hasBudget = s.budgetCents != null;
    let vaultNote = '';
    if (s.isCurrentMonth) {
      const leftover = s.budgetCents != null ? Math.max(0, s.budgetCents - s.freeCents) : 0;
      if (s.overCents > 0 && vault.balanceCents > 0) {
        vaultNote = '<p class="tiny vault-inline">本月超出了 ' + C.formatMoney(s.overCents) + '；金库里还有 ' + C.formatMoney(vault.balanceCents) + '，可以在「我的」里手动取用。</p>';
      } else if (leftover > 0) {
        vaultNote = '<p class="tiny vault-inline">按现在看，本月能结余 ' + C.formatMoney(leftover) + '；下个月会自动存进金库。</p>';
      } else if (vault.balanceCents !== 0) {
        vaultNote = '<p class="tiny vault-inline">🐳 金库余额 ' + C.formatMoney(vault.balanceCents) + '</p>';
      }
    } else {
      const monthVault = vault.months.find(function (m) { return m.month === state.month; });
      if (monthVault) {
        vaultNote = '<p class="tiny vault-inline">这个月的结余 ' + C.formatMoney(monthVault.leftoverCents) + ' 已自动存进金库。</p>';
      } else if (vault.balanceCents !== 0) {
        vaultNote = '<p class="tiny vault-inline">🐳 金库余额 ' + C.formatMoney(vault.balanceCents) + '</p>';
      }
    }

    let html = '' +
      '<div class="page-head"><div><p class="eyebrow">月度汇总</p><h1>钱花得明明白白</h1></div></div>' +
      monthSwitchHTML() +
      '<section class="card summary-hero state-' + s.budgetState + '">' +
        '<div class="card-top">' +
          '<div><p class="card-kicker">自在消费（日常 + 心愿）</p>' +
          '<div class="money-big">' + C.formatMoney(s.freeCents) + (hasBudget ? '<span class="money-of"> / ' + C.formatMoney(s.budgetCents) + '</span>' : '') + '</div></div>' +
          '<button type="button" class="link-btn" data-action="edit-budget">' + (hasBudget ? '改额度' : '设额度') + '</button>' +
        '</div>' +
        (hasBudget ? budgetProgressHTML(s) : '<p class="muted" style="margin:10px 0 0">还没有设自在额度。可以先只记录，想设的时候再设。</p>') +
        '<div class="summary-grid">' +
          '<div><span>日常</span><strong>' + C.formatMoney(s.dailyCents) + '</strong></div>' +
          '<div><span>心愿</span><strong>' + C.formatMoney(s.wishCents) + '</strong></div>' +
          '<div class="necessary"><span>必要（单列）</span><strong>' + C.formatMoney(s.necessaryCents) + '</strong></div>' +
        '</div>' +
        '<div class="total-line"><span>本月总支出</span><span>' + C.formatMoney(s.totalCents) + '</span></div>' +
        '<p class="tiny">必要开支（房租、学费、看病、给家里）单列，不参与上面的自在额度。</p>' +
        (s.transferCount > 0 ? '<p class="tiny">另有内部转账 ' + s.transferCount + ' 笔，共 ' + C.formatMoney(s.transferCents) + '，不计入支出。</p>' : '') +
        vaultNote +
      '</section>';

    if (s.count === 0) {
      const onlyTransfer = s.transferCount > 0;
      html += emptyHTML(
        onlyTransfer ? '这个月只有内部转账' : (s.isCurrentMonth ? '这个月还没有记录' : '这个月没有记录'),
        onlyTransfer
          ? '饭卡、钱包充值等内部转账不计入支出，所以本月支出是 ¥0。'
          : (s.isCurrentMonth ? '记下第一笔，月底就能看到钱花在哪了。' : '换个月份看看，或者继续记这个月。')
      );
      if (s.isCurrentMonth) html += '<button type="button" class="btn primary block" data-action="add">记下第一笔</button>';
      return html;
    }

    if (s.freeCategories.length) {
      html += '<section class="card">' +
        '<div class="card-heading"><div><p class="card-kicker">自在消费</p><h2>钱花在哪了</h2></div><span class="tiny">' + s.freeCategories.reduce(function (n, c) { return n + c.count; }, 0) + ' 笔</span></div>' +
        s.freeCategories.map(catRowHTML).join('') +
        '</section>';
    } else {
      html += '<section class="card"><div class="card-heading"><div><p class="card-kicker">自在消费</p><h2>钱花在哪了</h2></div></div><p class="muted" style="margin:0">这个月只有必要开支，没有自在消费记录。</p></section>';
    }

    if (s.necessaryList.length) {
      const topNecessary = s.necessaryList.slice(0, 6);
      const pills = s.necessaryCategories.map(function (c) {
        return '<span class="cat-pill">' + c.emoji + ' ' + esc(c.name) + ' <b>' + C.formatMoney(c.cents) + '</b></span>';
      }).join('');
      html += '<section class="card necessary-card">' +
        '<div class="card-heading"><div><p class="card-kicker">已单列</p><h2>必要开支</h2></div><strong class="cat-amount">' + C.formatMoney(s.necessaryCents) + '</strong></div>' +
        '<p class="necc-note">这些是必要开支，不用背“乱花钱”的锅。账本只帮你把大额看清楚。</p>' +
        '<div class="pill-wrap">' + pills + '</div>' +
        '<div class="tx-list" style="padding:0">' + topNecessary.map(txRowHTML).join('') + '</div>' +
        (s.necessaryList.length > topNecessary.length
          ? '<button type="button" class="link-btn" data-action="open-necessary" style="margin-top:6px">看全部 ' + s.necessaryList.length + ' 笔必要开支 →</button>'
          : '') +
        '</section>';
    }

    if (s.platformRows.length) {
      const platformRows = s.platformRows.map(function (p) {
        return '<div class="platform-row">' +
          '<span class="platform-icon" style="background:' + p.color + '1f">' + p.emoji + '</span>' +
          '<span class="platform-name">' + esc(p.name) + '</span>' +
          '<span class="platform-count">' + p.count + ' 笔</span>' +
          '<span class="platform-amount">' + C.formatMoney(p.cents) + '</span>' +
          '</div>';
      }).join('');
      html += '<section class="card platform-card">' +
        '<div class="card-heading"><div><p class="card-kicker">购物平台</p><h2>在哪些平台买得多</h2></div><span class="tiny">从商户名识别</span></div>' +
        '<div class="platform-list">' + platformRows + '</div>' +
        '<p class="tiny">平台只是标签，不是分类；拼多多、抖音、京东的订单不用单独导入，也不用截图。</p>' +
        '</section>';
    }

    const channelStack = s.totalCents > 0 ? s.channelRows.map(function (c) {
      const pct = (c.cents / s.totalCents) * 100;
      return '<i style="width:' + pct.toFixed(2) + '%;background:' + c.color + '"></i>';
    }).join('') : '';
    const channelList = s.channelRows.map(function (c) {
      return '<div class="channel-item"><i class="c-dot" style="background:' + c.color + '"></i><span class="c-name">' + esc(c.name) + '</span><span class="c-amount">' + C.formatMoney(c.cents) + '</span></div>';
    }).join('');

    const maxFree = s.days.reduce(function (m, d) { return Math.max(m, d.freeCents); }, 0);
    const chartBars = s.days.map(function (d) {
      const pct = maxFree > 0 && d.freeCents > 0 ? Math.max(6, Math.round((d.freeCents / maxFree) * 100)) : 2;
      const title = d.day + '日 · 自在 ' + C.formatMoney(d.freeCents) + (d.necessaryCents > 0 ? ' · 必要 ' + C.formatMoney(d.necessaryCents) : '');
      return '<div class="day-bar-wrap' + (d.freeCents > 0 ? ' has' : '') + (d.date === today ? ' today' : '') + '" title="' + esc(title) + '"><i style="height:' + pct + '%"></i></div>';
    }).join('');

    html += '<section class="card">' +
      '<div class="card-heading"><div><p class="card-kicker">支付渠道</p><h2>不管用哪个 App</h2></div></div>' +
      '<div class="channel-stack" aria-hidden="true">' + channelStack + '</div>' +
      '<div class="channel-list">' + channelList + '</div>' +
      '<div class="divider"></div>' +
      '<div class="card-heading"><div><p class="card-kicker">每日自在消费</p><h2>这个月的节奏</h2></div><span class="tiny">不含必要开支</span></div>' +
      '<div class="day-chart" role="img" aria-label="每日自在消费柱状图">' + chartBars + '</div>' +
      '<div class="chart-axis"><span>1日</span><span>' + Math.ceil(s.daysInMonth / 2) + '日</span><span>' + s.daysInMonth + '日</span></div>' +
      '</section>';

    const topFree = s.freeCategories[0] || null;
    const dailyPct = s.freeCents > 0 ? Math.round((s.dailyCents / s.freeCents) * 100) : 0;
    const wishPct = s.freeCents > 0 ? Math.round((s.wishCents / s.freeCents) * 100) : 0;
    let reflection = '';
    let warm = false;
    if (s.budgetCents == null) {
      reflection = '还没有设自在额度。可以先只记录，等心里有数了，再设一个让自己舒服的数。';
    } else if (s.budgetState === 'over') {
      warm = true;
      reflection = s.isCurrentMonth
        ? '自在额度比预想多用了 ' + C.formatMoney(s.overCents) + '。先看看是哪一档花得比预期多，再决定接下来怎么安排；不需要责怪自己。'
        : '这个月自在额度比预想多用了 ' + C.formatMoney(s.overCents) + '。可以看看是哪一档多了一些，下次调整就好。';
    } else if (s.isCurrentMonth) {
      reflection = s.dailyAllowanceCents != null
        ? '按现在的节奏，接下来 ' + s.daysRemaining + ' 天每天大约还能自在花 ' + C.formatMoney(s.dailyAllowanceCents) + '。'
        : '这个月的自在额度已经安排好了，接下来按自己的节奏来。';
    } else {
      reflection = s.budgetState === 'near' ? '这个月的自在消费接近额度，但还在范围内。' : '这个月的自在消费在额度内。';
    }
    const largeNecessarySum = s.largeNecessary.reduce(function (sum, tx) { return sum + tx.amountCents; }, 0);

    html += '<section class="card">' +
      '<div class="card-heading"><div><p class="card-kicker">这个月的小结</p><h2>看见就好，不用自责</h2></div></div>' +
      '<ul class="insight-list">' +
        (topFree ? '<li><span>花得最多</span><strong>' + topFree.emoji + ' ' + esc(topFree.name) + ' · ' + C.formatMoney(topFree.cents) + '（' + topFree.count + ' 笔）</strong></li>' : '') +
        '<li><span>记账习惯</span><strong>记了 ' + s.daysRecorded + ' 天 · 连续 ' + habit.streak + ' 天</strong></li>' +
        '<li><span>自在消费结构</span><strong>日常 ' + dailyPct + '% · 心愿 ' + wishPct + '%</strong></li>' +
        (s.largeNecessary.length ? '<li><span>大额必要</span><strong>' + s.largeNecessary.length + ' 笔 · 共 ' + C.formatMoney(largeNecessarySum) + '（单列）</strong></li>' : '') +
      '</ul>' +
      '<p class="reflection-note' + (warm ? ' warm' : '') + '">' + reflection + '</p>' +
      '</section>';

    return html;
  }

  /* ------------------------------------------------------------------ *
   * 渲染 · 明细
   * ------------------------------------------------------------------ */

  function bucketLabel(bucket) {
    return C.BUCKETS[bucket] ? C.BUCKETS[bucket].name : '全部';
  }

  function renderTransactions() {
    const today = C.localDateStr();
    const s = C.summarize(data.transactions, state.month, data.settings, today);
    const validFilters = ['all', 'daily', 'wish', 'necessary', 'transfer'];
    if (validFilters.indexOf(state.txFilter) === -1) state.txFilter = 'all';
    const list = C.filterTransactions(data.transactions, { month: state.month, bucket: state.txFilter });
    const filterDefs = [
      { id: 'all', name: '全部', count: s.count },
      { id: 'daily', name: '日常', count: s.transactions.filter(function (t) { return C.bucketOf(t) === 'daily'; }).length },
      { id: 'wish', name: '心愿', count: s.transactions.filter(function (t) { return C.bucketOf(t) === 'wish'; }).length },
      { id: 'necessary', name: '必要', count: s.transactions.filter(function (t) { return C.bucketOf(t) === 'necessary'; }).length }
    ];
    if (s.transferCount > 0 || state.txFilter === 'transfer') {
      filterDefs.push({ id: 'transfer', name: '不计', count: s.transferCount });
    }
    const filters = filterDefs.map(function (f) {
      return '<button type="button" class="filter-chip' + (state.txFilter === f.id ? ' active' : '') + '" data-action="filter-tx" data-bucket="' + f.id + '">' + f.name + ' ' + f.count + '</button>';
    }).join('');

    let html = '<div class="page-head"><div><p class="eyebrow">每一笔都算数</p><h1>明细</h1></div></div>' + monthSwitchHTML();
    html += '<div class="filter-row" aria-label="筛选类型">' + filters + '</div>';
    html += '<div class="list-summary"><span>本月 ' + s.count + ' 笔支出</span><span>自在 ' + C.formatMoney(s.freeCents) + '</span><span>必要 ' + C.formatMoney(s.necessaryCents) + '</span>' +
      (s.transferCount > 0 ? '<span>内部转账 ' + s.transferCount + ' 笔（不计）</span>' : '') + '</div>';

    if (!list.length) {
      html += emptyHTML(
        state.txFilter === 'all' ? (s.transferCount > 0 ? '这个月还没有支出记录' : '这个月还没有记录') : '还没有「' + bucketLabel(state.txFilter) + '」记录',
        state.txFilter === 'all' ? (s.transferCount > 0 ? '点上面的「不计」可以看到内部转账，它们不计入支出。' : '换个月份看看，或者记下第一笔。') : '换个筛选看看，或者记一笔。'
      );
      return html;
    }

    const groups = [];
    let current = null;
    for (const tx of list) {
      if (!current || current.date !== tx.date) {
        current = { date: tx.date, items: [] };
        groups.push(current);
      }
      current.items.push(tx);
    }
    for (const group of groups) {
      const day = s.days[Number(group.date.slice(8, 10)) - 1] || { freeCents: 0, necessaryCents: 0 };
      const dayParts = [];
      if (state.txFilter === 'transfer') {
        const transferCents = group.items.reduce(function (sum, tx) { return sum + tx.amountCents; }, 0);
        dayParts.push('内部转账 ' + C.formatMoney(transferCents) + '（不计）');
      } else {
        if (day.freeCents > 0) dayParts.push('自在 ' + C.formatMoney(day.freeCents));
        if (day.necessaryCents > 0) dayParts.push('必要 ' + C.formatMoney(day.necessaryCents));
      }
      html += '<div class="date-group">' +
        '<div class="date-head"><span>' + C.formatDateCN(group.date) + ' · ' + C.weekdayCN(group.date) + '</span><span class="date-total">' + dayParts.join(' · ') + '</span></div>' +
        '<div class="card tx-list">' + group.items.map(txRowHTML).join('') + '</div>' +
        '</div>';
    }
    return html;
  }

  /* ------------------------------------------------------------------ *
   * 渲染 · 我的
   * ------------------------------------------------------------------ */

  function installCardHTML() {
    if (isStandalone()) {
      return '<section class="card">' +
        '<div class="card-heading"><div><p class="card-kicker">已安装</p><h2>已经在小鲸账本里啦</h2></div></div>' +
        '<p class="install-step" style="margin-bottom:0">离线也能用。数据仍然只存在这台手机上。</p>' +
        '</section>';
    }
    if (state.installPrompt) {
      return '<section class="card">' +
        '<div class="card-heading"><div><p class="card-kicker">安装到桌面</p><h2>像 App 一样打开</h2></div></div>' +
        '<p class="install-step">安装后可以从桌面直接打开，没网也能记。数据依然只在本机。</p>' +
        '<button type="button" class="btn soft block" data-action="install">安装到桌面</button>' +
        '</section>';
    }
    if (!window.isSecureContext) {
      return '<section class="card">' +
        '<div class="card-heading"><div><p class="card-kicker">安装到桌面</p><h2>还需要 HTTPS</h2></div></div>' +
        '<p class="install-step" style="margin-bottom:0">当前地址不是 HTTPS，浏览器不会提供安装。把这个应用放到 HTTPS 静态网站后，用 Chrome 打开一次就能安装。</p>' +
        '</section>';
    }
    return '<section class="card">' +
      '<div class="card-heading"><div><p class="card-kicker">安装到桌面</p><h2>用 Chrome 安装</h2></div></div>' +
      '<p class="install-step" style="margin-bottom:0">点 Chrome 右上角 ⋮，选「安装应用」或「添加到主屏幕」。安装后可以从桌面打开，离线也能用。</p>' +
      '</section>';
  }

  function renderMine() {
    const habit = C.computeHabit(data.transactions);
    const budget = data.settings.monthlyFreeBudgetCents;
    const vault = C.vaultSummary(data, C.localDateStr());
    const lastBackupText = data.settings.lastBackupAt
      ? '上次导出：' + formatStamp(data.settings.lastBackupAt) + '；建议每月一次'
      : '还没导出过，建议现在就备份一次';

    return '' +
      '<div class="page-head"><div><p class="eyebrow">数据与设置</p><h1>我的</h1></div></div>' +

      '<section class="card privacy-card">' +
        '<div class="privacy-head">' +
          '<div class="lock-badge">🔒</div>' +
          '<div><h2>你的账，只在这台手机上</h2><p>没有账号、没有云同步、没有广告。</p></div>' +
        '</div>' +
        '<ul class="privacy-list">' +
          '<li>不申请短信、通讯录、定位等敏感权限</li>' +
          '<li>应用代码里没有上传或统计请求</li>' +
          '<li>导入的账单文件只在本机解析，不会上传</li>' +
          '<li>清除浏览器数据会清掉记录，记得偶尔导出备份</li>' +
        '</ul>' +
      '</section>' +

      '<section class="card">' +
        '<div class="row-between">' +
          '<div><p class="card-kicker">自在额度</p><h2 style="margin:0 0 4px;font-size:20px">' + (budget ? C.formatMoney(budget) + ' / 月' : '还没设') + '</h2><p class="tiny" style="margin:0">只算日常 + 心愿；必要大额不占额度。</p></div>' +
          '<button type="button" class="btn soft" data-action="edit-budget">' + (budget ? '修改' : '设置') + '</button>' +
        '</div>' +
      '</section>' +

      '<section class="card vault-card">' +
        '<div class="vault-head">' +
          '<div>' +
            '<p class="card-kicker">小鲸金库</p>' +
            '<h2 class="vault-amount' + (vault.balanceCents < 0 ? ' negative' : '') + '">' + C.formatMoney(vault.balanceCents) + '</h2>' +
            '<p class="tiny" style="margin:4px 0 0">' + (budget
              ? '每月没花完的自在额度会自动攒进来；心愿 / 大额时手动取用。'
              : '设好自在额度后，每月没花完的部分会自动攒进来。') + '</p>' +
          '</div>' +
          '<button type="button" class="btn soft vault-btn" data-action="vault-withdraw-open"' + (vault.balanceCents <= 0 ? ' disabled' : '') + '>取用</button>' +
        '</div>' +
        (vault.balanceCents < 0
          ? '<p class="vault-warning">补记了之前月份的支出后，金库暂时不够覆盖已经取用的部分；把差额补回来就好。</p>'
          : '') +
        vaultHistoryHTML(vault) +
        '<p class="tiny">金库里的钱不算支出、也不占当月额度；取用只是把钱拿出来，消费本身记得正常记一笔。</p>' +
      '</section>' +

      '<section class="card">' +
        '<div class="card-heading"><div><p class="card-kicker">数据管理</p><h2>导入、备份与导出</h2></div></div>' +
        '<div class="menu-list">' +
          '<button type="button" class="menu-row" data-action="import-open"><span class="menu-icon">📥</span><span class="menu-text"><strong>导入支付宝 / 微信账单</strong><small>在本机解析，自动查重，可逐笔改分类</small></span><span class="chev">›</span></button>' +
          '<button type="button" class="menu-row" data-action="restore-pick"><span class="menu-icon">🧩</span><span class="menu-text"><strong>恢复 / 合并备份</strong><small>选择之前导出的 JSON 备份文件</small></span><span class="chev">›</span></button>' +
          '<button type="button" class="menu-row" data-action="export-backup"><span class="menu-icon">💾</span><span class="menu-text"><strong>导出备份（JSON）</strong><small>' + esc(lastBackupText) + '</small></span><span class="chev">›</span></button>' +
          '<button type="button" class="menu-row" data-action="export-csv"><span class="menu-icon">📄</span><span class="menu-text"><strong>导出本月明细（CSV）</strong><small>可以用 Excel / WPS 打开</small></span><span class="chev">›</span></button>' +
        '</div>' +
        '<input type="file" id="backupFile" accept=".json,application/json" hidden>' +
      '</section>' +

      '<section class="card">' +
        '<div class="card-heading"><div><p class="card-kicker">记账习惯</p><h2>' + (habit.streak > 0 ? '连续 ' + habit.streak + ' 天' : '慢慢来，记下就好') + '</h2></div></div>' +
        '<div class="stat-row">' +
          '<div><strong>' + habit.totalCount + '</strong><span>累计笔数</span></div>' +
          '<div><strong>' + habit.totalDays + '</strong><span>记过的天数</span></div>' +
          '<div><strong>' + habit.recordedThisMonth + '</strong><span>本月已记</span></div>' +
        '</div>' +
      '</section>' +

      installCardHTML() +

      '<section class="card danger-card">' +
        '<button type="button" class="link-btn danger" data-action="reset-all">清空所有数据</button>' +
        '<p class="tiny" style="margin-top:2px">会删掉这台手机里的所有记录和设置，不能撤销。</p>' +
      '</section>' +
      '<p class="footer-note">小鲸账本 v' + C.APP_VERSION + ' · 只属于你的账本 🐳</p>';
  }

  function render() {
    $$('.tab-btn').forEach(function (btn) {
      const active = btn.dataset.tab === state.tab;
      btn.classList.toggle('active', active);
      if (active) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    let html = '';
    if (state.tab === 'today') html = renderToday();
    else if (state.tab === 'monthly') html = renderMonthly();
    else if (state.tab === 'transactions') html = renderTransactions();
    else html = renderMine();
    setView(html);
  }

  function switchTab(tab) {
    if (['today', 'monthly', 'transactions', 'mine'].indexOf(tab) === -1) return;
    state.tab = tab;
    render();
    window.scrollTo(0, 0);
  }

  /* ------------------------------------------------------------------ *
   * 记一笔
   * ------------------------------------------------------------------ */

  function renderEntryBuckets() {
    const entry = state.entry;
    const html = C.BUCKET_ORDER.map(function (id) {
      const b = C.BUCKETS[id];
      let sub = '计入自在';
      if (id === 'necessary') sub = '固定/大额';
      else if (id === 'transfer') sub = '不计支出';
      return '<button type="button" class="bucket-tab' + (entry.bucket === id ? ' active' : '') + '" data-action="pick-bucket" data-bucket="' + id + '" role="tab" aria-selected="' + (entry.bucket === id) + '">' +
        b.name + '<small>' + sub + '</small></button>';
    }).join('');
    const el = $('#entryBuckets');
    if (el) el.innerHTML = html;
  }

  function renderEntryCategories() {
    const entry = state.entry;
    const cats = C.CATEGORIES.filter(function (c) { return c.bucket === entry.bucket; });
    const html = cats.map(function (c) {
      return '<button type="button" class="chip ' + c.bucket + (entry.categoryId === c.id ? ' active' : '') + '" data-action="pick-category" data-category-id="' + c.id + '">' +
        c.emoji + ' ' + esc(c.name) + '</button>';
    }).join('');
    const el = $('#entryCategories');
    if (el) el.innerHTML = html;
  }

  function renderEntryChannels() {
    const entry = state.entry;
    const html = C.CHANNELS.map(function (c) {
      return '<button type="button" class="chip' + (entry.channel === c.id ? ' active' : '') + '" data-action="pick-channel" data-channel="' + c.id + '">' + esc(c.name) + '</button>';
    }).join('');
    const el = $('#entryChannels');
    if (el) el.innerHTML = html;
    const hint = $('#entryChannelHint');
    if (hint) hint.textContent = CHANNEL_HINTS[entry.channel] || '按结账时选的那个支付方式来记；背后的银行卡不用重复记。';
  }

  function updateEntryDateChips() {
    const today = C.localDateStr();
    const yesterday = C.shiftDate(today, -1);
    $$('#entryDialog [data-action="pick-entry-date"]').forEach(function (btn) {
      let active = false;
      if (state.entry) {
        if (btn.dataset.date === 'today') active = state.entry.date === today;
        else active = state.entry.date === yesterday;
      }
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  function updateEntryHints() {
    if (!state.entry) return;
    const amountEl = $('#entryAmount');
    const cents = C.parseAmountToCents(amountEl ? amountEl.value : '');
    const valid = cents != null && cents > 0;
    const bucket = state.entry.bucket;
    const amountHint = $('#entryAmountHint');
    const bucketHint = $('#entryBucketHint');
    if (bucket === 'transfer') {
      if (amountHint) amountHint.textContent = '';
      if (bucketHint) bucketHint.textContent = '充进饭卡 / 钱包的钱只是从左口袋挪到右口袋，不计支出；真正消费时再记日常或必要。';
    } else if (bucket === 'necessary') {
      const large = valid && cents >= C.LARGE_THRESHOLD_CENTS;
      if (amountHint) amountHint.textContent = large ? '≥ ' + C.formatMoney(C.LARGE_THRESHOLD_CENTS) + ' · 大额必要（单列）' : '';
      if (bucketHint) bucketHint.textContent = large
        ? '这笔是大额必要，会单独展示，不占你的自在额度。'
        : '只放固定、硬性、大额的开支；几块钱的按次小额花销放日常就好。';
    } else if (bucket === 'wish') {
      if (amountHint) amountHint.textContent = '';
      if (bucketHint) bucketHint.textContent = '心愿消费计入自在额度，也值得被看见。';
    } else {
      if (amountHint) amountHint.textContent = '';
      if (bucketHint) bucketHint.textContent = '日常消费计入自在额度。';
    }
  }

  function fillEntryDialog(entry) {
    $('#entryTitle').textContent = entry.id ? '改一笔' : '记一笔';
    $('#entryAmount').value = entry.amount;
    $('#entryNote').value = entry.note || '';
    $('#entryDate').value = entry.date;
    $('#entrySave').textContent = entry.id ? '保存修改' : '记好了';
    $('#entryDelete').hidden = !entry.id;
    renderEntryBuckets();
    renderEntryCategories();
    renderEntryChannels();
    updateEntryDateChips();
    updateEntryHints();
  }

  function openEntry(opts) {
    opts = opts || {};
    const today = C.localDateStr();
    let entry;
    if (opts.id) {
      const tx = data.transactions.find(function (t) { return t.id === opts.id; });
      if (!tx) {
        showToast('这笔记录找不到了，可能已经删掉。');
        render();
        return;
      }
      const cat = C.getCategory(tx.categoryId);
      entry = {
        id: tx.id,
        bucket: cat.bucket,
        categoryId: cat.id,
        channel: tx.channel,
        amount: centsToInput(tx.amountCents),
        date: tx.date,
        note: tx.note || ''
      };
    } else {
      const cat = opts.categoryId ? C.getCategory(opts.categoryId) : null;
      const bucket = cat ? cat.bucket : (opts.bucket && C.BUCKETS[opts.bucket] ? opts.bucket : 'daily');
      const categoryId = cat ? cat.id : (FALLBACK_CATEGORY[bucket] || 'food');
      let date = today;
      if (opts.date === 'yesterday') date = C.shiftDate(today, -1);
      else if (C.isValidDateStr(opts.date)) date = opts.date;
      entry = {
        id: null,
        bucket: bucket,
        categoryId: categoryId,
        channel: data.settings.lastChannel || 'wechat',
        amount: '',
        date: date,
        note: ''
      };
    }
    state.entry = entry;
    fillEntryDialog(entry);
    openDialog('#entryDialog');
    const dlg = $('#entryDialog');
    const body = dlg ? $('.sheet-body', dlg) : null;
    if (body) body.scrollTop = 0;
    if (!entry.id) {
      setTimeout(function () {
        const amountEl = $('#entryAmount');
        if (amountEl) {
          amountEl.focus();
          if (amountEl.select) amountEl.select();
        }
      }, 140);
    }
  }

  function saveEntry(event) {
    event.preventDefault();
    if (!state.entry) return;
    const amountEl = $('#entryAmount');
    const cents = C.parseAmountToCents(amountEl ? amountEl.value : '');
    if (cents == null || cents <= 0) {
      showToast('先填一个大于 0 的金额吧。');
      if (amountEl) amountEl.focus();
      return;
    }
    if (cents > 9999999999) {
      showToast('金额太大啦，确认一下是不是多按了 0。');
      return;
    }
    const dateEl = $('#entryDate');
    const date = dateEl ? dateEl.value : '';
    if (!C.isValidDateStr(date)) {
      showToast('日期好像不太对，再选一次吧。');
      return;
    }
    const noteEl = $('#entryNote');
    const note = (noteEl ? noteEl.value : '').trim().slice(0, 200);
    const cat = C.getCategory(state.entry.categoryId);
    const channel = C.CHANNEL_MAP[state.entry.channel] ? state.entry.channel : 'wechat';
    const now = Date.now();

    if (state.entry.id) {
      const tx = data.transactions.find(function (t) { return t.id === state.entry.id; });
      if (!tx) {
        closeDialog('#entryDialog');
        showToast('这笔记录找不到了。');
        render();
        return;
      }
      tx.amountCents = cents;
      tx.categoryId = cat.id;
      tx.date = date;
      tx.channel = channel;
      tx.note = note;
      tx.updatedAt = now;
      data.settings.lastChannel = channel;
      if (!persist()) {
        data = loadData();
        closeDialog('#entryDialog');
        render();
        return;
      }
      closeDialog('#entryDialog');
      afterEntrySaved(date, '改好了。');
      return;
    }

    const dup = data.transactions.find(function (t) {
      return t.date === date && t.amountCents === cents && t.categoryId === cat.id && t.channel === channel;
    });
    if (dup && !window.confirm('同一天已经有一笔相同金额、相同分类和支付方式的记录，还要再记一笔吗？')) return;

    const tx = C.sanitizeTransaction({
      amountCents: cents,
      categoryId: cat.id,
      date: date,
      channel: channel,
      note: note,
      source: 'manual',
      createdAt: now,
      updatedAt: now
    }, 'manual');
    if (!tx) {
      showToast('这笔记录保存不下来，检查一下金额和日期。');
      return;
    }
    data.transactions.push(tx);
    data.settings.lastChannel = channel;
    if (!persist()) {
      data = loadData();
      closeDialog('#entryDialog');
      render();
      return;
    }
    closeDialog('#entryDialog');
    afterEntrySaved(date, ENCOURAGE[Math.floor(Math.random() * ENCOURAGE.length)]);
  }

  function afterEntrySaved(date, message) {
    const savedMonth = C.monthKeyOf(date);
    const viewingMonth = state.tab === 'today' ? currentMonthKey() : state.month;
    if (savedMonth !== viewingMonth) {
      // 补记到别的月份时，直接带用户去那个月的明细，避免“记完像没记一样”
      state.month = savedMonth;
      state.tab = 'transactions';
      state.txFilter = 'all';
      render();
      window.scrollTo(0, 0);
      showToast('记在了 ' + C.monthLabel(savedMonth) + '，已经切到那个月的明细。');
      return;
    }
    render();
    showToast(message);
  }

  function deleteEntry() {
    if (!state.entry || !state.entry.id) return;
    if (!window.confirm('删掉这笔记录吗？')) return;
    data.transactions = data.transactions.filter(function (t) { return t.id !== state.entry.id; });
    if (!persist()) {
      data = loadData();
      closeDialog('#entryDialog');
      render();
      return;
    }
    closeDialog('#entryDialog');
    render();
    showToast('已经删掉了。');
  }

  /* ------------------------------------------------------------------ *
   * 自在额度与欢迎页
   * ------------------------------------------------------------------ */

  function openBudgetDialog() {
    const input = $('#budgetAmount');
    input.value = data.settings.monthlyFreeBudgetCents ? centsToInput(data.settings.monthlyFreeBudgetCents) : '';
    openDialog('#budgetDialog');
    setTimeout(function () {
      input.focus();
      if (input.select) input.select();
    }, 140);
  }

  function saveBudget(event) {
    event.preventDefault();
    const input = $('#budgetAmount');
    const raw = input.value.trim();
    if (raw === '') {
      showToast('填一个金额，或者点「先不设」。');
      input.focus();
      return;
    }
    const cents = C.parseAmountToCents(raw);
    if (cents == null || cents <= 0) {
      showToast('额度要是一个大于 0 的金额。');
      input.focus();
      return;
    }
    data.settings.monthlyFreeBudgetCents = cents;
    setBudgetHistory(currentMonthKey(), cents);
    if (!C.isValidMonthKey(data.settings.vaultStartMonth)) data.settings.vaultStartMonth = currentMonthKey();
    if (!persist()) return;
    closeDialog('#budgetDialog');
    render();
    showToast('自在额度已更新。');
  }

  function clearBudget() {
    data.settings.monthlyFreeBudgetCents = null;
    setBudgetHistory(currentMonthKey(), 0);
    if (!persist()) return;
    closeDialog('#budgetDialog');
    render();
    showToast('好，先不设额度，只记录就好。');
  }

  /* ------------------------------------------------------------------ *
   * 金库
   * ------------------------------------------------------------------ */

  function vaultHistoryHTML(vault) {
    const events = [];
    for (const month of vault.months) {
      events.push({
        date: C.shiftMonth(month.month, 1) + '-01',
        kind: 'in',
        amountCents: month.leftoverCents,
        title: C.monthLabel(month.month) + ' 结余',
        createdAt: 0
      });
    }
    for (const item of vault.withdrawals) {
      events.push({
        date: item.date,
        kind: 'out',
        amountCents: item.amountCents,
        title: item.note || '取用',
        createdAt: item.createdAt || 0
      });
    }
    if (!events.length) return '';
    events.sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
    const shown = events.slice(0, 6);
    const rows = shown.map(function (item) {
      return '<div class="vault-event">' +
        '<div class="vault-event-main"><span class="vault-event-title">' + esc(item.title) + '</span>' +
        '<span class="vault-event-date">' + esc(C.formatDateCN(item.date)) + '</span></div>' +
        '<span class="vault-event-amount ' + item.kind + '">' + (item.kind === 'in' ? '+' : '−') + C.formatMoney(item.amountCents) + '</span>' +
        '</div>';
    }).join('');
    const more = events.length > shown.length
      ? '<p class="tiny">还有 ' + (events.length - shown.length) + ' 条记录，已经计入上面的余额。</p>'
      : '';
    return '<div class="vault-history">' + rows + '</div>' + more;
  }

  function ensureVaultDialog() {
    if ($('#vaultDialog')) return;
    const dlg = document.createElement('dialog');
    dlg.id = 'vaultDialog';
    dlg.className = 'sheet small';
    dlg.setAttribute('aria-labelledby', 'vaultTitle');
    dlg.innerHTML = '' +
      '<form id="vaultForm" novalidate>' +
        '<div class="sheet-head">' +
          '<span class="head-spacer"></span>' +
          '<h2 id="vaultTitle">从金库取用</h2>' +
          '<button type="button" class="icon-btn" data-close-dialog aria-label="关闭">×</button>' +
        '</div>' +
        '<div class="sheet-body">' +
          '<p class="muted">金库里的钱是之前月份没花完的自在额度。取用后，记得按实际消费正常记一笔。</p>' +
          '<p class="vault-dialog-balance">金库余额 <strong id="vaultBalanceText">¥0</strong></p>' +
          '<div class="field">' +
            '<label class="field-label" for="vaultAmount">取用金额</label>' +
            '<div class="input-money"><span>¥</span><input id="vaultAmount" type="text" inputmode="decimal" autocomplete="off" placeholder="0" maxlength="10"></div>' +
          '</div>' +
          '<div class="field">' +
            '<label class="field-label" for="vaultNote">用途（可选）</label>' +
            '<input id="vaultNote" class="text-input" type="text" maxlength="80" autocomplete="off" placeholder="比如：换耳机、旅行">' +
          '</div>' +
          '<p id="vaultError" class="form-error" hidden></p>' +
        '</div>' +
        '<div class="sheet-actions">' +
          '<button type="button" class="btn ghost" data-close-dialog>先不取</button>' +
          '<button type="submit" class="btn primary">确认取用</button>' +
        '</div>' +
      '</form>';
    document.body.appendChild(dlg);
    dlg.addEventListener('click', function (event) {
      if (event.target === dlg) dlg.close();
    });
    const form = dlg.querySelector('#vaultForm');
    if (form) form.addEventListener('submit', submitVaultWithdraw);
  }

  function showVaultError(message) {
    const err = $('#vaultError');
    if (!err) return;
    err.textContent = message;
    err.hidden = !message;
  }

  function openVaultDialog() {
    ensureVaultDialog();
    const vault = C.vaultSummary(data, C.localDateStr());
    if (vault.balanceCents < 0) {
      showToast('金库暂时不够覆盖已经取用的钱；先补回来再取用吧。', 'error');
      return;
    }
    if (vault.balanceCents <= 0) {
      showToast('金库里还没有可以取用的结余。');
      return;
    }
    const balanceEl = $('#vaultBalanceText');
    if (balanceEl) balanceEl.textContent = C.formatMoney(vault.balanceCents);
    const amountEl = $('#vaultAmount');
    const noteEl = $('#vaultNote');
    if (amountEl) amountEl.value = '';
    if (noteEl) noteEl.value = '';
    showVaultError('');
    openDialog('#vaultDialog');
    setTimeout(function () {
      if (amountEl) {
        amountEl.focus();
        if (amountEl.select) amountEl.select();
      }
    }, 140);
  }

  function submitVaultWithdraw(event) {
    event.preventDefault();
    const amountEl = $('#vaultAmount');
    const cents = C.parseAmountToCents(amountEl ? amountEl.value : '');
    if (cents == null || cents <= 0) {
      showVaultError('先填一个大于 0 的金额。');
      if (amountEl) amountEl.focus();
      return;
    }
    const noteEl = $('#vaultNote');
    const note = (noteEl ? noteEl.value : '').trim().slice(0, 80);
    const result = C.withdrawFromVault(data, cents, { note: note, date: C.localDateStr() });
    if (!result.ok) {
      showVaultError(result.error || '这次取用没有成功。');
      return;
    }
    const previous = data;
    data = result.data;
    if (!persist()) {
      data = previous;
      closeDialog('#vaultDialog');
      render();
      return;
    }
    closeDialog('#vaultDialog');
    render();
    showToast('已从金库取用 ' + C.formatMoney(cents) + '，记得按实际消费记一笔。');
  }

  function openWelcome() {
    const input = $('#welcomeBudget');
    const err = $('#welcomeError');
    input.value = '';
    err.hidden = true;
    err.textContent = '';
    openDialog('#welcomeDialog');
  }

  function finishWelcome(budgetCents) {
    data.settings.monthlyFreeBudgetCents = budgetCents;
    if (budgetCents != null) {
      setBudgetHistory(currentMonthKey(), budgetCents);
      if (!C.isValidMonthKey(data.settings.vaultStartMonth)) data.settings.vaultStartMonth = currentMonthKey();
    }
    data.settings.onboarded = true;
    if (!persist()) {
      const err = $('#welcomeError');
      err.textContent = '保存失败：浏览器存储暂时不可用。请用 Chrome 正常模式打开后再试。';
      err.hidden = false;
      return;
    }
    closeDialog('#welcomeDialog');
    render();
    showToast('欢迎回来，慢慢来就好。');
  }

  function onWelcomeSubmit(event) {
    event.preventDefault();
    const input = $('#welcomeBudget');
    const err = $('#welcomeError');
    const raw = input.value.trim();
    if (raw === '') {
      finishWelcome(null);
      return;
    }
    const cents = C.parseAmountToCents(raw);
    if (cents == null || cents <= 0) {
      err.textContent = '填一个大于 0 的金额，或者点下面「先不设额度」。';
      err.hidden = false;
      input.focus();
      return;
    }
    err.hidden = true;
    finishWelcome(cents);
  }

  /* ------------------------------------------------------------------ *
   * 导入账单
   * ------------------------------------------------------------------ */

  function renderImportStep1(errorMessage) {
    const body = $('#importBody');
    if (!body) return;
    body.innerHTML = '' +
      (errorMessage ? '<div class="error-box">' + esc(errorMessage) + '</div>' : '') +
      '<div class="import-intro">' +
        '<p>文件只在这台手机上解析，不会上传。</p>' +
        '<ol class="import-steps">' +
          '<li>支付宝「账单」导出 CSV；微信「钱包 → 账单」导出 xlsx / CSV；银行 App 导出流水（常见的日期、金额、收支列或收入/支出两列都支持）。</li>' +
          '<li>回到这里选文件。收入、退款和已关闭的交易会自动跳过。</li>' +
          '<li><strong>同一笔钱只导一次：</strong>支付宝 / 微信账单通常已经包含绑卡消费，银行卡流水只补直接刷卡 / 转账的交易。若两边都导，同一天、同金额会标成「疑似重复」或「已记过」，默认不勾选。</li>' +
          '<li>拼多多、京东、抖音等购物平台不用单独导订单，也不用截图；平台会从账单的商户名里自动识别。</li>' +
        '</ol>' +
      '</div>' +
      '<label class="file-drop">' +
        '<span class="file-icon">📄</span>' +
        '<strong>选择账单文件</strong>' +
        '<small>支持支付宝 / 微信 / 银行的 .csv 和 .xlsx；文件不超过 20MB</small>' +
        '<input id="billFile" type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden>' +
      '</label>' +
      '<p class="tiny">查重方式：优先用交易单号；没有单号时，同一天、同金额的记录会标成“疑似重复”，默认不勾选，由你确认。手动记过的记录、以及另一渠道（比如银行卡）的同日同额记录也会参与比对。</p>';
  }

  function renderImportLoading() {
    const body = $('#importBody');
    if (body) body.innerHTML = '<div class="loading-box"><div class="spinner"></div><span>正在本机解析账单…</span></div>';
  }

  function categoryOptionsHTML(selectedId) {
    return C.BUCKET_ORDER.map(function (b) {
      const cats = C.CATEGORIES.filter(function (c) { return c.bucket === b; });
      const label = b === 'transfer' ? '不计支出' : C.BUCKETS[b].name;
      return '<optgroup label="' + label + '">' + cats.map(function (c) {
        return '<option value="' + c.id + '"' + (c.id === selectedId ? ' selected' : '') + '>' + c.emoji + ' ' + esc(c.name) + '</option>';
      }).join('') + '</optgroup>';
    }).join('');
  }

  function updateImportActionState() {
    const session = state.importSession;
    if (!session) return;
    const count = session.rows.filter(function (r) { return r.selected; }).length;
    const btn = $('#importConfirmBtn');
    if (btn) {
      btn.disabled = count === 0;
      btn.textContent = count > 0 ? '导入 ' + count + ' 笔' : '没有勾选记录';
    }
  }

  function syncImportBulkInputs() {
    const session = state.importSession;
    if (!session) return;
    const maxEl = $('#importBulkMax');
    const catEl = $('#importBulkCategory');
    if (maxEl) session.bulkMax = maxEl.value;
    if (catEl) session.bulkCategoryId = catEl.value;
  }

  function setImportSelection(mode) {
    const session = state.importSession;
    if (!session) return;
    syncImportBulkInputs();
    let count = 0;
    for (const row of session.rows) {
      if (mode === 'transfer') row.selected = C.bucketOf({ categoryId: row.categoryId }) === 'transfer';
      else if (mode === 'new') row.selected = row.status === 'new';
      else if (mode === 'none') row.selected = false;
      else row.selected = true;
      if (row.selected) count += 1;
    }
    const bodyEl = $('#importBody');
    const scrollTop = bodyEl ? bodyEl.scrollTop : 0;
    renderImportPreview();
    const bodyAfter = $('#importBody');
    if (bodyAfter) bodyAfter.scrollTop = scrollTop;
    if (mode === 'transfer') {
      showToast(count > 0 ? '已只勾选 ' + count + ' 笔内部转账。' : '这份账单里没有内部转账记录。');
    } else if (mode === 'new') {
      showToast('已恢复勾选 ' + count + ' 笔新记录。');
    }
  }

  function renderImportPreview() {
    const body = $('#importBody');
    const session = state.importSession;
    if (!body || !session) return;
    const parsed = session.parsed;
    const rows = session.rows;
    const skipped = parsed.skipped || {};
    const skipParts = [];
    if (skipped.income) skipParts.push('收入 ' + skipped.income + ' 条');
    if (skipped.notExpense) skipParts.push('不计收支 ' + skipped.notExpense + ' 条');
    if (skipped.refundOrClosed) skipParts.push('退款/关闭 ' + skipped.refundOrClosed + ' 条');
    if (skipped.invalid) skipParts.push('无效 ' + skipped.invalid + ' 条');

    if (!rows.length) {
      body.innerHTML = '' +
        '<div class="card empty" style="margin-bottom:12px;box-shadow:none;border:0;padding:20px 8px">' +
          '<div class="empty-whale">🐳</div><p>这份账单里没有可导入的支出</p>' +
          '<span>' + esc(skipParts.length ? '已略过：' + skipParts.join('、') + '。' : '可能文件里只有收入、退款或已关闭的交易。') + '</span>' +
        '</div>' +
        '<button type="button" class="btn soft block" data-action="import-reset">换一个文件</button>' +
        '<div style="height:16px"></div>';
      return;
    }

    const newCount = rows.filter(function (r) { return r.status === 'new'; }).length;
    const flaggedCount = rows.length - newCount;
    const selectedCount = rows.filter(function (r) { return r.selected; }).length;
    const skippedLine = skipParts.length ? '已略过：' + skipParts.join('、') + '。' : '';
    const transferCount = rows.filter(function (r) { return C.bucketOf({ categoryId: r.categoryId }) === 'transfer'; }).length;

    const rowHTML = rows.map(function (row) {
      const badge = row.status === 'new' ? '新记录' : row.status === 'duplicate' ? '已记过' : '疑似重复';
      const badgeClass = row.status === 'new' ? 'new' : row.status === 'duplicate' ? 'duplicate' : 'possible';
      const isTransfer = C.bucketOf({ categoryId: row.categoryId }) === 'transfer';
      return '<div class="import-row ' + badgeClass + (isTransfer ? ' transfer-row' : '') + (row.selected ? ' selected' : '') + '" data-temp-id="' + esc(row.tempId) + '">' +
        '<label class="check"><input type="checkbox" data-import-check="' + esc(row.tempId) + '"' + (row.selected ? ' checked' : '') + ' aria-label="选择这笔"><span class="checkbox-ui"></span></label>' +
        '<div class="import-main">' +
          '<div class="import-top"><span class="import-date">' + C.formatDateCN(row.date) + (row.time ? ' ' + row.time : '') + '</span><strong class="import-amount">' + C.formatMoney(row.amountCents) + '</strong></div>' +
          '<div class="import-note">' + esc(row.note) + '</div>' +
          '<div class="import-controls">' +
            '<select data-import-category="' + esc(row.tempId) + '" aria-label="分类">' + categoryOptionsHTML(row.categoryId) + '</select>' +
            '<span class="status-badge ' + badgeClass + '">' + badge + '</span>' +
            (isTransfer ? '<span class="status-badge transfer">内部转账 · 不计支出</span>' : '') +
          '</div>' +
          (row.reason ? '<div class="import-reason">' + esc(row.reason) + '</div>' : '') +
        '</div>' +
      '</div>';
    }).join('');

    body.innerHTML = '' +
      '<div class="import-summary">' +
        '<div class="import-stat"><strong>' + rows.length + '</strong><span>识别到的记录</span></div>' +
        '<div class="import-stat new"><strong>' + newCount + '</strong><span>新记录</span></div>' +
        '<div class="import-stat dupe"><strong>' + flaggedCount + '</strong><span>已记过 / 疑似</span></div>' +
      '</div>' +
      '<p class="tiny" style="margin-top:0">' + esc(skippedLine) + '分类是自动猜的，导入前可以逐笔改或批量改；拿不准就保持“日常”，之后在明细里改也行。' +
        (transferCount > 0 ? ' 其中 ' + transferCount + ' 笔是饭卡/校园卡充值，会自动记为内部转账、不计支出。' : '') + '</p>' +
      '<div class="import-quick">' +
        (transferCount > 0 ? '<button type="button" class="quick-select-btn" data-action="import-select-transfer">只勾选内部转账（饭卡充值）</button>' : '') +
        '<button type="button" class="quick-select-btn" data-action="import-select-new">恢复勾选新记录</button>' +
      '</div>' +
      '<div class="import-bulk">' +
        '<div class="import-bulk-title"><span>批量归类</span><span>只改分类，不改勾选</span></div>' +
        '<div class="import-bulk-row">' +
          '<span>金额 ≤ ¥</span>' +
          '<input id="importBulkMax" type="text" inputmode="decimal" maxlength="8" value="' + esc(session.bulkMax || '1') + '" aria-label="金额上限">' +
          '<span>→ 设为</span>' +
          '<select id="importBulkCategory" aria-label="批量分类">' + categoryOptionsHTML(session.bulkCategoryId || 'water') + '</select>' +
          '<button type="button" class="btn soft" data-action="import-bulk-apply">批量设为</button>' +
        '</div>' +
        '<p class="tiny">比如把 ≤ ¥1 的小额水费统一设成「饮水/水费」；想改别的金额或分类也可以自己改。</p>' +
      '</div>' +
      '<div class="import-list">' + rowHTML + '</div>' +
      '<div class="import-actions">' +
        '<button type="button" class="btn ghost" data-action="import-reset">换文件</button>' +
        '<button type="button" class="btn primary" id="importConfirmBtn" data-action="import-confirm"' + (selectedCount === 0 ? ' disabled' : '') + '>' + (selectedCount > 0 ? '导入 ' + selectedCount + ' 笔' : '没有勾选记录') + '</button>' +
      '</div>';
  }

  function openImportDialog() {
    state.importSession = null;
    renderImportStep1();
    openDialog('#importDialog');
  }

  async function handleBillFile(file) {
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      renderImportStep1('这个文件超过 20MB 了。可以只导出最近一两个月的账单再试。');
      return;
    }
    renderImportLoading();
    try {
      const buffer = await file.arrayBuffer();
      const u8 = new Uint8Array(buffer);
      let parsed;
      if (/\.xlsx$/i.test(file.name) || (u8.length > 3 && u8[0] === 0x50 && u8[1] === 0x4b)) {
        parsed = await C.parseBillXlsx(buffer, { filename: file.name });
      } else {
        const text = C.decodeTextBytes(u8);
        parsed = C.parseBillText(text, { filename: file.name });
      }
      const rows = C.buildImportCandidates(parsed.candidates, data.transactions);
      state.importSession = { fileName: file.name, parsed: parsed, rows: rows, bulkMax: '1', bulkCategoryId: 'water' };
      renderImportPreview();
    } catch (err) {
      state.importSession = null;
      renderImportStep1(err && err.message ? err.message : '这个文件解析失败了，换一个再试试。');
    }
  }

  function applyImportBulkCategory() {
    const session = state.importSession;
    if (!session) return;
    const maxEl = $('#importBulkMax');
    const catEl = $('#importBulkCategory');
    const maxRaw = (maxEl ? maxEl.value : '').trim();
    const maxCents = C.parseAmountToCents(maxRaw);
    if (maxCents == null || maxCents <= 0) {
      showToast('先填一个大于 0 的金额上限。');
      if (maxEl) maxEl.focus();
      return;
    }
    const catId = catEl ? catEl.value : '';
    if (!C.CATEGORY_MAP[catId]) {
      showToast('先选一个要设成的分类。');
      return;
    }
    const cat = C.getCategory(catId);
    session.bulkMax = maxRaw;
    session.bulkCategoryId = catId;
    let changed = 0;
    for (const row of session.rows) {
      if (row.amountCents <= maxCents && row.categoryId !== catId) {
        row.categoryId = catId;
        changed += 1;
      }
    }
    const bodyEl = $('#importBody');
    const scrollTop = bodyEl ? bodyEl.scrollTop : 0;
    renderImportPreview();
    const bodyAfter = $('#importBody');
    if (bodyAfter) bodyAfter.scrollTop = scrollTop;
    showToast(changed > 0
      ? '已把 ' + changed + ' 笔 ≤ ' + C.formatMoney(maxCents) + ' 的记录设为「' + cat.name + '」。'
      : '没有需要修改的记录，它们已经是「' + cat.name + '」了。');
  }

  function confirmImport() {
    const session = state.importSession;
    if (!session) return;
    const chosen = session.rows.filter(function (r) { return r.selected; });
    if (!chosen.length) {
      showToast('还没有勾选要导入的记录。');
      return;
    }
    const now = Date.now();
    let added = 0;
    let addedTransfers = 0;
    for (const row of chosen) {
      const tx = C.sanitizeTransaction({
        amountCents: row.amountCents,
        categoryId: row.categoryId,
        date: row.date,
        time: row.time,
        channel: row.channel,
        note: row.note,
        source: 'import',
        externalId: row.externalId,
        createdAt: now + added,
        updatedAt: now + added
      }, 'import');
      if (!tx) continue;
      data.transactions.push(tx);
      added += 1;
      if (tx.categoryId === 'transfer') addedTransfers += 1;
    }
    const notChosen = session.rows.length - chosen.length;
    data.importBatches.push({
      fileName: session.fileName,
      importedAt: now,
      added: added,
      skipped: notChosen
    });
    if (data.importBatches.length > 50) data.importBatches = data.importBatches.slice(-50);
    if (!persist()) {
      data = loadData();
      closeDialog('#importDialog');
      render();
      return;
    }
    closeDialog('#importDialog');
    if (added > 0) {
      const latest = chosen.map(function (r) { return r.date; }).sort().pop();
      state.month = C.monthKeyOf(latest);
      state.tab = 'transactions';
      state.txFilter = addedTransfers === added ? 'transfer' : 'all';
      render();
      window.scrollTo(0, 0);
      let message = '已导入 ' + added + ' 笔';
      if (addedTransfers > 0) message += '（其中 ' + addedTransfers + ' 笔为内部转账，不计支出）';
      message += notChosen > 0 ? '，' + notChosen + ' 笔没有导入。' : '。';
      showToast(message);
    } else {
      render();
      showToast('没有导入新的记录。');
    }
  }

  /* ------------------------------------------------------------------ *
   * 备份、导出、清空
   * ------------------------------------------------------------------ */

  function exportBackup() {
    data.settings.lastBackupAt = Date.now();
    const payload = JSON.stringify(C.buildBackup(data), null, 2);
    const filename = '小鲸账本-备份-' + C.localDateStr() + '.json';
    triggerDownload(filename, new Blob([payload], { type: 'application/json' }));
    persist();
    showToast('备份已导出，记得把它放到安全的地方。');
    if (state.tab === 'mine') render();
  }

  function exportCsv() {
    const month = currentMonthKey();
    const list = C.transactionsInMonth(data.transactions, month);
    if (!list.length) {
      showToast('这个月还没有记录，先记一笔再导出吧。');
      return;
    }
    const csv = C.transactionsToCsv(data.transactions, month);
    triggerDownload('小鲸账本-明细-' + month + '.csv', new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    showToast('本月明细已导出。');
  }

  function formatBackupDate(value) {
    if (!value) return '未知';
    const ts = Date.parse(value);
    return Number.isFinite(ts) ? formatStamp(ts) : String(value).slice(0, 30);
  }

  function renderBackupDialog(incoming, fileName, exportedAt) {
    const body = $('#backupBody');
    if (!body) return;
    const dates = incoming.transactions.map(function (t) { return t.date; }).sort();
    const range = dates.length ? dates[0] + ' ~ ' + dates[dates.length - 1] : '没有记录';
    const budget = incoming.settings.monthlyFreeBudgetCents;
    body.innerHTML = '' +
      '<p class="backup-file">文件：' + esc(fileName) + '</p>' +
      '<div class="success-box">备份读取成功。先看看里面有什么，再决定是合并还是覆盖。</div>' +
      '<div class="backup-facts">' +
        '<div><span>记录</span><strong>' + incoming.transactions.length + ' 笔</strong></div>' +
        '<div><span>自在额度</span><strong>' + (budget ? C.formatMoney(budget) + ' / 月' : '未设置') + '</strong></div>' +
        '<div><span>记录时间范围</span><strong>' + esc(range) + '</strong></div>' +
        '<div><span>备份导出时间</span><strong>' + esc(formatBackupDate(exportedAt)) + '</strong></div>' +
      '</div>' +
      '<div class="backup-actions">' +
        '<button type="button" class="btn primary" data-action="backup-merge">合并到当前账本</button>' +
        '<button type="button" class="btn ghost" data-action="backup-replace">覆盖当前账本</button>' +
        '<button type="button" class="btn ghost" data-close-dialog>取消</button>' +
      '</div>' +
      '<p class="tiny" style="margin-top:0">合并只加当前账本里没有的记录，保留现在的设定；覆盖会用备份完全替换当前账本，不能撤销。</p>';
  }

  async function handleBackupFile(file) {
    if (!file) return;
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error('备份文件超过 10MB，无法读取。');
      const text = await file.text();
      let obj;
      try {
        obj = JSON.parse(text.replace(/^\uFEFF/, ''));
      } catch (e) {
        throw new Error('备份文件不是有效的 JSON。');
      }
      const incoming = C.parseBackupObject(obj);
      const exportedAt = obj && obj.exportedAt ? obj.exportedAt : null;
      state.backupSession = { incoming: incoming, fileName: file.name };
      renderBackupDialog(incoming, file.name, exportedAt);
      openDialog('#backupDialog');
    } catch (err) {
      showToast(err && err.message ? err.message : '备份文件读取失败。', 'error');
    }
  }

  function mergeBackupAction() {
    const session = state.backupSession;
    if (!session) return;
    const merged = C.mergeBackupData(data, session.incoming);
    data = merged.data;
    ensureVaultState();
    if (!persist()) {
      data = loadData();
      closeDialog('#backupDialog');
      render();
      return;
    }
    closeDialog('#backupDialog');
    render();
    showToast('合并完成：新增 ' + merged.added + ' 笔' + (merged.skipped ? '，跳过 ' + merged.skipped + ' 笔重复' : '') + '。');
  }

  function replaceBackupAction() {
    const session = state.backupSession;
    if (!session) return;
    const count = data.transactions.length;
    if (!window.confirm('覆盖会用备份完全替换当前账本' + (count ? '（现在的 ' + count + ' 笔记录会丢失）' : '') + '，不能撤销。确定吗？')) return;
    data = C.replaceWithBackup(session.incoming);
    ensureVaultState();
    if (!persist()) {
      data = loadData();
      closeDialog('#backupDialog');
      render();
      return;
    }
    closeDialog('#backupDialog');
    state.month = currentMonthKey();
    state.tab = 'today';
    render();
    window.scrollTo(0, 0);
    showToast('已用备份恢复，共 ' + data.transactions.length + ' 笔。');
  }

  function resetAll() {
    if (!window.confirm('确定清空所有记账记录和设置吗？\n\n建议先导出备份。')) return;
    if (!window.confirm('最后确认：这会删掉这台手机上的全部记账数据，不能撤销。')) return;
    try {
      localStorage.removeItem(C.STORAGE_KEY);
      localStorage.removeItem(C.BACKUP_KEY);
    } catch (e) { /* 忽略 */ }
    data = C.createEmptyData();
    backupMirrorDay = '';
    state.month = currentMonthKey();
    state.tab = 'today';
    state.txFilter = 'all';
    try { persist(); } catch (e) { /* 忽略 */ }
    render();
    window.scrollTo(0, 0);
    openWelcome();
  }

  async function installApp() {
    if (!state.installPrompt) {
      showToast('请点 Chrome 右上角 ⋮，选「安装应用」或「添加到主屏幕」。');
      return;
    }
    const promptEvent = state.installPrompt;
    state.installPrompt = null;
    try {
      await promptEvent.prompt();
      await promptEvent.userChoice;
      if (state.tab === 'mine') render();
    } catch (e) {
      showToast('安装没有完成，可以用 Chrome 菜单手动添加。');
    }
  }

  /* ------------------------------------------------------------------ *
   * 事件
   * ------------------------------------------------------------------ */

  function onClick(event) {
    const closeBtn = event.target.closest('[data-close-dialog]');
    if (closeBtn) {
      closeDialog(closeBtn.closest('dialog'));
      return;
    }

    const tabBtn = event.target.closest('[data-tab]');
    if (tabBtn) {
      switchTab(tabBtn.dataset.tab);
      return;
    }

    const el = event.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;

    switch (action) {
      case 'add':
        openEntry();
        break;
      case 'quick-add':
        openEntry({ categoryId: el.dataset.category || undefined, date: el.dataset.date || 'today' });
        break;
      case 'edit-tx':
        openEntry({ id: el.dataset.id });
        break;
      case 'edit-budget':
        openBudgetDialog();
        break;
      case 'prev-month':
        state.month = C.shiftMonth(state.month, -1);
        render();
        window.scrollTo(0, 0);
        break;
      case 'next-month': {
        const next = C.shiftMonth(state.month, 1);
        if (next <= currentMonthKey()) {
          state.month = next;
          render();
          window.scrollTo(0, 0);
        }
        break;
      }
      case 'open-month-tx':
        state.month = el.dataset.month || currentMonthKey();
        state.txFilter = 'all';
        state.tab = 'transactions';
        render();
        window.scrollTo(0, 0);
        break;
      case 'open-necessary':
        state.txFilter = 'necessary';
        state.tab = 'transactions';
        render();
        window.scrollTo(0, 0);
        break;
      case 'filter-tx':
        state.txFilter = el.dataset.bucket || 'all';
        render();
        break;
      case 'pick-bucket': {
        if (!state.entry) break;
        const bucket = el.dataset.bucket;
        if (!C.BUCKETS[bucket]) break;
        state.entry.bucket = bucket;
        const currentCat = C.getCategory(state.entry.categoryId);
        if (currentCat.bucket !== bucket) state.entry.categoryId = FALLBACK_CATEGORY[bucket] || 'food';
        renderEntryBuckets();
        renderEntryCategories();
        updateEntryHints();
        break;
      }
      case 'pick-category': {
        if (!state.entry) break;
        const cat = C.getCategory(el.dataset.categoryId);
        if (cat.bucket !== state.entry.bucket) break;
        state.entry.categoryId = cat.id;
        renderEntryCategories();
        break;
      }
      case 'pick-channel':
        if (!state.entry) break;
        if (!C.CHANNEL_MAP[el.dataset.channel]) break;
        state.entry.channel = el.dataset.channel;
        renderEntryChannels();
        break;
      case 'pick-entry-date': {
        if (!state.entry) break;
        const today = C.localDateStr();
        state.entry.date = el.dataset.date === 'yesterday' ? C.shiftDate(today, -1) : today;
        const dateEl = $('#entryDate');
        if (dateEl) dateEl.value = state.entry.date;
        updateEntryDateChips();
        break;
      }
      case 'import-open':
        openImportDialog();
        break;
      case 'import-reset':
        state.importSession = null;
        renderImportStep1();
        break;
      case 'import-bulk-apply':
        applyImportBulkCategory();
        break;
      case 'import-select-transfer':
        setImportSelection('transfer');
        break;
      case 'import-select-new':
        setImportSelection('new');
        break;
      case 'import-confirm':
        confirmImport();
        break;
      case 'vault-withdraw-open':
        openVaultDialog();
        break;
      case 'restore-pick': {
        const input = $('#backupFile');
        if (input) input.click();
        break;
      }
      case 'export-backup':
        exportBackup();
        break;
      case 'export-csv':
        exportCsv();
        break;
      case 'backup-merge':
        mergeBackupAction();
        break;
      case 'backup-replace':
        replaceBackupAction();
        break;
      case 'reset-all':
        resetAll();
        break;
      case 'install':
        installApp();
        break;
      default:
        break;
    }
  }

  async function onChange(event) {
    const el = event.target;
    if (el.id === 'billFile') {
      const file = el.files && el.files[0];
      el.value = '';
      if (file) await handleBillFile(file);
      return;
    }
    if (el.id === 'backupFile') {
      const file = el.files && el.files[0];
      el.value = '';
      if (file) await handleBackupFile(file);
      return;
    }
    if (el.id === 'entryDate') {
      if (state.entry && C.isValidDateStr(el.value)) {
        state.entry.date = el.value;
        updateEntryDateChips();
      }
      return;
    }
    if (el.dataset && el.dataset.importCheck) {
      const session = state.importSession;
      if (!session) return;
      const row = session.rows.find(function (r) { return r.tempId === el.dataset.importCheck; });
      if (!row) return;
      row.selected = !!el.checked;
      const rowEl = el.closest('.import-row');
      if (rowEl) rowEl.classList.toggle('selected', row.selected);
      updateImportActionState();
      return;
    }
    if (el.dataset && el.dataset.importCategory) {
      const session = state.importSession;
      if (!session) return;
      const row = session.rows.find(function (r) { return r.tempId === el.dataset.importCategory; });
      if (!row) return;
      const cat = C.getCategory(el.value);
      row.categoryId = cat.id;
      syncImportBulkInputs();
      const bodyEl = $('#importBody');
      const scrollTop = bodyEl ? bodyEl.scrollTop : 0;
      renderImportPreview();
      const bodyAfter = $('#importBody');
      if (bodyAfter) bodyAfter.scrollTop = scrollTop;
    }
  }

  function onInput(event) {
    if (event.target && event.target.id === 'entryAmount') updateEntryHints();
  }

  function bindEvents() {
    document.addEventListener('click', onClick);
    document.addEventListener('change', onChange);
    document.addEventListener('input', onInput);

    $('#entryForm').addEventListener('submit', saveEntry);
    $('#entryDelete').addEventListener('click', deleteEntry);
    $('#budgetForm').addEventListener('submit', saveBudget);
    $('#budgetClear').addEventListener('click', clearBudget);
    $('#welcomeForm').addEventListener('submit', onWelcomeSubmit);
    $('#welcomeSkip').addEventListener('click', function () { finishWelcome(null); });

    $$('dialog.sheet').forEach(function (dlg) {
      dlg.addEventListener('click', function (e) {
        if (e.target === dlg && !dlg.classList.contains('welcome-sheet')) dlg.close();
      });
    });
    const welcome = $('#welcomeDialog');
    welcome.addEventListener('cancel', function (e) { e.preventDefault(); });
    $('#entryDialog').addEventListener('close', function () { state.entry = null; });
    $('#importDialog').addEventListener('close', function () { state.importSession = null; });
    $('#backupDialog').addEventListener('close', function () { state.backupSession = null; });
    ensureVaultDialog();

    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      state.installPrompt = e;
      if (state.tab === 'mine' && data && data.settings.onboarded) render();
    });
    window.addEventListener('appinstalled', function () {
      state.installPrompt = null;
      showToast('小鲸账本已经安装到桌面。');
      if (state.tab === 'mine') render();
    });
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator) || !window.isSecureContext || location.protocol === 'file:') return;
    const start = function () {
      navigator.serviceWorker.register('./sw.js').catch(function () { /* 离线缓存失败不影响记账 */ });
    };
    if (document.readyState === 'complete') start();
    else window.addEventListener('load', start);
  }

  function init() {
    data = loadData();
    state.month = currentMonthKey();
    backupMirrorDay = '';
    if (ensureVaultState()) persist();
    bindEvents();
    render();
    registerServiceWorker();
    if (!data.settings.onboarded) openWelcome();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
