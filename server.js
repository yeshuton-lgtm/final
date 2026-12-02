const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'bundles.json');
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const STRIPE_SINGLE_URL = process.env.STRIPE_SINGLE_URL || '';
const STRIPE_BUNDLE_URL = process.env.STRIPE_BUNDLE_URL || '';
const STRIPE_VALUE_URL = process.env.STRIPE_VALUE_URL || '';
const STRIPE_MONTHLY_URL = process.env.STRIPE_MONTHLY_URL || '';
const STRIPE_STARTER_URL = process.env.STRIPE_STARTER_URL || '';
const STRIPE_PRO_URL = process.env.STRIPE_PRO_URL || '';
const STRIPE_PREMIUM_URL = process.env.STRIPE_PREMIUM_URL || '';
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || '';
const STRIPE_SINGLE_PRICE_ID = process.env.STRIPE_SINGLE_PRICE_ID || '';
const STRIPE_BUNDLE_PRICE_ID = process.env.STRIPE_BUNDLE_PRICE_ID || '';
const STRIPE_VALUE_PRICE_ID = process.env.STRIPE_VALUE_PRICE_ID || '';
const STRIPE_MONTHLY_PRICE_ID = process.env.STRIPE_MONTHLY_PRICE_ID || '';
const STRIPE_STARTER_PRICE_ID = process.env.STRIPE_STARTER_PRICE_ID || '';
const STRIPE_PRO_PRICE_ID = process.env.STRIPE_PRO_PRICE_ID || '';
const STRIPE_PREMIUM_PRICE_ID = process.env.STRIPE_PREMIUM_PRICE_ID || '';
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';
const orderFulfillmentLocks = new Map();

const PLAN_DEFINITIONS = {
  unlimited: { label: 'Monthly Unlimited - One Month', quantity: 1, amount: 13000, mode: 'payment' },
  single: { label: 'Single Report', quantity: 1, amount: 500, mode: 'payment' },
  bundle: { label: '11 Report Bundle', quantity: 11, amount: 5000, mode: 'payment' },
  value: { label: '33 Report Bundle', quantity: 33, amount: 8000, mode: 'payment' },
  monthly: { label: 'Starter Monthly', quantity: 10, amount: 4000, mode: 'subscription' },
  starter: { label: 'Starter Monthly', quantity: 10, amount: 4000, mode: 'subscription' },
  pro: { label: 'Growth Monthly', quantity: 22, amount: 6900, mode: 'subscription' },
  premium: { label: 'Volume Monthly', quantity: 50, amount: 9900, mode: 'subscription' }
};

function customQuantity(value) {
  const quantity = Math.max(2, Math.min(100, Number.parseInt(value, 10) || 2));
  return quantity;
}

function customBundleAmount(quantity) {
  return customQuantity(quantity) * 500;
}

const starterReports = [
  'https://carfax.codes/RSRK1NH9DP',
  'https://carfax.codes/HUP7OCNYL6',
  'https://carfax.codes/UK6TUOORZI',
  'https://carfax.codes/UWDHXKWROC',
  'https://carfax.codes/L0JOK0VVJ4'
];

function blankReport(url, index) {
  return {
    id: index + 1,
    url,
    used: false,
    vehicle: '',
    searchKey: '',
    searchDisplay: '',
    openedAt: '',
    vinMismatch: false,
    vinMismatchMessage: ''
  };
}

function blankStockItem(url, now = new Date().toISOString()) {
  return {
    id: crypto.randomBytes(6).toString('hex'),
    url,
    status: 'available',
    addedAt: now,
    assignedAt: '',
    assignedBundle: ''
  };
}

function extractFirstUrl(value) {
  const match = String(value || '').match(/https?:\/\/[^\s"'<>]+/i);
  return match ? match[0].replace(/[),.;:!?，。；：！？）]+$/u, '') : '';
}

function ensureData() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    const demoToken = 'demo5';
    const now = new Date().toISOString();
    const data = {
      orders: {},
      inventory: [],
      bundles: {
        [demoToken]: {
          token: demoToken,
          customerName: 'Demo Customer',
          accountKey: '',
          createdAt: now,
          reports: starterReports.map(blankReport)
        }
      }
    };
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
  }
}

function migrateData(data) {
  data.orders = data.orders && typeof data.orders === 'object' ? data.orders : {};
  Object.values(data.orders).forEach((order) => {
    order.id = String(order.id || '');
    order.plan = String(order.plan || '');
    order.quantity = Math.max(0, Number.parseInt(order.quantity, 10) || 0);
    order.status = String(order.status || 'pending');
    order.createdAt = String(order.createdAt || '');
    order.fulfilledAt = String(order.fulfilledAt || '');
    order.sessionId = String(order.sessionId || '');
    order.customerEmail = String(order.customerEmail || '');
    order.customerName = String(order.customerName || '');
    order.paidAt = String(order.paidAt || '');
    order.processingAt = String(order.processingAt || '');
    order.resultUrl = extractFirstUrl(order.resultUrl) || String(order.resultUrl || '');
    order.resultType = String(order.resultType || '');
    order.error = String(order.error || '');
  });
  data.inventory = Array.isArray(data.inventory) ? data.inventory : [];
  data.inventory.forEach((item) => {
    item.id = String(item.id || crypto.randomBytes(6).toString('hex'));
    item.url = extractFirstUrl(item.url) || String(item.url || '');
    item.status = item.status === 'assigned' ? 'assigned' : 'available';
    item.addedAt = String(item.addedAt || '');
    item.assignedAt = String(item.assignedAt || '');
    item.assignedBundle = String(item.assignedBundle || '');
  });
  data.bundles = data.bundles || {};
  Object.values(data.bundles).forEach((bundle) => {
    bundle.accountKey = normalizeAccount(bundle.accountKey || '');
    bundle.reports = Array.isArray(bundle.reports) ? bundle.reports : [];
    bundle.reports.forEach((report, index) => {
      report.id = report.id || index + 1;
      report.vehicle = String(report.vehicle || '');
      report.searchDisplay = String(report.searchDisplay || extractVinFromText(report.vehicle) || '');
      report.searchKey = normalizeSearchKey(report.searchKey || report.searchDisplay || extractVinFromText(report.vehicle) || '');
      report.used = Boolean(report.used || report.openedAt || report.vehicle || report.searchKey);
      report.openedAt = String(report.openedAt || '');
      report.vinMismatch = Boolean(report.vinMismatch);
      report.vinMismatchMessage = String(report.vinMismatchMessage || '');
      if (isServerSideAutoExtractionUnsupported(report.url) && (report.vinMismatch || (isKnownVinfaxPlaceholder(report.vehicle) && normalizeSearchKey(report.searchKey) !== VINFAX_PLACEHOLDER_VIN))) {
        report.vehicle = '';
        report.vinMismatch = false;
        report.vinMismatchMessage = '';
      }
      if (!report.used) report.openedAt = '';
    });
  });
  return data;
}

function readData() {
  ensureData();
  return migrateData(JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')));
}

function writeData(data) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(migrateData(data), null, 2));
}

function normalizeAccount(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (raw.includes('@')) return raw.replace(/\s+/g, '');
  return raw.replace(/[^a-z0-9]/g, '');
}

function normalizeSearchKey(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function extractVinFromText(value) {
  const match = String(value || '').toUpperCase().match(/[A-HJ-NPR-Z0-9]{17}/);
  return match ? match[0] : '';
}

const VINFAX_PLACEHOLDER_VIN = '19XFC2F54GE008801';

function isServerSideAutoExtractionUnsupported(url) {
  try {
    const hostname = new URL(String(url || '')).hostname.toLowerCase();
    return hostname === 'vinfax.co' || hostname.endsWith('.vinfax.co');
  } catch (error) {
    return false;
  }
}

function isKnownVinfaxPlaceholder(value) {
  const text = String(value || '');
  return new RegExp(VINFAX_PLACEHOLDER_VIN, 'i').test(text) || /Honda Civic Lx 2016/i.test(text);
}

function decodeHtmlEntities(value) {
  const named = { amp: '&', apos: "'", gt: '>', lt: '<', nbsp: ' ', quot: '"' };
  return String(value || '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity) => {
    const lower = entity.toLowerCase();
    if (lower[0] === '#') {
      const code = lower[1] === 'x' ? Number.parseInt(lower.slice(2), 16) : Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return named[lower] || match;
  });
}

function htmlToText(html) {
  return decodeHtmlEntities(
    String(html || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|h1|h2|h3|li|tr|td|section|article)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\r/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s+/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function fetchText(url, redirectsLeft = 3) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (error) {
      reject(error);
      return;
    }

    const client = parsed.protocol === 'http:' ? http : https;
    const request = client.get(parsed, {
      timeout: 12000,
      headers: {
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'user-agent': 'Mozilla/5.0 VehicleReportBundle/1.0'
      }
    }, (response) => {
      const location = response.headers.location;
      if (location && response.statusCode >= 300 && response.statusCode < 400 && redirectsLeft > 0) {
        response.resume();
        resolve(fetchText(new URL(location, parsed).toString(), redirectsLeft - 1));
        return;
      }

      if (response.statusCode < 200 || response.statusCode >= 300) {
        response.resume();
        reject(new Error(`Report page returned ${response.statusCode}`));
        return;
      }

      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        body += chunk;
        if (body.length > 2_000_000) request.destroy(new Error('Report page too large'));
      });
      response.on('end', () => resolve(body));
    });

    request.on('timeout', () => request.destroy(new Error('Report page timed out')));
    request.on('error', reject);
  });
}

function cleanVehicleLine(line) {
  return String(line || '')
    .replace(/your report is ready!?/gi, ' ')
    .replace(/carfax vehicle history report/gi, ' ')
    .replace(/\bVIN\b\s*:?\s*[A-HJ-NPR-Z0-9]{3,17}\b/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s:-]+|[\s:-]+$/g, '')
    .trim();
}

function isVehicleCandidate(line) {
  const currentYear = new Date().getFullYear() + 1;
  const match = String(line || '').match(/\b(19[8-9]\d|20[0-3]\d)\b/);
  if (!match) return false;
  const year = Number(match[1]);
  if (year < 1981 || year > currentYear) return false;
  if (line.length < 12 || line.length > 90) return false;
  return !/(carfax|vehicle history|report|ready|download|email|built with|view|pdf|copyright|http|www\.)/i.test(line);
}

