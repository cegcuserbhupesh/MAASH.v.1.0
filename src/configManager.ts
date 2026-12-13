import dotenv from "dotenv";
import path from "node:path";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });

export interface AppConfig {
  gcpProject: string;
  gcpLocation: string;
  useVertexai: boolean;
  geminiApiKey: string;
  primaryModel: string;
  liveVoiceModel: string;
  liveTranslateModel: string;
  port: number;
  orchestrationIntervalsSec: number[];
  mockOrderCount: number;
  mockOrderWindowDays: number;
  supportCcEmail: string;
  smtpHost: string;
  smtpPort: number;
  smtpUsername: string;
  smtpPassword: string;
  smtpFrom: string;
  smtpUseTls: boolean;
}

export class ConfigManager {
  public readonly config: AppConfig;

  constructor() {
    const rawIntervals = process.env.ORCHESTRATION_INTERVALS_SEC ?? "0.1,0.5,1.0";
    const parsedIntervals = rawIntervals
      .split(",")
      .map((x) => parseFloat(x.trim()))
      .filter((x) => !Number.isNaN(x));

    const parsedOrderCount = parseInt(process.env.MOCK_ORDER_COUNT ?? "1500", 10);
    const orderCount = Math.max(1000, Math.min(5000, Number.isNaN(parsedOrderCount) ? 1500 : parsedOrderCount));

    const parsedPort = parseInt(process.env.PORT ?? process.env.BACKEND_PORT ?? "3000", 10);

    this.config = {
      gcpProject: process.env.GOOGLE_CLOUD_PROJECT ?? "",
      gcpLocation: process.env.GOOGLE_CLOUD_LOCATION ?? "us-central1",
      useVertexai: (process.env.GOOGLE_GENAI_USE_VERTEXAI ?? "false").toLowerCase() === "true",
      geminiApiKey: process.env.GEMINI_API_KEY ?? "",
      primaryModel: process.env.PRIMARY_GEMINI_MODEL || "gemini-3.5-flash-lite",
      liveVoiceModel: process.env.LIVE_VOICE_MODEL || "gemini-4-live",
      liveTranslateModel: process.env.LIVE_TRANSLATE_MODEL || "gemini-4-live-translate",
      port: Number.isNaN(parsedPort) ? 3000 : parsedPort,
      orchestrationIntervalsSec: parsedIntervals.length > 0 ? parsedIntervals : [0.1, 0.5, 1.0],
      mockOrderCount: orderCount,
      mockOrderWindowDays: parseInt(process.env.MOCK_ORDER_WINDOW_DAYS ?? "30", 10) || 30,
      supportCcEmail: process.env.SUPPORT_CC_EMAIL || "support-team@maash-demo.local",
      smtpHost: process.env.SMTP_HOST ?? "",
      smtpPort: parseInt(process.env.SMTP_PORT ?? "587", 10) || 587,
      smtpUsername: process.env.SMTP_USERNAME ?? "",
      smtpPassword: process.env.SMTP_PASSWORD ?? "",
      smtpFrom: process.env.SMTP_FROM || "noreply@maash-demo.local",
      smtpUseTls: (process.env.SMTP_USE_TLS ?? "true").toLowerCase() === "true",
    };
  }
}
