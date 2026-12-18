(function (global, DB) {
  'use strict';

  const state = {
    auth: { hasAccount: false, loggedIn: false, setupCompleted: false, email: null },
    settings: {
      displayCurrency: 'USD',
      hideBalances: false,
      rates: { ...DB.DEFAULT_RATES }
    },
    accounts: [],
    categories: [],
    movements: [],
    debts: [],
    activeTab: 'resumen',
    summaryPeriod: 'week',
    movFilters: { period: 'week', type: 'all', currency: 'all' },
    debtTab: 'receivable',
    movModalTab: 'expense',
    expForm: { currency: 'USD', categoryId: 'cat_hogar', classification: 'Necesario' },
    incForm: { currency: 'USD', incomeType: 'Trabajo' },
    debtForm: { direction: 'receivable', currency: 'USD' },
    excMode: 'mul', // 'mul': 1 src = rate dst | 'div': 1 dst = rate src
    isSaving: false,
    confirmCallback: null
  };

  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatNumber(val, decimals) {
    const num = Number(val) || 0;
    return new Intl.NumberFormat('es-ES', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    }).format(num);
  }

  function formatMoney(amount, currency, masked) {
    if (masked) return '••••••';
    const info = DB.CURRENCIES[currency] || DB.CURRENCIES.USD;
    const dec = info.decimals === 0 ? 0 : 2;
    const sign = Number(amount) < 0 ? '-' : '';
    const absStr = formatNumber(Math.abs(Number(amount) || 0), dec);
    if (currency === 'COP') return `${sign}COP$ ${absStr}`;
    if (currency === 'VES') return `${sign}Bs ${absStr}`;
    if (currency === 'USDT') return `${sign}₮${absStr}`;
    return `${sign}$${absStr}`;
  }

  function formatRateText(currency, rate) {
    const num = Number(rate) || 1;
    if (currency === 'USD') return '1 USD = 1 USD';
    if (currency === 'COP') return `1 USD = ${formatNumber(num, num % 1 === 0 ? 0 : 2)} COP`;
    if (currency === 'VES') return `1 USD = ${formatNumber(num, 2)} Bs`;
    if (currency === 'USDT') return `1 USD = ${formatNumber(num, 4)} USDT`;
    return `1 USD = ${num} ${currency}`;
  }

  function formatDateTime(iso) {
    try {
      const d = new Date(iso);
      return new Intl.DateTimeFormat('es-ES', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit'
      }).format(d);
    } catch (_) {
      return iso;
    }
  }

  function getPeriodStart(period) {
    const now = new Date();
    if (period === 'week') {
      const day = now.getDay(); // 0=Sun..6=Sat
      const diffToMonday = day === 0 ? 6 : day - 1;
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - diffToMonday, 0, 0, 0, 0);
      return start.getTime();
    }
    if (period === 'month') {
      return new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0).getTime();
    }
    return 0;
  }

  function showToast(message, type = 'info') {
    const container = $('toast-container');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.innerHTML = `<span class="toast-dot"></span><span>${escapeHtml(message)}</span>`;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(-6px)';
      toast.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
      setTimeout(() => toast.remove(), 220);
    }, 3100);
  }

  function flagInputError(el) {
    if (!el) return;
    el.classList.add('input-error');
    el.focus();
    setTimeout(() => el.classList.remove('input-error'), 1800);
  }

  async function withSaveLock(btn, fn) {
    if (state.isSaving) return;
    state.isSaving = true;
    const prevText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Guardando...';
    }
    try {
      await fn();
    } finally {
      state.isSaving = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = prevText;
      }
    }
  }

  function openConfirm(title, message, okLabel, okClass, onConfirm) {
    $('confirm-title').textContent = title;
    $('confirm-message').textContent = message;
    const okBtn = $('confirm-ok-btn');
    okBtn.textContent = okLabel || 'Confirmar';
    okBtn.className = `btn ${okClass || 'btn-coral'}`;
    state.confirmCallback = onConfirm;
    $('confirm-modal').classList.remove('hidden');
  }

  function closeConfirm() {
    state.confirmCallback = null;
    $('confirm-modal').classList.add('hidden');
  }

  function updateOnlineBadge() {
    const chip = $('offline-indicator');
    const txt = $('offline-indicator-text');
    if (!chip || !txt) return;
    if (navigator.onLine) {
      chip.classList.remove('is-offline');
      txt.textContent = 'Offline listo';
    } else {
      chip.classList.add('is-offline');
      txt.textContent = 'Sin conexión';
    }
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.protocol === 'http:')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Silent fallback if SW registration is blocked by local origin rules
      });
    }
  }

  async function refreshAllData() {
    const [auth, settings, accounts, categories, movements, debts] = await Promise.all([
      DB.getAuthStatus(),
      DB.getSettings(),
      DB.getAccounts(),
      DB.getCategories(),
      DB.getMovements(),
      DB.getDebts()
    ]);

    state.auth = auth;
    state.settings = settings;
    state.accounts = accounts;
    state.categories = categories;
    state.movements = movements;
    state.debts = debts;

    if (!categories.some((c) => c.id === state.expForm.categoryId) && categories.length > 0) {
      state.expForm.categoryId = categories[0].id;
    }
  }

  function routeView() {
    const authView = $('auth-view');
    const setupView = $('setup-view');
    const appShell = $('app-shell');

    if (!state.auth.loggedIn) {
      authView.classList.remove('hidden');
      setupView.classList.add('hidden');
      appShell.classList.add('hidden');
      renderAuthView();
      return;
    }

    if (!state.auth.setupCompleted) {
      authView.classList.add('hidden');
      setupView.classList.remove('hidden');
      appShell.classList.add('hidden');
      return;
    }

    authView.classList.add('hidden');
    setupView.classList.add('hidden');
    appShell.classList.remove('hidden');
    renderApp();
  }

  function renderAuthView() {
    const hasAcc = state.auth.hasAccount;
    const badge = $('auth-mode-badge');
    const confirmWrap = $('auth-confirm-wrap');
    const submitBtn = $('auth-submit-btn');
    const resetWrap = $('auth-reset-wrap');
    const emailInput = $('auth-email');
    const passInput = $('auth-password');

    if (hasAcc) {
      badge.textContent = 'Sesión cerrada — Ingreso local';
      badge.className = 'pill-badge badge-blue';
      confirmWrap.classList.add('hidden');
      submitBtn.textContent = 'Entrar a Cualto';
      resetWrap.classList.remove('hidden');
      if (state.auth.email && !emailInput.value) {
        emailInput.value = state.auth.email;
      }
      passInput.setAttribute('autocomplete', 'current-password');
    } else {
      badge.textContent = 'Registro inicial offline';
      badge.className = 'pill-badge badge-emerald';
      confirmWrap.classList.remove('hidden');
      submitBtn.textContent = 'Crear cuenta local';
      resetWrap.classList.add('hidden');
      passInput.setAttribute('autocomplete', 'new-password');
    }
  }

  function renderApp() {
    updateHideButtonUI();
    switchTab(state.activeTab, false);
    renderResumen();
    renderMovimientos();
    renderDeudas();
    renderAjustes();
  }

  function updateHideButtonUI() {
    const hidden = state.settings.hideBalances;
    $('eye-icon-open').classList.toggle('hidden', hidden);
    $('eye-icon-closed').classList.toggle('hidden', !hidden);
  }

  function switchTab(tabName, shouldRender = true) {
    state.activeTab = tabName;
    document.querySelectorAll('.tab-view').forEach((v) => {
      v.classList.toggle('active', v.id === `view-${tabName}`);
    });
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    if (shouldRender) {
      if (tabName === 'resumen') renderResumen();
      if (tabName === 'movimientos') renderMovimientos();
      if (tabName === 'deudas') renderDeudas();
      if (tabName === 'ajustes') renderAjustes();
    }
  }

  function getExpenseInDisplayCurrency(mov) {
    const target = state.settings.displayCurrency;
    if (mov.currency === target) return Number(mov.amount) || 0;
    const usdEq = Number(mov.usdEquivalent) || 0;
    return DB.convertAmount(usdEq, 'USD', target, state.settings.rates);
  }

  function renderResumen() {
    const { displayCurrency, hideBalances, rates } = state.settings;

    // 1. Display currency pills
    document.querySelectorAll('#display-currency-pills .cur-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.cur === displayCurrency);
    });

    // 2. Net worth total
    let totalEstimated = 0;
    for (const acc of state.accounts) {
      totalEstimated += DB.convertAmount(acc.balance, acc.currency, displayCurrency, rates);
    }
    $('hero-total-amount').textContent = formatMoney(totalEstimated, displayCurrency, hideBalances);

    $('hero-rates-strip').innerHTML = `
      <span>1 USD = <strong>${formatNumber(rates.COP, rates.COP % 1 === 0 ? 0 : 2)} COP</strong></span>
      <span>·</span>
      <span><strong>${formatNumber(rates.VES, 2)} Bs</strong></span>
      <span>·</span>
      <span><strong>${formatNumber(rates.USDT, 4)} USDT</strong></span>
    `;

    // 3. 4 Accounts Grid
    const accGrid = $('accounts-grid');
    accGrid.innerHTML = state.accounts
      .map((acc) => {
        const info = DB.CURRENCIES[acc.currency];
        const eq = DB.convertAmount(acc.balance, acc.currency, displayCurrency, rates);
        const showEq = acc.currency !== displayCurrency;
        return `
          <div class="acc-card acc-${acc.currency}">
            <div class="acc-top">
              <span class="acc-name">${escapeHtml(info.name)}</span>
              <span class="pill-badge badge-${info.accent}">${escapeHtml(info.short)}</span>
            </div>
            <div class="acc-balance tabular">${formatMoney(acc.balance, acc.currency, hideBalances)}</div>
            <div class="acc-eq tabular">${showEq ? `≈ ${formatMoney(eq, displayCurrency, hideBalances)}` : 'Cuenta base'}</div>
          </div>
        `;
      })
      .join('');

    // 4. Debts summary
    const pendingReceivable = state.debts.filter((d) => d.direction === 'receivable' && d.status === 'pending');
    const pendingPayable = state.debts.filter((d) => d.direction === 'payable' && d.status === 'pending');

    const recTotal = pendingReceivable.reduce(
      (sum, d) => sum + DB.convertAmount(d.amount, d.currency, displayCurrency, rates),
      0
    );
    const payTotal = pendingPayable.reduce(
      (sum, d) => sum + DB.convertAmount(d.amount, d.currency, displayCurrency, rates),
      0
    );

    $('summary-receivable-total').textContent = formatMoney(recTotal, displayCurrency, hideBalances);
    $('summary-receivable-count').textContent = `${pendingReceivable.length} pendiente${pendingReceivable.length === 1 ? '' : 's'}`;
    $('summary-payable-total').textContent = formatMoney(payTotal, displayCurrency, hideBalances);
    $('summary-payable-count').textContent = `${pendingPayable.length} pendiente${pendingPayable.length === 1 ? '' : 's'}`;

    // 5. Weekly / Monthly Expense Control
    document.querySelectorAll('#summary-period-toggle .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.period === state.summaryPeriod);
    });

    $('summary-expense-period-label').textContent =
      state.summaryPeriod === 'week' ? 'Total gastado esta semana' : 'Total gastado este mes';

    const startMs = getPeriodStart(state.summaryPeriod);
    const periodExpenses = state.movements.filter(
      (m) => m.type === 'expense' && new Date(m.createdAt).getTime() >= startMs
    );

    let totalPeriodExpense = 0;
    const byClass = { Necesario: 0, Imprevisto: 0, Capricho: 0 };
    const byCategoryMap = new Map();
    const catColorMap = new Map(state.categories.map((c) => [c.name, c.color || '#f59e0b']));

    for (const exp of periodExpenses) {
      const converted = getExpenseInDisplayCurrency(exp);
      totalPeriodExpense += converted;
      if (Object.prototype.hasOwnProperty.call(byClass, exp.classification)) {
        byClass[exp.classification] += converted;
      }
      const catKey = exp.categoryName || 'Otro';
      byCategoryMap.set(catKey, (byCategoryMap.get(catKey) || 0) + converted);
    }

    $('summary-expense-total').textContent = formatMoney(totalPeriodExpense, displayCurrency, hideBalances);

    const classEl = $('classification-breakdown');
    classEl.innerHTML = DB.EXPENSE_CLASSIFICATIONS.map((cls) => {
      const val = byClass[cls] || 0;
      const pct = totalPeriodExpense > 0 ? Math.round((val / totalPeriodExpense) * 100) : 0;
      const clsLower = cls.toLowerCase();
      return `
        <div class="breakdown-row">
          <div class="breakdown-meta">
            <span><strong>${escapeHtml(cls)}</strong> <span class="muted-xs">(${pct}%)</span></span>
            <span class="tabular">${formatMoney(val, displayCurrency, hideBalances)}</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill fill-${clsLower}" style="width: ${pct}%"></div>
          </div>
        </div>
      `;
    }).join('');

    const catChartEl = $('category-chart');
    const sortedCats = Array.from(byCategoryMap.entries()).sort((a, b) => b[1] - a[1]);
    if (sortedCats.length === 0) {
      catChartEl.innerHTML = `<p class="muted-xs">Aún no hay gastos registrados en este período.</p>`;
    } else {
      const maxVal = sortedCats[0][1] || 1;
      catChartEl.innerHTML = sortedCats
        .map(([name, val]) => {
          const pctOfMax = Math.max(4, Math.round((val / maxVal) * 100));
          const pctOfTotal = totalPeriodExpense > 0 ? Math.round((val / totalPeriodExpense) * 100) : 0;
          const color = catColorMap.get(name) || '#f59e0b';
          return `
            <div class="cat-bar-row">
              <div class="cat-bar-top">
                <span><span class="cat-dot" style="background:${escapeHtml(color)}"></span>${escapeHtml(name)} <span class="muted-xs">(${pctOfTotal}%)</span></span>
                <span class="tabular">${formatMoney(val, displayCurrency, hideBalances)}</span>
              </div>
              <div class="progress-track">
                <div class="progress-fill" style="width:${pctOfMax}%; background:${escapeHtml(color)}"></div>
              </div>
            </div>
          `;
        })
        .join('');
    }
  }

  function renderMovimientos() {
    const { period, type, currency } = state.movFilters;
    const { hideBalances } = state.settings;

    document.querySelectorAll('#filter-period .filter-chip').forEach((b) => {
      b.classList.toggle('active', b.dataset.val === period);
    });
    document.querySelectorAll('#filter-type .filter-chip').forEach((b) => {
      b.classList.toggle('active', b.dataset.val === type);
    });
    document.querySelectorAll('#filter-currency .filter-chip').forEach((b) => {
      b.classList.toggle('active', b.dataset.val === currency);
    });

    const startMs = getPeriodStart(period);
    const filtered = state.movements.filter((m) => {
      if (period !== 'all' && new Date(m.createdAt).getTime() < startMs) return false;
      if (type !== 'all' && m.type !== type) return false;
      if (currency !== 'all') {
        if (m.type === 'exchange') {
          if (m.sourceCurrency !== currency && m.destCurrency !== currency) return false;
        } else if (m.currency !== currency) {
          return false;
        }
      }
      return true;
    });

    $('movements-stats').innerHTML = `
      <span>${filtered.length} movimiento${filtered.length === 1 ? '' : 's'}</span>
      <span>Toca eliminar para revertir saldo</span>
    `;

    const listEl = $('movements-list');
    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="empty-state">No hay movimientos con los filtros seleccionados.</div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map((m) => {
        if (m.type === 'expense') {
          const curInfo = DB.CURRENCIES[m.currency] || DB.CURRENCIES.USD;
          const clsBadge =
            m.classification === 'Necesario'
              ? 'badge-emerald'
              : m.classification === 'Imprevisto'
              ? 'badge-amber'
              : 'badge-coral';
          return `
            <article class="mov-card">
              <div class="mov-top">
                <div class="mov-title-wrap">
                  <div class="mov-badges">
                    <span class="pill-badge badge-coral">Gasto</span>
                    <span class="pill-badge badge-amber">${escapeHtml(m.categoryName)}</span>
                    <span class="pill-badge ${clsBadge}">${escapeHtml(m.classification)}</span>
                  </div>
                </div>
                <div class="mov-amount-wrap">
                  <div class="mov-amount coral-text tabular">-${formatMoney(m.amount, m.currency, hideBalances)}</div>
                  <div class="muted-xs tabular">≈ ${formatMoney(m.usdEquivalent, 'USD', hideBalances)}</div>
                </div>
              </div>
              ${m.note ? `<div class="mov-note">${escapeHtml(m.note)}</div>` : ''}
              <div class="mov-footer">
                <span>${formatDateTime(m.createdAt)} · ${escapeHtml(curInfo.short)} · Tasa: ${escapeHtml(formatRateText(m.currency, m.rateUsed))}</span>
                <button type="button" class="mov-delete-btn" data-del-mov="${escapeHtml(m.id)}">Eliminar</button>
              </div>
            </article>
          `;
        }

        if (m.type === 'income') {
          const curInfo = DB.CURRENCIES[m.currency] || DB.CURRENCIES.USD;
          return `
            <article class="mov-card">
              <div class="mov-top">
                <div class="mov-title-wrap">
                  <div class="mov-badges">
                    <span class="pill-badge badge-emerald">Ingreso</span>
                    <span class="pill-badge badge-${curInfo.accent}">${escapeHtml(m.incomeType)}</span>
                  </div>
                </div>
                <div class="mov-amount-wrap">
                  <div class="mov-amount emerald-text tabular">+${formatMoney(m.amount, m.currency, hideBalances)}</div>
                  <div class="muted-xs tabular">≈ ${formatMoney(m.usdEquivalent, 'USD', hideBalances)}</div>
                </div>
              </div>
              ${m.note ? `<div class="mov-note">${escapeHtml(m.note)}</div>` : ''}
              <div class="mov-footer">
                <span>${formatDateTime(m.createdAt)} · ${escapeHtml(curInfo.short)} · Tasa: ${escapeHtml(formatRateText(m.currency, m.rateUsed))}</span>
                <button type="button" class="mov-delete-btn" data-del-mov="${escapeHtml(m.id)}">Eliminar</button>
              </div>
            </article>
          `;
        }

        // Exchange
        const srcInfo = DB.CURRENCIES[m.sourceCurrency] || DB.CURRENCIES.USD;
        const dstInfo = DB.CURRENCIES[m.destCurrency] || DB.CURRENCIES.COP;
        return `
          <article class="mov-card">
            <div class="mov-top">
              <div class="mov-title-wrap">
                <div class="mov-badges">
                  <span class="pill-badge badge-blue">Cambio</span>
                  <span class="pill-badge badge-slate">${escapeHtml(srcInfo.short)} → ${escapeHtml(dstInfo.short)}</span>
                </div>
              </div>
              <div class="mov-amount-wrap">
                <div class="mov-amount blue-text tabular">+${formatMoney(m.destAmount, m.destCurrency, hideBalances)}</div>
                <div class="muted-xs tabular">Entregado: -${formatMoney(m.sourceAmount, m.sourceCurrency, hideBalances)}</div>
              </div>
            </div>
            ${m.note ? `<div class="mov-note">${escapeHtml(m.note)}</div>` : ''}
            <div class="mov-footer">
              <span>${formatDateTime(m.createdAt)} · Tasa: ${escapeHtml(m.rateLabel || String(m.rateUsed))}</span>
              <button type="button" class="mov-delete-btn" data-del-mov="${escapeHtml(m.id)}">Eliminar</button>
            </div>
          </article>
        `;
      })
      .join('');
  }

  function renderDeudas() {
    const dir = state.debtTab;
    const { displayCurrency, hideBalances, rates } = state.settings;

    document.querySelectorAll('#debt-direction-tabs .seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.dir === dir);
    });

    const filtered = state.debts.filter((d) => d.direction === dir);
    const pending = filtered.filter((d) => d.status === 'pending');
    const totalPending = pending.reduce(
      (sum, d) => sum + DB.convertAmount(d.amount, d.currency, displayCurrency, rates),
      0
    );

    const banner = $('debts-banner');
    banner.innerHTML = `
      <div>
        <span class="muted-xs">${dir === 'receivable' ? 'Total pendiente por cobrar' : 'Total pendiente por pagar'}</span>
        <div><strong class="tabular ${dir === 'receivable' ? 'emerald-text' : 'coral-text'}">${formatMoney(totalPending, displayCurrency, hideBalances)}</strong></div>
      </div>
      <span class="pill-badge ${dir === 'receivable' ? 'badge-emerald' : 'badge-coral'}">${pending.length} activa${pending.length === 1 ? '' : 's'}</span>
    `;

    const listEl = $('debts-list');
    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="empty-state">No hay registros en "${dir === 'receivable' ? 'Me deben' : 'Yo debo'}".</div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map((d) => {
        const info = DB.CURRENCIES[d.currency] || DB.CURRENCIES.USD;
        const isPaid = d.status === 'paid';
        const amountClass = dir === 'receivable' ? 'emerald-text' : 'coral-text';
        return `
          <article class="debt-card ${isPaid ? 'is-paid' : ''}">
            <div class="debt-top">
              <div>
                <div class="debt-person">${escapeHtml(d.person)}</div>
                <div class="mov-badges" style="margin-top:4px;">
                  <span class="pill-badge badge-${info.accent}">${escapeHtml(info.short)}</span>
                  <span class="pill-badge ${isPaid ? 'badge-emerald' : 'badge-amber'}">${isPaid ? 'Saldada' : 'Pendiente'}</span>
                </div>
              </div>
              <div class="mov-amount-wrap">
                <div class="mov-amount ${amountClass} tabular">${formatMoney(d.amount, d.currency, hideBalances)}</div>
                <div class="muted-xs">${formatDateTime(d.createdAt)}</div>
              </div>
            </div>
            ${d.note ? `<div class="mov-note">${escapeHtml(d.note)}</div>` : ''}
            <div class="debt-actions">
              ${
                !isPaid
                  ? `<button type="button" class="btn btn-sm btn-primary" data-settle-debt="${escapeHtml(d.id)}">Saldar</button>`
                  : `<span class="muted-xs" style="margin-right:auto;align-self:center;">Saldada el ${formatDateTime(d.settledAt)}</span>`
              }
              <button type="button" class="btn btn-sm btn-danger-outline" data-del-debt="${escapeHtml(d.id)}">Eliminar</button>
            </div>
          </article>
        `;
      })
      .join('');
  }

  function renderAjustes() {
    $('settings-user-email').textContent = state.auth.email ? `Sesión local: ${state.auth.email}` : 'Sesión local activa';

    const { rates } = state.settings;
    $('rate-COP').value = rates.COP;
    $('rate-VES').value = rates.VES;
    $('rate-USDT').value = rates.USDT;

    renderCalculator();

    $('settings-categories-list').innerHTML = state.categories
      .map((c) => {
        return `<span class="pill-badge ${c.isDefault ? 'badge-slate' : 'badge-amber'}">${escapeHtml(c.name)}</span>`;
      })
      .join('');
  }

  function renderCalculator() {
    const amount = Number($('calc-amount').value) || 0;
    const from = $('calc-from').value;
    const to = $('calc-to').value;
    const converted = DB.convertAmount(amount, from, to, state.settings.rates);
    $('calc-result').textContent = formatMoney(converted, to, false);
  }

  // Movement Modal logic
  function openMovementModal(tab = 'expense') {
    state.movModalTab = tab;
    $('movement-modal').classList.remove('hidden');
    switchMovementModalTab(tab);
  }

  function closeMovementModal() {
    $('movement-modal').classList.add('hidden');
    $('exp-new-cat-row').classList.add('hidden');
  }

  function switchMovementModalTab(tab) {
    state.movModalTab = tab;
    document.querySelectorAll('#mov-type-tabs .seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.movtab === tab);
    });
    $('form-expense').classList.toggle('hidden', tab !== 'expense');
    $('form-income').classList.toggle('hidden', tab !== 'income');
    $('form-exchange').classList.toggle('hidden', tab !== 'exchange');

    if (tab === 'expense') prepareExpenseForm();
    if (tab === 'income') prepareIncomeForm();
    if (tab === 'exchange') prepareExchangeForm();
  }

  function getRefRateForCurrency(currency) {
    if (currency === 'USD') return 1;
    return Number(state.settings.rates[currency]) || 1;
  }

  function renderExpenseCategoryChips() {
    const grid = $('exp-categories-grid');
    grid.innerHTML = state.categories
      .map((c) => {
        const active = c.id === state.expForm.categoryId ? 'active' : '';
        return `<button type="button" class="chip-btn ${active}" data-cat-id="${escapeHtml(c.id)}">${escapeHtml(c.name)}</button>`;
      })
      .join('');
  }

  function prepareExpenseForm() {
    const cur = state.expForm.currency;
    document.querySelectorAll('#exp-currency-group .cur-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.cur === cur);
    });
    document.querySelectorAll('#exp-class-group .class-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.cls === state.expForm.classification);
    });
    renderExpenseCategoryChips();

    const rateInput = $('exp-rate');
    rateInput.value = getRefRateForCurrency(cur);
    $('exp-rate-label').textContent = `Tasa aplicada (1 USD = ${DB.CURRENCIES[cur].short})`;
    updateExpensePreview();
  }

  function updateExpensePreview() {
    const amount = Number($('exp-amount').value) || 0;
    const rate = Number($('exp-rate').value) || 0;
    const eq = rate > 0 ? amount / rate : 0;
    $('exp-usd-preview').textContent = `≈ ${formatMoney(eq, 'USD', false)} USD`;
  }

  function prepareIncomeForm() {
    const cur = state.incForm.currency;
    document.querySelectorAll('#inc-currency-group .cur-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.cur === cur);
    });
    document.querySelectorAll('#inc-type-group .chip-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.type === state.incForm.incomeType);
    });

    $('inc-rate').value = getRefRateForCurrency(cur);
    $('inc-rate-label').textContent = `Tasa referencial (1 USD = ${DB.CURRENCIES[cur].short})`;
    updateIncomePreview();
  }

  function updateIncomePreview() {
    const amount = Number($('inc-amount').value) || 0;
    const rate = Number($('inc-rate').value) || 0;
    const eq = rate > 0 ? amount / rate : 0;
    $('inc-usd-preview').textContent = `≈ ${formatMoney(eq, 'USD', false)} USD`;
  }

  function prepareExchangeForm() {
    const srcSelect = $('exc-src-cur');
    const dstSelect = $('exc-dst-cur');
    if (srcSelect.value === dstSelect.value) {
      const alt = DB.CURRENCY_ORDER.find((c) => c !== srcSelect.value) || 'COP';
      dstSelect.value = alt;
    }

    const src = srcSelect.value;
    const dst = dstSelect.value;
    $('exc-src-unit').textContent = DB.CURRENCIES[src].short;
    $('exc-dst-unit').textContent = DB.CURRENCIES[dst].short;

    const rSrc = getRefRateForCurrency(src);
    const rDst = getRefRateForCurrency(dst);

    if (rDst >= rSrc) {
      state.excMode = 'mul';
      const defaultRate = rDst / rSrc;
      const decimals = defaultRate < 10 ? 4 : 2;
      $('exc-rate').value = Number(defaultRate.toFixed(decimals));
      $('exc-rate-formula').textContent = `1 ${DB.CURRENCIES[src].short} = tasa ${DB.CURRENCIES[dst].short}`;
    } else {
      state.excMode = 'div';
      const defaultRate = rSrc / rDst;
      const decimals = defaultRate < 10 ? 4 : 2;
      $('exc-rate').value = Number(defaultRate.toFixed(decimals));
      $('exc-rate-formula').textContent = `1 ${DB.CURRENCIES[dst].short} = tasa ${DB.CURRENCIES[src].short}`;
    }

    recalcExchangeDest();
  }

  function recalcExchangeDest() {
    const srcAmount = Number($('exc-src-amount').value);
    const rate = Number($('exc-rate').value);
    const dstCur = $('exc-dst-cur').value;
    const dstDec = DB.CURRENCIES[dstCur].decimals === 0 ? 0 : 2;

    if (srcAmount > 0 && rate > 0) {
      const computed = state.excMode === 'mul' ? srcAmount * rate : srcAmount / rate;
      $('exc-dst-amount').value = Number(computed.toFixed(dstDec));
    } else if (!$('exc-src-amount').value) {
      $('exc-dst-amount').value = '';
    }
  }

  function recalcExchangeRateFromDest() {
    const srcAmount = Number($('exc-src-amount').value);
    const dstAmount = Number($('exc-dst-amount').value);
    if (srcAmount > 0 && dstAmount > 0) {
      const rawRate = state.excMode === 'mul' ? dstAmount / srcAmount : srcAmount / dstAmount;
      $('exc-rate').value = Number(rawRate.toFixed(rawRate < 10 ? 4 : 2));
    }
  }

  // Debt modal
  function openDebtModal() {
    state.debtForm.direction = state.debtTab;
    $('form-debt').reset();
    $('debt-person').value = '';
    $('debt-amount').value = '';
    $('debt-note').value = '';
    document.querySelectorAll('#debt-form-dir-group .seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.dir === state.debtForm.direction);
    });
    document.querySelectorAll('#debt-currency-group .cur-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.cur === state.debtForm.currency);
    });
    $('debt-modal').classList.remove('hidden');
  }

  function closeDebtModal() {
    $('debt-modal').classList.add('hidden');
  }

  // Event Binding
  function bindEvents() {
    global.addEventListener('online', updateOnlineBadge);
    global.addEventListener('offline', updateOnlineBadge);

    // Auth form
    $('auth-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('auth-submit-btn');
      const emailEl = $('auth-email');
      const passEl = $('auth-password');
      const confirmEl = $('auth-password-confirm');

      const email = emailEl.value.trim();
      const pass = passEl.value;

      if (!email) {
        flagInputError(emailEl);
        showToast('Ingresa tu correo electrónico.', 'error');
        return;
      }
      if (!pass) {
        flagInputError(passEl);
        showToast('Ingresa tu clave local.', 'error');
        return;
      }

      if (!state.auth.hasAccount) {
        if (pass.length < 4) {
          flagInputError(passEl);
          showToast('La clave debe tener al menos 4 caracteres.', 'error');
          return;
        }
        if (pass !== confirmEl.value) {
          flagInputError(confirmEl);
          showToast('Las claves no coinciden.', 'error');
          return;
        }
      }

      await withSaveLock(btn, async () => {
        try {
          if (state.auth.hasAccount) {
            await DB.loginLocalUser(email, pass);
            showToast('Sesión iniciada correctamente.', 'success');
          } else {
            await DB.registerLocalUser(email, pass);
            showToast('Cuenta local creada en el dispositivo.', 'success');
          }
          passEl.value = '';
          confirmEl.value = '';
          await refreshAllData();
          routeView();
        } catch (err) {
          showToast(err.message || 'Error de autenticación.', 'error');
        }
      });
    });

    $('auth-reset-profile-btn').addEventListener('click', () => {
      openConfirm(
        'Reiniciar perfil local',
        'Esto eliminará la cuenta local actual y todos los datos guardados en este dispositivo para empezar de cero.',
        'Sí, reiniciar',
        'btn-coral',
        async () => {
          await DB.resetAllData();
          $('auth-email').value = '';
          $('auth-password').value = '';
          await refreshAllData();
          routeView();
          showToast('Datos locales reiniciados.', 'info');
        }
      );
    });

    // Initial balances setup
    $('setup-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('setup-submit-btn');
      const balances = {};
      for (const code of DB.CURRENCY_ORDER) {
        const input = $(`init-${code}`);
        const raw = input.value.trim();
        const num = raw === '' ? 0 : Number(raw);
        if (!Number.isFinite(num) || num < 0) {
          flagInputError(input);
          showToast(`Ingresa un saldo válido (0 o mayor) para ${DB.CURRENCIES[code].name}.`, 'error');
          return;
        }
        balances[code] = num;
      }

      await withSaveLock(btn, async () => {
        try {
          await DB.completeInitialBalances(balances);
          await refreshAllData();
          routeView();
          showToast('¡Bienvenido a Cualto! Saldos guardados.', 'success');
        } catch (err) {
          showToast(err.message || 'No se pudieron guardar los saldos.', 'error');
        }
      });
    });

    // Header hide/show balances
    $('header-hide-btn').addEventListener('click', async () => {
      const next = !state.settings.hideBalances;
      await DB.updateSettings({ hideBalances: next });
      state.settings.hideBalances = next;
      updateHideButtonUI();
      renderResumen();
      renderMovimientos();
      renderDeudas();
    });

    // Bottom navigation
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchTab(btn.dataset.tab, true);
      });
    });
    $('nav-fab-btn').addEventListener('click', () => openMovementModal('expense'));

    // Resumen quick actions
    $('qa-expense').addEventListener('click', () => openMovementModal('expense'));
    $('qa-income').addEventListener('click', () => openMovementModal('income'));
    $('qa-exchange').addEventListener('click', () => openMovementModal('exchange'));
    $('go-to-debts-btn').addEventListener('click', () => switchTab('deudas', true));

    // Display currency pills
    $('display-currency-pills').addEventListener('click', async (e) => {
      const btn = e.target.closest('.cur-pill');
      if (!btn) return;
      const cur = btn.dataset.cur;
      await DB.updateSettings({ displayCurrency: cur });
      state.settings.displayCurrency = cur;
      renderResumen();
      renderDeudas();
    });

    // Summary period toggle
    $('summary-period-toggle').addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      state.summaryPeriod = btn.dataset.period;
      renderResumen();
    });

    // Movimientos view events
    $('mov-add-btn').addEventListener('click', () => openMovementModal('expense'));
    $('filter-period').addEventListener('click', (e) => {
      const btn = e.target.closest('.filter-chip');
      if (!btn) return;
      state.movFilters.period = btn.dataset.val;
      renderMovimientos();
    });
    $('filter-type').addEventListener('click', (e) => {
      const btn = e.target.closest('.filter-chip');
      if (!btn) return;
      state.movFilters.type = btn.dataset.val;
      renderMovimientos();
    });
    $('filter-currency').addEventListener('click', (e) => {
      const btn = e.target.closest('.filter-chip');
      if (!btn) return;
      state.movFilters.currency = btn.dataset.val;
      renderMovimientos();
    });

    $('movements-list').addEventListener('click', (e) => {
      const delBtn = e.target.closest('[data-del-mov]');
      if (!delBtn) return;
      const id = delBtn.dataset.delMov;
      openConfirm(
        'Eliminar movimiento',
        'Se eliminará este registro y se revertirá su impacto en el saldo de la(s) cuenta(s).',
        'Eliminar y revertir',
        'btn-coral',
        async () => {
          try {
            await DB.deleteMovement(id);
            await refreshAllData();
            renderApp();
            showToast('Movimiento eliminado y saldo revertido.', 'info');
          } catch (err) {
            showToast(err.message || 'No se pudo eliminar.', 'error');
          }
        }
      );
    });

    // Movement modal controls
    $('mov-modal-close').addEventListener('click', closeMovementModal);
    $('movement-modal').addEventListener('click', (e) => {
      if (e.target === $('movement-modal')) closeMovementModal();
    });
    $('mov-type-tabs').addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      switchMovementModalTab(btn.dataset.movtab);
    });

    // Expense form interactions
    $('exp-currency-group').addEventListener('click', (e) => {
      const btn = e.target.closest('.cur-btn');
      if (!btn) return;
      state.expForm.currency = btn.dataset.cur;
      prepareExpenseForm();
    });
    $('exp-categories-grid').addEventListener('click', (e) => {
      const btn = e.target.closest('.chip-btn');
      if (!btn) return;
      state.expForm.categoryId = btn.dataset.catId;
      renderExpenseCategoryChips();
    });
    $('exp-class-group').addEventListener('click', (e) => {
      const btn = e.target.closest('.class-btn');
      if (!btn) return;
      state.expForm.classification = btn.dataset.cls;
      document.querySelectorAll('#exp-class-group .class-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.cls === state.expForm.classification);
      });
    });
    $('exp-toggle-new-cat').addEventListener('click', () => {
      const row = $('exp-new-cat-row');
      row.classList.toggle('hidden');
      if (!row.classList.contains('hidden')) {
        $('exp-new-cat-input').focus();
      }
    });
    $('exp-new-cat-save').addEventListener('click', async () => {
      const input = $('exp-new-cat-input');
      const name = input.value.trim();
      if (!name) {
        flagInputError(input);
        showToast('Escribe el nombre de la nueva categoría.', 'error');
        return;
      }
      try {
        const created = await DB.addCustomCategory(name);
        state.categories = await DB.getCategories();
        state.expForm.categoryId = created.id;
        input.value = '';
        $('exp-new-cat-row').classList.add('hidden');
        renderExpenseCategoryChips();
        renderAjustes();
        showToast(`Categoría "${created.name}" agregada.`, 'success');
      } catch (err) {
        flagInputError(input);
        showToast(err.message || 'No se pudo crear la categoría.', 'error');
      }
    });
    $('exp-amount').addEventListener('input', updateExpensePreview);
    $('exp-rate').addEventListener('input', updateExpensePreview);

    $('form-expense').addEventListener('submit', async (e) => {
      e.preventDefault();
      const amountEl = $('exp-amount');
      const rateEl = $('exp-rate');
      const amount = Number(amountEl.value);
      const rateUsed = Number(rateEl.value);

      if (!amountEl.value.trim() || !Number.isFinite(amount) || amount <= 0) {
        flagInputError(amountEl);
        showToast('Ingresa un monto de gasto mayor a 0.', 'error');
        return;
      }
      if (!rateEl.value.trim() || !Number.isFinite(rateUsed) || rateUsed <= 0) {
        flagInputError(rateEl);
        showToast('Ingresa una tasa válida mayor a 0.', 'error');
        return;
      }
      const cat = state.categories.find((c) => c.id === state.expForm.categoryId);
      if (!cat) {
        showToast('Selecciona una categoría válida.', 'error');
        return;
      }

      await withSaveLock($('exp-submit-btn'), async () => {
        try {
          await DB.addExpense({
            currency: state.expForm.currency,
            amount,
            categoryId: cat.id,
            categoryName: cat.name,
            classification: state.expForm.classification,
            rateUsed,
            note: $('exp-note').value
          });
          amountEl.value = '';
          $('exp-note').value = '';
          closeMovementModal();
          await refreshAllData();
          renderApp();
          showToast('Gasto registrado correctamente.', 'success');
        } catch (err) {
          showToast(err.message || 'Error al guardar gasto.', 'error');
        }
      });
    });

    // Income form interactions
    $('inc-currency-group').addEventListener('click', (e) => {
      const btn = e.target.closest('.cur-btn');
      if (!btn) return;
      state.incForm.currency = btn.dataset.cur;
      prepareIncomeForm();
    });
    $('inc-type-group').addEventListener('click', (e) => {
      const btn = e.target.closest('.chip-btn');
      if (!btn) return;
      state.incForm.incomeType = btn.dataset.type;
      document.querySelectorAll('#inc-type-group .chip-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.type === state.incForm.incomeType);
      });
    });
    $('inc-amount').addEventListener('input', updateIncomePreview);
    $('inc-rate').addEventListener('input', updateIncomePreview);

    $('form-income').addEventListener('submit', async (e) => {
      e.preventDefault();
      const amountEl = $('inc-amount');
      const rateEl = $('inc-rate');
      const amount = Number(amountEl.value);
      const rateUsed = rateEl.value.trim() === '' ? getRefRateForCurrency(state.incForm.currency) : Number(rateEl.value);

      if (!amountEl.value.trim() || !Number.isFinite(amount) || amount <= 0) {
        flagInputError(amountEl);
        showToast('Ingresa un monto de ingreso mayor a 0.', 'error');
        return;
      }
      if (!Number.isFinite(rateUsed) || rateUsed <= 0) {
        flagInputError(rateEl);
        showToast('La tasa referencial debe ser mayor a 0.', 'error');
        return;
      }

      await withSaveLock($('inc-submit-btn'), async () => {
        try {
          await DB.addIncome({
            currency: state.incForm.currency,
            amount,
            incomeType: state.incForm.incomeType,
            rateUsed,
            note: $('inc-note').value
          });
          amountEl.value = '';
          $('inc-note').value = '';
          closeMovementModal();
          await refreshAllData();
          renderApp();
          showToast('Ingreso registrado correctamente.', 'success');
        } catch (err) {
          showToast(err.message || 'Error al guardar ingreso.', 'error');
        }
      });
    });

    // Exchange form interactions
    $('exc-src-cur').addEventListener('change', () => {
      if ($('exc-src-cur').value === $('exc-dst-cur').value) {
        $('exc-dst-cur').value = DB.CURRENCY_ORDER.find((c) => c !== $('exc-src-cur').value);
      }
      prepareExchangeForm();
    });
    $('exc-dst-cur').addEventListener('change', () => {
      if ($('exc-dst-cur').value === $('exc-src-cur').value) {
        $('exc-src-cur').value = DB.CURRENCY_ORDER.find((c) => c !== $('exc-dst-cur').value);
      }
      prepareExchangeForm();
    });
    $('exc-swap-btn').addEventListener('click', () => {
      const s = $('exc-src-cur').value;
      const d = $('exc-dst-cur').value;
      $('exc-src-cur').value = d;
      $('exc-dst-cur').value = s;
      prepareExchangeForm();
    });
    $('exc-src-amount').addEventListener('input', recalcExchangeDest);
    $('exc-rate').addEventListener('input', recalcExchangeDest);
    $('exc-dst-amount').addEventListener('input', recalcExchangeRateFromDest);

    $('form-exchange').addEventListener('submit', async (e) => {
      e.preventDefault();
      const srcCur = $('exc-src-cur').value;
      const dstCur = $('exc-dst-cur').value;
      const srcAmountEl = $('exc-src-amount');
      const dstAmountEl = $('exc-dst-amount');
      const rateEl = $('exc-rate');

      const srcAmount = Number(srcAmountEl.value);
      const dstAmount = Number(dstAmountEl.value);
      const rateUsed = Number(rateEl.value);

      if (srcCur === dstCur) {
        showToast('Selecciona monedas distintas para el cambio.', 'error');
        return;
      }
      if (!srcAmountEl.value.trim() || !Number.isFinite(srcAmount) || srcAmount <= 0) {
        flagInputError(srcAmountEl);
        showToast('Ingresa el monto entregado mayor a 0.', 'error');
        return;
      }
      if (!rateEl.value.trim() || !Number.isFinite(rateUsed) || rateUsed <= 0) {
        flagInputError(rateEl);
        showToast('Ingresa una tasa válida mayor a 0.', 'error');
        return;
      }
      if (!dstAmountEl.value.trim() || !Number.isFinite(dstAmount) || dstAmount <= 0) {
        flagInputError(dstAmountEl);
        showToast('Ingresa el monto destino mayor a 0.', 'error');
        return;
      }

      const srcShort = DB.CURRENCIES[srcCur].short;
      const dstShort = DB.CURRENCIES[dstCur].short;
      const rateLabel =
        state.excMode === 'mul'
          ? `1 ${srcShort} = ${rateUsed} ${dstShort}`
          : `1 ${dstShort} = ${rateUsed} ${srcShort}`;

      await withSaveLock($('exc-submit-btn'), async () => {
        try {
          await DB.addExchange({
            sourceCurrency: srcCur,
            sourceAmount: srcAmount,
            destCurrency: dstCur,
            destAmount: dstAmount,
            rateUsed,
            rateLabel,
            note: $('exc-note').value
          });
          srcAmountEl.value = '';
          dstAmountEl.value = '';
          $('exc-note').value = '';
          closeMovementModal();
          await refreshAllData();
          renderApp();
          showToast('Cambio registrado entre cuentas.', 'success');
        } catch (err) {
          showToast(err.message || 'No se pudo registrar el cambio.', 'error');
        }
      });
    });

    // Deudas view & modal
    $('debt-direction-tabs').addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      state.debtTab = btn.dataset.dir;
      renderDeudas();
    });
    $('debt-add-btn').addEventListener('click', openDebtModal);
    $('debt-modal-close').addEventListener('click', closeDebtModal);
    $('debt-modal').addEventListener('click', (e) => {
      if (e.target === $('debt-modal')) closeDebtModal();
    });
    $('debt-form-dir-group').addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      state.debtForm.direction = btn.dataset.dir;
      document.querySelectorAll('#debt-form-dir-group .seg-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.dir === state.debtForm.direction);
      });
    });
    $('debt-currency-group').addEventListener('click', (e) => {
      const btn = e.target.closest('.cur-btn');
      if (!btn) return;
      state.debtForm.currency = btn.dataset.cur;
      document.querySelectorAll('#debt-currency-group .cur-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.cur === state.debtForm.currency);
      });
    });

    $('form-debt').addEventListener('submit', async (e) => {
      e.preventDefault();
      const personEl = $('debt-person');
      const amountEl = $('debt-amount');
      const person = personEl.value.trim();
      const amount = Number(amountEl.value);

      if (!person) {
        flagInputError(personEl);
        showToast('Ingresa el nombre de la persona.', 'error');
        return;
      }
      if (!amountEl.value.trim() || !Number.isFinite(amount) || amount <= 0) {
        flagInputError(amountEl);
        showToast('Ingresa un monto mayor a 0.', 'error');
        return;
      }

      await withSaveLock($('debt-submit-btn'), async () => {
        try {
          await DB.addDebt({
            direction: state.debtForm.direction,
            person,
            currency: state.debtForm.currency,
            amount,
            note: $('debt-note').value
          });
          state.debtTab = state.debtForm.direction;
          closeDebtModal();
          await refreshAllData();
          renderApp();
          showToast('Deuda registrada correctamente.', 'success');
        } catch (err) {
          showToast(err.message || 'No se pudo guardar la deuda.', 'error');
        }
      });
    });

    $('debts-list').addEventListener('click', (e) => {
      const settleBtn = e.target.closest('[data-settle-debt]');
      if (settleBtn) {
        const id = settleBtn.dataset.settleDebt;
        const debt = state.debts.find((d) => d.id === id);
        if (!debt) return;
        const actionDesc =
          debt.direction === 'receivable'
            ? `Se sumarán ${formatMoney(debt.amount, debt.currency, false)} a tu cuenta de ${DB.CURRENCIES[debt.currency].name}.`
            : `Se descontarán ${formatMoney(debt.amount, debt.currency, false)} de tu cuenta de ${DB.CURRENCIES[debt.currency].name}.`;
        openConfirm(
          'Saldar deuda',
          `¿Marcar como pagada la deuda con ${debt.person}? ${actionDesc}`,
          'Saldar ahora',
          'btn-primary',
          async () => {
            try {
              await DB.settleDebt(id);
              await refreshAllData();
              renderApp();
              showToast('Deuda saldada y cuenta actualizada.', 'success');
            } catch (err) {
              showToast(err.message || 'No se pudo saldar la deuda.', 'error');
            }
          }
        );
        return;
      }

      const delBtn = e.target.closest('[data-del-debt]');
      if (delBtn) {
        const id = delBtn.dataset.delDebt;
        openConfirm(
          'Eliminar registro de deuda',
          'Se eliminará este registro de la lista de deudas (no modifica saldos de cuentas).',
          'Eliminar',
          'btn-coral',
          async () => {
            await DB.deleteDebt(id);
            await refreshAllData();
            renderApp();
            showToast('Registro de deuda eliminado.', 'info');
          }
        );
      }
    });

    // Ajustes: Tasas, Calculadora, Categorías, Respaldo, Sesión
    $('rates-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const copEl = $('rate-COP');
      const vesEl = $('rate-VES');
      const usdtEl = $('rate-USDT');
      const cop = Number(copEl.value);
      const ves = Number(vesEl.value);
      const usdt = Number(usdtEl.value);

      if (!Number.isFinite(cop) || cop <= 0) {
        flagInputError(copEl);
        showToast('Ingresa una tasa válida para COP.', 'error');
        return;
      }
      if (!Number.isFinite(ves) || ves <= 0) {
        flagInputError(vesEl);
        showToast('Ingresa una tasa válida para Bolívares.', 'error');
        return;
      }
      if (!Number.isFinite(usdt) || usdt <= 0) {
        flagInputError(usdtEl);
        showToast('Ingresa una tasa válida para USDT.', 'error');
        return;
      }

      await withSaveLock($('rates-save-btn'), async () => {
        await DB.updateSettings({ rates: { USD: 1, COP: cop, VES: ves, USDT: usdt } });
        await refreshAllData();
        renderApp();
        showToast('Tasas de referencia actualizadas.', 'success');
      });
    });

    $('calc-amount').addEventListener('input', renderCalculator);
    $('calc-from').addEventListener('change', renderCalculator);
    $('calc-to').addEventListener('change', renderCalculator);
    $('calc-swap-btn').addEventListener('click', () => {
      const f = $('calc-from').value;
      const t = $('calc-to').value;
      $('calc-from').value = t;
      $('calc-to').value = f;
      renderCalculator();
    });

    $('settings-add-cat-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = $('settings-new-cat-input');
      const name = input.value.trim();
      if (!name) {
        flagInputError(input);
        showToast('Escribe el nombre de la categoría.', 'error');
        return;
      }
      await withSaveLock($('settings-new-cat-btn'), async () => {
        try {
          const cat = await DB.addCustomCategory(name);
          input.value = '';
          await refreshAllData();
          renderApp();
          showToast(`Categoría "${cat.name}" guardada.`, 'success');
        } catch (err) {
          flagInputError(input);
          showToast(err.message || 'No se pudo agregar la categoría.', 'error');
        }
      });
    });

    $('export-json-btn').addEventListener('click', async () => {
      try {
        const backup = await DB.exportBackup();
        const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const dateStr = new Date().toISOString().slice(0, 10);
        a.href = url;
        a.download = `cualto-respaldo-${dateStr}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        showToast('Respaldo JSON exportado.', 'success');
      } catch (err) {
        showToast(err.message || 'No se pudo exportar el respaldo.', 'error');
      }
    });

    $('import-json-input').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        await DB.importBackup(parsed);
        await refreshAllData();
        routeView();
        showToast('Respaldo importado correctamente.', 'success');
      } catch (err) {
        showToast(err.message || 'Archivo JSON inválido.', 'error');
      }
    });

    $('logout-btn').addEventListener('click', async () => {
      await DB.logout();
      await refreshAllData();
      routeView();
      showToast('Sesión cerrada. Tus datos siguen guardados en el dispositivo.', 'info');
    });

    $('reset-data-btn').addEventListener('click', () => {
      openConfirm(
        'Reiniciar todos los datos',
        'Esta acción borrará permanentemente tus cuentas, movimientos, categorías personalizadas, deudas y usuario local.',
        'Borrar todo',
        'btn-coral',
        async () => {
          await DB.resetAllData();
          $('auth-email').value = '';
          $('auth-password').value = '';
          $('auth-password-confirm').value = '';
          await refreshAllData();
          routeView();
          showToast('Todos los datos fueron reiniciados.', 'info');
        }
      );
    });

    // Confirmation modal buttons
    $('confirm-cancel-btn').addEventListener('click', closeConfirm);
    $('confirm-modal').addEventListener('click', (e) => {
      if (e.target === $('confirm-modal')) closeConfirm();
    });
    $('confirm-ok-btn').addEventListener('click', async () => {
      const cb = state.confirmCallback;
      closeConfirm();
      if (typeof cb === 'function') {
        await cb();
      }
    });
  }

  async function bootstrap() {
    updateOnlineBadge();
    registerServiceWorker();
    bindEvents();

    // Pre-hydrate fast localStorage snapshot to avoid flicker
    const fast = DB.getFastSessionSnapshot();
    state.auth = {
      hasAccount: fast.hasAccount,
      loggedIn: fast.loggedIn,
      setupCompleted: fast.setupCompleted,
      email: fast.email
    };
    if (fast.prefs) {
      state.settings = {
        displayCurrency: fast.prefs.displayCurrency || 'USD',
        hideBalances: Boolean(fast.prefs.hideBalances),
        rates: { ...DB.DEFAULT_RATES, ...(fast.prefs.rates || {}) }
      };
    }

    try {
      await DB.init();
      await refreshAllData();
      routeView();
    } catch (err) {
      showToast(err.message || 'Error al inicializar almacenamiento local.', 'error');
    }
  }

  document.addEventListener('DOMContentLoaded', bootstrap);
})(window, window.CualtoDB);
