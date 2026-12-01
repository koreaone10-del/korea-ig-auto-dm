#!/usr/bin/env node
/**
 * Korea IG Auto-DM — GitHub Actions edition (scripts/sweep.mjs)
 * نفس محرك worker.js تماماً، يعمل من GitHub Actions كل 5 دقائق مجاناً.
 * الحالة تُحفظ في state/state.json داخل المستودع نفسه.
 *
 * متغيرات البيئة (GitHub Secrets / Variables):
 *   IG_ACCESS_TOKEN   (Secret — توكن Meta الدائم)
 *   IG_USER_ID        (Secret أو Variable)
 *   OWN_USERNAME      (Variable)
 *   SHEET_CSV_URL     (Variable — اختياري؛ بدونه تُستخدم ig_rules_template.csv)
 *   ENABLE_DM_KEYWORDS (Variable — "true" لتفعيل الرد على DM الواردة؛ غير مدعوم
 *                        في وضع الـ Polling، يعمل فقط عبر Webhook في نسخة Worker)
 *   MEDIA_TYPES       (Variable — "ALL" أو "REELS")
 *   MAX_SENDS_PER_RUN / MAX_DMS_PER_HOUR / MAX_MEDIA_TO_SCAN
 *   STATE_PATH        (اختياري — الافتراضي state/state.json)
 *   GRAPH_API_BASE    (اختياري — للاختبار فقط)
 *
 * الاستخدام: node scripts/sweep.mjs [--dry] [--max 1]
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = __dirname; // sweep.mjs lives at the repo root

const API_VERSION = "v21.0";
const MAX_MEDIA_TO_SCAN = 5;
const MAX_SENDS_PER_RUN = 5;
const MAX_DMS_PER_HOUR = 60;
const MAX_COMMENT_PAGES_PER_MEDIA = 4;
const RATE_LIMIT_COOLDOWN_SEC = 15 * 60;
const MAX_STATE_COMMENTS = 3000;
const MAX_LOG_ENTRIES = 100;
const DEFAULT_BUTTON_TITLE = "افتح الرابط الآن";
const PUBLIC_REPLIES = [
  "تم، بعتلك التفاصيل في الرسايل 👌",
  "شوف الإنبوكس عندك، وصلك كل شيء حالا 🙌",
  "تمام، بعتلك على الخاص 🚀",
  "هتلاقي كل التفاصيل في الرسايل عندك 👇",
  "وصلك في الخاص، بالتوفيق 🔥",
];

const env = process.env;
const numEnv = (key, fallback) => {
  const v = parseInt(String(env[key] || ""), 10);
  return Number.isFinite(v) && v > 0 ? v : fallback;
};
const args = process.argv.slice(2);
const DRY = args.includes("--dry");
const maxArg = args.find((a) => a.startsWith("--max="));
const MAX_OVERRIDE = maxArg ? parseInt(maxArg.split("=")[1], 10) || 0 : 0;

function normalizeText(text = "") {
  return String(text).trim().toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
    .replace(/ؤ/g, "و").replace(/ئ/g, "ي").replace(/\s+/g, " ");
}

function parseCSV(csvText) {
  const rows = [];
  let row = [], field = "", inQuotes = false;
  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i], next = csvText[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') { field += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else field += ch;
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === ",") { row.push(field); field = ""; }
      else if (ch === "\r" && next === "\n") { row.push(field); rows.push(row); row = []; field = ""; i++; }
      else if (ch === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
      else field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
  return rows;
}

function rulesFromRows(rows) {
  const rules = [];
  for (let i = 1; i < rows.length; i++) {
    const [rawKeywords = "", rawMessage = "", rawActive = "YES", rawMediaId = "", rawButton = "", rawReply = ""] = rows[i];
    const active = String(rawActive || "").trim().toUpperCase();
    if (active === "NO" || active === "FALSE" || active === "0") continue;
    const keywords = String(rawKeywords).split(/[,،\n]+/).map((k) => normalizeText(k)).filter(Boolean);
    const dmMessage = String(rawMessage || "").trim();
    if (keywords.length > 0 && dmMessage) {
      rules.push({
        keywords, dmMessage,
        mediaId: String(rawMediaId || "").trim(),
        buttonTitle: String(rawButton || "").trim() || DEFAULT_BUTTON_TITLE,
        publicReply: String(rawReply || "").trim() || "",
      });
    }
  }
  return rules;
}

async function loadRules() {
  if (env.SHEET_CSV_URL) {
    try {
      const res = await fetch(env.SHEET_CSV_URL);
      if (res.ok) {
        const rules = rulesFromRows(parseCSV(await res.text()));
        if (rules.length > 0) return { rules, source: "google-sheets" };
      }
    } catch (e) { console.log("Sheet load failed, falling back to local CSV:", e.message); }
  }
  const localCsv = join(ROOT, "ig_rules_template.csv");
  if (existsSync(localCsv)) {
    const rules = rulesFromRows(parseCSV(readFileSync(localCsv, "utf8")));
    if (rules.length > 0) return { rules, source: "local-csv" };
  }
  return { rules: [], source: "none" };
}

function findMatchingRule(commentText, mediaId, rules) {
  const norm = normalizeText(commentText);
  if (!norm) return null;
  for (const rule of rules) {
    if (rule.mediaId && rule.mediaId !== mediaId) continue;
    if (rule.keywords.some((kw) => kw && norm.includes(kw))) return rule;
  }
  return null;
}

function isWithin7Days(tsStr) {
  if (!tsStr) return true;
  const cleaned = tsStr.endsWith("+0000") ? tsStr.slice(0, -5) + "+00:00" : tsStr;
  const ms = Date.parse(cleaned);
  if (Number.isNaN(ms)) return true;
  return Date.now() - ms <= (6 * 24 + 23) * 3600 * 1000;
}

function ownerAlreadyReplied(comment, ownUser) {
  if (!ownUser) return false;
  return (comment?.replies?.data || []).some((r) =>
    (r.username || r.from?.username || "").trim().toLowerCase() === ownUser);
}

function getApiBase(token) {
  if (env.GRAPH_API_BASE) return env.GRAPH_API_BASE.replace(/\/$/, "");
  return (token || "").trim().startsWith("EA")
    ? `https://graph.facebook.com/${API_VERSION}`
    : `https://graph.instagram.com/${API_VERSION}`;
}

async function apiFetch(url, token, method = "GET", payload = null) {
  const opts = { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } };
  if (payload !== null) opts.body = JSON.stringify(payload);
  const res = await fetch(url, opts);
  const text = await res.text();
  let json = {};
  try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text }; }
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  return json;
}

function isRateLimitError(msg = "") {
  const s = String(msg).toLowerCase();
  return s.includes("(#4)") || s.includes("(#17)") || s.includes("(#32)") ||
    s.includes("(#613)") || s.includes("request limit reached") ||
    s.includes("rate limit") || s.includes("http 403") || s.includes("http 429");
}

function statePath() {
  return env.STATE_PATH || join(ROOT, "state", "state.json");
}

function loadState() {
  const empty = { processed: [], usersByMedia: {}, sentTs: [], cooldownUntil: 0, logs: [], sentToday: 0, sentTodayDate: "" };
  try {
    const raw = JSON.parse(readFileSync(statePath(), "utf8"));
    return {
      processed: Array.isArray(raw.processed) ? raw.processed : [],
      usersByMedia: raw.usersByMedia && typeof raw.usersByMedia === "object" ? raw.usersByMedia : {},
      sentTs: Array.isArray(raw.sentTs) ? raw.sentTs : [],
      cooldownUntil: Number(raw.cooldownUntil || 0),
      logs: Array.isArray(raw.logs) ? raw.logs : [],
      sentToday: Number(raw.sentToday || 0),
      sentTodayDate: String(raw.sentTodayDate || ""),
    };
  } catch { return empty; }
}

function saveState(state) {
  if (state.processed.length > MAX_STATE_COMMENTS) state.processed = state.processed.slice(-MAX_STATE_COMMENTS);
  if (state.logs.length > MAX_LOG_ENTRIES) state.logs = state.logs.slice(-MAX_LOG_ENTRIES);
  const p = statePath();
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(state, null, 2));
}

function addLog(state, type, text) {
  const today = new Date().toISOString().slice(0, 10);
  if (state.sentTodayDate !== today) { state.sentTodayDate = today; state.sentToday = 0; }
  state.logs.push({ t: new Date().toISOString(), type, text });
}

function buildDmPayload(cid, dmMessage, buttonTitle) {
  const urlMatch = String(dmMessage || "").match(/https?:\/\/[^\s]+/i);
  if (urlMatch) {
    const url = urlMatch[0].replace(/[),.،]+$/, "");
    const cleanLines = String(dmMessage).replace(urlMatch[0], "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const rawTitle = cleanLines[0] || "اللي طلبته جاهز 👇";
    const rawSubtitle = cleanLines.slice(1).join(" ") || "اضغط على الزر بالأسفل لفتحه مباشرة";
    return {
      recipient: { comment_id: cid },
      message: { attachment: { type: "template", payload: { template_type: "generic", elements: [{ title: rawTitle.slice(0, 78), subtitle: rawSubtitle.slice(0, 78), buttons: [{ type: "web_url", url, title: (buttonTitle || DEFAULT_BUTTON_TITLE).slice(0, 20) }] }] } } },
    };
  }
  return { recipient: { comment_id: cid }, message: { text: dmMessage } };
}

async function runSweep(dryRun = false, maxOverride = 0) {
  const maxSendsThisRun = maxOverride > 0 ? Math.min(maxOverride, numEnv("MAX_SENDS_PER_RUN", MAX_SENDS_PER_RUN)) : numEnv("MAX_SENDS_PER_RUN", MAX_SENDS_PER_RUN);
  const maxPerHour = numEnv("MAX_DMS_PER_HOUR", MAX_DMS_PER_HOUR);
  const maxMedia = numEnv("MAX_MEDIA_TO_SCAN", MAX_MEDIA_TO_SCAN);
  const token = (env.IG_ACCESS_TOKEN || "").trim();
  const igUserId = (env.IG_USER_ID || "me").trim();
  const ownUser = (env.OWN_USERNAME || "").trim().toLowerCase().replace(/^@/, "");
  const mediaTypes = String(env.MEDIA_TYPES || "ALL").toUpperCase();
  if (!token) throw new Error("Missing IG_ACCESS_TOKEN");

  const state = loadState();
  const processedSet = new Set(state.processed);
  const nowSec = Math.floor(Date.now() / 1000);
  state.sentTs = state.sentTs.filter((t) => t >= nowSec - 3600);

  if (!dryRun && state.cooldownUntil && nowSec < state.cooldownUntil) {
    return { ok: true, paused: true, reason: `Meta rate-limit cooldown — ${Math.ceil((state.cooldownUntil - nowSec) / 60)} min remaining`, sentThisRun: 0, sentLastHour: state.sentTs.length };
  }
  if (!dryRun && state.sentTs.length >= maxPerHour) {
    return { ok: true, paused: true, reason: `Hourly safe limit reached (${state.sentTs.length}/${maxPerHour})`, sentThisRun: 0, sentLastHour: state.sentTs.length };
  }

  const base = getApiBase(token);
  const { rules, source: rulesSource } = await loadRules();
  if (rules.length === 0) return { ok: true, message: "No active rules found.", sentThisRun: 0, rulesSource };

  let mediaRes;
  try {
    mediaRes = await apiFetch(`${base}/${igUserId}/media?fields=id,timestamp,media_product_type,media_type&limit=${maxMedia}`, token);
  } catch (err) {
    if (!dryRun && isRateLimitError(err.message)) {
      state.cooldownUntil = nowSec + RATE_LIMIT_COOLDOWN_SEC;
      saveState(state);
      return { ok: true, paused: true, reason: `Meta rate limit on media fetch — cooling down 15 min: ${err.message}`, sentThisRun: 0 };
    }
    throw err;
  }

  let mediaList = (mediaRes.data || []).filter((m) => isWithin7Days(m.timestamp));
  if (mediaTypes === "REELS") mediaList = mediaList.filter((m) => (m.media_product_type || "").toUpperCase() === "REELS" || (m.media_type || "").toUpperCase() === "VIDEO");

  let sentThisRun = 0, scannedComments = 0, skippedOwner = 0, rateLimited = false, stateDirty = false;
  const actions = [];

  for (const media of mediaList) {
    if (rateLimited || sentThisRun >= maxSendsThisRun) break;
    const mediaId = String(media.id);
    const messagedUsers = new Set(state.usersByMedia[mediaId] || []);
    const fields = encodeURIComponent("id,text,username,timestamp,from,replies{id,username,from}");
    let nextUrl = `${base}/${mediaId}/comments?fields=${fields}&limit=100`;
    const comments = [];
    let pages = 0;
    while (nextUrl && pages < MAX_COMMENT_PAGES_PER_MEDIA) {
      try {
        const cRes = await apiFetch(nextUrl, token);
        comments.push(...(cRes.data || []));
        nextUrl = cRes.paging?.next || null;
        pages++;
      } catch (cErr) {
        if (!dryRun && isRateLimitError(cErr.message)) {
          rateLimited = true;
          state.cooldownUntil = Math.floor(Date.now() / 1000) + RATE_LIMIT_COOLDOWN_SEC;
          stateDirty = true;
          actions.push({ rateLimited: true, error: cErr.message });
          break;
        }
        throw cErr;
      }
    }
    if (rateLimited) break;
    comments.sort((a, b) => String(a.timestamp || "").localeCompare(String(b.timestamp || "")));
    scannedComments += comments.length;

    for (const c of comments) {
      if (rateLimited || sentThisRun >= maxSendsThisRun) break;
      if (!dryRun && state.sentTs.length >= maxPerHour) break;
      const cid = String(c.id || "");
      const text = c.text || "";
      const username = (c.username || c.from?.username || "").trim();
      const userKey = username.toLowerCase() || String(c.from?.id || cid);
      if (!cid || processedSet.has(cid)) continue;
      if (ownUser && username.toLowerCase() === ownUser) continue;
      if (!isWithin7Days(c.timestamp)) continue;
      if (ownerAlreadyReplied(c, ownUser)) { skippedOwner++; messagedUsers.add(userKey); continue; }
      if (messagedUsers.has(userKey)) continue;
      const rule = findMatchingRule(text, mediaId, rules);
      if (!rule) continue;
      const publicReply = rule.publicReply || PUBLIC_REPLIES[Math.floor(Math.random() * PUBLIC_REPLIES.length)];

      if (dryRun) {
        actions.push({ dryRun: true, mediaId, user: `@${username}`, comment: text.slice(0, 60), publicReply });
        messagedUsers.add(userKey);
        sentThisRun++;
        continue;
      }
      try {
        await apiFetch(`${base}/${igUserId}/messages`, token, "POST", buildDmPayload(cid, rule.dmMessage, rule.buttonTitle));
        try {
          await apiFetch(`${base}/${cid}/replies`, token, "POST", { message: publicReply });
        } catch (pubErr) {
          actions.push({ warn: `Public reply failed for ${cid}: ${pubErr.message}` });
          if (isRateLimitError(pubErr.message)) { rateLimited = true; state.cooldownUntil = Math.floor(Date.now() / 1000) + RATE_LIMIT_COOLDOWN_SEC; }
        }
        processedSet.add(cid);
        state.processed.push(cid);
        messagedUsers.add(userKey);
        state.usersByMedia[mediaId] = Array.from(messagedUsers);
        state.sentTs.push(Math.floor(Date.now() / 1000));
        state.cooldownUntil = 0;
        stateDirty = true;
        sentThisRun++;
        addLog(state, "sent", `DM → @${username} | «${text.slice(0, 50)}»`);
        actions.push({ sent: true, mediaId, user: `@${username}`, publicReply });
      } catch (dmErr) {
        actions.push({ error: `DM failed for @${username} (${cid}): ${dmErr.message}` });
        if (isRateLimitError(dmErr.message)) {
          rateLimited = true;
          state.cooldownUntil = Math.floor(Date.now() / 1000) + RATE_LIMIT_COOLDOWN_SEC;
          stateDirty = true;
          break;
        }
      }
    }
  }

  if (!dryRun && stateDirty) {
    const today = new Date().toISOString().slice(0, 10);
    if (state.sentTodayDate !== today) { state.sentTodayDate = today; state.sentToday = 0; }
    state.sentToday += sentThisRun;
    saveState(state);
  }
  return {
    ok: true, dryRun, rateLimited, rulesSource, activeRules: rules.length,
    mediaScanned: mediaList.length, commentsScanned: scannedComments,
    skippedOwnerReplied: skippedOwner, sentThisRun,
    sentLastHour: state.sentTs.length, sentToday: state.sentToday,
    hourlyCap: maxPerHour, actions,
  };
}

const token = (env.IG_ACCESS_TOKEN || "").trim();
if (!token) {
  // لم تُضبط الأسرار بعد — التشغيل المجدول يبقى هادئاً حتى يضيف المستخدم التوكن.
  console.log(JSON.stringify({ ok: true, configured: false, message: "IG_ACCESS_TOKEN not set yet — add repo secrets (see SETUP_AR.md) to activate." }));
  process.exit(0);
}

try {
  const result = await runSweep(DRY, MAX_OVERRIDE);
  console.log(JSON.stringify(result, null, 2));
  process.exit(0);
} catch (err) {
  console.error("SWEEP_ERROR:", err.message);
  process.exit(1);
}