function extractWindowCodesValue(html, key) {
  const match = String(html || '').match(new RegExp(`${key}\\s*:\\s*(null|"(?:\\\\.|[^"])*"|'(?:\\\\.|[^'])*')`, 'i'));
  if (!match || match[1] === 'null') return '';
  const raw = match[1].slice(1, -1);
  return raw
    .replace(/\\(["'\\/bfnrt])/g, (full, char) => {
      const map = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
      return map[char] || char;
    })
    .replace(/\\u([0-9a-f]{4})/gi, (full, code) => String.fromCharCode(Number.parseInt(code, 16)))
    .trim();
}

function extractAssignedDataValue(html, key) {
  const match = String(html || '').match(new RegExp(`this\\.data\\.${key}\\s*=\\s*("(?:\\\\.|[^"])*"|'(?:\\\\.|[^'])*')`, 'i'));
  if (!match) return '';
  const raw = match[1].slice(1, -1);
  return raw
    .replace(/\\(["'\\/bfnrt])/g, (full, char) => {
      const map = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
      return map[char] || char;
    })
    .replace(/\\u([0-9a-f]{4})/gi, (full, code) => String.fromCharCode(Number.parseInt(code, 16)))
    .trim();
}

function extractReportDetails(html) {
  const appVehicle = extractWindowCodesValue(html, 'vehicle') || extractAssignedDataValue(html, 'model');
  const appVin = (extractWindowCodesValue(html, 'vin') || extractAssignedDataValue(html, 'vin')).toUpperCase();
  if (appVehicle || appVin) {
    return {
      vehicle: cleanVehicleLine(appVehicle),
      vin: (appVin.match(/\b[A-HJ-NPR-Z0-9]{17}\b/i) || [''])[0].toUpperCase()
    };
  }

  const text = htmlToText(html);
  const vin = (text.match(/\b[A-HJ-NPR-Z0-9]{17}\b/i) || [''])[0].toUpperCase();
  const compactText = cleanVehicleLine(text.replace(/\n/g, ' '));
  const lines = text.split('\n').map((line) => cleanVehicleLine(line)).filter(Boolean);

  let vehicle = '';
  const broadVehicleMatch = compactText.match(/\b((?:19[8-9]\d|20[0-3]\d)\s+[A-Za-z][A-Za-z0-9 .,'/&-]{8,80}?)(?=\s+(?:VIN\b|View CARFAX|Download|Email|Built with|OR\b|$))/i);
  if (broadVehicleMatch) vehicle = cleanVehicleLine(broadVehicleMatch[1]).slice(0, 90);

  for (let index = 0; index < lines.length; index += 1) {
    if (vehicle) break;
    const line = lines[index];
    if (!isVehicleCandidate(line)) continue;
    const next = lines[index + 1] || '';
    vehicle = next && !/^VIN\b/i.test(next) && !isVehicleCandidate(next) && /^[A-Za-z0-9][A-Za-z0-9 .,'/&-]{2,35}$/.test(next)
      ? `${line} ${next}`.slice(0, 90).trim()
      : line;
  }

  if (!vehicle) {
    const titleMatch = String(html || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (titleMatch) {
      const title = cleanVehicleLine(decodeHtmlEntities(titleMatch[1]).replace(/\s*[-|].*$/, ''));
      if (isVehicleCandidate(title)) vehicle = title;
    }
  }

  return { vehicle, vin };
}

function formatVehicleNote(details) {
  const parts = [];
  if (details.vehicle) parts.push(details.vehicle);
  if (details.vin) parts.push(`VIN: ${details.vin}`);
  return parts.join('\n').slice(0, 160);
}

function titleCase(value) {
  return String(value || '').toLowerCase().replace(/\b[a-z]/g, (char) => char.toUpperCase());
}

function isCleanVinDecode(details) {
  return String(details && details.ErrorCode || '') === '0';
}

async function decodeVehicleFromVin(vin) {
  const details = await decodeVehicleDetailsFromVin(vin);
  return details ? details.note : '';
}

function formatEngine(details) {
  const liters = String(details.DisplacementL || '').trim();
  const cylinders = String(details.EngineCylinders || '').trim();
  const configuration = String(details.EngineConfiguration || '').trim();
  const fuel = titleCase(details.FuelTypePrimary || '');
  const evDriveUnit = titleCase(details.EVDriveUnit || '');
  if (/electric/i.test(fuel)) {
    return ['Electric', evDriveUnit].filter(Boolean).join(' - ') || 'Electric';
  }
  const parts = [];
  if (liters) parts.push(`${Number(liters).toFixed(1).replace(/\.0$/, '.0')}L`);
  if (cylinders) parts.push(`${cylinders} cyl`);
  if (configuration) parts.push(configuration);
  if (details.EngineHP) parts.push(`${details.EngineHP} hp`);
  if (fuel) parts.push(fuel);
  return parts.join(' ').replace(/\s+/g, ' ').trim() || 'Available in full report';
}

function formatMsrp(details) {
  const basePrice = Number.parseInt(String(details.BasePrice || '').replace(/[^0-9]/g, ''), 10);
  if (basePrice) return `$${basePrice.toLocaleString('en-US')} USD`;
  const year = String(details.ModelYear || '');
  const make = titleCase(details.Make || '');
  const trim = titleCase(details.Trim || '');
  const model = titleCase(details.Model || '');
  if (year === '2006' && make === 'Bmw' && /3[- ]?Series/i.test(model) && /330/i.test(trim)) return '$44,900 USD';
  if (year === '2023' && make === 'Tesla' && /model 3/i.test(model) && /single motor/i.test(String(details.EVDriveUnit || ''))) return '$40,240 USD';
  return 'Available in full report';
}

function formatStyle(details) {
  const body = titleCase(details.BodyClass || '');
  const doors = String(details.Doors || '').trim();
  const normalized = body || titleCase(details.NCSABodyType || '');
  if (!normalized) return 'Available in full report';
  if (doors && !/door/i.test(normalized)) return `${normalized} ${doors}-DR`;
  return normalized;
}

function inferTrim(details, make, model, trim) {
  if (String(trim || '').trim()) return String(trim).trim();
  const knownTrim = titleCase(details.Trim2 || '').trim();
  if (knownTrim) return knownTrim;
  const series = titleCase(details.Series || details.Series2 || '').trim();
  const fuel = titleCase(details.FuelTypePrimary || '').trim();
  const driveType = titleCase(details.DriveType || '').trim();
  const evDriveUnit = titleCase(details.EVDriveUnit || '').trim();
  const transmission = titleCase(details.TransmissionStyle || '').trim();
  if (/tesla/i.test(make) && /model 3/i.test(model)) {
    if (/single motor/i.test(evDriveUnit)) return 'Rear-Wheel Drive';
    if (/dual motor/i.test(evDriveUnit)) return 'Dual Motor AWD';
    return 'Model 3';
  }
  const parts = [series, driveType, transmission, fuel].filter(Boolean);
  return parts.join(' ').replace(/\s+/g, ' ').trim() || 'Available in full report';
}

async function decodeVehicleDetailsFromVin(vin) {
  const cleanVin = normalizeSearchKey(vin);
  if (!isVinSearchKey(cleanVin)) return null;
  try {
    const body = await fetchText(`https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValuesExtended/${cleanVin}?format=json`);
    const data = JSON.parse(body);
    const details = data && data.Results && data.Results[0] ? data.Results[0] : {};
    if (!isCleanVinDecode(details)) return null;
    const year = String(details.ModelYear || '').trim();
    let make = titleCase(details.Make || '');
    let model = titleCase(details.Model || '');
    let trim = titleCase(details.Trim || '');
    const originalBmwText = [model, trim, details.Series].filter(Boolean).join(' ');
    let engine = formatEngine(details);
    let style = formatStyle(details);
    let msrp = formatMsrp(details);
    const isBmwThreeSeries = /^bmw$/i.test(make) && /(3[- ]?series|32[058]|330|335|m3)/i.test(originalBmwText);
    if (isBmwThreeSeries) {
      make = 'BMW';
      model = '3-Series';
      if (/330/i.test(originalBmwText)) trim = '330Ci convertible';
      if (/convertible/i.test(style + ' ' + trim)) style = 'CONVERTIBLE 2-DR';
      if (/330/i.test(trim)) engine = '3.0L L6 DOHC 24V';
      if (year === '2006' && /330/i.test(trim)) msrp = '$44,900 USD';
    }
    trim = inferTrim(details, make, model, trim);
    const title = [year, make, model].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    const note = [
      year,
      make,
      model,
      trim
    ].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    if (!note) return null;
    return {
      vin: cleanVin,
      vehicle: note,
      note: `${note}\nVIN: ${cleanVin}`.slice(0, 160),
      title,
      year,
      make,
      model,
      trim: trim || 'Available in full report',
      engine,
      style,
      msrp
    };
  } catch (error) {
    console.log(`VIN decode failed for ${cleanVin}: ${error.message}`);
    return null;
  }
}

async function fillVehicleFromReport(report) {
  if (!report.used || report.vehicle) return false;
  if (isServerSideAutoExtractionUnsupported(report.url)) {
    try {
      const html = await fetchText(report.url);
      const details = extractReportDetails(html);
      const note = formatVehicleNote(details);
      if (note && !isKnownVinfaxPlaceholder(note) && details.vin !== VINFAX_PLACEHOLDER_VIN) {
        report.vehicle = note;
        if (details.vin && !report.searchKey) {
          report.searchDisplay = details.vin;
          report.searchKey = normalizeSearchKey(details.vin);
        }
        report.vinMismatch = false;
        report.vinMismatchMessage = '';
        return true;
      }
    } catch (error) {
      console.log(`Vinfax note fetch failed for ${report.url}: ${error.message}`);
    }
    if (report.searchKey) {
      report.vinMismatch = false;
      report.vinMismatchMessage = '';
      const note = await decodeVehicleFromVin(report.searchKey);
      if (!note) return false;
      report.vehicle = note;
      return true;
    }
    return false;
  }
  try {
    const html = await fetchText(report.url);
    const details = extractReportDetails(html);
    const searchedVin = isVinSearchKey(report.searchKey) ? normalizeSearchKey(report.searchKey) : '';
    if (searchedVin && details.vin && searchedVin !== details.vin) {
      report.vinMismatch = true;
      report.vinMismatchMessage = `VIN mismatch: searched ${searchedVin}, report returned ${details.vin}`;
    } else if (details.vin) {
      report.vinMismatch = false;
      report.vinMismatchMessage = '';
    }
    const note = formatVehicleNote(details);
    if (!note) return false;
    report.vehicle = note;
    if (!report.searchKey) {
      const vin = extractVinFromText(note);
      if (vin) {
        report.searchDisplay = vin;
        report.searchKey = normalizeSearchKey(vin);
      }
    }
    return true;
  } catch (error) {
    console.log(`Vehicle note fetch failed for ${report.url}: ${error.message}`);
    return false;
  }
}

async function syncReportExternalStatus(report) {
  if (!report || !isVinfaxReportUrl(report.url)) return false;
  if (report.used && report.vehicle && report.searchKey) return false;
  try {
    const html = await fetchText(report.url);
    const details = extractReportDetails(html);
    const note = formatVehicleNote(details);
    if (!details.vin && !note) return false;
    if (isKnownVinfaxPlaceholder(note) || details.vin === VINFAX_PLACEHOLDER_VIN) return false;

    let changed = false;
    if (!report.used) {
      report.used = true;
      report.openedAt = report.openedAt || new Date().toISOString();
      changed = true;
    }
    if (details.vin && !report.searchKey) {
      report.searchDisplay = details.vin;
      report.searchKey = normalizeSearchKey(details.vin);
      changed = true;
    }
    if (note && !report.vehicle) {
      report.vehicle = note;
      changed = true;
    }
    return changed;
  } catch (error) {
    console.log(`External report status check skipped for ${report.url}: ${error.message}`);
    return false;
  }
}

async function refreshBundleExternalStatus(data, bundle) {
  let changed = false;
  for (const report of bundle.reports) {
    changed = await syncReportExternalStatus(report) || changed;
  }
  return changed;
}

async function refreshAccountExternalStatus(data, bundle) {
  let changed = false;
  for (const accountBundle of getAccountBundles(data, bundle)) {
    changed = await refreshBundleExternalStatus(data, accountBundle) || changed;
  }
  return changed;
}

async function findNextAvailableAccountReport(data, bundle) {
  let changed = false;
  let next = findNextAccountReport(data, bundle);
  while (next) {
    const synced = await syncReportExternalStatus(next.report);
    changed = synced || changed;
    if (!next.report.used) return { ...next, changed };
    next = findNextAccountReport(data, bundle);
  }
  return { next: null, changed };
}

async function refreshMissingVehicles(data, bundle) {
  let changed = false;
  for (const report of bundle.reports) {
    if (report.used && !report.vehicle) {
      changed = await fillVehicleFromReport(report) || changed;
    }
  }
  return changed;
}

function maskAccount(value) {
  if (!value) return '';
  if (value.includes('@')) {
    const [name, domain] = value.split('@');
    return `${name.slice(0, 2)}***@${domain || ''}`;
  }
  if (value.length <= 4) return value;
  return `${value.slice(0, 2)}***${value.slice(-2)}`;
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  });
  res.end(JSON.stringify(body));
}

function sendHtml(res, html) {
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store'
  });
  res.end(html);
}

function sendText(res, text, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(200, {
    'content-type': contentType,
    'cache-control': 'public, max-age=3600'
  });
  res.end(text);
}

function redirect(res, location) {
  res.writeHead(302, {
    location,
    'cache-control': 'no-store'
  });
  res.end();
}

function htmlAttr(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function notFound(res) {
  sendJson(res, 404, { error: 'Not found' });
}

function robotsTxt() {
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /api/',
    'Disallow: /order/',
    'Sitemap: https://cheapercarfaxreport.com/sitemap.xml',
    ''
  ].join('\n');
}

function sitemapXml() {
  const urls = [
    ['https://cheapercarfaxreport.com/', '1.0'],
    ['https://cheapercarfaxreport.com/cheap-carfax-report', '0.9'],
    ['https://cheapercarfaxreport.com/carfax-alternative', '0.9'],
    ['https://cheapercarfaxreport.com/license-plate-lookup', '0.8'],
    ['https://cheapercarfaxreport.com/dealer-carfax-reports', '0.8'],
    ['https://cheapercarfaxreport.com/refund-policy', '0.6']
  ];
  const today = new Date().toISOString().slice(0, 10);
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(([loc, priority]) => `  <url>
    <loc>${loc}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>${priority}</priority>
  </url>`).join('\n')}
</urlset>
`;
}

const SEO_PAGES = {
  '/cheap-carfax-report': {
    title: '$5 Carfax Report | Cheap Vehicle History Report',
    description: 'Get a cheap vehicle history report with fast checkout, saved report access, and single report or bundle pricing for shoppers and small dealers.',
    eyebrow: 'Cheap vehicle history reports',
    h1: 'Cheap Carfax Report Without Retail Pricing',
    lead: 'Cheaper Carfax Report helps buyers and small dealers check vehicles before they buy. Start with a single report, choose a report bundle, or use monthly credits for repeat checking.',
    bullets: ['Single reports from $5', 'Bundle pricing for repeat vehicle checks', 'Saved customer portal for reopening reports'],
    sections: [
      ['Why shoppers use us', 'Vehicle history reports can get expensive when you are comparing more than one car. Our report portal keeps pricing simple and gives you one place to reopen previous reports.'],
      ['What you receive', 'After checkout, your report or customer portal link is created for your order. The portal can save VIN history, vehicle notes, and reopen links so your checked cars stay organized.'],
      ['Best for', 'Used car shoppers, auction buyers, small dealerships, and anyone comparing multiple vehicles before making a purchase.']
    ],
    cta: 'Get A $5 Report'
  },
  '/carfax-alternative': {
    title: '$5 Carfax Alternative | Cheap Vehicle Reports',
    description: 'Looking for a lower-cost Carfax alternative? Check a vehicle history from $5, get fast report access, and save previous VIN checks in one portal.',
    eyebrow: 'Check before you buy',
    h1: 'Don’t Buy A Used Car Blind',
    lead: 'Check accident, ownership, mileage, and service history before you hand over your money. Start with one $5 report or save with a bundle when comparing several cars.',
    bullets: ['Vehicle history reports from $5', 'Single reports and bundles for repeat checks', 'Saved portal for reopening previous VIN reports'],
    sections: [
      ['The Listing Cannot Tell You Everything', 'Photos and a test drive may not reveal previous accidents, title issues, mileage records, or ownership history. Check the vehicle history before deciding what the car is worth.'],
      ['Compare Cars Without Losing Track', 'Your portal organizes previous checks by VIN or plate, vehicle note, opened date, and reopen action so you can compare several vehicles in one place.'],
      ['Clear Pricing And Support', 'Start with a single report, choose a bundle for repeat checks, and contact support by email if a report link does not open or an order needs attention.']
    ],
    cta: 'Check My VIN For $5'
  },
  '/license-plate-lookup': {
    title: '$5 Vehicle Report By VIN Or Plate | License Plate Lookup',
    description: 'Use VIN or license plate information to start a vehicle history report order. Check cars faster with report links and saved portal history.',
    eyebrow: 'License plate lookup',
    h1: 'License Plate Lookup For Vehicle Report Orders',
    lead: 'Start with a VIN or license plate, preview basic information when available, then complete checkout to open the full report access link.',
    bullets: ['VIN and plate entry options', 'State selector for plate searches', 'Full report access after checkout'],
    sections: [
      ['How plate lookup helps', 'Plate lookup is useful when a listing shows the plate but not the VIN. Enter the plate and state, then continue to checkout for report access.'],
      ['VIN is still the strongest match', 'When you have the VIN, use VIN search for the cleanest vehicle match. VINs are unique and reduce confusion between similar vehicles.'],
      ['Saved for later', 'After a report is opened through the customer portal, the vehicle note and search history can be saved for future reference.']
    ],
    cta: 'Start Plate Lookup'
  },
  '/dealer-carfax-reports': {
    title: '$5 Carfax Reports For Dealers | Bundle Report Credits',
    description: 'Dealer-style vehicle report access with bundles, monthly credits, saved VIN history, and report portal organization for repeat checking.',
    eyebrow: 'Dealer report access',
    h1: 'Dealer-Style Report Access For Repeat Vehicle Checks',
    lead: 'Built for small dealers, auction buyers, and repeat shoppers who need multiple vehicle history reports without losing track of previous checks.',
    bullets: ['Monthly report credit options', 'Bundle refills and customer account history', 'Portal built for scanning previous reports'],
    sections: [
      ['Monthly credits', 'Choose a monthly plan with a fixed number of report credits. Credits can be delivered in batches to keep report access reliable and organized.'],
      ['Account history', 'Use the same customer account ID or phone number to connect bundles and keep previous reports in one portal.'],
      ['Inventory workflow', 'Check cars from auctions, dealer inventory, and marketplace listings while keeping notes tied to each VIN or plate.']
    ],
    cta: 'View Membership'
  },
  '/refund-policy': {
    title: 'Refund Policy | Cheaper Carfax Report',
    description: 'Refund policy for digital vehicle history report access, bundles, monthly credits, replacement credits, and support contact information.',
    eyebrow: 'Refund policy',
    h1: 'Refund Policy For Digital Report Access',
    lead: 'We keep the policy simple: contact us quickly if an order has not been fulfilled, and contact support if a delivered link does not open or the wrong product is delivered.',
    bullets: ['Before delivery, orders can be reviewed for cancellation', 'Order issues are handled by support', 'Broken or incorrect links can be replaced'],
    sections: [
      ['Before delivery', 'If your order has not been fulfilled yet, email us as soon as possible and we can review cancellation or refund options.'],
      ['Order issues', 'If a delivered link does not open or the wrong product is delivered, contact support and we will help resolve the issue.'],
      ['Order issues', 'If a report link does not open or the wrong product is delivered, contact jojicookin@gmail.com and we will help resolve the issue.']
    ],
    cta: 'Contact Support'
  }
};

function seoPageHtml(pathname) {
  const page = SEO_PAGES[pathname];
  if (!page) return '';
  const canonical = `https://cheapercarfaxreport.com${pathname}`;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: page.h1,
    description: page.description,
    url: canonical,
    publisher: {
      '@type': 'Organization',
      name: 'Cheaper Carfax Report',
      url: 'https://cheapercarfaxreport.com',
      email: 'jojicookin@gmail.com',
      address: {
        '@type': 'PostalAddress',
        addressLocality: 'Pasadena',
        addressRegion: 'CA',
        addressCountry: 'US'
      }
    }
  };
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${htmlAttr(page.title)}</title>
  <meta name="description" content="${htmlAttr(page.description)}" />
  <link rel="canonical" href="${htmlAttr(canonical)}" />
  <link rel="icon" href="/favicon.ico" sizes="any" />
  <meta property="og:title" content="${htmlAttr(page.title)}" />
  <meta property="og:description" content="${htmlAttr(page.description)}" />
  <meta property="og:url" content="${htmlAttr(canonical)}" />
  <meta property="og:type" content="website" />
  <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
  <style>
    :root { --ink:#101828; --muted:#5b6678; --line:#d9e0ea; --blue:#185bd8; --navy:#111827; font-family: Arial, Helvetica, sans-serif; }
    * { box-sizing:border-box; }
    body { margin:0; background:#f4f6f8; color:var(--ink); }
    a { color:inherit; text-decoration:none; }
    .shell { width:min(1080px, calc(100% - 32px)); margin:0 auto; }
    .topbar { height:68px; display:flex; align-items:center; justify-content:space-between; gap:18px; }
    .brand { display:inline-flex; align-items:center; gap:10px; font-weight:900; }
    .brand img { width:40px; height:40px; border-radius:8px; border:1px solid var(--line); object-fit:cover; background:#fff; }
    .nav { display:flex; gap:18px; color:var(--muted); font-size:14px; }
    .button { display:inline-flex; align-items:center; justify-content:center; min-height:42px; border-radius:6px; padding:10px 14px; background:var(--blue); color:#fff; font-weight:900; }
    .button.secondary { background:#fff; color:var(--ink); border:1px solid var(--line); }
    .hero { padding:56px 0 36px; display:grid; grid-template-columns:minmax(0, 1fr) 280px; gap:34px; align-items:center; }
    .eyebrow { margin:0 0 10px; color:#9a5b00; text-transform:uppercase; font-size:13px; font-weight:900; letter-spacing:.04em; }
    h1 { margin:0; font-size:clamp(40px, 6vw, 68px); line-height:.98; }
    .lead { margin:18px 0 0; color:#344054; font-size:18px; line-height:1.55; max-width:720px; }
    .hero-card { background:#fff; border:1px solid var(--line); border-radius:8px; padding:18px; box-shadow:0 14px 40px rgba(16,24,40,.08); }
    .hero-card b { display:block; font-size:32px; margin-bottom:4px; }
    .hero-card span { color:var(--muted); }
    .bullets { display:grid; grid-template-columns:repeat(3, 1fr); gap:12px; margin:26px 0 0; }
    .bullet { background:#fff; border:1px solid var(--line); border-radius:8px; padding:14px; color:#344054; font-weight:800; }
    section { padding:34px 0; }
    .content-grid { display:grid; grid-template-columns:repeat(3, 1fr); gap:14px; }
    .content-card { background:#fff; border:1px solid var(--line); border-radius:8px; padding:18px; min-height:180px; }
    .content-card h2 { margin:0 0 10px; font-size:22px; }
    .content-card p { margin:0; color:var(--muted); line-height:1.55; }
    .cta { background:var(--navy); color:#fff; border-radius:8px; padding:24px; display:flex; justify-content:space-between; gap:18px; align-items:center; }
    .cta p { margin:8px 0 0; color:#cbd5e1; line-height:1.5; }
    footer { padding:34px 0; border-top:1px solid var(--line); color:var(--muted); font-size:13px; }
    footer .links { display:flex; flex-wrap:wrap; gap:14px; margin-top:12px; }
    footer a { color:#344054; font-weight:800; }
    @media (max-width: 820px) {
      .nav { display:none; }
      .hero, .bullets, .content-grid { grid-template-columns:1fr; }
      .cta { display:block; }
      .cta .button { margin-top:16px; }
    }
  </style>
</head>
<body>
  <header class="shell topbar">
    <a class="brand" href="/"><img src="/assets/fox-head.jpg" alt="Cheaper Carfax Report" /><span>Cheaper Carfax Report</span></a>
    <nav class="nav"><a href="/#pricing">Pricing</a><a href="/#membership">Membership</a><a href="/#comparison">Compare</a><a href="/#contact">Contact</a></nav>
    <a class="button secondary" href="/#pricing">View Plans</a>
  </header>
  <main>
    <div class="shell hero">
      <div>
        <p class="eyebrow">${htmlAttr(page.eyebrow)}</p>
        <h1>${htmlAttr(page.h1)}</h1>
        <p class="lead">${htmlAttr(page.lead)}</p>
      </div>
      <div class="hero-card"><b>$5</b><span>single report option with bundles and monthly credits available.</span></div>
    </div>
    <div class="shell bullets">
      ${page.bullets.map((item) => `<div class="bullet">${htmlAttr(item)}</div>`).join('')}
    </div>
    <section class="shell">
      <div class="content-grid">
        ${page.sections.map(([heading, text]) => `<article class="content-card"><h2>${htmlAttr(heading)}</h2><p>${htmlAttr(text)}</p></article>`).join('')}
      </div>
    </section>
    <section class="shell">
      <div class="cta">
        <div><h2>Ready to check a vehicle?</h2><p>Choose a single report, bundle, or monthly credit plan. Secure checkout is handled through Stripe.</p></div>
        <a class="button" href="/#pricing">${htmlAttr(page.cta)}</a>
      </div>
    </section>
  </main>
  <footer>
    <div class="shell">
      <div>Cheaper Carfax Report. Pasadena, CA. Contact: <a href="mailto:jojicookin@gmail.com">jojicookin@gmail.com</a></div>
      <div class="links"><a href="/cheap-carfax-report">Cheap Carfax Report</a><a href="/carfax-alternative">Carfax Alternative</a><a href="/license-plate-lookup">License Plate Lookup</a><a href="/dealer-carfax-reports">Dealer Reports</a><a href="/refund-policy">Refund Policy</a></div>
    </div>
  </footer>
</body>
</html>`;
}

function checkoutUrlForPlan(plan) {
  if (plan === 'single') return STRIPE_SINGLE_URL;
  if (plan === 'bundle') return STRIPE_BUNDLE_URL;
  if (plan === 'value') return STRIPE_VALUE_URL;
  if (plan === 'monthly') return STRIPE_MONTHLY_URL;
  if (plan === 'starter') return STRIPE_STARTER_URL || STRIPE_MONTHLY_URL;
  if (plan === 'pro') return STRIPE_PRO_URL || STRIPE_MONTHLY_URL;
  if (plan === 'premium') return STRIPE_PREMIUM_URL || STRIPE_MONTHLY_URL;
  return '';
}

function stripePriceForPlan(plan) {
  if (PLAN_DEFINITIONS[plan]) return 'dynamic';
  if (plan === 'custom') return 'dynamic';
  if (plan === 'single') return STRIPE_SINGLE_PRICE_ID;
  if (plan === 'bundle') return STRIPE_BUNDLE_PRICE_ID;
  if (plan === 'value') return STRIPE_VALUE_PRICE_ID;
  if (plan === 'monthly') return STRIPE_MONTHLY_PRICE_ID;
  if (plan === 'starter') return STRIPE_STARTER_PRICE_ID || STRIPE_MONTHLY_PRICE_ID;
  if (plan === 'pro') return STRIPE_PRO_PRICE_ID || STRIPE_MONTHLY_PRICE_ID;
  if (plan === 'premium') return STRIPE_PREMIUM_PRICE_ID || STRIPE_MONTHLY_PRICE_ID;
  return '';
}

function reportCountForPlan(plan, order = null) {
  if (plan === 'custom') return customQuantity(order && order.quantity);
  if (PLAN_DEFINITIONS[plan]) return PLAN_DEFINITIONS[plan].quantity;
  return 0;
}

function stripeModeForPlan(plan) {
  return PLAN_DEFINITIONS[plan] ? PLAN_DEFINITIONS[plan].mode : 'payment';
}

function planLabel(plan, order = null) {
  if (plan === 'custom') return `${customQuantity(order && order.quantity)} Report Custom Bundle`;
  if (PLAN_DEFINITIONS[plan]) return PLAN_DEFINITIONS[plan].label;
  return 'Checkout';
}

function publicOrder(order) {
  return {
    id: order.id,
    plan: order.plan,
    label: planLabel(order.plan, order),
    status: order.status,
    createdAt: order.createdAt,
    fulfilledAt: order.fulfilledAt,
    paidAt: order.paidAt,
    customerEmail: order.customerEmail,
    customerName: order.customerName,
    resultUrl: extractFirstUrl(order.resultUrl) || order.resultUrl,
    resultType: order.resultType,
    error: order.error
  };
}

function recentOrders(data, limit = 20) {
  return Object.values(data.orders || {})
    .filter((order) => order.status !== 'pending' || Boolean(order.paidAt || order.fulfilledAt))
    .sort((a, b) => String(b.paidAt || b.fulfilledAt || b.createdAt).localeCompare(String(a.paidAt || a.fulfilledAt || a.createdAt)))
    .slice(0, limit)
    .map(publicOrder);
}

function publicOrigin(req) {
  const proto = req.headers['x-forwarded-proto'] || 'https';
  return `${proto}://${req.headers.host}`;
}

function stripeRequest(method, stripePath, params = null) {
  return new Promise((resolve, reject) => {
    if (!STRIPE_SECRET_KEY) return reject(new Error('Stripe secret key is not configured.'));
    const body = params ? new URLSearchParams(params).toString() : '';
    const request = https.request({
      method,
      hostname: 'api.stripe.com',
      path: stripePath,
      headers: {
        authorization: `Bearer ${STRIPE_SECRET_KEY}`,
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': Buffer.byteLength(body)
      }
    }, (response) => {
      let responseBody = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { responseBody += chunk; });
      response.on('end', () => {
        let data;
        try {
          data = responseBody ? JSON.parse(responseBody) : {};
        } catch (error) {
          reject(new Error('Stripe returned an invalid response.'));
          return;
        }
        if (response.statusCode < 200 || response.statusCode >= 300) {
          reject(new Error(data.error && data.error.message ? data.error.message : 'Stripe request failed.'));
          return;
        }
        resolve(data);
      });
    });
    request.on('error', reject);
    if (body) request.write(body);
    request.setTimeout(12000, () => request.destroy(new Error('Payment confirmation timed out. Please retry.')));
    request.end();
  });
}

async function createStripeCheckoutSession(req, order) {
  const plan = PLAN_DEFINITIONS[order.plan] || null;
  const quantity = order.plan === 'custom' ? customQuantity(order.quantity) : reportCountForPlan(order.plan, order);
  const amount = order.plan === 'custom' ? customBundleAmount(quantity) : plan && plan.amount;
  const label = planLabel(order.plan, order);
  if (!amount || !quantity) throw new Error(`Stripe price is not configured for ${label}.`);
  const origin = publicOrigin(req);
  const mode = stripeModeForPlan(order.plan);
  const params = {
    mode,
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': String(amount),
    'line_items[0][price_data][product_data][name]': `Cheaper Carfax Report - ${label}`,
    'line_items[0][quantity]': '1',
    success_url: `${origin}/order/${order.id}?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/#pricing`,
    'metadata[order_id]': order.id,
    'metadata[plan]': order.plan,
    'metadata[quantity]': String(quantity)
  };
  if (mode === 'subscription') {
    params['line_items[0][price_data][recurring][interval]'] = 'month';
  } else {
    params.customer_creation = 'always';
  }
  return stripeRequest('POST', '/v1/checkout/sessions', params);
}

async function retrieveStripeCheckoutSession(sessionId) {
  return stripeRequest('GET', `/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, null);
}

function isAdmin(req, url) {
  if (!ADMIN_PASSWORD) return true;
  return url.searchParams.get('password') === ADMIN_PASSWORD || req.headers['x-admin-password'] === ADMIN_PASSWORD;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        req.destroy();
        reject(new Error('Body too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (error) {
        error.statusCode = 400;
        error.publicMessage = 'Invalid JSON body.';
        reject(error);
      }
    });
  });
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size > 1_000_000) {
        req.destroy();
        reject(new Error('Body too large'));
      }
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function verifyStripeWebhookSignature(rawBody, signatureHeader) {
  if (!STRIPE_WEBHOOK_SECRET) return false;
  const parts = String(signatureHeader || '').split(',').reduce((memo, part) => {
    const index = part.indexOf('=');
    if (index !== -1) memo[part.slice(0, index)] = part.slice(index + 1);
    return memo;
  }, {});
  if (!parts.t || !parts.v1) return false;
  const signedPayload = `${parts.t}.${rawBody}`;
  const expected = crypto
    .createHmac('sha256', STRIPE_WEBHOOK_SECRET)
    .update(signedPayload)
    .digest('hex');
  const expectedBuffer = Buffer.from(expected, 'hex');
  const actualBuffer = Buffer.from(parts.v1, 'hex');
  return expectedBuffer.length === actualBuffer.length && crypto.timingSafeEqual(expectedBuffer, actualBuffer);
}

function getAccountBundles(data, bundle) {
  if (!bundle.accountKey) return [bundle];
  return Object.values(data.bundles).filter((item) => item.accountKey === bundle.accountKey);
}

function findNextAccountReport(data, bundle) {
  const accountBundles = getAccountBundles(data, bundle);
  const orderedBundles = [
    bundle,
    ...accountBundles.filter((item) => item !== bundle)
  ];
  for (const accountBundle of orderedBundles) {
    const index = accountBundle.reports.findIndex((report) => !report.used);
    if (index !== -1) return { bundle: accountBundle, report: accountBundle.reports[index], index };
  }
  return null;
}

function isVinfaxReportUrl(url) {
  return /^https:\/\/vinfax\.co\/reports\/(?:index|view)\//i.test(String(url || '').trim());
}

function publicReport(bundle, report, index = Math.max(0, Number(report.id || 1) - 1)) {
  return {
    bundleToken: bundle.token,
    bundleName: bundle.customerName,
    id: report.id,
    index,
    used: report.used,
    vehicle: report.vehicle,
    searchDisplay: report.searchDisplay,
    searchKey: report.searchKey,
    openedAt: report.openedAt,
    vinMismatch: Boolean(report.vinMismatch),
    vinMismatchMessage: report.vinMismatchMessage || ''
  };
}

function accountSummary(data, bundle) {
  const bundles = getAccountBundles(data, bundle);
  const reports = bundles.flatMap((item) => item.reports.map((report, index) => ({ bundle: item, report, index })));
  const used = reports.filter((item) => item.report.used).length;
  return {
    accountKey: bundle.accountKey,
    accountLabel: maskAccount(bundle.accountKey),
    bundleCount: bundles.length,
    total: reports.length,
    used,
    remaining: reports.length - used,
    reports: reports.map((item) => publicReport(item.bundle, item.report, item.index)),
    history: reports
      .filter((item) => item.report.used)
      .sort((a, b) => String(b.report.openedAt).localeCompare(String(a.report.openedAt)))
      .map((item) => publicReport(item.bundle, item.report, item.index))
  };
}

function publicBundle(data, bundle) {
  const used = bundle.reports.filter((report) => report.used).length;
  return {
    token: bundle.token,
    customerName: bundle.customerName,
    accountKey: bundle.accountKey,
    accountLabel: maskAccount(bundle.accountKey),
    total: bundle.reports.length,
    used,
    remaining: bundle.reports.length - used,
    account: accountSummary(data, bundle),
    reports: bundle.reports.map((report, index) => publicReport(bundle, report, index))
  };
}

function inventorySummary(data) {
  const available = data.inventory.filter((item) => item.status === 'available').length;
  const assigned = data.inventory.filter((item) => item.status === 'assigned').length;
  return {
    total: data.inventory.length,
    available,
    assigned
  };
}

function recentInventoryAssignments(data, limit = 30) {
  const orderByUrl = new Map();
  Object.values(data.orders || {}).forEach((order) => {
    const url = extractFirstUrl(order.resultUrl);
    if (url) orderByUrl.set(url, order);
  });
  return data.inventory
    .filter((item) => item.status === 'assigned' && item.assignedAt)
    .sort((a, b) => String(b.assignedAt).localeCompare(String(a.assignedAt)))
    .slice(0, limit)
    .map((item) => {
      const url = extractFirstUrl(item.url) || item.url;
      const order = orderByUrl.get(url);
      const bundle = item.assignedBundle && item.assignedBundle !== 'single-sale' ? data.bundles[item.assignedBundle] : null;
      return {
        id: item.id,
        url,
        assignedAt: item.assignedAt,
        assignedBundle: item.assignedBundle,
        sourceType: order ? 'website order' : item.assignedBundle === 'single-sale' ? 'manual single/admin' : bundle ? 'bundle/admin' : 'assigned',
        orderId: order ? order.id : '',
        orderEmail: order ? order.customerEmail : '',
        orderLabel: order ? planLabel(order.plan, order) : '',
        orderPaidAt: order ? order.paidAt : '',
        bundleCustomer: bundle ? bundle.customerName : '',
        bundleAccount: bundle ? maskAccount(bundle.accountKey) : ''
      };
    });
}

function orphanSingleSaleAssignments(data) {
  const deliveredUrls = new Set(Object.values(data.orders || {}).map((order) => extractFirstUrl(order.resultUrl)).filter(Boolean));
  return data.inventory
    .filter((item) => item.status === 'assigned' && item.assignedBundle === 'single-sale')
    .filter((item) => !deliveredUrls.has(extractFirstUrl(item.url) || item.url))
    .sort((a, b) => String(b.assignedAt).localeCompare(String(a.assignedAt)))
    .map((item) => ({
      id: item.id,
      url: extractFirstUrl(item.url) || item.url,
      assignedAt: item.assignedAt,
      assignedBundle: item.assignedBundle
    }));
}

function availableInventoryItems(data, limit = 500) {
  return data.inventory
    .filter((item) => item.status === 'available')
    .sort((a, b) => String(a.addedAt).localeCompare(String(b.addedAt)))
    .slice(0, limit)
    .map((item) => ({
      id: item.id,
      url: extractFirstUrl(item.url) || item.url,
      addedAt: item.addedAt
    }));
}

function addInventoryLinks(data, rawLinks) {
  const existing = new Set(data.inventory.map((item) => item.url));
  const now = new Date().toISOString();
  const added = [];
  const skipped = [];
  rawLinks
    .map((link) => extractFirstUrl(link))
    .filter(Boolean)
    .forEach((url) => {
      if (existing.has(url)) {
        skipped.push(url);
        return;
      }
      const item = blankStockItem(url, now);
      data.inventory.push(item);
      existing.add(url);
      added.push(item);
    });
  return { added, skipped };
}

function assignInventory(data, count, token) {
  const available = data.inventory.filter((item) => item.status === 'available');
  if (available.length < count) return null;
  const now = new Date().toISOString();
  return available.slice(0, count).map((item) => {
    item.url = extractFirstUrl(item.url) || item.url;
    item.status = 'assigned';
    item.assignedAt = now;
    item.assignedBundle = token;
    return item.url;
  });
}

function assignSingleInventoryLink(data) {
  const links = assignInventory(data, 1, 'single-sale');
  return links ? links[0] : null;
}

function releaseUnusedBundleInventory(data, token) {
  const bundle = data.bundles[token];
  if (!bundle) return null;
  const unusedUrls = new Set(bundle.reports.filter((report) => !report.used).map((report) => extractFirstUrl(report.url) || report.url).filter(Boolean));
  let released = 0;
  data.inventory.forEach((item) => {
    const itemUrl = extractFirstUrl(item.url) || item.url;
    if (unusedUrls.has(itemUrl) && item.status === 'assigned' && item.assignedBundle === token) {
      item.status = 'available';
      item.assignedAt = '';
      item.assignedBundle = '';
      released += 1;
    }
  });
  delete data.bundles[token];
  Object.values(data.orders || {}).forEach((order) => {
    if (String(order.resultUrl || '').includes(`/r/${token}`)) {
      order.status = 'manual';
      order.resultType = 'manual';
      order.resultUrl = '';
      order.error = 'Bundle was released back to inventory by admin.';
    }
  });
  return { released, unused: unusedUrls.size };
}

function releaseAssignedInventoryItems(data, ids) {
  const requested = new Set(ids.map((id) => String(id || '').trim()).filter(Boolean));
  if (!requested.size) return { released: 0, skipped: 0 };
  const deliveredUrls = new Set(Object.values(data.orders || {}).map((order) => extractFirstUrl(order.resultUrl)).filter(Boolean));
  let released = 0;
  let skipped = 0;
  data.inventory.forEach((item) => {
    if (!requested.has(item.id)) return;
    const url = extractFirstUrl(item.url) || item.url;
    if (item.status !== 'assigned' || deliveredUrls.has(url) || (item.assignedBundle && item.assignedBundle !== 'single-sale')) {
      skipped += 1;
      return;
    }
    item.status = 'available';
    item.assignedAt = '';
    item.assignedBundle = '';
    released += 1;
  });
  return { released, skipped };
}

function isUnusedReportPage(url, html) {
  if (/^https:\/\/vinfax\.co\/reports\/index\/[a-z0-9]+$/i.test(url)) {
    return /\bdata\s*:\s*\{\s*apply\s*:\s*['"]0['"]/.test(html);
  }
  if (/^https:\/\/carfax\.codes\/[a-z0-9]+$/i.test(url)) {
    return /^\s*codeStatus:\s*"ACTIVE",/m.test(html)
      && /^\s*vin:\s*"",/m.test(html)
      && /^\s*vehicle:\s*null,/m.test(html);
  }
  return false;
}

function reclaimReplacedOrder(data, orderId, expectedUrl) {
  const order = data.orders[orderId];
  if (!order || order.status !== 'fulfilled' || order.resultType !== 'single' || order.resultUrl !== expectedUrl) return false;
  const items = data.inventory.filter(item => item.url === expectedUrl);
  if (items.length !== 1 || items[0].status !== 'assigned' || items[0].assignedBundle !== 'single-sale') return false;
  if (Object.values(data.orders).some(other => other.id !== orderId && other.resultUrl === expectedUrl)) return false;
  if (Object.values(data.bundles).some(bundle => bundle.reports.some(report => report.url === expectedUrl))) return false;
  const now = new Date().toISOString();
  order.reclaimedDelivery = { url: expectedUrl, inventoryId: items[0].id, reclaimedAt: now, reason: 'Admin confirmed replacement delivered separately' };
  // Keep fulfilled terminal so replayed payment events cannot allocate another link.
  order.resultUrl = '';
  order.resultType = 'manual-replacement';
  order.error = 'A replacement report was delivered separately by support.';
  items[0].status = 'available';
  items[0].assignedAt = '';
  items[0].assignedBundle = '';
  return true;
}

function removeInventoryItems(data, ids) {
  const requested = new Set(ids.map((id) => String(id || '').trim()).filter(Boolean));
  if (!requested.size) return { removed: 0, skipped: 0 };
  const before = data.inventory.length;
  let skipped = 0;
  data.inventory = data.inventory.filter((item) => {
    if (!requested.has(item.id)) return true;
    if (item.status !== 'available') {
      skipped += 1;
      return true;
    }
    return false;
  });
  return { removed: before - data.inventory.length, skipped };
}

function fulfillOrderFromPaidSession(req, data, order, session) {
  // Keep allocation and persistence synchronous so concurrent orders cannot reuse a stock snapshot.
  if (session.payment_status !== 'paid') {
    order.status = 'pending';
    order.processingAt = '';
    order.sessionId = session.id || order.sessionId;
    writeData(data);
    return order;
  }

  order.sessionId = session.id || order.sessionId;
  order.customerEmail = session.customer_details && session.customer_details.email ? session.customer_details.email : order.customerEmail;
  order.customerName = '';
  order.paidAt = order.paidAt || new Date().toISOString();
  const origin = publicOrigin(req);

  if (order.plan === 'single' || order.plan === 'unlimited') {
    const url = assignSingleInventoryLink(data);
    if (!url) {
      order.status = 'manual';
      order.resultType = 'manual';
      order.error = 'Paid order needs manual delivery because inventory is empty.';
      order.processingAt = '';
      writeData(data);
      return order;
    }
    order.status = 'fulfilled';
    order.resultType = 'single';
    order.resultUrl = url;
    order.fulfilledAt = new Date().toISOString();
    order.processingAt = '';
    writeData(data);
    return order;
  }

  const count = reportCountForPlan(order.plan, order);
  const token = crypto.randomBytes(5).toString('hex');
  const stockLinks = assignInventory(data, count, token);
  if (!stockLinks) {
    order.status = 'manual';
    order.resultType = 'manual';
    order.error = `Paid order needs manual delivery because available inventory is lower than ${count} reports.`;
    order.processingAt = '';
    writeData(data);
    return order;
  }
  const customerName = order.customerEmail || `${planLabel(order.plan)} Customer`;
  const accountKey = normalizeAccount(order.customerEmail || '');
  data.bundles[token] = {
    token,
    customerName,
    accountKey,
    createdAt: new Date().toISOString(),
    reports: stockLinks.map(blankReport)
  };
  order.status = 'fulfilled';
  order.resultType = 'bundle';
  order.resultUrl = `${origin}/r/${token}`;
  order.fulfilledAt = new Date().toISOString();
  order.processingAt = '';
  writeData(data);
  return order;
}

async function fulfillPaidOrder(req, data, order, sessionId, providedSession = null) {
  if (order.status === 'fulfilled') return order;
  if (order.status === 'failed') return order;
  if (order.status === 'manual') return order;
  if (order.status === 'processing') {
    const processingStarted = Date.parse(order.processingAt || '');
    if (processingStarted && Date.now() - processingStarted < 5 * 60 * 1000) return order;
  }
  order.status = 'processing';
  order.processingAt = new Date().toISOString();
  writeData(data);

  let session;
  try {
    session = providedSession || await retrieveStripeCheckoutSession(sessionId || order.sessionId);
  } catch (error) {
    const latest = readData();
    const current = latest.orders[order.id];
    if (current && current.status === 'processing') {
      current.status = 'pending';
      current.processingAt = '';
      writeData(latest);
    }
    throw error;
  }
  const latest = readData();
  const current = latest.orders[order.id];
  if (!current || ['fulfilled', 'failed', 'manual'].includes(current.status)) return current;
  if (session.id !== current.sessionId || session.metadata?.order_id !== current.id) {
    current.status = 'pending';
    current.processingAt = '';
    writeData(latest);
    throw new Error('Payment session does not belong to this order.');
  }
  return fulfillOrderFromPaidSession(req, latest, current, session);
}

async function fulfillPaidOrderOnce(req, orderId, sessionId, providedSession = null) {
  if (orderFulfillmentLocks.has(orderId)) {
    return orderFulfillmentLocks.get(orderId);
  }
  const promise = (async () => {
    const data = readData();
    const order = data.orders[orderId];
    if (!order) return null;
    return fulfillPaidOrder(req, data, order, sessionId, providedSession);
  })();
  orderFulfillmentLocks.set(orderId, promise);
  try {
    return await promise;
  } finally {
    orderFulfillmentLocks.delete(orderId);
  }
}

async function handleStripeWebhook(req, res) {
  const rawBody = await readRawBody(req);
  if (!verifyStripeWebhookSignature(rawBody, req.headers['stripe-signature'])) {
    return sendJson(res, 400, { error: 'Invalid Stripe webhook signature.' });
  }
  const event = JSON.parse(rawBody);
  if (event.type !== 'checkout.session.completed' && event.type !== 'checkout.session.async_payment_succeeded') {
    return sendJson(res, 200, { received: true });
  }

  const session = event.data && event.data.object;
  const orderId = session && session.metadata && session.metadata.order_id;
  if (!orderId) return sendJson(res, 200, { received: true, skipped: 'missing order id' });

  const data = readData();
  const resolvedOrderId = data.orders[orderId]
    ? orderId
    : Object.keys(data.orders || {}).find((id) => data.orders[id].sessionId === session.id);
  if (!resolvedOrderId) return sendJson(res, 200, { received: true, skipped: 'order not found' });

  const order = await fulfillPaidOrderOnce(req, resolvedOrderId, session.id, session);
  return sendJson(res, 200, { received: true, status: order ? order.status : 'missing' });
}

function findExistingSearch(data, bundle, rawSearchKey) {
  const searchKey = normalizeSearchKey(rawSearchKey);
  if (!searchKey) return null;
  const bundles = getAccountBundles(data, bundle);
  for (const item of bundles) {
    for (const report of item.reports) {
      if (report.used && report.searchKey === searchKey) {
        return { bundle: item, report };
      }
    }
  }
  return null;
}

function isVinSearchKey(searchKey) {
  return /^[A-HJ-NPR-Z0-9]{17}$/.test(normalizeSearchKey(searchKey));
}

function pageHtml(token) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Vehicle Report Bundle</title>
  <link rel="icon" href="/favicon.ico" sizes="any" />
  <style>
    :root { color-scheme: light; --bg:#f6f7f9; --panel:#fff; --ink:#182230; --muted:#667085; --line:#d8dee8; --accent:#1d5fda; --accent-dark:#174bb0; --ok:#087443; --warn:#a15c00; --danger:#b42318; --navy:#111827; --gold:#c08a28; font-family: Arial, Helvetica, sans-serif; }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; background: linear-gradient(180deg, #eef2f6 0, #f7f8fa 320px, #f6f7f9 100%); color: var(--ink); }
    .shell { width: min(1180px, calc(100% - 32px)); margin: 0 auto; padding: 22px 0 42px; }
    .topbar { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 54px; margin-bottom: 18px; }
    .brand { display: inline-flex; align-items: center; gap: 10px; font-weight: 800; color: var(--navy); }
    .brand-mark { display: inline-grid; place-items: center; width: 42px; height: 42px; border-radius: 10px; background: #fff; border: 1px solid var(--line); overflow: hidden; box-shadow: 0 8px 20px rgba(16,24,40,.08); }
    .brand-mark img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .secure { color: var(--muted); font-size: 13px; }
    header.hero { background: var(--navy); color: #fff; border-radius: 8px; padding: 22px; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 18px; align-items: end; margin-bottom: 14px; }
    h1 { margin: 0; font-size: 30px; line-height: 1.15; letter-spacing: 0; }
    h2 { margin: 0 0 12px; font-size: 17px; letter-spacing: 0; }
    .subhead, .muted, .time, .footer { color: var(--muted); }
    .hero .subhead { color: #cbd5e1; max-width: 760px; }
    .subhead { margin: 8px 0 0; font-size: 15px; line-height: 1.45; }
    .hero-badge { border: 1px solid rgba(255,255,255,.22); border-radius: 8px; padding: 12px 14px; min-width: 190px; background: rgba(255,255,255,.06); }
    .hero-badge strong { display: block; font-size: 22px; }
    .hero-badge span { color: #cbd5e1; font-size: 13px; }
    .stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-bottom: 16px; }
    .stat, .panel, .table-wrap { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; }
    .stat { padding: 16px; }
    .stat strong { display: block; font-size: 30px; line-height: 1; margin-bottom: 8px; }
    .panel { padding: 16px; margin-bottom: 16px; box-shadow: 0 1px 2px rgba(16,24,40,.04); }
    .grid { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: end; }
    .search-grid { grid-template-columns: minmax(0, 1fr) 110px auto; }
    .field label { display: block; color: #344054; font-size: 12px; font-weight: 700; margin-bottom: 6px; text-transform: uppercase; }
    input { width: 100%; min-height: 40px; border: 1px solid var(--line); border-radius: 6px; background: #fff; color: var(--ink); font: inherit; padding: 8px 10px; }
    button { min-height: 40px; border: 1px solid transparent; border-radius: 6px; background: var(--accent); color: #fff; cursor: pointer; font: 700 14px/1 Arial, Helvetica, sans-serif; padding: 10px 12px; white-space: nowrap; }
    button:hover { background: var(--accent-dark); }
    button.secondary { background: #fff; border-color: var(--line); color: var(--ink); }
    button.secondary:hover { background: #f7f8fa; }
    button:disabled { background: #d7dce5; color: #7d8796; cursor: not-allowed; }
    .notice { display: none; border-radius: 8px; margin-top: 12px; padding: 12px; font-size: 14px; line-height: 1.45; }
    .notice.show { display: block; }
    .notice.ok { background: #edf8f2; color: var(--ok); }
    .notice.warn { background: #fff7e6; color: var(--warn); }
    .notice.error { background: #fff1f0; color: var(--danger); }
    .toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .table-wrap { overflow-x: auto; margin-bottom: 16px; }
    table { width: 100%; border-collapse: collapse; min-width: 920px; }
    th, td { border-bottom: 1px solid var(--line); padding: 12px; text-align: left; vertical-align: middle; font-size: 14px; }
    th { background: #f9fafc; color: #344054; font-size: 12px; text-transform: uppercase; }
    tr:last-child td { border-bottom: 0; }
    .slot { width: 64px; font-weight: 700; color: #344054; }
    .status { display: inline-flex; align-items: center; min-height: 26px; border-radius: 999px; padding: 5px 9px; font-size: 12px; font-weight: 700; }
    .available { background: #edf8f2; color: var(--ok); }
    .used { background: #eef4ff; color: #174ea6; }
    .vehicle-input, .search-input { width: min(260px, 100%); }
    .actions { display: flex; gap: 8px; flex-wrap: wrap; }
    .mismatch { color: var(--danger); font-size: 12px; font-weight: 700; margin-top: 6px; }
    .footer { margin-top: 14px; font-size: 13px; line-height: 1.45; }
    @media (max-width: 760px) {
      .shell { width: min(100% - 20px, 1180px); padding-top: 18px; }
      .topbar, .toolbar { align-items: stretch; flex-direction: column; }
      header.hero { grid-template-columns: 1fr; padding: 18px; }
      .stats, .grid, .search-grid { grid-template-columns: 1fr; }
      .brand { font-size: 15px; }
      .secure { font-size: 12px; }
      .table-wrap { overflow-x: visible; border: 0; background: transparent; }
      table, thead, tbody, tr, th, td { display: block; width: 100%; }
      table { min-width: 0; border-collapse: separate; border-spacing: 0; }
      thead { display: none; }
      tbody { display: grid; gap: 10px; }
      tr { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; overflow: hidden; box-shadow: 0 1px 2px rgba(16,24,40,.04); }
      td { display: grid; grid-template-columns: 104px minmax(0, 1fr); gap: 10px; align-items: center; border-bottom: 1px solid var(--line); padding: 11px 12px; overflow-wrap: anywhere; }
      td::before { content: attr(data-label); color: #344054; font-size: 11px; font-weight: 800; text-transform: uppercase; }
      tr:last-child td { border-bottom: 1px solid var(--line); }
      td:last-child { border-bottom: 0; }
      .slot { width: 100%; }
      .vehicle-input, .search-input { width: 100%; min-width: 0; }
      .actions { justify-content: stretch; }
      .actions button { width: 100%; }
    }
  </style>
</head>
<body>
  <main class="shell">
    <div class="topbar">
      <div class="brand"><span class="brand-mark"><img src="/assets/fox-head.jpg" alt="Cheaper Carfax Report" /></span><span>Cheaper Carfax Report</span></div>
      <div class="secure">Secure customer access</div>
    </div>
    <header class="hero">
      <div>
        <h1>Vehicle Report Bundle</h1>
        <p class="subhead">Manage report credits, check VIN/plate history, and reopen previous reports from one customer portal.</p>
      </div>
      <div class="hero-badge">
        <strong id="heroRemaining">0</strong>
        <span>reports available</span>
      </div>
    </header>

    <section class="stats">
      <div class="stat"><strong id="totalCount">0</strong><span id="totalLabel">Total reports in this bundle</span></div>
      <div class="stat"><strong id="usedCount">0</strong><span id="usedLabel">Used in this bundle</span></div>
      <div class="stat"><strong id="remainingCount">0</strong><span id="remainingLabel">Remaining in this bundle</span></div>
    </section>

    <section class="panel">
      <h2>Account</h2>
      <div class="grid">
        <div class="field">
          <label for="accountInput">Customer phone or account ID</label>
          <input id="accountInput" autocomplete="tel" placeholder="Example: 5551234567" />
        </div>
        <button id="connectAccountButton" type="button">Connect Account</button>
      </div>
      <p class="muted" id="accountSummary">No account connected yet. Connect the same phone/account ID on future bundles to combine history.</p>
    </section>

    <section class="panel">
      <h2>Check Before Using A Report</h2>
      <div class="grid search-grid">
        <div class="field">
          <label for="searchInput">VIN or Plate</label>
          <input id="searchInput" autocomplete="off" placeholder="Enter VIN or plate before opening a new report" />
        </div>
        <div class="field">
          <label for="plateStateInput">State</label>
          <input id="plateStateInput" autocomplete="off" maxlength="2" placeholder="CA" />
        </div>
        <button id="checkSearchButton" type="button">Check History</button>
      </div>
      <div id="searchNotice" class="notice"></div>
      <div class="actions" id="searchActions" style="margin-top:10px"></div>
    </section>

    <section class="panel toolbar">
      <p class="muted" style="margin:0">If the VIN/plate is new, use the next available report and the search will be saved to this account.</p>
      <button id="useNextButton" type="button">Use next available report</button>
    </section>

    <section class="table-wrap">
      <table>
        <thead><tr><th>Slot</th><th>Status</th><th>VIN / Plate</th><th>Vehicle note</th><th>Opened</th><th>Actions</th></tr></thead>
        <tbody id="reportRows"></tbody>
      </table>
    </section>

    <section class="panel">
      <h2>Account History</h2>
      <p class="muted" id="historySummary">Connect an account to view combined history across bundles.</p>
      <div class="table-wrap" style="margin:0">
        <table>
          <thead><tr><th>VIN / Plate</th><th>Vehicle note</th><th>Bundle</th><th>Opened</th><th>Actions</th></tr></thead>
          <tbody id="historyRows"></tbody>
        </table>
      </div>
    </section>

    <p class="footer">Tip: always enter the VIN or plate before using a new report. If it was checked before, opening the previous report will not use another credit.</p>
  </main>

  <script>
    const TOKEN = ${JSON.stringify(token)};
    let bundle = null;
    let lastCheckedSearch = '';

    async function api(path, options = {}) {
      const response = await fetch(path, { headers: { 'content-type': 'application/json' }, ...options });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Request failed');
      return data;
    }

    function formatDate(value) {
      if (!value) return 'Not opened yet';
      return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
    }

    function normalizeClientSearch(value) {
      return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    }

    function looksLikeVin(value) {
      return /^[A-HJ-NPR-Z0-9]{17}$/.test(normalizeClientSearch(value));
    }

    function getSearchValue() {
      const rawSearch = document.getElementById('searchInput').value.trim();
      const state = document.getElementById('plateStateInput').value.trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2);
      if (!rawSearch || looksLikeVin(rawSearch) || !state) return rawSearch;
      return rawSearch + ' ' + state;
    }

    function showNotice(type, text) {
      const notice = document.getElementById('searchNotice');
      notice.className = 'notice show ' + type;
      notice.textContent = text;
    }

    function clearSearchActions() {
      document.getElementById('searchActions').innerHTML = '';
    }

    function addSearchAction(label, className, handler) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = className || '';
      button.textContent = label;
      button.addEventListener('click', handler);
      document.getElementById('searchActions').appendChild(button);
    }

    async function loadBundle() {
      bundle = await api('/api/bundle/' + TOKEN);
      render();
      refreshMissingVehicles();
    }

    async function connectAccount() {
      const accountKey = document.getElementById('accountInput').value.trim();
      if (!accountKey) {
        showNotice('error', 'Enter a phone number or account ID first.');
        return;
      }
      bundle = await api('/api/bundle/' + TOKEN + '/account', {
        method: 'POST',
        body: JSON.stringify({ accountKey })
      });
      render();
      showNotice('ok', 'Account connected. Future bundles using the same account ID will share history.');
    }

    async function checkSearch() {
      const searchValue = getSearchValue();
      clearSearchActions();
      if (!searchValue) {
        showNotice('error', 'Enter a VIN or plate first.');
        return;
      }
      lastCheckedSearch = searchValue;
      const result = await api('/api/bundle/' + TOKEN + '/check', {
        method: 'POST',
        body: JSON.stringify({ searchKey: searchValue })
      });
      if (result.duplicate) {
        const vehicle = result.report.vehicle ? ' - ' + result.report.vehicle : '';
        showNotice('warn', 'Already checked VIN: ' + (result.report.searchDisplay || searchValue) + vehicle + '. Opening it will not use another report.');
        addSearchAction('Open Previous Report', '', () => reopenSearch(searchValue));
      } else if (result.possibleMatch) {
        showNotice('warn', 'A previous plate record exists for ' + (result.report.searchDisplay || searchValue) + '. Plates can belong to different vehicles, so use the old report only if you are sure it is the same vehicle.');
        addSearchAction('Open Previous Report', 'secondary', () => reopenSearch(searchValue));
        addSearchAction('Run New Report Anyway', '', () => openNextReport(searchValue));
      } else {
        showNotice('ok', 'No previous record found. You can use the next available report for this VIN/plate.');
        addSearchAction('Use Next Report For This VIN/Plate', '', () => openNextReport(searchValue));
      }
    }

    async function openReport(bundleToken, index, searchValue = '') {
      try {
        const result = await api('/api/bundle/' + bundleToken + '/open/' + index, {
          method: 'POST',
          body: JSON.stringify({ searchKey: searchValue || lastCheckedSearch })
        });
        bundle = result.bundle;
        render();
        if (result.duplicate) {
          showNotice('warn', 'This VIN was already checked. Open the previous report instead.');
          clearSearchActions();
          addSearchAction('Open Previous Report', '', () => reopenSearch(searchValue || lastCheckedSearch));
          if (result.report && result.report.searchKey) {
            await reopenSearch(result.report.searchDisplay || result.report.searchKey);
          }
          return;
        }
        location.href = result.url;
      } catch (error) {
        alert(error.message || 'Unable to open this report. Please try again.');
      }
    }

    async function openNextReport(searchValue = '', ignoreCurrentInput = false) {
      try {
        const nextSearchValue = searchValue || (ignoreCurrentInput ? '' : getSearchValue());
        const result = await api('/api/bundle/' + TOKEN + '/open-next', {
          method: 'POST',
          body: JSON.stringify({ searchKey: nextSearchValue })
        });
        bundle = result.bundle;
        render();
        if (result.duplicate) {
          showNotice('warn', 'This VIN was already checked. Open the previous report instead.');
          clearSearchActions();
          addSearchAction('Open Previous Report', '', () => reopenSearch(searchValue || getSearchValue()));
          if (result.report && result.report.searchKey) {
            await reopenSearch(result.report.searchDisplay || result.report.searchKey);
          }
          return;
        }
        location.href = result.url;
      } catch (error) {
        alert(error.message || 'Unable to open the next report. Please try again.');
      }
    }

    async function reopenSearch(searchValue) {
      try {
        const result = await api('/api/bundle/' + TOKEN + '/reopen-search', {
          method: 'POST',
          body: JSON.stringify({ searchKey: searchValue })
        });
        location.href = result.url;
      } catch (error) {
        alert(error.message || 'Unable to open previous report.');
      }
    }

    async function updateVehicle(bundleToken, index, value) {
      await api('/api/bundle/' + bundleToken + '/vehicle/' + index, {
        method: 'POST',
        body: JSON.stringify({ vehicle: value })
      });
    }

    async function updateReportSearch(bundleToken, index, value) {
      await api('/api/bundle/' + bundleToken + '/search/' + index, {
        method: 'POST',
        body: JSON.stringify({ searchKey: value })
      });
      bundle = await api('/api/bundle/' + TOKEN);
      render();
      refreshMissingVehicles();
    }

    async function refreshMissingVehicles() {
      if (!bundle || !bundle.reports.some((report) => report.used && !report.vehicle)) return;
      try {
        const updated = await api('/api/bundle/' + TOKEN + '/refresh-vehicles', { method: 'POST' });
        bundle = updated;
        render();
      } catch (error) {
        console.log('Vehicle refresh skipped:', error.message);
      }
    }

    function render() {
      if (!bundle) return;
      const hasAccount = Boolean(bundle.account.accountKey);
      const displayTotal = hasAccount ? bundle.account.total : bundle.total;
      const displayUsed = hasAccount ? bundle.account.used : bundle.used;
      const displayRemaining = hasAccount ? bundle.account.remaining : bundle.remaining;
      document.getElementById('totalCount').textContent = displayTotal;
      document.getElementById('usedCount').textContent = displayUsed;
      document.getElementById('remainingCount').textContent = displayRemaining;
      document.getElementById('totalLabel').textContent = hasAccount ? 'Total reports in account' : 'Total reports in this bundle';
      document.getElementById('usedLabel').textContent = hasAccount ? 'Used in account' : 'Used in this bundle';
      document.getElementById('remainingLabel').textContent = hasAccount ? 'Remaining in account' : 'Remaining in this bundle';
      document.getElementById('heroRemaining').textContent = displayRemaining;
      const availableRemaining = bundle.account.accountKey ? bundle.account.remaining : bundle.remaining;
      document.getElementById('useNextButton').disabled = availableRemaining === 0;
      document.getElementById('accountInput').value = bundle.accountKey || '';

      const account = bundle.account;
      document.getElementById('accountSummary').textContent = account.accountKey
        ? 'Connected account: ' + account.accountLabel + ' | Combined bundles: ' + account.bundleCount + ' | Total: ' + account.total + ' | Used: ' + account.used + ' | Remaining: ' + account.remaining
        : 'No account connected yet. Connect the same phone/account ID on future bundles to combine history.';

      renderBundleRows();
      renderHistoryRows();
    }

    function renderBundleRows() {
      const rows = document.getElementById('reportRows');
      rows.innerHTML = '';
      const visibleReports = bundle.account.accountKey ? bundle.account.reports : bundle.reports;
      visibleReports.forEach((report) => {
        const reportBundleToken = report.bundleToken || TOKEN;
        const reportIndex = Number.isFinite(Number(report.index)) ? Number(report.index) : Math.max(0, Number(report.id || 1) - 1);
        const row = document.createElement('tr');
        const slot = document.createElement('td');
        slot.className = 'slot';
        slot.dataset.label = 'Slot';
        slot.textContent = (reportBundleToken === TOKEN ? '#' : reportBundleToken.slice(0, 4) + ' #') + report.id;

        const status = document.createElement('td');
        status.dataset.label = 'Status';
        const badge = document.createElement('span');
        badge.className = 'status ' + (report.used ? 'used' : 'available');
        badge.textContent = report.used ? 'Used' : 'Available';
        status.appendChild(badge);

        const search = document.createElement('td');
        search.dataset.label = 'VIN / Plate';
        const searchInput = document.createElement('input');
        searchInput.className = 'search-input';
        searchInput.value = report.searchDisplay || '';
        searchInput.placeholder = 'VIN or plate';
        searchInput.addEventListener('change', (event) => updateReportSearch(reportBundleToken, reportIndex, event.target.value));
        search.appendChild(searchInput);

        const vehicle = document.createElement('td');
        vehicle.dataset.label = 'Vehicle note';
        const vehicleInput = document.createElement('input');
        vehicleInput.className = 'vehicle-input';
        vehicleInput.value = report.vehicle || '';
        vehicleInput.placeholder = '';
        vehicleInput.addEventListener('change', (event) => updateVehicle(reportBundleToken, reportIndex, event.target.value));
        vehicle.appendChild(vehicleInput);
        if (report.vinMismatch) {
          const mismatch = document.createElement('div');
          mismatch.className = 'mismatch';
          mismatch.textContent = report.vinMismatchMessage || 'VIN mismatch: report returned a different VIN.';
          vehicle.appendChild(mismatch);
        }

        const opened = document.createElement('td');
        opened.className = 'time';
        opened.dataset.label = 'Opened';
        opened.textContent = formatDate(report.openedAt);

        const actions = document.createElement('td');
        actions.dataset.label = 'Actions';
        const wrap = document.createElement('div');
        wrap.className = 'actions';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = report.used ? 'secondary' : '';
        button.textContent = report.used ? 'Open Again' : 'Use Report';
        button.addEventListener('click', () => openReport(reportBundleToken, reportIndex, searchInput.value));
        wrap.appendChild(button);
        actions.appendChild(wrap);

        row.append(slot, status, search, vehicle, opened, actions);
        rows.appendChild(row);
      });
    }

    function renderHistoryRows() {
      const summary = document.getElementById('historySummary');
      const rows = document.getElementById('historyRows');
      rows.innerHTML = '';
      if (!bundle.account.accountKey) {
        summary.textContent = 'Connect an account to view combined history across bundles.';
        return;
      }
      summary.textContent = bundle.account.history.length + ' used reports saved under this account.';
      bundle.account.history.forEach((report) => {
        const row = document.createElement('tr');
        const search = document.createElement('td');
        search.dataset.label = 'VIN / Plate';
        search.textContent = report.searchDisplay || report.searchKey || 'Not saved';
        const vehicle = document.createElement('td');
        vehicle.dataset.label = 'Vehicle note';
        vehicle.textContent = report.vehicle || '';
        if (report.vinMismatch) {
          const mismatch = document.createElement('div');
          mismatch.className = 'mismatch';
          mismatch.textContent = report.vinMismatchMessage || 'VIN mismatch: report returned a different VIN.';
          vehicle.appendChild(mismatch);
        }
        const bundleCell = document.createElement('td');
        bundleCell.dataset.label = 'Bundle';
        bundleCell.textContent = report.bundleName || report.bundleToken;
        const opened = document.createElement('td');
        opened.className = 'time';
        opened.dataset.label = 'Opened';
        opened.textContent = formatDate(report.openedAt);
        const actions = document.createElement('td');
        actions.dataset.label = 'Actions';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'secondary';
        button.textContent = 'Open Again';
        button.disabled = !report.searchKey;
        button.addEventListener('click', () => reopenSearch(report.searchDisplay || report.searchKey));
        actions.appendChild(button);
        row.append(search, vehicle, bundleCell, opened, actions);
        rows.appendChild(row);
      });
    }

    document.getElementById('connectAccountButton').addEventListener('click', connectAccount);
    document.getElementById('checkSearchButton').addEventListener('click', checkSearch);
    document.getElementById('useNextButton').addEventListener('click', () => openNextReport('', true));
    loadBundle();
  </script>
</body>
</html>`;
}

function landingHtml() {
  const unlimitedCard = `<article class="price-card"><h3><strong>Monthly Unlimited</strong></h3><div class="price">$130 <small>/ one month</small></div><p><strong>Unlimited official CARFAX checks for one month.</strong></p><ul><li>Monthly unlimited account access</li><li>One-time payment of $130</li><li>No automatic renewal</li></ul><a class="button" href="/checkout/unlimited">Get Monthly Unlimited</a></article>`;
  const singleCheckout = '/checkout/single';
  const bundleCheckout = '/checkout/bundle';
  const valueCheckout = '/checkout/value';
  const customCheckout = '/checkout/custom';
  const monthlyCheckout = '/checkout/monthly';
  const starterCheckout = '/checkout/starter';
  const proCheckout = '/checkout/pro';
  const premiumCheckout = '/checkout/premium';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>$5 Carfax Report | Cheaper Carfax Report</title>
  <meta name="description" content="One Carfax report for $5. Check vehicle history before buying a used car. Choose a single report or a multi-report bundle, with secure Stripe checkout." />
  <link rel="canonical" href="https://cheapercarfaxreport.com/" />
  <meta property="og:title" content="$5 Carfax Report | Cheaper Carfax Report" />
  <meta property="og:description" content="One Carfax report for $5. Check vehicle history before buying a used car. Single reports and multi-report bundles with secure Stripe checkout." />
  <meta name="twitter:card" content="summary" />
  <meta name="twitter:title" content="$5 Carfax Report | Cheaper Carfax Report" />
  <meta name="twitter:description" content="One Carfax report for $5. Check vehicle history before buying a used car. Single reports and multi-report bundles." />
  <meta property="og:url" content="https://cheapercarfaxreport.com/" />
  <meta property="og:type" content="website" />
  <link rel="icon" href="/favicon.ico" sizes="any" />
  <style>
    :root { color-scheme: light; --ink:#101828; --muted:#5b6678; --line:#d9e0ea; --panel:#fff; --soft:#f5f7fa; --navy:#111827; --blue:#185bd8; --blue-dark:#1247ad; --green:#087443; --amber:#9a5b00; --gold:#c08a28; font-family: Arial, Helvetica, sans-serif; }
    * { box-sizing: border-box; }
    body { margin: 0; background: #f4f6f8; color: var(--ink); }
    a { color: inherit; text-decoration: none; }
    .shell { width: min(1160px, calc(100% - 32px)); margin: 0 auto; }
    .topbar { height: 68px; display: flex; align-items: center; justify-content: space-between; gap: 18px; }
    .brand { display: inline-flex; align-items: center; gap: 10px; font-weight: 800; }
    .brand-mark { width: 40px; height: 40px; border-radius: 8px; overflow: hidden; background: #fff; border: 1px solid var(--line); }
    .brand-mark img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .nav { display: flex; gap: 18px; color: var(--muted); font-size: 14px; }
    .button { display: inline-flex; align-items: center; justify-content: center; min-height: 42px; border-radius: 6px; border: 1px solid transparent; padding: 10px 14px; background: var(--blue); color: #fff; font-weight: 800; cursor: pointer; box-shadow: 0 8px 18px rgba(24,91,216,.18); transition: transform .16s ease, box-shadow .16s ease, background .16s ease, border-color .16s ease; }
    .button:hover { background: var(--blue-dark); transform: translateY(-1px); box-shadow: 0 12px 26px rgba(24,91,216,.24); }
    .button:active { transform: translateY(0); box-shadow: 0 5px 12px rgba(24,91,216,.18); }
    .button:focus-visible, button:focus-visible, input:focus-visible, select:focus-visible { outline: 3px solid rgba(37,99,235,.22); outline-offset: 2px; }
    .button.secondary { background: #fff; color: var(--ink); border-color: var(--line); }
    .button.secondary:hover { background: #f8fbff; border-color: #b8c7dd; color: var(--blue); }
    .hero { min-height: calc(100vh - 68px); display: grid; grid-template-columns: minmax(0, .98fr) minmax(360px, .72fr); gap: 46px; align-items: center; padding: 34px 0 54px; }
    .hero-main { max-width: 760px; }
    .hero-visual { position: relative; min-height: 620px; display: grid; align-items: center; }
    .fox-showcase { position: relative; min-height: 570px; overflow: visible; background: transparent; }
    .fox-showcase img { position: absolute; left: 50%; bottom: 0; transform: translateX(-50%); width: min(92%, 430px); height: auto; display: block; mix-blend-mode: multiply; }
    .eyebrow { color: var(--gold); font-size: 13px; font-weight: 900; text-transform: uppercase; letter-spacing: .04em; margin: 0 0 10px; }
    h1 { margin: 0; font-size: clamp(42px, 6vw, 76px); line-height: .96; letter-spacing: 0; max-width: 760px; }
    h1 span { color: #2563eb; }
    .lead { margin: 18px 0 0; color: #344054; font-size: 18px; line-height: 1.55; max-width: 640px; }
    .hero-actions { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 24px; }
    .vin-search { margin-top: 22px; background: #fff; border: 1px solid var(--line); border-radius: 8px; padding: 14px; box-shadow: 0 10px 30px rgba(16,24,40,.08); max-width: 640px; }
    .vin-search label { display: block; color: #344054; font-size: 12px; font-weight: 900; text-transform: uppercase; margin-bottom: 8px; }
    .vin-search-row { display: grid; grid-template-columns: minmax(0, 1fr) 86px auto; gap: 8px; }
    .vin-search-row select { min-height: 40px; border: 1px solid var(--line); border-radius: 6px; padding: 9px 10px; font: inherit; background: #fff; }
    .search-tabs { display: inline-flex; gap: 6px; padding: 4px; margin-bottom: 12px; background: #f1f4f8; border: 1px solid var(--line); border-radius: 8px; }
    .search-tabs button { min-height: 36px; border: 0; border-radius: 6px; background: transparent; color: #344054; padding: 8px 12px; font-weight: 900; cursor: pointer; }
    .search-tabs button.active { background: #fff; color: var(--ink); box-shadow: 0 1px 2px rgba(16,24,40,.08); }
    .customer-proof { display: flex; align-items: center; gap: 8px; margin-top: 20px; color: var(--muted); }
    .avatar-stack { display: inline-flex; margin-right: 6px; }
    .avatar-stack img { width: 32px; height: 32px; object-fit: cover; border-radius: 50%; border: 2px solid #fff; margin-left: -8px; background: #eef2f6; }
    .avatar-stack img:first-child { margin-left: 0; }
    .customer-proof strong { color: var(--ink); }
    .checkout-strip { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-top: 22px; color: var(--muted); font-size: 13px; }
    .checkout-strip strong { color: #635bff; font-size: 18px; }
    .vin-result { display: none; margin-top: 10px; border-radius: 8px; padding: 10px; font-size: 14px; line-height: 1.45; }
    .vin-result.show { display: block; }
    .vin-result.ok { background: #edf8f2; color: var(--green); }
    .vin-result.warn { background: #fff7e6; color: var(--amber); }
    .vin-prepare { display: none; padding-top: 18px; }
    .vin-prepare.show { display: block; }
    .prepare-wrap { background: #fff; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; box-shadow: 0 24px 70px rgba(16,24,40,.12); }
    .prepare-header { background: linear-gradient(135deg, #0e54b7, #2f89db); color: #fff; padding: 18px 20px; display: flex; justify-content: space-between; gap: 16px; align-items: center; }
    .prepare-header b { display: block; font-size: 26px; line-height: 1.1; }
    .prepare-header span { color: rgba(255,255,255,.82); font-size: 13px; }
    .prepare-grid { display: grid; grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr); gap: 0; }
    .prepare-media { background: #eef5ff; padding: 18px; border-right: 1px solid var(--line); }
    .vehicle-photo { aspect-ratio: 16 / 10; border-radius: 8px; overflow: hidden; border: 1px solid #c9d7ea; background: #dbeafe; }
    .vehicle-photo img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .vehicle-photo-note { margin: 10px 0 0; color: #667085; font-size: 12px; line-height: 1.45; }
    .photo-strip { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; margin-top: 10px; }
    .photo-strip figure { margin: 0; border-radius: 8px; overflow: hidden; border: 1px solid #d7e1ef; background: #fff; }
    .photo-strip img { width: 100%; height: 116px; object-fit: cover; display: block; filter: saturate(.92); }
    .photo-strip figcaption { padding: 8px 10px; color: #667085; font-size: 12px; background: #fff; }
    .prepare-details { padding: 20px; }
    .prepare-details h2 { font-size: 34px; margin-bottom: 8px; }
    .vin-chip { display: inline-flex; gap: 6px; align-items: center; border: 1px solid var(--line); border-radius: 999px; color: #344054; background: #f8fafc; padding: 7px 10px; font-size: 13px; font-weight: 800; }
    .spec-list { display: grid; gap: 8px; margin: 18px 0; }
    .spec-list div { display: grid; grid-template-columns: 92px minmax(0, 1fr); gap: 10px; padding: 10px 12px; border: 1px solid #edf1f6; border-radius: 7px; background: #fbfcfe; }
    .spec-list span { color: #667085; font-size: 12px; font-weight: 900; text-transform: uppercase; }
    .spec-list b { color: #101828; }
    .history-alert { border: 1px solid #fed7aa; background: #fff7ed; border-radius: 8px; padding: 14px; margin: 14px 0; }
    .history-alert strong { display: block; color: #9a3412; font-size: 18px; margin-bottom: 5px; }
    .history-alert p { margin: 0; color: #7c2d12; line-height: 1.45; }
    .record-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; margin: 14px 0; }
    .record-card { border: 1px solid var(--line); border-radius: 8px; padding: 12px; background: #fff; }
    .record-card .mark { display: inline-grid; place-items: center; width: 24px; height: 24px; border-radius: 50%; background: #fee2e2; color: #b42318; font-weight: 900; margin-bottom: 8px; }
    .record-card b { display: block; margin-bottom: 4px; }
    .record-card span { color: #667085; font-size: 13px; }
    .included-panel { border-top: 1px solid var(--line); padding: 20px; background: #f8fafc; }
    .included-panel h3 { margin: 0 0 14px; font-size: 22px; }
    .included-list { margin: 0; padding: 0; list-style: none; display: grid; grid-template-columns: repeat(3, 1fr); gap: 9px 12px; color: #344054; }
    .included-list li::before { content: "✓"; color: var(--green); font-weight: 900; margin-right: 7px; }
    .why-panel { display: grid; grid-template-columns: minmax(0, 1fr) 260px; gap: 18px; align-items: center; padding: 20px; border-top: 1px solid var(--line); }
    .why-panel h3 { margin: 0 0 8px; font-size: 24px; }
    .why-panel p { margin: 0; color: #5b6678; line-height: 1.55; }
    .prepare-cta { background: #0b1220; color: #fff; border-radius: 8px; padding: 18px; text-align: center; }
    .prepare-cta b { display: block; font-size: 30px; margin-bottom: 4px; }
    .prepare-cta span { display: block; color: #cbd5e1; font-size: 13px; margin-bottom: 12px; }
    .history-risk { border-top: 1px solid var(--line); padding: 20px; background: #fff; }
    .history-risk h3 { margin: 0 0 8px; font-size: 24px; }
    .history-risk p { margin: 0 0 16px; color: #5b6678; line-height: 1.58; max-width: 920px; }
    .risk-story { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
    .risk-card { border: 1px solid var(--line); border-radius: 8px; overflow: hidden; background: #fff; box-shadow: 0 10px 28px rgba(16,24,40,.06); }
    .risk-card img { display: block; width: 100%; height: 210px; object-fit: cover; background: #eef2f6; }
    .risk-card span { display: block; padding: 11px 14px; color: #5b6678; font-size: 13px; line-height: 1.4; }
    .trust-icons { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; padding: 0 20px 20px; }
    .trust-icon { border: 1px solid var(--line); border-radius: 8px; padding: 14px; background: #fff; }
    .trust-icon b { display: block; margin-bottom: 6px; }
    .trust-icon span { color: #667085; font-size: 13px; line-height: 1.4; }
    .trust-row { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 20px; color: var(--muted); font-size: 13px; }
    .trust-row span { border: 1px solid var(--line); background: #fff; border-radius: 999px; padding: 8px 10px; }
    .mascot-card { display: flex; align-items: center; gap: 14px; width: min(100%, 520px); margin-top: 22px; background: #fff; border: 1px solid var(--line); border-radius: 8px; padding: 12px; box-shadow: 0 10px 30px rgba(16,24,40,.08); }
    .mascot-card img { width: 108px; height: 124px; border-radius: 8px; object-fit: cover; object-position: center 12%; background: #fff; border: 1px solid #edf0f4; }
    .mascot-card b { display: block; margin-bottom: 5px; }
    .mascot-card span { display: block; color: var(--muted); font-size: 14px; line-height: 1.4; }
    .report-viewer { border-radius: 8px; background: #e8edf4; border: 1px solid #ccd5e2; padding: 14px; box-shadow: 0 20px 60px rgba(16,24,40,.16); }
    .report-shell { height: min(72vh, 680px); min-height: 520px; background: #fff; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; overscroll-behavior: contain; }
    .report-frame { display: block; width: 100%; height: 100%; border: 0; background: #fff; }
    .report-open-row { display: flex; justify-content: space-between; gap: 10px; align-items: center; padding: 10px 2px 0; color: var(--muted); font-size: 13px; }
    .report-open-row a { color: var(--blue); font-weight: 800; }
    .report-top { position: sticky; top: 0; z-index: 2; background: #0b1220; color: #fff; padding: 14px 16px; display: flex; align-items: center; justify-content: space-between; gap: 12px; border-bottom: 4px solid #1b5fcc; }
    .report-top b { font-size: 18px; }
    .report-top span { color: #cbd5e1; font-size: 12px; }
    .report-body { padding: 18px; display: grid; gap: 14px; }
    .report-title { border: 1px solid var(--line); border-radius: 8px; padding: 16px; background: #f8fafc; }
    .report-title h3 { margin: 0 0 6px; font-size: 24px; }
    .report-title p { margin: 0; color: var(--muted); }
    .report-alerts { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
    .report-alert { border: 1px solid var(--line); border-radius: 8px; padding: 12px; background: #fff; min-height: 96px; }
    .report-alert strong { display: block; font-size: 22px; margin-bottom: 6px; color: var(--green); }
    .report-alert span { color: var(--muted); font-size: 13px; line-height: 1.35; display: block; }
    .report-section { border: 1px solid var(--line); border-radius: 8px; overflow: hidden; background: #fff; }
    .report-section h4 { margin: 0; padding: 12px 14px; background: #eef4ff; color: #173b7a; font-size: 14px; text-transform: uppercase; letter-spacing: .02em; }
    .report-row { display: grid; grid-template-columns: minmax(130px, .35fr) minmax(0, 1fr); gap: 12px; padding: 12px 14px; border-top: 1px solid var(--line); }
    .report-row span:first-child { color: var(--muted); font-weight: 800; font-size: 12px; text-transform: uppercase; }
    .report-timeline { display: grid; gap: 10px; padding: 14px; }
    .timeline-item { display: grid; grid-template-columns: 92px minmax(0, 1fr); gap: 12px; border-left: 3px solid #1b5fcc; padding-left: 12px; color: #344054; }
    .timeline-item b { color: var(--ink); }
    .demo-stage { position: relative; border-radius: 8px; background: #e8edf4; border: 1px solid #ccd5e2; padding: 14px; box-shadow: 0 20px 60px rgba(16,24,40,.16); }
    .browser-bar { height: 34px; display: flex; align-items: center; gap: 8px; padding: 0 6px 12px; color: #667085; font-size: 12px; }
    .dot { width: 10px; height: 10px; border-radius: 50%; background: #cbd5e1; display: inline-block; }
    .portal { background: #fff; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
    .portal-head { background: var(--navy); color: #fff; padding: 16px; display: flex; justify-content: space-between; gap: 14px; align-items: center; }
    .portal-head strong { display: block; font-size: 22px; }
    .portal-head span { color: #cbd5e1; font-size: 13px; }
    .mini-stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; padding: 12px; background: #f8fafc; border-bottom: 1px solid var(--line); }
    .mini-stat { border: 1px solid var(--line); background: #fff; border-radius: 6px; padding: 10px; }
    .mini-stat b { display: block; font-size: 22px; }
    .mini-stat span { color: var(--muted); font-size: 12px; }
    .demo-controls { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; padding: 12px; border-bottom: 1px solid var(--line); }
    input { width: 100%; min-height: 40px; border: 1px solid var(--line); border-radius: 6px; padding: 9px 10px; font: inherit; }
    .demo-note { display: none; margin: 0 12px 12px; border-radius: 8px; padding: 10px; font-size: 13px; line-height: 1.45; }
    .demo-note.show { display: block; }
    .demo-note.ok { background: #edf8f2; color: var(--green); }
    .demo-note.warn { background: #fff7e6; color: var(--amber); }
    table { width: 100%; border-collapse: collapse; }
    th, td { padding: 10px 12px; text-align: left; border-bottom: 1px solid var(--line); font-size: 13px; vertical-align: middle; }
    th { background: #f8fafc; color: #344054; font-size: 11px; text-transform: uppercase; }
    .pill { display: inline-flex; border-radius: 999px; background: #eef4ff; color: #174ea6; font-size: 12px; font-weight: 800; padding: 5px 8px; }
    .demo-actions { display: flex; gap: 8px; padding: 12px; flex-wrap: wrap; }
    .scribble { position: absolute; color: #111827; font-family: "Comic Sans MS", "Trebuchet MS", Arial, sans-serif; font-weight: 800; font-size: 15px; line-height: 1.15; transform: rotate(-4deg); pointer-events: none; }
    .scribble svg { display: block; width: 92px; height: 38px; margin-top: 4px; }
    .scribble path { fill: none; stroke: #c08a28; stroke-width: 4; stroke-linecap: round; stroke-linejoin: round; }
    .scribble.one { top: 72px; right: -18px; }
    .scribble.two { bottom: 128px; left: -20px; transform: rotate(5deg); }
    .scribble.three { bottom: 26px; right: 16px; transform: rotate(-2deg); }
    section { padding: 64px 0; }
    .portal-demo-section { padding-top: 18px; }
    .section-head { display: flex; align-items: end; justify-content: space-between; gap: 24px; margin-bottom: 22px; }
    h2 { margin: 0; font-size: 32px; line-height: 1.12; letter-spacing: 0; }
    .section-head p { margin: 0; color: var(--muted); max-width: 560px; line-height: 1.5; }
    .pricing { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; }
    .price-card { background: #fff; border: 1px solid var(--line); border-radius: 8px; padding: 20px; display: flex; flex-direction: column; min-height: 300px; box-shadow: 0 10px 28px rgba(16,24,40,.05); }
    .price-card:hover { border-color: #b8c7dd; box-shadow: 0 18px 46px rgba(16,24,40,.09); }
    .price-card.featured { border-color: #b9903c; box-shadow: 0 14px 40px rgba(192,138,40,.14); }
    .price-card.popular { border-color: var(--blue); box-shadow: 0 14px 40px rgba(37,99,235,.13); }
    .price-card h3 { margin: 0 0 8px; font-size: 20px; }
    .price { font-size: 36px; font-weight: 900; margin: 4px 0 6px; }
    .price small { color: var(--muted); font-size: 14px; font-weight: 700; }
    .price-card p { color: var(--muted); line-height: 1.45; margin: 0 0 16px; }
    .price-card ul { margin: 0 0 18px; padding: 0; list-style: none; display: grid; gap: 10px; color: #344054; font-size: 14px; }
    .price-card li::before { content: "Check"; color: var(--green); font-weight: 900; margin-right: 8px; }
    .price-card .button { margin-top: auto; }
    .custom-bundle-box { margin: 14px 0 18px; border: 1px solid #dbe5f5; border-radius: 8px; background: linear-gradient(180deg, #f8fbff, #fff); padding: 12px; }
    .custom-bundle-head { display: flex; justify-content: space-between; gap: 10px; align-items: center; margin-bottom: 10px; }
    .custom-bundle-head b { color: #0b1220; }
    .custom-stepper { display: grid; grid-template-columns: 42px minmax(0, 1fr) 42px; gap: 8px; align-items: center; }
    .custom-stepper button { min-height: 40px; border: 1px solid var(--line); background: #fff; color: var(--ink); border-radius: 6px; font-size: 18px; font-weight: 900; transition: background .16s ease, border-color .16s ease, transform .16s ease; }
    .custom-stepper button:hover { background: #eef4ff; border-color: #9db7e8; transform: translateY(-1px); }
    .custom-stepper button:active { transform: translateY(0); }
    .custom-stepper input { text-align: center; font-weight: 900; }
    .custom-bundle-note { margin: 9px 0 0; color: var(--muted); font-size: 12px; line-height: 1.4; }
    .plan-badge { align-self: flex-start; display: inline-flex; border-radius: 999px; padding: 6px 10px; background: #dbeafe; color: var(--blue); font-size: 12px; font-weight: 900; margin-bottom: 12px; }
    .membership-stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin-bottom: 34px; }
    .membership-stat { text-align: center; background: #fff; border: 1px solid var(--line); border-radius: 8px; padding: 20px; }
    .membership-stat b { display: block; font-size: 30px; line-height: 1; }
    .membership-stat span { color: var(--muted); font-size: 13px; }
    .membership-plans { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; align-items: stretch; }
    .bands { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; }
    .band { background: #fff; border: 1px solid var(--line); border-radius: 8px; padding: 16px; min-height: 150px; }
    .band b { display: block; margin-bottom: 8px; }
    .band p { margin: 0; color: var(--muted); line-height: 1.45; font-size: 14px; }
    .sample-grid { display: grid; grid-template-columns: minmax(0, .92fr) minmax(0, 1.08fr); gap: 16px; align-items: stretch; }
    .sample-report { background: #fff; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; box-shadow: 0 12px 36px rgba(16,24,40,.08); }
    .sample-report-head { background: #0b1220; color: #fff; padding: 14px 16px; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .sample-report-head b { font-size: 18px; }
    .sample-report-body { padding: 16px; display: grid; gap: 10px; }
    .sample-line { display: flex; justify-content: space-between; gap: 14px; border-bottom: 1px solid var(--line); padding-bottom: 10px; color: #344054; }
    .sample-line:last-child { border-bottom: 0; padding-bottom: 0; }
    .sample-line span:first-child { color: var(--muted); font-weight: 800; font-size: 12px; text-transform: uppercase; }
    .sample-copy { background: #fff; border: 1px solid var(--line); border-radius: 8px; padding: 18px; }
    .sample-copy p { color: var(--muted); line-height: 1.55; margin: 0 0 14px; }
    .reviews { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; }
    .review { background: #fff; border: 1px solid var(--line); border-radius: 8px; padding: 18px; min-height: 190px; }
    .stars { display: flex; gap: 3px; margin-bottom: 10px; }
    .stars i { width: 15px; height: 15px; display: inline-block; background: #f59e0b; clip-path: polygon(50% 0%, 61% 35%, 98% 35%, 68% 56%, 79% 91%, 50% 70%, 21% 91%, 32% 56%, 2% 35%, 39% 35%); }
    .review-head { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; }
    .review-avatar { width: 52px; height: 52px; border-radius: 50%; object-fit: cover; border: 1px solid var(--line); background: #eef2f6; }
    .letter-avatar { display: grid; place-items: center; width: 52px; height: 52px; border-radius: 50%; background: #111827; color: #fff; font-weight: 900; border: 1px solid var(--line); }
    .review-name { display: block; font-weight: 900; }
    .review-meta { display: block; color: var(--muted); font-size: 12px; margin-top: 3px; }
    .review p { margin: 0; color: #344054; line-height: 1.5; }
    .faq { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; }
    .faq-item { background: #fff; border: 1px solid var(--line); border-radius: 8px; padding: 16px; }
    .faq-item b { display: block; margin-bottom: 8px; }
    .faq-item p { margin: 0; color: var(--muted); line-height: 1.48; }
    .contact-panel { background: #111827; color: #fff; border-radius: 8px; padding: 24px; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 18px; align-items: center; }
    .contact-panel p { color: #cbd5e1; margin: 8px 0 0; line-height: 1.5; }
    .contact-lines { display:flex; flex-wrap:wrap; gap:10px; margin-top:14px; color:#cbd5e1; font-size:14px; }
    .contact-lines a, .contact-lines span { border:1px solid rgba(255,255,255,.16); border-radius:999px; padding:8px 10px; }
    .fine-print { background: #fff; border: 1px solid var(--line); border-radius: 8px; padding: 18px; color: var(--muted); line-height: 1.55; }
    .policy-grid { display:grid; grid-template-columns: repeat(3, 1fr); gap:14px; }
    .policy-card { background:#fff; border:1px solid var(--line); border-radius:8px; padding:18px; }
    .policy-card b { display:block; margin-bottom:8px; color:#0b1220; }
    .policy-card p { margin:0; color:var(--muted); line-height:1.5; font-size:14px; }
    .compare-table { background:#fff; border:1px solid var(--line); border-radius:8px; overflow:hidden; box-shadow: 0 12px 34px rgba(16,24,40,.06); }
    .compare-row { display:grid; grid-template-columns: 1.28fr .9fr 1fr .85fr 1fr .75fr; border-top:1px solid var(--line); align-items: center; }
    .compare-row:first-child { border-top:0; background:#f8fafc; font-weight:900; color:#344054; }
    .compare-row.best { background:#f3f7ff; }
    .compare-row span { padding:18px 22px; min-width:0; }
    .compare-provider { display:flex; align-items:center; gap:8px; font-weight:900; }
    .best-badge { display:inline-flex; border-radius:999px; padding:4px 7px; background:var(--blue); color:#fff; font-size:11px; font-weight:900; }
    .compare-price b { display:block; color:var(--blue); font-size:18px; }
    .compare-price small { display:block; color:var(--muted); margin-top:4px; }
    .compare-action { font-weight:900; color:var(--blue); text-align:center; }
    .compare-action.button { color:#fff; padding:10px 12px; justify-content:center; }
    .tools-grid { display:grid; grid-template-columns: repeat(4, 1fr); gap:12px; }
    .tool-link { background:#fff; border:1px solid var(--line); border-radius:8px; padding:14px; color:#344054; font-weight:800; }
    .live-toast { position: fixed; left: 18px; bottom: 18px; width: min(330px, calc(100% - 36px)); background: #fff; border: 1px solid var(--line); border-radius: 8px; padding: 14px 16px; box-shadow: 0 18px 50px rgba(16,24,40,.18); transform: translateY(140%); opacity: 0; transition: .28s ease; z-index: 20; }
    .live-toast.show { transform: translateY(0); opacity: 1; }
    .live-toast b { display:block; margin-bottom:4px; }
    .live-toast span { display:block; color:var(--muted); font-size:13px; line-height:1.35; }
    footer { padding: 42px 0; border-top: 1px solid var(--line); color: var(--muted); font-size: 13px; background:#fff; }
    .footer-grid { display:grid; grid-template-columns: 1.2fr repeat(3, 1fr); gap:28px; }
    .footer-column h3 { margin:0 0 14px; color:#0b1220; font-size:15px; }
    .footer-column a, .footer-column span { display:block; color:#344054; margin:0 0 12px; }
    .footer-column p { margin:0; line-height:1.55; }
    @media (max-width: 920px) {
      .hero { grid-template-columns: 1fr; min-height: auto; padding-top: 12px; }
      .hero-visual { min-height: 460px; }
      .fox-showcase { min-height: 440px; }
      .fox-showcase img { width: min(88%, 360px); }
      .demo-stage, .report-viewer { max-width: 720px; }
      .pricing, .membership-stats, .membership-plans, .bands, .sample-grid, .reviews, .faq, .tools-grid, .policy-grid, .footer-grid { grid-template-columns: 1fr; }
      .prepare-grid, .why-panel, .trust-icons { grid-template-columns: 1fr; }
      .risk-story { grid-template-columns: 1fr; }
      .prepare-media { border-right: 0; border-bottom: 1px solid var(--line); }
      .included-list { grid-template-columns: repeat(2, 1fr); }
      .compare-row { grid-template-columns: 1fr; }
      .compare-row span { border-left:0; border-top:1px solid var(--line); }
      .compare-row span:first-child { border-top:0; }
      .contact-panel { grid-template-columns: 1fr; }
      .section-head { display: block; }
      .section-head p { margin-top: 10px; }
    }
    @media (max-width: 640px) {
      .shell { width: min(100% - 20px, 1160px); }
      .nav { display: none; }
      h1 { font-size: 42px; }
      .lead { font-size: 16px; }
      .hero-visual { min-height: 390px; }
      .fox-showcase { min-height: 370px; }
      .fox-showcase img { width: min(86%, 320px); }
      .vin-search-row { grid-template-columns: 1fr; }
      .prepare-header { display: block; }
      .prepare-header .button { width: 100%; margin-top: 14px; }
      .prepare-details h2 { font-size: 26px; }
      .record-grid, .photo-strip, .included-list { grid-template-columns: 1fr; }
      .photo-strip img { height: 150px; }
      .risk-card img { height: auto; }
      .spec-list div { grid-template-columns: 1fr; }
      .mascot-card { align-items: flex-start; }
      .mascot-card img { width: 88px; height: 104px; }
      .report-shell { height: 540px; min-height: 420px; }
      .report-alerts { grid-template-columns: 1fr; }
      .report-row, .timeline-item { grid-template-columns: 1fr; }
      .portal-head, .demo-controls { grid-template-columns: 1fr; display: grid; }
      .mini-stats { grid-template-columns: 1fr; }
      table, thead, tbody, tr, th, td { display: block; width: 100%; }
      thead { display: none; }
      tbody { display: grid; gap: 8px; padding: 10px; }
      tr { border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
      td { display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: 8px; border-bottom: 1px solid var(--line); overflow-wrap: anywhere; }
      td::before { content: attr(data-label); color: #344054; font-size: 11px; font-weight: 900; text-transform: uppercase; }
      td:last-child { border-bottom: 0; }
      .scribble { display: none; }
    }
  </style>
</head>
<body>
  <header class="shell topbar">
    <a class="brand" href="/"><span class="brand-mark"><img src="/assets/fox-head.jpg" alt="Cheaper Carfax Report" /></span><span>Cheaper Carfax Report</span></a>
    <nav class="nav"><a href="#demo">Portal Demo</a><a href="#pricing">Pricing</a><a href="#membership">Membership</a><a href="#comparison">Compare</a></nav>
    <a class="button secondary" href="#pricing">View Plans</a>
  </header>

  <main>
    <div class="shell hero">
      <div class="hero-main">
        <p class="eyebrow">Check before you buy</p>
        <h1>Carfax Report <span>$5 Each</span></h1>
        <p style="margin:14px 0 0;font-size:22px;font-weight:700;line-height:1.4;overflow-wrap:break-word"><a href="#pricing">Monthly unlimited CARFAX account available.</a></p>
        <p class="lead">Check vehicle history before buying a used car. One report costs $5, with bundles available when you are comparing more than one vehicle. Independent report access service, not affiliated with CARFAX.</p>
        <div class="customer-proof"><span class="avatar-stack"><img src="/assets/review-junior.jpg" alt="Customer" /><img src="/assets/review-christian.jpg" alt="Customer" /><img src="/assets/review-alejandro.jpg" alt="Customer" /></span><strong>Buyer feedback</strong><span>from real report customers below</span></div>
        <div class="trust-row"><span>Fast report access</span><span>Saved report history</span><span>Secure Stripe checkout</span></div>
        <div class="vin-search hero-search">
          <div class="search-tabs"><button class="active" id="vinTab" type="button">Enter VIN</button><button id="plateTab" type="button">License Plate</button></div>
          <label id="heroSearchLabel" for="heroVin">Preview vehicle information</label>
          <div class="vin-search-row">
            <input id="heroVin" value="1FTEW1EG8HFA45373" maxlength="17" autocomplete="off" placeholder="Enter 17-character VIN" />
            <select id="heroState" aria-label="State"><option value="CA">CA</option><option value="TX">TX</option><option value="FL">FL</option><option value="NY">NY</option><option value="NC">NC</option><option value="GA">GA</option><option value="AZ">AZ</option><option value="NV">NV</option><option value="WA">WA</option></select>
            <button class="button" id="heroVinButton" type="button">Check My VIN</button>
          </div>
          <div id="heroVinResult" class="vin-result ok"></div>
        </div>
        <div class="hero-actions">
          <a class="button" href="${singleCheckout}">Check My VIN For $5</a>
          <a class="button secondary" href="#pricing">View Bundles</a>
        </div>
        <div class="checkout-strip"><span>SSL secured</span><strong>stripe</strong><span>256-bit encrypted checkout</span></div>
      </div>
      <aside class="hero-visual" aria-label="Cheaper Carfax Report preview">
        <div class="fox-showcase">
          <img src="/assets/car-fox.jpg" alt="Cheaper Carfax Report mascot" />
        </div>
      </aside>
    </div>

    <section id="vinPreparedReport" class="shell vin-prepare" aria-live="polite">
      <div class="prepare-wrap">
        <div class="prepare-header">
          <div><b id="prepHeadline">Vehicle History Preview</b><span id="prepSubhead">Review the key risk categories before checkout.</span></div>
          <a class="button" href="${singleCheckout}">Get Full Report For $5</a>
        </div>
        <div class="prepare-grid">
          <div class="prepare-media">
            <div class="vehicle-photo"><img id="prepVehiclePhoto" src="https://images.unsplash.com/photo-1552519507-da3b142c6e3d?auto=format&fit=crop&w=1000&q=82" alt="Vehicle preview" /></div>
            <p class="vehicle-photo-note">Representative vehicle image matched as closely as possible from VIN details. Full report access can include title, sale, damage, mileage, ownership, and photo records when available.</p>
          </div>
          <div class="prepare-details">
            <span class="vin-chip" id="prepVinChip">VIN preview</span>
            <h2 id="prepTitle">History Report Preview</h2>
            <div class="spec-list">
              <div><span>Trim</span><b id="prepTrim">Available in full report</b></div>
              <div><span>Engine</span><b id="prepEngine">Available in full report</b></div>
              <div><span>Style</span><b id="prepStyle">Available in full report</b></div>
              <div><span>MSRP</span><b id="prepMsrp">Available in full report</b></div>
            </div>
            <div class="history-alert">
              <strong>History alert</strong>
              <p>This vehicle may have damage, title, ownership, recall, sale, or mileage records. Unlock the full report before you buy.</p>
            </div>
            <div class="record-grid">
              <div class="record-card"><span class="mark">!</span><b>Ownership History</b><span>Records may be available</span></div>
              <div class="record-card"><span class="mark">!</span><b>DMV Title History</b><span>Title events may be available</span></div>
              <div class="record-card"><span class="mark">!</span><b>Safety Recalls</b><span id="prepRecalls">Recall records may be available</span></div>
              <div class="record-card"><span class="mark">!</span><b>Sales Entries</b><span id="prepSales">Auction and sale history may appear</span></div>
            </div>
          </div>
        </div>
        <div class="included-panel">
          <h3>What’s in the full vehicle history report?</h3>
          <ul class="included-list">
            <li>Ownership History</li>
            <li>Sales History & Photos</li>
            <li>Odometer Rollback Alert</li>
            <li>Title History</li>
            <li>Theft Records</li>
            <li>Accident & Damage</li>
            <li>Insurance, Junk & Salvage</li>
            <li>Lien & Impound</li>
            <li>NMVTIS Title Brands</li>
            <li>VIN Specs & Key Features</li>
            <li>Market Values</li>
            <li>Warranty Information</li>
          </ul>
        </div>
        <div class="why-panel">
          <div>
            <h3 id="prepWhyTitle">Why check this vehicle before you buy?</h3>
            <p id="prepWhyCopy">A full vehicle history report can reveal records a seller may not mention, including accident, title, mileage, ownership, sale, service, and recall details. One report can help you avoid expensive hidden problems.</p>
          </div>
          <div class="prepare-cta">
            <b>$5</b>
            <span>instant report access after checkout</span>
            <a class="button" href="${singleCheckout}">Get Full Report</a>
          </div>
        </div>
        <div class="history-risk">
          <h3 id="prepRiskTitle">Why do you need to purchase the full history report?</h3>
          <p id="prepRiskCopy">Used vehicles can look clean after repairs, even when a previous record shows accident damage, total loss, salvage, auction sale, mileage issues, or title problems. Before you buy, a full history report helps you review critical records that sellers may not mention.</p>
          <div class="risk-story">
            <div class="risk-card">
              <img src="/assets/risk-before-sale.png" alt="Example of damage records before a vehicle sale" />
              <span>Damage or auction photos can reveal what the listing does not show.</span>
            </div>
            <div class="risk-card scam">
              <img src="/assets/risk-on-sale.png" alt="Example of cleaned vehicle listing photos after repair" />
              <span>The same vehicle can appear clean later. Check the report before sending money or meeting the seller.</span>
            </div>
          </div>
        </div>
        <div class="trust-icons">
          <div class="trust-icon"><b>Instant VIN Check</b><span>Start with your VIN and open the report link after checkout.</span></div>
          <div class="trust-icon"><b>Secure Payments</b><span>Stripe checkout with card, Apple Pay when available, and other supported methods.</span></div>
          <div class="trust-icon"><b>Saved Report Access</b><span>Your customer portal keeps report links and notes organized.</span></div>
          <div class="trust-icon"><b>Support Help</b><span>If a report link does not open correctly, contact us and we will help fix the order.</span></div>
        </div>
      </div>
    </section>

    <section class="shell report-preview-section">
      <div class="section-head">
        <h2>Preview A CARFAX Report</h2>
        <p>2017 Ford F-150 XLT &middot; Full six-page sample report.</p>
      </div>
      <div class="report-viewer" aria-label="Scrollable vehicle history report preview">
        <div class="browser-bar"><span class="dot"></span><span class="dot"></span><span class="dot"></span><span>sample report preview</span></div>
        <div class="report-shell" role="region" aria-label="Six-page CARFAX sample report" tabindex="0" style="overflow:auto">
          ${Array.from({ length: 6 }, (_, i) => '<img src="/assets/sample-f150/page-' + (i + 1) + '.jpg" alt="CARFAX report for 2017 Ford F-150 XLT, page ' + (i + 1) + ' of 6" width="1237" height="1600" loading="lazy" style="display:block;width:100%;height:auto;border-bottom:1px solid #ddd" />').join('')}
        </div>
        <div class="report-open-row"><span>2017 Ford F-150 XLT &middot; 6 pages</span><a href="/assets/sample-f150/report.pdf" target="_blank" rel="noopener">Open full PDF</a></div>
      </div>
    </section>

    <section id="demo" class="shell portal-demo-section">
      <div class="section-head">
        <h2>One Portal For Every Report</h2>
        <p>After the customer opens a report, the portal saves the VIN, vehicle note, date, and reopen button so every checked car stays organized.</p>
      </div>
      <div class="demo-stage" aria-label="Interactive bundle demo">
        <div class="browser-bar"><span class="dot"></span><span class="dot"></span><span class="dot"></span><span>secure customer portal</span></div>
        <div class="portal">
          <div class="portal-head">
            <div><strong>Vehicle Report Bundle</strong><span>Customer account: 32***55</span></div>
            <div><strong id="demoRemaining">6</strong><span>reports available</span></div>
          </div>
          <div class="mini-stats">
            <div class="mini-stat"><b id="demoTotal">10</b><span>Total in bundle</span></div>
            <div class="mini-stat"><b id="demoUsed">4</b><span>Used</span></div>
            <div class="mini-stat"><b id="demoLeft">6</b><span>Remaining</span></div>
          </div>
          <div class="demo-controls">
            <input id="demoVin" value="1FTEW1EG8HFA45373" aria-label="Demo VIN" />
            <button class="button" id="demoRun" type="button">Run Demo Check</button>
          </div>
          <div id="demoNotice" class="demo-note ok"></div>
          <table>
            <thead><tr><th>Slot</th><th>Status</th><th>VIN / Plate</th><th>Vehicle Note</th><th>Action</th></tr></thead>
            <tbody id="demoRows"></tbody>
          </table>
          <div class="demo-actions">
            <button class="button secondary" id="demoDuplicate" type="button">Try Previous VIN</button>
            <button class="button secondary" id="demoRefill" type="button">Refill +10</button>
          </div>
        </div>
        <div class="scribble one">one link for the customer<svg viewBox="0 0 120 46"><path d="M7 7 C36 11 55 20 78 35 M78 35 L66 25 M78 35 L60 39"/></svg></div>
        <div class="scribble two">history stays saved<svg viewBox="0 0 120 46"><path d="M100 8 C70 13 42 23 20 36 M20 36 L34 25 M20 36 L39 39"/></svg></div>
        <div class="scribble three">refill in batches<svg viewBox="0 0 120 46"><path d="M12 32 C45 18 68 15 105 12 M105 12 L91 5 M105 12 L91 22"/></svg></div>
      </div>
    </section>

    <section id="pricing" class="shell">
      <div class="section-head">
        <h2>Simple Report Pricing</h2>
        <p>Choose single checks for one car or bundles for regular shoppers. Monthly dealer plans are listed separately below.</p>
      </div>
      <div class="pricing">
        <article class="price-card featured">
          <h3>Single Report</h3>
          <div class="price">$5 <small>each</small></div>
          <p>Best for checking one vehicle before you buy.</p>
          <ul><li>One report link</li><li>VIN or plate lookup</li><li>Fast delivery</li></ul>
          <a class="button" href="${singleCheckout}">Get Report</a>
          <div class="custom-bundle-box">
            <div class="custom-bundle-head"><b>Custom bundle</b><span id="customPrice">$10.00</span></div>
            <div class="custom-stepper">
              <button id="customMinus" type="button" aria-label="Remove one report">-</button>
              <input id="customQty" type="number" min="2" max="100" value="2" aria-label="Custom report quantity" />
              <button id="customPlus" type="button" aria-label="Add one report">+</button>
            </div>
            <p class="custom-bundle-note">Create one reusable portal link for future checks. Add it to your home screen and reopen saved reports anytime.</p>
            <a class="button secondary" id="customCheckout" href="${customCheckout}?qty=2">Buy Custom Bundle</a>
          </div>
        </article>
        <article class="price-card">
          <h3>11 Report Bundle</h3>
          <div class="price">$50 <small>/ 11 reports</small></div>
          <p>For shoppers comparing several vehicles.</p>
          <ul><li>One customer portal link</li><li>Saved report history</li><li>About $4.55 per report</li></ul>
          <a class="button secondary" href="${bundleCheckout}">Buy 11 Pack</a>
        </article>
        <article class="price-card">
          <h3>33 Report Bundle</h3>
          <div class="price">$80 <small>/ 33 reports</small></div>
          <p>Best value for active buyers and small dealers.</p>
          <ul><li>33 report credits</li><li>Customer account portal</li><li>Reopen previous reports</li></ul>
          <a class="button secondary" href="${valueCheckout}">Buy 33 Pack</a>
        </article>
        ${unlimitedCard}
      </div>
    </section>

    <section id="membership" class="shell">
      <div class="membership-stats">
        <div class="membership-stat"><b>From $5</b><span>start with one vehicle report</span></div>
        <div class="membership-stat"><b>Saved</b><span>reopen previous report history</span></div>
        <div class="membership-stat"><b>Stripe</b><span>secure encrypted checkout</span></div>
      </div>
      <div class="section-head">
        <h2>Choose Your Monthly Plan</h2>
        <p>Choose a recurring report-credit plan, or Monthly Unlimited for one month with a one-time $130 payment and no automatic renewal.</p>
      </div>
      <div class="membership-plans">
        <article class="price-card">
          <h3>Starter Plan</h3>
          <div class="price">$40 <small>/ month</small></div>
          <p>10 reports for the first month, delivered in a saved customer portal.</p>
          <ul><li>10 reports first month</li><li>Dashboard portal</li><li>Email support</li><li>Cancel anytime</li></ul>
          <a class="button secondary" href="${starterCheckout}">Get Started</a>
        </article>
        <article class="price-card popular">
          <span class="plan-badge">Most Popular</span>
          <h3>Growth Plan</h3>
          <div class="price">$69 <small>/ month</small></div>
          <p>22 reports for the first month for active shopping and dealer checks.</p>
          <ul><li>22 reports first month</li><li>Dashboard portal</li><li>Priority support</li><li>Cancel anytime</li></ul>
          <a class="button" href="${proCheckout}">Get Started</a>
        </article>
        <article class="price-card">
          <span class="plan-badge">Best Value</span>
          <h3>Volume Plan</h3>
          <div class="price">$99 <small>/ month</small></div>
          <p>50 reports for the first month for higher-volume buyer workflows.</p>
          <ul><li>50 reports first month</li><li>Dashboard portal</li><li>Priority support</li><li>Cancel anytime</li></ul>
          <a class="button secondary" href="${premiumCheckout}">Get Started</a>
        </article>
        ${unlimitedCard}
      </div>
    </section>

    <section class="shell">
      <div class="section-head">
        <h2>Real Report Access, Organized Better</h2>
        <p>Your customer opens the live vehicle history report page from the report link. The portal adds organization: saved VIN history, automatic notes, and one place to reopen past reports.</p>
      </div>
      <div class="sample-grid">
        <div class="sample-report">
          <div class="sample-report-head"><b>Sample Vehicle History Report</b><span>Live report page</span></div>
          <div class="sample-report-body">
            <div class="sample-line"><span>Vehicle</span><strong>2017 Ford F-150 XLT</strong></div>
            <div class="sample-line"><span>VIN</span><strong>1FTEW1EG8HFA45373</strong></div>
            <div class="sample-line"><span>Records</span><strong>Title, mileage, ownership, service history</strong></div>
            <div class="sample-line"><span>Portal</span><strong>Saved automatically for reopening</strong></div>
          </div>
        </div>
        <div class="sample-copy">
          <p><strong>Not a screenshot. Not a rewritten summary.</strong></p>
          <p>The buyer uses the portal to open the report link directly, then the portal saves the VIN, vehicle note, date opened, and previous-report button for future reference.</p>
          <p>This makes it easier for dealers and repeat buyers to compare cars without losing track of which report belongs to which vehicle.</p>
          <a class="button secondary" href="#demo">Try The Interactive Demo</a>
        </div>
      </div>
    </section>

    <section id="dealer" class="shell">
      <div class="section-head">
        <h2>Built For Repeat Checking</h2>
        <p>The monthly plan is designed to feel simple for customers while keeping report delivery controlled and reliable behind the scenes.</p>
      </div>
      <div class="bands">
        <div class="band"><b>Batch Refill System</b><p>Dealer accounts are refilled in groups of reports instead of exposing unlimited credits at once.</p></div>
        <div class="band"><b>Customer Account Link</b><p>The same phone or account ID keeps every bundle connected under one history.</p></div>
        <div class="band"><b>Automatic VIN Notes</b><p>Clean VINs are decoded into year, make, model, and trim so records are easier to scan.</p></div>
        <div class="band"><b>Fair Use Access</b><p>Monthly access is made for normal dealer workflow, not automated scraping or extreme bulk pulls.</p></div>
      </div>
    </section>

    <section class="shell">
      <div class="section-head">
        <h2>Customer Feedback</h2>
        <p>Real Facebook Marketplace feedback from customers who bought vehicle reports and worked with us directly.</p>
      </div>
      <div class="reviews">
        <div class="review"><div class="review-head"><div class="letter-avatar">RD</div><div><span class="review-name">Reuben David</span><span class="review-meta">United States</span></div></div><div class="stars"><i></i><i></i><i></i><i></i><i></i></div><p>Received the report in a timely manner. Had a question and they were quick to respond. Cheaper than carfax.com and same info!</p></div>
        <div class="review"><div class="review-head"><div class="letter-avatar">MC</div><div><span class="review-name">Marco C.</span><span class="review-meta">TX</span></div></div><div class="stars"><i></i><i></i><i></i><i></i><i></i></div><p>Way better than paying full price every time. The portal keeps my reports organized and easy to reopen.</p></div>
        <div class="review"><div class="review-head"><img class="review-avatar" src="/assets/review-junior.jpg" alt="dennis urban" /><div><span class="review-name">dennis urban</span><span class="review-meta">United States</span></div></div><div class="stars"><i></i><i></i><i></i><i></i><i></i></div><p>Took dealership plan even though I was skeptical. Definitely worth it. Can't beat the price. The owner is a nice guy as well.</p></div>
        <div class="review"><div class="review-head"><div class="letter-avatar">AM</div><div><span class="review-name">Anas mouss</span><span class="review-meta">Morocco</span></div></div><div class="stars"><i></i><i></i><i></i><i></i><i></i></div><p>Running reports on many vehicles was never viable because of the cost. The first car I checked had six owners, three accidents, and an odometer rollback. Dodged a bullet.</p></div>
        <div class="review"><div class="review-head"><img class="review-avatar" src="/assets/review-alejandro.jpg" alt="ItsZelt" /><div><span class="review-name">ItsZelt</span><span class="review-meta">United States</span></div></div><div class="stars"><i></i><i></i><i></i><i></i><i></i></div><p>Got the report in like 30 seconds. Same info as the $40 one I paid for last year. Works fine.</p></div>
        <div class="review"><div class="review-head"><img class="review-avatar" src="/assets/review-christian.jpg" alt="Customer" /><div><span class="review-name">Verified buyer</span><span class="review-meta">CA</span></div></div><div class="stars"><i></i><i></i><i></i><i></i><i></i></div><p>Fast checkout, report opened correctly, and support helped me quickly when I had a question.</p></div>
      </div>
    </section>

    <section class="shell">
      <div class="section-head">
        <h2>FAQ</h2>
        <p>Quick answers before you start checking vehicles.</p>
      </div>
      <div class="faq">
        <div class="faq-item"><b>Can I get a free Carfax report here?</b><p>Full reports on this website are not free: one report costs $5. The vehicle information preview before checkout is not a full history report and does not establish that a vehicle has no accidents or title issues.</p></div>
        <div class="faq-item"><b>Looking for a cheaper Carfax report?</b><p>Choose a $5 single report for one vehicle, or compare our bundle prices for several vehicles. Check the sample report and pricing before purchasing.</p></div>
        <div class="faq-item"><b>How does monthly access work?</b><p>Your first-month report credits are delivered to a saved customer portal after checkout. Future service is handled with support.</p></div>
        <div class="faq-item"><b>Why batch refills?</b><p>Batch refills keep the portal stable, prevent accidental overuse, and make sure every report link is tracked properly.</p></div>
        <div class="faq-item"><b>Can I reopen old reports?</b><p>Yes. Previous reports stay saved in your customer portal with VIN or plate history and vehicle notes when available.</p></div>
        <div class="faq-item"><b>Does it work on mobile?</b><p>Yes. The customer portal is designed for phones and desktop browsers.</p></div>
        <div class="faq-item"><b>Can I buy just one report?</b><p>Yes. Single reports are available for one-car checks.</p></div>
        <div class="faq-item"><b>What happens if I use all my reports?</b><p>You can buy another bundle or contact support for help adding more credits to the same portal.</p></div>
      </div>
    </section>

    <section class="shell">
      <div class="section-head">
        <h2>Every Carfax Alternative Compared</h2>
        <p>Cheaper Carfax Report is built for shoppers and small dealers who want fast official report access at a better price.</p>
      </div>
      <div id="comparison" class="compare-table">
        <div class="compare-row"><span>Provider</span><span>Price</span><span>Data Source</span><span>Delivery</span><span>Rating</span><span>Action</span></div>
        <div class="compare-row best">
          <span class="compare-provider">Cheaper Carfax Report <em class="best-badge">BEST</em></span>
          <span class="compare-price"><b>$5</b><small>per report</small></span>
          <span>Official report access</span><span>Instant</span><span>Best value</span><span><a class="button compare-action" href="${singleCheckout}">Get Report</a></span>
        </div>
        <div class="compare-row"><span class="compare-provider">Carfax.com</span><span class="compare-price"><b>$39.99</b><small>per report</small></span><span>Official Carfax</span><span>Instant</span><span>N/A</span><span class="compare-action">Compare</span></div>
        <div class="compare-row"><span class="compare-provider">AutoCheck</span><span class="compare-price"><b>$24.99</b><small>per report</small></span><span>Experian</span><span>Instant</span><span>3.5/5</span><span class="compare-action">Compare</span></div>
        <div class="compare-row"><span class="compare-provider">EpicVIN</span><span class="compare-price"><b>$14.99</b><small>per report</small></span><span>NMVTIS</span><span>Instant</span><span>3.8/5</span><span class="compare-action">Compare</span></div>
        <div class="compare-row"><span class="compare-provider">Bumper</span><span class="compare-price"><b>$29.99</b><small>per month</small></span><span>NMVTIS</span><span>Instant</span><span>2.5/5</span><span class="compare-action">Compare</span></div>
        <div class="compare-row"><span class="compare-provider">ClearVIN</span><span class="compare-price"><b>$15.99</b><small>per report</small></span><span>NMVTIS</span><span>Instant</span><span>3.5/5</span><span class="compare-action">Compare</span></div>
        <div class="compare-row"><span class="compare-provider">VinGurus</span><span class="compare-price"><b>~$10-15</b><small>per report</small></span><span>Varies</span><span>Varies</span><span>3.2/5</span><span class="compare-action">Compare</span></div>
      </div>
    </section>

    <section class="shell">
      <div class="section-head">
        <h2>Tools</h2>
        <p>Quick paths customers expect when they land on the page.</p>
      </div>
      <div class="tools-grid">
        <a class="tool-link" href="#pricing">VIN Check</a>
        <a class="tool-link" href="#pricing">License Plate Lookup</a>
        <a class="tool-link" href="#demo">Saved Report Portal</a>
        <a class="tool-link" href="#dealer">Dealer Plan</a>
      </div>
    </section>

    <section class="shell">
      <div class="fine-print">Monthly plans include the first-month report credits shown above. Your reports stay organized in one portal so previous checks are easy to reopen.</div>
    </section>

    <section id="refund-policy" class="shell">
      <div class="section-head">
        <h2>Refund Policy</h2>
        <p>Clear, simple policy for digital vehicle history reports and monthly report credits.</p>
      </div>
      <div class="policy-grid">
        <div class="policy-card"><b>Before delivery</b><p>If your order has not been fulfilled yet, contact us as soon as possible and we can cancel or refund the order.</p></div>
        <div class="policy-card"><b>After report access</b><p>If a delivered report link does not open correctly, contact support and we will help fix the order.</p></div>
        <div class="policy-card"><b>Issue with an order</b><p>If a report link does not open or the wrong product is delivered, email us and we will replace the report credit or help resolve the issue.</p></div>
      </div>
    </section>

    <section id="contact" class="shell">
      <div class="contact-panel">
        <div><h2>Ready To Check Vehicles?</h2><p>Choose single reports, bundles, or monthly dealer access. After purchase, your customer portal link is created for your account.</p><div class="contact-lines"><a href="mailto:jojicookin@gmail.com">jojicookin@gmail.com</a><span>Pasadena, CA</span></div></div>
        <a class="button" href="#pricing">Choose A Plan</a>
      </div>
    </section>
  </main>

  <div class="live-toast" id="liveToast" aria-live="polite"></div>

  <footer>
    <div class="shell footer-grid">
      <div class="footer-column"><h3>Cheaper Carfax Report</h3><p>Customer portal, saved history, and dealer-style report access for shoppers and small dealerships.</p></div>
      <div class="footer-column"><h3>Compare</h3><a href="/carfax-alternative">Carfax Alternative</a><a href="/carfax-alternative">vs Carfax.com</a><a href="/carfax-alternative">vs AutoCheck</a><a href="/carfax-alternative">vs EpicVIN</a><a href="/carfax-alternative">vs Bumper</a><a href="/carfax-alternative">vs ClearVIN</a><a href="/carfax-alternative">vs carVertical</a></div>
      <div class="footer-column"><h3>Tools</h3><a href="/cheap-carfax-report">VIN Check</a><a href="/license-plate-lookup">License Plate Lookup</a><a href="#demo">Saved Report Portal</a><a href="/dealer-carfax-reports">Membership Plans</a></div>
      <div class="footer-column"><h3>Support</h3><a href="#pricing">Pricing</a><a href="#membership">Membership</a><a href="/refund-policy">Refund Policy</a><a href="#contact">Contact</a><a href="mailto:jojicookin@gmail.com">jojicookin@gmail.com</a><span>Pasadena, CA</span><span>Secure Stripe checkout</span></div>
    </div>
  </footer>

  <script>
    let heroSearchMode = 'vin';
    const knownPlatePreview = {
      'CA:9LUT251': '2006 BMW 330Ci'
    };
    function setHeroSearchMode(mode) {
      heroSearchMode = mode;
      document.getElementById('vinTab').classList.toggle('active', mode === 'vin');
      document.getElementById('plateTab').classList.toggle('active', mode === 'plate');
      document.getElementById('heroState').style.display = mode === 'plate' ? 'block' : 'none';
      document.getElementById('heroSearchLabel').textContent = mode === 'plate' ? 'Preview by license plate' : 'Preview vehicle information';
      document.getElementById('heroVin').maxLength = mode === 'plate' ? 10 : 17;
      document.getElementById('heroVin').placeholder = mode === 'plate' ? 'Enter license plate' : 'Enter 17-character VIN';
    }
    function setText(id, value) {
      const node = document.getElementById(id);
      if (node) node.textContent = value || 'Available in full report';
    }
    function vehiclePhotoFor(data) {
      const make = String(data.make || '').toLowerCase();
      const model = String(data.model || '').toLowerCase();
      if (make.includes('bmw') && (model.includes('3') || model.includes('series'))) return 'https://commons.wikimedia.org/wiki/Special:FilePath/BMW%20330Ci%20Sport%20Convertible%20-%20Flickr%20-%20The%20Car%20Spy%20%2822%29.jpg';
      if (make.includes('bmw')) return 'https://commons.wikimedia.org/wiki/Special:FilePath/BMW%20330Ci%20Sport%20Convertible%20-%20Flickr%20-%20The%20Car%20Spy%20%2822%29.jpg';
      if (make.includes('tesla')) return 'https://images.unsplash.com/photo-1617704548623-340376564e68?auto=format&fit=crop&w=1000&q=82';
      if (make.includes('ford') || model.includes('f-150')) return 'https://images.unsplash.com/photo-1605893477799-b99e3b8b93fe?auto=format&fit=crop&w=1000&q=82';
      if (make.includes('toyota')) return 'https://images.unsplash.com/photo-1623869675781-80aa31012a5a?auto=format&fit=crop&w=1000&q=82';
      return 'https://images.unsplash.com/photo-1552519507-da3b142c6e3d?auto=format&fit=crop&w=1000&q=82';
    }
    function showPreparedReport(data) {
      const panel = document.getElementById('vinPreparedReport');
      if (!panel) return;
      const title = data.title || data.vehicle || 'Vehicle History Preview';
      setText('prepHeadline', title + ' History');
      setText('prepSubhead', 'VIN ' + data.vin + ' - preview the report categories before checkout.');
      setText('prepVinChip', 'VIN ' + data.vin);
      setText('prepTitle', title);
      setText('prepTrim', data.trim);
      setText('prepEngine', data.engine);
      setText('prepStyle', data.style);
      setText('prepMsrp', data.msrp);
      setText('prepRecalls', 'Recall records may be available');
      setText('prepSales', 'Sale history may be available');
      setText('prepWhyTitle', 'Why check this ' + title + '?');
      setText('prepWhyCopy', 'Before you buy, a full vehicle history report can help you review accident, title, mileage, ownership, sale, service, and recall records. One report can save you from hidden problems.');
      setText('prepRiskTitle', 'Why do you need to purchase the full history report for ' + title + '?');
      setText('prepRiskCopy', 'Thousands of used car buyers check history records to reveal what sellers may not mention. Before you buy, a full report can review 70+ important data points for this ' + title + ' and help you avoid hidden accident, title, mileage, ownership, sale, and salvage problems.');
      const photo = document.getElementById('prepVehiclePhoto');
      if (photo) photo.src = vehiclePhotoFor(data);
      panel.classList.add('show');
      panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    async function previewHeroVin() {
      const input = document.getElementById('heroVin');
      const result = document.getElementById('heroVinResult');
      if (heroSearchMode === 'plate') {
        const plate = input.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
        const state = document.getElementById('heroState').value;
        input.value = plate;
        if (!plate) {
          result.textContent = 'Enter a license plate to start. Full plate lookup is available after checkout.';
          result.className = 'vin-result show warn';
          return;
        }
        const previewVehicle = knownPlatePreview[state + ':' + plate];
        result.textContent = previewVehicle
          ? 'Plate lookup ready for ' + previewVehicle + '. Full report available after checkout.'
          : 'Plate lookup ready for ' + plate + ' (' + state + '). Full vehicle details available after checkout.';
        result.className = 'vin-result show ok';
        return;
      }
      const vin = input.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      input.value = vin;
      result.textContent = 'Checking VIN...';
      result.className = 'vin-result show ok';
      try {
        const response = await fetch('/api/decode-vin?vin=' + encodeURIComponent(vin));
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Unable to decode VIN.');
        result.textContent = data.vehicle + ' - preview ready below. Full report available after checkout.';
        result.className = 'vin-result show ok';
        showPreparedReport(data);
      } catch (error) {
        result.textContent = error.message || 'Enter a valid 17-digit VIN to preview vehicle information.';
        result.className = 'vin-result show warn';
      }
    }
    document.getElementById('heroVinButton').addEventListener('click', previewHeroVin);
    document.getElementById('heroVin').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') previewHeroVin();
    });
    document.getElementById('vinTab').addEventListener('click', () => setHeroSearchMode('vin'));
    document.getElementById('plateTab').addEventListener('click', () => setHeroSearchMode('plate'));
    setHeroSearchMode('vin');

    const customQtyInput = document.getElementById('customQty');
    const customPrice = document.getElementById('customPrice');
    const customCheckoutLink = document.getElementById('customCheckout');
    function clampCustomQty(value) {
      return Math.max(2, Math.min(100, Number.parseInt(value, 10) || 2));
    }
    function updateCustomCheckout() {
      const quantity = clampCustomQty(customQtyInput.value);
      customQtyInput.value = quantity;
      customPrice.textContent = '$' + (quantity * 5).toFixed(2);
      customCheckoutLink.href = '${customCheckout}?qty=' + quantity;
      customCheckoutLink.textContent = 'Buy ' + quantity + ' Report Bundle';
    }
    document.getElementById('customMinus').addEventListener('click', () => {
      customQtyInput.value = clampCustomQty(customQtyInput.value) - 1;
      updateCustomCheckout();
    });
    document.getElementById('customPlus').addEventListener('click', () => {
      customQtyInput.value = clampCustomQty(customQtyInput.value) + 1;
      updateCustomCheckout();
    });
    customQtyInput.addEventListener('input', updateCustomCheckout);
    updateCustomCheckout();

    const toastStates = ['California', 'Texas', 'Florida', 'North Carolina', 'Arizona', 'Georgia', 'Nevada', 'New York'];
    const toastVehicles = ['2022 Chevrolet Silverado', '2021 Toyota Camry', '2019 Honda Accord', '2020 Ford F-150', '2017 Ford F-150 XLT', '2018 BMW 3 Series', '2021 Nissan Rogue'];
    function showLiveToast() {
      const toast = document.getElementById('liveToast');
      const state = toastStates[Math.floor(Math.random() * toastStates.length)];
      const vehicle = toastVehicles[Math.floor(Math.random() * toastVehicles.length)];
      const action = Math.random() > 0.35 ? 'checked a report' : 'purchased a report';
      toast.innerHTML = '<b>Someone in ' + state + '</b><span>' + action + ' for a ' + vehicle + '</span><span>1 min ago</span>';
      toast.classList.add('show');
      setTimeout(() => toast.classList.remove('show'), 6500);
    }
    setTimeout(showLiveToast, 6000);
    setInterval(showLiveToast, 30000);

    const demoRows = [
      { slot: 1, vin: '2C3CDXBG8KH517831', note: '2019 Dodge Charger SXT', used: true },
      { slot: 2, vin: '4T1BF3EK2AU060791', note: '2010 Toyota Camry', used: true },
      { slot: 3, vin: 'WBA7T2C04NCH22042', note: '2022 BMW 7 Series 740i', used: true },
      { slot: 4, vin: '1FTEW1EG8HFA45373', note: '2017 Ford F-150 XLT', used: true }
    ];
    let total = 10;
    function renderDemo(message, type = 'ok') {
      const used = demoRows.length;
      const left = Math.max(0, total - used);
      document.getElementById('demoTotal').textContent = total;
      document.getElementById('demoUsed').textContent = used;
      document.getElementById('demoLeft').textContent = left;
      document.getElementById('demoRemaining').textContent = left;
      const rows = document.getElementById('demoRows');
      rows.innerHTML = '';
      demoRows.slice(-5).forEach((row) => {
        const tr = document.createElement('tr');
        tr.innerHTML = '<td data-label="Slot">#' + row.slot + '</td><td data-label="Status"><span class="pill">Used</span></td><td data-label="VIN / Plate">' + row.vin + '</td><td data-label="Vehicle Note">' + row.note + '</td><td data-label="Action"><button class="button secondary" type="button">Open Again</button></td>';
        rows.appendChild(tr);
      });
      const notice = document.getElementById('demoNotice');
      if (message) {
        notice.textContent = message;
        notice.className = 'demo-note show ' + type;
      } else {
        notice.className = 'demo-note';
      }
    }
    document.getElementById('demoRun').addEventListener('click', () => {
      const vin = document.getElementById('demoVin').value.trim().toUpperCase();
      const existing = demoRows.find((row) => row.vin === vin);
      if (existing) {
        renderDemo('Already checked: ' + existing.vin + ' - ' + existing.note + '. Opening it will not use another report.', 'warn');
        return;
      }
      demoRows.push({ slot: demoRows.length + 1, vin, note: 'Vehicle note generated automatically', used: true });
      renderDemo('New report saved to this customer portal.', 'ok');
    });
    document.getElementById('demoDuplicate').addEventListener('click', () => {
      document.getElementById('demoVin').value = '4T1BF3EK2AU060791';
      renderDemo('Already checked: 4T1BF3EK2AU060791 - 2010 Toyota Camry. Opening it will not use another report.', 'warn');
    });
    document.getElementById('demoRefill').addEventListener('click', () => {
      total += 10;
      renderDemo('Account refilled with 10 more reports. Same customer link, same saved history.', 'ok');
    });
    renderDemo('');
  </script>
</body>
</html>`;
}

function checkoutPendingHtml(plan, detail = '') {
  const label = planLabel(plan);
  const detailHtml = detail ? `<p><strong>Setup note:</strong> ${htmlAttr(detail)}</p>` : '';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${label} Checkout | Cheaper Carfax Report</title>
  <style>
    body { margin:0; min-height:100vh; display:grid; place-items:center; background:#f5f7fa; color:#101828; font-family:Arial,Helvetica,sans-serif; }
    main { width:min(560px, calc(100% - 32px)); background:#fff; border:1px solid #d9e0ea; border-radius:8px; padding:28px; box-shadow:0 14px 40px rgba(16,24,40,.08); }
    h1 { margin:0 0 10px; font-size:28px; }
    p { color:#5b6678; line-height:1.55; }
    a { display:inline-flex; align-items:center; justify-content:center; min-height:42px; margin-top:12px; border-radius:6px; padding:10px 14px; background:#185bd8; color:#fff; font-weight:800; text-decoration:none; }
  </style>
</head>
<body>
  <main>
    <h1>Checkout is being activated</h1>
    <p>${label} secure payment is almost ready. Please contact us to complete this order while Stripe checkout is being connected.</p>
    ${detailHtml}
    <a href="/#pricing">Back to plans</a>
  </main>
</body>
</html>`;
}

function orderHtml(order) {
  const replaced = order.resultType === 'manual-replacement' && Boolean(order.reclaimedDelivery);
  const manual = order.status === 'manual' || order.resultType === 'manual-replacement';
  const fulfilled = order.status === 'fulfilled' && !manual;
  const failed = order.status === 'failed';
  const title = fulfilled ? 'Your report is ready' : manual ? 'Payment received' : failed ? 'Order needs help' : 'Payment is being confirmed';
  const message = replaced ? 'Support has delivered a replacement report separately. Please use the replacement link sent to you.' : fulfilled
    ? (order.resultType === 'single' ? 'Open your report link below.' : 'Open your customer portal link below. Your reports are saved there.')
    : manual
      ? 'Your payment was received. We are preparing your report access and will contact you shortly.'
      : failed
        ? (order.error || 'Please contact support to finish this order.')
        : 'If you already paid, refresh this page in a few seconds.';
  const action = replaced ? '<p>You do not need to pay again. Contact support if you need your replacement link.</p>' : fulfilled
    ? `<a class="button" href="${htmlAttr(order.resultUrl)}" referrerpolicy="no-referrer">Open ${order.resultType === 'single' ? 'Report' : 'Portal'}</a><p><label for="reportLink">Your report link</label><input id="reportLink" readonly value="${htmlAttr(order.resultUrl)}" /></p><button class="button" id="copyReport" type="button">Copy report link</button><p>If this link does not open in Facebook, paste it into Safari or Chrome. You do not need to pay again.</p>`
    : `<a class="button" href="/order/${htmlAttr(order.id)}">Check payment status</a><p>Please do not pay again while this order is being checked.</p>`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title} | Cheaper Carfax Report</title>
  <link rel="icon" href="/favicon.ico" sizes="any" />
  <style>
    body { margin:0; min-height:100vh; display:grid; place-items:center; background:#f5f7fa; color:#101828; font-family:Arial,Helvetica,sans-serif; }
    * { box-sizing:border-box; }
    main { width:min(640px, calc(100% - 32px)); background:#fff; border:1px solid #d9e0ea; border-radius:8px; padding:28px; box-shadow:0 14px 40px rgba(16,24,40,.08); }
    input { width:100%; min-width:0; padding:12px; border:1px solid #d9e0ea; border-radius:6px; font-size:16px; }
    button { border:0; cursor:pointer; font:inherit; }
    h1 { margin:0 0 10px; font-size:30px; }
    p { color:#5b6678; line-height:1.55; }
    .button { display:inline-flex; align-items:center; justify-content:center; min-height:42px; border-radius:6px; padding:10px 14px; background:#185bd8; color:#fff; font-weight:800; text-decoration:none; }
    .link { overflow-wrap:anywhere; color:#344054; font-size:14px; }
  </style>
</head>
<body>
  <main>
    <h1>${title}</h1>
    <p>${htmlAttr(message)}</p>
    ${action}
    <p id="orderStatus" role="status"></p>
    <p>Order: ${htmlAttr(order.id)}<br><a href="mailto:jojicookin@gmail.com?subject=Order%20${htmlAttr(order.id)}">Contact support</a></p>
  </main>
  <script>
    const copy = document.getElementById('copyReport');
    if (copy) copy.addEventListener('click', async () => {
      const input = document.getElementById('reportLink');
      try {
        await navigator.clipboard.writeText(input.value);
        document.getElementById('orderStatus').textContent = 'Report link copied.';
      } catch (_) {
        input.focus(); input.select(); input.setSelectionRange(0, input.value.length);
        document.getElementById('orderStatus').textContent = 'Select and copy the report link above.';
      }
    });
    ${!fulfilled && !failed && !manual ? `
    let attempts = 0;
    async function checkPayment() {
      attempts++;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 16000);
      try {
        const response = await fetch(location.pathname + '?format=json', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Retry');
        const order = await response.json();
        if (['fulfilled', 'manual', 'failed'].includes(order.status)) { location.reload(); return; }
      } catch (_) {}
      finally { clearTimeout(timeout); }
      if (attempts < 12) setTimeout(checkPayment, 5000);
      else document.getElementById('orderStatus').textContent = 'Confirmation is taking longer than expected. Use Check payment status or contact support. Do not pay again.';
    }
    setTimeout(checkPayment, 3000);` : ''}
  </script>
</body>
</html>`;
}

function adminHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Report Inventory Admin</title>
  <style>
    body { font-family: Arial, Helvetica, sans-serif; margin: 0; background: #f4f6f8; color: #18212f; }
    .shell { width: min(1040px, calc(100% - 32px)); margin: 0 auto; padding: 28px 0; }
    h1 { margin: 0; }
    h2 { margin: 0 0 12px; font-size: 18px; }
    label { display: block; font-weight: 700; margin: 16px 0 8px; }
    input, textarea { width: 100%; border: 1px solid #d9dee7; border-radius: 6px; padding: 10px; font: inherit; }
    textarea { min-height: 220px; }
    button { margin-top: 16px; border: 0; border-radius: 6px; background: #1463ff; color: #fff; padding: 11px 14px; font-weight: 700; cursor: pointer; }
    button.secondary { background: #fff; color: #18212f; border: 1px solid #d9dee7; }
    .box { background: #fff; border: 1px solid #d9dee7; border-radius: 8px; padding: 16px; margin-top: 16px; }
    .stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-top: 18px; }
    .stat { background: #fff; border: 1px solid #d9dee7; border-radius: 8px; padding: 16px; }
    .stat strong { display: block; font-size: 30px; margin-bottom: 6px; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
    .muted { color: #667085; }
    .result { line-height: 1.5; }
    .order-list { display: grid; gap: 10px; }
    .order-item { border: 1px solid #e3e8ef; border-radius: 8px; padding: 10px; background: #fbfcfe; }
    .order-item strong { display: block; margin-bottom: 4px; }
    .order-meta { color: #667085; font-size: 13px; line-height: 1.45; }
    .assignment-list { display: grid; gap: 10px; }
    .assignment-item { border: 1px solid #e3e8ef; border-radius: 8px; padding: 10px; background: #fbfcfe; }
    .assignment-item strong { display: block; margin-bottom: 4px; }
    .assignment-source { display: inline-flex; align-items: center; min-height: 22px; border-radius: 999px; padding: 3px 8px; font-size: 12px; font-weight: 800; margin: 6px 0; background: #eef4ff; color: #175cd3; }
    .assignment-source.website-order { background: #edf8f2; color: #087443; }
    .assignment-source.manual-single-admin { background: #fff7e6; color: #9a5b00; }
    .assignment-source.bundle-admin { background: #f4f3ff; color: #5925dc; }
    .order-status { display: inline-flex; align-items: center; min-height: 22px; border-radius: 999px; padding: 3px 8px; font-size: 12px; font-weight: 800; margin-top: 6px; }
    .order-status.fulfilled { background: #edf8f2; color: #087443; }
    .order-status.manual { background: #eef4ff; color: #175cd3; }
    .order-status.pending { background: #fff7e6; color: #9a5b00; }
    .order-status.failed { background: #fff1f0; color: #b42318; }
    .order-link { display: inline-block; margin-top: 7px; color: #1463ff; font-weight: 800; overflow-wrap: anywhere; }
    @media (max-width: 760px) { .stats, .grid { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
  <main class="shell">
    <h1>Report Inventory Admin</h1>
    <p class="muted">Add report links to inventory, then generate customer bundles by quantity. Using the same customer phone/account ID combines balances and history.</p>

    <section class="stats">
      <div class="stat"><strong id="stockAvailable">...</strong><span class="muted">Available stock</span></div>
      <div class="stat"><strong id="stockAssigned">...</strong><span class="muted">Assigned to bundles</span></div>
      <div class="stat"><strong id="stockTotal">...</strong><span class="muted">Total links added</span></div>
    </section>

    <div class="grid">
      <section class="box">
        <h2>Add Inventory</h2>
        <p class="muted">Paste newly purchased report links here, one per line. Duplicates will be skipped.</p>
        <label>New inventory links</label>
        <textarea id="stockLinks" placeholder="https://carfax.codes/..."></textarea>
        <button id="addStock">Add to inventory</button>
        <p class="result" id="stockResult"></p>
      </section>

      <section class="box">
        <h2>Single Report Sale</h2>
        <p class="muted">Use this for one-report customers. It takes one link from available inventory and gives you the raw CARFAX link to send.</p>
        <button id="singleLink" type="button">Get single report link</button>
        <button id="copySingleLink" class="secondary" type="button" disabled>Copy link</button>
        <p class="result" id="singleResult"></p>
      </section>

      <section class="box">
        <h2>Recent Purchases</h2>
        <p class="muted">Latest 20 website orders from checkout.</p>
        <div class="order-list" id="orderRows">
          <p class="muted">Loading purchases...</p>
        </div>
      </section>

      <section class="box">
        <h2>Recent Inventory Assignments</h2>
        <p class="muted">Latest stock links taken from inventory. Use this to compare inventory movement against paid orders.</p>
        <div class="assignment-list" id="assignmentRows">
          <p class="muted">Loading assignments...</p>
        </div>
      </section>

      <section class="box">
        <h2>Release Bundle Back To Inventory</h2>
        <p class="muted">Use this only when a bundle was created by mistake and has not been sent to a customer. Unused report links return to available stock.</p>
        <label>Bundle token or customer link</label>
        <input id="releaseToken" placeholder="Example: a19e7bb128 or https://.../r/a19e7bb128" />
        <button id="releaseBundle" class="secondary" type="button">Release unused bundle</button>
        <p class="result" id="releaseResult"></p>
      </section>

      <section class="box">
        <h2>Create Bundle / Add Credits</h2>
        <label>Customer name</label>
        <input id="name" value="Customer" />
        <label>Customer phone or account ID</label>
        <input id="accountKey" placeholder="Example: 5551234567" />
        <label>Quantity from inventory</label>
        <input id="quantity" type="number" min="0" step="1" placeholder="Example: 20" />
        <label>Optional manual links</label>
        <textarea id="links" placeholder="Use this only when you want to create a bundle from manually pasted links instead of stock."></textarea>
        <button id="create">Create bundle / Add credits</button>
        <button id="refresh" class="secondary" type="button">Refresh inventory</button>
        <p class="result" id="result"></p>
      </section>
    </div>
  </main>
  <script>
    const password = new URLSearchParams(location.search).get('password') || '';
    async function api(path, options = {}) {
      const headers = {
        'content-type': 'application/json',
        ...(options.headers || {})
      };
      const response = await fetch(path + (path.includes('?') ? '&' : '?') + 'password=' + encodeURIComponent(password), {
        ...options,
        headers
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Request failed');
      return data;
    }
    async function copyText(value) {
      try {
        await navigator.clipboard.writeText(value);
        return true;
      } catch (error) {
        return false;
      }
    }
    async function loadInventory() {
      try {
        const data = await api('/api/inventory');
        document.getElementById('stockAvailable').textContent = data.available;
        document.getElementById('stockAssigned').textContent = data.assigned;
        document.getElementById('stockTotal').textContent = data.total;
      } catch (error) {
        document.getElementById('stockAvailable').textContent = 'ERR';
        document.getElementById('stockAssigned').textContent = 'ERR';
        document.getElementById('stockTotal').textContent = 'ERR';
        document.getElementById('stockResult').textContent = 'Inventory failed to load: ' + error.message + '. Check the password in the admin URL.';
      }
    }
    function formatOrderDate(value) {
      if (!value) return 'No time saved';
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
    }
    function renderOrders(orders) {
      const rows = document.getElementById('orderRows');
      if (!orders.length) {
        rows.innerHTML = '<p class="muted">No purchases yet.</p>';
        return;
      }
      rows.innerHTML = '';
      orders.forEach((order) => {
        const item = document.createElement('div');
        item.className = 'order-item';
        const buyer = order.customerEmail || 'Unknown customer';
        const when = formatOrderDate(order.paidAt || order.fulfilledAt || order.createdAt);
        const link = order.resultUrl ? '<a class="order-link" href="' + order.resultUrl + '" target="_blank" rel="noopener">Open delivered link</a>' : '';
        item.innerHTML =
          '<strong>' + buyer + '</strong>' +
          '<div class="order-meta">' + when + '<br>' + order.label + '</div>' +
          '<span class="order-status ' + order.status + '">' + order.status + '</span>' +
          (order.error ? '<div class="order-meta">' + order.error + '</div>' : '') +
          link;
        rows.appendChild(item);
      });
    }
    async function loadOrders() {
      try {
        const data = await api('/api/orders/recent');
        renderOrders(data.orders || []);
      } catch (error) {
        document.getElementById('orderRows').innerHTML = '<p class="muted">' + error.message + '</p>';
      }
    }
    function renderAssignments(assignments) {
      const rows = document.getElementById('assignmentRows');
      if (!assignments.length) {
        rows.innerHTML = '<p class="muted">No assigned inventory yet.</p>';
        return;
      }
      rows.innerHTML = '';
      assignments.forEach((item) => {
        const div = document.createElement('div');
        div.className = 'assignment-item';
        const sourceClass = String(item.sourceType || '').replace(/[^a-z0-9]+/g, '-');
        const details = item.sourceType === 'website order'
          ? (item.orderEmail || 'Unknown customer') + ' | ' + (item.orderLabel || 'Order') + ' | ' + (item.orderId || '')
          : item.sourceType === 'bundle/admin'
            ? 'Bundle ' + (item.assignedBundle || '') + (item.bundleAccount ? ' | Account ' + item.bundleAccount : '')
            : item.assignedBundle || 'manual';
        div.innerHTML =
          '<strong>' + formatOrderDate(item.assignedAt) + '</strong>' +
          '<span class="assignment-source ' + sourceClass + '">' + item.sourceType + '</span>' +
          '<div class="order-meta">' + details + '</div>' +
          '<a class="order-link" href="' + item.url + '" target="_blank" rel="noopener">' + item.url + '</a>';
        rows.appendChild(div);
      });
    }
    async function loadAssignments() {
      try {
        const data = await api('/api/inventory/recent');
        renderAssignments(data.assignments || []);
      } catch (error) {
        document.getElementById('assignmentRows').innerHTML = '<p class="muted">' + error.message + '</p>';
      }
    }
    document.getElementById('addStock').addEventListener('click', async () => {
      const links = document.getElementById('stockLinks').value.split('\\n').map((item) => item.trim()).filter(Boolean);
      try {
        const data = await api('/api/inventory/add', {
          method: 'POST',
          body: JSON.stringify({ links })
        });
        document.getElementById('stockResult').textContent = 'Added ' + data.added + ' links. Skipped duplicates: ' + data.skipped + '.';
        document.getElementById('stockLinks').value = '';
        await loadInventory();
        await loadOrders();
        await loadAssignments();
      } catch (error) {
        document.getElementById('stockResult').textContent = error.message;
      }
    });
    document.getElementById('singleLink').addEventListener('click', async (event) => {
      if (!confirm('Take 1 available report link from inventory for a single-report sale?')) return;
      const button = event.currentTarget;
      if (button.disabled) return;
      button.disabled = true;
      button.textContent = 'Getting link...';
      try {
        const data = await api('/api/inventory/single-link', {
          method: 'POST',
          headers: { 'x-admin-intent': 'single-link' },
          body: JSON.stringify({ confirm: 'single-link' })
        });
        const copied = await copyText(data.url);
        document.getElementById('singleResult').innerHTML = 'Single report link: <a href="' + data.url + '" target="_blank" rel="noopener">' + data.url + '</a><br><span class="muted">' + (copied ? 'Copied to clipboard. ' : 'Use Copy link if it was not copied. ') + 'Remaining stock: ' + data.inventory.available + '.</span>';
        const copyButton = document.getElementById('copySingleLink');
        copyButton.disabled = false;
        copyButton.dataset.url = data.url;
        await loadInventory();
        await loadOrders();
        await loadAssignments();
      } catch (error) {
        document.getElementById('singleResult').textContent = error.message;
        button.disabled = false;
        button.textContent = 'Get single report link';
      }
    });
    document.getElementById('copySingleLink').addEventListener('click', async () => {
      const url = document.getElementById('copySingleLink').dataset.url || '';
      if (!url) return;
      const copied = await copyText(url);
      document.getElementById('singleResult').innerHTML = 'Single report link: <a href="' + url + '" target="_blank" rel="noopener">' + url + '</a><br><span class="muted">' + (copied ? 'Copied to clipboard.' : 'Copy failed. Select and copy the link manually.') + '</span>';
    });
    document.getElementById('create').addEventListener('click', async () => {
      const customerName = document.getElementById('name').value.trim();
      const accountKey = document.getElementById('accountKey').value.trim();
      const links = document.getElementById('links').value.split('\\n').map((item) => item.trim()).filter(Boolean);
      const quantity = Number(document.getElementById('quantity').value || 0);
      try {
        const data = await api('/api/bundle', {
          method: 'POST',
          body: JSON.stringify({ customerName, accountKey, links, quantity })
        });
        const url = location.origin + '/r/' + data.token;
        document.getElementById('result').innerHTML = 'Customer link: <a href="' + url + '">' + url + '</a><br><span class="muted">Reports in this bundle: ' + data.bundle.total + '. Remaining stock: ' + data.inventory.available + '.</span>';
        document.getElementById('links').value = '';
        document.getElementById('quantity').value = '';
        await loadInventory();
        await loadOrders();
        await loadAssignments();
      } catch (error) {
        document.getElementById('result').textContent = error.message;
      }
    });
    document.getElementById('releaseBundle').addEventListener('click', async () => {
      const raw = document.getElementById('releaseToken').value.trim();
      const match = raw.match(new RegExp('/r/([a-zA-Z0-9_-]+)')) || raw.match(/^([a-zA-Z0-9_-]{4,64})$/);
      const token = match ? match[1] : '';
      if (!token) {
        document.getElementById('releaseResult').textContent = 'Enter a valid bundle token or customer link.';
        return;
      }
      if (!confirm('Release unused reports from bundle ' + token + ' back to inventory? This will disable that customer bundle link.')) return;
      try {
        const data = await api('/api/bundle/' + token + '/release', { method: 'POST' });
        document.getElementById('releaseResult').textContent = 'Released ' + data.released + ' unused reports. Available stock: ' + data.inventory.available + '.';
        document.getElementById('releaseToken').value = '';
        await loadInventory();
        await loadOrders();
        await loadAssignments();
      } catch (error) {
        document.getElementById('releaseResult').textContent = error.message;
      }
    });
    document.getElementById('refresh').addEventListener('click', async () => {
      await loadInventory();
      await loadOrders();
      await loadAssignments();
    });
    loadInventory();
    loadOrders();
    loadAssignments();
  </script>
</body>
</html>`;
}

async function handleApi(req, res, pathname) {
  const data = readData();
  if (req.method === 'GET' && pathname === '/api/decode-vin') {
    const requestUrl = new URL(req.url, `http://${req.headers.host}`);
    const vin = normalizeSearchKey(requestUrl.searchParams.get('vin') || '');
    if (!isVinSearchKey(vin)) return sendJson(res, 400, { error: 'Enter a valid 17-digit VIN.' });
    const details = await decodeVehicleDetailsFromVin(vin);
    if (!details) return sendJson(res, 400, { error: 'Vehicle information was not found for this VIN.' });
    return sendJson(res, 200, details);
  }

  if (req.method === 'GET' && pathname === '/api/inventory') {
    const requestUrl = new URL(req.url, `http://${req.headers.host}`);
    if (!isAdmin(req, requestUrl)) return sendJson(res, 401, { error: 'Admin password required.' });
    return sendJson(res, 200, inventorySummary(data));
  }

  if (req.method === 'GET' && pathname === '/api/orders/recent') {
    const requestUrl = new URL(req.url, `http://${req.headers.host}`);
    if (!isAdmin(req, requestUrl)) return sendJson(res, 401, { error: 'Admin password required.' });
    return sendJson(res, 200, { orders: recentOrders(data, 20) });
  }

  if (req.method === 'GET' && pathname === '/api/admin/order-audit') {
    const requestUrl = new URL(req.url, `http://${req.headers.host}`);
    if (!isAdmin(req, requestUrl)) return sendJson(res, 401, { error: 'Admin password required.' });
    const order = data.orders[requestUrl.searchParams.get('orderId')];
    if (!order || !order.sessionId) return sendJson(res, 404, { error: 'Order session not found.' });
    const session = await retrieveStripeCheckoutSession(order.sessionId);
    return sendJson(res, 200, {
      orderId: order.id,
      status: order.status,
      resultUrl: order.resultUrl,
      paymentStatus: session.payment_status,
      sessionOrderId: session.metadata?.order_id || '',
      legacyFulfillmentUrl: session.metadata?.fulfillment_url || '',
      legacyFulfilledAt: session.metadata?.fulfilled_at || ''
    });
  }

  if (req.method === 'GET' && pathname === '/api/admin/sales-origin-audit') {
    const requestUrl = new URL(req.url, `http://${req.headers.host}`);
    if (!isAdmin(req, requestUrl)) return sendJson(res, 401, { error: 'Admin password required.' });
    const since = Math.floor(Date.now() / 1000) - 30 * 86400;
    const counts = { main: 0, legacy: 0, unknown: 0 };
    const legacy = [];
    let cursor = '', complete = false, scanned = 0;
    for (let page = 0; page < 20; page++) {
      const query = new URLSearchParams({ limit: '100', 'created[gte]': String(since) });
      if (cursor) query.set('starting_after', cursor);
      const batch = await stripeRequest('GET', '/v1/checkout/sessions?' + query);
      for (const session of batch.data) {
        scanned++;
        if (session.payment_status !== 'paid') continue;
        const metadata = session.metadata || {};
        const source = metadata.order_id ? 'main' : metadata.reportType || metadata.fulfillment_owner === 'vehicle-report-now' || /vehiclereportnow\.online/.test(session.success_url || '') ? 'legacy' : 'unknown';
        counts[source]++;
        if (source === 'legacy') legacy.push({ created: session.created, amount: session.amount_total, currency: session.currency, plan: metadata.reportType || '', mode: session.mode });
      }
      if (!batch.has_more) { complete = true; break; }
      cursor = batch.data[batch.data.length - 1].id;
    }
    return sendJson(res, 200, { since, complete, scanned, paidOrders: counts, legacy });
  }

  if (req.method === 'GET' && pathname === '/api/inventory/recent') {
    const requestUrl = new URL(req.url, `http://${req.headers.host}`);
    if (!isAdmin(req, requestUrl)) return sendJson(res, 401, { error: 'Admin password required.' });
    const limit = Math.max(1, Math.min(500, Number.parseInt(requestUrl.searchParams.get('limit'), 10) || 30));
    return sendJson(res, 200, { assignments: recentInventoryAssignments(data, limit) });
  }

  if (req.method === 'GET' && pathname === '/api/inventory/orphans') {
    const requestUrl = new URL(req.url, `http://${req.headers.host}`);
    if (!isAdmin(req, requestUrl)) return sendJson(res, 401, { error: 'Admin password required.' });
    return sendJson(res, 200, { assignments: orphanSingleSaleAssignments(data) });
  }

  if (req.method === 'GET' && pathname === '/api/inventory/available') {
    const requestUrl = new URL(req.url, `http://${req.headers.host}`);
    if (!isAdmin(req, requestUrl)) return sendJson(res, 401, { error: 'Admin password required.' });
    const limit = Math.max(1, Math.min(1000, Number.parseInt(requestUrl.searchParams.get('limit'), 10) || 500));
    return sendJson(res, 200, { items: availableInventoryItems(data, limit) });
  }

  if (req.method === 'POST' && pathname === '/api/inventory/add') {
    const requestUrl = new URL(req.url, `http://${req.headers.host}`);
    if (!isAdmin(req, requestUrl)) return sendJson(res, 401, { error: 'Admin password required.' });
    const body = await readBody(req);
    const links = Array.isArray(body.links) ? body.links : [];
    if (!links.length) return sendJson(res, 400, { error: 'Paste at least one inventory link.' });
    const data = readData();
    const result = addInventoryLinks(data, links);
    writeData(data);
    return sendJson(res, 200, {
      added: result.added.length,
      skipped: result.skipped.length,
      inventory: inventorySummary(data)
    });
  }

  if (req.method === 'POST' && pathname === '/api/inventory/single-link') {
    const requestUrl = new URL(req.url, `http://${req.headers.host}`);
    if (!isAdmin(req, requestUrl)) return sendJson(res, 401, { error: 'Admin password required.' });
    const body = await readBody(req);
    if (req.headers['x-admin-intent'] !== 'single-link' || body.confirm !== 'single-link') {
      return sendJson(res, 400, { error: 'Single-link inventory extraction requires explicit admin confirmation.' });
    }
    const data = readData();
    const url = assignSingleInventoryLink(data);
    if (!url) return sendJson(res, 400, { error: 'No available inventory links left.' });
    writeData(data);
    return sendJson(res, 200, {
      url,
      inventory: inventorySummary(data)
    });
  }

  if (req.method === 'POST' && pathname === '/api/inventory/release-items') {
    const requestUrl = new URL(req.url, `http://${req.headers.host}`);
    if (!isAdmin(req, requestUrl)) return sendJson(res, 401, { error: 'Admin password required.' });
    const body = await readBody(req);
    const ids = Array.isArray(body.ids) ? body.ids : [];
    const result = releaseAssignedInventoryItems(data, ids);
    writeData(data);
    return sendJson(res, 200, { ...result, inventory: inventorySummary(data) });
  }

  if (req.method === 'POST' && pathname === '/api/admin/reclaim-replaced-order') {
    const requestUrl = new URL(req.url, `http://${req.headers.host}`);
    if (!isAdmin(req, requestUrl)) return sendJson(res, 401, { error: 'Admin password required.' });
    const body = await readBody(req);
    if (req.headers['x-admin-intent'] !== 'reclaim-replaced-order' || body.confirm !== 'replacement-delivered') {
      return sendJson(res, 400, { error: 'Confirm that replacement was already delivered.' });
    }
    const orderId = String(body.orderId || '');
    const expectedUrl = String(body.expectedUrl || '');
    const snapshot = readData();
    const order = snapshot.orders[orderId];
    if (!order || order.status !== 'fulfilled' || order.resultType !== 'single' || order.resultUrl !== expectedUrl) {
      return sendJson(res, 409, { error: 'Order delivery changed or already reclaimed.' });
    }
    if (!/^https:\/\/(?:vinfax\.co\/reports\/index|carfax\.codes)\/[a-z0-9]+$/i.test(expectedUrl)) {
      return sendJson(res, 400, { error: 'Unsupported report provider.' });
    }
    const html = await fetchText(expectedUrl);
    if (!isUnusedReportPage(expectedUrl, html)) return sendJson(res, 409, { error: 'Report is used or its state could not be verified.' });
    // Re-read after the network check; never overwrite intervening sales.
    const latest = readData();
    if (!reclaimReplacedOrder(latest, orderId, expectedUrl)) return sendJson(res, 409, { error: 'Inventory ownership changed or is shared.' });
    writeData(latest);
    return sendJson(res, 200, { released: 1, orderId, inventory: inventorySummary(latest) });
  }

  if (req.method === 'POST' && pathname === '/api/inventory/remove-items') {
    const requestUrl = new URL(req.url, `http://${req.headers.host}`);
    if (!isAdmin(req, requestUrl)) return sendJson(res, 401, { error: 'Admin password required.' });
    const body = await readBody(req);
    const ids = Array.isArray(body.ids) ? body.ids : [];
    const result = removeInventoryItems(data, ids);
    writeData(data);
    return sendJson(res, 200, { ...result, inventory: inventorySummary(data) });
  }

  if (req.method === 'GET' && pathname === '/api/admin/search') {
    const requestUrl = new URL(req.url, `http://${req.headers.host}`);
    if (!isAdmin(req, requestUrl)) return sendJson(res, 401, { error: 'Admin password required.' });
    const query = normalizeSearchKey(requestUrl.searchParams.get('q') || requestUrl.searchParams.get('search') || '');
    const matches = [];
    Object.values(data.bundles).forEach((bundle) => {
      bundle.reports.forEach((report) => {
        const haystack = [
          report.searchKey,
          report.searchDisplay,
          report.vehicle,
          report.url,
          bundle.token,
          bundle.customerName,
          bundle.accountKey
        ].join(' ').toUpperCase();
        if (!query || haystack.includes(query)) {
          matches.push({
            bundle: bundle.token,
            customerName: bundle.customerName,
            accountLabel: maskAccount(bundle.accountKey),
            report: publicReport(bundle, report)
          });
        }
      });
    });
    return sendJson(res, 200, { query, matches });
  }

  if (req.method === 'POST' && pathname === '/api/bundle') {
    const requestUrl = new URL(req.url, `http://${req.headers.host}`);
    if (!isAdmin(req, requestUrl)) return sendJson(res, 401, { error: 'Admin password required.' });
    const body = await readBody(req);
    const manualLinks = Array.isArray(body.links) ? body.links.filter(Boolean) : [];
    const quantity = Math.max(0, Number.parseInt(body.quantity, 10) || 0);
    if (!manualLinks.length && !quantity) return sendJson(res, 400, { error: 'Enter a quantity or paste at least one report link.' });

    const requestedToken = String(body.token || '').trim();
    const token = /^[a-zA-Z0-9_-]{4,64}$/.test(requestedToken) ? requestedToken : crypto.randomBytes(5).toString('hex');
    const data = readData();
    const stockLinks = quantity ? assignInventory(data, quantity, token) : [];
    if (quantity && !stockLinks) {
      return sendJson(res, 400, { error: `Not enough inventory. Available stock: ${inventorySummary(data).available}.` });
    }
    const links = [...manualLinks, ...stockLinks];
    data.bundles[token] = {
      token,
      customerName: body.customerName || 'Customer',
      accountKey: normalizeAccount(body.accountKey || ''),
      createdAt: new Date().toISOString(),
      reports: links.map(blankReport)
    };
    writeData(data);
    return sendJson(res, 201, { token, bundle: publicBundle(data, data.bundles[token]), inventory: inventorySummary(data) });
  }

  if (req.method === 'POST' && pathname === '/api/import-bundle') {
    const requestUrl = new URL(req.url, `http://${req.headers.host}`);
    if (!isAdmin(req, requestUrl)) return sendJson(res, 401, { error: 'Admin password required.' });
    const body = await readBody(req);
    const reports = Array.isArray(body.reports) ? body.reports.filter((report) => report && report.url) : [];
    if (!reports.length) return sendJson(res, 400, { error: 'At least one imported report is required.' });

    const requestedToken = String(body.token || '').trim();
    const token = /^[a-zA-Z0-9_-]{4,64}$/.test(requestedToken) ? requestedToken : crypto.randomBytes(5).toString('hex');
    data.bundles[token] = {
      token,
      customerName: body.customerName || 'Imported Customer History',
      accountKey: normalizeAccount(body.accountKey || ''),
      createdAt: new Date().toISOString(),
      reports: reports.map((item, index) => {
        const vehicle = String(item.vehicle || '').slice(0, 120);
        const searchDisplay = String(item.searchDisplay || item.searchKey || extractVinFromText(vehicle)).trim().slice(0, 40);
        return {
          id: index + 1,
          url: String(item.url),
          used: Boolean(item.used),
          vehicle,
          searchDisplay,
          searchKey: normalizeSearchKey(searchDisplay),
          openedAt: item.openedAt ? String(item.openedAt) : '',
          vinMismatch: Boolean(item.vinMismatch),
          vinMismatchMessage: String(item.vinMismatchMessage || '')
        };
      })
    };
    writeData(data);
    return sendJson(res, 201, { token, bundle: publicBundle(data, data.bundles[token]) });
  }

  const bundleMatch = pathname.match(/^\/api\/bundle\/([^/]+)$/);
  if (req.method === 'GET' && bundleMatch) {
    const bundle = data.bundles[bundleMatch[1]];
    if (!bundle) return notFound(res);
    const changed = await refreshAccountExternalStatus(data, bundle);
    if (changed) writeData(data);
    return sendJson(res, 200, publicBundle(data, bundle));
  }

  const releaseMatch = pathname.match(/^\/api\/bundle\/([^/]+)\/release$/);
  if (req.method === 'POST' && releaseMatch) {
    const requestUrl = new URL(req.url, `http://${req.headers.host}`);
    if (!isAdmin(req, requestUrl)) return sendJson(res, 401, { error: 'Admin password required.' });
    const result = releaseUnusedBundleInventory(data, releaseMatch[1]);
    if (!result) return notFound(res);
    writeData(data);
    return sendJson(res, 200, { ...result, inventory: inventorySummary(data) });
  }

  const accountMatch = pathname.match(/^\/api\/bundle\/([^/]+)\/account$/);
  if (req.method === 'POST' && accountMatch) {
    const bundle = data.bundles[accountMatch[1]];
    if (!bundle) return notFound(res);
    const body = await readBody(req);
    const accountKey = normalizeAccount(body.accountKey || '');
    if (!accountKey) return sendJson(res, 400, { error: 'Account ID is required.' });
    bundle.accountKey = accountKey;
    writeData(data);
    return sendJson(res, 200, publicBundle(data, bundle));
  }

  const checkMatch = pathname.match(/^\/api\/bundle\/([^/]+)\/check$/);
  if (req.method === 'POST' && checkMatch) {
    const bundle = data.bundles[checkMatch[1]];
    if (!bundle) return notFound(res);
    const body = await readBody(req);
    const searchKey = normalizeSearchKey(body.searchKey || '');
    const existing = findExistingSearch(data, bundle, searchKey);
    if (!existing) return sendJson(res, 200, { duplicate: false, bundle: publicBundle(data, bundle) });
    if (!isVinSearchKey(searchKey)) {
      return sendJson(res, 200, {
        duplicate: false,
        possibleMatch: true,
        report: publicReport(existing.bundle, existing.report),
        bundle: publicBundle(data, bundle)
      });
    }
    return sendJson(res, 200, {
      duplicate: true,
      report: publicReport(existing.bundle, existing.report),
      bundle: publicBundle(data, bundle)
    });
  }

  const openNextMatch = pathname.match(/^\/api\/bundle\/([^/]+)\/open-next$/);
  if (req.method === 'POST' && openNextMatch) {
    const bundle = data.bundles[openNextMatch[1]];
    if (!bundle) return notFound(res);
    const body = await readBody(req);
    const searchDisplay = String(body.searchKey || '').trim();
    const searchKey = normalizeSearchKey(searchDisplay);
    const existing = searchKey ? findExistingSearch(data, bundle, searchKey) : null;
    if (existing && isVinSearchKey(searchKey)) {
      return sendJson(res, 200, {
        duplicate: true,
        report: publicReport(existing.bundle, existing.report),
        bundle: publicBundle(data, bundle)
      });
    }

    const nextResult = await findNextAvailableAccountReport(data, bundle);
    if (nextResult.changed) writeData(data);
    if (!nextResult.report) return sendJson(res, 400, { error: 'All reports have already been used.' });

    const report = nextResult.report;
    if (searchDisplay) {
      report.searchDisplay = searchDisplay.slice(0, 40);
      report.searchKey = searchKey;
      report.used = true;
      if (!report.openedAt) report.openedAt = new Date().toISOString();
    } else {
      report.used = true;
      if (!report.openedAt) report.openedAt = new Date().toISOString();
    }
    writeData(data);
    if (report.used && !report.vehicle) {
      setTimeout(async () => {
        const latestData = readData();
        const latestBundle = latestData.bundles[nextResult.bundle.token];
        const latestReport = latestBundle && latestBundle.reports[nextResult.index];
        if (latestReport && await fillVehicleFromReport(latestReport)) writeData(latestData);
      }, 30000).unref();
    }
    return sendJson(res, 200, {
      duplicate: false,
      url: report.url,
      selectedBundle: nextResult.bundle.token,
      selectedReportId: report.id,
      bundle: publicBundle(data, bundle)
    });
  }

  const openMatch = pathname.match(/^\/api\/bundle\/([^/]+)\/open\/(\d+)$/);
  if (req.method === 'POST' && openMatch) {
    const bundle = data.bundles[openMatch[1]];
    const index = Number(openMatch[2]);
    if (!bundle || !bundle.reports[index]) return notFound(res);
    const body = await readBody(req);
    const searchDisplay = String(body.searchKey || '').trim();
    const searchKey = normalizeSearchKey(searchDisplay);
    const existing = searchKey ? findExistingSearch(data, bundle, searchKey) : null;
    if (existing && existing.report !== bundle.reports[index] && isVinSearchKey(searchKey)) {
      return sendJson(res, 200, {
        duplicate: true,
        report: publicReport(existing.bundle, existing.report),
        bundle: publicBundle(data, bundle)
      });
    }

    const report = bundle.reports[index];
    await syncReportExternalStatus(report);
    if (searchDisplay) {
      report.searchDisplay = searchDisplay;
      report.searchKey = searchKey;
      report.used = true;
      if (!report.openedAt) report.openedAt = new Date().toISOString();
    } else if (!report.used) {
      report.used = true;
      if (!report.openedAt) report.openedAt = new Date().toISOString();
    } else {
      report.openedAt = report.openedAt || new Date().toISOString();
    }
    writeData(data);
    if (report.used && !report.vehicle) {
      setTimeout(async () => {
        const latestData = readData();
        const latestBundle = latestData.bundles[openMatch[1]];
        const latestReport = latestBundle && latestBundle.reports[index];
        if (latestReport && await fillVehicleFromReport(latestReport)) writeData(latestData);
      }, 30000).unref();
    }
    return sendJson(res, 200, { duplicate: false, url: report.url, bundle: publicBundle(data, bundle) });
  }

  const refreshVehiclesMatch = pathname.match(/^\/api\/bundle\/([^/]+)\/refresh-vehicles$/);
  if (req.method === 'POST' && refreshVehiclesMatch) {
    const bundle = data.bundles[refreshVehiclesMatch[1]];
    if (!bundle) return notFound(res);
    const changed = await refreshMissingVehicles(data, bundle);
    if (changed) writeData(data);
    return sendJson(res, 200, publicBundle(data, bundle));
  }

  const reopenMatch = pathname.match(/^\/api\/bundle\/([^/]+)\/reopen-search$/);
  if (req.method === 'POST' && reopenMatch) {
    const bundle = data.bundles[reopenMatch[1]];
    if (!bundle) return notFound(res);
    const body = await readBody(req);
    const existing = findExistingSearch(data, bundle, body.searchKey || '');
    if (!existing) return sendJson(res, 404, { error: 'No previous report found for this VIN/plate.' });
    return sendJson(res, 200, { url: existing.report.url, report: publicReport(existing.bundle, existing.report) });
  }

  const vehicleMatch = pathname.match(/^\/api\/bundle\/([^/]+)\/vehicle\/(\d+)$/);
  if (req.method === 'POST' && vehicleMatch) {
    const bundle = data.bundles[vehicleMatch[1]];
    const index = Number(vehicleMatch[2]);
    if (!bundle || !bundle.reports[index]) return notFound(res);
    const body = await readBody(req);
    bundle.reports[index].vehicle = String(body.vehicle || '').slice(0, 120);
    writeData(data);
    return sendJson(res, 200, { ok: true });
  }

  const searchMatch = pathname.match(/^\/api\/bundle\/([^/]+)\/search\/(\d+)$/);
  if (req.method === 'POST' && searchMatch) {
    const bundle = data.bundles[searchMatch[1]];
    const index = Number(searchMatch[2]);
    if (!bundle || !bundle.reports[index]) return notFound(res);
    const body = await readBody(req);
    const searchDisplay = String(body.searchKey || '').trim();
    bundle.reports[index].searchDisplay = searchDisplay.slice(0, 40);
    bundle.reports[index].searchKey = normalizeSearchKey(searchDisplay);
    bundle.reports[index].used = Boolean(bundle.reports[index].searchKey);
    if (bundle.reports[index].used && !bundle.reports[index].openedAt) {
      bundle.reports[index].openedAt = new Date().toISOString();
    }
    if (!bundle.reports[index].used) {
      bundle.reports[index].openedAt = '';
    }
    writeData(data);
    return sendJson(res, 200, publicBundle(data, bundle));
  }

  return notFound(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const pathname = url.pathname;

    if (req.method === 'POST' && ['/stripe-webhook', '/webhook', '/api/stripe-webhook'].includes(pathname)) {
      return await handleStripeWebhook(req, res);
    }

    if (pathname === '/') {
      return sendHtml(res, landingHtml());
    }

    if (pathname === '/robots.txt') {
      return sendText(res, robotsTxt(), 'text/plain; charset=utf-8');
    }

    if (pathname === '/sitemap.xml') {
      return sendText(res, sitemapXml(), 'application/xml; charset=utf-8');
    }

    if (SEO_PAGES[pathname]) {
      return sendHtml(res, seoPageHtml(pathname));
    }

    const checkoutMatch = pathname.match(/^\/checkout\/(single|bundle|value|monthly|starter|pro|premium|custom|unlimited)$/);
    if (req.method === 'GET' && checkoutMatch) {
      const plan = checkoutMatch[1];
      if (STRIPE_SECRET_KEY && stripePriceForPlan(plan)) {
        const data = readData();
        const orderId = crypto.randomBytes(8).toString('hex');
        const order = {
          id: orderId,
          plan,
          quantity: plan === 'custom' ? customQuantity(url.searchParams.get('qty')) : reportCountForPlan(plan),
          status: 'pending',
          createdAt: new Date().toISOString(),
          fulfilledAt: '',
          sessionId: '',
          customerEmail: '',
          customerName: '',
          resultUrl: '',
          resultType: '',
          error: ''
        };
        data.orders[orderId] = order;
        writeData(data);
        try {
          const session = await createStripeCheckoutSession(req, order);
          const latest = readData();
          const current = latest.orders[orderId];
          current.sessionId = session.id || current.sessionId;
          writeData(latest);
          if (session && session.url) return redirect(res, session.url);
          current.error = 'Stripe did not return a checkout URL.';
          writeData(latest);
        } catch (error) {
          const latest = readData();
          const current = latest.orders[orderId];
          if (current && current.status === 'pending') {
            current.status = 'failed';
            current.error = error.message || 'Stripe checkout could not be created.';
            writeData(latest);
          }
          const fallbackUrl = checkoutUrlForPlan(plan);
          if (fallbackUrl) return redirect(res, fallbackUrl);
          return sendHtml(res, checkoutPendingHtml(plan, 'Checkout could not be started. Please try again.'));
        }
      }
      const checkoutUrl = checkoutUrlForPlan(plan);
      if (checkoutUrl) return redirect(res, checkoutUrl);
      return sendHtml(res, checkoutPendingHtml(plan));
    }

    const orderMatch = pathname.match(/^\/order\/([a-f0-9]{16})$/);
    if (req.method === 'GET' && orderMatch) {
      const data = readData();
      const order = data.orders[orderMatch[1]];
      if (!order) return notFound(res);
      res.setHeader('Cache-Control', 'private, no-store');
      const sessionId = order.sessionId;
      if (sessionId && order.status !== 'fulfilled' && order.status !== 'failed' && STRIPE_SECRET_KEY) {
        try {
          const updatedOrder = await fulfillPaidOrderOnce(req, order.id, sessionId);
          if (updatedOrder) Object.assign(order, updatedOrder);
        } catch (error) {
          console.error('Order confirmation failed:', order.id, error.message);
          Object.assign(order, readData().orders[order.id] || {});
        }
      }
      if (url.searchParams.get('format') === 'json') return sendJson(res, 200, { status: order.status });
      return sendHtml(res, orderHtml(order));
    }

    const sampleAssetMatch = pathname.match(/^\/assets\/sample-f150\/(report\.pdf|page-[1-6]\.jpg)$/);
    if (sampleAssetMatch) {
      const filePath = path.join(__dirname, 'public', 'sample-f150', sampleAssetMatch[1]);
      if (!fs.existsSync(filePath)) return notFound(res);
      const isPdf = sampleAssetMatch[1] === 'report.pdf';
      res.writeHead(200, {
        'content-type': isPdf ? 'application/pdf' : 'image/jpeg',
        'content-length': fs.statSync(filePath).size,
        'cache-control': 'public, max-age=3600',
        ...(isPdf ? { 'content-disposition': 'inline; filename="Carfax_1FTEW1EG8HFA45373.pdf"' } : {})
      });
      if (req.method === 'HEAD') return res.end();
      return fs.createReadStream(filePath).pipe(res);
    }

    if (pathname === '/assets/car-fox.jpg') {
      const imagePath = path.join(__dirname, 'public', 'car-fox.jpg');
      if (!fs.existsSync(imagePath)) return notFound(res);
      res.writeHead(200, {
        'content-type': 'image/jpeg',
        'cache-control': 'public, max-age=31536000, immutable'
      });
      return res.end(fs.readFileSync(imagePath));
    }

    if (pathname === '/assets/fox-head.jpg') {
      const imagePath = path.join(__dirname, 'public', 'fox-head.jpg');
      if (!fs.existsSync(imagePath)) return notFound(res);
      res.writeHead(200, {
        'content-type': 'image/jpeg',
        'cache-control': 'public, max-age=31536000, immutable'
      });
      return res.end(fs.readFileSync(imagePath));
    }

    const reviewAssetMatch = pathname.match(/^\/assets\/(review-[a-z]+\.jpg)$/);
    if (reviewAssetMatch) {
      const imagePath = path.join(__dirname, 'public', reviewAssetMatch[1]);
      if (!fs.existsSync(imagePath)) return notFound(res);
      res.writeHead(200, {
        'content-type': 'image/jpeg',
        'cache-control': 'public, max-age=31536000, immutable'
      });
      return res.end(fs.readFileSync(imagePath));
    }

    const riskAssetMatch = pathname.match(/^\/assets\/(risk-(?:before-sale|on-sale)\.png)$/);
    if (riskAssetMatch) {
      const imagePath = path.join(__dirname, 'public', riskAssetMatch[1]);
      if (!fs.existsSync(imagePath)) return notFound(res);
      res.writeHead(200, {
        'content-type': 'image/png',
        'cache-control': 'public, max-age=31536000, immutable'
      });
      return res.end(fs.readFileSync(imagePath));
    }

    if (pathname === '/favicon.ico') {
      const imagePath = path.join(__dirname, 'public', 'favicon.ico');
      if (!fs.existsSync(imagePath)) return notFound(res);
      res.writeHead(200, {
        'content-type': 'image/x-icon',
        'cache-control': 'public, max-age=31536000, immutable'
      });
      return res.end(fs.readFileSync(imagePath));
    }

    if (pathname === '/admin') {
      if (!isAdmin(req, url)) {
        return sendHtml(res, '<!doctype html><meta charset="utf-8"><title>Admin Login</title><body style="font-family:Arial;padding:32px"><h1>Admin Login</h1><form><input name="password" type="password" placeholder="Password" style="padding:10px"><button style="padding:10px;margin-left:8px">Open</button></form></body>');
      }
      return sendHtml(res, adminHtml());
    }

    const pageMatch = pathname.match(/^\/r\/([^/]+)$/);
    if (req.method === 'GET' && pageMatch) {
      const data = readData();
      if (!data.bundles[pageMatch[1]]) return notFound(res);
      return sendHtml(res, pageHtml(pageMatch[1]));
    }

    if (pathname.startsWith('/api/')) {
      return await handleApi(req, res, pathname);
    }

    return notFound(res);
  } catch (error) {
    console.error(error);
    sendJson(res, error.statusCode || 500, { error: error.publicMessage || 'Server error' });
  }
});

ensureData();
server.listen(PORT, HOST, () => {
  console.log(`Report bundle server running at http://${HOST}:${PORT}/r/demo5`);
  console.log(`Admin page: http://${HOST}:${PORT}/admin`);
});
