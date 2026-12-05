'use strict';
// Leaderboard core logic (storage-agnostic so it can be unit-tested).
// The Vercel function in api/leaderboard.js plugs in a Vercel Blob store.

const crypto = require('crypto');

const TOP_N = 20;          // entries returned to the client
const KEEP_N = 100;        // entries kept in storage
const MAX_SCORE = 2500;    // sane upper bound for the game's scoring (see README)
const MIN_SCORE = 0;
const MAX_NAME = 16;
const MAX_RETRIES = 12;

// Best-effort, per-instance rate limit (serverless instances may not share memory).
const RATE_MIN_GAP_MS = 8 * 1000;        // a round takes ~45s, so 8s between saves is generous
const RATE_MAX_PER_HOUR = 40;            // schools may share one IP
const rateMap = new Map();

// ---------- name validation ----------

const NAME_RE = /^[\p{Script=Hebrew}A-Za-z0-9 ]+$/u;

// Basic Hebrew + English profanity / insult list (kid-friendly game).
// "long" words are matched as substrings of the squashed name (spaces removed);
// "short" words only as whole tokens, to avoid false positives like "class" or "Dickens".
const EN_LONG = ['fuck', 'shit', 'bitch', 'cunt', 'nigg', 'faggot', 'whore', 'slut', 'porn', 'dildo',
  'bastard', 'asshole', 'dickhead', 'pussy', 'penis', 'vagina', 'cocksuck', 'motherfuck', 'wanker',
  'retard', 'rapist', 'nazi', 'hitler', 'blowjob', 'boob', 'twat', 'jerkoff', 'cumshot'];
const EN_SHORT = ['ass', 'arse', 'sex', 'dick', 'cock', 'cum', 'tit', 'tits', 'fag', 'xxx', 'rape',
  'damn', 'crap', 'piss', 'hell', 'kkk', 'wtf', 'stfu', 'fu', 'fck', 'sht', 'bch'];
const HE_LONG = ['שרמוט', 'בנזונה', 'מזדיין', 'זיונ', 'זיינ', 'כוסית', 'כוסעמק', 'כוסאמק', 'מניאק',
  'מטומטם', 'אידיוט', 'דבילי', 'חרבונה', 'מפגר', 'פיגור', 'נאצי', 'היטלר',
  'חארה', 'קקי', 'פיפי', 'זונה', 'בןזונה', 'מנוול', 'ממזר', 'כלבה', 'פורנו', 'סקס'];
const HE_SHORT = ['זין', 'כוס', 'חרא', 'תחת', 'דפוק', 'דפוקה', 'שרמוטה', 'פאק', 'טיפש', 'דבל', 'מגעיל'];

const LEET = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b' };
const HE_PREFIXES = ['ה', 'ו', 'ב', 'ל', 'כ', 'מ', 'ש'];

function normalizeForCheck(name) {
  let s = name.toLowerCase();
  s = s.replace(/[01345678]/g, (d) => LEET[d]);
  return s;
}

function collapseRepeats(s) {
  return s.replace(/(.)\1{1,}/gu, '$1');
}

function containsBadWord(name) {
  const norm = normalizeForCheck(name);
  const tokens = norm.split(/\s+/).filter(Boolean);
  const squashed = norm.replace(/\s+/g, '');
  const variants = [squashed, collapseRepeats(squashed)];
  const tokenVariants = tokens.flatMap((t) => [t, collapseRepeats(t)]);

  for (const v of variants) {
    for (const w of EN_LONG) if (v.includes(w)) return true;
    for (const w of HE_LONG) if (v.includes(w)) return true;
  }
  for (const t of tokenVariants) {
    if (EN_SHORT.includes(t)) return true;
    if (HE_SHORT.includes(t)) return true;
    // Hebrew one-letter prefix (e.g. "הזין", "וכוס")
    if (/^[\p{Script=Hebrew}]/u.test(t) && t.length > 2 && HE_PREFIXES.includes(t[0]) && HE_SHORT.includes(t.slice(1))) return true;
  }
  return false;
}

function validateName(raw) {
  if (typeof raw !== 'string') return { error: 'bad_name', message: 'צריך להקליד שם.' };
  const name = raw.replace(/\s+/g, ' ').trim();
  if (name.length < 1) return { error: 'bad_name', message: 'צריך להקליד שם.' };
  if (name.length > MAX_NAME) return { error: 'bad_name', message: `השם יכול להכיל עד ${MAX_NAME} תווים.` };
  if (!NAME_RE.test(name)) return { error: 'bad_name', message: 'אפשר להשתמש רק באותיות בעברית או באנגלית, מספרים ורווחים.' };
  if (containsBadWord(name)) return { error: 'bad_word', message: 'השם הזה לא מתאים למשחק לילדים. נסו שם אחר 🙂' };
  return { name };
}

function validateScore(raw) {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || !Number.isInteger(raw)) {
    return { error: 'bad_score', message: 'ניקוד לא תקין.' };
  }
  if (raw < MIN_SCORE || raw > MAX_SCORE) return { error: 'bad_score', message: 'ניקוד לא תקין.' };
  return { score: raw };
}

// ---------- rate limit ----------

function clientKey(req) {
  const fwd = (req.headers && (req.headers['x-forwarded-for'] || req.headers['x-real-ip'])) || '';
  const ip = String(fwd).split(',')[0].trim() || (req.socket && req.socket.remoteAddress) || 'unknown';
  // Only a salted hash is kept in memory, never stored or logged.
  return crypto.createHash('sha256').update('surf-salt:' + ip).digest('hex').slice(0, 16);
}

