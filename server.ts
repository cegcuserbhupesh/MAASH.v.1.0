import cors from "cors";
import express, { NextFunction, Request, Response } from "express";
import path from "node:path";
import { CommunicationGuardrails } from "./src/communicationGuardrails.js";
import { ConfigManager } from "./src/configManager.js";
import { DatabaseManager } from "./src/databaseManager.js";
import { FallbackHeuristicCopilot } from "./src/fallbackCopilot.js";
import { GeminiOrchestrator } from "./src/geminiOrchestrator.js";
import { SixLanguageValidator } from "./src/languageValidator.js";
import { PolicyManager } from "./src/policyManager.js";
import { TicketAndNotificationService } from "./src/ticketNotifier.js";

const BASE_DIR = process.cwd();
const cfgMgr = new ConfigManager();
const cfg = cfgMgr.config;
const DEMO_MODE = (process.env.MAASH_DEMO_MODE ?? "false").toLowerCase() === "true";

const dbMgr = new DatabaseManager(
  path.join(BASE_DIR, "data", "maash.db"),
  path.join(BASE_DIR, "data", "mock_orders_export.csv")
);
dbMgr.seedData(cfg.mockOrderCount, cfg.mockOrderWindowDays);

const policyMgr = new PolicyManager(path.join(BASE_DIR, "data", "policies_faqs.json"));
const langValidator = new SixLanguageValidator();
const fallbackCopilot = new FallbackHeuristicCopilot();
const guardrails = new CommunicationGuardrails();
const ticketService = new TicketAndNotificationService({
  db: dbMgr,
  supportCcEmail: cfg.supportCcEmail,
  smtpHost: DEMO_MODE ? "" : cfg.smtpHost,
  smtpPort: cfg.smtpPort,
  smtpUsername: DEMO_MODE ? "" : cfg.smtpUsername,
  smtpPassword: DEMO_MODE ? "" : cfg.smtpPassword,
  smtpFrom: cfg.smtpFrom,
  smtpUseTls: cfg.smtpUseTls,
});

const orchestrator = new GeminiOrchestrator({
  cfg,
  db: dbMgr,
  policies: policyMgr,
  fallback: fallbackCopilot,
  tickets: ticketService,
  guardrails,
});

const LOCAL_CORS_ORIGINS = ["http://127.0.0.1:16662", "http://localhost:16662"];
const CORS_ORIGINS = (process.env.MAASH_CORS_ORIGINS ?? LOCAL_CORS_ORIGINS.join(","))
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

const app = express();
app.set("trust proxy", true);
app.use(express.json({ limit: "1mb" }));
app.use(
  cors({
    origin: CORS_ORIGINS,
    credentials: false,
    methods: ["GET", "POST"],
    allowedHeaders: ["Content-Type"],
  })
);

const TURN_LIMIT_PER_MINUTE = Math.max(
  1,
  parseInt(process.env.MAASH_TURN_LIMIT_PER_MINUTE ?? "8", 10) || 8
);
const TURN_LIMIT_PER_HOUR = Math.max(
  1,
  parseInt(process.env.MAASH_TURN_LIMIT_PER_HOUR ?? "40", 10) || 40
);
const TTS_LIMIT_PER_MINUTE = Math.max(
  1,
  parseInt(process.env.MAASH_TTS_LIMIT_PER_MINUTE ?? "10", 10) || 10
);
const TTS_LIMIT_PER_HOUR = Math.max(
  1,
  parseInt(process.env.MAASH_TTS_LIMIT_PER_HOUR ?? "60", 10) || 60
);
const APPROVAL_LIMIT_PER_MINUTE = Math.max(
  1,
  parseInt(process.env.MAASH_APPROVAL_LIMIT_PER_MINUTE ?? "4", 10) || 4
);
const APPROVAL_LIMIT_PER_HOUR = Math.max(
  1,
  parseInt(process.env.MAASH_APPROVAL_LIMIT_PER_HOUR ?? "20", 10) || 20
);
const turnRequests = new Map<string, number[]>();

