import { community } from "./lib/community.mjs";
import { social, friends } from "./lib/social.mjs";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { PortalStore, getPlanLabel } from "./lib/store.mjs";
import {
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  normalizeHwid,
  maskHwid,
  generateKeyCode,
  generateDeviceCode,
} from "./lib/auth.mjs";
import { inspectZipBuffer } from "./lib/zip.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load optional local .env file without external packages
const envFile = path.join(__dirname, ".env");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq > 0) {
      const k = trimmed.slice(0, eq).trim();
      const v = trimmed.slice(eq + 1).trim();
      if (!(k in process.env)) process.env[k] = v;
    }
  }
}

const PORT = Number(process.env.PORT || 3000);
let SESSION_SECRET = process.env.SESSION_SECRET;
const DEVICE_TTL = 90 * 24 * 3600;
const ADMIN_KEY = process.env.ADMIN_KEY || process.env.ADMIN_PASSWORD || crypto.randomBytes(32).toString("hex");
const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = path.join(__dirname, "data");
const MAX_UPLOAD_BYTES = 120 * 1024 * 1024; // 120 MB for code patches & launcher .exe

const store = new PortalStore(DATA_DIR);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".zip": "application/zip",
  ".exe": "application/vnd.microsoft.portable-executable",
  ".apk": "application/vnd.android.package-archive",
};

function sendJson(res, status, data, extraHeaders = {}) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(payload);
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}