function rateLimited(key, now) {
  const hits = (rateMap.get(key) || []).filter((t) => now - t < 3600 * 1000);
  const last = hits[hits.length - 1];
  const limited = (last !== undefined && now - last < RATE_MIN_GAP_MS) || hits.length >= RATE_MAX_PER_HOUR;
  if (!limited) {
    hits.push(now);
  }
  rateMap.set(key, hits);
  if (rateMap.size > 5000) {
    for (const [k, v] of rateMap) if (!v.length || now - v[v.length - 1] > 3600 * 1000) rateMap.delete(k);
  }
  return limited;
}

// ---------- board helpers ----------

function emptyBoard() { return { v: 1, entries: [] }; }

function sortEntries(entries) {
  // score desc, ties by earliest timestamp
  return entries.sort((a, b) => (b.score - a.score) || (a.ts - b.ts));
}

function nameKey(name) { return name.toLowerCase(); }

function publicEntries(board) {
  return board.entries.slice(0, TOP_N).map((e) => ({ name: e.name, score: e.score }));
}

function addScore(board, name, score, now) {
  const key = nameKey(name);
  const existing = board.entries.find((e) => nameKey(e.name) === key);
  let improved = false;
  if (!existing) {
    board.entries.push({ name, score, ts: now });
    improved = true;
  } else if (score > existing.score) {
    existing.name = name;
    existing.score = score;
    existing.ts = now;
    improved = true;
  }
  sortEntries(board.entries);
  board.entries = board.entries.slice(0, KEEP_N);
  const idx = board.entries.findIndex((e) => nameKey(e.name) === key);
  return { improved, rank: idx >= 0 ? idx + 1 : null };
}

// ---------- handler ----------

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(body));
}

function parseBody(req) {
  let b = req.body;
  if (b === undefined || b === null || b === '') return null;
  if (Buffer.isBuffer(b)) b = b.toString('utf8');
  if (typeof b === 'string') {
    if (b.length > 2000) return null;
    try { b = JSON.parse(b); } catch (_) { return null; }
  }
  return typeof b === 'object' && !Array.isArray(b) ? b : null;
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// store: { read(): Promise<{board, etag}>, write(board, etag): Promise<boolean /*ok*/> }
function createHandler(store, opts) {
  const options = Object.assign({ now: () => Date.now(), adminToken: () => process.env.ADMIN_TOKEN }, opts);

  async function mutate(fn) {
    for (let i = 0; i < MAX_RETRIES; i++) {
      const { board, etag } = await store.read();
      const result = fn(board);
      if (result.skipWrite) return { board, result };
      if (await store.write(board, etag)) return { board, result };
      // conflict: another writer got in first; back off a little (jitter) and retry
      await new Promise((r) => setTimeout(r, 5 + Math.random() * 35 * (i + 1)));
    }
    const err = new Error('write conflict');
    err.code = 'conflict';
    throw err;
  }

  return async function handler(req, res) {
    try {
      const method = (req.method || 'GET').toUpperCase();

      if (method === 'GET') {
        const { board } = await store.read();
        return send(res, 200, { entries: publicEntries(board) });
      }

      if (method === 'POST') {
        const body = parseBody(req);
        if (!body) return send(res, 400, { ok: false, error: 'bad_request', message: 'בקשה לא תקינה.' });

        const n = validateName(body.name);
        if (n.error) return send(res, 400, { ok: false, error: n.error, message: n.message });
        const s = validateScore(body.score);
        if (s.error) return send(res, 400, { ok: false, error: s.error, message: s.message });

        if (rateLimited(clientKey(req), options.now())) {
          return send(res, 429, { ok: false, error: 'rate_limited', message: 'לאט לאט... נסו לשמור שוב עוד כמה שניות.' });
        }

        const { board, result } = await mutate((b) => {
          const r = addScore(b, n.name, s.score, options.now());
          if (!r.improved) r.skipWrite = true;
          return r;
        });
        return send(res, 200, { ok: true, saved: result.improved, rank: result.rank, name: n.name, entries: publicEntries(board) });
      }

      if (method === 'DELETE') {
        // Moderation only: requires the ADMIN_TOKEN env var to be set and sent in x-admin-token.
        const token = options.adminToken();
        const sent = req.headers && req.headers['x-admin-token'];
        if (!token || !sent || !safeEqual(token, sent)) {
          return send(res, 404, { ok: false, error: 'not_found' });
        }
        const body = parseBody(req) || {};
        const { board, result } = await mutate((b) => {
          const before = b.entries.length;
          if (body.all === true) b.entries = [];
          else if (typeof body.name === 'string') b.entries = b.entries.filter((e) => nameKey(e.name) !== nameKey(body.name.trim()));
          else return { removed: 0, skipWrite: true };
          return { removed: before - b.entries.length };
        });
        return send(res, 200, { ok: true, removed: result.removed, entries: publicEntries(board) });
      }

      res.setHeader('Allow', 'GET, POST');
      return send(res, 405, { ok: false, error: 'method_not_allowed' });
    } catch (err) {
      console.error('leaderboard error:', err && err.code ? err.code : '', err && err.message);
      return send(res, 500, { ok: false, error: 'server_error', message: 'משהו השתבש בשרת. נסו שוב עוד רגע.' });
    }
  };
}

module.exports = {
  createHandler, validateName, validateScore, containsBadWord, addScore, emptyBoard, publicEntries,
  TOP_N, KEEP_N, MAX_SCORE, MAX_NAME, _rateMap: rateMap,
};
