/**
 * Personal OS — health data collector.
 *
 * Writes one row per (local date, metric) into a Google Sheet that the Personal
 * OS dashboard reads. Layout matches the app's parser exactly:
 *
 *   A: timestamp   B: metric   C: value   D: unit   E: source
 *
 * The timestamp is always **local noon** of the day the reading belongs to.
 * Not the moment of the reading, and deliberately not midnight:
 *   - a fixed time-of-day makes every write idempotent (re-posting the same day
 *     overwrites the same row, and the app's upsert keys on the exact instant), and
 *   - noon sits 12 hours from either day boundary, so nothing lands on the wrong
 *     day if a timezone assumption is slightly off.
 *
 * Metric names must be ones the app recognises — steps, heart_rate, distance,
 * active_minutes, calories, sleep, weight. Anything else is reported back as
 * skipped rather than silently written to a row the dashboard would ignore.
 *
 * Setup lives in scripts/apps-script/README.md.
 */

const SHEET_NAME = 'Sheet1';
const HEADER = ['timestamp', 'metric', 'value', 'unit', 'source'];

/** Mirrors the app's alias table so the sheet never holds a name it can't read. */
const ALIASES = {
  steps: 'steps',
  step: 'steps',
  stepcount: 'steps',
  heartrate: 'heart_rate',
  hr: 'heart_rate',
  bpm: 'heart_rate',
  distance: 'distance',
  distancekm: 'distance',
  activeminutes: 'active_minutes',
  activity: 'active_minutes',
  calories: 'calories',
  sleep: 'sleep',
  sleephours: 'sleep',
  weight: 'weight',
};

const UNITS = {
  steps: 'count',
  heart_rate: 'bpm',
  distance: 'km',
  active_minutes: 'min',
  calories: 'kcal',
  sleep: 'h',
  weight: 'kg',
};

/** Keys in a payload that are options, not metrics. */
const RESERVED = ['token', 'date', 'source', 'metrics', 'readings'];

// ─────────────────────────────────────────────────────────────────────────────
// Setup
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Run this once. Creates the sheet if needed, writes the header, and forces
 * column A to plain text so Sheets doesn't silently reinterpret the ISO
 * timestamps as its own date serials.
 */
function setupSheet() {
  const sheet = getSheet_();
  const tz = timezone_(sheet);

  sheet.getRange(1, 1, 1, HEADER.length).setValues([HEADER]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  sheet.getRange('A2:A').setNumberFormat('@');
  sheet.autoResizeColumns(1, HEADER.length);

  const info = [
    'Sheet ready.',
    'Spreadsheet ID: ' + sheet.getParent().getId(),
    'Range for Personal OS Settings: ' + SHEET_NAME + '!A:E',
    'Sheet timezone: ' + tz + '  ← this must match DEFAULT_TIMEZONE in the app',
  ].join('\n');

  Logger.log(info);
  return info;
}

/** Adds a "Personal OS" menu when the Sheet is opened. */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Personal OS')
    .addItem('Log today’s metrics…', 'quickEntry')
    .addSeparator()
    .addItem('Set up sheet', 'setupSheet')
    .addItem('Add 14 days of sample data', 'seedSampleData')
    .addItem('Delete sample data', 'deleteSeedData')
    .addToUi();
}

// ─────────────────────────────────────────────────────────────────────────────
// Manual entry
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Prompt-based logging, for when there's no automation feeding the webhook.
 * Accepts a comma-separated list: `steps=8421, sleep=7.2, weight=71.8`
 */
