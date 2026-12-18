(function (global) {
  'use strict';

  const DB_NAME = 'cualto_db';
  const DB_VERSION = 1;

  const LS_KEYS = {
    SESSION: 'cualto_session',
    AUTH: 'cualto_auth',
    PREFS: 'cualto_prefs'
  };

  const CURRENCY_ORDER = ['USD', 'USDT', 'COP', 'VES'];

  const CURRENCIES = {
    USD: {
      code: 'USD',
      name: 'Dólares',
      short: 'USD',
      symbol: '$',
      decimals: 2,
      accent: 'emerald'
    },
    USDT: {
      code: 'USDT',
      name: 'USDT',
      short: 'USDT',
      symbol: '₮',
      decimals: 2,
      accent: 'amber'
    },
    COP: {
      code: 'COP',
      name: 'Pesos colombianos',
      short: 'COP',
      symbol: 'COP$',
      decimals: 0,
      accent: 'blue'
    },
    VES: {
      code: 'VES',
      name: 'Bolívares',
      short: 'Bs',
      symbol: 'Bs',
      decimals: 2,
      accent: 'slate'
    }
  };

  const DEFAULT_RATES = {
    USD: 1,
    USDT: 1.0,
    COP: 4200,
    VES: 50
  };

  const DEFAULT_CATEGORIES = [
    { id: 'cat_hogar', name: 'Hogar', isDefault: true, color: '#f59e0b' },
    { id: 'cat_pasaje', name: 'Pasaje', isDefault: true, color: '#3b82f6' },
    { id: 'cat_comida', name: 'Comida', isDefault: true, color: '#ef4444' },
    { id: 'cat_emergencia', name: 'Emergencia', isDefault: true, color: '#f97316' },
    { id: 'cat_otro', name: 'Otro', isDefault: true, color: '#94a3b8' }
  ];

  const EXPENSE_CLASSIFICATIONS = ['Necesario', 'Imprevisto', 'Capricho'];
  const INCOME_TYPES = ['Trabajo', 'Negocio', 'Sueldo', 'Ayuda familiar', 'Otro'];

  const CUSTOM_CATEGORY_PALETTE = [
    '#f59e0b',
    '#fb923c',
    '#38bdf8',
    '#a78bfa',
    '#f472b6',
    '#2dd4bf',
    '#facc15'
  ];

  let dbInstance = null;

  // Pure-JS SHA-256 so local password hashing works reliably offline on any origin
  function sha256(ascii) {
    function rightRotate(value, amount) {
      return (value >>> amount) | (value << (32 - amount));
    }

    const mathPow = Math.pow;
    const maxWord = mathPow(2, 32);
    let result = '';
    const words = [];
    const asciiBitLength = ascii.length * 8;

    const hash = [];
    const k = [];
    let primeCounter = 0;
    const isComposite = {};

    for (let candidate = 2; primeCounter < 64; candidate++) {
      if (!isComposite[candidate]) {
        for (let i = 0; i < 313; i += candidate) {
          isComposite[i] = candidate;
        }
        hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
        k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
      }
    }

    const bytes = unescape(encodeURIComponent(ascii));
    const byteLen = bytes.length;
    const bitLen = byteLen * 8;

    const padded = bytes + '\x80';
    let msg = padded;
    while ((msg.length % 64) !== 56) {
      msg += '\x00';
    }

    for (let i = 0; i < msg.length; i++) {
      const j = msg.charCodeAt(i);
      words[i >> 2] |= j << (((3 - i) % 4) * 8);
    }
    words[words.length] = (bitLen / maxWord) | 0;
    words[words.length] = bitLen | 0;

    for (let j = 0; j < words.length;) {
      const w = words.slice(j, (j += 16));
      const oldHash = hash.slice(0);

      for (let i = 0; i < 64; i++) {
        const w15 = w[i - 15];
        const w2 = w[i - 2];
        const a = hash[0];
        const e = hash[4];
        const temp1 =
          hash[7] +
          (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
          ((e & hash[5]) ^ (~e & hash[6])) +
          k[i] +
          (w[i] =
            i < 16
              ? w[i]
              : (w[i - 16] +
                  (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                  w[i - 7] +
                  (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
                0);
        const temp2 =
          (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
          ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));

        hash.unshift((temp1 + temp2) | 0);
        hash[4] = (hash[4] + temp1) | 0;
        hash.pop();
      }

      for (let i = 0; i < 8; i++) {
        hash[i] = (hash[i] + oldHash[i]) | 0;
      }
    }

    for (let i = 0; i < 8; i++) {
      for (let j = 3; j + 1; j--) {
        const b = (hash[i] >> (j * 8)) & 255;
        result += (b < 16 ? '0' : '') + b.toString(16);
      }
    }
    return result;
  }

  function generateSalt() {
    if (global.crypto && typeof global.crypto.getRandomValues === 'function') {
      const arr = new Uint8Array(16);
      global.crypto.getRandomValues(arr);
      return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
    }
    return Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  function generateId(prefix) {
    const p = prefix ? `${prefix}_` : '';
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return p + global.crypto.randomUUID();
    }
    return p + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
  }

  function hashPassword(password, salt) {
    return sha256(`${salt}::cualto::${password}`);
  }

  function readLS(key, fallback) {
    try {
      const raw = global.localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (_) {
      return fallback;
    }
  }

  function writeLS(key, value) {
    try {
      global.localStorage.setItem(key, JSON.stringify(value));
    } catch (_) {
      // Ignore quota errors if storage is restricted
    }
  }

  function roundNum(val, decimals) {
    const factor = Math.pow(10, decimals);
    return Math.round((Number(val) + Number.EPSILON) * factor) / factor;
  }

  function openDB() {
    if (dbInstance) return Promise.resolve(dbInstance);
    return new Promise((resolve, reject) => {
      const request = global.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;

        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('accounts')) {
          db.createObjectStore('accounts', { keyPath: 'currency' });
        }
        if (!db.objectStoreNames.contains('categories')) {
          db.createObjectStore('categories', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('movements')) {
          const movStore = db.createObjectStore('movements', { keyPath: 'id' });
          movStore.createIndex('createdAt', 'createdAt', { unique: false });
          movStore.createIndex('type', 'type', { unique: false });
        }
        if (!db.objectStoreNames.contains('debts')) {
          const debtStore = db.createObjectStore('debts', { keyPath: 'id' });
          debtStore.createIndex('direction', 'direction', { unique: false });
          debtStore.createIndex('status', 'status', { unique: false });
          debtStore.createIndex('createdAt', 'createdAt', { unique: false });
        }
      };

      request.onsuccess = (event) => {
        dbInstance = event.target.result;
        dbInstance.onversionchange = () => {
          dbInstance.close();
          dbInstance = null;
        };
        resolve(dbInstance);
      };

      request.onerror = () => {
        reject(request.error || new Error('No se pudo abrir IndexedDB'));
      };
    });
  }

  function reqToPromise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function txDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Error de transacción local'));
      tx.onabort = () => reject(tx.error || new Error('Transacción cancelada'));
    });
  }

  async function getMeta(key) {
    const db = await openDB();
    const tx = db.transaction('meta', 'readonly');
    const res = await reqToPromise(tx.objectStore('meta').get(key));
    return res || null;
  }

  async function setMeta(record) {
    const db = await openDB();
    const tx = db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put(record);
    await txDone(tx);
    return record;
  }

  async function seedDefaultsIfNeeded() {
    const db = await openDB();

    // Seed accounts
    const accTx = db.transaction('accounts', 'readwrite');
    const accStore = accTx.objectStore('accounts');
    const existingAccounts = await reqToPromise(accStore.getAll());
    const existingAccMap = new Map(existingAccounts.map((a) => [a.currency, a]));
    const now = new Date().toISOString();

    for (const code of CURRENCY_ORDER) {
      if (!existingAccMap.has(code)) {
        const info = CURRENCIES[code];
        accStore.put({
          currency: code,
          name: info.name,
          short: info.short,
          symbol: info.symbol,
          balance: 0,
          updatedAt: now
        });
      }
    }
    await txDone(accTx);

    // Seed categories
    const catTx = db.transaction('categories', 'readwrite');
    const catStore = catTx.objectStore('categories');
    const existingCats = await reqToPromise(catStore.getAll());
    if (existingCats.length === 0) {
      for (const cat of DEFAULT_CATEGORIES) {
        catStore.put({ ...cat, createdAt: now });
      }
    }
    await txDone(catTx);

    // Seed settings
    let settings = await getMeta('settings');
    const lsPrefs = readLS(LS_KEYS.PREFS, null);
    if (!settings) {
      settings = {
        key: 'settings',
        displayCurrency: (lsPrefs && lsPrefs.displayCurrency) || 'USD',
        hideBalances: Boolean(lsPrefs && lsPrefs.hideBalances),
        rates: (lsPrefs && lsPrefs.rates) ? { ...DEFAULT_RATES, ...lsPrefs.rates, USD: 1 } : { ...DEFAULT_RATES },
        updatedAt: now
      };
      await setMeta(settings);
    }
    writeLS(LS_KEYS.PREFS, {
      displayCurrency: settings.displayCurrency,
      hideBalances: settings.hideBalances,
      rates: settings.rates
    });

    // Reconcile auth & session between IDB and localStorage
    let auth = await getMeta('auth');
    const lsAuth = readLS(LS_KEYS.AUTH, null);
    if (!auth && lsAuth && lsAuth.email && lsAuth.passwordHash) {
      auth = { key: 'auth', ...lsAuth };
      await setMeta(auth);
    } else if (auth) {
      writeLS(LS_KEYS.AUTH, {
        email: auth.email,
        passwordHash: auth.passwordHash,
        salt: auth.salt,
        createdAt: auth.createdAt
      });
    }

    let session = await getMeta('session');
    const lsSession = readLS(LS_KEYS.SESSION, null);
    if (!session && lsSession) {
      session = { key: 'session', ...lsSession };
      await setMeta(session);
    } else if (!session) {
      session = {
        key: 'session',
        loggedIn: false,
        email: auth ? auth.email : null,
        setupCompleted: false,
        lastActiveAt: now
      };
      await setMeta(session);
    }
    writeLS(LS_KEYS.SESSION, {
      loggedIn: Boolean(session.loggedIn),
      email: session.email || null,
      setupCompleted: Boolean(session.setupCompleted),
      lastActiveAt: session.lastActiveAt || now
    });
  }

  async function init() {
    await openDB();
    await seedDefaultsIfNeeded();
    return getAuthStatus();
  }

  function getFastSessionSnapshot() {
    const auth = readLS(LS_KEYS.AUTH, null);
    const session = readLS(LS_KEYS.SESSION, null);
    const prefs = readLS(LS_KEYS.PREFS, null);
    return {
      hasAccount: Boolean(auth && auth.email && auth.passwordHash),
      loggedIn: Boolean(session && session.loggedIn),
      setupCompleted: Boolean(session && session.setupCompleted),
      email: (session && session.email) || (auth && auth.email) || null,
      prefs: prefs || {
        displayCurrency: 'USD',
        hideBalances: false,
        rates: { ...DEFAULT_RATES }
      }
    };
  }

  async function getAuthStatus() {
    const auth = await getMeta('auth');
    const session = await getMeta('session');
    return {
      hasAccount: Boolean(auth && auth.email && auth.passwordHash),
      loggedIn: Boolean(session && session.loggedIn),
      setupCompleted: Boolean(session && session.setupCompleted),
      email: (session && session.email) || (auth && auth.email) || null
    };
  }

  async function registerLocalUser(email, password) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPass = String(password || '');
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new Error('Ingresa un correo electrónico válido.');
    }
    if (cleanPass.length < 4) {
      throw new Error('La clave debe tener al menos 4 caracteres.');
    }

    const now = new Date().toISOString();
    const salt = generateSalt();
    const passwordHash = hashPassword(cleanPass, salt);

    const authRecord = {
      key: 'auth',
      email: cleanEmail,
      passwordHash,
      salt,
      createdAt: now
    };
    const sessionRecord = {
      key: 'session',
      loggedIn: true,
      email: cleanEmail,
      setupCompleted: false,
      lastActiveAt: now
    };

    const db = await openDB();
    const tx = db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put(authRecord);
    tx.objectStore('meta').put(sessionRecord);
    await txDone(tx);

    writeLS(LS_KEYS.AUTH, {
      email: cleanEmail,
      passwordHash,
      salt,
      createdAt: now
    });
    writeLS(LS_KEYS.SESSION, {
      loggedIn: true,
      email: cleanEmail,
      setupCompleted: false,
      lastActiveAt: now
    });

    return { email: cleanEmail, loggedIn: true, setupCompleted: false };
  }

  async function loginLocalUser(email, password) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPass = String(password || '');
    if (!cleanEmail || !cleanPass) {
      throw new Error('Ingresa tu correo y clave.');
    }

    let auth = await getMeta('auth');
    if (!auth) {
      const lsAuth = readLS(LS_KEYS.AUTH, null);
      if (lsAuth) auth = { key: 'auth', ...lsAuth };
    }
    if (!auth || !auth.email) {
      throw new Error('No hay una cuenta registrada en este dispositivo.');
    }

    const computedHash = hashPassword(cleanPass, auth.salt);
    if (auth.email !== cleanEmail || auth.passwordHash !== computedHash) {
      throw new Error('Correo o clave incorrectos.');
    }

    const existingSession = (await getMeta('session')) || readLS(LS_KEYS.SESSION, {}) || {};
    const now = new Date().toISOString();
    const sessionRecord = {
      key: 'session',
      loggedIn: true,
      email: auth.email,
      setupCompleted: Boolean(existingSession.setupCompleted),
      lastActiveAt: now
    };
    await setMeta(sessionRecord);
    writeLS(LS_KEYS.SESSION, {
      loggedIn: true,
      email: auth.email,
      setupCompleted: Boolean(existingSession.setupCompleted),
      lastActiveAt: now
    });

    return sessionRecord;
  }

  async function logout() {
    const existingSession = (await getMeta('session')) || {};
    const now = new Date().toISOString();
    const sessionRecord = {
      key: 'session',
      loggedIn: false,
      email: existingSession.email || null,
      setupCompleted: Boolean(existingSession.setupCompleted),
      lastActiveAt: now
    };
    await setMeta(sessionRecord);
    writeLS(LS_KEYS.SESSION, {
      loggedIn: false,
      email: sessionRecord.email,
      setupCompleted: sessionRecord.setupCompleted,
      lastActiveAt: now
    });
    return sessionRecord;
  }

  async function completeInitialBalances(balancesMap) {
    const db = await openDB();
    const now = new Date().toISOString();

    const tx = db.transaction(['accounts', 'meta'], 'readwrite');
    const accStore = tx.objectStore('accounts');
    const metaStore = tx.objectStore('meta');

    for (const code of CURRENCY_ORDER) {
      const rawVal = balancesMap && balancesMap[code] !== undefined ? Number(balancesMap[code]) : 0;
      if (!Number.isFinite(rawVal) || rawVal < 0) {
        throw new Error(`El saldo inicial de ${CURRENCIES[code].name} debe ser un número mayor o igual a 0.`);
      }
      const info = CURRENCIES[code];
      accStore.put({
        currency: code,
        name: info.name,
        short: info.short,
        symbol: info.symbol,
        balance: roundNum(rawVal, info.decimals === 0 ? 0 : 2),
        updatedAt: now
      });
    }

    const session = (await reqToPromise(metaStore.get('session'))) || readLS(LS_KEYS.SESSION, {}) || {};
    const updatedSession = {
      key: 'session',
      loggedIn: true,
      email: session.email || null,
      setupCompleted: true,
      lastActiveAt: now
    };
    metaStore.put(updatedSession);
    await txDone(tx);

    writeLS(LS_KEYS.SESSION, {
      loggedIn: true,
      email: updatedSession.email,
      setupCompleted: true,
      lastActiveAt: now
    });

    return updatedSession;
  }

  async function getSettings() {
    let settings = await getMeta('settings');
    if (!settings) {
      await seedDefaultsIfNeeded();
      settings = await getMeta('settings');
    }
    return {
      displayCurrency: CURRENCIES[settings.displayCurrency] ? settings.displayCurrency : 'USD',
      hideBalances: Boolean(settings.hideBalances),
      rates: {
        USD: 1,
        USDT: Number(settings.rates && settings.rates.USDT) > 0 ? Number(settings.rates.USDT) : DEFAULT_RATES.USDT,
        COP: Number(settings.rates && settings.rates.COP) > 0 ? Number(settings.rates.COP) : DEFAULT_RATES.COP,
        VES: Number(settings.rates && settings.rates.VES) > 0 ? Number(settings.rates.VES) : DEFAULT_RATES.VES
      },
      updatedAt: settings.updatedAt
    };
  }

  async function updateSettings(partial) {
    const current = await getSettings();
    const nextRates = {
      USD: 1,
      USDT: partial.rates && partial.rates.USDT !== undefined ? Number(partial.rates.USDT) : current.rates.USDT,
      COP: partial.rates && partial.rates.COP !== undefined ? Number(partial.rates.COP) : current.rates.COP,
      VES: partial.rates && partial.rates.VES !== undefined ? Number(partial.rates.VES) : current.rates.VES
    };

    if (!(nextRates.USDT > 0) || !(nextRates.COP > 0) || !(nextRates.VES > 0)) {
      throw new Error('Todas las tasas deben ser mayores a cero.');
    }

    const updated = {
      key: 'settings',
      displayCurrency:
        partial.displayCurrency && CURRENCIES[partial.displayCurrency]
          ? partial.displayCurrency
          : current.displayCurrency,
      hideBalances:
        partial.hideBalances !== undefined ? Boolean(partial.hideBalances) : current.hideBalances,
      rates: nextRates,
      updatedAt: new Date().toISOString()
    };

    await setMeta(updated);
    writeLS(LS_KEYS.PREFS, {
      displayCurrency: updated.displayCurrency,
      hideBalances: updated.hideBalances,
      rates: updated.rates
    });
    return updated;
  }

  function convertAmount(amount, fromCurrency, toCurrency, rates) {
    const val = Number(amount) || 0;
    if (fromCurrency === toCurrency) return val;
    const r = rates || DEFAULT_RATES;
    const fromRate = fromCurrency === 'USD' ? 1 : Number(r[fromCurrency]) || 1;
    const toRate = toCurrency === 'USD' ? 1 : Number(r[toCurrency]) || 1;
    const inUsd = val / fromRate;
    return inUsd * toRate;
  }

  async function getAccounts() {
    const db = await openDB();
    const tx = db.transaction('accounts', 'readonly');
    const all = await reqToPromise(tx.objectStore('accounts').getAll());
    const map = new Map(all.map((a) => [a.currency, a]));
    return CURRENCY_ORDER.map((code) => {
      return (
        map.get(code) || {
          currency: code,
          name: CURRENCIES[code].name,
          short: CURRENCIES[code].short,
          symbol: CURRENCIES[code].symbol,
          balance: 0,
          updatedAt: new Date().toISOString()
        }
      );
    });
  }

  async function getCategories() {
    const db = await openDB();
    const tx = db.transaction('categories', 'readonly');
    const all = await reqToPromise(tx.objectStore('categories').getAll());
    // Ensure default order first, then custom alphabetically
    const defaultOrder = new Map(DEFAULT_CATEGORIES.map((c, idx) => [c.id, idx]));
    return all.sort((a, b) => {
      const aDef = defaultOrder.has(a.id);
      const bDef = defaultOrder.has(b.id);
      if (aDef && bDef) return defaultOrder.get(a.id) - defaultOrder.get(b.id);
      if (aDef) return -1;
      if (bDef) return 1;
      return a.name.localeCompare(b.name, 'es');
    });
  }

  async function addCustomCategory(name) {
    const clean = String(name || '').trim().replace(/\s+/g, ' ');
    if (!clean) {
      throw new Error('Escribe un nombre para la categoría.');
    }
    if (clean.length > 24) {
      throw new Error('El nombre de la categoría es muy largo (máx. 24 caracteres).');
    }
    const normalized = clean.toLowerCase();
    if (normalized === 'ahorro' || normalized === 'ahorros') {
      throw new Error('Los ahorros no pueden registrarse como categoría de gasto.');
    }

    const existing = await getCategories();
    const duplicate = existing.find((c) => c.name.toLowerCase() === normalized);
    if (duplicate) {
      return duplicate;
    }

    const customCount = existing.filter((c) => !c.isDefault).length;
    const color = CUSTOM_CATEGORY_PALETTE[customCount % CUSTOM_CATEGORY_PALETTE.length];
    const record = {
      id: generateId('cat'),
      name: clean,
      isDefault: false,
      color,
      createdAt: new Date().toISOString()
    };

    const db = await openDB();
    const tx = db.transaction('categories', 'readwrite');
    tx.objectStore('categories').put(record);
    await txDone(tx);
    return record;
  }

  async function getMovements() {
    const db = await openDB();
    const tx = db.transaction('movements', 'readonly');
    const all = await reqToPromise(tx.objectStore('movements').getAll());
    return all.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  async function addExpense({ currency, amount, categoryId, categoryName, classification, rateUsed, note, createdAt }) {
    if (!CURRENCIES[currency]) throw new Error('Selecciona una cuenta válida.');
    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      throw new Error('El monto del gasto debe ser mayor a 0.');
    }
    const numRate = Number(rateUsed);
    if (!Number.isFinite(numRate) || numRate <= 0) {
      throw new Error('La tasa aplicada debe ser mayor a 0.');
    }
    if (!categoryId || !categoryName) {
      throw new Error('Selecciona una categoría.');
    }
    if (!EXPENSE_CLASSIFICATIONS.includes(classification)) {
      throw new Error('Selecciona una clasificación válida (Necesario, Imprevisto o Capricho).');
    }

    const decimals = CURRENCIES[currency].decimals === 0 ? 0 : 2;
    const cleanAmount = roundNum(numAmount, decimals);
    const usdEquivalent = roundNum(cleanAmount / numRate, 6);
    const now = createdAt || new Date().toISOString();

    const movement = {
      id: generateId('mov'),
      type: 'expense',
      currency,
      amount: cleanAmount,
      categoryId,
      categoryName: String(categoryName).trim(),
      classification,
      rateUsed: numRate,
      usdEquivalent,
      note: String(note || '').trim(),
      createdAt: now
    };

    const db = await openDB();
    const tx = db.transaction(['accounts', 'movements'], 'readwrite');
    const accStore = tx.objectStore('accounts');
    const movStore = tx.objectStore('movements');

    const acc = await reqToPromise(accStore.get(currency));
    const currentBal = acc ? Number(acc.balance) : 0;
    accStore.put({
      ...(acc || {
        currency,
        name: CURRENCIES[currency].name,
        short: CURRENCIES[currency].short,
        symbol: CURRENCIES[currency].symbol
      }),
      balance: roundNum(currentBal - cleanAmount, decimals),
      updatedAt: now
    });
    movStore.put(movement);

    await txDone(tx);
    return movement;
  }

  async function addIncome({ currency, amount, incomeType, rateUsed, note, createdAt }) {
    if (!CURRENCIES[currency]) throw new Error('Selecciona una cuenta válida.');
    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      throw new Error('El monto del ingreso debe ser mayor a 0.');
    }
    const numRate = Number(rateUsed);
    if (!Number.isFinite(numRate) || numRate <= 0) {
      throw new Error('La tasa referencial debe ser mayor a 0.');
    }
    if (!INCOME_TYPES.includes(incomeType)) {
      throw new Error('Selecciona un tipo de ingreso válido.');
    }

    const decimals = CURRENCIES[currency].decimals === 0 ? 0 : 2;
    const cleanAmount = roundNum(numAmount, decimals);
    const usdEquivalent = roundNum(cleanAmount / numRate, 6);
    const now = createdAt || new Date().toISOString();

    const movement = {
      id: generateId('mov'),
      type: 'income',
      currency,
      amount: cleanAmount,
      incomeType,
      rateUsed: numRate,
      usdEquivalent,
      note: String(note || '').trim(),
      createdAt: now
    };

    const db = await openDB();
    const tx = db.transaction(['accounts', 'movements'], 'readwrite');
    const accStore = tx.objectStore('accounts');
    const movStore = tx.objectStore('movements');

    const acc = await reqToPromise(accStore.get(currency));
    const currentBal = acc ? Number(acc.balance) : 0;
    accStore.put({
      ...(acc || {
        currency,
        name: CURRENCIES[currency].name,
        short: CURRENCIES[currency].short,
        symbol: CURRENCIES[currency].symbol
      }),
      balance: roundNum(currentBal + cleanAmount, decimals),
      updatedAt: now
    });
    movStore.put(movement);

    await txDone(tx);
    return movement;
  }

  async function addExchange({ sourceCurrency, sourceAmount, destCurrency, destAmount, rateUsed, rateLabel, note, createdAt }) {
    if (!CURRENCIES[sourceCurrency] || !CURRENCIES[destCurrency]) {
      throw new Error('Selecciona cuentas válidas para el cambio.');
    }
    if (sourceCurrency === destCurrency) {
      throw new Error('La cuenta origen y destino deben ser distintas.');
    }

    const numSrc = Number(sourceAmount);
    const numDst = Number(destAmount);
    const numRate = Number(rateUsed);

    if (!Number.isFinite(numSrc) || numSrc <= 0) {
      throw new Error('El monto entregado debe ser mayor a 0.');
    }
    if (!Number.isFinite(numDst) || numDst <= 0) {
      throw new Error('El monto destino debe ser mayor a 0.');
    }
    if (!Number.isFinite(numRate) || numRate <= 0) {
      throw new Error('La tasa de cambio debe ser mayor a 0.');
    }

    const srcDec = CURRENCIES[sourceCurrency].decimals === 0 ? 0 : 2;
    const dstDec = CURRENCIES[destCurrency].decimals === 0 ? 0 : 2;
    const cleanSrc = roundNum(numSrc, srcDec);
    const cleanDst = roundNum(numDst, dstDec);
    const now = createdAt || new Date().toISOString();

    const settings = await getSettings();
    const usdEquivalent = roundNum(convertAmount(cleanSrc, sourceCurrency, 'USD', settings.rates), 6);

    const movement = {
      id: generateId('mov'),
      type: 'exchange',
      sourceCurrency,
      sourceAmount: cleanSrc,
      destCurrency,
      destAmount: cleanDst,
      rateUsed: numRate,
      rateLabel: String(rateLabel || '').trim(),
      usdEquivalent,
      note: String(note || '').trim(),
      createdAt: now
    };

    const db = await openDB();
    const tx = db.transaction(['accounts', 'movements'], 'readwrite');
    const accStore = tx.objectStore('accounts');
    const movStore = tx.objectStore('movements');

    const srcAcc = await reqToPromise(accStore.get(sourceCurrency));
    const dstAcc = await reqToPromise(accStore.get(destCurrency));

    accStore.put({
      ...(srcAcc || {
        currency: sourceCurrency,
        name: CURRENCIES[sourceCurrency].name,
        short: CURRENCIES[sourceCurrency].short,
        symbol: CURRENCIES[sourceCurrency].symbol
      }),
      balance: roundNum((srcAcc ? Number(srcAcc.balance) : 0) - cleanSrc, srcDec),
      updatedAt: now
    });

    accStore.put({
      ...(dstAcc || {
        currency: destCurrency,
        name: CURRENCIES[destCurrency].name,
        short: CURRENCIES[destCurrency].short,
        symbol: CURRENCIES[destCurrency].symbol
      }),
      balance: roundNum((dstAcc ? Number(dstAcc.balance) : 0) + cleanDst, dstDec),
      updatedAt: now
    });

    movStore.put(movement);
    await txDone(tx);
    return movement;
  }

  async function deleteMovement(id) {
    const db = await openDB();
    const tx = db.transaction(['accounts', 'movements'], 'readwrite');
    const accStore = tx.objectStore('accounts');
    const movStore = tx.objectStore('movements');

    const mov = await reqToPromise(movStore.get(id));
    if (!mov) {
      throw new Error('El movimiento ya no existe.');
    }

    const now = new Date().toISOString();

    if (mov.type === 'expense') {
      const dec = CURRENCIES[mov.currency].decimals === 0 ? 0 : 2;
      const acc = await reqToPromise(accStore.get(mov.currency));
      if (acc) {
        acc.balance = roundNum(Number(acc.balance) + Number(mov.amount), dec);
        acc.updatedAt = now;
        accStore.put(acc);
      }
    } else if (mov.type === 'income') {
      const dec = CURRENCIES[mov.currency].decimals === 0 ? 0 : 2;
      const acc = await reqToPromise(accStore.get(mov.currency));
      if (acc) {
        acc.balance = roundNum(Number(acc.balance) - Number(mov.amount), dec);
        acc.updatedAt = now;
        accStore.put(acc);
      }
    } else if (mov.type === 'exchange') {
      const srcDec = CURRENCIES[mov.sourceCurrency].decimals === 0 ? 0 : 2;
      const dstDec = CURRENCIES[mov.destCurrency].decimals === 0 ? 0 : 2;
      const srcAcc = await reqToPromise(accStore.get(mov.sourceCurrency));
      const dstAcc = await reqToPromise(accStore.get(mov.destCurrency));
      if (srcAcc) {
        srcAcc.balance = roundNum(Number(srcAcc.balance) + Number(mov.sourceAmount), srcDec);
        srcAcc.updatedAt = now;
        accStore.put(srcAcc);
      }
      if (dstAcc) {
        dstAcc.balance = roundNum(Number(dstAcc.balance) - Number(mov.destAmount), dstDec);
        dstAcc.updatedAt = now;
        accStore.put(dstAcc);
      }
    }

    movStore.delete(id);
    await txDone(tx);
    return mov;
  }

  async function getDebts() {
    const db = await openDB();
    const tx = db.transaction('debts', 'readonly');
    const all = await reqToPromise(tx.objectStore('debts').getAll());
    return all.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }

  async function addDebt({ direction, person, currency, amount, note }) {
    if (direction !== 'receivable' && direction !== 'payable') {
      throw new Error('Tipo de deuda inválido.');
    }
    const cleanPerson = String(person || '').trim();
    if (!cleanPerson) {
      throw new Error('Ingresa el nombre de la persona o entidad.');
    }
    if (!CURRENCIES[currency]) {
      throw new Error('Selecciona una moneda válida.');
    }
    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      throw new Error('El monto debe ser mayor a 0.');
    }

    const dec = CURRENCIES[currency].decimals === 0 ? 0 : 2;
    const record = {
      id: generateId('debt'),
      direction,
      person: cleanPerson,
      currency,
      amount: roundNum(numAmount, dec),
      note: String(note || '').trim(),
      status: 'pending',
      settledAt: null,
      createdAt: new Date().toISOString()
    };

    const db = await openDB();
    const tx = db.transaction('debts', 'readwrite');
    tx.objectStore('debts').put(record);
    await txDone(tx);
    return record;
  }

  async function settleDebt(id) {
    const db = await openDB();
    const tx = db.transaction(['debts', 'accounts'], 'readwrite');
    const debtStore = tx.objectStore('debts');
    const accStore = tx.objectStore('accounts');

    const debt = await reqToPromise(debtStore.get(id));
    if (!debt) {
      throw new Error('Registro de deuda no encontrado.');
    }
    if (debt.status === 'paid') {
      throw new Error('Esta deuda ya fue saldada.');
    }

    const now = new Date().toISOString();
    const dec = CURRENCIES[debt.currency].decimals === 0 ? 0 : 2;
    const acc = await reqToPromise(accStore.get(debt.currency));
    const currentBal = acc ? Number(acc.balance) : 0;
    const delta = debt.direction === 'receivable' ? Number(debt.amount) : -Number(debt.amount);

    accStore.put({
      ...(acc || {
        currency: debt.currency,
        name: CURRENCIES[debt.currency].name,
        short: CURRENCIES[debt.currency].short,
        symbol: CURRENCIES[debt.currency].symbol
      }),
      balance: roundNum(currentBal + delta, dec),
      updatedAt: now
    });

    const updatedDebt = {
      ...debt,
      status: 'paid',
      settledAt: now
    };
    debtStore.put(updatedDebt);
    await txDone(tx);
    return updatedDebt;
  }

  async function deleteDebt(id) {
    const db = await openDB();
    const tx = db.transaction('debts', 'readwrite');
    tx.objectStore('debts').delete(id);
    await txDone(tx);
  }

  async function exportBackup() {
    const [auth, session, settings, accounts, categories, movements, debts] = await Promise.all([
      getMeta('auth'),
      getMeta('session'),
      getSettings(),
      getAccounts(),
      getCategories(),
      getMovements(),
      getDebts()
    ]);

    return {
      app: 'Cualto',
      version: 1,
      exportedAt: new Date().toISOString(),
      data: {
        auth: auth || null,
        session: session || null,
        settings,
        accounts,
        categories,
        movements,
        debts
      }
    };
  }

  async function importBackup(payload) {
    if (!payload || typeof payload !== 'object' || payload.app !== 'Cualto' || !payload.data) {
      throw new Error('El archivo no es un respaldo válido de Cualto.');
    }

    const { auth, session, settings, accounts, categories, movements, debts } = payload.data;
    if (!Array.isArray(accounts) || !Array.isArray(categories) || !Array.isArray(movements) || !Array.isArray(debts)) {
      throw new Error('El respaldo tiene datos incompletos o dañados.');
    }

    const now = new Date().toISOString();
    const db = await openDB();
    const tx = db.transaction(['meta', 'accounts', 'categories', 'movements', 'debts'], 'readwrite');

    const metaStore = tx.objectStore('meta');
    const accStore = tx.objectStore('accounts');
    const catStore = tx.objectStore('categories');
    const movStore = tx.objectStore('movements');
    const debtStore = tx.objectStore('debts');

    accStore.clear();
    catStore.clear();
    movStore.clear();
    debtStore.clear();

    const accByCode = new Map(accounts.map((a) => [a.currency, a]));
    for (const code of CURRENCY_ORDER) {
      const incoming = accByCode.get(code);
      const info = CURRENCIES[code];
      const bal = incoming && Number.isFinite(Number(incoming.balance)) ? Number(incoming.balance) : 0;
      accStore.put({
        currency: code,
        name: info.name,
        short: info.short,
        symbol: info.symbol,
        balance: roundNum(bal, info.decimals === 0 ? 0 : 2),
        updatedAt: (incoming && incoming.updatedAt) || now
      });
    }

    const seenCats = new Set();
    for (const cat of categories) {
      if (!cat || !cat.id || !cat.name) continue;
      const lower = String(cat.name).trim().toLowerCase();
      if (lower === 'ahorro' || lower === 'ahorros' || seenCats.has(lower)) continue;
      seenCats.add(lower);
      catStore.put({
        id: String(cat.id),
        name: String(cat.name).trim(),
        isDefault: Boolean(cat.isDefault),
        color: cat.color || '#f59e0b',
        createdAt: cat.createdAt || now
      });
    }
    for (const def of DEFAULT_CATEGORIES) {
      if (!seenCats.has(def.name.toLowerCase())) {
        catStore.put({ ...def, createdAt: now });
      }
    }

    for (const mov of movements) {
      if (!mov || !mov.id || !mov.type) continue;
      movStore.put(mov);
    }

    for (const debt of debts) {
      if (!debt || !debt.id || !debt.person) continue;
      debtStore.put(debt);
    }

    const cleanSettings = {
      key: 'settings',
      displayCurrency: settings && CURRENCIES[settings.displayCurrency] ? settings.displayCurrency : 'USD',
      hideBalances: Boolean(settings && settings.hideBalances),
      rates: {
        USD: 1,
        USDT: Number(settings && settings.rates && settings.rates.USDT) > 0 ? Number(settings.rates.USDT) : DEFAULT_RATES.USDT,
        COP: Number(settings && settings.rates && settings.rates.COP) > 0 ? Number(settings.rates.COP) : DEFAULT_RATES.COP,
        VES: Number(settings && settings.rates && settings.rates.VES) > 0 ? Number(settings.rates.VES) : DEFAULT_RATES.VES
      },
      updatedAt: now
    };
    metaStore.put(cleanSettings);

    // Keep current logged-in local user if imported backup has none, or restore exported auth
    const currentAuth = await reqToPromise(metaStore.get('auth'));
    const nextAuth = auth && auth.email && auth.passwordHash ? { key: 'auth', ...auth } : currentAuth;
    if (nextAuth) {
      metaStore.put(nextAuth);
      writeLS(LS_KEYS.AUTH, {
        email: nextAuth.email,
        passwordHash: nextAuth.passwordHash,
        salt: nextAuth.salt,
        createdAt: nextAuth.createdAt
      });
    }

    const nextSession = {
      key: 'session',
      loggedIn: true,
      email: (nextAuth && nextAuth.email) || (session && session.email) || null,
      setupCompleted: true,
      lastActiveAt: now
    };
    metaStore.put(nextSession);

    await txDone(tx);

    writeLS(LS_KEYS.SESSION, {
      loggedIn: true,
      email: nextSession.email,
      setupCompleted: true,
      lastActiveAt: now
    });
    writeLS(LS_KEYS.PREFS, {
      displayCurrency: cleanSettings.displayCurrency,
      hideBalances: cleanSettings.hideBalances,
      rates: cleanSettings.rates
    });

    return true;
  }

  async function resetAllData() {
    const db = await openDB();
    const tx = db.transaction(['meta', 'accounts', 'categories', 'movements', 'debts'], 'readwrite');
    tx.objectStore('meta').clear();
    tx.objectStore('accounts').clear();
    tx.objectStore('categories').clear();
    tx.objectStore('movements').clear();
    tx.objectStore('debts').clear();
    await txDone(tx);

    try {
      global.localStorage.removeItem(LS_KEYS.SESSION);
      global.localStorage.removeItem(LS_KEYS.AUTH);
      global.localStorage.removeItem(LS_KEYS.PREFS);
    } catch (_) {
      // Ignore storage access errors
    }

    await seedDefaultsIfNeeded();
    return getAuthStatus();
  }

  global.CualtoDB = {
    CURRENCY_ORDER,
    CURRENCIES,
    DEFAULT_RATES,
    EXPENSE_CLASSIFICATIONS,
    INCOME_TYPES,
    init,
    getFastSessionSnapshot,
    getAuthStatus,
    registerLocalUser,
    loginLocalUser,
    logout,
    completeInitialBalances,
    getSettings,
    updateSettings,
    convertAmount,
    getAccounts,
    getCategories,
    addCustomCategory,
    getMovements,
    addExpense,
    addIncome,
    addExchange,
    deleteMovement,
    getDebts,
    addDebt,
    settleDebt,
    deleteDebt,
    exportBackup,
    importBackup,
    resetAllData
  };
})(window);
