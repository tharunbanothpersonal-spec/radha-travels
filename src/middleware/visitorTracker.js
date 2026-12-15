import db from "../db.js";
import NodeCache from "node-cache";

// Holds recently synced "ip|YYYY-MM-DD" keys for 3 minutes (180s) to throttle DB writes
const syncedVisitorsCache = new NodeCache({ stdTTL: 180, checkperiod: 60 });

// In-memory map of active visitors: ip -> lastSeenEpochMs (for instant 0-DB-read live count)
const activeSessions = new Map();

// Helper exported for app.js to read live count from RAM with 0 Turso reads
export function getLiveVisitorCount() {
  const fiveMinutesAgo = Date.now() - 5 * 60 * 1000;
  for (const [ip, ts] of activeSessions.entries()) {
    if (ts < fiveMinutesAgo) {
      activeSessions.delete(ip);
    }
  }
  return activeSessions.size;
}

export default async function trackVisitor(req, res, next) {
  /* -----------------------------------------
     SKIP APIs, ADMIN, HEALTH CHECKS & STATIC FILES
  ----------------------------------------- */
  if (
    req.method !== "GET" ||
    req.path === "/ping" ||
    req.path === "/sitemap.xml" ||
    req.path === "/robots.txt" ||
    req.path.startsWith("/api") ||
    req.path.startsWith("/admin") ||
    req.path.startsWith("/internal") ||
    req.path.startsWith("/images") ||
    req.path.startsWith("/css") ||
    req.path.startsWith("/js") ||
    req.path.startsWith("/uploads") ||
    req.path.includes(".")
  ) {
    return next();
  }

  /* -----------------------------------------
     SKIP BOTS / CRAWLERS / UPTIMEROBOT
  ----------------------------------------- */
  const ua = (req.headers["user-agent"] || "").toLowerCase();
  if (
    ua.includes("bot") ||
    ua.includes("crawler") ||
    ua.includes("spider") ||
    ua.includes("uptime") ||
    ua.includes("render") ||
    ua.includes("curl") ||
    ua.includes("wget")
  ) {
    return next();
  }

  try {
    /* -----------------------------------------
       GET REAL VISITOR IP
    ----------------------------------------- */
    let ip =
      req.headers["x-forwarded-for"] ||
      req.socket.remoteAddress ||
      req.ip ||
      "";

    if (ip.includes(",")) {
      ip = ip.split(",")[0].trim();
    }
    if (ip.startsWith("::ffff:")) {
      ip = ip.replace("::ffff:", "");
    }
    if (ip === "::1" || ip === "127.0.0.1") {
      ip = "122.161.0.0";
    }

    // 1. Update RAM live counter immediately (0 Turso reads/writes)
    activeSessions.set(ip, Date.now());

    /* -----------------------------------------
       IST TIME SETUP
    ----------------------------------------- */
    const now = new Date();
    const istString = now.toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" });
    const today = istString.split(" ")[0]; // "YYYY-MM-DD" in IST
    const lastSeen = istString; // "YYYY-MM-DD HH:MM:SS" in IST

    // 2. Throttle Turso DB sync: if this IP was already synced in the last 3 mins, skip DB!
    const cacheKey = `${ip}|${today}`;
    if (syncedVisitorsCache.has(cacheKey)) {
      return next();
    }

    // Mark as synced in RAM immediately to prevent duplicate concurrent writes
    syncedVisitorsCache.set(cacheKey, true);

    /* -----------------------------------------
       SYNC WITH TURSO DB (MAX ONCE PER 3 MIN / IP)
    ----------------------------------------- */
    const existing = await db.execute({
      sql: "SELECT id FROM visitors WHERE ip = ? AND visit_date = ? LIMIT 1",
      args: [ip, today],
    });

    if (existing.rows.length > 0) {
      await db.execute({
        sql: "UPDATE visitors SET last_seen = ? WHERE id = ?",
        args: [lastSeen, existing.rows[0].id],
      });
    } else {
      let state = "India";
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 2000);
        const geo = await fetch(`http://ip-api.com/json/${ip}`, {
          signal: controller.signal,
        });
        clearTimeout(timeout);
        const data = await geo.json();

        if (data.status === "success" && data.countryCode === "IN") {
          state = data.regionName;
        }
      } catch (err) {
        console.error(`Geo lookup skipped for IP ${ip}:`, err.message);
      }

      await db.execute({
        sql: `
          INSERT INTO visitors (ip, visit_date, state, last_seen)
          VALUES (?, ?, ?, ?)
        `,
        args: [ip, today, state, lastSeen],
      });
    }
  } catch (err) {
    console.error("Visitor tracking error:", err.message);
  }

  next();
}