function quickEntry() {
  const ui = SpreadsheetApp.getUi();
  const res = ui.prompt(
    'Log today’s metrics',
    'e.g.  steps=8421, heart_rate=68, sleep=7.2, weight=71.8',
    ui.ButtonSet.OK_CANCEL,
  );
  if (res.getSelectedButton() !== ui.Button.OK) return;

  const payload = { source: 'manual' };
  res
    .getResponseText()
    .split(',')
    .forEach(function (pair) {
      const bits = pair.split('=');
      if (bits.length === 2) payload[bits[0].trim()] = bits[1].trim();
    });

  const result = writeRows_(parsePayload_(payload));
  ui.alert(
    'Wrote ' + result.written + ' row(s).' +
      (result.skipped.length ? '\n\nSkipped: ' + result.skipped.join(', ') : ''),
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Web app endpoint
// ─────────────────────────────────────────────────────────────────────────────

/**
 * POST metrics as JSON. Three shapes, all equivalent:
 *
 *   {"token":"…","steps":8421,"heart_rate":68}
 *   {"token":"…","date":"2026-08-22","metrics":{"steps":9013}}
 *   {"token":"…","readings":[{"metric":"steps","value":8421,"date":"2026-08-23"}]}
 *
 * The token goes in the body or the query string — Apps Script web apps cannot
 * read custom request headers, so there is no Authorization-header option.
 */
function doPost(e) {
  try {
    const params = (e && e.parameter) || {};
    let body = {};
    if (e && e.postData && e.postData.contents) {
      try {
        body = JSON.parse(e.postData.contents);
      } catch (err) {
        throw new Error('Body is not valid JSON.');
      }
    }

    requireToken_(params.token || body.token);

    const merged = {};
    Object.keys(params).forEach(function (k) { merged[k] = params[k]; });
    Object.keys(body).forEach(function (k) { merged[k] = body[k]; });

    return json_(mergeResult_(writeRows_(parsePayload_(merged))));
  } catch (err) {
    return json_({ ok: false, error: message_(err) });
  }
}

/**
 * Same thing over GET, for automations that can only fire a URL:
 *   …/exec?token=…&steps=8421&heart_rate=68
 */
function doGet(e) {
  const params = (e && e.parameter) || {};
  if (!params.token && Object.keys(params).length === 0) {
    return json_({ ok: true, service: 'personal-os-health' });
  }
  try {
    requireToken_(params.token);
    return json_(mergeResult_(writeRows_(parsePayload_(params))));
  } catch (err) {
    return json_({ ok: false, error: message_(err) });
  }
}

/**
 * Fails closed: with no shared secret configured, a deployed web app would be an
 * open write endpoint on your spreadsheet.
 */
function requireToken_(token) {
  const expected = PropertiesService.getScriptProperties().getProperty('WEBHOOK_TOKEN');
  if (!expected) {
    throw new Error('WEBHOOK_TOKEN script property is not set — refusing writes.');
  }
  if (String(token || '') !== expected) throw new Error('Bad token.');
}

// ─────────────────────────────────────────────────────────────────────────────
// Google Fit (legacy — very likely dead)
// ─────────────────────────────────────────────────────────────────────────────

const FIT_METRICS = [
  { metric: 'steps', dataType: 'com.google.step_count.delta', field: 'intVal' },
  { metric: 'calories', dataType: 'com.google.calories.expended', field: 'fpVal' },
  { metric: 'active_minutes', dataType: 'com.google.active_minutes', field: 'intVal' },
  { metric: 'heart_rate', dataType: 'com.google.heart_rate.bpm', field: 'fpVal' },
  // Fit reports metres; the app wants km.
  { metric: 'distance', dataType: 'com.google.distance.delta', field: 'fpVal', scale: 0.001 },
];

/**
 * Reads the last 7 days from the Google Fit REST API.
 *
 * The Fit REST API is retired — new projects can't enable it, and existing
 * access was scheduled to stop on 2026-06-30. This is here only in case your
 * Cloud project still has legacy access; if it 403s, that's expected, and the
 * webhook above is the supported path. Requires the three fitness scopes in
 * appsscript.json (see README).
 */
function pullGoogleFit(days) {
  const sheet = getSheet_();
  const tz = timezone_(sheet);
  const span = days || 7;

  const end = Date.now();
  const start = end - span * 86400000;

  const res = UrlFetchApp.fetch(
    'https://www.googleapis.com/fitness/v1/users/me/dataset:aggregate',
    {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
      muteHttpExceptions: true,
      payload: JSON.stringify({
        aggregateBy: FIT_METRICS.map(function (m) { return { dataTypeName: m.dataType }; }),
        bucketByTime: { durationMillis: 86400000 },
        startTimeMillis: start,
        endTimeMillis: end,
      }),
    },
  );

  if (res.getResponseCode() !== 200) {
    throw new Error(
      'Fit API returned ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 300) +
        '\nThe Fit REST API is retired — use the webhook instead.',
    );
  }

  const buckets = JSON.parse(res.getContentText()).bucket || [];
  const entries = [];

  buckets.forEach(function (bucket) {
    const date = Utilities.formatDate(new Date(Number(bucket.startTimeMillis)), tz, 'yyyy-MM-dd');

    (bucket.dataset || []).forEach(function (dataset, i) {
      const spec = FIT_METRICS[i];
      if (!spec) return;

      let total = 0;
      let count = 0;
      (dataset.point || []).forEach(function (point) {
        (point.value || []).forEach(function (v) {
          if (v[spec.field] === undefined) return;
          total += Number(v[spec.field]);
          count++;
        });
      });

      if (count === 0) return;
      // Heart rate is a rate: average it. Everything else accumulates.
      const value = spec.metric === 'heart_rate' ? total / count : total;
      entries.push({
        date: date,
        metric: spec.metric,
        value: value * (spec.scale || 1),
        source: 'google_fit',
      });
    });
  });

  const result = writeRows_(entries);
  Logger.log('Google Fit: wrote %s row(s).', result.written);
  return result;
}

/** Trigger target: never throws, so a dead Fit API doesn't spam failure mail. */
function dailyJob() {
  try {
    pullGoogleFit(3);
  } catch (err) {
    Logger.log('dailyJob: %s', message_(err));
  }
}

function installDailyTrigger() {
  removeTriggers();
  ScriptApp.newTrigger('dailyJob').timeBased().atHour(23).everyDays(1).create();
  Logger.log('Daily trigger installed for ~23:00.');
}

function removeTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
}

// ─────────────────────────────────────────────────────────────────────────────
// Sample data
// ─────────────────────────────────────────────────────────────────────────────

/** 14 days of plausible readings, so the dashboard has something to draw. */
function seedSampleData(days) {
  const sheet = getSheet_();
  const tz = timezone_(sheet);
  const span = days || 14;
  const entries = [];

  for (let i = span - 1; i >= 0; i--) {
    const date = Utilities.formatDate(new Date(Date.now() - i * 86400000), tz, 'yyyy-MM-dd');
    const steps = Math.round(4000 + Math.random() * 9000);

    entries.push(
      { date: date, metric: 'steps', value: steps, source: 'seed' },
      { date: date, metric: 'distance', value: +(steps * 0.0007).toFixed(2), source: 'seed' },
      { date: date, metric: 'heart_rate', value: Math.round(58 + Math.random() * 20), source: 'seed' },
      { date: date, metric: 'active_minutes', value: Math.round(15 + Math.random() * 55), source: 'seed' },
      { date: date, metric: 'calories', value: Math.round(1800 + Math.random() * 800), source: 'seed' },
      { date: date, metric: 'sleep', value: +(5.5 + Math.random() * 3).toFixed(1), source: 'seed' },
      { date: date, metric: 'weight', value: +(71.5 + Math.random() * 1.2).toFixed(1), source: 'seed' },
    );
  }

  const result = writeRows_(entries);
  Logger.log('Seeded %s row(s).', result.written);
  return result;
}

/** Removes only rows whose source column says `seed`. */
function deleteSeedData() {
  const sheet = getSheet_();
  const last = sheet.getLastRow();
  if (last < 2) return 0;

  const sources = sheet.getRange(2, 5, last - 1, 1).getValues();
  let removed = 0;

  // Bottom-up so deleting a row doesn't shift the ones still to check.
  for (let i = sources.length - 1; i >= 0; i--) {
    if (String(sources[i][0]).trim() === 'seed') {
      sheet.deleteRow(i + 2);
      removed++;
    }
  }

  Logger.log('Removed %s seeded row(s).', removed);
  return removed;
}

/** Optional housekeeping — drop rows older than `keepDays`. */
function pruneOldRows(keepDays) {
  const sheet = getSheet_();
  const tz = timezone_(sheet);
  const last = sheet.getLastRow();
  if (last < 2) return 0;

  const cutoff = Utilities.formatDate(
    new Date(Date.now() - (keepDays || 400) * 86400000),
    tz,
    'yyyy-MM-dd',
  );

  const stamps = sheet.getRange(2, 1, last - 1, 1).getValues();
  let removed = 0;

  for (let i = stamps.length - 1; i >= 0; i--) {
    if (dayKeyOf_(stamps[i][0], tz) < cutoff) {
      sheet.deleteRow(i + 2);
      removed++;
    }
  }

  Logger.log('Pruned %s row(s) older than %s.', removed, cutoff);
  return removed;
}

// ─────────────────────────────────────────────────────────────────────────────
// Core write path
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Upserts one row per (date, metric). Takes a script lock because a trigger and
 * a webhook call can otherwise read-modify-write the same range at once.
 */
function writeRows_(entries) {
  if (!entries || entries.length === 0) return { written: 0, skipped: [] };

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);

  try {
    const sheet = getSheet_();
    const tz = timezone_(sheet);

    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, HEADER.length).setValues([HEADER]).setFontWeight('bold');
    }

    const last = sheet.getLastRow();
    const existing = last > 1 ? sheet.getRange(2, 1, last - 1, HEADER.length).getValues() : [];

    const index = {};
    existing.forEach(function (row, i) {
      index[dayKeyOf_(row[0], tz) + '|' + String(row[1]).trim()] = i;
    });

    const appended = [];
    const skipped = [];
    let touched = false;
    let written = 0;

    entries.forEach(function (entry) {
      const metric = canonicalMetric_(entry.metric);
      const value = Number(entry.value);

      if (!metric || !isFinite(value)) {
        skipped.push(String(entry.metric) + '=' + String(entry.value));
        return;
      }

      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(entry.date || ''))
        ? entry.date
        : Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');

      const row = [
        isoLocal_(noonInstant_(date, tz), tz),
        metric,
        value,
        entry.unit || UNITS[metric] || '',
        entry.source || 'webhook',
      ];

      const key = date + '|' + metric;
      if (index[key] === undefined) {
        index[key] = existing.length + appended.length;
        appended.push(row);
      } else if (index[key] < existing.length) {
        existing[index[key]] = row;
        touched = true;
      } else {
        appended[index[key] - existing.length] = row;
      }
      written++;
    });

    if (touched && existing.length) {
      sheet.getRange(2, 1, existing.length, HEADER.length).setValues(existing);
    }
    if (appended.length) {
      sheet
        .getRange(existing.length + 2, 1, appended.length, HEADER.length)
        .setValues(appended);
    }

    return { written: written, skipped: skipped };
  } finally {
    lock.releaseLock();
  }
}