function makeCookie(name, value, maxAgeSec) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`;
}

function readJsonBody(req, limitBytes = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > limitBytes) {
        reject(new Error("BODY_TOO_LARGE"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("INVALID_JSON"));
      }
    });
    req.on("error", reject);
  });
}

function readRawBuffer(req, limitBytes = MAX_UPLOAD_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > limitBytes) {
        reject(new Error("FILE_TOO_LARGE"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

const loginAttempts = new Map();
function rateLimited(req, bucket, max = 8, windowMs = 10 * 60 * 1000) {
  const ip = req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || req.socket.remoteAddress || "?";
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const rec = loginAttempts.get(key);
  if (!rec || now - rec.start > windowMs) {
    loginAttempts.set(key, { start: now, count: 1 });
    return false;
  }
  rec.count++;
  return rec.count > max;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of loginAttempts) if (now - v.start > 10 * 60 * 1000) loginAttempts.delete(k);
}, 60_000).unref();

function getPublicBaseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, "");
  const proto = req.headers["x-forwarded-proto"] || "http";
  const host = req.headers["x-forwarded-host"] || req.headers.host || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

function getWebUser(req) {
  const cookies = parseCookies(req);
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : cookies.nxn_web;
  const decoded = verifyToken(token, SESSION_SECRET);
  if (!decoded || decoded.kind !== "web") return null;
  return store.findUserById(decoded.sub);
}

function isAdminAuthorized(req) {
  const cookies = parseCookies(req);
  const adminHeader = req.headers["x-admin-token"];
  const token = adminHeader || cookies.nxn_admin;
  const decoded = verifyToken(token, SESSION_SECRET);
  return Boolean(decoded && decoded.kind === "admin");
}

function getLauncherSession(req, bodyToken = null) {
  const raw =
    req.headers["x-session-token"] ||
    (req.headers.authorization?.startsWith("Bearer ")
      ? req.headers.authorization.slice(7).trim()
      : null) ||
    bodyToken;
  const decoded = verifyToken(raw, SESSION_SECRET);
  if (!decoded || decoded.kind !== "launcher") return null;
  const user = store.findUserById(decoded.sub);
  if (!user) return null;
  // If user has bound HWID and token carries HWID, enforce match
  if (user.hwid && decoded.hwid && user.hwid !== decoded.hwid) return null;
  return { user, decoded };
}

function getCloudSession(req) {
  const authHeader = String(req.headers["authorization"] || "");
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) return null;
  const decoded = verifyToken(token, SESSION_SECRET);
  if (!decoded || (decoded.kind !== "cloud" && decoded.kind !== "launcher")) return null;
  const user = store.findUserById(decoded.sub);
  if (!user || user.banned) return null;
  const access = store.resolveAccess(user);
  if (!access.active) return null;
  return { user, decoded };
}

function buildLauncherProfilePayload(user, sessionToken = null, req = null) {
  const access = store.resolveAccess(user);
  let avatarUrl = user.avatarUrl || "";
  if (avatarUrl.startsWith("data:image/") && req) {
    const hash = crypto.createHash("sha1").update(avatarUrl).digest("hex").slice(0, 8);
    avatarUrl = `${getPublicBaseUrl(req)}/api/avatar/${user.uid}?v=${hash}`;
  }
  const payload = {
    ok: true,
    uid: user.uid,
    nickname: user.username,
    username: user.username,
    avatarUrl,
    plan: access.plan,
    planLabel: access.planLabel,
    expiresAt: access.lifetime ? null : access.expiresAt,
    lifetime: access.lifetime,
    beta: access.beta,
    isTrial: access.isTrial,
    hwidMasked: maskHwid(user.hwid),
  };
  if (sessionToken) payload.sessionToken = sessionToken;
  return payload;
}

function bindHwidAndCheckTrial(user, rawHwid) {
  const hwid = normalizeHwid(rawHwid);
  if (!hwid) {
    return {
      ok: false,
      status: 400,
      code: "HWID_INVALID",
      message: "Отсутствует или некорректный идентификатор устройства (HWID)",
    };
  }

  const access = store.resolveAccess(user);
  if (access.banned) {
    return {
      ok: false,
      status: 403,
      code: "ACCOUNT_BANNED",
      message: access.banReason || "Аккаунт заблокирован",
    };
  }

  if (!access.active) {
    return {
      ok: false,
      status: 403,
      code: "SUBSCRIPTION_EXPIRED",
      message: "Подписка не активна или истекла. Продлите подписку в профиле на сайте.",
    };
  }

  // Prevent repeated free 2h trials on the same HWID across different accounts
  if (access.isTrial) {
    const rec = store.state.trialHwids[hwid];
    if (rec && rec.firstUid !== user.uid) {
      if (!rec.attempts.includes(user.uid)) {
        rec.attempts.push(user.uid);
        store.logEvent("trial_block", `Повторная попытка пробного периода на HWID ${maskHwid(hwid)}`, {
          uid: user.uid,
          firstUid: rec.firstUid,
        });
        store.save();
      }
      return {
        ok: false,
        status: 403,
        code: "TRIAL_HWID_USED",
        message: "Пробный период уже был использован на этом устройстве. Оформите подписку на сайте.",
      };
    }
    if (!rec) {
      store.state.trialHwids[hwid] = {
        firstUid: user.uid,
        firstAt: new Date().toISOString(),
        attempts: [user.uid],
      };
    }
  }

  if (!user.hwid) {
    user.hwid = hwid;
    user.hwidBoundAt = new Date().toISOString();
    store.logEvent("hwid_bind", `Привязан HWID ${maskHwid(hwid)} к UID ${user.uid} (${user.username})`, {
      uid: user.uid,
      hwidMasked: maskHwid(hwid),
    });
    store.save();
  } else if (user.hwid !== hwid) {
    store.logEvent("hwid_mismatch", `Отказ входа с чужого ПК для UID ${user.uid} (${user.username})`, {
      uid: user.uid,
      attempted: maskHwid(hwid),
    });
    store.save();
    return {
      ok: false,
      status: 403,
      code: "HWID_MISMATCH",
      message: "Аккаунт уже привязан к другому ПК. Сбросить HWID может администратор.",
    };
  }

  return { ok: true, hwid, access };
}

function selectReleaseSlot(kind, allowBeta) {
  const betaSlot = store.state.releases[`${kind}_beta`];
  const stableSlot = store.state.releases[`${kind}_stable`];
  if (allowBeta && betaSlot) return { ...betaSlot, selectedChannel: "beta" };
  if (stableSlot) return { ...stableSlot, selectedChannel: "stable" };
  return null;
}

async function serveDownloadSlot(req, res, slot, fallbackFilename) {
  if (!slot) {
    return sendJson(res, 404, {
      ok: false,
      code: "RELEASE_NOT_PUBLISHED",
      message: "Сборка ещё не опубликована администратором",
    });
  }
  if (slot.artifact) {
    const data = await store.getArtifact(slot.artifact);
    if (!data) return sendJson(res,503,{ok:false,code:"FILE_MISSING",message:"Ошибка чтения файла релиза"});
    res.writeHead(200, {
      "Content-Type":"application/octet-stream", "Content-Length":data.length,
      "Content-Disposition":`attachment; filename="${fallbackFilename}"`,
      "Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff"
    });
    return res.end(data);
  }
  if (slot.externalUrl) {
    res.writeHead(302, { Location: slot.externalUrl, "Cache-Control": "no-store" });
    res.end();
    return;
  }
  const filePath = path.join(store.uploadsDir, path.basename(slot.fileName || ""));
  if (!slot.fileName || !fs.existsSync(filePath)) {
    return sendJson(res, 404, {
      ok: false,
      code: "FILE_MISSING",
      message: "Файл сборки не найден на сервере",
    });
  }
  const stat = fs.statSync(filePath);
  const ext = path.extname(fallbackFilename).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Content-Length": stat.size,
    "Content-Disposition": `attachment; filename="${fallbackFilename}"`,
    "Cache-Control": "no-store",
  });
  fs.createReadStream(filePath).pipe(res);
}

// Clean up expired launcher device codes periodically
setInterval(() => {
  const now = Date.now();
  const before = store.state.deviceCodes.length;
  store.state.deviceCodes = store.state.deviceCodes.filter((d) => d.expiresAtMs > now);
  if (store.state.deviceCodes.length !== before) store.save();
}, 60_000).unref();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname;
  const method = req.method || "GET";

  // CORS for desktop launcher / API calls
  res.setHeader("Access-Control-Allow-Origin", req.headers.origin || "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, x-session-token, x-admin-token, x-file-name");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
  if (method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  try {
    // ───────────────────────── PUBLIC INFO ─────────────────────────
    if (method === "GET" && pathname === "/api/public/summary") {
      const clientStable = store.state.releases.client_stable;
      const launcherStable = store.state.releases.launcher_stable;
      return sendJson(res, 200, {
        ok: true,
        clientVersion: clientStable?.version || null,
        resourceVersion: store.state.releases.heavy_resources?.version || null,
        resourceSize: store.state.releases.heavy_resources?.size || 0,
        launcherVersion: launcherStable?.version || null,
        minecraftVersion: "1.21.11 Fabric",
        hasLauncherFile: Boolean(launcherStable || store.state.releases.launcher_beta),
        settings: store.state.settings,
        changelog: store.state.changelog.slice(0, 30),
        stats: {
          users: store.state.users.length,
          releases: store.state.changelog.length,
        },
      });
    }

    if (method === "GET" && pathname === "/api/public/manifest") {
      const clientStable = store.state.releases.client_stable;
      const launcherStable = store.state.releases.launcher_stable;
      const base = getPublicBaseUrl(req);
      return sendJson(res, 200, {
        ok: true,
        version: clientStable?.version || null,
        channel: "stable",
        launcherVersion: launcherStable?.version || null,
        launcherChannel: "stable",
        launcherDownloadUrl: launcherStable ? `${base}/download/launcher.exe` : null,
        launcherSha256: launcherStable?.sha256 || "",
        launcherChangelog: launcherStable?.changelog || "",
      });
    }

    if (method === "POST" && pathname === "/api/ai/chat") {
      if (rateLimited(req, "aichat", 30)) {
        return sendJson(res, 429, { ok: false, message: "Слишком много запросов. Подождите минуту." });
      }
      const body = await readJsonBody(req);
      const msgs = Array.isArray(body.messages) ? body.messages.slice(-8) : [];
      const lastUser = [...msgs].reverse().find((m) => m && m.role === "user" && typeof m.content === "string")?.content?.trim() || "";
      if (!lastUser) {
        return sendJson(res, 400, { ok: false, message: "Пустое сообщение" });
      }

      const sysPrompt =
        "Ты Мини-AI клиента Nexson для Minecraft 1.21.11 Fabric. Отвечай кратко и по-русски. " +
        "Для HUD виджетов давай ```json с полями metric (fps|ping|xyz|time|health), label, color (#hex), side (left|right). " +
        "Для JS скриптов используй API: events.on('render2d', function(){ render.text('FPS '+client.fps(), 8, 64, 0xffffffff, 7); });";

      const groqKey = (process.env.GROQ_API_KEY || "").trim();
      const openAiKey = (process.env.OPENAI_API_KEY || "").trim();
      const chatMessages = [
        { role: "system", content: sysPrompt },
        ...msgs.map((m) => ({
          role: m.role === "assistant" ? "assistant" : "user",
          content: String(m.content || "").slice(0, 1400),
        })),
      ];
      try {
        const endpoint = groqKey
          ? "https://api.groq.com/openai/v1/chat/completions"
          : openAiKey
          ? "https://api.openai.com/v1/chat/completions"
          : "https://text.pollinations.ai/openai";
        const headers = { "Content-Type": "application/json" };
        if (groqKey || openAiKey) headers.Authorization = `Bearer ${groqKey || openAiKey}`;
        const model = groqKey ? "llama-3.1-8b-instant" : openAiKey ? "gpt-4o-mini" : "openai";
        const aiRes = await fetch(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify({
            model,
            messages: chatMessages,
            max_tokens: 550,
            temperature: 0.5,
          }),
          signal: AbortSignal.timeout(16000),
        });
        if (aiRes.ok) {
          const aiData = await aiRes.json();
          const reply = aiData.choices?.[0]?.message?.content?.trim();
          if (reply) return sendJson(res, 200, { ok: true, text: reply, mode: groqKey || openAiKey ? "cloud-llm" : "pollinations" });
        }
      } catch {}

      const q = lastUser.toLowerCase();
      let reply = "";
      if (/тариф|цен|подписк|куп|оплат|триал|тест/.test(q)) {
        const plans = (store.state.settings?.plans || []).map((p) => `${p.title} — ${p.priceRub} ₽`).join(", ");
        reply = `Доступные тарифы: ${plans}. После регистрации выдаётся 2 часа бесплатного теста. Заявку можно оформить в разделе «Тарифы» или в профиле.`;
      } else if (/hwid|привяз|устройств|сброс|пк/.test(q)) {
        reply = "HWID привязывается автоматически при первом входе в лаунчер. Если сменили ПК или комплектующие, сбросить привязку может администратор в админ-панели.";
      } else if (/лаунчер|войти|вход|ключ|nxn|логин|парол/.test(q)) {
        reply = "Войти в NexsonLauncher можно тремя способами: 1) кнопкой «Войти через сайт (1 клик)», 2) по логину/почте и паролю, 3) по персональному ключу NXN-XXXX-XXXX-XXXX из профиля на сайте.";
      } else if (/cloud|облак|конфиг|друг|друзь|party|групп/.test(q)) {
        reply = "Облачные конфиги синхронизируются между сайтом, лаунчером и клиентом по одному UID. В игре доступны команды /nexsoncloud friends, requests, party и config.";
      } else if (/neura|неур|ротац|киллаур|aura/.test(q)) {
        reply = "Neura — персональная нейросеть (Residual GRU), которая учится на ваших поворотах и действиях в бою. Настройки и обучение открываются в ClickGUI → Neura Studio.";
      } else if (/скрипт|script|js|api|render2d/.test(q)) {
        reply = "Скрипты кладутся в папку scripts (точка входа main.js).\n\nПример HUD-скрипта:\n```js\nevents.on('render2d', function() {\n  render.text('FPS: ' + client.fps(), 8, 64, 0xffffffff, 7);\n});\n```";
      } else if (/бета|beta|обновлен/.test(q)) {
        reply = "В лаунчере есть каналы Stable и Beta. Актуальная версия клиента: " + (store.state.releases.client_stable?.version || store.state.releases.client_beta?.version || "1.21.11") + ". Историю релизов можно посмотреть во вкладке «Обновления».";
      } else {
        reply = "Я помогу с Nexson Client (1.21.11 Fabric): напишите, например, «Зелёный FPS справа» для создания HUD-виджета, или спросите про тарифы, вход по ключу NXN, HWID, Neura, Cloud или JS-скрипты.";
      }
      return sendJson(res, 200, { ok: true, text: reply, mode: "instant" });
    }

    const avatarMatch = pathname.match(/^\/api\/avatar\/(\d+)$/);
    if (method === "GET" && avatarMatch) {
      const uid = Number(avatarMatch[1]);
      const user = store.state.users.find((u) => u.uid === uid);
      if (!user || !user.avatarUrl || !user.avatarUrl.startsWith("data:image/")) {
        res.writeHead(404);
        return res.end("Not found");
      }
      const match = user.avatarUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (!match) {
        res.writeHead(404);
        return res.end("Invalid avatar");
      }
      const buf = Buffer.from(match[2], "base64");
      res.writeHead(200, {
        "Content-Type": match[1],
        "Content-Length": buf.length,
        "Cache-Control": "public, max-age=300",
      });
      return res.end(buf);
    }

    // ───────────────────────── WEB AUTH (ACCOUNT-BASED) ─────────────────────────
    if (method === "POST" && pathname === "/api/web/register") {
      const body = await readJsonBody(req);
      const username = String(body.username || "").trim();
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");

      if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
        return sendJson(res, 400, { ok: false, message: "Логин: от 3 до 20 символов (латиница, цифры, _)" });
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return sendJson(res, 400, { ok: false, message: "Укажите корректную почту" });
      }
      if (password.length < 6) {
        return sendJson(res, 400, { ok: false, message: "Пароль должен быть не короче 6 символов" });
      }
      if (store.findUserByLogin(username)) {
        return sendJson(res, 409, { ok: false, message: "Этот логин уже занят" });
      }
      if (store.findUserByLogin(email)) {
        return sendJson(res, 409, { ok: false, message: "Эта почта уже зарегистрирована" });
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const trialExpiresIso = new Date(nowMs + 2 * 3600 * 1000).toISOString(); // 2h trial from registration

      const user = {
        id: crypto.randomUUID(),
        uid: store.state.nextUid++,
        username,
        email,
        passwordHash: hashPassword(password),
        avatarUrl: "",
        role: "user",
        subscription: {
          plan: "none",
          lifetime: false,
          expiresAt: null,
          beta: false,
          updatedAt: nowIso,
        },
        trial: {
          used: true,
          startedAt: nowIso,
          expiresAt: trialExpiresIso,
        },
        hwid: null,
        hwidBoundAt: null,
        banned: false,
        banReason: "",
        cloudPrivacy: { showOnline: true, showServer: true, showMode: true },
        createdAt: nowIso,
      };
      store.ensurePersonalKey(user, false);
      store.state.users.push(user);
      store.logEvent("register", `Новый аккаунт UID ${user.uid} (${username}) — выдан пробный период 2 ч`, {
        uid: user.uid,
      });
      await store.save();

      const token = signToken({ kind: "web", sub: user.id, uid: user.uid }, SESSION_SECRET, DEVICE_TTL);
      return sendJson(
        res,
        201,
        { ok: true, user: store.serializeUser(user, false) },
        { "Set-Cookie": makeCookie("nxn_web", token, DEVICE_TTL) }
      );
    }

    if (method === "POST" && pathname === "/api/web/login") {
      const body = await readJsonBody(req);
      const login = String(body.login || "").trim();
      const password = String(body.password || "");
      if (rateLimited(req, "weblogin")) {
        return sendJson(res, 429, { ok: false, message: "Слишком много попыток входа. Подождите 10 минут." });
      }
      const user = store.findUserByLogin(login);
      if (!user || !verifyPassword(password, user.passwordHash)) {
        return sendJson(res, 401, { ok: false, message: "Неверный логин/почта или пароль" });
      }
      const token = signToken({ kind: "web", sub: user.id, uid: user.uid }, SESSION_SECRET, DEVICE_TTL);
      return sendJson(
        res,
        200,
        { ok: true, user: store.serializeUser(user) },
        { "Set-Cookie": makeCookie("nxn_web", token, DEVICE_TTL) }
      );
    }

    if (method === "POST" && pathname === "/api/web/logout") {
      return sendJson(
        res,
        200,
        { ok: true },
        { "Set-Cookie": [makeCookie("nxn_web", "", 0), makeCookie("nxn_admin", "", 0)] }
      );
    }

    if (method === "GET" && pathname === "/api/web/me") {
      const user = getWebUser(req);
      if (!user) {
        return sendJson(res, 200, { ok: true, authenticated: false, isAdmin: isAdminAuthorized(req), user: null });
      }
      const myPurchases = store.state.purchases.filter((p) => p.userId === user.id);
      const myTickets = store.state.tickets.filter((t) => t.userId === user.id);
      const isAdminKey = isAdminAuthorized(req);
      const canModerateTickets = isAdminKey || ["owner", "admin", "support"].includes(user.role);
      const canAccessAdmin = isAdminKey || user.role === "owner" || user.role === "admin";
      return sendJson(res, 200, {
        ok: true,
        authenticated: true,
        isAdmin: isAdminKey,
        canAccessAdmin,
        canModerateTickets,
        user: store.serializeUser(user),
        privacy: user.cloudPrivacy,
        configs: (store.state.cloudConfigs || []).filter(c=>c.owner_uid===user.uid).map(({name,shared})=>({name,shared})),
        friends: (store.state.cloudFriends || []).filter(f=>f.owner_uid===user.uid).map(f=>store.findUserByUid(f.uid)?.username).filter(Boolean),
        purchases: myPurchases,
        tickets: myTickets,
        staffTickets: canModerateTickets ? store.state.tickets : [],
      });
    }

    // ───────────────────────── PROFILE ACTIONS ─────────────────────────
    if (method === "POST" && pathname === "/api/profile/redeem") {
      const user = getWebUser(req);
      if (!user) return sendJson(res, 401, { ok: false, message: "Войдите в аккаунт" });
      if (user.banned) return sendJson(res, 403, { ok: false, message: "Аккаунт заблокирован" });

      const body = await readJsonBody(req);
      const code = String(body.key || "").trim().toUpperCase();
      const keyObj = store.state.keys.find((k) => k.code === code);
      if (!keyObj) {
        return sendJson(res, 404, { ok: false, message: "Ключ не найден" });
      }
      if (keyObj.usedByUid) {
        return sendJson(res, 409, { ok: false, message: "Этот ключ уже активирован" });
      }

      store.applySubscriptionToUser(user, {
        plan: keyObj.plan,
        days: keyObj.days,
        lifetime: keyObj.lifetime,
        beta: keyObj.beta,
      });
      keyObj.usedByUid = user.uid;
      keyObj.usedByUsername = user.username;
      keyObj.usedAt = new Date().toISOString();

      store.logEvent("key_redeem", `UID ${user.uid} (${user.username}) активировал ключ ${code} на аккаунт`, {
        uid: user.uid,
        code,
        plan: keyObj.plan,
      });
      await store.save();

      return sendJson(res, 200, {
        ok: true,
        message: `Подписка ${getPlanLabel(keyObj.plan)} успешно начислена на ваш аккаунт!`,
        user: store.serializeUser(user),
      });
    }

    if (method === "POST" && pathname === "/api/profile/avatar") {
      const user = getWebUser(req);
      if (!user) return sendJson(res, 401, { ok: false, message: "Войдите в аккаунт" });
      const body = await readJsonBody(req, 1_500_000);
      const dataUrl = String(body.dataUrl || "");
      if (dataUrl && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) {
        return sendJson(res, 400, { ok: false, message: "Поддерживаются только PNG, JPG или WEBP" });
      }
      user.avatarUrl = dataUrl;
      await store.save();
      return sendJson(res, 200, { ok: true, user: store.serializeUser(user) });
    }

    if (method === "POST" && pathname === "/api/cloud/privacy") {
      const user = getWebUser(req);
      if (!user) return sendJson(res, 401, { ok: false, message: "Войдите в аккаунт" });
      const body = await readJsonBody(req);
      user.cloudPrivacy = {
        showOnline: Boolean(body.showOnline),
        showServer: Boolean(body.showServer),
        showMode: Boolean(body.showMode),
      };
      await store.save();
      return sendJson(res, 200, { ok: true, cloudPrivacy: user.cloudPrivacy });
    }

    // ───────────────────────── CLOUD CONFIGS & FRIENDS (/v1/*) ─────────────────────────
    if (method === "POST" && pathname === "/v1/session") {
      const body = await readJsonBody(req);
      const session = getLauncherSession(req, body.sessionToken);
      if (!session) {
        return sendJson(res, 401, { ok: false, code: "UNAUTHORIZED", message: "Сессия недействительна или истекла" });
      }
      const reqHwid = normalizeHwid(body.hwid);
      if (session.user.hwid && reqHwid && session.user.hwid !== reqHwid) {
        return sendJson(res, 403, { ok: false, code: "HWID_MISMATCH", message: "Устройство не совпадает с привязанным HWID" });
      }
      const access = store.resolveAccess(session.user);
      if (!access.active) {
        return sendJson(res, 403, { ok: false, code: "SUBSCRIPTION_EXPIRED", message: "Подписка не активна" });
      }
      const cloudToken = signToken(
        { kind: "cloud", sub: session.user.id, uid: session.user.uid },
        SESSION_SECRET,
        3600
      );
      return sendJson(res, 200, {
        ok: true,
        token: cloudToken,
        uid: session.user.uid,
        nickname: session.user.username,
        expires_in: 3600,
      });
    }

    if (method === "GET" && pathname === "/v1/configs") {
      const cs = getCloudSession(req);
      if (!cs) return sendJson(res, 401, { ok: false, code: "UNAUTHORIZED", message: "Сессия недействительна или истекла" });
      if (!Array.isArray(store.state.cloudConfigs)) store.state.cloudConfigs = [];
      const toMeta = (c) => ({
        id: c.id,
        name: c.name,
        shared: Boolean(c.shared),
        owner_uid: c.owner_uid,
        nickname: c.nickname,
        updated_at: c.updated_at,
      });
      const mine = store.state.cloudConfigs.filter((c) => c.owner_uid === cs.user.uid).map(toMeta);
      const available = store.state.cloudConfigs
        .filter((c) => c.shared && friends(store.state, cs.user.uid, c.owner_uid))
        .map(toMeta);
      return sendJson(res, 200, { ok: true, mine, available });
    }

    if (method === "POST" && pathname === "/v1/configs") {
      const cs = getCloudSession(req);
      if (!cs) return sendJson(res, 401, { ok: false, code: "UNAUTHORIZED", message: "Сессия недействительна или истекла" });
      const body = await readJsonBody(req, 2 * 1024 * 1024);
      const name = String(body.name || "").trim().slice(0, 64);
      if (!name) return sendJson(res, 400, { ok: false, message: "Укажите название конфига" });
      if (!body.config || typeof body.config !== "object") {
        return sendJson(res, 400, { ok: false, message: "Некорректные данные конфига" });
      }
      if (!Array.isArray(store.state.cloudConfigs)) store.state.cloudConfigs = [];
      const now = new Date().toISOString();
      const existing = store.state.cloudConfigs.find(
        (c) => c.owner_uid === cs.user.uid && c.name.toLowerCase() === name.toLowerCase()
      );
      if (existing) {
        existing.shared = Boolean(body.shared);
        existing.config = body.config;
        existing.nickname = cs.user.username;
        existing.updated_at = now;
        await store.save();
        return sendJson(res, 200, { ok: true, id: existing.id, name: existing.name });
      }
      const entry = {
        id: crypto.randomUUID(),
        name,
        shared: Boolean(body.shared),
        owner_uid: cs.user.uid,
        nickname: cs.user.username,
        updated_at: now,
        config: body.config,
      };
      store.state.cloudConfigs.unshift(entry);
      await store.save();
      return sendJson(res, 200, { ok: true, id: entry.id, name: entry.name });
    }

    const cloudCfgMatch = pathname.match(/^\/v1\/configs\/([^/]+)$/);
    if (cloudCfgMatch) {
      const cs = getCloudSession(req);
      if (!cs) return sendJson(res, 401, { ok: false, code: "UNAUTHORIZED", message: "Сессия недействительна или истекла" });
      if (!Array.isArray(store.state.cloudConfigs)) store.state.cloudConfigs = [];
      const idx = store.state.cloudConfigs.findIndex((c) => c.id === cloudCfgMatch[1]);
      if (idx === -1) return sendJson(res, 404, { ok: false, message: "Конфиг не найден" });
      const cfg = store.state.cloudConfigs[idx];
      if (method === "GET") {
        if (cfg.owner_uid !== cs.user.uid && !(cfg.shared && friends(store.state, cs.user.uid, cfg.owner_uid))) {
          return sendJson(res, 403, { ok: false, message: "Нет доступа к этому конфигу" });
        }
        return sendJson(res, 200, { ok: true, ...cfg });
      }
      if (method === "DELETE") {
        if (cfg.owner_uid !== cs.user.uid) {
          return sendJson(res, 403, { ok: false, message: "Удалить можно только свой конфиг" });
        }
        store.state.cloudConfigs.splice(idx, 1);
        await store.save();
        return sendJson(res, 200, { ok: true });
      }
    }

    if (method === "GET" && (pathname === "/api/resourcepacks" || pathname === "/v1/resourcepacks")) {
      const items = [
        {
          id: "white-black-pvp-pack-fps-boost",
          title: "White & Black PVP Pack + FPS Boost",
          style: "Чёрно-белый",
          tag: "FunTime / FPS",
          description: "Чёрно-белый PvP-пак с низким огнём, короткими мечами и бустом FPS.",
          filename: "White-Black-PVP-FPS-Boost.zip",
          size: 12183,
          downloads: 981,
          icon: "https://cdn.modrinth.com/data/pzySWW2l/f61c5c46d6cb30612b6ed5ced2567a9e8924b02c_96.webp",
          url: "https://cdn.modrinth.com/data/pzySWW2l/versions/VnsD64cH/White%20%26%20Black%20PVP%20Pack%20%2B%20FPS%20BOOST.zip",
        },
        {
          id: "jekoo0-blackwhite-pvp-pack",
          title: "Jekoo0 Black/White PvP Pack",
          style: "Чёрно-белый",
          tag: "FunTime / Дуэли",
          description: "Контрастный чёрно-белый PvP-пак 1.21 с чистым небом, мечами и броней.",
          filename: "Jekoo0-BlackWhite-PvP-1.21.zip",
          size: 738956,
          downloads: 753,
          icon: "https://cdn.modrinth.com/data/7oqhtoV7/ca9409a8fcab8bf7be4d4ded2be16c1f099e8d61_96.webp",
          url: "https://cdn.modrinth.com/data/7oqhtoV7/versions/cXRlZLz9/Jekoo0-pvp-pack-pfp-1.21-to-26.2.zip",
        },
        {
          id: "mercurys-monochrome-pvp-pack",
          title: "Mercury's Monochrome PvP Pack",
          style: "Чёрно-белый",
          tag: "Монохром",
          description: "Минималистичный монохромный стиль для дуэлей и грифа без лишнего шума.",
          filename: "Mercurys-Monochrome-PvP.zip",
          size: 260203,
          downloads: 125,
          icon: "https://cdn.modrinth.com/data/eXXZk9jw/9ea9522971c074554030b4cabd2f8c5137aeaea6.png",
          url: "https://cdn.modrinth.com/data/eXXZk9jw/versions/5OrLh3wa/Mercury%27s%20Monochrome%20Pack.zip",
        },
        {
          id: "graypack-by-primeabz",
          title: "GrayScale PvP Pack by primeabz",
          style: "Чёрно-белый",
          tag: "Серый / 16x",
          description: "Стильный серо-белый PvP-пак с чёткими контурами руд и зелий.",
          filename: "GrayScale-by-primeabz.zip",
          size: 1415985,
          downloads: 1416,
          icon: "https://cdn.modrinth.com/data/DvaB2kgs/c9136e63d2a6edfd18643199b932fcc42cab33b8_96.webp",
          url: "https://cdn.modrinth.com/data/DvaB2kgs/versions/KZR9fjCz/GrayScale%20by%20primeabz.zip",
        },
        {
          id: "zipp-cpvp",
          title: "Zipp CPVP Pack",
          style: "FunTime",
          tag: "Топ FunTime / Crystal",
          description: "Самый популярный Crystal & Anchor PvP-пак (138K+ загрузок): низкий щит, чистый тотем и кристаллы.",
          filename: "Zipp-CPVP-Pack.zip",
          size: 5863785,
          downloads: 138316,
          icon: "https://cdn.modrinth.com/data/HM3gCN4y/e2d912d4479f9854cb4da49bf067463412b02b19.png",
          url: "https://cdn.modrinth.com/data/HM3gCN4y/versions/jBs89RGa/%C2%A78%C2%A7%20Zipp%20CPVP%20Pack.zip",
        },
        {
          id: "clean-pvp-pack",
          title: "Clean PvP 16x",
          style: "Тёмный PvP",
          tag: "Топ 16x / Мечи",
          description: "Чистый PvP-пак 16x (26K+ загрузок) с короткими мечами, прозрачным GUI и низким огнём.",
          filename: "Clean-PvP-16x.zip",
          size: 343559,
          downloads: 26622,
          icon: "https://cdn.modrinth.com/data/aRYeNvAG/5e5cb6df196d4753f519edf4002a09e06b79ef7a_96.webp",
          url: "https://cdn.modrinth.com/data/aRYeNvAG/versions/yAnb4KYW/Clean-PvP-16x-Minecraft-26.3.zip",
        },
        {
          id: "void-crystal",
          title: "Void-Crystal 16x",
          style: "Тёмный PvP",
          tag: "Фиолетовый / Dark",
          description: "Тёмно-фиолетовый PvP-пак 16x (21K+ загрузок) в стиле Nexson с кастомным небом.",
          filename: "Void-Crystal-16x.zip",
          size: 981428,
          downloads: 21685,
          icon: "https://cdn.modrinth.com/data/nZOFBxoj/4c946abf06214ed6058e6c9a4bbe563200453d06_96.webp",
          url: "https://cdn.modrinth.com/data/nZOFBxoj/versions/dGXLSpnb/Void-Crystal-16x-Java-26.3.zip",
        },
        {
          id: "senpaispider-2-million-resource-pack",
          title: "SenpaiSpider 2M PvP Pack",
          style: "FunTime",
          tag: "Популярный / 42K+",
          description: "Популярный PvP-пак для FunTime/дуэлей: компактный меч, яркие частицы критов и быстрый отклик.",
          filename: "SenpaiSpider-2M-PvP.zip",
          size: 3777926,
          downloads: 42271,
          icon: "https://cdn.modrinth.com/data/O61kdjZb/795c450e14f736c4509ba459b0a443dd76a8d29f.jpeg",
          url: "https://cdn.modrinth.com/data/O61kdjZb/versions/E3uNi0ze/SenpaiSpider2M-BY-RAY%28Non-Animated%29.zip",
        },
        {
          id: "marlowww-plus",
          title: "Marlowww+ (1.21.11 PvP)",
          style: "FunTime",
          tag: "Топ 1.21.11 / 507K+",
          description: "Официальный PvP-пак 1.21.11 в стиле Marlowww: чистые тотемы, кристаллы и низкий щит.",
          filename: "Marlowww-Plus-1.21.11.zip",
          size: 1903620,
          downloads: 507275,
          icon: "https://cdn.modrinth.com/data/roQwWt6y/978799a7a4abe00c82a831569dc7aab9af22f9e7.png",
          url: "https://cdn.modrinth.com/data/roQwWt6y/versions/F5ruBnE0/Vanilla%2B%201.21.11.zip",
        },
        {
          id: "spunky-pvp-texture-pack",
          title: "Spunky PvP 64x",
          style: "Тёмный PvP",
          tag: "Хит 2.3M+ / 64x",
          description: "Один из самых популярных PvP-паков (2.3M+ загрузок): детальные 64x мечи и броня.",
          filename: "Spunky-PvP-64x.zip",
          size: 440465,
          downloads: 2308064,
          icon: "https://cdn.modrinth.com/data/I1HDemew/6c6f9cd115b65efd455b0cb03257ce987a7238f5_96.webp",
          url: "https://cdn.modrinth.com/data/I1HDemew/versions/eyVoEp0r/Spunky%20Pack%2064X%282%29.zip",
        },
        {
          id: "pvp-smp-deluxe",
          title: "PVP SMP Deluxe V2.3",
          style: "FunTime",
          tag: "Новый / 509K+",
          description: "Пак для анархии и SMP (509K+): короткие мечи, чёткая броня и чистый интерфейс.",
          filename: "PVP-SMP-Deluxe-V2.3.zip",
          size: 885426,
          downloads: 509555,
          icon: "https://cdn.modrinth.com/data/8Ze79jCE/15f72456a6b199f8dca30b2bbd3edc1387765515_96.webp",
          url: "https://cdn.modrinth.com/data/8Ze79jCE/versions/GmeTZooZ/PVP%20SMP%20Deluxe%20V2.3.zip",
        },
        {
          id: "crystal-vanilla-tweaks",
          title: "Crystal Vanilla Tweaks",
          style: "FunTime",
          tag: "Crystal / 499K+",
          description: "Оптимизированный ванильный Crystal PvP-пак с низким огнём и чистым небом.",
          filename: "Crystal-Vanilla-Tweaks.zip",
          size: 990438,
          downloads: 499408,
          icon: "https://cdn.modrinth.com/data/sn2HxtR3/9dd8934e4648c893fe8aa88b39fb16d760df34fd_96.webp",
          url: "https://cdn.modrinth.com/data/sn2HxtR3/versions/8QBpHAxy/Crystal%20Vanilla%20Tweaks%2026.3%201.3.zip",
        },
        {
          id: "pvp",
          title: "Scroutopia PvP v2.3",
          style: "Тёмный PvP",
          tag: "Топ 497K+ / Дуэли",
          description: "Контрастный PvP-пак с тёмным GUI и яркими частицами критов.",
          filename: "Scroutopia-v2.3.zip",
          size: 383939,
          downloads: 497622,
          icon: "https://cdn.modrinth.com/data/Dah9yFTO/b19f4dc3e68ee826bdaaa5dd667fecc9ba3b6e73_96.webp",
          url: "https://cdn.modrinth.com/data/Dah9yFTO/versions/MltL3kKU/Scroutopia%20v2.3.zip",
        },
        {
          id: "short-pvp-swords",
          title: "PvP Short Swords",
          style: "Тёмный PvP",
          tag: "FPS / 916K+",
          description: "Короткие мечи для лучшего обзора в бою — сочетается с любым паком.",
          filename: "PvP-Short-Swords.zip",
          size: 4765,
          downloads: 916784,
          icon: "https://cdn.modrinth.com/data/BpaObV8j/d9d9cbbc91ee857af2aad5b11803c9a94975160d.png",
          url: "https://cdn.modrinth.com/data/BpaObV8j/versions/2OVvYAK5/shorterswords.zip",
        },
        {
          id: "no-explosion-particles",
          title: "No Explosion Particles",
          style: "FunTime",
          tag: "FPS / Crystal",
          description: "Убирает дым и вспышки от кристаллов и якорей — 0 просадок FPS в CPVP.",
          filename: "No-Explosion-Particles.zip",
          size: 1499538,
          downloads: 439660,
          icon: "https://cdn.modrinth.com/data/VYrNveoF/c90fcbfb72ffc1619552ffcf7a2a707de1c033a8_96.webp",
          url: "https://cdn.modrinth.com/data/VYrNveoF/versions/QXgFTvtm/No%20Explosion%20Particles.zip",
        },
        {
          id: "low-shield-pvp",
          title: "Low Shield PvP",
          style: "Тёмный PvP",
          tag: "Обзор / 418K+",
          description: "Опускает щит ниже экрана, чтобы не закрывал цель в PvP.",
          filename: "Low-Shield-PvP.zip",
          size: 80258,
          downloads: 418955,
          icon: "https://cdn.modrinth.com/data/ymGTGCFA/62837484dcf4aa58907f1cb992277f1bcc4ef3a3_96.webp",
          url: "https://cdn.modrinth.com/data/ymGTGCFA/versions/pMIDpdQx/Low%20Shield%20PvP.zip",
        },
        {
          id: "rainbow-tals-funtime",
          title: "FunTime Colored Talismans",
          style: "FunTime",
          tag: "FunTime / Талисманы",
          description: "Цветные и легко читаемые талисманы специально для FunTime PvP (17K+).",
          filename: "FunTime-Colored-Talismans.zip",
          size: 1320242,
          downloads: 16980,
          icon: "https://cdn.modrinth.com/data/Td5lRda0/372679c4674fea1a661fa3a538d3981208a1ac00_96.webp",
          url: "https://cdn.modrinth.com/data/Td5lRda0/versions/lUf8ZITm/FCT%201.0.zip",
        },
        {
          id: "indicationtotems",
          title: "Indication on Totems (FunTime)",
          style: "FunTime",
          tag: "FunTime / Тотемы",
          description: "Индикация на тотемах и чарках для быстрого PvP на FunTime.",
          filename: "FunTime-Totem-Indications.zip",
          size: 13092,
          downloads: 2796,
          icon: "https://cdn.modrinth.com/data/hYUddDa8/565f80870088ddfccf6b689e10c7a9b455ae0301.png",
          url: "https://cdn.modrinth.com/data/hYUddDa8/versions/1rvM6PAJ/%21%20INDICATIONS%20NEW%20BY%20FERBERTUA.zip",
        },
        {
          id: "fluger-death-sound-funtime",
          title: "Fluger Death Sound (FunTime)",
          style: "FunTime",
          tag: "FunTime / Звуки",
          description: "Популярный пак звуков убийства и тотемов для FunTime.",
          filename: "Fluger-Death-Sound-FunTime.zip",
          size: 85140,
          downloads: 1610,
          icon: "https://cdn.modrinth.com/data/zg79xpiM/7f56d283475b090be8b69237b999bb0b12386e72_96.webp",
          url: "https://cdn.modrinth.com/data/zg79xpiM/versions/fSWS9v6m/Fluger_Pack.zip",
        },
        {
          id: "depressed-crystal-pvp",
          title: "Depressed Crystal PvP (1.21.11)",
          style: "Тёмный PvP",
          tag: "1.21.11 / Dark 45K+",
          description: "Мрачный чёрно-тёмный Crystal PvP-пак под 1.21.11 (45K+ загрузок).",
          filename: "depressed-1.21.11.zip",
          size: 26546485,
          downloads: 45657,
          icon: "https://cdn.modrinth.com/data/Bz8nF7lu/2234340db8522a8be15a4494e5eb208afc527eb1_96.webp",
          url: "https://cdn.modrinth.com/data/Bz8nF7lu/versions/Uq76geAc/depressed%201.21.11.zip",
        },
        {
          id: "indian-ocean",
          title: "Indian Ocean PvP (1.21.11)",
          style: "FunTime",
          tag: "1.21.11 / 16K+",
          description: "Актуальный PvP-пак для 1.21.11 с короткими мечами и чистым небом.",
          filename: "indian-ocean-1.21.11.zip",
          size: 13987460,
          downloads: 16059,
          icon: "https://cdn.modrinth.com/data/Mbx1hUdL/e93d2e61d88919463de7df12323def9eca938bee_96.webp",
          url: "https://cdn.modrinth.com/data/Mbx1hUdL/versions/OhDUX4mp/indian%20ocean%201.21.11.zip",
        },
        {
          id: "azuryx-pvp",
          title: "AZURYX 16x Neon PvP",
          style: "Тёмный PvP",
          tag: "Neon 16x / 34K+",
          description: "Неоновый 16x PvP-пак с бустом FPS и чёткой броней.",
          filename: "AZURYX-PvP-16x.zip",
          size: 930956,
          downloads: 33993,
          icon: "https://cdn.modrinth.com/data/nwRvUms3/c6e7004c508d224675c5bc6593ba844127531f23_96.webp",
          url: "https://cdn.modrinth.com/data/nwRvUms3/versions/1i0wsQRP/%21%20AZURYX%20PvP%20%5BNeon%2016x%5D%201.21.1.zip",
        },
        {
          id: "yessnepiespiders-pvp-pack",
          title: "YesSnepieSpider 3D Crystal PvP",
          style: "FunTime",
          tag: "3D Crystal / 29K+",
          description: "3D-кристаллы и компактные мечи для грифа и анархии.",
          filename: "YesSnepieSpider-3D-Crystal-16x.zip",
          size: 734938,
          downloads: 29405,
          icon: "https://cdn.modrinth.com/data/DVDssj2C/2cecbbe943ae13ecfedcb962094d1f7626bd6ff7_96.webp",
          url: "https://cdn.modrinth.com/data/DVDssj2C/versions/VAaKUzQr/Vanilla%203d%20crystal%20pvp-16x.zip",
        },
        {
          id: "bow16x",
          title: "bow 16x (Black/Gray 1.21)",
          style: "Чёрно-белый",
          tag: "Чёрно-серый / 44K+",
          description: "Популярный серо-чёрный пак 16x с индикатором натяжения лука.",
          filename: "bow-16x-1.21.zip",
          size: 156905,
          downloads: 44758,
          icon: "https://cdn.modrinth.com/data/BGE2bsxM/3ff1a76ae90ec4564ca7584fba5dbf5c204865cb_96.webp",
          url: "https://cdn.modrinth.com/data/BGE2bsxM/versions/DLkyKIYb/%C2%A78b%C2%A77o%C2%A78w%20%C2%A78%5B%C2%A7716x%C2%A78%5D%20%C2%A771.21.zip",
        },
        {
          id: "great-bedwars-16x",
          title: "Great Bedwars 16x",
          style: "Тёмный PvP",
          tag: "16x / Дуэли 15K+",
          description: "Плавный 16x пак с короткими мечами и чистым прицелом.",
          filename: "Great-Bedwars-16x.zip",
          size: 8837625,
          downloads: 14908,
          icon: "https://cdn.modrinth.com/data/DCxvLAjQ/b40ce502040b719101de123d279b9b0a7218c124_96.webp",
          url: "https://cdn.modrinth.com/data/DCxvLAjQ/versions/dgvj5nTN/%21%20%20%20%C2%A7lGreat%20Bedwars%2016x.zip",
        },
        {
          id: "blue-dreams",
          title: "Blue Dreams [16x]",
          style: "Тёмный PvP",
          tag: "Синий / 14K+",
          description: "Стильный синий PvP-пак с красивым ночным небом.",
          filename: "Blue-Dreams-16x.zip",
          size: 1306097,
          downloads: 14623,
          icon: "https://cdn.modrinth.com/data/wVbFsGEG/76e60a59f73d69c0eb8e7531e5e5e7dec2c7d1a7.png",
          url: "https://cdn.modrinth.com/data/wVbFsGEG/versions/wChXtaxZ/%C2%A7b%C2%A7lBlue%20Dreams%20%5B16x%5D.zip",
        },
        {
          id: "blue-cpvp-pack",
          title: "Blue CPVP Pack 16x",
          style: "FunTime",
          tag: "Crystal 16x / 4K+",
          description: "Кристалл PvP-пак с компактным тотемом, мечами и низким огнём.",
          filename: "Blue-Cpvp-16x.zip",
          size: 1275122,
          downloads: 3960,
          icon: "https://cdn.modrinth.com/data/LaZFX3nK/21d868fcea5f798738121604ef146efa440e6f93_96.webp",
          url: "https://cdn.modrinth.com/data/LaZFX3nK/versions/nPe1K8yh/Blue%20Cpvp-16x.zip",
        },
      ];
      return sendJson(res, 200, { ok: true, items });
    }

    if (pathname.startsWith("/api/community/") || pathname.startsWith("/v1/community/")) {
      const launcher = pathname.startsWith("/v1/");
      const launcherAllowed = /\/community\/(inbox|ack|posts|post\/[^/]+|publish|remove)$/.test(pathname);
      const user = launcher ? getLauncherSession(req)?.user : getWebUser(req);
      if (!user || user.banned || (launcher && !launcherAllowed) || (launcher && !store.resolveAccess(user).active))
        return sendJson(res,401,{ok:false,message:"Требуется вход в аккаунт"});
      if (method==="POST" && !launcher) {
        if (!req.headers["content-type"]?.startsWith("application/json") ||
            (req.headers.origin && new URL(req.headers.origin).host!==req.headers.host))
          return sendJson(res,403,{ok:false,message:"Откройте портал напрямую"});
        if (rateLimited(req,"community-"+user.uid,40,60000))
          return sendJson(res,429,{ok:false,message:"Подождите минуту"});
      }
      const body=method==="GET" ? {} : await readJsonBody(req,1500000);
      return await community(store,user,method,url,body||{},(status,data)=>sendJson(res,status,data));
    }

    if (pathname.startsWith("/v1/")) {
      const cs = getCloudSession(req);
      if (!cs) return sendJson(res,401,{ok:false,message:"Войдите в лаунчер"});
      const body = method === "GET" ? {} : await readJsonBody(req, 16384);
      return social(store, cs.user, method, url, body || {}, (status,data)=>sendJson(res,status,data));
    }

    if (method === "POST" && pathname === "/api/purchases") {
      const user = getWebUser(req);
      if (!user) return sendJson(res, 401, { ok: false, message: "Войдите в аккаунт для оформления заявки" });
      const body = await readJsonBody(req);
      const planId = String(body.planId || "");
      const includeBeta = Boolean(body.includeBeta);
      const betaOnly = Boolean(body.betaOnly);
      const contact = String(body.contact || "").trim().slice(0, 80);

      let amountRub = 0;
      let label = "";
      const betaPrice = store.state.settings.betaPriceRub;

      if (betaOnly) {
        if (!betaPrice || betaPrice <= 0) {
          return sendJson(res, 400, { ok: false, message: "Покупка Beta пока не открыта администратором" });
        }
        amountRub = betaPrice;
        label = "Доступ Beta";
      } else {
        const plan = store.state.settings.plans.find((p) => p.id === planId);
        if (!plan) return sendJson(res, 400, { ok: false, message: "Некорректный тариф" });
        amountRub = plan.priceRub;
        label = `Подписка ${plan.title}`;
        if (includeBeta) {
          if (!betaPrice || betaPrice <= 0) {
            return sendJson(res, 400, { ok: false, message: "Опция Beta пока недоступна" });
          }
          amountRub += betaPrice;
          label += " + Beta";
        }
      }

      const purchase = {
        id: crypto.randomUUID().slice(0, 8).toUpperCase(),
        userId: user.id,
        uid: user.uid,
        username: user.username,
        planId: betaOnly ? "beta_only" : planId,
        includeBeta: includeBeta || betaOnly,
        betaOnly,
        label,
        amountRub,
        contact,
        status: "pending", // pending | approved | rejected
        createdAt: new Date().toISOString(),
        resolvedAt: null,
      };
      store.state.purchases.unshift(purchase);
      store.logEvent("purchase_new", `Новая заявка #${purchase.id} от UID ${user.uid}: ${label} (${amountRub} ₽)`, {
        uid: user.uid,
        purchaseId: purchase.id,
      });
      await store.save();
      return sendJson(res, 201, { ok: true, purchase });
    }

    // ───────────────────────── SUPPORT TICKETS ─────────────────────────
    if (method === "GET" && pathname === "/api/tickets") {
      const user = getWebUser(req);
      const admin = isAdminAuthorized(req);
      if (!user && !admin) return sendJson(res, 401, { ok: false, message: "Требуется авторизация" });
      const canSeeAll = admin || ["owner", "admin", "support"].includes(user?.role);
      const list = canSeeAll
        ? store.state.tickets
        : store.state.tickets.filter((t) => t.userId === user.id);
      return sendJson(res, 200, { ok: true, tickets: list, canModerate: canSeeAll });
    }

    if (method === "POST" && pathname === "/api/tickets") {
      const user = getWebUser(req);
      if (!user) return sendJson(res, 401, { ok: false, message: "Войдите в аккаунт" });
      const body = await readJsonBody(req);
      const subject = String(body.subject || "").trim().slice(0, 100);
      const text = String(body.text || "").trim().slice(0, 2000);
      const category = body.category === "appeal" ? "appeal" : body.category === "idea" ? "idea" : "support";
      if (subject.length < 3 || text.length < 5) {
        return sendJson(res, 400, { ok: false, message: "Укажите тему и описание проблемы" });
      }
      const ticket = {
        id: crypto.randomUUID().slice(0, 8).toUpperCase(),
        userId: user.id,
        uid: user.uid,
        username: user.username,
        category,
        subject,
        status: "open", // open | closed
        messages: [
          {
            id: crypto.randomUUID(),
            authorUid: user.uid,
            authorName: user.username,
            authorRole: user.role,
            text,
            at: new Date().toISOString(),
          },
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      store.state.tickets.unshift(ticket);
      await store.save();
      return sendJson(res, 201, { ok: true, ticket });
    }

    const ticketCloseMatch = pathname.match(/^\/api\/tickets\/([^/]+)\/close$/);
    if (method === "POST" && ticketCloseMatch) {
      const user = getWebUser(req);
      const admin = isAdminAuthorized(req);
      if (!user && !admin) return sendJson(res, 401, { ok: false, message: "Требуется авторизация" });
      const ticket = store.state.tickets.find((t) => t.id === ticketCloseMatch[1]);
      if (!ticket) return sendJson(res, 404, { ok: false, message: "Тикет не найден" });
      const canModerate = admin || ["owner", "admin", "support"].includes(user?.role);
      if (!canModerate && ticket.userId !== user?.id) {
        return sendJson(res, 403, { ok: false, message: "Нет доступа к чужому тикету" });
      }
      const body = await readJsonBody(req);
      ticket.status = body.reopen ? "open" : "closed";
      ticket.updatedAt = new Date().toISOString();
      await store.save();
      return sendJson(res, 200, { ok: true, ticket });
    }

    const ticketReplyMatch = pathname.match(/^\/api\/tickets\/([^/]+)\/reply$/);
    if (method === "POST" && ticketReplyMatch) {
      const user = getWebUser(req);
      const admin = isAdminAuthorized(req);
      if (!user && !admin) return sendJson(res, 401, { ok: false, message: "Требуется авторизация" });
      const ticket = store.state.tickets.find((t) => t.id === ticketReplyMatch[1]);
      if (!ticket) return sendJson(res, 404, { ok: false, message: "Тикет не найден" });
      const canModerate = admin || ["owner", "admin", "support"].includes(user?.role);
      if (!canModerate && ticket.userId !== user?.id) {
        return sendJson(res, 403, { ok: false, message: "Нет доступа к чужому тикету" });
      }
      const body = await readJsonBody(req);
      const text = String(body.text || "").trim().slice(0, 2000);
      if (!text) return sendJson(res, 400, { ok: false, message: "Сообщение пустое" });
      ticket.messages.push({
        id: crypto.randomUUID(),
        authorUid: user ? user.uid : 1,
        authorName: user ? user.username : "Владелец",
        authorRole: admin || user?.role === "owner" ? "owner" : user?.role || "user",
        text,
        at: new Date().toISOString(),
      });
      ticket.updatedAt = new Date().toISOString();
      await store.save();
      return sendJson(res, 200, { ok: true, ticket });
    }

    const userTicketDelMatch = pathname.match(/^\/api\/tickets\/([^/]+?)(?:\/delete)?$/);
    if ((method === "DELETE" || (method === "POST" && pathname.endsWith("/delete"))) && userTicketDelMatch) {
      const user = getWebUser(req);
      const admin = isAdminAuthorized(req);
      if (!user && !admin) return sendJson(res, 401, { ok: false, message: "Требуется авторизация" });
      const idx = store.state.tickets.findIndex((t) => t.id === userTicketDelMatch[1]);
      if (idx === -1) return sendJson(res, 404, { ok: false, message: "Тикет не найден" });
      const ticket = store.state.tickets[idx];
      const canModerate = admin || ["owner", "admin", "support"].includes(user?.role);
      if (!canModerate && ticket.userId !== user?.id) {
        return sendJson(res, 403, { ok: false, message: "Нет прав на удаление чужого тикета" });
      }
      store.state.tickets.splice(idx, 1);
      store.logEvent("ticket_delete", `Удалено обращение #${ticket.id} (${ticket.subject})`, { uid: user?.uid || 1 });
      await store.save();
      return sendJson(res, 200, { ok: true });
    }

    // ───────────────────────── LAUNCHER API (LOGIN + AUTO-AUTH THROUGH SITE) ─────────────────────────
    if (method === "POST" && (pathname === "/api/launcher/login" || pathname === "/api/auth/login")) {
      const body = await readJsonBody(req);
      const login = String(body.login || "").trim();
      const password = String(body.password || "");
      const keyCode = String(body.key || "").trim().toUpperCase();
      const rawHwid = body.hwid;

      let user = null;
      if (login && rateLimited(req, "launcherlogin", 12)) {
        return sendJson(res, 429, { ok: false, code: "RATE_LIMITED", message: "Слишком много попыток входа. Подождите 10 минут." });
      }
      if (login) {
        user = store.findUserByLogin(login);
        if (!user) {
          return sendJson(res, 404, { ok: false, code: "ACCOUNT_NOT_FOUND", message: "Аккаунт не найден" });
        }
        if (!password || !verifyPassword(password, user.passwordHash)) {
          return sendJson(res, 401, { ok: false, code: "INVALID_CREDENTIALS", message: "Неверный логин или пароль" });
        }
      } else if (keyCode) {
        const personalOwner = store.findUserByPersonalKey(keyCode);
        if (personalOwner) {
          user = personalOwner;
        } else {
          // Legacy / activation key fallback: find account that redeemed this key
          const keyObj = store.state.keys.find((k) => k.code === keyCode);
          if (!keyObj) {
            return sendJson(res, 404, { ok: false, code: "KEY_NOT_FOUND", message: "Ключ не найден" });
          }
          if (!keyObj.usedByUid) {
            return sendJson(res, 403, {
              ok: false,
              code: "KEY_NOT_CLAIMED",
              message: "Сначала активируйте этот ключ в профиле на сайте",
            });
          }
          user = store.findUserByUid(keyObj.usedByUid);
        }
      } else {
        return sendJson(res, 400, { ok: false, code: "LOGIN_REQUIRED", message: "Укажите логин и пароль аккаунта" });
      }

      const check = bindHwidAndCheckTrial(user, rawHwid);
      if (!check.ok) {
        return sendJson(res, check.status, { ok: false, code: check.code, message: check.message });
      }

      const sessionToken = signToken(
        { kind: "launcher", sub: user.id, uid: user.uid, hwid: check.hwid },
        SESSION_SECRET,
        DEVICE_TTL
      );
      store.logEvent("launcher_login", `Вход в лаунчер: UID ${user.uid} (${user.username})`, {
        uid: user.uid,
        launcherVersion: body.launcherVersion || "unknown",
      });
      await store.save();
      return sendJson(res, 200, buildLauncherProfilePayload(user, sessionToken, req));
    }

    // Launcher 1-click Web Auto-Login: Step 1 — Launcher creates a device code & opens browser
    if (method === "POST" && pathname === "/api/launcher/device/start") {
      const body = await readJsonBody(req);
      const hwid = normalizeHwid(body.hwid);
      if (!hwid) {
        return sendJson(res, 400, { ok: false, code: "HWID_INVALID", message: "Некорректный HWID" });
      }
      const code = generateDeviceCode();
      const deviceSecret = crypto.randomBytes(24).toString("hex");
      const expiresAtMs = Date.now() + 10 * 60 * 1000;
      store.state.deviceCodes.push({
        code,
        deviceSecret,
        hwid,
        launcherVersion: String(body.launcherVersion || ""),
        approvedUserId: null,
        expiresAtMs,
      });
      await store.save();
      const baseUrl = getPublicBaseUrl(req);
      return sendJson(res, 200, {
        ok: true,
        code,
        deviceSecret,
        authUrl: `${baseUrl}/auth/launcher?code=${encodeURIComponent(code)}`,
        expiresIn: 600,
      });
    }

    // Launcher 1-click Web Auto-Login: Step 2 — Logged-in user approves on the website
    if (method === "POST" && pathname === "/api/launcher/device/approve") {
      const user = getWebUser(req);
      if (!user) return sendJson(res, 401, { ok: false, message: "Сначала войдите в аккаунт на сайте" });
      const body = await readJsonBody(req);
      const code = String(body.code || "").trim().toUpperCase();
      const entry = store.state.deviceCodes.find((d) => d.code === code && d.expiresAtMs > Date.now());
      if (!entry) {
        return sendJson(res, 404, { ok: false, message: "Код входа не найден или истёк. Повторите вход из лаунчера." });
      }
      const check = bindHwidAndCheckTrial(user, entry.hwid);
      if (!check.ok) {
        return sendJson(res, check.status, { ok: false, code: check.code, message: check.message });
      }
      entry.approvedUserId = user.id;
      store.logEvent("launcher_web_auth", `Подтверждён авто-вход лаунчера через сайт для UID ${user.uid} (${user.username})`, {
        uid: user.uid,
      });
      await store.save();
      return sendJson(res, 200, { ok: true, message: "Вход подтверждён! Можно вернуться в лаунчер." });
    }

    // Launcher 1-click Web Auto-Login: Step 3 — Launcher polls and receives sessionToken
    if (method === "POST" && pathname === "/api/launcher/device/poll") {
      const body = await readJsonBody(req);
      const code = String(body.code || "").trim().toUpperCase();
      const deviceSecret = String(body.deviceSecret || "");
      const idx = store.state.deviceCodes.findIndex(
        (d) => d.code === code && d.deviceSecret === deviceSecret && d.expiresAtMs > Date.now()
      );
      if (idx === -1) {
        return sendJson(res, 404, { ok: false, code: "DEVICE_CODE_EXPIRED", message: "Код истёк" });
      }
      const entry = store.state.deviceCodes[idx];
      if (!entry.approvedUserId) {
        return sendJson(res, 202, { ok: false, pending: true, message: "Ожидание подтверждения на сайте" });
      }
      const user = store.findUserById(entry.approvedUserId);
      store.state.deviceCodes.splice(idx, 1);
      await store.save();
      if (!user) {
        return sendJson(res, 404, { ok: false, code: "ACCOUNT_NOT_FOUND", message: "Аккаунт не найден" });
      }
      const sessionToken = signToken(
        { kind: "launcher", sub: user.id, uid: user.uid, hwid: entry.hwid },
        SESSION_SECRET,
        DEVICE_TTL
      );
      return sendJson(res, 200, buildLauncherProfilePayload(user, sessionToken, req));
    }

    if (method === "POST" && pathname === "/api/auth/verify") {
      const body = await readJsonBody(req);
      const session = getLauncherSession(req, body.sessionToken);
      if (!session) {
        return sendJson(res, 401, { ok: false, code: "SESSION_INVALID", message: "Сессия недействительна" });
      }
      const access = store.resolveAccess(session.user);
      if (access.banned) {
        return sendJson(res, 403, { ok: false, code: "ACCOUNT_BANNED", message: access.banReason });
      }
      if (!access.active) {
        return sendJson(res, 403, { ok: false, code: "SUBSCRIPTION_EXPIRED", message: "Подписка истекла" });
      }
      return sendJson(res, 200, buildLauncherProfilePayload(session.user, null, req));
    }

    if (method === "GET" && pathname === "/api/manifest") {
      const session = getLauncherSession(req);
      if (!session) {
        return sendJson(res, 401, { ok: false, code: "UNAUTHORIZED", message: "Требуется сессия лаунчера" });
      }
      const access = store.resolveAccess(session.user);
      if (!access.active) {
        return sendJson(res, 403, { ok: false, code: "SUBSCRIPTION_EXPIRED", message: "Нет активной подписки" });
      }
      const clientSlot = selectReleaseSlot("client", access.beta);
      const launcherSlot = selectReleaseSlot("launcher", access.beta);
      const heavySlot = store.state.releases.heavy_resources;
      if (!clientSlot) {
        return sendJson(res, 404, {
          ok: false,
          code: "RELEASE_NOT_PUBLISHED",
          message: "Сборка клиента ещё не опубликована администратором",
        });
      }
      const base = getPublicBaseUrl(req);
      return sendJson(res, 200, {
        ok: true,
        releaseId: clientSlot?.id || heavySlot?.id,
        version: clientSlot?.version || heavySlot?.version,
        channel: clientSlot?.selectedChannel || "stable",
        beta: clientSlot?.selectedChannel === "beta",
        changelog: clientSlot?.changelog || heavySlot?.changelog || "",
        downloadUrl: clientSlot ? `${base}/download/latest.zip` : null,
        sha256: clientSlot?.sha256 || "",
        size: clientSlot?.size || 0,
        files: clientSlot?.files || [],
        heavyResources: heavySlot
          ? {
              version: heavySlot.version,
              channel: "shared",
              downloadUrl: `${base}/download/resources.zip`,
              sha256: heavySlot.sha256 || "",
              size: heavySlot.size || 0,
              note: heavySlot.changelog || "",
            }
          : null,
        launcherVersion: launcherSlot?.version || null,
        launcherChannel: launcherSlot?.selectedChannel || "stable",
        launcherDownloadUrl: launcherSlot ? `${base}/download/launcher.exe` : null,
        launcherSha256: launcherSlot?.sha256 || "",
        launcherChangelog: launcherSlot?.changelog || "",
      });
    }

    // Protected Heavy Resources (~300 MB) download — Launcher session ONLY
    if (method === "GET" && pathname === "/download/resources.zip") {
      const session = getLauncherSession(req);
      if (!session) {
        return sendJson(res, 401, { ok: false, code: "UNAUTHORIZED", message: "Архив ресурсов доступен только через лаунчер" });
      }
      const access = store.resolveAccess(session.user);
      if (!access.active) {
        return sendJson(res, 403, { ok: false, code: "SUBSCRIPTION_EXPIRED", message: "Нет активной подписки" });
      }
      const slot = store.state.releases.heavy_resources;
      store.logEvent("download_heavy", `Скачивание тяжёлых ресурсов (${slot?.version || "?"}) для UID ${session.user.uid}`, {
        uid: session.user.uid,
      });
      await store.save();
      return await serveDownloadSlot(req, res, slot, slot?.originalName || "nexon-client-release.zip");
    }

    // Protected ZIP download — Launcher session ONLY
    if (method === "GET" && (pathname === "/download/latest.zip" || pathname === "/download/client.zip")) {
      const session = getLauncherSession(req);
      if (!session) {
        return sendJson(res, 401, { ok: false, code: "UNAUTHORIZED", message: "Архив клиента доступен только через лаунчер" });
      }
      const access = store.resolveAccess(session.user);
      if (!access.active) {
        return sendJson(res, 403, { ok: false, code: "SUBSCRIPTION_EXPIRED", message: "Нет активной подписки" });
      }
      const slot = selectReleaseSlot("client", access.beta);
      store.logEvent("download_client", `Скачивание клиента (${slot?.version || "?"}) для UID ${session.user.uid}`, {
        uid: session.user.uid,
      });
      await store.save();
      return await serveDownloadSlot(req, res, slot, "nexon-client.zip");
    }

    // Protected Launcher .exe download — Web session OR Launcher session with active access
    if (method === "GET" && pathname === "/download/launcher.exe") {
      const launcherSess = getLauncherSession(req);
      const user = launcherSess ? launcherSess.user : getWebUser(req);
      if (!user) {
        return sendJson(res, 401, { ok: false, code: "UNAUTHORIZED", message: "Войдите в аккаунт на сайте для скачивания лаунчера" });
      }
      const access = store.resolveAccess(user);
      if (!access.active) {
        return sendJson(res, 403, { ok: false, code: "SUBSCRIPTION_EXPIRED", message: "Нужна активная подписка или пробный период" });
      }
      const slot = selectReleaseSlot("launcher", access.beta);
      store.logEvent("download_launcher", `Скачивание лаунчера (${slot?.version || "?"}) для UID ${user.uid}`, {
        uid: user.uid,
      });
      await store.save();
      return await serveDownloadSlot(req, res, slot, "NexonLauncher.exe");
    }

    // ───────────────────────── ADMIN API (KEY-ONLY ACCESS) ─────────────────────────
    if (method === "POST" && pathname === "/api/admin/login") {
      const body = await readJsonBody(req);
      if (rateLimited(req, "adminlogin", 6)) {
        return sendJson(res, 429, { ok: false, message: "Слишком много попыток. Подождите 10 минут." });
      }
      const keyInput = String(body.key || body.password || "").trim();
      const a = Buffer.from(keyInput);
      const b = Buffer.from(ADMIN_KEY);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return sendJson(res, 401, { ok: false, message: "Неверный админ-ключ" });
      }
      const token = signToken({ kind: "admin" }, SESSION_SECRET, 60 * 60 * 12);
      return sendJson(
        res,
        200,
        { ok: true },
        { "Set-Cookie": makeCookie("nxn_admin", token, 60 * 60 * 12) }
      );
    }

    if (pathname.startsWith("/api/admin/")) {
      const staffUser = getWebUser(req);
      const hasAdminKey = isAdminAuthorized(req);
      const isOwner = hasAdminKey || staffUser?.role === "owner";
      const isDelegatedAdmin = staffUser?.role === "admin" && !staffUser?.banned;
      if (!isOwner && !isDelegatedAdmin) {
        return sendJson(res, 401, { ok: false, code: "ADMIN_UNAUTHORIZED", message: "Требуется вход администратора" });
      }
      const ownerOnly = () => {
        if (!isOwner) {
          sendJson(res, 403, { ok: false, message: "Это действие доступно только владельцу (Admin Beta)" });
          return false;
        }
        return true;
      };

      if (method === "GET" && pathname === "/api/admin/overview") {
        await store.syncFromPg();
        let keysGenerated = false;
        const users = [...store.state.users]
          .sort((a, b) => Number(a.uid || 0) - Number(b.uid || 0))
          .map((u) => {
            if (!u.launcherKey) keysGenerated = true;
            return store.serializeUser(u, false);
          });
        if (keysGenerated) await store.save();
        const activeSubs = users.filter((u) => u.access.active && !u.access.isTrial).length;
        const boundHwids = users.filter((u) => u.hwidBound).length;
        return sendJson(res, 200, {
          ok: true,
          stats: {
            totalUsers: users.length,
            activeSubscriptions: activeSubs,
            boundHwids,
            totalKeys: store.state.keys.length,
            unusedKeys: store.state.keys.filter((k) => !k.usedByUid).length,
            pendingPurchases: store.state.purchases.filter((p) => p.status === "pending").length,
            openTickets: store.state.tickets.filter((t) => t.status === "open").length,
          },
          settings: store.state.settings,
          users,
          keys: isOwner ? store.state.keys : [],
          releases: store.state.releases,
          changelog: store.state.changelog,
          purchases: store.state.purchases,
          tickets: store.state.tickets,
          events: store.state.events.slice(0, 120),
          publicUrl: getPublicBaseUrl(req),
          isOwner,
        });
      }

      if (method === "GET" && pathname === "/api/admin/backup") {
        if (!ownerOnly()) return;
        const safeDump = JSON.stringify(store.state, null, 2);
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="nexson-backup-${Date.now()}.json"`,
        });
        res.end(safeDump);
        return;
      }

      if (method === "POST" && pathname === "/api/admin/settings") {
        if (!ownerOnly()) return;
        const body = await readJsonBody(req);
        const betaPrice = Number(body.betaPriceRub);
        store.state.settings.betaPriceRub = Number.isFinite(betaPrice) && betaPrice >= 0 ? Math.round(betaPrice) : 0;
        store.logEvent("settings", `Обновлена цена Beta: ${store.state.settings.betaPriceRub} ₽`);
        await store.save();
        return sendJson(res, 200, { ok: true, settings: store.state.settings });
      }

      const subMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/subscription$/);
      if (method === "POST" && subMatch) {
        const user = store.findUserById(subMatch[1]);
        if (!user) return sendJson(res, 404, { ok: false, message: "Пользователь не найден" });
        if (!isOwner && (user.uid === 1 || user.role === "owner" || user.role === "admin")) {
          return sendJson(res, 403, { ok: false, message: "Нельзя изменять подписку владельца или другого админа" });
        }
        const body = await readJsonBody(req);
        if (!isOwner && body.plan === "admin") {
          return sendJson(res, 403, { ok: false, message: "Выдавать тариф Admin может только владелец" });
        }
        if (body.revoke) {
          user.subscription = { plan: "none", lifetime: false, expiresAt: null, beta: false, updatedAt: new Date().toISOString() };
          store.logEvent("sub_revoke", `Отозвана подписка у UID ${user.uid} (${user.username})`, { uid: user.uid });
        } else {
          store.applySubscriptionToUser(user, {
            plan: body.plan || "private",
            days: Number(body.days || 0),
            hours: Number(body.hours || 0),
            lifetime: Boolean(body.lifetime),
            beta: typeof body.beta === "boolean" ? body.beta : undefined,
          });
          store.logEvent("sub_grant", `Обновлена подписка для UID ${user.uid} (${user.username})`, { uid: user.uid });
        }
        await store.save();
        return sendJson(res, 200, { ok: true, user: store.serializeUser(user) });
      }

      const roleMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/role$/);
      if (method === "POST" && roleMatch) {
        if (!ownerOnly()) return;
        const user = store.findUserById(roleMatch[1]);
        if (!user) return sendJson(res, 404, { ok: false, message: "Пользователь не найден" });
        if (user.uid === 1 || user.role === "owner") return sendJson(res, 400, { ok: false, message: "Нельзя изменить роль владельца UID 1" });
        const body = await readJsonBody(req);
        const nextRole = ["support", "admin", "user"].includes(body.role) ? body.role : "user";
        user.role = nextRole;
        if (nextRole === "admin" && (!user.subscription || user.subscription.plan === "none")) {
          store.applySubscriptionToUser(user, { plan: "admin", lifetime: true, beta: false });
        }
        store.logEvent("role", `Роль UID ${user.uid} изменена на ${user.role}`, { uid: user.uid });
        await store.save();
        return sendJson(res, 200, { ok: true, user: store.serializeUser(user) });
      }

      const hwidMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/reset-hwid$/);
      if (method === "POST" && hwidMatch) {
        const user = store.findUserById(hwidMatch[1]);
        if (!user) return sendJson(res, 404, { ok: false, message: "Пользователь не найден" });
        if (!isOwner && (user.uid === 1 || user.role === "owner" || user.role === "admin")) {
          return sendJson(res, 403, { ok: false, message: "Недостаточно прав" });
        }
        user.hwid = null;
        user.hwidBoundAt = null;
        store.logEvent("hwid_reset", `Сброшен HWID для UID ${user.uid} (${user.username})`, { uid: user.uid });
        await store.save();
        return sendJson(res, 200, { ok: true, user: store.serializeUser(user) });
      }

      const banMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/ban$/);
      if (method === "POST" && banMatch) {
        const user = store.findUserById(banMatch[1]);
        if (!user) return sendJson(res, 404, { ok: false, message: "Пользователь не найден" });
        if (user.uid === 1 || user.role === "owner") return sendJson(res, 400, { ok: false, message: "Нельзя заблокировать владельца UID 1" });
        if (!isOwner && user.role === "admin") return sendJson(res, 403, { ok: false, message: "Нельзя заблокировать другого админа" });
        const body = await readJsonBody(req);
        user.banned = Boolean(body.banned);
        user.banReason = user.banned ? String(body.reason || "Нарушение правил").slice(0, 200) : "";
        store.logEvent(user.banned ? "ban" : "unban", `${user.banned ? "Бан" : "Разбан"} UID ${user.uid} (${user.username})`, {
          uid: user.uid,
        });
        await store.save();
        return sendJson(res, 200, { ok: true, user: store.serializeUser(user) });
      }

      if (method === "POST" && pathname === "/api/admin/keys/generate") {
        if (!ownerOnly()) return;
        const body = await readJsonBody(req);
        const count = Math.max(1, Math.min(50, Number(body.count || 1)));
        const plan = ["admin", "private", "user"].includes(body.plan) ? body.plan : "private";
        const lifetime = Boolean(body.lifetime);
        const days = lifetime ? null : Math.max(1, Number(body.days || 30));
        const beta = Boolean(body.beta || plan === "admin");
        const note = String(body.note || "").trim().slice(0, 100);
        const created = [];
        for (let i = 0; i < count; i++) {
          const k = {
            code: generateKeyCode(),
            plan,
            days,
            lifetime,
            beta,
            note,
            usedByUid: null,
            usedByUsername: null,
            usedAt: null,
            createdAt: new Date().toISOString(),
          };
          store.state.keys.unshift(k);
          created.push(k);
        }
        store.logEvent("keys_gen", `Сгенерировано ключей: ${count} (${getPlanLabel(plan)})`, { count, plan });
        await store.save();
        return sendJson(res, 201, { ok: true, keys: created });
      }

      const keyDelMatch = pathname.match(/^\/api\/admin\/keys\/([^/]+)$/);
      if (method === "DELETE" && keyDelMatch) {
        const code = decodeURIComponent(keyDelMatch[1]);
        store.state.keys = store.state.keys.filter((k) => k.code !== code);
        await store.save();
        return sendJson(res, 200, { ok: true });
      }

      const pwMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/password$/);
      if (method === "POST" && pwMatch) {
        if (!ownerOnly()) return;
        const user = store.findUserById(pwMatch[1]);
        if (!user) return sendJson(res, 404, { ok: false, message: "Пользователь не найден" });
        const body = await readJsonBody(req);
        const pw = String(body.password || "");
        if (pw.length < 6) return sendJson(res, 400, { ok: false, message: "Пароль не короче 6 символов" });
        user.passwordHash = hashPassword(pw);
        store.logEvent("password_reset", `Админ сбросил пароль UID ${user.uid} (${user.username})`, { uid: user.uid });
        await store.save();
        return sendJson(res, 200, { ok: true });
      }

      const userDelMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
      if (method === "DELETE" && userDelMatch) {
        if (!ownerOnly()) return;
        const user = store.findUserById(userDelMatch[1]);
        if (!user) return sendJson(res, 404, { ok: false, message: "Пользователь не найден" });
        if (user.uid === 1) return sendJson(res, 400, { ok: false, message: "Нельзя удалить владельца UID 1" });
        store.state.users = store.state.users.filter((u) => u.id !== user.id);
        store.logEvent("user_delete", `Удалён аккаунт UID ${user.uid} (${user.username})`, { uid: user.uid });
        await store.save();
        return sendJson(res, 200, { ok: true });
      }

      if (method === "POST" && pathname === "/api/admin/plans") {
        if (!ownerOnly()) return;
        const body = await readJsonBody(req);
        for (const upd of Array.isArray(body.plans) ? body.plans : []) {
          const plan = store.state.settings.plans.find((p) => p.id === upd.id);
          const price = Math.round(Number(upd.priceRub));
          if (plan && Number.isFinite(price) && price >= 0) plan.priceRub = price;
        }
        store.logEvent("plans", "Обновлены цены тарифов");
        await store.save();
        return sendJson(res, 200, { ok: true, settings: store.state.settings });
      }

      const relDelMatch = pathname.match(/^\/api\/admin\/releases\/([a-z_]+)$/);
      if (method === "DELETE" && relDelMatch) {
        if (!ownerOnly()) return;
        const slotKey = relDelMatch[1];
        const rel = store.state.releases[slotKey];
        if (!rel) return sendJson(res, 404, { ok: false, message: "Слот пуст" });
        if (rel.fileName) fs.rm(path.join(store.uploadsDir, path.basename(rel.fileName)), { force: true }, () => {});
        store.state.releases[slotKey] = null;
        store.logEvent("release_delete", `Снят с публикации слот ${slotKey} v${rel.version}`, { slotKey });
        await store.save();
        return sendJson(res, 200, { ok: true });
      }

      const clogDelMatch = pathname.match(/^\/api\/admin\/changelog\/([^/]+)$/);
      if (method === "DELETE" && clogDelMatch) {
        if (!ownerOnly()) return;
        const before = store.state.changelog.length;
        store.state.changelog = store.state.changelog.filter((c) => c.id !== clogDelMatch[1]);
        if (store.state.changelog.length === before) return sendJson(res, 404, { ok: false, message: "Запись не найдена" });
        store.logEvent("changelog_delete", "Удалена запись из истории обновлений");
        await store.save();
        return sendJson(res, 200, { ok: true });
      }

      if (method === "POST" && pathname === "/api/admin/restore") {
        if (!ownerOnly()) return;
        const body = await readJsonBody(req, 30 * 1024 * 1024);
        const snap = body.snapshot;
        if (!body.confirm || !snap || !Array.isArray(snap.users) || !snap.users.some((u) => u.uid === 1)) {
          return sendJson(res, 400, { ok: false, message: "Некорректный бэкап (нужен JSON из «Скачать JSON» и подтверждение)" });
        }
        store.state = { ...store._defaultState(), ...snap };
        store.logEvent("restore", "База восстановлена из бэкапа");
        await store.save();
        return sendJson(res, 200, { ok: true, users: store.state.users.length });
      }

      const purchaseResolveMatch = pathname.match(/^\/api\/admin\/purchases\/([^/]+)\/resolve$/);
      if (method === "POST" && purchaseResolveMatch) {
        const purchase = store.state.purchases.find((p) => p.id === purchaseResolveMatch[1]);
        if (!purchase) return sendJson(res, 404, { ok: false, message: "Заявка не найдена" });
        const body = await readJsonBody(req);
        const approve = Boolean(body.approve);
        purchase.status = approve ? "approved" : "rejected";
        purchase.resolvedAt = new Date().toISOString();

        if (approve) {
          const user = store.findUserById(purchase.userId);
          if (user) {
            if (purchase.betaOnly) {
              store.applySubscriptionToUser(user, { beta: true });
            } else {
              const plan = store.state.settings.plans.find((p) => p.id === purchase.planId);
              if (plan) {
                store.applySubscriptionToUser(user, {
                  plan: plan.plan,
                  days: plan.days || 0,
                  lifetime: Boolean(plan.lifetime),
                  beta: purchase.includeBeta ? true : undefined,
                });
              }
            }
          }
          store.logEvent("purchase_ok", `Подтверждена заявка #${purchase.id} (UID ${purchase.uid})`);
        } else {
          store.logEvent("purchase_reject", `Отклонена заявка #${purchase.id} (UID ${purchase.uid})`);
        }
        await store.save();
        return sendJson(res, 200, { ok: true, purchase });
      }

      // Publish release by external direct URL (supports up to 3 GB via GitHub Releases / R2 / CDN)
      if (method === "POST" && pathname === "/api/admin/releases/url") {
        if (!ownerOnly()) return;
        const body = await readJsonBody(req);
        const slotKey = String(body.slot || "");
        if (slotKey !== "heavy_resources") {
          return sendJson(res, 400, { ok: false, message: "Некорректный слот релиза" });
        }
        const version = String(body.version || "").trim();
        const externalUrl = String(body.externalUrl || "").trim();
        const sha256 = String(body.sha256 || "").trim();
        const changelog = String(body.changelog || "").trim();
        if (!version || !/^https:\/\//.test(externalUrl) || !/^[0-9a-f]{64}$/i.test(sha256)) {
          return sendJson(res,400,{ok:false,message:"Укажите версию, HTTPS-ссылку и SHA-256"});
        }
        const current = store.state.releases.heavy_resources;
        if (current?.version === version && current.sha256 !== sha256.toLowerCase())
          return sendJson(res,409,{ok:false,message:"Для изменённых ресурсов нужна новая версия"});
        const entry = {
          id:crypto.randomUUID(), slot:slotKey, kind:"heavy", version, beta:false,
          externalUrl, originalName:"nexon-resources-1.21.11.jar", sha256:sha256.toLowerCase(),
          size:Number(body.size || 0), files:[], changelog, publishedAt:new Date().toISOString()
        };
        store.state.releases[slotKey] = entry;
        store.logEvent("release_publish", `Опубликован релиз ${slotKey} v${version} (ссылка)`, { version, slotKey });
        await store.save();
        return sendJson(res, 200, { ok: true, release: entry });
      }

      // Publish release by direct binary upload (supports 1 or both channels: Stable + Beta at once)
      if (method === "POST" && pathname === "/api/admin/releases/upload") {
        if (!ownerOnly()) return;
        const allowedSlots = ["client_stable", "client_beta", "launcher_stable", "launcher_beta"];
        const rawSlots = (url.searchParams.get("slots") || url.searchParams.get("slot") || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        const selectedSlots = [...new Set(rawSlots)];
        const version = (url.searchParams.get("version") || "").trim();
        const changelog = decodeURIComponent(url.searchParams.get("changelog") || "");
        if (!selectedSlots.length || selectedSlots.some((s) => !allowedSlots.includes(s))) {
          return sendJson(res, 400, { ok: false, message: "Выберите хотя бы один корректный канал (Stable или Beta)" });
        }
        const kind = selectedSlots[0].startsWith("client") ? "client" : "launcher";
        if (selectedSlots.some((s) => (s.startsWith("client") ? "client" : "launcher") !== kind)) {
          return sendJson(res, 400, { ok: false, message: "Нельзя смешивать слоты клиента и лаунчера" });
        }
        if (!version) return sendJson(res, 400, { ok: false, message: "Укажите версию" });

        const buf = await readRawBuffer(req, MAX_UPLOAD_BYTES);
        if (!buf.length) return sendJson(res, 400, { ok: false, message: "Файл пустой" });

        let sha256 = crypto.createHash("sha256").update(buf).digest("hex");
        let files = [];

        if (kind === "client") {
          const info = inspectZipBuffer(buf);
          if (!info.validZip) {
            return sendJson(res, 400, { ok: false, message: "Файл не является корректным ZIP-архивом" });
          }
          if (info.hasSourcesJar) {
            return sendJson(res, 400, {
              ok: false,
              message: "Архив содержит -sources.jar или исходники! Исключите их перед публикацией.",
            });
          }
          sha256 = info.sha256;
          files = info.files;
        }

        if (kind === "launcher" && buf.subarray(0, 2).toString() !== "MZ") {
          return sendJson(res, 400, { ok: false, message: "Ожидается файл лаунчера EXE" });
        }

        for (const slotKey of selectedSlots) {
          if (store.state.releases[slotKey]?.version === version && store.state.releases[slotKey]?.sha256 !== sha256) {
            return sendJson(res, 409, { ok: false, message: `Измените номер версии для нового файла (${slotKey})` });
          }
        }

        const artifact = await store.putArtifact(buf);
        const publishedAt = new Date().toISOString();
        const publishedEntries = [];

        for (const slotKey of selectedSlots) {
          const isBeta = slotKey.endsWith("beta");
          const entry = {
            id: crypto.randomUUID(),
            slot: slotKey,
            kind,
            version,
            beta: isBeta,
            externalUrl: null,
            artifact,
            sha256,
            size: buf.length,
            files,
            changelog,
            publishedAt,
          };
          store.state.releases[slotKey] = entry;
          publishedEntries.push(entry);
        }

        const hasStable = selectedSlots.some((s) => s.endsWith("stable"));
        const hasBeta = selectedSlots.some((s) => s.endsWith("beta"));
        store.state.changelog.unshift({
          id: publishedEntries[0].id,
          kind,
          version,
          channel: hasStable && hasBeta ? "stable+beta" : hasBeta ? "beta" : "stable",
          beta: hasBeta && !hasStable,
          bothChannels: hasStable && hasBeta,
          date: publishedAt,
          changes: changelog
            .split(/\r?\n/)
            .map((s) => s.replace(/^[-•*]\s*/, "").trim())
            .filter(Boolean),
        });
        store.logEvent(
          "release_publish",
          `Загружен релиз [${selectedSlots.join(", ")}] v${version} (${(buf.length / 1048576).toFixed(2)} МБ)`,
          { version, slots: selectedSlots, filesCount: files.length }
        );
        await store.save();
        return sendJson(res, 200, { ok: true, release: publishedEntries[0], releases: publishedEntries, slots: selectedSlots });
      }
    }

    // ───────────────────────── STATIC FILES & SPA FALLBACK ─────────────────────────
    if (pathname.startsWith("/api/")) return sendJson(res,404,{ok:false,message:"Неизвестный метод"});
    let staticRel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    let fullPath = path.join(PUBLIC_DIR, staticRel);
    if (fullPath.startsWith(PUBLIC_DIR) && fs.existsSync(fullPath) && fs.statSync(fullPath).isDirectory()) {
      const dirIndex = path.join(fullPath, "index.html");
      if (fs.existsSync(dirIndex)) fullPath = dirIndex;
    }
    if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
      fullPath = path.join(PUBLIC_DIR, "index.html");
    }
    const ext = path.extname(fullPath).toLowerCase();
    const headers = { "Content-Type": MIME[ext] || "application/octet-stream" };
    if (pathname === "/browser/version.json") {
      headers["Access-Control-Allow-Origin"] = "*";
      headers["Cache-Control"] = "no-store";
    } else if (pathname.startsWith("/browser/") && (ext === ".exe" || ext === ".apk")) {
      headers["Content-Disposition"] = `attachment; filename="${path.basename(fullPath)}"`;
    }
    res.writeHead(200, headers);
    fs.createReadStream(fullPath).pipe(res);
  } catch (err) {
    if (err?.message === "BODY_TOO_LARGE" || err?.message === "FILE_TOO_LARGE") {
      return sendJson(res, 413, { ok: false, message: "Файл слишком большой. Используйте режим «Прямая ссылка (до 3 ГБ)»." });
    }
    if (err?.message === "INVALID_JSON") {
      return sendJson(res, 400, { ok: false, message: "Некорректный JSON в запросе" });
    }
    console.error("[NexsonPortal]", err);
    return sendJson(res, 500, { ok: false, message: "Внутренняя ошибка сервера" });
  }
});

