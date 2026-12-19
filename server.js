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

// Stripe webhooks must receive the untouched request body for signature verification.
app.post("/api/stripe/webhook", express.raw({ type: "application/json", limit: "1mb" }), async (req, res) => {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const signature = req.get("stripe-signature") || "";
  if (!secret) return res.status(503).send("Webhook is not configured.");
  const parts = Object.fromEntries(signature.split(",").map(part => part.split("=").map(v => v.trim())));
  const timestamp = parts.t;
  const received = parts.v1;
  if (!timestamp || !received || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return res.status(400).send("Invalid webhook signature.");
  const expected = crypto.createHmac("sha256", secret).update(timestamp + "." + req.body.toString("utf8")).digest("hex");
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(received, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(400).send("Invalid webhook signature.");
  if (!pool) return res.status(503).send("Database unavailable.");
  try {
    const event = JSON.parse(req.body.toString("utf8"));
    const prior = await pool.query("SELECT event_id FROM stripe_events WHERE event_id=$1", [event.id]);
    if (prior.rowCount) return res.json({ received: true, duplicate: true });
    const obj = event.data && event.data.object || {};
    if (event.type === "checkout.session.completed" && obj.mode === "subscription") {
      const userId = obj.metadata && obj.metadata.user_id || obj.client_reference_id;
      if (userId) await pool.query(
        "UPDATE users SET stripe_customer_id=$1, stripe_subscription_id=$2 WHERE id=$3",
        [typeof obj.customer === "string" ? obj.customer : obj.customer && obj.customer.id, typeof obj.subscription === "string" ? obj.subscription : obj.subscription && obj.subscription.id, userId]
      );
    } else if (event.type.startsWith("customer.subscription.")) {
      const userId = obj.metadata && obj.metadata.user_id;
      if (userId) await pool.query(
        "UPDATE users SET stripe_customer_id=$1, stripe_subscription_id=$2, subscription_status=$3 WHERE id=$4",
        [typeof obj.customer === "string" ? obj.customer : obj.customer && obj.customer.id, obj.id, obj.status || "unknown", userId]
      );
    } else if (event.type === "invoice.payment_failed" || event.type === "invoice.paid") {
      const subscriptionId = typeof obj.subscription === "string" ? obj.subscription : obj.subscription && obj.subscription.id;
      if (subscriptionId) await pool.query(
        "UPDATE users SET subscription_status=$1 WHERE stripe_subscription_id=$2",
        [event.type === "invoice.paid" ? "active" : "past_due", subscriptionId]
      );
    }
    await pool.query("INSERT INTO stripe_events(event_id) VALUES($1) ON CONFLICT DO NOTHING", [event.id]);
    res.json({ received: true });
  } catch (error) {
    console.error("Stripe webhook processing failed:", error.message);
    res.status(500).send("Webhook processing failed.");
  }
});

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
      stripe_customer_id TEXT,
      stripe_subscription_id TEXT,
      subscription_status TEXT NOT NULL DEFAULT 'free',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_subscription_id TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_status TEXT NOT NULL DEFAULT 'free';
    CREATE TABLE IF NOT EXISTS stripe_events (
      event_id TEXT PRIMARY KEY,
      received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
    CREATE TABLE IF NOT EXISTS website_fix_requests (
      id UUID PRIMARY KEY,
      name VARCHAR(80) NOT NULL,
      email VARCHAR(254) NOT NULL,
      website TEXT NOT NULL,
      issue TEXT NOT NULL,
      screenshot_url TEXT NOT NULL DEFAULT '',
      status VARCHAR(16) NOT NULL DEFAULT 'new'
        CHECK (status IN ('new','contacted','quoted','accepted','completed','declined')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS website_fix_requests_created_idx ON website_fix_requests(created_at DESC);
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

const requestLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: "draft-8", legacyHeaders: false });
const requestStatuses = new Set(["new", "contacted", "quoted", "accepted", "completed", "declined"]);
function requireOpsAdmin(req, res, next) {
  const configured = process.env.OPSSIGNAL_ADMIN_KEY || "";
  const supplied = req.get("x-admin-key") || "";
  if (!configured) return res.status(503).json({ error: "The private enquiry dashboard is not configured yet." });
  const a = Buffer.from(configured);
  const b = Buffer.from(supplied);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: "Admin key is incorrect." });
  next();
}
function validHttpUrl(value) {
  try { const parsed = new URL(value); return parsed.protocol === "http:" || parsed.protocol === "https:"; }
  catch { return false; }
}
app.post("/api/website-fix-requests", requireDatabase, requestLimiter, async (req, res, next) => {
  try {
    if (String(req.body.company || "").trim()) return res.status(400).json({ error: "Request could not be accepted." });
    const name = String(req.body.name || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const website = String(req.body.website || "").trim();
    const issue = String(req.body.issue || "").trim();
    const screenshotUrl = String(req.body.screenshotUrl || "").trim();
    if (name.length < 2 || name.length > 80) return res.status(400).json({ error: "Enter a name between 2 and 80 characters." });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: "Enter a valid email address." });
    if (!validHttpUrl(website) || website.length > 2048) return res.status(400).json({ error: "Enter a valid website URL beginning with http:// or https://." });
    if (issue.length < 10 || issue.length > 1500) return res.status(400).json({ error: "Describe the issue in at least 10 characters (maximum 1,500)." });
    if (screenshotUrl && (!validHttpUrl(screenshotUrl) || screenshotUrl.length > 2048)) return res.status(400).json({ error: "Screenshot link must be a valid http or https URL." });
    const result = await pool.query(
      "INSERT INTO website_fix_requests(id,name,email,website,issue,screenshot_url) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,created_at",
      [crypto.randomUUID(), name, email, website, issue, screenshotUrl]
    );
    res.status(201).json({ ok: true, requestId: result.rows[0].id, receivedAt: result.rows[0].created_at });
  } catch (error) { next(error); }
});
app.get("/api/website-fix-requests", requireDatabase, requireOpsAdmin, async (req, res, next) => {
  try {
    const result = await pool.query(
      "SELECT id,name,email,website,issue,screenshot_url AS \"screenshotUrl\",status,created_at AS \"createdAt\",updated_at AS \"updatedAt\" FROM website_fix_requests ORDER BY created_at DESC LIMIT 200"
    );
    res.set("Cache-Control", "no-store").json({ requests: result.rows });
  } catch (error) { next(error); }
});
app.patch("/api/website-fix-requests/:id", requireDatabase, requireOpsAdmin, async (req, res, next) => {
  try {
    const status = String(req.body.status || "");
    if (!requestStatuses.has(status)) return res.status(400).json({ error: "Choose a valid request status." });
    const result = await pool.query(
      "UPDATE website_fix_requests SET status=$1,updated_at=NOW() WHERE id=$2 RETURNING id,status,updated_at AS \"updatedAt\"",
      [status, req.params.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Request not found." });
    res.json({ request: result.rows[0] });
  } catch (error) { next(error); }
});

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


// Stripe Billing: hosted Checkout and Customer Portal. Secrets are read only from Railway variables.
async function stripeRequest(endpoint, form, idempotencyKey) {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("Stripe billing is not configured yet.");
  const response = await fetch("https://api.stripe.com/v1/" + endpoint, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/x-www-form-urlencoded",
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {})
    },
    body: new URLSearchParams(form)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error("Stripe API request failed:", data.error && data.error.type || response.status);
    throw new Error("Stripe could not start billing. Please try again.");
  }
  return data;
}
app.get("/api/billing/status", requireDatabase, requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query("SELECT subscription_status FROM users WHERE id=$1", [req.session.userId]);
    res.set("Cache-Control", "no-store").json({ status: result.rows[0]?.subscription_status || "free" });
  } catch (error) { next(error); }
});
app.post("/api/billing/checkout", requireDatabase, requireAuth, async (req, res, next) => {
  try {
    if (!process.env.STRIPE_PRICE_ID || !process.env.PUBLIC_APP_URL) return res.status(503).json({ error: "Paid checkout is not configured yet." });
    const result = await pool.query("SELECT id, email, stripe_customer_id FROM users WHERE id=$1", [req.session.userId]);
    const user = result.rows[0];
    if (!user) return res.status(401).json({ error: "Please sign in again." });
    const base = process.env.PUBLIC_APP_URL.replace(/\/$/, "");
    const form = {
      mode: "subscription",
      "line_items[0][price]": process.env.STRIPE_PRICE_ID,
      "line_items[0][quantity]": "1",
      success_url: base + "/?billing=success",
      cancel_url: base + "/pricing.html?billing=cancelled",
      client_reference_id: user.id,
      "metadata[user_id]": user.id,
      "subscription_data[metadata][user_id]": user.id
    };
    if (user.stripe_customer_id) form.customer = user.stripe_customer_id;
    else form.customer_email = user.email;
    const checkout = await stripeRequest("checkout/sessions", form, crypto.randomUUID());
    res.json({ url: checkout.url });
  } catch (error) { next(error); }
});
app.post("/api/billing/portal", requireDatabase, requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query("SELECT stripe_customer_id FROM users WHERE id=$1", [req.session.userId]);
    const customer = result.rows[0]?.stripe_customer_id;
    if (!customer) return res.status(400).json({ error: "No billing account is linked yet." });
    const base = (process.env.PUBLIC_APP_URL || "").replace(/\/$/, "");
    const portal = await stripeRequest("billing_portal/sessions", { customer, return_url: base + "/pricing.html" }, crypto.randomUUID());
    res.json({ url: portal.url });
  } catch (error) { next(error); }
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

app.use(express.static(path.join(__dirname, "public"), {
  index: "index.html", maxAge: production ? "1h" : 0,
  setHeaders(res, file) {
    if (file.endsWith(".html") || file.endsWith("sw.js") || file.endsWith(".webmanifest")) res.setHeader("Cache-Control", "no-cache");
  }
}));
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