app.use((req: Request, res: Response, next: NextFunction) => {
  const limits: Record<string, [number, number]> = {
    "/api/copilot/turn": [TURN_LIMIT_PER_MINUTE, TURN_LIMIT_PER_HOUR],
    "/api/tickets/approve": [APPROVAL_LIMIT_PER_MINUTE, APPROVAL_LIMIT_PER_HOUR],
    "/api/tts": [TTS_LIMIT_PER_MINUTE, TTS_LIMIT_PER_HOUR],
  };
  if ((req.method === "POST" || req.method === "GET") && req.path in limits) {
    const clientIp = req.ip || "unknown";
    const now = Date.now() / 1000;
    const [perMinute, perHour] = limits[req.path];
    const key = `${req.path}:${clientIp}`;
    const stamps = (turnRequests.get(key) ?? []).filter((s) => now - s < 3600);
    const recentMinute = stamps.filter((s) => now - s < 60).length;
    if (recentMinute >= perMinute || stamps.length >= perHour) {
      turnRequests.set(key, stamps);
      res.setHeader("Retry-After", "60");
      res.status(429).json({ detail: "Demo request limit reached. Please try again later." });
      return;
    }
    stamps.push(now);
    turnRequests.set(key, stamps);
  }
  next();
});

app.get(["/", "/home"], (_req: Request, res: Response) => {
  res.sendFile(path.join(BASE_DIR, "frontend", "index.html"));
});

app.get(["/console", "/db_console.html"], (_req: Request, res: Response) => {
  if (DEMO_MODE) {
    res.status(404).json({ detail: "The database console is unavailable in the hosted demo." });
    return;
  }
  res.sendFile(path.join(BASE_DIR, "console", "db_console.html"));
});

app.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok", project: "MAASH" });
});

app.get("/api/languages/validate", (req: Request, res: Response) => {
  const model = typeof req.query.model === "string" ? req.query.model : "gemini-4-live-translate";
  res.json(langValidator.validateModelAndLanguages(model));
});

app.post("/api/copilot/turn", async (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const transcript = typeof body?.transcript === "string" ? body.transcript : "";
  if (transcript.length < 1 || transcript.length > 2000) {
    res.status(422).json({ detail: "transcript must be between 1 and 2000 characters." });
    return;
  }
  const customerEmail =
    typeof body?.customer_email === "string" ? body.customer_email : "aarav.sharma@example.com";
  const modelOverride =
    typeof body?.model_override === "string" && body.model_override ? body.model_override : null;
  const useLiveTranslate = Boolean(body?.use_live_translate);
  const preferredLanguage =
    typeof body?.preferred_language === "string" ? body.preferred_language : null;
  const actorRole =
    typeof body?.actor_role === "string" && body.actor_role.trim() ? body.actor_role.trim() : null;

  const allowedModels = new Set([cfg.primaryModel, cfg.liveVoiceModel, cfg.liveTranslateModel]);
  if (modelOverride && !allowedModels.has(modelOverride)) {
    res.status(400).json({ detail: "Requested model is not enabled for this demo." });
    return;
  }

  const out = await orchestrator.runTurn({
    transcript,
    customerEmail,
    modelOverride,
    useLiveTranslateHint: useLiveTranslate,
    preferredLanguage,
    actorRole,
  });
  res.json(out);
});

app.get("/api/orders/download-csv", (_req: Request, res: Response) => {
  dbMgr.syncCsvFromDb();
  const csv = dbMgr.getCsvContent();
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="mock_orders_export.csv"');
  res.send(csv);
});

app.get("/api/users", (_req: Request, res: Response) => {
  res.json({ users: dbMgr.listUsers() });
});

app.get("/api/policies/html", (_req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(policyMgr.renderHtml());
});

app.post("/api/db/preview", (req: Request, res: Response) => {
  if (DEMO_MODE) {
    res.status(403).json({ detail: "The database console is disabled in the hosted demo." });
    return;
  }
  const sql = typeof req.body?.sql === "string" ? req.body.sql : "";
  if (!sql || sql.length > 4000) {
    res.status(422).json({ detail: "sql must be between 1 and 4000 characters." });
    return;
  }
  res.json(dbMgr.previewSqlAction(sql));
});

app.post("/api/db/execute", (req: Request, res: Response) => {
  if (DEMO_MODE) {
    res.status(403).json({ detail: "Database writes are disabled in the hosted demo." });
    return;
  }
  const sql = typeof req.body?.sql === "string" ? req.body.sql : "";
  const mode = typeof req.body?.mode === "string" ? req.body.mode : "DML";
  const approvedPreview = req.body?.approved_preview !== false;
  if (!sql || sql.length > 4000) {
    res.status(422).json({ detail: "sql must be between 1 and 4000 characters." });
    return;
  }
  try {
    res.json(dbMgr.executeSqlStatement(sql, mode, approvedPreview));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(400).json({ detail: message });
  }
});