/** Turns any of the accepted payload shapes into a flat entry list. */
function parsePayload_(p) {
  const source = p.source || 'webhook';
  const date = p.date;
  const entries = [];

  if (Array.isArray(p.readings)) {
    p.readings.forEach(function (r) {
      entries.push({
        date: r.date || date,
        metric: r.metric,
        value: r.value,
        unit: r.unit,
        source: r.source || source,
      });
    });
    return entries;
  }

  const bag = p.metrics && typeof p.metrics === 'object' ? p.metrics : p;

  Object.keys(bag).forEach(function (key) {
    if (RESERVED.indexOf(key) >= 0) return;
    entries.push({ date: date, metric: key, value: bag[key], source: source });
  });

  return entries;
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function getSheet_() {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  const ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();

  if (!ss) {
    throw new Error(
      'No spreadsheet found. Either bind this script to a Sheet (Extensions → Apps Script) ' +
        'or set a SHEET_ID script property.',
    );
  }

  return ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
}

function timezone_(sheet) {
  return sheet.getParent().getSpreadsheetTimeZone();
}

/** Normalises like the app does: lowercase, strip spaces/underscores/hyphens. */
function canonicalMetric_(raw) {
  const key = String(raw || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  return ALIASES[key] || ALIASES[key.replace(/s$/, '')] || null;
}

/** Offset of `tz` from UTC at `instant`, in minutes. Positive east of UTC. */
function tzOffsetMinutes_(instant, tz) {
  const s = Utilities.formatDate(instant, tz, 'Z'); // "+0530" / "-0400"
  const sign = s.charAt(0) === '-' ? -1 : 1;
  return sign * (parseInt(s.substr(1, 2), 10) * 60 + parseInt(s.substr(3, 2), 10));
}

/** The instant of local noon on `dateStr` ("yyyy-MM-dd") in `tz`. */
function noonInstant_(dateStr, tz) {
  const p = String(dateStr).split('-');
  const naive = Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]), 12, 0, 0);
  // Guess, then correct once — the offset at UTC noon can differ from the offset
  // at local noon across a DST transition.
  const guess = naive - tzOffsetMinutes_(new Date(naive), tz) * 60000;
  return new Date(naive - tzOffsetMinutes_(new Date(guess), tz) * 60000);
}

/** `2026-08-23T12:00:00+05:30`. Built from `Z` rather than the `XXX` pattern. */
function isoLocal_(instant, tz) {
  const base = Utilities.formatDate(instant, tz, "yyyy-MM-dd'T'HH:mm:ss");
  const off = Utilities.formatDate(instant, tz, 'Z');
  return base + off.slice(0, 3) + ':' + off.slice(3);
}

/** Column A is plain text, but tolerate a real Date if the sheet predates setup. */
function dayKeyOf_(cell, tz) {
  if (cell instanceof Date) return Utilities.formatDate(cell, tz, 'yyyy-MM-dd');
  return String(cell).slice(0, 10);
}

function mergeResult_(result) {
  return { ok: true, written: result.written, skipped: result.skipped };
}

function message_(err) {
  return String((err && err.message) || err);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON,
  );
}
