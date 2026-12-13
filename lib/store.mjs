import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { hashPassword, maskHwid } from "./auth.mjs";

const PLAN_LABELS = {
  admin: "Admin Beta",
  private: "Private",
  user: "User",
  trial: "Пробный (2 ч)",
  none: "Нет подписки",
};

export function getPlanLabel(plan, beta = false) {
  if (plan === "admin") return beta ? "Admin Beta" : "Admin";
  return PLAN_LABELS[plan] || "User";
}

export class PortalStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.uploadsDir = path.join(dataDir, "uploads");
    this.dbPath = path.join(dataDir, "db.json");
    this.dbUrl = (process.env.DATABASE_URL || "").trim();
    this.pgPool = null;
    this._saveChain = Promise.resolve();
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.uploadsDir, { recursive: true });
    this.state = this._load();
    this._ensureInitialData();
  }

  async init() {
    if (!this.dbUrl) return false;
    try {
      const { default: pg } = await import("pg");
      const useSsl = !/localhost|127\.0\.0\.1/.test(this.dbUrl);
      this.pgPool = new pg.Pool({
        connectionString: this.dbUrl,
        ssl: useSsl ? { rejectUnauthorized: false } : false,
        max: 4,
      });
      await this.pgPool.query(`
        CREATE TABLE IF NOT EXISTS nexson_portal_state (
          id TEXT PRIMARY KEY,
          data JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await this.pgPool.query(`
        CREATE TABLE IF NOT EXISTS nexson_artifacts (
          digest TEXT PRIMARY KEY, payload BYTEA NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      const { rows } = await this.pgPool.query("SELECT data FROM nexson_portal_state WHERE id = 'main'");
      if (rows.length > 0 && rows[0].data && typeof rows[0].data === "object") {
        this.state = { ...this._defaultState(), ...rows[0].data };
        this._ensureInitialData();
        const tmp = `${this.dbPath}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), "utf8");
        fs.renameSync(tmp, this.dbPath);
      } else {
        await this._writePg(this.state);
      }
      console.log("  [NexsonStore] PostgreSQL подключена (DATABASE_URL)");
      return true;
    } catch (err) {
      if (process.env.NODE_ENV === "production") throw err;
      console.error("  [NexsonStore] Ошибка подключения PostgreSQL, работаю с локальным db.json:", err.message);
      this.pgPool = null;
      return false;
    }
  }

  async putArtifact(buffer) {
    const digest = crypto.createHash("sha256").update(buffer).digest("hex");
    if (this.pgPool) {
      await this.pgPool.query(
        "INSERT INTO nexson_artifacts (digest,payload) VALUES ($1,$2) ON CONFLICT (digest) DO NOTHING",
        [digest, buffer]
      );
    } else {
      if (process.env.NODE_ENV === "production") throw new Error("DATABASE_URL required for private releases");
      fs.writeFileSync(path.join(this.uploadsDir, digest), buffer);
    }
    return digest;
  }

  async getArtifact(digest) {
    if (!/^[a-f0-9]{64}$/.test(digest)) return null;
    let data;
    if (this.pgPool) {
      const result = await this.pgPool.query("SELECT payload FROM nexson_artifacts WHERE digest=$1",[digest]);
      data = result.rows[0]?.payload;
    } else {
      const file = path.join(this.uploadsDir, digest);
      if (fs.existsSync(file)) data = fs.readFileSync(file);
    }
    if (!data || crypto.createHash("sha256").update(data).digest("hex") !== digest) return null;
    return data;
  }

  async _writePg(snapshot) {
    if (!this.pgPool) return;
    await this.pgPool.query(
      `INSERT INTO nexson_portal_state (id, data, updated_at)
       VALUES ('main', $1::jsonb, NOW())
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
      [JSON.stringify(snapshot)]
    );
  }

  async syncFromPg() {
    if (!this.pgPool) return false;
    try {
      await this._saveChain;
      const { rows } = await this.pgPool.query("SELECT data FROM nexson_portal_state WHERE id = 'main'");
      if (rows.length > 0 && rows[0].data && typeof rows[0].data === "object") {
        this.state = { ...this._defaultState(), ...rows[0].data };
        this._ensureInitialData();
      }
      return true;
    } catch (err) {
      console.error("[NexsonStore] PG sync error:", err.message);
      return false;
    }
  }

  _defaultState() {
    return {
      nextUid: 1,
      settings: {
        betaPriceRub: 150,
        plans: [
          { id: "30d", title: "30 дней", days: 30, priceRub: 250, plan: "user" },
          { id: "90d", title: "90 дней", days: 90, priceRub: 400, plan: "private" },
          { id: "lifetime", title: "Навсегда", days: null, priceRub: 500, plan: "private", lifetime: true },
        ],
      },
      users: [],
      keys: [],
      cloudConfigs: [],
      cloudFriends: [],
      releases: {
        client_stable: null,
        client_beta: null,
        launcher_stable: null,
        launcher_beta: null,
        heavy_resources: null,
      },
      changelog: [
        {
          id: "rel-init-client",
          kind: "client",
          version: "3.8.0",
          channel: "stable",
          beta: false,
          date: new Date().toISOString(),
          changes: [
            "Новый Bento ClickGUI с верхней панелью и правым инспектором настроек",
            "Персональная нейросеть Neura Residual GRU с плавными поворотами и диапазоном зон тела",
            "Новый загрузчик и плавные экраны подключения/отключения",
            "Пресеты оптимизации от Ультра слабого до Ультра+",
          ],
        },
        {
          id: "rel-init-launcher",
          kind: "launcher",
          version: "2.0.0",
          channel: "stable",
          beta: false,
          date: new Date().toISOString(),
          changes: [
            "Вход по логину/паролю аккаунта и авто-вход через сайт в 1 клик",
            "Поддержка независимых стабильных и Beta-каналов клиента и лаунчера",
            "Автоматическая проверка SHA-256 и установка Fabric API 1.21.11",
          ],
        },
      ],
      purchases: [],
      tickets: [],
      deviceCodes: [],
      trialHwids: {}, // hwid -> { firstUid, firstAt, attempts: [uid...] }
      events: [],
    };
  }

  _load() {
    if (!fs.existsSync(this.dbPath)) {
      return this._defaultState();
    }
    try {
      const raw = fs.readFileSync(this.dbPath, "utf8");
      const parsed = JSON.parse(raw);
      return { ...this._defaultState(), ...parsed };
    } catch {
      return this._defaultState();
    }
  }

  save() {
    const tmp = `${this.dbPath}.tmp`;
    const json = JSON.stringify(this.state, null, 2);
    fs.writeFileSync(tmp, json, "utf8");
    fs.renameSync(tmp, this.dbPath);
    if (this.pgPool) {
      const snapshot = JSON.parse(json);
      const saved = this._saveChain.then(() => this._writePg(snapshot));
      this._saveChain = saved.catch((err) => console.error("[NexsonStore] PG save error:", err.message));
      return saved;
    }
  }

  _ensureInitialData() {
    if (this.state.users.length === 0) {
      const ownerUsername = (process.env.OWNER_USERNAME || "lplazpp74").trim();
      const ownerEmail = (process.env.OWNER_EMAIL || "admin@nexson.local").trim().toLowerCase();
      const ownerPassword = process.env.OWNER_PASSWORD || crypto.randomBytes(32).toString("hex");
      const now = new Date().toISOString();
      this.state.users.push({
        id: crypto.randomUUID(),
        uid: 1,
        username: ownerUsername,
        email: ownerEmail,
        passwordHash: hashPassword(ownerPassword),
        avatarUrl: "",
        role: "owner", // owner | support | user
        subscription: {
          plan: "admin",
          lifetime: true,
          expiresAt: null,
          beta: true,
          updatedAt: now,
        },
        trial: {
          used: true,
          startedAt: now,
          expiresAt: now,
        },
        hwid: null,
        hwidBoundAt: null,
        banned: false,
        banReason: "",
        cloudPrivacy: { showOnline: true, showServer: true, showMode: true },
        createdAt: now,
      });
      this.state.nextUid = 2;
      this.logEvent("system", "Создан аккаунт владельца UID 1", { uid: 1, username: ownerUsername });
      this.save();
    }
  }

  logEvent(type, message, meta = {}) {
    this.state.events.unshift({
      id: crypto.randomUUID(),
      type,
      message,
      meta,
      at: new Date().toISOString(),
    });
    if (this.state.events.length > 500) {
      this.state.events.length = 500;
    }
  }

  findUserById(id) {
    return this.state.users.find((u) => u.id === id) || null;
  }

  findUserByUid(uid) {
    return this.state.users.find((u) => u.uid === Number(uid)) || null;
  }

  findUserByLogin(login) {
    if (!login || typeof login !== "string") return null;
    const norm = login.trim().toLowerCase();
    return (
      this.state.users.find(
        (u) => u.email.toLowerCase() === norm || u.username.toLowerCase() === norm
      ) || null
    );
  }

  /**
   * Computes live access status directly from the user's account (subscription + 2h trial).
   */
  resolveAccess(user) {
    if (!user) {
      return {
        active: false,
        isTrial: false,
        plan: "none",
        planLabel: getPlanLabel("none"),
        expiresAt: null,
        lifetime: false,
        beta: false,
        remainingMs: 0,
      };
    }

    if (user.banned) {
      return {
        active: false,
        banned: true,
        banReason: user.banReason || "Аккаунт заблокирован администратором",
        isTrial: false,
        plan: user.subscription?.plan || "none",
        planLabel: getPlanLabel(user.subscription?.plan || "none"),
        expiresAt: user.subscription?.expiresAt || null,
        lifetime: Boolean(user.subscription?.lifetime),
        beta: false,
        remainingMs: 0,
      };
    }

    const nowMs = Date.now();
    const sub = user.subscription || {};

    // 1. Paid / granted account subscription
    if (sub.plan && sub.plan !== "none") {
      if (sub.lifetime) {
        return {
          active: true,
          banned: false,
          isTrial: false,
          plan: sub.plan,
          planLabel: getPlanLabel(sub.plan, Boolean(sub.beta || user.role === "owner")),
          expiresAt: null,
          lifetime: true,
          beta: Boolean(sub.beta || user.role === "owner"),
          remainingMs: Number.MAX_SAFE_INTEGER,
        };
      }
      if (sub.expiresAt) {
        const expMs = Date.parse(sub.expiresAt);
        if (Number.isFinite(expMs) && expMs > nowMs) {
          return {
            active: true,
            banned: false,
            isTrial: false,
            plan: sub.plan,
            planLabel: getPlanLabel(sub.plan, Boolean(sub.beta || user.role === "owner")),
            expiresAt: new Date(expMs).toISOString(),
            lifetime: false,
            beta: Boolean(sub.beta || user.role === "owner"),
            remainingMs: expMs - nowMs,
          };
        }
      }
    }

    // 2. Active 2-hour registration trial
    if (user.trial && user.trial.expiresAt) {
      const trialExpMs = Date.parse(user.trial.expiresAt);
      if (Number.isFinite(trialExpMs) && trialExpMs > nowMs) {
        return {
          active: true,
          banned: false,
          isTrial: true,
          plan: "trial",
          planLabel: getPlanLabel("trial"),
          expiresAt: new Date(trialExpMs).toISOString(),
          lifetime: false,
          beta: false,
          remainingMs: trialExpMs - nowMs,
        };
      }
    }

    return {
      active: false,
      banned: false,
      isTrial: false,
      plan: sub.plan && sub.plan !== "none" ? sub.plan : "none",
      planLabel: getPlanLabel(sub.plan && sub.plan !== "none" ? sub.plan : "none"),
      expiresAt: sub.expiresAt || null,
      lifetime: false,
      beta: Boolean(sub.beta),
      remainingMs: 0,
    };
  }

  /**
   * Grants or extends subscription directly on the user's account.
   */
  applySubscriptionToUser(user, { plan, days, hours, lifetime, beta }) {
    const nowMs = Date.now();
    const cur = user.subscription || { plan: "none", lifetime: false, expiresAt: null, beta: false };

    const nextPlan = plan || (cur.plan && cur.plan !== "none" ? cur.plan : "user");
    let nextLifetime = Boolean(lifetime || cur.lifetime);
    let nextExpiresAt = cur.expiresAt;

    if (nextLifetime) {
      nextExpiresAt = null;
    } else {
      const addMs =
        (Number(days || 0) * 86400 + Number(hours || 0) * 3600) * 1000;
      const baseMs =
        cur.expiresAt && Date.parse(cur.expiresAt) > nowMs
          ? Date.parse(cur.expiresAt)
          : nowMs;
      nextExpiresAt = new Date(baseMs + Math.max(0, addMs)).toISOString();
    }

    const nextBeta =
      typeof beta === "boolean" ? beta : Boolean(cur.beta || nextPlan === "admin");

    user.subscription = {
      plan: nextPlan,
      lifetime: nextLifetime,
      expiresAt: nextExpiresAt,
      beta: nextBeta,
      updatedAt: new Date(nowMs).toISOString(),
    };
  }

  ensurePersonalKey(user, autoSave = true) {
    if (!user) return "";
    if (user.launcherKey && typeof user.launcherKey === "string") {
      return user.launcherKey;
    }
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let code = "";
    for (let attempt = 0; attempt < 20; attempt++) {
      const bytes = crypto.randomBytes(12);
      let raw = "";
      for (let i = 0; i < 12; i++) {
        raw += alphabet[bytes[i] % alphabet.length];
      }
      const candidate = `NXN-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
      const existsInUsers = this.state.users.some((u) => u.launcherKey === candidate);
      const existsInKeys = this.state.keys.some((k) => k.code === candidate);
      if (!existsInUsers && !existsInKeys) {
        code = candidate;
        break;
      }
    }
    if (code) {
      user.launcherKey = code;
      if (autoSave) this.save();
    }
    return user.launcherKey || "";
  }

  findUserByPersonalKey(keyCode) {
    if (!keyCode || typeof keyCode !== "string") return null;
    const norm = keyCode.trim().toUpperCase();
    return this.state.users.find((u) => u.launcherKey === norm) || null;
  }

  /**
   * Safe public/profile serialization (never leaks passwordHash or raw HWID).
   */
  serializeUser(user, autoSave = true) {
    const access = this.resolveAccess(user);
    const launcherKey = this.ensurePersonalKey(user, autoSave);
    return {
      id: user.id,
      uid: user.uid,
      username: user.username,
      nickname: user.username,
      email: user.email,
      avatarUrl: user.avatarUrl || "",
      role: user.role || "user",
      banned: Boolean(user.banned),
      banReason: user.banReason || "",
      hwidBound: Boolean(user.hwid),
      hwidMasked: maskHwid(user.hwid),
      hwidBoundAt: user.hwidBoundAt || null,
      launcherKey,
      access,
      cloudPrivacy: user.cloudPrivacy || { showOnline: true, showServer: true, showMode: true },
      createdAt: user.createdAt,
    };
  }
}
