/**
 * ============================================================
 *  Korea IG Auto-DM — بديل ManyChat مجاني 100% (v2.0)
 *  رد تلقائي على تعليقات إنستغرام + رسائل DM
 *  Cloudflare Workers (مجاني) + Meta Official Instagram Graph API v21.0
 *  ============================================================
 *
 *  ما الجديد في v2.0 مقارنة بالنسخة الأصلية (Sysy):
 *   1) Webhook فوري — رد خلال ثوانٍ بدل انتظار الـ Cron (مع بقاء الـ Cron
 *      كل 5 دقائق كاحتياط يلتقط أي تعليق فاته الـ Webhook).
 *   2) لوحة تحكم عربية داخل الـ Worker نفسه (/dashboard) — إحصائيات،
 *      سجل آخر العمليات، فحص القواعد، تشغيل تجريبي، وتعديل القواعد
 *      من المتصفح دون Google Sheets.
 *   3) قواعد من مصدرين: Google Sheets CSV (الأساسي) أو KV (من اللوحة).
 *   4) رد تلقائي على رسائل DM الواردة حسب الكلمة المفتاحية (اختياري).
 *   5) يعمل على الريلز + المنشورات (وليس الريلز فقط)، حتى 5 وسائط.
 *   6) زر مخصص لكل قاعدة + رد عام مخصص لكل قاعدة.
 *   7) سجل عمليات (آخر 100 حدث) + عدّاد يومي في KV.
 *
 *  الإعدادات (Cloudflare → Settings → Variables and Secrets):
 *   KV      : STATE_KV
 *   Secret  : IG_ACCESS_TOKEN   (توكن Meta الدائم)
 *   Secret  : ADMIN_SECRET      (كلمة سر لوحتك — اخترها قوية)
 *   Secret  : VERIFY_TOKEN      (اختياري — توكن التحقق من Webhook في Meta)
 *   Text    : IG_USER_ID        (رقم حساب إنستغرام التجاري)
 *   Text    : OWN_USERNAME      (اسم مستخدمك بدون @)
 *   Text    : SHEET_CSV_URL     (رابط CSV المنشور من Google Sheets — اختياري
 *                                  إن تركته فارغاً تُستخدم قواعد KV/اللوحة)
 *   Text    : ENABLE_DM_KEYWORDS (‏"true" لتفعيل الرد على DM الواردة، وإلا "false")
 *   Text    : MEDIA_TYPES       (‏"REELS" أو "ALL" — الافتراضي ALL)
 */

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

const numEnv = (env, key, fallback) => {
  const v = parseInt(String(env[key] || ""), 10);
  return Number.isFinite(v) && v > 0 ? v : fallback;
};

/* ---------------- أدوات نص عربي ---------------- */

function normalizeText(text = "") {
  return String(text)
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/\s+/g, " ");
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