await store.init();
// Keep the fallback signing key separate from exported portal backups.
if (!SESSION_SECRET) {
  const fresh = crypto.randomBytes(48).toString("hex");
  if (store.pgPool) {
    await store.pgPool.query("INSERT INTO nexson_portal_state(id,data) VALUES ('session-key',to_jsonb($1::text)) ON CONFLICT DO NOTHING",[fresh]);
    SESSION_SECRET = (await store.pgPool.query("SELECT data FROM nexson_portal_state WHERE id='session-key'")).rows[0].data;
  } else {
    const file = path.join(DATA_DIR, ".session-key");
    if (!fs.existsSync(file)) fs.writeFileSync(file, fresh, {mode:0o600,flag:"wx"});
    SESSION_SECRET = fs.readFileSync(file,"utf8").trim();
  }
  if (!SESSION_SECRET) throw Error("Session signing key unavailable");
}
// Verify each distinct stored build once on boot, before advertising it.
const checked = new Map();
for (const slot of Object.values(store.state.releases)) {
  if (!slot?.artifact) continue;
  if (!checked.has(slot.artifact)) checked.set(slot.artifact, Boolean(await store.getArtifact(slot.artifact)));
  if (!checked.get(slot.artifact)) throw new Error("Missing or damaged release: " + slot.slot);
}
server.listen(PORT, () => {
  console.log(`\n  Nexson Portal запущен: http://localhost:${PORT}`);
});