app.post("/api/tickets/approve", (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const approvedByUser =
    typeof body.approved_by_user === "string" && body.approved_by_user.trim()
      ? body.approved_by_user
      : typeof body.customer_email === "string" && body.customer_email.trim()
        ? body.customer_email
        : "Frontline Staff";
  const customerEmail =
    typeof body.customer_email === "string" && body.customer_email.trim().length >= 3
      ? body.customer_email
      : "aarav.sharma@example.com";
  const intent =
    typeof body.intent === "string" && body.intent.trim()
      ? body.intent
      : "negative_feedback_escalation";
  const summary =
    typeof body.summary === "string" && body.summary.trim()
      ? body.summary
      : "Approved support ticket via MAASH voice assistant";
  const orderId = typeof body.order_id === "string" ? body.order_id : null;

  res.json(
    ticketService.approveAndCreateTicket({
      approvedByUser,
      customerEmail,
      intent,
      summary,
      orderId,
    })
  );
});

app.get("/api/tickets", (_req: Request, res: Response) => {
  res.json({ tickets: dbMgr.listTickets() });
});

app.post("/api/tickets/cancel", (_req: Request, res: Response) => {
  orchestrator.cancelDrafts();
  res.json({ status: "cancelled", message: "Support ticket draft cancelled." });
});

const SUPPORTED_TTS_LANGS = new Set(["ta", "te", "hi", "kn", "ml", "en"]);

function splitTtsChunks(text: string, maxLen = 180): string[] {
  const clean = text.replace(/_/g, " ").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const chunks: string[] = [];
  let remaining = clean;
  while (remaining.length > maxLen) {
    let cut = -1;
    for (const sep of [". ", "? ", "! ", "। ", ", ", " "]) {
      const idx = remaining.lastIndexOf(sep, maxLen);
      if (idx > 20) {
        cut = idx + sep.length;
        break;
      }
    }
    if (cut <= 0) cut = maxLen;
    chunks.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

async function synthesizeTtsAudio(text: string, langRaw: string): Promise<Buffer> {
  const short = (langRaw || "en").toLowerCase().split("-")[0].trim();
  const tl = SUPPORTED_TTS_LANGS.has(short) ? short : "en";
  const chunks = splitTtsChunks(text, 180);
  if (chunks.length === 0) {
    throw new Error("Empty text for TTS");
  }
  const buffers: Buffer[] = [];
  for (const chunk of chunks) {
    const ttsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(chunk)}`;
    const upstream = await fetch(ttsUrl, {
      headers: { "User-Agent": "Mozilla/5.0" },
    });
    if (!upstream.ok) {
      throw new Error(`TTS upstream error: ${upstream.status}`);
    }
    buffers.push(Buffer.from(await upstream.arrayBuffer()));
  }
  return Buffer.concat(buffers);
}

app.get("/api/tts", async (req: Request, res: Response) => {
  const text = typeof req.query.text === "string" ? req.query.text.trim() : "";
  const lang = typeof req.query.lang === "string" ? req.query.lang : "en-IN";
  if (!text || text.length > 2000) {
    res.status(422).json({ detail: "text must be between 1 and 2000 characters." });
    return;
  }
  try {
    const audioBuf = await synthesizeTtsAudio(text, lang);
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Cache-Control", "no-store");
    res.send(audioBuf);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(502).json({ detail: msg });
  }
});

app.post("/api/tts", async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const text = typeof body.text === "string" ? body.text.trim() : "";
  const lang = typeof body.lang === "string" ? body.lang : "en-IN";
  if (!text || text.length > 2000) {
    res.status(422).json({ detail: "text must be between 1 and 2000 characters." });
    return;
  }
  try {
    const audioBuf = await synthesizeTtsAudio(text, lang);
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Cache-Control", "no-store");
    res.send(audioBuf);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(502).json({ detail: msg });
  }
});

const parsedPort = Number.parseInt(process.env.PORT ?? String(cfg.port), 10);
const PORT = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 3000;
app.listen(PORT, "0.0.0.0", () => {
  console.log(`MAASH server listening on 0.0.0.0:${PORT}`);
});