async function loadRules(env) {
  // المصدر 1: Google Sheets (إن وُجد الرابط)
  if (env.SHEET_CSV_URL) {
    try {
      const res = await fetch(env.SHEET_CSV_URL, { cf: { cacheTtl: 60 } });
      if (res.ok) {
        const rules = rulesFromRows(parseCSV(await res.text()));
        if (rules.length > 0) return { rules, source: "google-sheets" };
      }
    } catch (e) { console.log("Sheet load failed, falling back to KV:", e.message); }
  }
  // المصدر 2: قواعد محفوظة في KV من اللوحة
  if (env.STATE_KV) {
    const kvRules = await env.STATE_KV.get("rules", "json");
    if (Array.isArray(kvRules) && kvRules.length > 0) return { rules: kvRules, source: "kv-dashboard" };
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
  return (token || "").trim().startsWith("EA")
    ? `https://graph.facebook.com/${API_VERSION}`
    : `https://graph.instagram.com/${API_VERSION}`;
}

async function apiFetch(url, token, method = "GET", payload = null) {
  const opts = {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  };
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

/* ---------------- الحالة والسجل في KV ---------------- */

async function loadState(env) {
  const empty = { processed: [], usersByMedia: {}, sentTs: [], cooldownUntil: 0, logs: [], sentToday: 0, sentTodayDate: "" };
  if (!env.STATE_KV) return empty;
  const raw = await env.STATE_KV.get("state", "json");
  if (!raw) return empty;
  return {
    processed: Array.isArray(raw.processed) ? raw.processed : [],
    usersByMedia: raw.usersByMedia && typeof raw.usersByMedia === "object" ? raw.usersByMedia : {},
    sentTs: Array.isArray(raw.sentTs) ? raw.sentTs : [],
    cooldownUntil: Number(raw.cooldownUntil || 0),
    logs: Array.isArray(raw.logs) ? raw.logs : [],
    sentToday: Number(raw.sentToday || 0),
    sentTodayDate: String(raw.sentTodayDate || ""),
  };
}

async function saveState(env, state) {
  if (!env.STATE_KV) return;
  if (state.processed.length > MAX_STATE_COMMENTS) state.processed = state.processed.slice(-MAX_STATE_COMMENTS);
  if (state.logs.length > MAX_LOG_ENTRIES) state.logs = state.logs.slice(-MAX_LOG_ENTRIES);
  await env.STATE_KV.put("state", JSON.stringify(state));
}

function addLog(state, type, text) {
  const today = new Date().toISOString().slice(0, 10);
  if (state.sentTodayDate !== today) { state.sentTodayDate = today; state.sentToday = 0; }
  state.logs.push({ t: new Date().toISOString(), type, text });
  if (state.logs.length > MAX_LOG_ENTRIES) state.logs = state.logs.slice(-MAX_LOG_ENTRIES);
}

/* ---------------- بناء رسالة DM ---------------- */

function buildDmPayload(cid, dmMessage, buttonTitle) {
  const urlMatch = String(dmMessage || "").match(/https?:\/\/[^\s]+/i);
  if (urlMatch) {
    const url = urlMatch[0].replace(/[),.،]+$/, "");
    const cleanLines = String(dmMessage).replace(urlMatch[0], "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const rawTitle = cleanLines[0] || "اللي طلبته جاهز 👇";
    const rawSubtitle = cleanLines.slice(1).join(" ") || "اضغط على الزر بالأسفل لفتحه مباشرة";
    const title = rawTitle.length > 78 ? rawTitle.slice(0, 77).trim() + "…" : rawTitle;
    const subtitle = rawSubtitle.length > 78 ? rawSubtitle.slice(0, 77).trim() + "…" : rawSubtitle;
    const btn = (buttonTitle || DEFAULT_BUTTON_TITLE).slice(0, 20);
    return {
      recipient: { comment_id: cid },
      message: { attachment: { type: "template", payload: { template_type: "generic", elements: [{ title, subtitle, buttons: [{ type: "web_url", url, title: btn }] }] } } },
    };
  }
  return { recipient: { comment_id: cid }, message: { text: dmMessage } };
}

function buildDmDirectPayload(recipientId, dmMessage, buttonTitle) {
  const urlMatch = String(dmMessage || "").match(/https?:\/\/[^\s]+/i);
  if (urlMatch) {
    const url = urlMatch[0].replace(/[),.،]+$/, "");
    const cleanLines = String(dmMessage).replace(urlMatch[0], "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const rawTitle = cleanLines[0] || "اللي طلبته جاهز 👇";
    const rawSubtitle = cleanLines.slice(1).join(" ") || "اضغط على الزر بالأسفل لفتحه مباشرة";
    return {
      recipient: { id: recipientId },
      message: { attachment: { type: "template", payload: { template_type: "generic", elements: [{ title: rawTitle.slice(0, 78), subtitle: rawSubtitle.slice(0, 78), buttons: [{ type: "web_url", url, title: (buttonTitle || DEFAULT_BUTTON_TITLE).slice(0, 20) }] }] } } },
    };
  }
  return { recipient: { id: recipientId }, message: { text: dmMessage } };
}

/* ---------------- المسح الدوري (Cron + يدوي) ---------------- */

async function runSweep(env, dryRun = false, maxOverride = 0) {
  const maxSendsThisRun = maxOverride > 0 ? Math.min(maxOverride, numEnv(env, "MAX_SENDS_PER_RUN", MAX_SENDS_PER_RUN)) : numEnv(env, "MAX_SENDS_PER_RUN", MAX_SENDS_PER_RUN);
  const maxPerHour = numEnv(env, "MAX_DMS_PER_HOUR", MAX_DMS_PER_HOUR);
  const maxMedia = numEnv(env, "MAX_MEDIA_TO_SCAN", MAX_MEDIA_TO_SCAN);
  const token = (env.IG_ACCESS_TOKEN || "").trim();
  const igUserId = (env.IG_USER_ID || "me").trim();
  const ownUser = (env.OWN_USERNAME || "").trim().toLowerCase().replace(/^@/, "");
  const mediaTypes = String(env.MEDIA_TYPES || "ALL").toUpperCase();
  if (!token) throw new Error("Missing IG_ACCESS_TOKEN secret");

  const state = await loadState(env);
  const processedSet = new Set(state.processed);
  const nowSec = Math.floor(Date.now() / 1000);
  state.sentTs = state.sentTs.filter((t) => t >= nowSec - 3600);

  if (!dryRun && state.cooldownUntil && nowSec < state.cooldownUntil) {
    return { ok: true, paused: true, reason: `Meta rate-limit cooldown — ${Math.ceil((state.cooldownUntil - nowSec) / 60)} min remaining, 0 API calls made`, sentThisRun: 0, sentLastHour: state.sentTs.length };
  }
  if (!dryRun && state.sentTs.length >= maxPerHour) {
    return { ok: true, paused: true, reason: `Hourly safe limit reached (${state.sentTs.length}/${maxPerHour})`, sentThisRun: 0, sentLastHour: state.sentTs.length };
  }

  const base = getApiBase(token);
  const { rules, source: rulesSource } = await loadRules(env);
  if (rules.length === 0) return { ok: true, message: "No active rules found (Google Sheet is empty and no KV rules saved).", sentThisRun: 0, rulesSource };

  let mediaRes;
  try {
    mediaRes = await apiFetch(`${base}/${igUserId}/media?fields=id,timestamp,media_product_type,media_type&limit=${maxMedia}`, token);
  } catch (err) {
    if (!dryRun && isRateLimitError(err.message)) {
      state.cooldownUntil = nowSec + RATE_LIMIT_COOLDOWN_SEC;
      await saveState(env, state);
      return { ok: true, paused: true, reason: `Meta rate limit on media fetch — cooling down 15 min: ${err.message}`, sentThisRun: 0 };
    }
    throw err;
  }

  let mediaList = (mediaRes.data || []).filter((m) => isWithin7Days(m.timestamp));
  if (mediaTypes === "REELS") mediaList = mediaList.filter((m) => (m.media_product_type || "").toUpperCase() === "REELS" || (m.media_type || "").toUpperCase() === "VIDEO");

  let sentThisRun = 0, scannedComments = 0, skippedOwner = 0, rateLimited = false, stateDirty = false;
  const actions = [];
  let budget = 44 - 2;

  for (const media of mediaList) {
    if (rateLimited || sentThisRun >= maxSendsThisRun || budget < 4) break;
    const mediaId = String(media.id);
    const messagedUsers = new Set(state.usersByMedia[mediaId] || []);
    const fields = encodeURIComponent("id,text,username,timestamp,from,replies{id,username,from}");
    let nextUrl = `${base}/${mediaId}/comments?fields=${fields}&limit=100`;
    const comments = [];
    let pages = 0;
    while (nextUrl && pages < MAX_COMMENT_PAGES_PER_MEDIA && budget > 4) {
      budget--;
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
      if (rateLimited || sentThisRun >= maxSendsThisRun || budget < 3) break;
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
        actions.push({ dryRun: true, mediaId, user: `@${username}`, comment: text.slice(0, 60), publicReply, matchedKeywords: rule.keywords });
        messagedUsers.add(userKey);
        sentThisRun++;
        continue;
      }
      try {
        budget--;
        await apiFetch(`${base}/${igUserId}/messages`, token, "POST", buildDmPayload(cid, rule.dmMessage, rule.buttonTitle));
        try {
          budget--;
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
    await saveState(env, state);
  }
  return {
    ok: true, dryRun, rateLimited, rulesSource, activeRules: rules.length,
    mediaScanned: mediaList.length, commentsScanned: scannedComments,
    skippedOwnerReplied: skippedOwner, sentThisRun,
    sentLastHour: state.sentTs.length, sentToday: state.sentToday,
    hourlyCap: maxPerHour, actions,
  };
}

/* ---------------- Webhook فوري: تعليق واحد أو DM وارد ---------------- */

async function processIncomingComment(env, mediaId, commentId) {
  const token = (env.IG_ACCESS_TOKEN || "").trim();
  const igUserId = (env.IG_USER_ID || "me").trim();
  const ownUser = (env.OWN_USERNAME || "").trim().toLowerCase().replace(/^@/, "");
  if (!token) return { ok: false, error: "Missing IG_ACCESS_TOKEN" };
  const state = await loadState(env);
  if (state.processed.includes(commentId)) return { ok: true, skipped: "already-processed" };
  const nowSec = Math.floor(Date.now() / 1000);
  if (state.cooldownUntil && nowSec < state.cooldownUntil) return { ok: true, skipped: "cooldown" };
  const base = getApiBase(token);
  const { rules } = await loadRules(env);
  if (rules.length === 0) return { ok: true, skipped: "no-rules" };
  const c = await apiFetch(`${base}/${commentId}?fields=id,text,username,timestamp,from,replies{id,username,from}`, token);
  const username = (c.username || c.from?.username || "").trim();
  if (ownUser && username.toLowerCase() === ownUser) return { ok: true, skipped: "own-comment" };
  if (!isWithin7Days(c.timestamp)) return { ok: true, skipped: "too-old" };
  if (ownerAlreadyReplied(c, ownUser)) return { ok: true, skipped: "owner-replied" };
  const messagedUsers = new Set(state.usersByMedia[mediaId] || []);
  if (messagedUsers.has(username.toLowerCase())) return { ok: true, skipped: "user-already-messaged" };
  const rule = findMatchingRule(c.text || "", mediaId, rules);
  if (!rule) return { ok: true, skipped: "no-keyword-match" };
  const publicReply = rule.publicReply || PUBLIC_REPLIES[Math.floor(Math.random() * PUBLIC_REPLIES.length)];
  await apiFetch(`${base}/${igUserId}/messages`, token, "POST", buildDmPayload(commentId, rule.dmMessage, rule.buttonTitle));
  try { await apiFetch(`${base}/${commentId}/replies`, token, "POST", { message: publicReply }); } catch (e) { console.log("public reply failed:", e.message); }
  state.processed.push(commentId);
  messagedUsers.add(username.toLowerCase());
  state.usersByMedia[mediaId] = Array.from(messagedUsers);
  state.sentTs.push(nowSec);
  const today = new Date().toISOString().slice(0, 10);
  if (state.sentTodayDate !== today) { state.sentTodayDate = today; state.sentToday = 0; }
  state.sentToday += 1;
  addLog(state, "sent", `⚡ فوري: DM → @${username} | «${(c.text || "").slice(0, 50)}»`);
  await saveState(env, state);
  return { ok: true, sent: true, user: username };
}

async function processIncomingDM(env, senderId, text) {
  if (String(env.ENABLE_DM_KEYWORDS || "false").toLowerCase() !== "true") return { ok: true, skipped: "dm-keywords-disabled" };
  const token = (env.IG_ACCESS_TOKEN || "").trim();
  const igUserId = (env.IG_USER_ID || "me").trim();
  if (!token || !text) return { ok: true, skipped: "empty" };
  const { rules } = await loadRules(env);
  const rule = findMatchingRule(text, "", rules);
  if (!rule) return { ok: true, skipped: "no-keyword-match" };
  const base = getApiBase(token);
  await apiFetch(`${base}/${igUserId}/messages`, token, "POST", buildDmDirectPayload(senderId, rule.dmMessage, rule.buttonTitle));
  const state = await loadState(env);
  addLog(state, "sent", `💬 رد DM وارد → ${senderId} | «${text.slice(0, 50)}»`);
  await saveState(env, state);
  return { ok: true, sent: true };
}

/* ---------------- لوحة التحكم العربية ---------------- */

function dashboardHTML(secret) {
  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Korea IG Auto-DM — لوحة التحكم</title><style>
*{box-sizing:border-box}body{font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;background:#0f1220;color:#eef;margin:0;padding:16px}
.card{background:#1a1e33;border:1px solid #2a2f4d;border-radius:16px;padding:18px;margin:0 auto 14px;max-width:760px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:0 0 10px}.muted{color:#9aa3c7;font-size:14px}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}.stat{background:#232947;border-radius:12px;padding:12px;text-align:center}
.stat b{font-size:24px;display:block}.stat span{font-size:12px;color:#9aa3c7}
button{background:#e1306c;color:#fff;border:0;border-radius:10px;padding:10px 16px;font-size:15px;cursor:pointer;margin:4px}
button.ghost{background:#2a2f4d}button:disabled{opacity:.5}
pre{background:#0b0e1a;border-radius:10px;padding:12px;overflow:auto;direction:ltr;text-align:left;font-size:12px;max-height:320px}
input,textarea{width:100%;background:#0b0e1a;color:#eef;border:1px solid #2a2f4d;border-radius:10px;padding:10px;font-size:14px}
label{font-size:13px;color:#9aa3c7;display:block;margin:10px 0 4px}
.log{font-size:13px;border-bottom:1px solid #2a2f4d;padding:6px 0}
@media(max-width:600px){.grid{grid-template-columns:repeat(2,1fr)}}
</style></head><body>
<div class="card"><h1>📩 Korea IG Auto-DM</h1><p class="muted">بديل ManyChat مجاني 100% — يعمل 24/7 على Cloudflare Workers + Meta الرسمي</p>
<div class="grid"><div class="stat"><b id="s-rules">–</b><span>قاعدة نشطة</span></div><div class="stat"><b id="s-hour">–</b><span>أُرسل آخر ساعة</span></div><div class="stat"><b id="s-today">–</b><span>أُرسل اليوم</span></div><div class="stat"><b id="s-proc">–</b><span>تعليق معالَج</span></div></div>
<p class="muted" id="s-src"></p>
<button onclick="run(false)">▶ تشغيل مسح الآن</button>
<button class="ghost" onclick="run(true)">🧪 محاكاة جافة (بدون إرسال)</button>
<button class="ghost" onclick="load()">↻ تحديث</button></div>
<div class="card"><h2>🧾 نتيجة آخر تشغيل</h2><pre id="out">اضغط «تشغيل مسح الآن» أو «محاكاة جافة»…</pre></div>
<div class="card"><h2>📜 آخر العمليات</h2><div id="logs">—</div></div>
<div class="card"><h2>⚙️ قواعد KV (تعمل فقط إن لم تضع رابط Google Sheets)</h2>
<p class="muted">صيغة كل سطر: الكلمات | رسالة DM | زر (اختياري) — افصل الكلمات بفاصلة.</p>
<label>القواعد (سطر لكل قاعدة)</label>
<textarea id="rules" rows="6" placeholder="رابط, link | الدليل جاهز 👇 https://example.com | افتح الدليل"></textarea>
<button onclick="saveRules()">💾 حفظ القواعد في KV</button>
<p class="muted">أو استعمل Google Sheets: أنشئ جدولاً بأعمدة keywords, dm_message, active, media_id, button_title, public_reply وانشره CSV ثم ضع رابطه في SHEET_CSV_URL.</p></div>
<script>
const S=${JSON.stringify(secret)};
async function api(p){const r=await fetch(p);return r.json();}
async function load(){const d=await api('/status?secret='+S);
document.getElementById('s-rules').textContent=d.activeRules??'–';
document.getElementById('s-hour').textContent=d.sentLastHour??'–';
document.getElementById('s-today').textContent=d.sentToday??'–';
document.getElementById('s-proc').textContent=d.totalProcessedComments??'–';
document.getElementById('s-src').textContent='مصدر القواعد: '+(d.rulesSource||'—')+(d.cooldownMinutesRemaining?' • تهدئة: '+d.cooldownMinutesRemaining+' دقيقة':'');
const logs=document.getElementById('logs');
logs.innerHTML=(d.logs||[]).slice().reverse().map(l=>'<div class="log">'+l.t.slice(11,19)+' — '+l.text+'</div>').join('')||'لا عمليات بعد.';}
async function run(dry){document.getElementById('out').textContent='جارٍ التشغيل…';
const d=await api('/run?secret='+S+(dry?'&dry=1':''));
document.getElementById('out').textContent=JSON.stringify(d,null,2);load();}
async function saveRules(){const lines=document.getElementById('rules').value.split('\\n').map(s=>s.trim()).filter(Boolean);
const rules=lines.map(l=>{const p=l.split('|').map(x=>x.trim());return{keywords:p[0].split(',').map(k=>k.trim()).filter(Boolean),dmMessage:p[1]||'',mediaId:'',buttonTitle:p[2]||'افتح الرابط الآن',publicReply:''};});
const r=await fetch('/api/rules?secret='+S,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({rules})});
const d=await r.json();alert(d.ok?('تم حفظ '+d.count+' قاعدة ✅'):'خطأ: '+d.error);load();}
load();
</script></body></html>`;
}

/* ---------------- نقطة الدخول ---------------- */

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runSweep(env, false).then((res) => console.log("CRON_RESULT:", JSON.stringify(res))).catch((e) => console.log("CRON_ERROR:", e.message)));
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    const secret = url.searchParams.get("secret") || "";
    const adminSecret = (env.ADMIN_SECRET || "").trim();

    // --- Webhook الخاص بـ Meta (بدون كلمة سر الإدارة) ---
    if (url.pathname === "/webhook") {
      if (request.method === "GET") {
        const mode = url.searchParams.get("hub.mode");
        const token = url.searchParams.get("hub.verify_token");
        const challenge = url.searchParams.get("hub.challenge");
        const expected = (env.VERIFY_TOKEN || adminSecret || "").trim();
        if (mode === "subscribe" && token && token === expected) return new Response(challenge, { status: 200 });
        return new Response("Forbidden", { status: 403 });
      }
      if (request.method === "POST") {
        try {
          const body = await request.json();
          for (const entry of body.entry || []) {
            for (const change of entry.changes || []) {
              if (change.field === "comments" && change.value?.id) {
                const mediaId = change.value.media?.id || change.value.media_id || "";
                await processIncomingComment(env, mediaId, String(change.value.id)).catch((e) => console.log("webhook comment error:", e.message));
              }
            }
            for (const msg of entry.messaging || []) {
              const text = msg.message?.text || "";
              const sender = msg.sender?.id || "";
              if (text && sender && sender !== env.IG_USER_ID) {
                await processIncomingDM(env, sender, text).catch((e) => console.log("webhook dm error:", e.message));
              }
            }
          }
        } catch (e) { console.log("webhook parse error:", e.message); }
        return new Response("EVENT_RECEIVED", { status: 200 });
      }
    }

    if (url.pathname === "/health") return Response.json({ ok: true, service: "korea-ig-auto-dm", version: "2.0", time: new Date().toISOString() });

    // --- باقي المسارات محمية بـ ADMIN_SECRET ---
    if (!adminSecret || secret !== adminSecret) {
      return new Response("Korea IG Auto-DM is running. Use /dashboard?secret=YOUR_ADMIN_SECRET", { status: 200 });
    }

    try {
      if (url.pathname === "/dashboard") {
        return new Response(dashboardHTML(secret), { headers: { "Content-Type": "text/html; charset=utf-8" } });
      }
      if (url.pathname === "/status") {
        const state = await loadState(env);
        const { rules, source } = await loadRules(env);
        const nowSec = Math.floor(Date.now() / 1000);
        return Response.json({
          ok: true, version: "2.0", rulesSource: source, activeRules: rules.length,
          rulesPreview: rules.map((r) => ({ keywords: r.keywords, hasMediaFilter: !!r.mediaId, buttonTitle: r.buttonTitle })),
          totalProcessedComments: state.processed.length,
          sentLastHour: state.sentTs.filter((t) => t >= nowSec - 3600).length,
          sentToday: state.sentToday, hourlyCap: numEnv(env, "MAX_DMS_PER_HOUR", MAX_DMS_PER_HOUR),
          cooldownMinutesRemaining: state.cooldownUntil && nowSec < state.cooldownUntil ? Math.ceil((state.cooldownUntil - nowSec) / 60) : 0,
          logs: state.logs.slice(-20),
        });
      }
      if (url.pathname === "/run") {
        const dry = url.searchParams.get("dry") === "1";
        const maxParam = parseInt(url.searchParams.get("max") || "0", 10) || 0;
        return Response.json(await runSweep(env, dry, maxParam));
      }
      if (url.pathname === "/api/rules" && request.method === "POST") {
        const body = await request.json();
        const rules = Array.isArray(body.rules) ? body.rules : [];
        const clean = rules.filter((r) => r.keywords?.length && r.dmMessage).map((r) => ({
          keywords: r.keywords.map((k) => normalizeText(k)).filter(Boolean),
          dmMessage: String(r.dmMessage), mediaId: String(r.mediaId || ""),
          buttonTitle: String(r.buttonTitle || DEFAULT_BUTTON_TITLE), publicReply: String(r.publicReply || ""),
        }));
        if (!env.STATE_KV) return Response.json({ ok: false, error: "STATE_KV not bound" }, { status: 500 });
        await env.STATE_KV.put("rules", JSON.stringify(clean));
        return Response.json({ ok: true, count: clean.length });
      }
      if (url.pathname === "/api/rules" && request.method === "GET") {
        const { rules, source } = await loadRules(env);
        return Response.json({ ok: true, source, rules });
      }
      return Response.json({
        ok: true, service: "korea-ig-auto-dm v2.0",
        endpoints: ["/dashboard?secret=<redacted>", "/status?secret=<redacted>", "/run?dry=1&secret=<redacted>", "/run?secret=<redacted>", "/webhook (Meta)", "/health"],
      });
    } catch (err) {
      return Response.json({ ok: false, error: err.message }, { status: 500 });
    }
  },
};
