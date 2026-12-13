const path = require("node:path");
const crypto = require("node:crypto");
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const { Pool } = require("pg");
const PgSession = require("connect-pg-simple")(session);

const app = express();
const port = Number(process.env.PORT || 3000);
const databaseUrl = process.env.DATABASE_URL;
const production = process.env.NODE_ENV === "production";
const pool = databaseUrl ? new Pool({
  connectionString: databaseUrl,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  ssl: process.env.PGSSLMODE === "disable" ? false : undefined
}) : null;

app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "20kb" }));

if (pool) {
  if (production && !process.env.SESSION_SECRET) {
    throw new Error("SESSION_SECRET must be configured when DATABASE_URL is enabled.");
  }
  app.use(session({
    store: new PgSession({ pool, tableName: "user_sessions", createTableIfMissing: true }),
    name: "opssignal.sid",
    secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex"),
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      secure: production,
      sameSite: "lax",
      maxAge: 7 * 24 * 60 * 60 * 1000
    }
  }));
}

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 12, standardHeaders: "draft-8", legacyHeaders: false });
const categories = new Set(["Rework", "Handoff gap", "Manual workaround", "Waiting / blocker", "Knowledge gap"]);
const statuses = new Set(["open", "watching", "resolved"]);

async function initializeDatabase() {
  if (!pool) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY,
      display_name VARCHAR(80) NOT NULL,
      email VARCHAR(254) NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS signals (
      id UUID PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title VARCHAR(120) NOT NULL,
      detail VARCHAR(500) NOT NULL DEFAULT '',
      category VARCHAR(40) NOT NULL,
      hours NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (hours >= 0 AND hours <= 100),
      status VARCHAR(12) NOT NULL DEFAULT 'open',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT signals_category_check CHECK (category IN ('Rework','Handoff gap','Manual workaround','Waiting / blocker','Knowledge gap')),
      CONSTRAINT signals_status_check CHECK (status IN ('open','watching','resolved'))
    );
    CREATE INDEX IF NOT EXISTS signals_user_created_idx ON signals(user_id, created_at DESC);
  `);
}

function requireDatabase(req, res, next) {
  if (!pool) return res.status(503).json({ error: "Persistent storage is not configured yet.", code: "DATABASE_NOT_CONFIGURED" });
  next();
}
function requireAuth(req, res, next) {
  if (!req.session || !req.session.userId) return res.status(401).json({ error: "Please sign in to continue." });
  next();
}
function safeUser(row) {
  return { id: row.id, displayName: row.display_name, email: row.email };
}
function safeSignal(row) {
  return {
    id: row.id,
    title: row.title,
    detail: row.detail,
    category: row.category,
    hours: Number(row.hours),
    status: row.status,
    date: new Date(row.created_at).toLocaleDateString("en-CA", { month: "short", day: "numeric" })
  };
}

app.get("/health", async (req, res) => {
  let database = "not_configured";
  if (pool) {
    try { await pool.query("SELECT 1"); database = "connected"; }
    catch { database = "unavailable"; }
  }
  res.set("Cache-Control", "no-store").json({ status: database === "unavailable" ? "degraded" : "ok", app: "OpsSignal", database });
});
app.get("/api/status", (req, res) => res.set("Cache-Control", "no-store").json({ databaseConfigured: Boolean(pool) }));

app.post("/api/auth/register", requireDatabase, authLimiter, async (req, res, next) => {
  try {
    const displayName = String(req.body.displayName || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    if (displayName.length < 2 || displayName.length > 80) return res.status(400).json({ error: "Name must be between 2 and 80 characters." });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: "Enter a valid email address." });
    if (password.length < 10 || password.length > 128) return res.status(400).json({ error: "Password must be at least 10 characters." });
    const id = crypto.randomUUID();
    const passwordHash = await bcrypt.hash(password, 12);
    const result = await pool.query(
      "INSERT INTO users(id, display_name, email, password_hash) VALUES($1,$2,$3,$4) RETURNING id, display_name, email",
      [id, displayName, email, passwordHash]
    );
    req.session.regenerate(error => {
      if (error) return next(error);
      req.session.userId = result.rows[0].id;
      req.session.save(error => {
        if (error) return next(error);
        res.status(201).json({ user: safeUser(result.rows[0]) });
      });
    });
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "An account with that email already exists." });
    next(error);
  }
});
app.post("/api/auth/login", requireDatabase, authLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    const result = await pool.query("SELECT id, display_name, email, password_hash FROM users WHERE email = $1", [email]);
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) return res.status(401).json({ error: "Email or password is incorrect." });
    req.session.regenerate(error => {
      if (error) return next(error);
      req.session.userId = user.id;
      req.session.save(error => {
        if (error) return next(error);
        res.json({ user: safeUser(user) });
      });
    });
  } catch (error) { next(error); }
});
app.get("/api/auth/me", requireDatabase, requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query("SELECT id, display_name, email FROM users WHERE id = $1", [req.session.userId]);
    if (!result.rowCount) return req.session.destroy(() => res.status(401).json({ error: "Session expired." }));
    res.set("Cache-Control", "no-store").json({ user: safeUser(result.rows[0]) });
  } catch (error) { next(error); }
});
app.post("/api/auth/logout", requireDatabase, requireAuth, (req, res) => {
  req.session.destroy(error => {
    if (error) return res.status(500).json({ error: "Could not sign out." });
    res.clearCookie("opssignal.sid", { httpOnly: true, secure: production, sameSite: "lax" });
    res.json({ ok: true });
  });
});

app.get("/api/signals", requireDatabase, requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query(
      "SELECT id, title, detail, category, hours, status, created_at FROM signals WHERE user_id = $1 ORDER BY created_at DESC",
      [req.session.userId]
    );
    res.set("Cache-Control", "no-store").json({ signals: result.rows.map(safeSignal), storage: "postgres" });
  } catch (error) { next(error); }
});
app.post("/api/signals", requireDatabase, requireAuth, async (req, res, next) => {
  try {
    const title = String(req.body.title || "").trim();
    const detail = String(req.body.detail || "").trim();
    const category = String(req.body.category || "");
    const hours = Number(req.body.hours);
    if (!title || title.length > 120) return res.status(400).json({ error: "Title is required and must be 120 characters or fewer." });
    if (detail.length > 500) return res.status(400).json({ error: "Context must be 500 characters or fewer." });
    if (!categories.has(category)) return res.status(400).json({ error: "Choose a valid category." });
    if (!Number.isFinite(hours) || hours < 0 || hours > 100) return res.status(400).json({ error: "Time impact must be between 0 and 100 hours." });
    const result = await pool.query(
      "INSERT INTO signals(id,user_id,title,detail,category,hours) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,title,detail,category,hours,status,created_at",
      [crypto.randomUUID(), req.session.userId, title, detail, category, hours]
    );
    res.status(201).json({ signal: safeSignal(result.rows[0]) });
  } catch (error) { next(error); }
});
app.patch("/api/signals/:id", requireDatabase, requireAuth, async (req, res, next) => {
  try {
    const status = String(req.body.status || "");
    if (!statuses.has(status)) return res.status(400).json({ error: "Choose a valid status." });
    const result = await pool.query(
      "UPDATE signals SET status=$1, updated_at=NOW() WHERE id=$2 AND user_id=$3 RETURNING id,title,detail,category,hours,status,created_at",
      [status, req.params.id, req.session.userId]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Signal not found." });
    res.json({ signal: safeSignal(result.rows[0]) });
  } catch (error) { next(error); }
});

app.use(express.static(path.join(__dirname, "public"), { index: "index.html", maxAge: production ? "1h" : 0 }));
app.use((req, res) => res.status(404).json({ error: "Not found." }));
app.use((error, req, res, next) => {
  console.error("Request failed:", error.message);
  if (res.headersSent) return next(error);
  res.status(500).json({ error: "Something went wrong. Please try again." });
});

initializeDatabase().then(() => {
  app.listen(port, "0.0.0.0", () => console.log(`OpsSignal listening on ${port}; database ${pool ? "configured" : "not configured"}`));
}).catch(error => {
  console.error("Database initialization failed:", error);
  process.exit(1);
});