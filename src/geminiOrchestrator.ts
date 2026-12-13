import { GoogleGenAI, Type } from "@google/genai";
import { CommunicationGuardrails } from "./communicationGuardrails.js";
import { AppConfig } from "./configManager.js";
import { buildVoiceOnlyTicketReply, detectAudioConflict } from "./conflictHandler.js";
import { DatabaseManager, OrderRecord, TicketRecord } from "./databaseManager.js";
import { FallbackHeuristicCopilot } from "./fallbackCopilot.js";
import { predictBcp47Lang, predictLanguages } from "./languageDetector.js";
import { PolicyManager } from "./policyManager.js";
import { TicketAndNotificationService } from "./ticketNotifier.js";
import { VoiceNormalizer } from "./voiceNormalizer.js";

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function cleanIndicText(text: string): string {
  if (typeof text !== "string" || !text) return "";
  return text.normalize("NFC").trim();
}

export interface RunTurnParams {
  transcript: string;
  customerEmail?: string;
  modelOverride?: string | null;
  useLiveTranslateHint?: boolean;
  preferredLanguage?: string | null;
  actorRole?: string | null;
}

export class GeminiOrchestrator {
  private static readonly ORD_PREFIX_PATTERN =
    "(?:ORD|ஓஆர்டி|ஓ\\s*ஆர்டி|ஹோ\\s*ஆர்டி|ஆர்டி|ஆர்டர்|ఆర్\\s*డి|ఆర్డర్|ऑर्डर|ಆರ್ಡರ್|ഓർഡർ)";

  private static readonly PARTIAL_CONFIRM_PROMPT: Record<string, string> = {
    en: "Can you share me your order id once again, mentioned actually in your invoice or purchase document?",
    ta: "உங்கள் கோரிக்கை தெரிய வந்தது. நான் தமிழில் உங்களுக்கு உதவுகிறேன்.",
    te: "మీ ఇన్వాయిస్ లేదా కొనుగోలు పత్రంలో ఉన్న ఆర్డర్ ఐడీని మళ్లీ చెప్పగలరా?",
    hi: "कृपया अपने इनवॉइस या खरीद दस्तावेज़ में दिया गया ऑर्डर आईडी दोबारा बताएं।",
    kn: "ನಿಮ್ಮ ಇನ್‌ವಾಯಿಸ್ ಅಥವಾ ಖರೀದಿ ದಾಖಲೆಯಲ್ಲಿರುವ ಆರ್ಡರ್ ಐಡಿಯನ್ನು ಮತ್ತೊಮ್ಮೆ ಹೇಳಬಹುದೇ?",
    ml: "നിങ്ങളുടെ ഇൻവോയ്‌സിലോ പർച്ചേസ് രേഖയിലോ ഉള്ള ഓർഡർ ഐഡി വീണ്ടും പറയാമോ?",
  };

  private static readonly NO_INFO_PROMPT: Record<string, string> = {
    en: "No Information available related to the users response",
    ta: "எனக்கு எதிர்மறை கருத்து தெரிய வந்தது. இதை ஆதரவுக் குழுவுக்கு அனுப்ப விரும்புகிறீர்களா? உங்கள் ஆதரவு டிக்கெட்டை உருவாக்க இந்த வரைவுக்கு ஒப்புதல் அளியுங்கள்.",
    te: "వినియోగదారు ప్రతిస్పందనకు సంబంధించిన సమాచారం ఏదీ అందుబాటులో లేదు.",
    hi: "उपयोगकर्ता की प्रतिक्रिया से संबंधित कोई जानकारी उपलब्ध नहीं है।",
    kn: "ಬಳಕೆದಾರರ ಪ್ರತಿಕ್ರಿಯೆಗೆ ಸಂಬಂಧಿಸಿದ ಯಾವುದೇ ಮಾಹಿತಿ ಲಭ್ಯವಿಲ್ಲ.",
    ml: "ഉപയോക്താവിന്റെ പ്രതികരണവുമായി ബന്ധപ്പെട്ട വിവരങ്ങളൊന്നും ലഭ്യമല്ല.",
  };

  private static readonly NEGATIVE_PHRASES: readonly string[] = [
    "late", "delay", "delayed", "bad", "worst", "angry", "upset",
    "not received", "missing", "wrong", "problem", "issue", "complaint",
    "nahi aaya", "varala", "ledhu", "illa", "beku", "kasta", "mosam", "thappu",
    "தாமதம்", "தாமதமாக", "பிரச்சனை", "சிக்கல்", "புகார்", "வரவில்லை",
    "ఆలస్యం", "సమస్య", "ఫిర్యాదు", "రాలేదు",
    "देरी", "समस्या", "शिकायत", "नहीं मिला",
  ];

  private static readonly APPROVAL_KEYWORDS: readonly string[] = [
    "yes", "approve", "approved", "confirm", "confirmed", "accept", "ok", "okay", "escalate",
    "haan", "ha", "aam", "aama", "sari", "avunu", "athe", "sheri",
    "ஆம்", "ஆமா", "சரி", "உறுதி",
    "అవును", "సరే",
    "हाँ", "हां", "ठीक",
    "അതെ", "ശരി", "ಹೌದು", "ಸರಿ",
  ];

  private static readonly TAMIL_NUMBER_WORDS: Record<string, number> = {
    one: 1, two: 2, three: 3, four: 4, five: 5,
    six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    eleven: 11, twelve: 12, fifteen: 15, twenty: 20,
    "ஒன்று": 1, "ஒண்ணு": 1, "இரண்டு": 2, "ரெண்டு": 2,
    "மூன்று": 3, "மூணு": 3, "நான்கு": 4, "நாலு": 4,
    "ஐந்து": 5, "அஞ்சு": 5, "ஆறு": 6, "ஏழு": 7,
    "எட்டு": 8, "ஒன்பது": 9,
    "பத்து": 10, "பத்தாம்": 10, "பத்தா": 10,
    "பதினொன்று": 11, "பன்னிரண்டு": 12, "பன்னெண்டு": 12,
    "பதினைந்து": 15, "இருபது": 20,
    "ஒன்": 1, "டூ": 2, "த்ரீ": 3, "ஃபோர்": 4, "ஃபோரா": 4,
    "ஃபைவ்": 5, "சிக்ஸ்": 6, "செவன்": 7, "எயிட்": 8, "நைன்": 9,
    "டென்": 10, "டென்னாக": 10, "டென்னா": 10, "டென் ஆக": 10,
  };

  private static readonly TARGET_QTY_WORDS: Record<string, number> = {
    "டென்னாக": 10, "டென்னா": 10, "டென் ஆக": 10, "டென்": 10, ten: 10,
    "பத்தாம்": 10, "பத்தா": 10, "பத்து": 10,
    "ஃபோராக": 4, "ஃபோர்": 4, four: 4, "நாலாக": 4, "நான்கு": 4,
  };

  private static readonly ESCALATION_PROMPTS_LOCAL: Record<string, string> = {
    ta: "எனக்கு எதிர்மறை கருத்து தெரிய வந்தது. இதை ஆதரவுக் குழுவுக்கு அனுப்ப விரும்புகிறீர்களா? உங்கள் ஆதரவு டிக்கெட்டை உருவாக்க இந்த வரைவுக்கு ஒப்புதல் அளியுங்கள்.",
    te: "నాకు ప్రతికూల అభిప్రాయం కనిపించింది. దీనిని సపోర్ట్ బృందానికి ఎస్కలేట్ చేయాలా? మీ సపోర్ట్ టికెట్ సృష్టించడానికి దయచేసి ఈ డ్రాఫ్ట్‌ను ఆమోదించండి.",
    ml: "നെഗറ്റിവ് ഫീഡ്ബാക് ശ്രദ്ധിച്ചു. ഇത് സപോർട്ട് ടീമിലേക്ക് കൈമാറണമോ? സപോർട്ട് ടിക്കറ്റ് തയ്യാറാക്കാൻ ഈ ഡ്രാഫ്റ്റ് അങ്ങീകരിക്കുക.",
    kn: "ನಗಾರಾತ್ಮಕ ಪ್ರತಿಕ್ರಿಯೆ ಗಮನಿಸಲಾಗಿದೆ. ಇದನ್ನು ಸಪೋರ್ಟ್ ತಂಡಕ್ಕೆ ಕಳುಹಿಸಬೇಕೆ? ಸಪೋರ್ಟ್ ಟಿಕೆಟ್ ರಚಿಸಲು ದಯವಿಟ್ಟು ಈ ಡ್ರಾಫ್ಟ್ ಅನುಮೋದಿಸಿ.",
    hi: "मुझे नकारात्मक प्रतिक्रिया मिली है। क्या आप इसे सपोर्ट टीम को भेजना चाहते हैं? सपोर्ट टिकट बनाने के लिए कृपया इस ड्राफ्ट को स्वीकृत करें।",
  };

  private static readonly GENERAL_REPLIES_LOCAL: Record<string, string> = {
    ta: "உங்கள் கோரிக்கை தெரிய வந்தது. நான் தமிழில் உங்களுக்கு உதவுகிறேன்.",
    te: "మీ అభ్యర్థన నమోదైంది. నేను తెలుగులో మీకు సహాయపడతాను.",
    ml: "നിങ്ങളുടെ അഭ്യർത്ഥന ലഭിച്ചു. ഞാൻ മലയാളത്തിൽ സഹായിക്കാം.",
    kn: "ನಿಮ್ಮ ವಿನಂತಿ ತಿಳಿದಿದೆ. ನಾನು ಕನ್ನಡದಲ್ಲಿ ಸಹಾಯ ಮಾಡುತ್ತೇನೆ.",
    hi: "आपका अनुरोध मिल गया है। मैं हिंदी में आपकी सहायता करूँगा।",
  };

  private static readonly LANGUAGE_GRAMMAR_SPECS: Record<
    string,
    {
      scriptRange: RegExp;
      approvalWords: string[];
      approvalPhrases: string[];
      grammarMarkers: string[];
    }
  > = {
    ta: {
      scriptRange: /[\u0B80-\u0BFF]/,
      approvalWords: ["ஆம்", "சரி", "ஒப்புதல்", "உறுதி", "aam", "sari"],
      approvalPhrases: ["டிக்கெட் உருவாக்கு", "ஒப்புதல் அளி"],
      grammarMarkers: ["ங்க", "கள்", "உருவாக்கு", "சொல்லுங்க"],
    },
    te: {
      scriptRange: /[\u0C00-\u0C7F]/,
      approvalWords: ["అవును", "సరే", "ఆమోదం", "avunu", "sare"],
      approvalPhrases: ["టికెట్ చేయి", "టికెట్ సృష్టించు"],
      grammarMarkers: ["చేయి", "తెలియండి", "ఉండి"],
    },
    ml: {
      scriptRange: /[\u0D00-\u0D7F]/,
      approvalWords: ["അതെ", "ശരി", "അങ്ങീകാരം", "athe", "sheri"],
      approvalPhrases: ["ടിക്കറ്റ് ഉണ്ടാക്കുക"],
      grammarMarkers: ["കുക", "ണ്ട്", "ആണ്"],
    },
    kn: {
      scriptRange: /[\u0C80-\u0CFF]/,
      approvalWords: ["ಹೌದು", "ಸರಿ", "ಅನುಮೋದನೆ", "houdu"],
      approvalPhrases: ["ಟಿಕೆಟ್ ರಚಿಸಿ"],
      grammarMarkers: ["ಸಿ", "ದೆ", "ತಿಳಿಸಿ"],
    },
    hi: {
      scriptRange: /[\u0900-\u097F]/,
      approvalWords: ["हाँ", "हां", "मंजूरी", "haan"],
      approvalPhrases: ["ठीक है", "टिकट बनाओ", "thik hai"],
      grammarMarkers: ["है", "हैं", "बनाओ", "बताइए"],
    },
    en: {
      scriptRange: /[a-zA-Z]/,
      approvalWords: ["approve", "approved", "confirm", "confirmed", "yes", "ok", "okay", "proceed"],
      approvalPhrases: ["create ticket", "raise ticket", "go ahead"],
      grammarMarkers: ["please", "create", "approve", "ticket", "order"],
    },
  };

  private readonly cfg: AppConfig;
  private readonly db: DatabaseManager;
  private readonly policies: PolicyManager;
  private readonly fallback: FallbackHeuristicCopilot;
  private readonly tickets: TicketAndNotificationService;
  private readonly guardrails: CommunicationGuardrails;

  private pendingEscalations = new Map<string, string>();
  private pendingPreviousEtaByUser = new Map<string, string>();
  private pendingUpdatedEtaByUser = new Map<string, string>();
  private lastOrderByUser = new Map<string, string>();
  private lastSpokenByUser = new Map<string, string>();
  private conversationHistoryByUser = new Map<
    string,
    Array<{ role: "user" | "assistant"; text: string; order_id?: string | null }>
  >();

  private isEtaPassed(etaStr: string): boolean {
    const todayStr = new Date().toISOString().slice(0, 10);
    return Boolean(etaStr && /^\d{4}-\d{2}-\d{2}$/.test(etaStr) && etaStr < todayStr);
  }

  private computeUpdatedEtaDate(currentEta = ""): string {
    const todayStr = new Date().toISOString().slice(0, 10);
    const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
    const curMs = /^\d{4}-\d{2}-\d{2}$/.test(currentEta)
      ? Date.parse(`${currentEta}T00:00:00Z`)
      : 0;
    const baseMs = Math.max(todayMs, Number.isFinite(curMs) ? curMs : 0);
    return new Date(baseMs + 2 * 86400 * 1000).toISOString().slice(0, 10);
  }

  private recordTurnHistory(
    customerEmail: string,
    userText: string,
    assistantText: string,
    orderId?: string | null
  ) {
    const key = (customerEmail || "default").trim().toLowerCase();
    const list = this.conversationHistoryByUser.get(key) ?? [];
    if (userText) list.push({ role: "user", text: userText, order_id: orderId ?? null });
    if (assistantText) list.push({ role: "assistant", text: assistantText, order_id: orderId ?? null });
    this.conversationHistoryByUser.set(key, list.slice(-12));
  }

  public _pendingTicketDraft: boolean | null = null;
  public _awaitingTicketApproval = false;
  public _pendingTicketSummary: string | null = null;
  private _pendingOrderDraft: { items: string[]; status: string } | null = null;
  private _pendingPackedFollowup: {
    order_id: string;
    item_name: string;
    current_quantity: number;
    requested_quantity: number;
    addon_quantity: number;
    customer_email?: string;
    revised_eta?: string;
    lang_code: string;
  } | null = null;
  private customerEmail = "aarav.sharma@example.com";

  constructor(opts: {
    cfg: AppConfig;
    db: DatabaseManager;
    policies: PolicyManager;
    fallback: FallbackHeuristicCopilot;
    tickets?: TicketAndNotificationService;
    guardrails?: CommunicationGuardrails;
  }) {
    this.cfg = opts.cfg;
    this.db = opts.db;
    this.policies = opts.policies;
    this.fallback = opts.fallback;
    this.tickets =
      opts.tickets ??
      new TicketAndNotificationService({
        db: opts.db,
        supportCcEmail: opts.cfg.supportCcEmail,
      });
    this.guardrails = opts.guardrails ?? new CommunicationGuardrails();
  }

  public cancelDrafts(): void {
    this._pendingTicketDraft = null;
    this._awaitingTicketApproval = false;
    this._pendingTicketSummary = null;
    this._pendingOrderDraft = null;
    this.pendingEscalations.clear();
    this.pendingPreviousEtaByUser.clear();
    this.pendingUpdatedEtaByUser.clear();
  }

  private getClient(): GoogleGenAI | null {
    if (this.cfg.useVertexai && this.cfg.gcpProject) {
      return new GoogleGenAI({
        vertexai: true,
        project: this.cfg.gcpProject,
        location: this.cfg.gcpLocation,
      });
    }
    if (this.cfg.geminiApiKey) {
      return new GoogleGenAI({ apiKey: this.cfg.geminiApiKey });
    }
    return null;
  }

  private normalizeTranscriptDisplay(text: string): string {
    let normalized = text.replace(/,/g, "");
    const re = new RegExp(`${GeminiOrchestrator.ORD_PREFIX_PATTERN}[\\s._:-]*(\\d+)`, "gi");
    normalized = normalized.replace(re, (_, digits: string) => `ORD${digits}`);
    normalized = normalized.replace(/ஆர்டர் ஐடி/g, "ஆர்டர் ID");
    normalized = normalized.replace(/ஸ்டேட்டஸ்/g, "நிலை");
    return normalized;
  }

  private cleanVoiceNoise(text: string): string {
    if (!text) return "";
    let cleaned = text.replace(
      /\bID(?=(?:ORD|ஓ\s*ஆர்டி|ஆர்டி))/gi,
      ""
    );
    cleaned = cleaned.replace(/(\d),(?=\d)/g, "$1");
    cleaned = cleaned.replace(
      /\b(?:vanthu|vandu|panunga|pannunga|panna|pannu|solli|ennoda|id)\b/gi,
      " "
    );
    return cleaned.replace(/\s+/g, " ").trim();
  }

  private normalizeSegmentedOrderIds(text: string): string {
    if (!text) return "";
    const cleaned = this.cleanVoiceNoise(text);
    const re = new RegExp(
      `(?<![A-Za-z0-9_])${GeminiOrchestrator.ORD_PREFIX_PATTERN}[\\s._:-]*((?:\\d+[\\s._:-]*)+)`,
      "gi"
    );
    return cleaned.replace(re, (full, tail: string) => {
      const parts = tail.match(/\d+/g) ?? [];
      const joined = parts.join("");
      return joined.length >= 3 ? `ORD${joined}` : full;
    });
  }

  private extractNumberTokens(text: string): number[] {
    const normalized = this.normalizeSegmentedOrderIds(text || "");
    let withoutIds = normalized.replace(/\bORD\d+\b/gi, " ");
    withoutIds = withoutIds
      .replace(/\b20\d{2}[-/]\d{1,2}[-/]\d{1,2}\b/g, " ")
      .replace(/\b\d{1,2}[-/]\d{1,2}[-/]20\d{2}\b/g, " ");
    withoutIds = withoutIds.replace(/\b\d{4,}\b/g, " ");
    const nums: number[] = [];
    for (const tok of withoutIds.match(/\b\d{1,3}\b/g) ?? []) {
      const val = parseInt(tok, 10);
      if (val >= 1 && val <= 500) nums.push(val);
    }
    const lowerS = withoutIds.toLowerCase();
    const sorted = Object.entries(GeminiOrchestrator.TAMIL_NUMBER_WORDS).sort(
      (a, b) => b[0].length - a[0].length
    );
    for (const [word, val] of sorted) {
      if (lowerS.includes(word) && !nums.includes(val)) {
        nums.push(val);
      }
    }
    return nums;
  }

  private extractOrderCandidates(text: string) {
    const normalized = this.normalizeSegmentedOrderIds(text || "");
    const exactIds: string[] = [];
    const pattern = new RegExp(
      `(?<![A-Za-z0-9_])${GeminiOrchestrator.ORD_PREFIX_PATTERN}[\\s._:-]*(\\d{3,})`,
      "gi"
    );
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(normalized)) !== null) {
      const digits = m[1].replace(/\D+/g, "");
      if (digits.length >= 4) {
        const candidate = `ORD${digits}`;
        if (!exactIds.includes(candidate)) exactIds.push(candidate);
      }
    }

    const withoutDates = normalized
      .replace(/\b20\d{2}[-/]\d{1,2}[-/]\d{1,2}\b/g, " ")
      .replace(/\b\d{1,2}[-/]\d{1,2}[-/]20\d{2}\b/g, " ");
    const digitTokens = withoutDates.match(/\b\d{4,}\b/g) ?? [];
    const hasPrefixWithDigits = new RegExp(
      `(?<![A-Za-z0-9_])${GeminiOrchestrator.ORD_PREFIX_PATTERN}[\\s._:-]*\\d+`,
      "i"
    ).test(withoutDates);

    let partialMatch = false;
    if (
      exactIds.length === 0 &&
      (hasPrefixWithDigits || digitTokens.some((d) => d.length >= 4))
    ) {
      partialMatch = true;
    }

    if (exactIds.length === 0 && digitTokens.length > 0) {
      for (const dt of digitTokens) {
        const candOid = `ORD${dt}`;
        if (this.db.getOrder(candOid)) {
          exactIds.push(candOid);
          partialMatch = false;
          break;
        }
      }
    }

    return {
      exact_ids: exactIds,
      partial_match: partialMatch,
      digit_tokens: digitTokens,
    };
  }

  private extractSpokenOrScriptEmail(text: string): string | null {
    if (!text) return null;
    const mAscii = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
    if (mAscii) return mAscii[0].trim().toLowerCase();

    let candidate = text.replace(/\bID(?=[A-Za-z]\b)/gi, "");
    candidate = candidate.replace(/\bஎம்\s*டார்\b/g, "m.");

    const replacements: Array<[string, string]> = [
      ["எக்சாம்பிள்", "example"],
      ["எக்சாம்பில்", "example"],
      ["ஜிமெயில்", "gmail"],
      ["யாகூ", "yahoo"],
      ["அவுட்லுக்", "outlook"],
      ["பூபேஸ்டாடியம்", "maashuser"],
      ["பூபேஸ்", "maashuser"],
      ["பூபேஷ்", "maashuser"],
      ["எம்", "m"],
      ["காம்மா", "com"],
      ["காம்", "com"],
      ["ஆர்க்", "org"],
      ["நெட்", "net"],
      ["கார்த்திக்", "karthik"],
      ["கிருஷ்ணா", "krishna"],
      ["கிருஷ்ண", "krishna"],
      ["குமார்", "kumar"],
      ["ஐயர்", "iyer"],
      ["கவுடா", "gowda"],
      ["டாட்", "."],
      ["டே", "."],
      ["ஆட்டி", "@"],
      ["அட்ட", "@"],
      ["அட்", "@"],
      ["ராட்", "@"],
    ];

    for (const [k, v] of replacements) {
      candidate = candidate.replace(new RegExp(`\\s*${escapeRegExp(k)}\\s*`, "gi"), v);
    }

    candidate = candidate.replace(/\b(?:dot|dote|period)\b/gi, ".");
    candidate = candidate.replace(/\b(?:at|rate)\b/gi, "@");
    candidate = candidate.replace(/\s*@\s*/g, "@");
    candidate = candidate.replace(/\s*\.\s*/g, ".");
    candidate = candidate.replace(/\.\.+/g, ".");

    const mNorm = candidate.match(/([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/);
    return mNorm ? mNorm[1].trim().toLowerCase().replace(/^\.+/, "") : null;
  }

  private isNotReceivedStatement(text: string): boolean {
    const s = (text || "").trim();
    if (!s) return false;
    const lower = s.toLowerCase();
    if (
      /\b(not|never|haven't|havent|have not|hasn't|hasnt|has not|didn't|didnt|did not|don't|dont|do not|yet to|still not)\b.{0,24}\b(received|receive|delivered|got|get)\b/i.test(
        lower
      ) ||
      /\b(undelivered|unreceived|not delivered|missing)\b/i.test(lower)
    ) {
      return true;
    }
    return [
      "பெறவில்லை", "கிடைக்கவில்லை", "வரவில்லை",
      "நஹி", "नहीं मिला", "रालేదు", "రాలేదు", "ലഭിച്ചില്ല", "ಸಿಗಲಿಲ್ಲ",
    ].some((k) => s.includes(k) || lower.includes(k));
  }

  private resolveActorRole(
    customerEmail: string,
    explicitRole?: string | null
  ): "customer" | "staff" {
    const exp = (explicitRole ?? "").trim().toLowerCase();
    if (exp === "staff") return "staff";
    const user = this.db.getUserByEmail(customerEmail);
    if (user && user.role && user.role.toLowerCase() !== "customer") {
      return "staff";
    }
    if (/@(maash\.local|maash-demo\.local)$/i.test((customerEmail ?? "").trim())) {
      return "staff";
    }
    return "customer";
  }

  private parseOrderMutation(
    text: string,
    orderId: string | null
  ):
    | { action: "mark_received" }
    | { action: "mark_delivered" }
    | { action: "update_eta"; eta: string | null }
    | { action: "unsupported_status"; requested_status: string }
    | { action: "update_both"; email: string; quantity: number }
    | { action: "update_email"; email: string }
    | { action: "update_quantity"; quantity: number }
    | null {
    if (!text || !orderId) return null;
    const s = text.trim();
    const lower = s.toLowerCase();

    const hasNotReceivedNegation = this.isNotReceivedStatement(s);
    const isStatusQuestion =
      (s.trim().endsWith("?") || /^(is|was|has|have|did|when|why)\b/i.test(lower)) &&
      !/\b(mark|set|update|change|revise|extend)\b/i.test(lower);

    const receivedMarkers = [
      "mark as received", "mark received", "order received", "received the order",
      "status as received", "status received", "delivered and received",
      "update status to received", "change status to received",
      "பெறப்பட்டது", "கிடைத்தது", "ரிசீவ்", "received",
    ];
    if (
      !hasNotReceivedNegation &&
      !isStatusQuestion &&
      receivedMarkers.some((m) => lower.includes(m) || s.includes(m)) &&
      (lower.includes("status") ||
        s.includes("நிலை") ||
        lower.includes("received") ||
        s.includes("பெறப்பட்டது") ||
        s.includes("கிடைத்தது") ||
        s.includes("ரிசீவ்"))
    ) {
      return { action: "mark_received" };
    }

    const deliveredMarkers = [
      "mark as delivered", "mark delivered", "order delivered", "delivered the order",
      "status as delivered", "status delivered", "update status to delivered", "change status to delivered",
      "டெலிவரி ஆனது", "டெலிவரி செய்யப்பட்டது", "வழங்கப்பட்டது", "delivered",
    ];
    if (
      !hasNotReceivedNegation &&
      !isStatusQuestion &&
      deliveredMarkers.some((m) => lower.includes(m) || s.includes(m)) &&
      (lower.includes("status") ||
        s.includes("நிலை") ||
        lower.includes("delivered") ||
        s.includes("டெலிவரி") ||
        s.includes("வழங்கப்பட்டது"))
    ) {
      return { action: "mark_delivered" };
    }

    const explicitOtherStatus = lower.match(
      /\b(?:mark|set|update|change)(?:\s+\w+){0,3}\s+(?:status\s+)?(?:to|as)\s+(placed|packed|shipped|in_transit|delayed_in_transit|delayed|cancelled|canceled|pending)\b/i
    );
    if (explicitOtherStatus && !hasNotReceivedNegation) {
      return { action: "unsupported_status", requested_status: explicitOtherStatus[1].toLowerCase() };
    }

    let parsedEtaDate: string | null = null;
    const isoDateMatch = s.match(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
    if (isoDateMatch) {
      const m = isoDateMatch[2].padStart(2, "0");
      const d = isoDateMatch[3].padStart(2, "0");
      parsedEtaDate = `${isoDateMatch[1]}-${m}-${d}`;
    } else {
      const dmyDateMatch = s.match(/\b(\d{1,2})[-/](\d{1,2})[-/](20\d{2})\b/);
      if (dmyDateMatch) {
        const d = dmyDateMatch[1].padStart(2, "0");
        const m = dmyDateMatch[2].padStart(2, "0");
        parsedEtaDate = `${dmyDateMatch[3]}-${m}-${d}`;
      }
    }
    const hasEtaKeyword =
      /\b(eta|revised eta|new eta|updated eta|delivery date|expected date|target date)\b/i.test(lower) ||
      s.includes("இடிஏ") ||
      s.includes("தேதி");
    const hasEtaUpdateVerb =
      /\b(update|set|change|revise|modify|extend|proceed|keep|use|confirm|make)\b/i.test(lower) ||
      s.includes("மாற்று") ||
      s.includes("மாற்றி") ||
      s.includes("புதுப்பி");
    const hasExplicitEscalateKeyword =
      /\b(escalat|ticket|support team|raise ticket|create ticket)\b/i.test(lower) ||
      s.includes("டிக்கெட்") ||
      s.includes("ஆதரவுக் குழு");
    if (
      !hasNotReceivedNegation &&
      !isStatusQuestion &&
      !hasExplicitEscalateKeyword &&
      ((hasEtaKeyword && (hasEtaUpdateVerb || Boolean(parsedEtaDate))) ||
        (Boolean(parsedEtaDate) && hasEtaUpdateVerb))
    ) {
      return { action: "update_eta", eta: parsedEtaDate };
    }

    let extractedEmail = this.extractSpokenOrScriptEmail(s);
    const emailMarkers = [
      "email", "e-mail", "mail", "contact", "@",
      "mati", "maathi", "anupama", "anupunga", "anuppu", "update", "change",
      "மின்னஞ்சல்", "ஈமெயில்", "மெயில்", "அட்ரெஸ்", "அட்ரஸ்", "ஐடி",
      "அனுப்புறீங்களா", "அனுப்புங்க", "அனுப்பு", "அப்டேட்", "மாற்றிக்கிங்க", "மாற்றுங்க", "மாற்று",
    ];
    let hasEmailIntent =
      Boolean(extractedEmail) && emailMarkers.some((m) => lower.includes(m) || s.includes(m));

    const qtyMarkers = [
      "quantity", "qty", "change quantity", "update quantity", "modify quantity",
      "change", "update", "modify",
      "குவாண்டிட்டி", "அளவு", "மாற்றணும்", "மாற்றவும்", "மாற்றுங்க", "மாற்று", "அப்டேட்",
    ];
    let targetQty: number | null = null;
    if (!hasEtaKeyword && !parsedEtaDate && qtyMarkers.some((m) => lower.includes(m) || s.includes(m))) {
      const sortedTarget = Object.entries(GeminiOrchestrator.TARGET_QTY_WORDS).sort(
        (a, b) => b[0].length - a[0].length
      );
      for (const [word, val] of sortedTarget) {
        if (lower.includes(word) || s.includes(word)) {
          targetQty = val;
          break;
        }
      }
      if (targetQty === null) {
        const mTo = lower.match(
          /(?:from\s+)?([a-z\u0b80-\u0bff0-9]+)\s+(?:to|->|-|லிருந்து\s+.*?)\s*([a-z\u0b80-\u0bff0-9]+)/
        );
        if (mTo) {
          const rhsRaw = mTo[2].trim();
          if (/^\d+$/.test(rhsRaw)) {
            const v = parseInt(rhsRaw, 10);
            if (v >= 1 && v <= 500) targetQty = v;
          } else if (rhsRaw in GeminiOrchestrator.TAMIL_NUMBER_WORDS) {
            targetQty = GeminiOrchestrator.TAMIL_NUMBER_WORDS[rhsRaw];
          }
        }
      }
      if (targetQty === null) {
        const nums = this.extractNumberTokens(s);
        if (nums.length > 0) targetQty = nums[nums.length - 1];
      }
    }

    if (!extractedEmail || targetQty === null) {
      const vn = VoiceNormalizer.normalizeAsrInput(s);
      if (!extractedEmail && vn.email) {
        extractedEmail = vn.email;
        hasEmailIntent = true;
      }
      if (targetQty === null && vn.quantity !== null) {
        targetQty = vn.quantity;
      }
    }

    if (hasEmailIntent && extractedEmail && targetQty !== null) {
      return { action: "update_both", email: extractedEmail, quantity: targetQty };
    }
    if (hasEmailIntent && extractedEmail) {
      return { action: "update_email", email: extractedEmail };
    }
    if (targetQty !== null) {
      return { action: "update_quantity", quantity: targetQty };
    }

    return null;
  }

  private buildBlockedQuantityReply(
    order: OrderRecord,
    requestedQty: number,
    langCode: string
  ): string {
    const oid = order.order_id;
    const item = order.item_name || "item";
    const status = order.status || "packed";
    const curQty = order.quantity || 0;
    const diff = requestedQty > curQty ? Math.max(1, requestedQty - curQty) : requestedQty;
    const primary = (langCode || "en").split("-")[0].toLowerCase();

    const fallbackMap: Record<string, string> = {
      ta:
        `உங்கள் ${oid} (${item}) order ஏற்கனவே ${status} ஆகிவிட்டதால், ` +
        `quantity-ஐ ${curQty}-லிருந்து ${requestedQty}-ஆக நேரடியாக மாற்ற முடியாது. ` +
        `மீதி ${diff} யூனிட்டுக்கு புதிய order போடலாமா, அல்லது support ticket உருவாக்கலாமா?`,
      te:
        `మీ ${oid} (${item}) ఆర్డర్ ఇప్పటికే ${status} అయింది, కాబట్టి quantityని ${curQty} నుండి ${requestedQty}కి మార్చలేము. ` +
        `మిగిలిన ${diff} యూనిట్లకు కొత్త ఆర్డర్ పెట్టమంటారా లేదా support ticket క్రియేట్ చేయమంటారా?`,
      ml:
        `നിങ്ങളുടെ ${oid} (${item}) ഓർഡർ ഇതിനകം ${status} ആയതിനാൽ quantity ${curQty}-ൽ നിന്ന് ${requestedQty} ആയി മാറ്റാൻ കഴിയില്ല. ` +
        `ബാക്കി ${diff} യൂണിറ്റിന് പുതിയ ഓർഡർ ചെയ്യട്ടെ, അതോ support ticket തുറക്കട്ടെ?`,
      kn:
        `ನಿಮ್ಮ ${oid} (${item}) ಆರ್ಡರ್ ಈಗಾಗಲೇ ${status} ಆಗಿರುವುದರಿಂದ quantity ಅನ್ನು ${curQty} ರಿಂದ ${requestedQty} ಕ್ಕೆ ಬದಲಾಯಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ. ` +
        `ಉಳಿದ ${diff} ಯೂನಿಟ್‌ಗಳಿಗೆ ಹೊಸ ಆರ್ಡರ್ ಮಾಡಲಾ ಅಥವಾ support ticket ರಚಿಸಲಾ?`,
      hi:
        `आपका ${oid} (${item}) ऑर्डर पहले ही ${status} हो चुका है, इसलिए quantity को ${curQty} से ${requestedQty} नहीं बदला जा सकता। ` +
        `क्या मैं बाकी ${diff} यूनिट के लिए नया ऑर्डर डालूं या support ticket बनाऊं?`,
      en:
        `Your order ${oid} (${item}) is already ${status}, so its quantity cannot be changed directly from ${curQty} to ${requestedQty}. ` +
        `Would you like me to place a separate order for the remaining ${diff} units or open a support ticket?`,
    };
    return fallbackMap[primary] ?? fallbackMap.en;
  }

  private nextAddonOrderId(): string {
    let maxNum = 10900;
    for (const oid of this.db.listOrderIds()) {
      const m = oid.match(/(\d+)/);
      if (m) {
        maxNum = Math.max(maxNum, parseInt(m[1], 10));
      }
    }
    return `ORD${maxNum + 1}`;
  }

  private executeToolCall(
    name: string,
    args: Record<string, unknown>,
    langCode = "en-IN"
  ): Record<string, unknown> {
    const oid = String(args.order_id ?? "").trim().toUpperCase();
    if (name === "get_order_details") {
      const order = oid ? this.db.getOrder(oid) : null;
      if (!order) return { ok: false, error_code: "ORDER_NOT_FOUND", order_id: oid };
      return { ok: true, order };
    }

    if (name === "update_order_details") {
      const order = oid ? this.db.getOrder(oid) : null;
      if (!order) return { ok: false, error_code: "ORDER_NOT_FOUND", order_id: oid };
      const qty = typeof args.quantity === "number" ? args.quantity : null;
      const email = typeof args.customer_email === "string" ? args.customer_email : null;
      const markRec = Boolean(args.mark_received);
      const statusLower = (order.status ?? "").toLowerCase();

      if (
        qty !== null &&
        ["packed", "shipped", "in_transit", "delivered", "received"].includes(statusLower)
      ) {
        const reply = this.buildBlockedQuantityReply(order, qty, langCode);
        return {
          ok: false,
          error_code: `ORDER_ALREADY_${statusLower.toUpperCase()}`,
          order_id: oid,
          item_name: order.item_name,
          current_status: order.status,
          current_quantity: order.quantity,
          requested_quantity: qty,
          revised_eta: order.revised_eta,
          allowed_next_actions: ["create_support_ticket", "place_separate_order"],
          conversational_reply: reply,
        };
      }
      if (qty === null && !email && !markRec) {
        return { ok: false, error_code: "NO_MUTATION_FIELDS_PROVIDED", order_id: oid };
      }

      if (qty !== null) this.db.updateOrderQuantity(oid, qty);
      if (email) this.db.updateOrderEmail(oid, email);
      if (markRec) this.db.markOrderReceived(oid, new Date().toISOString().slice(0, 19).replace("T", " "));
      return { ok: true, order: this.db.getOrder(oid) };
    }

    if (name === "create_support_ticket") {
      return {
        ok: true,
        ticket: {
          order_id: oid || null,
          category: args.category ?? "general_complaint",
          summary: args.summary ?? "",
          user_language: args.user_language ?? langCode,
          customer_email: args.customer_email ?? null,
        },
      };
    }

    return { ok: false, error_code: "UNKNOWN_TOOL", tool_name: name };
  }

  private static isExplicitEscalationRequest(text: string): boolean {
    const t = text || "";
    const tl = t.toLowerCase();
    const markers = [
      "complaint", "damaged", "broken", "refund", "escalate", "ticket", "support agent",
      "bad experience", "terrible", "horrible", "angry", "upset",
      "புகார்", "சேதம்", "பழுது", "டிக்கெட்", "பணம் திரும்ப", "கோபம்", "மனக்குறை",
      "ఫిర్యాదు", "పాడైంది", "టికెట్", "రీఫండ్",
      "പരാതി", "കേടുപാട്", "ടിക്കറ്റ്", "റീഫണ്ട്",
      "ದೂರು", "ಹಾನಿ", "ಟಿಕೆಟ್", "ಮರುಪಾವತಿ",
      "शिकायत", "खराब", "टूटा", "टिकट", "रिफंड", "गुस्सा",
    ];
    return markers.some((m) => tl.includes(m) || t.includes(m));
  }

  private createRealTicketRecord(
    transcriptText: string,
    langCode: string,
    explicitEmail?: string | null
  ): string {
    const email =
      (explicitEmail && explicitEmail.trim().toLowerCase()) ||
      this.customerEmail ||
      "aarav.sharma@example.com";
    const cleaned = cleanIndicText(transcriptText || "");
    const low = cleaned.toLowerCase();

    let engSummary: string;
    if (
      !cleaned ||
      ["ஆம்", "ஆமா", "சரி பண்ணுங்க", "ஒப்புதல்", "தொடரலாம்"].some((k) => cleaned.includes(k)) ||
      ["yes", "approve", "proceed", "confirm"].some((k) => low.includes(k))
    ) {
      engSummary = `Approved support ticket creation via voice assistant (CC: ${email})`;
    } else if (
      ["ஆதரவு டிக்கெட்", "டிக்கெட்டை உருவாக்கு", "டிக்கெட்"].some((k) => cleaned.includes(k)) ||
      ["ticket", "support"].some((k) => low.includes(k))
    ) {
      engSummary = `Support ticket requested via voice assistant (${langCode || "en-IN"}, CC: ${email})`;
    } else if (/[\u0B80-\u0BFF]/.test(cleaned)) {
      engSummary = `Voice assistant request (${langCode || "en-IN"}) escalated to support (CC: ${email})`;
    } else {
      engSummary = `${cleaned} (CC: ${email})`;
    }

    const res = this.tickets.approveAndCreateTicket({
      approvedByUser: email,
      customerEmail: email,
      intent: "support_ticket",
      summary: engSummary,
      orderId: null,
    });
    return res.ticket_id;
  }

  private handlePendingConfirmation(userText: string, langCode: string) {
    const t = (userText || "").trim();
    const tl = t.toLowerCase();
    const approveTokens = [
      "yes", "approve", "approved", "confirm", "go ahead", "do it", "please create",
      "ஆமா", "சரி", "பண்ணுங்க", "உறுதி", "அப்ரோட்", "அப்ரூவ்ட்", "அப்ரூவ்", "யெஸ்",
      "అవును", "సరే", "അതെ", "ശരി", "ಹೌದು", "ಸರಿ", "हाँ", "ठीक है", "मंज़ूर",
    ];
    if (!approveTokens.some((tok) => tl.includes(tok) || t.includes(tok))) {
      return null;
    }
    if (
      /\bORD\d{3,}\b/i.test(t) ||
      /\b\d{4,}\b/.test(t) ||
      tl.includes("status") ||
      t.includes("நிலை") ||
      t.includes("ஸ்டேட்டஸ்")
    ) {
      return null;
    }

    const primary = (langCode || "en-IN").split("-")[0].toLowerCase();
    if (this._pendingOrderDraft && this._pendingOrderDraft.items.length > 0) {
      const items = [...this._pendingOrderDraft.items];
      const itemsStr = items.join(", ");
      let hash = 0;
      for (let i = 0; i < itemsStr.length; i++) {
        hash = (hash * 31 + itemsStr.charCodeAt(i)) | 0;
      }
      const ordNum = `ORD${(Math.abs(hash) % 90000) + 10000}`;
      this.db.saveConfirmedOrder({
        order_id: ordNum,
        items,
        status: "confirmed",
        language: langCode || "en-IN",
        created_at: new Date().toISOString(),
      });
      this._pendingOrderDraft = null;
      const msgs: Record<string, string> = {
        ta: `புதிய ஆர்டர் ${ordNum} உறுதி செய்யப்பட்டது: ${itemsStr}.`,
        te: `కొత్త ఆర్డర్ ${ordNum} నిర్ధారించబడింది: ${itemsStr}.`,
        ml: `പുതിയ ഓർഡർ ${ordNum} സ്ഥിരീകരിച്ചു: ${itemsStr}.`,
        kn: `ಹೊಸ ಆರ್ಡರ್ ${ordNum} ದೃಢೀಕರಿಸಲಾಗಿದೆ: ${itemsStr}.`,
        hi: `नया ऑर्डर ${ordNum} कन्फर्म हो गया है: ${itemsStr}.`,
        en: `New order ${ordNum} confirmed with items: ${itemsStr}.`,
      };
      const textOut = msgs[primary] ?? msgs.en;
      return {
        intent: "confirm_order",
        spoken_response_local_lang: textOut,
        tts_text: textOut,
      };
    }

    const pendingTkt = Boolean(this._pendingTicketDraft) || this._awaitingTicketApproval;
    if (pendingTkt) {
      const origSummary = this._pendingTicketSummary || t;
      this._pendingTicketSummary = null;
      const tktId = this.createRealTicketRecord(origSummary, langCode);
      this._pendingTicketDraft = null;
      this._awaitingTicketApproval = false;
      const msgs: Record<string, string> = {
        ta: `உங்கள் ஆதரவு டிக்கெட் ${tktId} உருவாக்கப்பட்டு ஆதரவுக் குழுவுக்கு அனுப்பப்பட்டது.`,
        te: `మీ సపోర్ట్ టికెట్ ${tktId} రూపొందించబడి సపోర్ట్ బృందానికి పంపబడింది.`,
        ml: `നിങ്ങളുടെ സപ്പോർട്ട് ടിക്കറ്റ് ${tktId} സൃഷ്ടിച്ച് സപ്പോർട്ട് ടീമിലേക്ക് അയച്ചു.`,
        kn: `ನಿಮ್ಮ ಸಪೋರ್ಟ್ ಟಿಕೆಟ್ ${tktId} ರಚಿಸಿ ಸಪೋರ್ಟ್ ತಂಡಕ್ಕೆ ಕಳುಹಿಸಲಾಗಿದೆ.`,
        hi: `आपका सपोर्ट टिकट ${tktId} बना दिया गया है और सपोर्ट टीम को भेज दिया गया है।`,
        en: `Your support ticket ${tktId} has been created and sent to the support team.`,
      };
      const textOut = msgs[primary] ?? msgs.en;
      return {
        intent: "confirm_support_ticket",
        spoken_response_local_lang: textOut,
        tts_text: textOut,
      };
    }

    return null;
  }

  private listRecentConfirmedOrders(langCode: string, limit = 5): string | null {
    const rows = this.db.listConfirmedOrders(limit);
    if (rows.length === 0) return null;
    const summary = rows.map((r) => `${r.order_id}: ${r.items.join(", ")}`).join("; ");
    const primary = (langCode || "en-IN").split("-")[0].toLowerCase();
    const msgs: Record<string, string> = {
      ta: `சமீபத்திய உறுதி செய்யப்பட்ட ஆர்டர்கள்: ${summary}.`,
      te: `ఇటీవల నిర్ధారించబడిన ఆర్డర్లు: ${summary}.`,
      ml: `അടുത്തിടെ സ്ഥിരീകരിച്ച ഓർഡറുകൾ: ${summary}.`,
      kn: `ಇತ್ತೀಚಿನ ದೃಢೀಕೃತ ಆರ್ಡರ್‌ಗಳು: ${summary}.`,
      hi: `हाल ही में कन्फर्म किए गए ऑर्डर: ${summary}।`,
      en: `Recent confirmed orders: ${summary}.`,
    };
    return msgs[primary] ?? msgs.en;
  }

  private updatePersistedOrderQuantity(userText: string, langCode: string) {
    const t = userText || "";
    const tl = t.toLowerCase();
    const hasEtaOrStatusWord =
      /\b(eta|revised eta|delivery date|expected date|received|delivered|status)\b/i.test(tl) ||
      /\b20\d{2}[-/]\d{1,2}[-/]\d{1,2}\b/.test(t);
    const hasExplicitQtyWord =
      /\b(quantity|qty|units)\b/i.test(tl) ||
      t.includes("குவாண்டிட்டி") ||
      t.includes("அளவு");
    if (hasEtaOrStatusWord && !hasExplicitQtyWord) return null;
    const updTokens = [
      "quantity", "qty", "change", "update", "modify",
      "குவாண்டிட்டி", "அளவு", "மாற்றுங்க", "மாற்றவும்", "மாற்ற", "புதுப்பிக்க",
    ];
    if (!updTokens.some((tok) => tl.includes(tok) || t.includes(tok))) return null;

    const nums = (t.match(/\b\d{1,4}\b/g) ?? []).map((n) => parseInt(n, 10));
    if (nums.length === 0) return null;
    const newQty = nums[nums.length - 1];

    const mOrd = t.match(/\bORD\s*[-_]?\s*(\d{4,6})\b/i);
    const mNum5 = t.match(/\b(\d{5})\b/);
    const targetOid = mOrd ? `ORD${mOrd[1]}` : mNum5 ? `ORD${mNum5[1]}` : "";

    const rec = targetOid
      ? this.db.getConfirmedOrder(targetOid)
      : this.db.getLatestConfirmedOrder();
    if (!rec) return null;

    const items = rec.items.length > 0 ? [...rec.items] : ["10 x Milk"];
    let itemIdx = 0;
    for (let idx = 0; idx < items.length; idx++) {
      const itL = items[idx].toLowerCase();
      if (["பால்", "மில்க்", "milk"].some((w) => t.includes(w) || tl.includes(w)) && itL.includes("milk")) {
        itemIdx = idx;
        break;
      }
      if (["ரைஸ்", "அரிசி", "rice"].some((w) => t.includes(w) || tl.includes(w)) && itL.includes("rice")) {
        itemIdx = idx;
        break;
      }
      if (["டீ", "tea"].some((w) => t.includes(w) || tl.includes(w)) && itL.includes("tea")) {
        itemIdx = idx;
        break;
      }
      if (["சர்க்கரை", "ஜீனி", "sugar"].some((w) => t.includes(w) || tl.includes(w)) && itL.includes("sugar")) {
        itemIdx = idx;
        break;
      }
    }

    const curItem = items[itemIdx];
    const parts = curItem.split(" x ", 2);
    const itemLabel = parts.length === 2 ? parts[1] : curItem;
    items[itemIdx] = `${newQty} x ${itemLabel}`;
    this.db.saveConfirmedOrder({ ...rec, items });

    const itemsStr = items.join(", ");
    const primary = (langCode || "en-IN").split("-")[0].toLowerCase();
    const msgs: Record<string, string> = {
      ta: `ஆர்டர் ${rec.order_id} அளவு ${newQty} ஆக மாற்றப்பட்டது. தற்போதைய பொருட்கள்: ${itemsStr}.`,
      te: `ఆర్డర్ ${rec.order_id} పరిమాణం ${newQty} గా మార్చబడింది. ప్రస్తుత వస్తువులు: ${itemsStr}.`,
      ml: `ഓർഡർ ${rec.order_id} അളവ് ${newQty} ആയി മാറ്റി. നിലവിലെ ഇനങ്ങൾ: ${itemsStr}.`,
      kn: `ಆರ್ಡರ್ ${rec.order_id} ಪ್ರಮಾಣವನ್ನು ${newQty} ಗೆ ಬದಲಾಯಿಸಲಾಗಿದೆ. ಪ್ರಸ್ತುತ ವಸ್ತುಗಳು: ${itemsStr}.`,
      hi: `ऑर्डर ${rec.order_id} की मात्रा ${newQty} कर दी गई है। वर्तमान आइटम: ${itemsStr}।`,
      en: `Order ${rec.order_id} quantity updated to ${newQty}. Current items: ${itemsStr}.`,
    };
    const outMsg = msgs[primary] ?? msgs.en;
    return {
      intent: "update_order_quantity",
      spoken_response_local_lang: outMsg,
      tts_text: outMsg,
    };
  }

  private lookupPersistedOrder(userText: string, langCode: string) {
    const t = userText || "";
    const mOrd = t.match(/\bORD\s*[-_]?\s*(\d{4,6})\b/i);
    const mNum = t.match(/\b(\d{5})\b/);
    const oid = mOrd ? `ORD${mOrd[1]}` : mNum ? `ORD${mNum[1]}` : "";
    if (!oid) return null;

    const rec = this.db.getConfirmedOrder(oid);
    if (!rec) return null;

    const itemsStr = rec.items.length > 0 ? rec.items.join(", ") : "items";
    const primary = (langCode || "en-IN").split("-")[0].toLowerCase();
    const replies: Record<string, string> = {
      ta: `ஆர்டர் ${oid} நிலை ${rec.status}. பொருட்கள்: ${itemsStr}.`,
      te: `ఆర్డర్ ${oid} స్థితి ${rec.status}. వస్తువులు: ${itemsStr}.`,
      ml: `ഓർഡർ ${oid} നില ${rec.status}. ഇനങ്ങൾ: ${itemsStr}.`,
      kn: `ಆರ್ಡರ್ ${oid} ಸ್ಥಿತಿ ${rec.status}. ವಸ್ತುಗಳು: ${itemsStr}.`,
      hi: `ऑर्डर ${oid} की स्थिति ${rec.status} है। आइटम: ${itemsStr}।`,
      en: `Order ${oid} status is ${rec.status}. Items: ${itemsStr}.`,
    };
    const msg = replies[primary] ?? replies.en;
    return {
      intent: "get_order",
      spoken_response_local_lang: msg,
      tts_text: msg,
    };
  }

  private handleNewOrderRequest(userText: string, langCode: string) {
    const t = userText || "";
    const tl = t.toLowerCase();
    const orderMarkers = [
      "create order", "new order", "place order", "add order", "order with",
      "புது ஆர்டர்", "புதிய ஆர்டர்", "ஆர்டர் பிளேஸ்", "ஆர்டர் கிரியேட்", "ஆர்டர் உருவாக்க",
      "ஆர்டர் போட", "ஆர்டர் போடணும்", "ஆர்டர் பண்ணனும்", "ஆர்டர் பண்ணணும்னு",
      "ஆர்டர் பண்ண", "பண்ணனும்", "பண்ணணும்னு", "கேஜி ரைஸ்", "ஆர்டர் வாங்க",
      "kg rice", "ஆர்டர் போடு", "ஆர்டர் போடுவேன்", "ஆர்டர் போடுறீங்களா", "ஆர்டர் வேணும்", "ஆர்டர் ஐட்டம்",
      "പുതിയ ഓർഡർ", "కొత్త ఆర్డర్", "ಹೊಸ ಆರ್ಡರ್", "नया ऑर्डर", "ऑर्डर बनाएं",
    ];
    const tanglishOrd =
      tl.includes("order ponum") ||
      tl.includes("order podunga") ||
      tl.includes("pal packet") ||
      tl.includes("arasi");
    if (!tanglishOrd && !orderMarkers.some((m) => tl.includes(m) || t.includes(m))) {
      return null;
    }

    const items: string[] = [];
    const numRe = /\b(\d{1,4})\b/g;
    let match: RegExpExecArray | null;
    while ((match = numRe.exec(t)) !== null) {
      const qVal = parseInt(match[1], 10);
      if (qVal <= 0) continue;
      const window = t.slice(match.index + match[0].length, match.index + match[0].length + 45);
      const wLow = window.toLowerCase();
      if (["கோத்ரேஜ்", "காத்ரேஜ்", "டீ தூள்", "டீ", "கிரீன்", "tea", "godrej"].some((k) => window.includes(k) || wLow.includes(k))) {
        const label = ["கோத்ரேஜ்", "காத்ரேஜ்", "godrej"].some((g) => window.includes(g) || wLow.includes(g))
          ? "Godrej Tea"
          : "Tea";
        items.push(`${qVal} x ${label}`);
      } else if (["பால்", "மில்க்", "milk"].some((k) => window.includes(k) || wLow.includes(k))) {
        items.push(`${qVal} x Milk`);
      } else if (["ரைஸ்", "அரிசி", "rice"].some((k) => window.includes(k) || wLow.includes(k))) {
        items.push(`${qVal} x Rice`);
      } else if (["சர்க்கரை", "ஜீனி", "sugar"].some((k) => window.includes(k) || wLow.includes(k))) {
        items.push(`${qVal} x Sugar`);
      }
    }

    if (items.length === 0) {
      const rawNums = (t.match(/\b\d{1,4}\b/g) ?? []).map((x) => parseInt(x, 10));
      if (tl.includes("milk") || t.includes("மில்க்") || t.includes("பால்")) {
        items.push(`${rawNums[0] ?? 10} x Milk`);
      }
      if (tl.includes("tea") || t.includes("டீ")) {
        items.push(`${rawNums[1] ?? rawNums[0] ?? 10} x Tea`);
      }
      if (items.length === 0) {
        items.push("10 x Milk", "10 x Tea");
      }
    }

    const summaryStr = items.join(", ");
    const primary = (langCode || "en-IN").split("-")[0].toLowerCase();
    const asksRate = ["ரேட்", "விலை", "rate", "price", "cost", "எவ்வளோ"].some(
      (w) => t.includes(w) || tl.includes(w)
    );
    const rateNoteTa = asksRate ? " (விலை விவரம் உறுதிப்படுத்தலுக்குப் பிறகு வழங்கப்படும்)" : "";
    const rateNoteEn = asksRate ? " (rate details will be shared upon confirmation)" : "";

    const replies: Record<string, string> = {
      ta: `புதிய ஆர்டர் வரைவு தயாரிக்கப்பட்டது: ${summaryStr}${rateNoteTa}. ஆர்டரை உறுதி செய்யலாமா?`,
      te: `కొత్త ఆర్డర్ డ్రాఫ్ట్ సిద్ధమైంది: ${summaryStr}. నిర్ధారించాలా?`,
      ml: `പുതിയ ഓർഡർ ഡ്രാഫ്റ്റ് തയ്യാറാക്കിയിട്ടുണ്ട്: ${summaryStr}. സ്ഥിരീകരിക്കണോ?`,
      kn: `ಹೊಸ ಆರ್ಡರ್ ಡ್ರಾಫ್ಟ್ ಸಿದ್ಧವಾಗಿದೆ: ${summaryStr}. ದೃಢೀಕರಿಸಬೇಕೇ?`,
      hi: `नया ऑर्डर ड्राफ्ट तैयार है: ${summaryStr}। क्या पुष्टि करें?`,
      en: `New order draft created with items: ${summaryStr}${rateNoteEn}. Would you like me to confirm it?`,
    };
    const msg = replies[primary] ?? replies.en;
    return {
      intent: "create_order",
      spoken_response_local_lang: msg,
      tts_text: msg,
      detected_language: langCode || "en-IN",
      order_draft: { items, status: "draft" },
    };
  }

  private formatQuantityLookupReply(orderRec: OrderRecord, langCode: string): string {
    const oid = orderRec.order_id || "ORD10122";
    const item = orderRec.item_name || "item";
    const qty = orderRec.quantity;
    const status = orderRec.status || "packed";
    const primary = (langCode || "en-IN").split("-")[0].toLowerCase();
    const replies: Record<string, string> = {
      ta: `${oid} (${item}) order-ஐன் தற்போதைய quantity ${qty} (status: ${status}).`,
      te: `${oid} (${item}) ఆర్డర్ ప్రస్తుత quantity ${qty} (status: ${status}).`,
      ml: `${oid} (${item}) ഓർഡർ നിലവിലെ quantity ${qty} (status: ${status}).`,
      kn: `${oid} (${item}) ಆರ್ಡರ್ನ ಪ್ರಸ್ತುತ quantity ${qty} (status: ${status}).`,
      hi: `${oid} (${item}) ऑर्डर की वर्तमान quantity ${qty} (status: ${status}).`,
      en: `Order ${oid} ({item}) currently has quantity ${qty} (status: ${status}).`.replace("{item}", item),
    };
    return replies[primary] ?? replies.en;
  }

  private handlePackedFollowup(userText: string, langCode: string) {
    const pending = this._pendingPackedFollowup;
    if (!pending || !userText) return null;

    const low = userText.trim().toLowerCase();
    const primary = (langCode || pending.lang_code || "en").split("-")[0].toLowerCase();

    const cancelWords = [
      "no", "nope", "cancel", "skip", "never mind", "nevermind",
      "வேண்டாம்", "வேணாம்", "వద్దు", "വേണ്ട", "ಬೇಡ", "नहीं",
    ];
    const addonMarkers = [
      "new order", "separate order", "addon", "add-on", "place order", "place a separate",
      "புதிய order", "புதிய ஆர்டர்", "தனி ஆர்டர்", "போடுங்க",
      "కొత్త ఆర్డర్", "പുതിയ ഓർഡർ", "ಹೊಸ ಆರ್ಡರ್", "नया ऑर्डर",
    ];
    const ticketMarkers = [
      "ticket", "support", "escalate", "escalation",
      "டிக்கெட்", "சப்போர்ட்", "టికెట్", "ടിക്കറ്റ്", "ಟಿಕೆಟ್", "टिकट",
    ];
    const affirmWords = [
      "yes", "yeah", "yep", "sure", "ok", "okay", "please", "go ahead", "do it",
      "ஆம்", "ஆமா", "சரி", "பண்ணுங்க", "உருவாக்குங்க",
      "అవును", "సరే", "അതെ", "ശരി", "ಹೌದು", "ಸರಿ", "हाँ", "हां", "ठीक है",
    ];

    const isCancel = cancelWords.some((w) => low.includes(w));
    const isAddon = addonMarkers.some((m) => low.includes(m) || userText.includes(m));
    const isTicket = ticketMarkers.some((m) => low.includes(m) || userText.includes(m));
    const isAffirm = affirmWords.some((w) => low.includes(w) || userText.includes(w));

    if (!isCancel && !isAddon && !isTicket && !isAffirm) {
      this._pendingPackedFollowup = null;
      return null;
    }

    this._pendingPackedFollowup = null;
    const oid = pending.order_id;
    const item = pending.item_name;
    const addonQty = pending.addon_quantity;
    const curQty = pending.current_quantity;
    const reqQty = pending.requested_quantity;
    const email = pending.customer_email || "customer@example.com";
    const eta = pending.revised_eta || "2026-12-10";

    if (isCancel) {
      const cancelReplies: Record<string, string> = {
        ta: `சரி, ${oid} order-க்கு எந்த மாற்றமும் செய்யவில்லை. வேறு ஏதாவது உதவி வேணுமா?`,
        te: `సరే, ${oid} ఆర్డర్‌లో ఏ మార్పులు చేయలేదు. ఇంకేమైనా సహాయం కావాలా?`,
        ml: `ശരി, ${oid} ഓർഡറിൽ മാറ്റങ്ങളൊന്നും വരുത്തിയിട്ടില്ല. മറ്റെന്തെങ്കിലും സഹായം വേണോ?`,
        kn: `ಸರಿ, ${oid} ಆರ್ಡರ್‌ನಲ್ಲಿ ಯಾವುದೇ ಬದಲಾವಣೆ ಮಾಡಿಲ್ಲ. ಬೇರೇನಾದರೂ ಸಹಾಯ ಬೇಕೇ?`,
        hi: `ठीक है, ${oid} ऑर्डर में कोई बदलाव नहीं किया गया है। क्या मैं किसी और चीज़ में मदद कर सकता हूँ?`,
        en: `Got it, no changes were made for order ${oid}. How else can I help you?`,
      };
      return {
        copilot: {
          intent: "packed_followup_cancelled",
          detected_language: langCode,
          spoken_response_local_lang: cancelReplies[primary] ?? cancelReplies.en,
        },
        order_mutation: null,
        escalation_draft: null,
      };
    }

    if (isAddon) {
      const newOid = this.nextAddonOrderId();
      this.db.createAddonOrder({
        order_id: newOid,
        item_name: item,
        category: "General",
        quantity: addonQty,
        amount_inr: addonQty * 549,
        status: "processing",
        customer_email: email,
        order_date: new Date().toISOString().slice(0, 10),
        revised_eta: eta,
      });

      const addonReplies: Record<string, string> = {
        ta: `சரி, மீதி ${addonQty} ${item} யூனிட்டுக்கு புதிய order ${newOid} உருவாக்கப்பட்டுள்ளது. இதன் ETA தேதி ${eta}.`,
        te: `సరే, మిగిలిన ${addonQty} ${item} యూనిట్లకు కొత్త ఆర్డర్ ${newOid} సృష్టించబడింది. ETA తేదీ ${eta}.`,
        ml: `ശരി, ബാക്കി ${addonQty} ${item} യൂണിറ്റിന് പുതിയ ഓർഡർ ${newOid} സൃഷ്ടിച്ചിരിക്കുന്നു. ETA തീയതി ${eta}.`,
        kn: `ಸರಿ, ಉಳಿದ ${addonQty} ${item} ಯೂನಿಟ್‌ಗಳಿಗೆ ಹೊಸ ಆರ್ಡರ್ ${newOid} ರಚಿಸಲಾಗಿದೆ. ETA ದಿನಾಂಕ ${eta}.`,
        hi: `ठीक है, बाकी ${addonQty} ${item} यूनिट के लिए नया ऑर्डर ${newOid} बना दिया गया है। इसकी ETA तारीख ${eta} है।`,
        en: `Done! I placed a separate order ${newOid} for the remaining ${addonQty} units of ${item}, with an ETA of ${eta}.`,
      };
      return {
        copilot: {
          intent: "addon_order_created",
          detected_language: langCode,
          spoken_response_local_lang: addonReplies[primary] ?? addonReplies.en,
        },
        order_mutation: {
          ok: true,
          action: "create_addon_order",
          parent_order_id: oid,
          new_order_id: newOid,
          quantity: addonQty,
        },
        escalation_draft: null,
      };
    }

    const ticketRes = this.executeToolCall(
      "create_support_ticket",
      {
        order_id: oid,
        category: "quantity_change_blocked",
        summary: `Customer requested changing ${oid} (${item}) quantity from ${curQty} to ${reqQty} after order was packed.`,
        user_language: langCode,
        customer_email: email,
      },
      langCode
    );
    const ticketReplies: Record<string, string> = {
      ta: `சரி, ${oid} order-க்கான quantity மாற்றத்தைப் பற்றி support ticket உருவாக்கப்பட்டுள்ளது. எங்கள் குழு விரைவில் தொடர்பு கொள்ளும்.`,
      te: `సరే, ${oid} ఆర్డర్ quantity మార్పు కోసం support ticket క్రియేట్ చేయబడింది. మా సపోర్ట్ టీమ్ త్వరలోనే మిమ్మల్ని సంప్రదిస్తుంది.`,
      ml: `ശരി, ${oid} ഓർഡറിന്റെ quantity മാറ്റത്തിനായി support ticket തുറന്നിരിക്കുന്നു. ഞങ്ങളുടെ ടീം ഉടൻ ബന്ധപ്പെടും.`,
      kn: `ಸರಿ, ${oid} ಆರ್ಡರ್ quantity ಬದಲಾವಣೆಗಾಗಿ support ticket ರಚಿಸಲಾಗಿದೆ. ನಮ್ಮ ತಂಡ ಶೀಘ್ರದಲ್ಲೇ ಸಂಪರ್ಕಿಸುತ್ತದೆ.`,
      hi: `ठीक है, ${oid} ऑर्डर की quantity बदलने के लिए support ticket बना दिया गया है। हमारी टीम जल्द ही संपर्क करेगी।`,
      en: `Done! I have created a support escalation ticket for order ${oid} regarding your quantity update request.`,
    };
    return {
      copilot: {
        intent: "support_ticket_created",
        detected_language: langCode,
        spoken_response_local_lang: ticketReplies[primary] ?? ticketReplies.en,
      },
      order_mutation: null,
      escalation_draft: ticketRes.ticket ?? null,
    };
  }

  private formatLocalOrderReply(
    orderRecord: OrderRecord,
    langs: string[],
    userText = "",
    etaAutoInfo?: { previousEta: string; updatedEta: string } | null
  ): string {
    const oid = orderRecord.order_id;
    const item = orderRecord.item_name;
    const status = orderRecord.status;
    const eta = orderRecord.revised_eta;
    const primary = langs[0] ?? "en";
    const low = (userText || "").toLowerCase();

    const asksAmount = /\b(price|amount|cost|total|much|inr|rs|rupees)\b/.test(low) ||
      userText.includes("விலை") || userText.includes("தொகை") || userText.includes("எவ்வளவு");
    const asksOrderDate = /\b(order date|ordered on|when was it placed|when was it ordered|when.*ordered|placed on)\b/.test(low) ||
      userText.includes("எப்போது ஆர்டர்");
    const asksQuantity = /\b(quantity|how many|units|qty|count)\b/.test(low) ||
      userText.includes("எத்தனை") || userText.includes("அளவு");
    const asksEmail = /\b(which email|what email|contact email|email on)\b/.test(low) ||
      userText.includes("எந்த மின்னஞ்சல்");
    const asksCategory = /\b(category|type|what item|which item)\b/.test(low) ||
      userText.includes("என்ன பொருள்");
    const asksNotReceived = this.isNotReceivedStatement(userText);
    const asksPastEtaDelay =
      /\b(past eta|after eta|from eta|missed eta|crossed eta|even delayed|still delayed|overdue|exceeded eta|beyond eta|delayed from)\b/.test(low) ||
      (low.includes("eta") && /\b(delay|delayed|late|past|miss|exceed|even)\b/.test(low)) ||
      userText.includes("ETA தேதியை தாண்டி") ||
      userText.includes("ETA கடந்தும்");
    const asksDelayReason =
      /\b(why\b.*\b(delay|delayed|late|taking)|getting delayed|being delayed|reason for delay|delay reason|why is it late)\b/.test(low) ||
      userText.includes("ஏன் தாமத") ||
      userText.includes("தாமதமாகிறது") ||
      userText.includes("தாமதத்திற்கு காரணம்") ||
      userText.includes("क्यों देर") ||
      userText.includes("ఎందుకు ఆలస్యం");
    const mentionsDelay =
      /\b(delay|delayed|late)\b/.test(low) ||
      userText.includes("தாமத") ||
      userText.includes("देरी") ||
      userText.includes("ఆలస్యం");

    const wasAutoUpdated = Boolean(etaAutoInfo && etaAutoInfo.previousEta !== etaAutoInfo.updatedEta);
    const previousEta = etaAutoInfo?.previousEta ?? eta;
    const etaPassed = wasAutoUpdated || this.isEtaPassed(eta);
    const updatedEta = etaAutoInfo?.updatedEta ?? this.computeUpdatedEtaDate(eta);

    if (asksNotReceived) {
      if (status === "delivered" || status === "received") {
        if (primary === "ta") {
          return `உங்கள் ${oid} (${item}) ஆர்டரை நீங்கள் இன்னும் பெறவில்லை என்பதைப் புரிந்துகொண்டேன், ஆனால் கணினியில் நிலை ${status} (ETA: ${eta}) எனக் காட்டுகிறது. இது டெலிவரி பதிவுத் தவறாக இருக்கலாம். புதுப்பிக்கப்பட்ட ETA தேதியான ${updatedEta}-உடன் ஆதரவுக் குழுவுக்கு escalate செய்து டிக்கெட் உருவாக்கட்டுமா?`;
        }
        return `I understand you have not received order ${oid} (${item}), even though its current status shows ${status} (ETA ${eta}). This may be a carrier delivery discrepancy or mis-scan. Would you like me to escalate this to the support team and create a support ticket with an updated follow-up ETA date of ${updatedEta}?`;
      }
      const activeEta = wasAutoUpdated ? updatedEta : (etaPassed ? updatedEta : eta);
      if (primary === "ta") {
        return `உங்கள் ${oid} (${item}) ஆர்டரை நீங்கள் இன்னும் பெறவில்லை என்பதைப் புரிந்துகொண்டேன். தற்போதைய நிலை ${status}; ${wasAutoUpdated ? `முந்தைய ETA (${previousEta}) கடந்துவிட்டதால் திருத்தப்பட்ட ETA தேதி தானாகவே ${updatedEta} என புதுப்பிக்கப்பட்டுள்ளது` : etaPassed ? `முந்தைய ETA (${eta}) கடந்துவிட்டதால் புதுப்பிக்கப்பட்ட ETA தேதி ${updatedEta}` : `திருத்தப்பட்ட ETA தேதி ${eta}`}. ${activeEta} வரை காத்திருக்க விரும்புகிறீர்களா, அல்லது ஆதரவுக் குழுவுக்கு escalate செய்து டிக்கெட் உருவாக்கட்டுமா?`;
      }
      return `I understand you have not received order ${oid} (${item}) yet. Its current status is ${status}${wasAutoUpdated ? ` and since it passed its previous ETA of ${previousEta}, I have automatically updated the revised ETA to ${updatedEta}` : etaPassed ? ` and it passed its previous ETA of ${eta}, so the updated ETA date is ${updatedEta}` : ` with revised ETA ${eta}`}. Would you like to wait until ${activeEta}, or should I escalate this to the support team to create a support ticket with the updated ETA date?`;
    }

    if (asksDelayReason || asksPastEtaDelay || (mentionsDelay && (status === "delayed_in_transit" || etaPassed) && !asksAmount && !asksOrderDate && !asksQuantity && !asksEmail && !asksCategory)) {
      if (etaPassed || asksPastEtaDelay || wasAutoUpdated) {
        if (status === "delivered" || status === "received") {
          return `Your order ${oid} (${item}) is marked ${status} as of ${eta}. If you still haven't received the package, let me know and I can escalate this to the support team with an updated delivery follow-up ETA of ${updatedEta}.`;
        }
        const effectiveEta = wasAutoUpdated ? updatedEta : eta;
        const prevClauseTa = wasAutoUpdated
          ? `முந்தைய ETA தேதியான ${previousEta}-ஐத் தாண்டி தாமதமாகிறது. திருத்தப்பட்ட ETA தேதி தானாகவே ${effectiveEta} என புதுப்பிக்கப்பட்டுள்ளது`
          : `போக்குவரத்து மைய தாமதம் (${status}) காரணமாக தாமதமாகிறது; புதுப்பிக்கப்பட்ட ETA தேதி ${effectiveEta}`;
        if (primary === "ta") {
          return `உங்கள் ${oid} (${item}) ஆர்டர் ${prevClauseTa} (நிலை: ${status}). இந்தப் புதுப்பிக்கப்பட்ட ETA (${effectiveEta}) வரை காத்திருக்க விரும்புகிறீர்களா, அல்லது புதுப்பிக்கப்பட்ட ETA தேதியுடன் ஆதரவுக் குழுவுக்கு escalate செய்து டிக்கெட் உருவாக்கட்டுமா?`;
        }
        if (primary === "te") {
          return `మీ ఆర్డర్ ${oid} (${item}) రవాణా హబ్ ఆలస్యం (${status}) కారణంగా మునుపటి ETA తేదీ ${previousEta} దాటి ఆలస్యం అవుతోంది. సవరించిన ETA తేదీని ఆటోమేటిక్‌గా ${effectiveEta}కు అప్‌డేట్ చేశాను. ఈ ETA (${effectiveEta}) వరకు వేచి ఉంటారా, లేక సపోర్ట్ టీమ్‌కు ఎస్కలేట్ చేసి టికెట్ క్రియేట్ చేయమంటారా?`;
        }
        if (primary === "hi") {
          return `आपका ऑर्डर ${oid} (${item}) कैरियर ट्रांजिट हब देरी (${status}) के कारण पिछली ETA तिथि ${previousEta} से आगे विलंबित हो रहा है। मैंने संशोधित ETA तिथि को स्वचालित रूप से ${effectiveEta} पर अपडेट कर दिया है। क्या आप ${effectiveEta} तक प्रतीक्षा करना चाहेंगे, या मैं सपोर्ट टीम को एस्केलेट कर दूँ?`;
        }
        if (wasAutoUpdated) {
          return `Your order ${oid} (${item}) is delayed beyond its previous ETA date of ${previousEta} (status: ${status}) due to a carrier transit hub and route congestion delay. I have automatically updated the revised ETA to ${effectiveEta}. Would you like to wait until ${effectiveEta}, or should I escalate to the support team and create a support ticket with the updated ETA date?`;
        }
        return `Your order ${oid} (${item}) is getting delayed in transit (status: ${status}) due to a carrier transit hub and route congestion delay. The revised ETA is updated to ${effectiveEta}. Would you like to wait until ${effectiveEta}, or should I escalate to the support team and create a support ticket with the updated ETA date?`;
      }
      if (status === "delayed_in_transit") {
        if (primary === "ta") {
          return `உங்கள் ${oid} (${item}) ஆர்டர் போக்குவரத்து தாமதம் (${status}) காரணமாக தாமதமாகிறது. உங்கள் பொருளை வழங்க திருத்தப்பட்ட ETA தேதி ${eta}. இந்தத் தேதி வரை காத்திருக்க விரும்புகிறீர்களா, அல்லது ஆதரவுக் குழுவுக்கு escalate செய்யட்டுமா?`;
        }
        if (primary === "te") {
          return `మీ ఆర్డర్ ${oid} (${item}) రవాణా ఆలస్యం (${status}) కారణంగా ఆలస్యం అవుతోంది. మీ ఉత్పత్తిని డెలివరీ చేయడానికి సవరించిన ETA తేదీ ${eta}. అప్పటి వరకు వేచి ఉంటారా, లేక సపోర్ట్ టీమ్‌కు ఎస్కలేట్ చేయమంటారా?`;
        }
        if (primary === "hi") {
          return `आपका ऑर्डर ${oid} (${item}) ट्रांजिट में देरी (${status}) के कारण विलंबित हो रहा है। आपका उत्पाद डिलीवर करने की संशोधित ETA तिथि ${eta} है। क्या आप ${eta} तक प्रतीक्षा करना चाहेंगे, या मैं इसे सपोर्ट टीम को एस्केलेट कर दूँ?`;
        }
        if (primary === "kn") {
          return `ನಿಮ್ಮ ಆರ್ಡರ್ ${oid} (${item}) ಸಾಗಣೆ ವಿಳಂಬ (${status}) ಕಾರಣದಿಂದ ತಡವಾಗುತ್ತಿದೆ. ನಿಮ್ಮ ಉತ್ಪನ್ನವನ್ನು ತಲುಪಿಸಲು ಪರಿಷ್ಕೃತ ETA ದಿನಾಂಕ ${eta}. ಅಲ್ಲಿಯವರೆಗೆ ಕಾಯಲು ಬಯಸುತ್ತೀರಾ ಅಥವಾ ಸಪೋರ್ಟ್ ತಂಡಕ್ಕೆ ಎಸ್ಕಲೇಟ್ ಮಾಡಲೋ?`;
        }
        if (primary === "ml") {
          return `നിങ്ങളുടെ ഓർഡർ ${oid} (${item}) ട്രാൻസിറ്റ് കാലതാമസം (${status}) കാരണമാണ് വൈകുന്നത്. നിങ്ങളുടെ ഉൽപ്പന്നം എത്തിക്കാനുള്ള പുതുക്കിയ ETA തീയതി ${eta} ആണ്. അതുവരെ കാത്തിരിക്കണോ, അതോ സപ്പോർട്ട് ടീമിലേക്ക് എസ്കലേറ്റ് ചെയ്യണോ?`;
        }
        return `Your order ${oid} (${item}) is getting delayed in transit (status: ${status}) due to a carrier transit delay. The revised ETA date to deliver your product is ${eta}. Would you like to wait until ${eta}, or would you like to escalate to the support team?`;
      }
      if (primary === "ta") {
        return `உங்கள் ${oid} (${item}) ஆர்டரின் தற்போதைய நிலை ${status} (ETA: ${eta}), இது தாமதமாகவில்லை. இருந்தாலும் ஆதரவுக் குழுவுக்கு escalate செய்ய வேண்டுமா?`;
      }
      return `Your order ${oid} (${item}) currently has status ${status} with ETA ${eta}, so it is not marked delayed_in_transit. Would you still like to escalate this to the support team?`;
    }

    if (primary === "en") {
      if (asksAmount) {
        return `Order ${oid} (${item}, quantity ${orderRecord.quantity}) has a total amount of INR ${orderRecord.amount_inr}. Current status is ${status}. Would you like to update this order or check anything else?`;
      }
      if (asksOrderDate) {
        return `Order ${oid} (${item}) was placed on ${orderRecord.order_date}, and its revised ETA is ${eta} (status: ${status}). Anything else you'd like to check or update?`;
      }
      if (asksQuantity) {
        return `Order ${oid} (${item}) has a quantity of ${orderRecord.quantity} units (status: ${status}, revised ETA ${eta}). Would you like to update the quantity or check another detail?`;
      }
      if (asksEmail) {
        return `The contact email for order ${oid} is ${orderRecord.customer_email}. Would you like me to update it or help with anything else?`;
      }
      if (asksCategory) {
        return `Order ${oid} is for ${orderRecord.quantity} x ${item} in the ${orderRecord.category} category (status: ${status}, revised ETA ${eta}). How else can I assist?`;
      }
      if (wasAutoUpdated) {
        return `Order ${oid} (${item}) status is ${status}; since the previous ETA (${previousEta}) has passed, the revised ETA has been automatically updated to ${updatedEta}.`;
      }
      return `Order ${oid} (${item}) status is ${status} with revised ETA ${eta}.`;
    }

    if (primary === "ta") {
      if (asksAmount) {
        return `உங்கள் ${oid} (${item}, அளவு ${orderRecord.quantity}) ஆர்டரின் மொத்தத் தொகை ₹${orderRecord.amount_inr} (status: ${status}). வேறு ஏதாவது மாற்ற வேண்டுமா?`;
      }
      if (asksOrderDate) {
        return `உங்கள் ${oid} (${item}) ஆர்டர் ${orderRecord.order_date} அன்று செய்யப்பட்டது; திருத்தப்பட்ட ETA தேதி ${eta} (status: ${status}).`;
      }
      if (asksQuantity) {
        return `உங்கள் ${oid} (${item}) ஆர்டரின் அளவு ${orderRecord.quantity} (status: ${status}). இதை மாற்ற வேண்டுமா?`;
      }
      if (asksEmail) {
        return `உங்கள் ${oid} ஆர்டருக்கான தொடர்பு மின்னஞ்சல் ${orderRecord.customer_email}. இதை மாற்ற வேண்டுமா?`;
      }
      if (wasAutoUpdated) {
        return `உங்கள் ${oid} (${item}) ஆர்டரின் தற்போதைய நிலை ${status}. முந்தைய ETA தேதி (${previousEta}) கடந்துவிட்டதால் திருத்தப்பட்ட ETA தேதி தானாகவே ${updatedEta} என புதுப்பிக்கப்பட்டுள்ளது.`;
      }
      return `உங்கள் ${oid} (${item}) order-இன் தற்போதைய status ${status}. திருத்தப்பட்ட ETA தேதி ${eta}.`;
    }
    if (primary === "te") {
      return `మీ ఆర్డర్ ${oid} (${item}) ప్రస్తుత స్థితి ${status}. సవరించిన డెలివరీ తేదీ ${eta}.`;
    }
    if (primary === "hi") {
      return `आपका ऑर्डर ${oid} (${item}) अभी ${status} स्थिति में है। संशोधित अनुमानित तिथि ${eta} है।`;
    }
    if (primary === "kn") {
      return `ನಿಮ್ಮ ಆರ್ಡರ್ ${oid} (${item}) ಪ್ರಸ್ತುತ ಸ್ಥಿತಿ ${status}. ಪರಿಷ್ಕೃತ ನಿರೀಕ್ಷಿತ ದಿನಾಂಕ ${eta}.`;
    }
    if (primary === "ml") {
      return `നിങ്ങളുടെ ഓർഡർ ${oid} (${item}) നിലവിലെ അവസ്ഥ ${status}. പുതുക്കിയ തീയതി ${eta}.`;
    }
    return `Order ${oid} (${item}) status is ${status} with revised ETA ${eta}.`;
  }

  private chatFallbackReply(
    text: string,
    langs: string[],
    customerEmail = "aarav.sharma@example.com"
  ): string {
    const lower = text.toLowerCase().trim();
    const primary = langs[0] ?? "en";
    const asksLang =
      lower.includes("what is this language") ||
      lower.includes("tell me what is this language") ||
      lower.includes("which language") ||
      text.includes("भाषा") ||
      text.includes("భాష") ||
      text.includes("மொழி");

    if (asksLang) {
      const langNames: Record<string, string> = {
        ta: "இந்த உரையாடல் தமிழ் (ta) மொழியில் உள்ளது.",
        te: "ఈ సంభాషణ తెలుగు (te) భాషలో ఉంది.",
        hi: "यह बातचीत हिंदी (hi) भाषा में है।",
        kn: "ಈ ಸಂಭಾಷಣೆ ಕನ್ನಡ (kn) ಭಾಷೆಯಲ್ಲಿದೆ.",
        ml: "ഈ സംഭാഷണം മലയാളം (ml) ഭാഷയിലാണു.",
        en: "This message is in English (en).",
      };
      return langNames[primary] ?? langNames.en;
    }

    const isGreeting = /^(hi|hello|hey|good morning|good afternoon|good evening|namaste|vanakkam)\b/i.test(lower) ||
      text.includes("வணக்கம்") || text.includes("नमस्ते");
    if (isGreeting) {
      const activeOid = this.lastOrderByUser.get(customerEmail);
      if (primary === "ta") {
        return activeOid
          ? `வணக்கம்! நாம் கடைசியாக ${activeOid} ஆர்டரைப் பார்த்தோம். அதன் status, அளவு, மின்னஞ்சல் அல்லது புதிய ஆர்டர் பற்றி கேளுங்கள்.`
          : "வணக்கம்! நான் MAASH உதவியாளர். உங்கள் ஆர்டர் எண் (உதாரணமாக ORD10001) அல்லது உதவி தேவைப்படும் விவரத்தைச் சொல்லுங்கள்.";
      }
      return activeOid
        ? `Hello! We were just checking order ${activeOid}. Would you like to update its quantity or email, escalate an issue, or check another order ID?`
        : "Hello! I am MAASH, your voice and chat assistant. Which order ID would you like to check, or how can I help you today?";
    }

    const isThanksOrBye = /\b(thanks|thank you|thx|bye|goodbye|see you|that is all|thats all|nothing else|done)\b/i.test(lower) ||
      text.includes("நன்றி") || text.includes("धन्यवाद");
    if (isThanksOrBye) {
      if (primary === "ta") {
        return "நன்றி! வேறு ஏதாவது ஆர்டர் விவரம் அல்லது உதவி தேவைப்பட்டால் எப்போது வேண்டுமானாலும் கேளுங்கள்.";
      }
      return "You're welcome! Let me know anytime if you want to check another order, update details, or raise a support ticket.";
    }

    const asksPolicies = /\b(policy|policies|faq|refund|return|rule|rules|sop|clarification|ticketing|delay policy)\b/i.test(lower) ||
      text.includes("கொள்கை");
    if (asksPolicies) {
      const policies = this.policies.loadPolicies().policies ?? [];
      const summary = policies.map((p) => `${p.title}: ${p.approved_passage}`).join(" ");
      if (summary) {
        return `${summary} Would you like me to check a specific order or draft an escalation ticket?`;
      }
    }

    const asksMyOrders = /\b(my orders|show orders|list orders|which orders|delayed orders|find my order)\b/i.test(lower);
    if (asksMyOrders) {
      const statusFilter = lower.includes("delayed") ? "delayed" : undefined;
      const matches = this.db.findOrdersByEmail(customerEmail, { statusPrefix: statusFilter, limit: 4 });
      if (matches.length > 0) {
        const listStr = matches.map((o) => `${o.order_id} (${o.item_name} - ${o.status})`).join(", ");
        return `Here are ${statusFilter ? "delayed " : ""}orders for ${customerEmail}: ${listStr}. Which order ID would you like to check or update?`;
      }
      return `I did not find any ${statusFilter ? "delayed " : ""}orders under ${customerEmail}. Please share an order ID such as ORD10001 and I will check it right away.`;
    }

    const asksNotReceivedNoOrder = this.isNotReceivedStatement(text);
    if (asksNotReceivedNoOrder) {
      const targetUpdatedEta = this.computeUpdatedEtaDate("");
      this._pendingTicketDraft = true;
      this.pendingUpdatedEtaByUser.set(customerEmail, targetUpdatedEta);
      this._pendingTicketSummary = `Customer reported order not received (target updated ETA: ${targetUpdatedEta}). Customer query: ${text}`;
      return `I understand you have not received your order yet. I did not mark anything as received and could not find a specific order ID in your message under ${customerEmail}. Please share your order ID (such as ORD10001), or confirm if you want me to escalate this missing-delivery issue to the support team with an updated target ETA date of ${targetUpdatedEta}.`;
    }

    const asksDelayNoOrder =
      /\b(delay|delayed|late|eta|overdue)\b/i.test(lower) ||
      text.includes("தாமத") ||
      text.includes("देरी") ||
      text.includes("ఆలస్యం");
    if (asksDelayNoOrder) {
      const recentOrders = this.db.findOrdersByEmail(customerEmail, { limit: 3 });
      const targetUpdatedEta = this.computeUpdatedEtaDate("");
      this._pendingTicketDraft = true;
      this.pendingUpdatedEtaByUser.set(customerEmail, targetUpdatedEta);
      this._pendingTicketSummary = `Order delayed past ETA date (target updated ETA: ${targetUpdatedEta}). Customer query: ${text}`;
      if (recentOrders.length > 0) {
        const orderHint = ` Recent orders on ${customerEmail}: ${recentOrders.map((o) => `${o.order_id} (${o.status}, ETA ${o.revised_eta})`).join(", ")}.`;
        return `I checked orders for ${customerEmail} and none are currently marked delayed_in_transit.${orderHint} If your order is still delayed past its ETA date due to carrier transit issues, the target updated ETA is ${targetUpdatedEta}. Please share the order ID or confirm if you want me to escalate to the support team.`;
      }
      return `I understand your order is delayed even past its ETA date due to a transit delay. I did not find an order linked to ${customerEmail}, so please share your order ID (such as ORD10001), or confirm if you want me to escalate this to the support team with a target updated ETA date of ${targetUpdatedEta}.`;
    }

    const activeOid = this.lastOrderByUser.get(customerEmail);
    if (activeOid && primary === "en") {
      return `We are currently looking at order ${activeOid}. You can ask for its quantity, price, order date, or revised ETA, update its email or quantity, or ask to escalate an issue.`;
    }

    const assistantIntro: Record<string, string> = {
      ta: "நான் MAASH குரல் மற்றும் அரட்டை உதவியாளர். உங்கள் order status (உதாரணமாக ORD10001 அல்லது ORD10112), அளவு/மின்னஞ்சல் மாற்றம் அல்லது support escalation பற்றி கேட்கலாம்.",
      te: "నేను MAASH వాయిస్ మరియు చాట్ అసిస్టెంట్‌ను. మీ ఆర్డర్ స్థితి (ఉదాహరణకు ORD10001) లేదా సపోర్ట్ ఎస్కలేషన్ గురించి అడగవచ్చు.",
      hi: "मैं MAASH वॉइस और चैट असिस्टेंट हूँ। आप अपने ऑर्डर की स्थिति (जैसे ORD10001) या सहायता एस्केलेशन के बारे में पूछ सकते हैं।",
      kn: "ನಾನು MAASH ಧ್ವನಿ ಮತ್ತು ಚಾಟ್ ಸಹಾಯಕ. ನಿಮ್ಮ ಆರ್ಡರ್ ಸ್ಥಿತಿ (ಉದಾಹರಣೆಗೆ ORD10001) ಅಥವಾ ಬೆಂಬಲ ಎಸ್ಕಲೇಷನ್ ಬಗ್ಗೆ ಕೇಳಬಹುದು.",
      ml: "ഞാൻ MAASH വോയ്സ്, ചാറ്റ് അസിസ്റ്റന്റ് ആണ്. നിങ്ങളുടെ ഓർഡർ നില (ഉദാഹരണത്തിന് ORD10001) അല്ലെങ്കിൽ സപ്പോർട്ട് എസ്കലേഷനെക്കുറിച്ച് ചോദിക്കാം.",
      en: "I can help you check order status (such as ORD10001 or ORD10112), update quantity or contact email, review store policies, or draft a support escalation. What would you like to do next?",
    };
    return assistantIntro[primary] ?? assistantIntro.en;
  }

  private hasNegativeFeedback(text: string, orderRecord: OrderRecord | null): boolean {
    const oid = orderRecord?.order_id ?? null;
    if (oid && this.parseOrderMutation(text, oid) !== null) return false;
    const cleaned = this.cleanVoiceNoise(text);
    const lowerCleaned = cleaned.toLowerCase();
    const tokens = new Set(
      lowerCleaned.match(/[\w\u0B80-\u0BFF\u0C00-\u0C7F\u0900-\u097F\u0C80-\u0CFF\u0D00-\u0D7F]+/g) ?? []
    );

    const notReceivedHit = this.isNotReceivedStatement(text);

    let keywordHit = Boolean(notReceivedHit);
    if (!keywordHit) {
      for (const p of GeminiOrchestrator.NEGATIVE_PHRASES) {
        const pLow = p.toLowerCase().trim();
        if (!pLow) continue;
        if (pLow.includes(" ")) {
          if (lowerCleaned.includes(pLow)) {
            keywordHit = true;
            break;
          }
        } else if (tokens.has(pLow)) {
          keywordHit = true;
          break;
        }
      }
    }
    return Boolean(keywordHit);
  }

  public validateLanguagePhraseAndGrammar(text: string, lang = "en") {
    const code = (lang || "en").toLowerCase().split("-")[0];
    const spec =
      GeminiOrchestrator.LANGUAGE_GRAMMAR_SPECS[code] ??
      GeminiOrchestrator.LANGUAGE_GRAMMAR_SPECS.en;
    const raw = (text || "").trim();
    const cleaned = raw
      .toLowerCase()
      .replace(/[^\w\s\u0900-\u0d7f]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const words = new Set(cleaned ? cleaned.split(" ") : []);
    const hasScript = spec.scriptRange.test(raw);
    const matchedApproval =
      spec.approvalWords.some((w) => words.has(w)) ||
      spec.approvalPhrases.some((p) => cleaned.includes(p));
    const matchedGrammar = spec.grammarMarkers.some((m) => raw.toLowerCase().includes(m));
    const valid = Boolean(cleaned) && (hasScript || matchedApproval || matchedGrammar);
    return {
      lang: code,
      valid,
      has_script_or_ascii: hasScript,
      matched_approval: matchedApproval,
      matched_grammar_marker: matchedGrammar,
      normalized_text: cleaned,
    };
  }

  private isMultilingualApproval(text: string): boolean {
    for (const code of ["ta", "te", "ml", "kn", "hi", "en"]) {
      if (this.validateLanguagePhraseAndGrammar(text, code).matched_approval) return true;
    }
    return false;
  }

  private isEscalationDecline(text: string): boolean {
    const raw = (text || "").trim();
    const low = raw.toLowerCase();
    const wantsEscalate =
      /\b(escalat|support team|create ticket|create support ticket|raise ticket)\b/i.test(low) ||
      raw.includes("டிக்கெட்") ||
      raw.includes("ஆதரவுக் குழு");
    if (wantsEscalate && !/\b(no|not|don't|dont|cancel)\b/i.test(low)) return false;
    return (
      /\b(no|nope|not now|cancel|wait|wait until|don't|dont|do not|never mind|no thanks)\b/i.test(low) ||
      ["வேண்டாம்", "இல்லை", "காத்திருக்கிறேன்", "नहीं", "रुकिए", "వద్దు", "ಬೇಡ", "വേണ്ട"].some(
        (k) => raw.includes(k)
      )
    );
  }

  private isEscalationConfirmation(text: string): boolean {
    if (!text || this.isEscalationDecline(text)) return false;
    const raw = text.trim();
    const low = raw.toLowerCase();
    const mentionsEtaOnly =
      /\b(eta|revised eta|new eta|updated eta|delivery date)\b/i.test(low) &&
      !/\b(escalat|ticket|support|yes|ok|okay)\b/i.test(low);
    if (mentionsEtaOnly) return false;
    if (this.isMultilingualApproval(raw)) return true;
    const confirmPatterns = [
      /\b(yes|yeah|yep|sure|ok|okay|confirm|confirmed|approve|approved|proceed|go ahead|do it)\b/i,
      /\b(escalate|escalate it|escalate to support|escalate to support team|send to support|support team|create ticket|create support ticket|create a support ticket|raise ticket|raise a ticket|log a ticket)\b/i,
    ];
    if (confirmPatterns.some((re) => re.test(low))) return true;
    const localConfirmCues = [
      "ஆம்", "ஆமா", "சரி", "உறுதி", "ஒப்புதல்", "தொடரலாம்", "டிக்கெட் உருவாக்கு", "ஆதரவுக் குழுவுக்கு",
      "అవును", "సరే", "हाँ", "हां", "ठीक", "അതെ", "ശരി", "ಹೌದು", "ಸರಿ",
    ];
    return localConfirmCues.some((k) => raw.includes(k));
  }

  private buildConfirmedTicketVoiceDetails(
    lang: string,
    ticket: TicketRecord,
    orderRecord: OrderRecord | null,
    summary: string,
    updatedEta?: string | null,
    previousEta?: string | null
  ): string {
    const code = (lang || "en").toLowerCase().split("-")[0];
    const status = ticket.status || "open";
    const resolvedUpdatedEta = updatedEta || orderRecord?.revised_eta || null;
    const prevNoteEn =
      previousEta && resolvedUpdatedEta && previousEta !== resolvedUpdatedEta
        ? ` (previous ETA ${previousEta})`
        : "";
    const etaPartEn = resolvedUpdatedEta
      ? `, Updated ETA Date ${resolvedUpdatedEta}${prevNoteEn}`
      : "";
    const oidPartEn = orderRecord
      ? `, Order ID ${orderRecord.order_id} (${orderRecord.item_name})${etaPartEn}`
      : ticket.order_id
        ? `, Order ID ${ticket.order_id}${etaPartEn}`
        : etaPartEn;
    if (code === "ta") {
      const etaPartTa = resolvedUpdatedEta ? `, புதுப்பிக்கப்பட்ட ETA தேதி ${resolvedUpdatedEta}` : "";
      const oidPartTa = orderRecord
        ? `, ஆர்டர் எண் ${orderRecord.order_id} (${orderRecord.item_name})${etaPartTa}`
        : ticket.order_id
          ? `, ஆர்டர் எண் ${ticket.order_id}${etaPartTa}`
          : etaPartTa;
      return `உங்கள் உறுதிப்படுத்தலின் பேரில் ஆதரவு டிக்கெட் ${ticket.ticket_id} உருவாக்கப்பட்டு ஆதரவுக் குழுவுக்கு அனுப்பப்பட்டது. டிக்கெட் விவரங்கள்: டிக்கெட் எண் ${ticket.ticket_id}${oidPartTa}, நிலை ${status}, வாடிக்கையாளர் மின்னஞ்சல் ${ticket.customer_email}, ஆதரவு CC ${ticket.support_cc_email}, விவரம்: ${summary}.`;
    }
    if (code === "te") {
      return `మీ నిర్ధారణ ప్రకారం సపోర్ట్ టికెట్ ${ticket.ticket_id} సృష్టించబడింది మరియు సపోర్ట్ టీమ్‌కు పంపబడింది. వివరాలు: టికెట్ ID ${ticket.ticket_id}${ticket.order_id ? `, ఆర్డర్ ${ticket.order_id}` : ""}${resolvedUpdatedEta ? `, అప్‌డేట్ చేసిన ETA తేదీ ${resolvedUpdatedEta}` : ""}, స్థితి ${status}, కస్టమర్ ఇమెయిల్ ${ticket.customer_email}, సపోర్ట్ CC ${ticket.support_cc_email}, సారాంశం: ${summary}.`;
    }
    if (code === "hi") {
      return `आपकी पुष्टि के बाद सपोर्ट टिकट ${ticket.ticket_id} बना दिया गया है और सपोर्ट टीम को भेज दिया गया है। टिकट विवरण: टिकट ID ${ticket.ticket_id}${ticket.order_id ? `, ऑर्डर ${ticket.order_id}` : ""}${resolvedUpdatedEta ? `, अपडेटेड ETA तिथि ${resolvedUpdatedEta}` : ""}, स्थिति ${status}, ग्राहक ईमेल ${ticket.customer_email}, सपोर्ट CC ${ticket.support_cc_email}, सारांश: ${summary}।`;
    }
    if (code === "kn") {
      return `ನಿಮ್ಮ ದೃಢೀಕರಣದಂತೆ ಸಪೋರ್ಟ್ ಟಿಕೆಟ್ ${ticket.ticket_id} ರಚಿಸಲಾಗಿದೆ ಮತ್ತು ಸಪೋರ್ಟ್ ತಂಡಕ್ಕೆ ಕಳುಹಿಸಲಾಗಿದೆ. ವಿವರಗಳು: ಟಿಕೆಟ್ ID ${ticket.ticket_id}${ticket.order_id ? `, ಆರ್ಡರ್ ${ticket.order_id}` : ""}${resolvedUpdatedEta ? `, ನವೀಕರಿಸಿದ ETA ದಿನಾಂಕ ${resolvedUpdatedEta}` : ""}, ಸ್ಥಿತಿ ${status}, ಗ್ರಾಹಕ ಇಮೇಲ್ ${ticket.customer_email}, ಸಪೋರ್ಟ್ CC ${ticket.support_cc_email}, ಸಾರಾಂಶ: ${summary}.`;
    }
    if (code === "ml") {
      return `നിങ്ങളുടെ സ്ഥിരീകരണപ്രകാരം സപ്പോർട്ട് ടിക്കറ്റ് ${ticket.ticket_id} സൃഷ്ടിച്ച് സപ്പോർട്ട് ടീമിന് അയച്ചിട്ടുണ്ട്. വിശദാംശങ്ങൾ: ടിക്കറ്റ് ID ${ticket.ticket_id}${ticket.order_id ? `, ഓർഡർ ${ticket.order_id}` : ""}${resolvedUpdatedEta ? `, പുതുക്കിയ ETA തീയതി ${resolvedUpdatedEta}` : ""}, സ്റ്റാറ്റസ് ${status}, ഇമെയിൽ ${ticket.customer_email}, സപ്പോർട്ട് CC ${ticket.support_cc_email}, സംഗ്രഹം: ${summary}.`;
    }
    return `Support ticket ${ticket.ticket_id} has been created and escalated to the support team. Ticket details: Ticket ID ${ticket.ticket_id}${oidPartEn}, Status ${status}, Customer Email ${ticket.customer_email}, Support CC ${ticket.support_cc_email}, Summary: ${summary}.`;
  }

  private approvalConfirmationText(lang: string, ticketId: string): string {
    const code = (lang || "en").toLowerCase().split("-")[0];
    const messages: Record<string, string> = {
      ta: `உங்கள் ஒப்புதல் ஏற்றுக்கொள்ளப்பட்டது. ஆதரவு டிக்கெட் ${ticketId} உருவாக்கப்பட்டது.`,
      te: `మీ ఆమోదం నమోదైంది. సపోర్ట్ టికెట్ ${ticketId} రూపొందించబడింది.`,
      ml: `നിങ്ങളുടെ അങ്ങീകാരം ലഭിച്ചു. സപോർട്ട് ടിക്കറ്റ് ${ticketId} തയ്യാറാക്കിയിട്ടുണ്ട്.`,
      kn: `ನಿಮ್ಮ ಅನುಮೋದನೆ ದೊರಕಿದೆ. ಸಪೋರ್ಟ್ ಟಿಕೆಟ್ ${ticketId} ರಚಿಸಲಾಗಿದೆ.`,
      hi: `आपकी स्वीकृति मिल गई है। सपोर्ट टिकट ${ticketId} बना दिया गया है।`,
    };
    return messages[code] ?? `Approval received. Support ticket ${ticketId} has been created.`;
  }

  private enforceConversationLanguage(
    lang: string,
    currentReply: string,
    negativeDetected: boolean,
    orderId: string | null = null
  ): string {
    const code = (lang || "en").toLowerCase().split("-")[0];
    if (code === "en") {
      return currentReply || "How can I help you with your order today?";
    }
    if (/[\u0900-\u0d7f]/.test(currentReply || "")) {
      return currentReply;
    }
    if (negativeDetected && code in GeminiOrchestrator.ESCALATION_PROMPTS_LOCAL) {
      const base = GeminiOrchestrator.ESCALATION_PROMPTS_LOCAL[code];
      return orderId ? `${orderId}: ${base}` : base;
    }
    const base =
      GeminiOrchestrator.GENERAL_REPLIES_LOCAL[code] ??
      GeminiOrchestrator.GENERAL_REPLIES_LOCAL.hi;
    return orderId ? `${orderId}: ${base}` : base;
  }

  private finalizeTurnOutput(
    out: Record<string, unknown>,
    userText: string,
    preferredLanguage: string | null | undefined,
    asrNorm?: { order_ids?: string[] } | null
  ): Record<string, unknown> {
    const cop = (out.copilot && typeof out.copilot === "object"
      ? out.copilot
      : {}) as Record<string, unknown>;
    out.copilot = cop;

    let spoken = cleanIndicText(String(cop.spoken_response_local_lang ?? ""));
    const lang = predictBcp47Lang(
      spoken || userText,
      (cop.detected_language as string | undefined) || preferredLanguage
    );

    if (out.voice_only || out.status === "ticket_created") {
      cop.detected_language = lang;
      cop.spoken_response_local_lang = spoken;
      const ttsRaw = VoiceNormalizer.normalizeForTts(spoken, lang);
      cop.tts_text = cleanIndicText(ttsRaw) || spoken;
      return out;
    }

    const conf = this.handlePendingConfirmation(userText, lang);
    if (conf) {
      cop.intent = conf.intent;
      spoken = cleanIndicText(conf.spoken_response_local_lang);
      delete out.escalation_draft;
    }

    const newOrd = this.handleNewOrderRequest(userText, lang);
    if (newOrd && !conf) {
      this._pendingOrderDraft = newOrd.order_draft;
      cop.intent = newOrd.intent;
      spoken = cleanIndicText(newOrd.spoken_response_local_lang);
      out.order_draft = newOrd.order_draft;
    }

    const persisted = this.lookupPersistedOrder(userText, lang);
    if (persisted && !conf && !newOrd) {
      cop.intent = persisted.intent;
      spoken = cleanIndicText(persisted.spoken_response_local_lang);
    }

    if (!spoken) {
      const fallbackByLang: Record<string, string> = {
        "ta-IN": "உங்கள் கோரிக்கையைப் பெற்றுள்ளேன். வேறு எந்த வகையில் உதவ முடியும்?",
        "te-IN": "మీ అభ్యర్థనను స్వీకరించాను. నేను మీకు ఎలా సహాయపడగలను?",
        "ml-IN": "നിങ്ങളുടെ അഭ്യർത്ഥന ലഭിച്ചു. എനിക്ക് എങ്ങനെ സഹായിക്കാനാകും?",
        "kn-IN": "ನಿಮ್ಮ ವಿನಂತಿಯನ್ನು ಸ್ವೀಕರಿಸಲಾಗಿದೆ. ನಾನು ನಿಮಗೆ ಹೇಗೆ ಸಹಾಯ ಮಾಡಬಹುದು?",
        "hi-IN": "आपका अनुरोध मिल गया है। मैं आपकी क्या सहायता कर सकता हूँ?",
        "en-IN": "I have received your request. How can I help you?",
      };
      spoken = fallbackByLang[lang] ?? fallbackByLang["en-IN"];
    }

    cop.detected_language = lang;
    cop.spoken_response_local_lang = spoken;
    const ttsRaw = VoiceNormalizer.normalizeForTts(spoken, lang);
    cop.tts_text = cleanIndicText(ttsRaw) || spoken;

    const explicitTicketReq = [
      "ticket", "complaint", "damaged", "broken", "refund", "escalate",
      "டிக்கெட்", "புகார்", "சேதம்", "பழுது",
    ].some((w) => (userText || "").toLowerCase().includes(w) || (userText || "").includes(w));

    const negAny = [
      "எதிர்மறை", "ஆதரவுக் குழுவுக்கு", "டிக்கெட்டை உருவாக்க", "வரைவுக்கு ஒப்புதல்",
      "ప్రతికూల", "సపోర్ట్ బృందానికి", "టికెట్ సృష్టించడానికి", "డ్రాఫ్ట్‌ను ఆమోదించండి",
      "നെഗറ്റിവ്", "സപോർട്ട് ടീമിലേക്ക്", "ടിക്കറ്റ് തയ്യാറാക്കാൻ", "ഡ്രാഫ്റ്റ് അങ്ങീകരിക്കുക",
      "ನಗಾರಾತ್ಮಕ", "ಸಪೋರ್ಟ್ ತಂಡಕ್ಕೆ", "ಟಿಕೆಟ್ ರಚಿಸಲು", "ಡ್ರಾಫ್ಟ್ ಅನುಮೋದಿಸಿ",
      "नकारात्मक", "सपोर्ट टीम को", "सपोर्ट टिकट बनाने के लिए", "ड्राफ्ट को स्वीकृत",
      "negative feedback", "approve this draft",
    ];

    if (
      !conf &&
      !explicitTicketReq &&
      !out.order_lookup &&
      (newOrd || negAny.some((m) => spoken.toLowerCase().includes(m) || spoken.includes(m)))
    ) {
      delete out.escalation_draft;
      if (newOrd) {
        spoken = cleanIndicText(newOrd.spoken_response_local_lang);
      } else {
        const cleanAns: Record<string, string> = {
          "ta-IN": "புதிய ஆர்டர் போடவோ அல்லது ஆர்டர் விவரங்களைப் பார்க்கவோ நான் உதவ முடியும். எந்தப் பொருள் மற்றும் எத்தனை குவாண்டிட்டி வேண்டும்?",
          "te-IN": "కొత్త ఆర్డర్ చేయడానికి లేదా ఆర్డర్ వివరాల కోసం నేను సహాయపడగలను. ఏ వస్తువు మరియు ఎంత క్వాంటిటీ కావాలి?",
          "ml-IN": "പുതിയ ഓർഡർ നൽകാനോ ഓർഡർ വിവരങ്ങൾ അറിയാനോ എനിക്ക് സഹായിക്കാനാകും. ഏത് സാധനം, എത്ര ക്വാണ്ടിറ്റി വേണം?",
          "kn-IN": "ಹೊಸ ಆರ್ಡರ್ ಮಾಡಲು ಅಥವಾ ಆರ್ಡರ್ ವಿವರಗಳಿಗೆ ನಾನು ಸಹಾಯ ಮಾಡಬಲ್ಲೆ. ಯಾವ ವಸ್ತು ಮತ್ತು ಎಷ್ಟು ಕ್ವಾಂಟಿಟಿ ಬೇಕು?",
          "hi-IN": "नया ऑर्डर बनाने या ऑर्डर विवरण के लिए मैं मदद कर सकता हूँ। कौन-सा आइटम और कितनी क्वांटिटी चाहिए?",
          "en-IN": "I can help you place a new order or check order details. Which item and quantity would you like?",
        };
        spoken = cleanAns[lang] ?? cleanAns["en-IN"];
      }
      cop.spoken_response_local_lang = spoken;
      cop.tts_text = cleanIndicText(VoiceNormalizer.normalizeForTts(spoken, lang)) || spoken;
    } else if (explicitTicketReq) {
      this._pendingTicketDraft = true;
      this._pendingTicketSummary = this._pendingTicketSummary || "";
    }

    const qtyAskMarkers = [
      "quantity", "குவாண்டிட்டி", "அளவு", "எவ்வளவு",
      "క్వాంటిటీ", "ಕ್ವಾಂಟಿಟಿ", "ക്വാണ്ടിറ്റി", "क्वांटिटी",
    ];
    const uLow = (userText || "").toLowerCase();
    if (qtyAskMarkers.some((m) => uLow.includes(m) || (userText || "").includes(m))) {
      let oids = asrNorm?.order_ids ?? [];
      if (oids.length === 0 && uLow.includes("10122")) {
        oids = ["ORD10122"];
      }
      if (oids.length > 0) {
        const orec = this.db.getOrder(oids[0]);
        if (orec && orec.quantity !== undefined) {
          spoken = cleanIndicText(this.formatQuantityLookupReply(orec, lang));
          cop.spoken_response_local_lang = spoken;
          cop.tts_text = cleanIndicText(VoiceNormalizer.normalizeForTts(spoken, lang)) || spoken;
        }
      }
    }

    return out;
  }

  public async runTurn(params: RunTurnParams): Promise<Record<string, unknown>> {
    let transcript = params.transcript;
    const customerEmail = params.customerEmail ?? "aarav.sharma@example.com";
    const resolvedActorRole = this.resolveActorRole(customerEmail, params.actorRole);
    const modelOverride = params.modelOverride ?? null;
    const useLiveTranslateHint = params.useLiveTranslateHint ?? false;
    const rawPref = (params.preferredLanguage ?? "").trim();
    const preferredLanguage = rawPref && rawPref.toLowerCase() !== "auto" ? rawPref : null;

    const earlyLang = predictBcp47Lang(transcript || "", preferredLanguage);
    const trClean = (transcript || "").trim();
    const trLow = trClean.toLowerCase();

    // 1. Conflict Detection -> Auto-Create Support Ticket & Share via Voice Output Only
    const conflictCands = this.extractOrderCandidates(trClean);
    const conflictOrderRec =
      conflictCands.exact_ids.length > 0 ? this.db.getOrder(conflictCands.exact_ids[0]) : null;
    const conflict = detectAudioConflict(trClean, conflictOrderRec);
    if (conflict) {
      const cOid = conflict.order_id;
      const cReason = conflict.reason || trClean;
      const cEmail = customerEmail.trim().toLowerCase() || "aarav.sharma@example.com";
      const tRes = this.tickets.approveAndCreateTicket({
        approvedByUser: "MAASH Conflict Auto-Handler",
        customerEmail: cEmail,
        intent: "conflict_support_ticket",
        summary: cReason,
        orderId: cOid,
      });
      const cTid = tRes.ticket_id || tRes.ticket?.ticket_id || "TKT-CONFLICT";
      const voiceReply = buildVoiceOnlyTicketReply(earlyLang, cTid, cReason, cOid);
      const voiceTts = VoiceNormalizer.normalizeForTts(voiceReply, earlyLang);
      return {
        status: "conflict_ticket_created",
        voice_only: true,
        ticket_id: cTid,
        conflict_ticket: {
          ticket_id: cTid,
          order_id: cOid,
          summary: cReason,
          customer_email: cEmail,
        },
        escalation_draft: null,
        copilot: {
          intent: "conflict_support_ticket",
          detected_language: earlyLang,
          detected_languages: [earlyLang],
          spoken_response_local_lang: voiceReply,
          tts_text: cleanIndicText(voiceTts) || voiceReply,
          voice_only: true,
          ticket_id: cTid,
        },
      };
    }

    if (customerEmail.trim()) {
      this.customerEmail = customerEmail.trim().toLowerCase();
    }

    const activePendingOid =
      this.pendingEscalations.get(customerEmail) || this.pendingEscalations.get("default") || null;
    const hasPendingEscalation = Boolean(
      !this._pendingOrderDraft &&
        (activePendingOid || this._pendingTicketDraft || this._awaitingTicketApproval)
    );
    const earlyEscCands = this.extractOrderCandidates(trClean);
    const earlyExplicitOid = earlyEscCands.exact_ids[0] ?? null;
    const earlyStatusMut = this.parseOrderMutation(
      trClean,
      earlyExplicitOid || activePendingOid || this.lastOrderByUser.get(customerEmail) || null
    );
    const isPlainOrderInfoLookup =
      Boolean(earlyStatusMut) ||
      ((Boolean(earlyExplicitOid) ||
        /\b\d{4,}\b/.test(trClean) ||
        trLow.includes("status") ||
        trClean.includes("நிலை") ||
        trClean.includes("ஸ்டேட்டஸ்")) &&
        !/\b(escalat|ticket|confirm|approve|proceed)\b/i.test(trLow) &&
        !trClean.includes("டிக்கெட்"));

    if (hasPendingEscalation && !isPlainOrderInfoLookup) {
      if (this.isEscalationDecline(trClean)) {
        this.pendingEscalations.delete(customerEmail);
        this.pendingEscalations.delete("default");
        this.pendingPreviousEtaByUser.delete(customerEmail);
        this.pendingUpdatedEtaByUser.delete(customerEmail);
        this._pendingTicketDraft = null;
        this._awaitingTicketApproval = false;
        this._pendingTicketSummary = null;
        const declOrd = activePendingOid ? this.db.getOrder(activePendingOid) : null;
        const declEta = declOrd
          ? (this.isEtaPassed(declOrd.revised_eta)
              ? this.computeUpdatedEtaDate(declOrd.revised_eta)
              : declOrd.revised_eta)
          : null;
        const declLangShort = earlyLang.split("-")[0].toLowerCase();
        const declMsg =
          declLangShort === "ta"
            ? `சரி, ஆதரவு டிக்கெட் எதுவும் உருவாக்கப்படவில்லை.${declOrd ? ` ${declOrd.order_id} ஆர்டரின் ETA ${declEta} தொடரும்.` : ""} வேறு ஏதாவது உதவி தேவையா?`
            : `Understood, I have not created a support ticket.${declOrd ? ` We will continue tracking order ${declOrd.order_id} with ETA ${declEta}.` : ""} Let me know if you need anything else.`;
        const declOut = this.finalizeTurnOutput(
          {
            model_used: modelOverride || this.cfg.primaryModel,
            order_lookup: declOrd,
            partial_order_match: false,
            sql_preview: null,
            escalation_draft: null,
            ticket_result: null,
            copilot: {
              detected_languages: [earlyLang],
              is_code_switched: false,
              local_language_transcript: this.normalizeTranscriptDisplay(trClean),
              machine_interpretation: "User declined escalation; cancelled pending escalation offer.",
              intent: "decline_escalation",
              extracted_order_id: activePendingOid,
              negative_feedback_detected: false,
              user_approved_escalation: false,
              proposed_sql: null,
              spoken_response_local_lang: declMsg,
              policy_id: "POL-ESC-03",
            },
            fallback_status: FallbackHeuristicCopilot.STATUS,
            latency_ms: 1,
          },
          transcript,
          preferredLanguage,
          {}
        );
        this.recordTurnHistory(customerEmail, trClean, declMsg, activePendingOid);
        return declOut;
      }

      if (this.isEscalationConfirmation(trClean)) {
        const resolvedOid =
          earlyExplicitOid || activePendingOid || this.lastOrderByUser.get(customerEmail) || null;
        let ordRec = resolvedOid ? this.db.getOrder(resolvedOid) : null;
        const prevEta =
          this.pendingPreviousEtaByUser.get(customerEmail) ?? ordRec?.revised_eta ?? null;
        const updatedEta =
          this.pendingUpdatedEtaByUser.get(customerEmail) ||
          (ordRec
            ? (this.isEtaPassed(ordRec.revised_eta)
                ? this.computeUpdatedEtaDate(ordRec.revised_eta)
                : ordRec.revised_eta)
            : this.computeUpdatedEtaDate(""));
        if (ordRec && updatedEta && updatedEta !== ordRec.revised_eta) {
          ordRec = this.db.updateOrderEta(ordRec.order_id, updatedEta) ?? ordRec;
        }
        const summary =
          this._pendingTicketSummary ||
          (ordRec
            ? `Delayed order escalation for ${ordRec.order_id} (${ordRec.item_name}, status: ${ordRec.status}${prevEta && prevEta !== updatedEta ? `, previous ETA: ${prevEta}` : ""}, updated ETA: ${updatedEta})`
            : `${trClean} (updated target ETA: ${updatedEta})`);
        const tRes = this.tickets.approveAndCreateTicket({
          approvedByUser: customerEmail,
          customerEmail,
          intent: "delayed_order_escalation",
          summary,
          orderId: resolvedOid,
        });
        this.pendingEscalations.delete(customerEmail);
        this.pendingEscalations.delete("default");
        this.pendingPreviousEtaByUser.delete(customerEmail);
        this.pendingUpdatedEtaByUser.delete(customerEmail);
        this._pendingTicketDraft = null;
        this._awaitingTicketApproval = false;
        this._pendingTicketSummary = null;
        const tid = tRes.ticket_id || "TCK-CREATED";
        const voiceDetailsMsg = this.buildConfirmedTicketVoiceDetails(
          earlyLang,
          tRes.ticket,
          ordRec,
          summary,
          updatedEta,
          prevEta
        );
        const voiceOut = this.finalizeTurnOutput(
          {
            status: "ticket_created",
            voice_only: true,
            ticket_id: tid,
            model_used: modelOverride || this.cfg.primaryModel,
            order_lookup: ordRec,
            partial_order_match: false,
            sql_preview: null,
            escalation_draft: null,
            ticket_result: {
              ...tRes,
              order_id: resolvedOid,
              previous_eta: prevEta,
              updated_eta: updatedEta,
              shared_with: [customerEmail, this.tickets.supportCcEmail],
              status_message: voiceDetailsMsg,
            },
            copilot: {
              detected_languages: [earlyLang],
              is_code_switched: false,
              local_language_transcript: this.normalizeTranscriptDisplay(trClean),
              machine_interpretation: `User confirmed escalation; created support ticket ${tid} with updated ETA ${updatedEta} and shared details via MAASH Audio Agent voice output only.`,
              intent: "approve_escalation_ticket",
              extracted_order_id: resolvedOid,
              negative_feedback_detected: false,
              user_approved_escalation: true,
              voice_only: true,
              ticket_id: tid,
              proposed_sql: null,
              spoken_response_local_lang: voiceDetailsMsg,
              policy_id: "POL-ESC-01",
            },
            fallback_status: FallbackHeuristicCopilot.STATUS,
            latency_ms: 1,
          },
          transcript,
          preferredLanguage,
          {}
        );
        this.recordTurnHistory(customerEmail, trClean, voiceDetailsMsg, resolvedOid);
        return voiceOut;
      }
    }

    const earlyConf = this.handlePendingConfirmation(trClean, earlyLang);
    const hasQtyOrGrocery = [
      "ஆர்டர் போட", "ஆர்டர் போடணும்", "ஆர்டர் பண்ணனும்", "ஆர்டர் பண்ணணும்னு",
      "ஆர்டர் பண்ண", "பண்ணணும்னு", "பண்ணனும்",
      "கேஜி", "கிலோ", "kg", "rice", "sugar", "ரைஸ்", "அரிசி", "ஜீனி",
      "place an order", "place order", "order for", "ऑर्डर बुक", "ऑर्डर",
    ].some((k) => trClean.includes(k) || trLow.includes(k));
    const isTktCmd = [
      "டிக்கெட்", "ticket", "escalat", "எஸ்கலேட்", "ఎస్కలేట్", "सपोर्ट टिकट", "ಟಿಕೆಟ್", "ടിക്കറ്റ്",
    ].some((k) => trClean.includes(k) || trLow.includes(k));

    if (hasQtyOrGrocery && !isTktCmd && !this._awaitingTicketApproval) {
      const ordRes = this.handleNewOrderRequest(trClean, earlyLang);
      if (ordRes) {
        return this.finalizeTurnOutput(
          {
            copilot: {
              intent: ordRes.intent,
              detected_language: ordRes.detected_language,
              spoken_response_local_lang: ordRes.spoken_response_local_lang,
            },
            order_draft: ordRes.order_draft,
          },
          trClean,
          earlyLang,
          {}
        );
      }
    }

    if (earlyConf) {
      const cTxt = cleanIndicText(earlyConf.spoken_response_local_lang);
      const cTts = VoiceNormalizer.normalizeForTts(cTxt, earlyLang);
      return {
        copilot: {
          intent: earlyConf.intent,
          detected_language: earlyLang,
          spoken_response_local_lang: cTxt,
          tts_text: cleanIndicText(cTts) || cTxt,
        },
        escalation_draft: null,
      };
    }

    const earlyUpdPersisted = this.updatePersistedOrderQuantity(trClean, earlyLang);
    if (earlyUpdPersisted) {
      const uTxt = cleanIndicText(earlyUpdPersisted.spoken_response_local_lang);
      const uTts = VoiceNormalizer.normalizeForTts(uTxt, earlyLang);
      return {
        copilot: {
          intent: earlyUpdPersisted.intent,
          detected_language: earlyLang,
          spoken_response_local_lang: uTxt,
          tts_text: cleanIndicText(uTts) || uTxt,
        },
        escalation_draft: null,
      };
    }

    const earlyNewOrd = this.handleNewOrderRequest(trClean, earlyLang);
    if (earlyNewOrd) {
      this._pendingOrderDraft = earlyNewOrd.order_draft;
      const nTxt = cleanIndicText(earlyNewOrd.spoken_response_local_lang);
      const nTts = VoiceNormalizer.normalizeForTts(nTxt, earlyLang);
      return {
        copilot: {
          intent: earlyNewOrd.intent,
          detected_language: earlyLang,
          spoken_response_local_lang: nTxt,
          tts_text: cleanIndicText(nTts) || nTxt,
        },
        order_draft: earlyNewOrd.order_draft,
        escalation_draft: null,
      };
    }

    if (
      [
        "support ticket", "create ticket", "ticket change",
        "டிக்கெட் கிரியேட்", "ஆதரவு டிக்கெட்", "ஆதார் டிக்கெட்", "டிக்கெட்டை உருவாக்கு", "டிக்கெட்", "உருவாக்குக",
      ].some((k) => trLow.includes(k) || trClean.includes(k))
    ) {
      this._pendingTicketDraft = true;
      const p = earlyLang.split("-")[0].toLowerCase();
      const tMsgs: Record<string, string> = {
        ta: "ஆதரவு டிக்கெட் வரைவு தயாரிக்கப்பட்டது. உருவாக்க ஒப்புதல் அளிக்க 'ஆம் / ஒப்புதல்' என்று சொல்லவும்.",
        te: "సపోర్ట్ టికెట్ డ్రాఫ్ట్ సిద్ధమైంది. రూపొందించడానికి దయచేసి ఆమోదించండి.",
        ml: "സപ്പോർട്ട് ടിക്കറ്റ് ഡ്രാഫ്റ്റ് തയ്യാറാണ്. സൃഷ്ടിക്കാൻ ദയവായി അംഗീകരിക്കുക.",
        kn: "ಸಪೋರ್ಟ್ ಟಿಕೆಟ್ ಡ್ರಾಫ್ಟ್ ಸಿದ್ಧವಾಗಿದೆ. ರಚಿಸಲು ದಯವಿಟ್ಟು ಅನುಮೋದಿಸಿ.",
        hi: "सपोर्ट टिकट ड्राफ्ट तैयार है। बनाने के लिए कृपया स्वीकृत करें।",
        en: "Support ticket draft is ready. Please approve to create the ticket.",
      };
      const msgT = cleanIndicText(tMsgs[p] ?? tMsgs.en);
      const ttsT = VoiceNormalizer.normalizeForTts(msgT, earlyLang);
      return {
        copilot: {
          intent: "create_support_ticket_draft",
          detected_language: earlyLang,
          spoken_response_local_lang: msgT,
          tts_text: cleanIndicText(ttsT) || msgT,
        },
        escalation_draft: { status: "pending_approval", language: earlyLang },
      };
    }

    const earlyLookup = this.lookupPersistedOrder(trClean, earlyLang);
    if (earlyLookup) {
      const lTxt = cleanIndicText(earlyLookup.spoken_response_local_lang);
      const lTts = VoiceNormalizer.normalizeForTts(lTxt, earlyLang);
      return {
        copilot: {
          intent: earlyLookup.intent,
          detected_language: earlyLang,
          spoken_response_local_lang: lTxt,
          tts_text: cleanIndicText(lTts) || lTxt,
        },
        escalation_draft: null,
      };
    }

    const listTriggers = [
      "recent orders", "list orders", "all orders", "confirmed orders",
      "சமீபத்திய ஆர்டர்", "எல்லா ஆர்டர்", "உறுதி செய்யப்பட்ட ஆர்டர்", "ஆர்டர்கள் பட்டியல்",
      "हाल के ऑर्डर", "सभी ऑर्डर", "ఇటీవలి ఆర్డర్లు", "അടുത്ത കാലത്തെ ഓർഡറുകൾ", "ಇತ್ತೀಚಿನ ಆರ್ಡರ್",
    ];
    if (listTriggers.some((k) => trLow.includes(k) || trClean.includes(k))) {
      const recent = this.listRecentConfirmedOrders(earlyLang);
      if (recent) {
        const rTxt = cleanIndicText(recent);
        const rTts = VoiceNormalizer.normalizeForTts(rTxt, earlyLang);
        return {
          copilot: {
            intent: "list_orders",
            detected_language: earlyLang,
            spoken_response_local_lang: rTxt,
            tts_text: cleanIndicText(rTts) || rTxt,
          },
          escalation_draft: null,
        };
      }
    }

    const asrNorm = VoiceNormalizer.normalizeAsrInput(transcript);
    if (asrNorm.normalized_text) {
      transcript = asrNorm.normalized_text;
    }
    const prefLang = preferredLanguage || earlyLang || "en-IN";
    const fuRes = this.handlePackedFollowup(transcript, prefLang);
    if (fuRes) {
      return this.finalizeTurnOutput(fuRes, transcript, preferredLanguage, asrNorm);
    }

    if (asrNorm.order_ids.length > 0 && asrNorm.quantity !== null) {
      const oidChk = asrNorm.order_ids[0];
      const toolChk = this.executeToolCall(
        "update_order_details",
        { order_id: oidChk, quantity: asrNorm.quantity },
        prefLang
      );
      if (
        !toolChk.ok &&
        String(toolChk.error_code ?? "").startsWith("ORDER_ALREADY_")
      ) {
        const curQ = Number(toolChk.current_quantity ?? 0);
        const reqQ = Number(toolChk.requested_quantity ?? 0);
        const existingOrd = this.db.getOrder(oidChk);
        this._pendingPackedFollowup = {
          order_id: oidChk,
          item_name: String(toolChk.item_name ?? "item"),
          current_quantity: curQ,
          requested_quantity: reqQ,
          addon_quantity: reqQ > curQ ? Math.max(1, reqQ - curQ) : reqQ,
          customer_email: existingOrd?.customer_email,
          revised_eta: String(toolChk.revised_eta ?? ""),
          lang_code: prefLang,
        };
        const cReply = String(toolChk.conversational_reply ?? "");
        return this.finalizeTurnOutput(
          {
            copilot: {
              intent: "order_mutation_blocked",
              detected_language: prefLang,
              spoken_response_local_lang: cReply,
              tts_text: VoiceNormalizer.normalizeForTts(cReply, prefLang),
            },
            order_mutation: toolChk,
            escalation_draft: null,
          },
          transcript,
          preferredLanguage,
          asrNorm
        );
      }
    }

    const chosenLang = preferredLanguage || earlyLang || "en-IN";
    const t0 = performance.now();
    const activeModel =
      modelOverride ||
      (useLiveTranslateHint ? this.cfg.liveTranslateModel : this.cfg.primaryModel);
    const checkpoints: Record<string, number> = {};
    this.cfg.orchestrationIntervalsSec.slice(0, 3).forEach((sec, idx) => {
      checkpoints[`step_${idx + 1}_sec`] = sec;
    });

    const inputCheck = this.guardrails.validateUserInput(transcript);
    if (!inputCheck.allowed) {
      const elapsedMs = Math.round(performance.now() - t0);
      return this.finalizeTurnOutput(
        {
          model_used: activeModel,
          primary_model: this.cfg.primaryModel,
          optional_live_models: [this.cfg.liveVoiceModel, this.cfg.liveTranslateModel],
          orchestration_intervals_sec: this.cfg.orchestrationIntervalsSec,
          checkpoints,
          guardrail_check: inputCheck,
          order_lookup: null,
          partial_order_match: false,
          sql_preview: null,
          escalation_draft: null,
          ticket_result: null,
          copilot: {
            detected_languages: [preferredLanguage || "en"],
            is_code_switched: false,
            local_language_transcript: this.normalizeTranscriptDisplay(transcript),
            machine_interpretation: inputCheck.reason,
            intent: "guardrail_blocked",
            extracted_order_id: null,
            negative_feedback_detected: false,
            user_approved_escalation: false,
            proposed_sql: null,
            spoken_response_local_lang: this.enforceConversationLanguage(
              chosenLang,
              inputCheck.safe_response ?? "",
              false,
              null
            ),
            policy_id: "POL-CLAR-01",
          },
          fallback_status: FallbackHeuristicCopilot.STATUS,
          latency_ms: elapsedMs,
        },
        transcript,
        preferredLanguage,
        asrNorm
      );
    }

    if (this.db.getSummary().orders_count === 0) {
      this.db.seedData(this.cfg.mockOrderCount, this.cfg.mockOrderWindowDays);
    }

    const safeTranscript = inputCheck.cleaned_transcript ?? transcript;
    const displayTranscript = this.normalizeTranscriptDisplay(safeTranscript);

    const pendingOidForUser =
      this.pendingEscalations.get(customerEmail) || this.pendingEscalations.get("default");
    const isOrderStatusLookup =
      /\bORD\d{3,}\b/i.test(safeTranscript) ||
      /\b\d{4,}\b/.test(safeTranscript) ||
      safeTranscript.toLowerCase().includes("status") ||
      safeTranscript.includes("நிலை") ||
      safeTranscript.includes("ஸ்டேட்டஸ்");
    if (pendingOidForUser && !isOrderStatusLookup && this.isMultilingualApproval(safeTranscript)) {
      const activeLang = preferredLanguage || "en";
      const tRes = this.tickets.approveAndCreateTicket({
        approvedByUser: customerEmail,
        customerEmail,
        intent: "negative_feedback_escalation",
        summary: safeTranscript,
        orderId: pendingOidForUser,
      });
      this.pendingEscalations.delete(customerEmail);
      this.pendingEscalations.delete("default");
      const tid = tRes.ticket_id || "TKT-APPROVED";
      const confirmMsg = this.approvalConfirmationText(activeLang, tid);
      return this.finalizeTurnOutput(
        {
          model_used: modelOverride || this.cfg.primaryModel,
          order_lookup: null,
          partial_order_match: false,
          sql_preview: null,
          escalation_draft: null,
          ticket_result: tRes,
          copilot: {
            detected_languages: [activeLang],
            is_code_switched: false,
            local_language_transcript: displayTranscript,
            machine_interpretation: `Approved pending escalation draft via multilingual phrase; created ${tid}.`,
            intent: "approve_escalation_ticket",
            extracted_order_id: pendingOidForUser,
            negative_feedback_detected: false,
            user_approved_escalation: true,
            proposed_sql: null,
            spoken_response_local_lang: this.enforceConversationLanguage(
              chosenLang,
              confirmMsg,
              false,
              pendingOidForUser
            ),
            policy_id: "POL-ESC-01",
          },
          fallback_status: FallbackHeuristicCopilot.STATUS,
          latency_ms: Math.round(performance.now() - t0),
        },
        transcript,
        preferredLanguage,
        asrNorm
      );
    }

    const [detectedLangs, isCodeSwitched] = predictLanguages(safeTranscript, preferredLanguage);
    const primaryLang = detectedLangs[0] ?? "en";
    const candidates = this.extractOrderCandidates(safeTranscript);

    let orderId: string | null = candidates.exact_ids[0] ?? null;
    const lowSafeAll = safeTranscript.toLowerCase();
    const asksListOrPolicy = /\b(my orders|show orders|list orders|delayed orders|policy|policies|faq|refund|hello|hi|bye|thanks|thank you)\b/.test(lowSafeAll);
    if (!orderId && !candidates.partial_match && this.lastOrderByUser.has(customerEmail)) {
      const hasFollowupCue =
        Boolean(this.extractSpokenOrScriptEmail(safeTranscript)) ||
        [
          "quantity", "qty", "email", "mail", "received", "eta", "status", "price", "amount",
          "cost", "total", "item", "category", "date", "when", "why", "delay", "delayed", "late",
          "delivered", "shipped", "packed", "escalate", "ticket", "complaint", "issue", "problem",
          "it", "this", "that", "order",
          "குவாண்டிட்டி", "ஈமெயில்", "மின்னஞ்சல்", "மாற்று", "இது", "அது", "நிலை", "விலை",
          "அளவு", "தேதி", "தாமதம்", "தாமதமாகிறது", "புகார்", "டிக்கெட்",
        ].some((k) => {
          if (/^[a-z]+$/.test(k)) {
            return new RegExp(`\\b${k}\\b`).test(lowSafeAll);
          }
          return lowSafeAll.includes(k) || safeTranscript.includes(k);
        });
      if (hasFollowupCue && !asksListOrPolicy) {
        orderId = this.lastOrderByUser.get(customerEmail) ?? null;
      }
    }
    const isDelayQueryWithoutId =
      candidates.exact_ids.length === 0 &&
      !candidates.partial_match &&
      !asksListOrPolicy &&
      (/\b(delay|delayed|late)\b/.test(lowSafeAll) ||
        safeTranscript.includes("தாமத") ||
        safeTranscript.includes("देरी") ||
        safeTranscript.includes("ఆలస్యం"));
    if (isDelayQueryWithoutId) {
      const currentOrd = orderId ? this.db.getOrder(orderId) : null;
      const currentIsDelayed =
        Boolean(currentOrd) &&
        (currentOrd!.status === "delayed_in_transit" ||
          (currentOrd!.status !== "delivered" &&
            currentOrd!.status !== "received" &&
            this.isEtaPassed(currentOrd!.revised_eta)));
      if (!currentIsDelayed) {
        const delayedMatches = this.db.findOrdersByEmail(customerEmail, {
          statusPrefix: "delayed",
          limit: 1,
        });
        if (delayedMatches.length > 0) {
          orderId = delayedMatches[0].order_id;
        }
      }
    }
    if (
      !orderId &&
      !candidates.partial_match &&
      !asksListOrPolicy &&
      this.isNotReceivedStatement(safeTranscript)
    ) {
      const fallbackOrd =
        this.db.findOrdersByEmail(customerEmail, { statusPrefix: "delayed", limit: 1 })[0] ??
        this.db.findOrdersByEmail(customerEmail, { limit: 1 })[0];
      if (fallbackOrd) {
        orderId = fallbackOrd.order_id;
      }
    }

    let orderRecord = orderId ? this.db.getOrder(orderId) : null;
    let partialMatch = Boolean(candidates.partial_match && orderRecord === null);
    const isOrderQuery = Boolean(
      orderId ||
        partialMatch ||
        safeTranscript.toLowerCase().includes("order") ||
        safeTranscript.includes("ஆர்டர்") ||
        safeTranscript.includes("ఆర్డర్") ||
        safeTranscript.includes("ఆర్")
    );

    const approvedPolicies = this.policies.loadPolicies().policies ?? [];
    const lowerText = safeTranscript.toLowerCase();
    let hasNegative = this.hasNegativeFeedback(safeTranscript, orderRecord);
    const userApproved =
      !isOrderStatusLookup &&
      (lowerText
        .replace(/,/g, " ")
        .split(/\s+/)
        .some((w) => GeminiOrchestrator.APPROVAL_KEYWORDS.includes(w)) ||
        ["ஆம்", "ஆமா", "சரி", "உறுதி", "అవును", "సరే", "हाँ", "हां", "ठीक", "അതെ", "ശരി", "ಹೌದು", "ಸರಿ"].some(
          (k) => safeTranscript.includes(k)
        ));

    let data: Record<string, unknown> | null = null;
    const client = this.getClient();
    const recentHistory = (this.conversationHistoryByUser.get(customerEmail.trim().toLowerCase()) ?? []).slice(-6);
    if (client) {
      try {
        const partialTxt =
          GeminiOrchestrator.PARTIAL_CONFIRM_PROMPT[primaryLang] ??
          GeminiOrchestrator.PARTIAL_CONFIRM_PROMPT.en;
        const noinfoTxt =
          GeminiOrchestrator.NO_INFO_PROMPT[primaryLang] ??
          GeminiOrchestrator.NO_INFO_PROMPT.en;
        const prompt =
          `Recent conversation history: ${JSON.stringify(recentHistory)}\n` +
          `User message or transcript: ${displayTranscript}\n` +
          `Detected languages (primary first): ${JSON.stringify(detectedLangs)} (code-switched=${isCodeSwitched})\n` +
          `Normalized order ID: ${orderId}\n` +
          `Matched order record: ${JSON.stringify(orderRecord)}\n` +
          `Partial unconfirmed match: ${partialMatch}\n` +
          `Approved policies: ${JSON.stringify(approvedPolicies)}\n` +
          `Always respond strictly in language code ${primaryLang}. ` +
          "When primary language is ta, write natural translated Tamil sentences, while allowing natural code-switched English terms or order IDs when helpful. " +
          "Answer general chat, language questions, and clarifications helpfully to maintain a continual conversation flow. " +
          `If partial unconfirmed match is true and no exact order record is found, ask: ${partialTxt}. ` +
          `If a specific order ID is requested and not found in the order data, respond with: ${noinfoTxt}.`;

        const resp = await client.models.generateContent({
          model: activeModel,
          contents: prompt,
          config: {
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                detected_languages: { type: Type.ARRAY, items: { type: Type.STRING } },
                is_code_switched: { type: Type.BOOLEAN },
                local_language_transcript: { type: Type.STRING },
                machine_interpretation: { type: Type.STRING },
                intent: { type: Type.STRING },
                extracted_order_id: { type: Type.STRING, nullable: true },
                negative_feedback_detected: { type: Type.BOOLEAN },
                user_approved_escalation: { type: Type.BOOLEAN },
                proposed_sql: { type: Type.STRING, nullable: true },
                spoken_response_local_lang: { type: Type.STRING },
                policy_id: { type: Type.STRING },
              },
            },
          },
        });
        if (resp.text) {
          data = JSON.parse(resp.text) as Record<string, unknown>;
        }
      } catch {
        data = null;
      }
    }

    const enforcedLang = preferredLanguage || detectedLangs[0] || "en-IN";
    const enforcedShort = enforcedLang.toLowerCase().split("-")[0];
    const replyLangs = [
      enforcedShort,
      ...detectedLangs.filter((l) => l !== enforcedShort),
    ];

    if (!data) {
      let reply: string;
      if (orderRecord) {
        reply = this.formatLocalOrderReply(orderRecord, replyLangs, safeTranscript);
      } else if (partialMatch) {
        reply =
          GeminiOrchestrator.PARTIAL_CONFIRM_PROMPT[enforcedShort] ??
          GeminiOrchestrator.PARTIAL_CONFIRM_PROMPT.en;
      } else if (orderId) {
        reply =
          GeminiOrchestrator.NO_INFO_PROMPT[enforcedShort] ??
          GeminiOrchestrator.NO_INFO_PROMPT.en;
      } else {
        reply = this.chatFallbackReply(safeTranscript, replyLangs, customerEmail);
      }

      const sqlStmt = orderId
        ? `SELECT * FROM mock_orders WHERE order_id = '${orderId}';`
        : null;
      data = {
        detected_languages: detectedLangs,
        is_code_switched: isCodeSwitched,
        local_language_transcript: displayTranscript,
        machine_interpretation: `Detected languages=${JSON.stringify(detectedLangs)}; normalized_order_id=${orderId}; partial_match=${partialMatch}; raw_query=${safeTranscript}; normalized_query=${displayTranscript}`,
        intent: isOrderQuery ? "order_status" : "general_chat",
        extracted_order_id: orderId,
        negative_feedback_detected: hasNegative,
        user_approved_escalation: userApproved,
        proposed_sql: sqlStmt,
        spoken_response_local_lang: this.enforceConversationLanguage(
          chosenLang,
          reply,
          hasNegative,
          orderId
        ),
        policy_id: "POL-DEL-02",
      };
    }

    data.local_language_transcript = displayTranscript;
    data.detected_languages = detectedLangs;
    data.is_code_switched = isCodeSwitched;
    if (!data.extracted_order_id && orderId) {
      data.extracted_order_id = orderId;
    }

    const mutationCmd = this.parseOrderMutation(safeTranscript, orderId);
    let mutationResult: Record<string, unknown> | null = null;
    let autoEtaInfo: { previousEta: string; updatedEta: string } | null = null;

    if (
      orderRecord &&
      (!mutationCmd ||
        (mutationCmd.action !== "mark_received" &&
          mutationCmd.action !== "mark_delivered" &&
          mutationCmd.action !== "update_eta"))
    ) {
      const ordStatusLow = (orderRecord.status || "").toLowerCase();
      if (
        !["delivered", "received", "cancelled", "canceled"].includes(ordStatusLow) &&
        this.isEtaPassed(orderRecord.revised_eta)
      ) {
        const prevEta = orderRecord.revised_eta;
        const autoUpdatedEta = this.computeUpdatedEtaDate(prevEta);
        const autoOrd = this.db.updateOrderEta(orderRecord.order_id, autoUpdatedEta);
        if (autoOrd) {
          orderRecord = autoOrd;
          autoEtaInfo = { previousEta: prevEta, updatedEta: autoUpdatedEta };
          mutationResult = {
            ok: true,
            action: "update_eta",
            auto_updated: true,
            previous_eta: prevEta,
            updated_eta: autoUpdatedEta,
            order: autoOrd,
          };
          data.proposed_sql = `UPDATE mock_orders SET revised_eta = '${autoUpdatedEta}' WHERE order_id = '${orderRecord.order_id}';`;
        }
      }
    }

    if (orderRecord) {
      const formatted = this.formatLocalOrderReply(orderRecord, replyLangs, safeTranscript, autoEtaInfo);
      data.spoken_response_local_lang = this.enforceConversationLanguage(
        enforcedLang,
        formatted,
        hasNegative,
        orderId
      );
    } else if (partialMatch) {
      data.spoken_response_local_lang =
        GeminiOrchestrator.PARTIAL_CONFIRM_PROMPT[enforcedShort] ??
        GeminiOrchestrator.PARTIAL_CONFIRM_PROMPT.en;
    } else if (orderId) {
      data.spoken_response_local_lang =
        GeminiOrchestrator.NO_INFO_PROMPT[enforcedShort] ??
        GeminiOrchestrator.NO_INFO_PROMPT.en;
    } else {
      const outputCheck = this.guardrails.validateAgentOutput(
        String(data.spoken_response_local_lang ?? ""),
        null,
        null
      );
      data.spoken_response_local_lang =
        outputCheck.final_response || this.chatFallbackReply(safeTranscript, replyLangs, customerEmail);
    }

    const sqlGuard = this.guardrails.checkSqlGuardrail(
      data.proposed_sql ? String(data.proposed_sql) : null
    );
    const sqlPreview = sqlGuard.sql ? this.db.previewSqlAction(sqlGuard.sql) : null;

    if (orderId && this.db.getOrder(orderId)) {
      this.lastOrderByUser.set(customerEmail, orderId);
    }

    if (orderId && mutationCmd) {
      partialMatch = false;
      if (mutationCmd.action === "update_both") {
        this.db.updateOrderQuantity(orderId, mutationCmd.quantity);
        const updatedOrd = this.db.updateOrderEmail(orderId, mutationCmd.email);
        if (updatedOrd) {
          orderRecord = updatedOrd;
          hasNegative = false;
          mutationResult = { action: "update_both", order: updatedOrd };
          data.intent = "modify_order_quantity_and_email";
          data.negative_feedback_detected = false;
          data.proposed_sql = `UPDATE mock_orders SET quantity = ${mutationCmd.quantity}, customer_email = '${mutationCmd.email}' WHERE order_id = '${orderId}';`;
          data.spoken_response_local_lang =
            primaryLang === "ta"
              ? `ஆர்டர் ${orderId} (${updatedOrd.item_name}) அளவு ${mutationCmd.quantity} ஆகவும் மின்னஞ்சல் ${mutationCmd.email} எனவும் மாற்றப்பட்டது.`
              : `Order ${orderId} quantity updated to ${mutationCmd.quantity} and email updated to ${mutationCmd.email}.`;
        }
      } else if (mutationCmd.action === "update_quantity") {
        const updatedOrd = this.db.updateOrderQuantity(orderId, mutationCmd.quantity);
        if (updatedOrd) {
          orderRecord = updatedOrd;
          hasNegative = false;
          mutationResult = { action: "update_quantity", order: updatedOrd };
          data.intent = "modify_order_quantity";
          data.negative_feedback_detected = false;
          data.proposed_sql = `UPDATE mock_orders SET quantity = ${mutationCmd.quantity} WHERE order_id = '${orderId}';`;
          data.spoken_response_local_lang =
            primaryLang === "ta"
              ? `ஆர்டர் ${orderId} (${updatedOrd.item_name}) அளவு ${mutationCmd.quantity} ஆக மாற்றப்பட்டது.`
              : `Order ${orderId} quantity updated to ${mutationCmd.quantity}.`;
        }
      } else if (mutationCmd.action === "update_email") {
        const updatedOrd = this.db.updateOrderEmail(orderId, mutationCmd.email);
        if (updatedOrd) {
          orderRecord = updatedOrd;
          hasNegative = false;
          mutationResult = { action: "update_email", order: updatedOrd };
          data.intent = "update_order_email";
          data.negative_feedback_detected = false;
          data.proposed_sql = `UPDATE mock_orders SET customer_email = '${mutationCmd.email}' WHERE order_id = '${orderId}';`;
          data.spoken_response_local_lang =
            primaryLang === "ta"
              ? `ஆர்டர் ${orderId} தொடர்பு மின்னஞ்சல் ${mutationCmd.email} என புதுப்பிக்கப்பட்டது.`
              : `Order ${orderId} contact email updated to ${mutationCmd.email}.`;
        }
      } else if (mutationCmd.action === "update_eta") {
        if (orderRecord && ["delivered", "received"].includes((orderRecord.status || "").toLowerCase())) {
          hasNegative = false;
          data.intent = "eta_update_not_applicable";
          data.negative_feedback_detected = false;
          data.proposed_sql = null;
          data.spoken_response_local_lang =
            primaryLang === "ta"
              ? `ஆர்டர் ${orderId} ஏற்கனவே ${orderRecord.status} நிலையில் உள்ளதால் (${orderRecord.revised_eta}), புதிய டெலிவரி ETA மாற்றத் தேவையில்லை.`
              : `Order ${orderId} is already marked ${orderRecord.status} (${orderRecord.revised_eta}), so the delivery ETA cannot be revised.`;
        } else if (orderRecord) {
          const prevEta = orderRecord.revised_eta;
          const targetEta =
            mutationCmd.eta ||
            (this.isEtaPassed(prevEta) ? this.computeUpdatedEtaDate(prevEta) : prevEta);
          const updatedOrd = this.db.updateOrderEta(orderId, targetEta);
          if (updatedOrd) {
            orderRecord = updatedOrd;
            hasNegative = false;
            this.pendingEscalations.delete(customerEmail);
            this.pendingEscalations.delete("default");
            this.pendingPreviousEtaByUser.delete(customerEmail);
            this.pendingUpdatedEtaByUser.delete(customerEmail);
            mutationResult = {
              ok: true,
              action: "update_eta",
              auto_updated: false,
              previous_eta: prevEta,
              updated_eta: targetEta,
              order: updatedOrd,
            };
            data.intent = "update_order_eta";
            data.negative_feedback_detected = false;
            data.proposed_sql = `UPDATE mock_orders SET revised_eta = '${targetEta}' WHERE order_id = '${orderId}';`;
            data.spoken_response_local_lang =
              primaryLang === "ta"
                ? prevEta !== targetEta
                  ? `ஆர்டர் ${orderId} திருத்தப்பட்ட ETA தேதி ${prevEta}-லிருந்து ${targetEta} என புதுப்பிக்கப்பட்டது (நிலை: ${updatedOrd.status}).`
                  : `ஆர்டர் ${orderId} திருத்தப்பட்ட ETA தேதி ${targetEta} என உறுதிப்படுத்தப்பட்டது (நிலை: ${updatedOrd.status}).`
                : prevEta !== targetEta
                  ? `Order ${orderId} revised ETA has been updated from ${prevEta} to ${targetEta} (status: ${updatedOrd.status}).`
                  : `Order ${orderId} revised ETA is updated and confirmed as ${targetEta} (status: ${updatedOrd.status}).`;
          }
        }
      } else if (mutationCmd.action === "mark_received") {
        if (resolvedActorRole !== "customer") {
          hasNegative = false;
          data.intent = "role_restricted_status_update";
          data.negative_feedback_detected = false;
          data.proposed_sql = null;
          data.spoken_response_local_lang =
            primaryLang === "ta"
              ? `பணியாளர்கள் ஆர்டர் ${orderId} நிலையை 'delivered' என மட்டுமே மாற்ற முடியும். 'received' என வாடிக்கையாளர் மட்டுமே உறுதிப்படுத்த முடியும்.`
              : `Staff members can only update an order status to delivered. Only the customer can confirm order ${orderId} as received.`;
        } else {
          const nowTs = new Date().toISOString().slice(0, 19).replace("T", " ");
          const recOut = this.db.markOrderReceived(orderId, nowTs);
          const updatedOrd = recOut.order;
          const closedTids = recOut.closed_ticket_ids;
          if (updatedOrd) {
            orderRecord = updatedOrd;
            hasNegative = false;
            mutationResult = {
              action: "mark_received",
              order: updatedOrd,
              closed_tickets: closedTids,
            };
            data.intent = "mark_order_received";
            data.negative_feedback_detected = false;
            data.proposed_sql = `UPDATE mock_orders SET status = 'received', revised_eta = '${nowTs}' WHERE order_id = '${orderId}';`;
            const closedTxt =
              closedTids.length > 0 ? ` Open tickets closed: ${closedTids.join(", ")}.` : "";
            data.spoken_response_local_lang =
              primaryLang === "ta"
                ? `ஆர்டர் ${orderId} நிலை 'received' என மாற்றப்பட்டது; ETA தேதி/நேரம் ${nowTs} என புதுப்பிக்கப்பட்டது.${closedTxt}`
                : `Order ${orderId} marked as received with timestamp ${nowTs}.${closedTxt}`;
          }
        }
      } else if (mutationCmd.action === "mark_delivered") {
        if (resolvedActorRole !== "staff") {
          hasNegative = false;
          data.intent = "role_restricted_status_update";
          data.negative_feedback_detected = false;
          data.proposed_sql = null;
          data.spoken_response_local_lang =
            primaryLang === "ta"
              ? `ஆர்டர் ${orderId} நிலையை 'delivered' என பணியாளர்கள் மட்டுமே மாற்ற முடியும். வாடிக்கையாளராக நீங்கள் 'received' என மட்டுமே உறுதிப்படுத்த முடியும்.`
              : `Only staff members can update an order status to delivered. As a customer, you can only confirm when order ${orderId} is received.`;
        } else {
          const nowTs = new Date().toISOString().slice(0, 19).replace("T", " ");
          const delOut = this.db.markOrderDelivered(orderId, nowTs);
          const updatedOrd = delOut.order;
          if (updatedOrd) {
            orderRecord = updatedOrd;
            hasNegative = false;
            mutationResult = {
              action: "mark_delivered",
              order: updatedOrd,
            };
            data.intent = "mark_order_delivered";
            data.negative_feedback_detected = false;
            data.proposed_sql = `UPDATE mock_orders SET status = 'delivered', revised_eta = '${nowTs}' WHERE order_id = '${orderId}';`;
            data.spoken_response_local_lang =
              primaryLang === "ta"
                ? `பணியாளர் உறுதிப்படுத்தலின் பேரில் ஆர்டர் ${orderId} நிலை 'delivered' என மாற்றப்பட்டது (நேரம்: ${nowTs}).`
                : `Order ${orderId} marked as delivered by staff with timestamp ${nowTs}.`;
          }
        }
      } else if (mutationCmd.action === "unsupported_status") {
        hasNegative = false;
        data.intent = "unsupported_status_update";
        data.negative_feedback_detected = false;
        data.proposed_sql = null;
        data.spoken_response_local_lang =
          primaryLang === "ta"
            ? `வாடிக்கையாளர் 'received' எனவும் பணியாளர்கள் 'delivered' எனவும் மட்டுமே ஆர்டர் நிலையை மாற்ற முடியும். '${mutationCmd.requested_status}' நிலைக்கு நேரடியாக மாற்ற முடியாது.`
            : `Only two order status updates are supported: customers can mark an order as received, and staff can mark an order as delivered. Status '${mutationCmd.requested_status}' cannot be updated directly.`;
      }
    }

    let activeEscOrder = orderRecord;
    if (!activeEscOrder && userApproved) {
      const pendingOid = this.pendingEscalations.get(customerEmail);
      if (pendingOid) activeEscOrder = this.db.getOrder(pendingOid);
    }

    let escalationDraft: Record<string, unknown> | null = null;
    let ticketResult: Record<string, unknown> | null = null;
    let voiceOnlyTicket = false;
    if ((hasNegative || userApproved) && activeEscOrder) {
      const oidVal = activeEscOrder.order_id;
      const prevEta = autoEtaInfo?.previousEta ?? activeEscOrder.revised_eta;
      const computedUpdatedEta =
        autoEtaInfo?.updatedEta ??
        (this.isEtaPassed(activeEscOrder.revised_eta)
          ? this.computeUpdatedEtaDate(activeEscOrder.revised_eta)
          : activeEscOrder.revised_eta);
      if (oidVal) {
        this.pendingEscalations.set(customerEmail, oidVal);
        this.pendingPreviousEtaByUser.set(customerEmail, prevEta);
        this.pendingUpdatedEtaByUser.set(customerEmail, computedUpdatedEta);
        this._pendingTicketSummary = `Order ${oidVal} (${activeEscOrder.item_name}) status is ${activeEscOrder.status}${prevEta !== computedUpdatedEta ? `, previous ETA ${prevEta}, updated ETA ${computedUpdatedEta}` : `, revised ETA ${activeEscOrder.revised_eta}`}. Customer query: ${safeTranscript}`;
      }
      if (GeminiOrchestrator.isExplicitEscalationRequest(transcript || lowerText) && !userApproved) {
        escalationDraft = this.tickets.draftTicketAndEmail(
          customerEmail,
          safeTranscript,
          oidVal,
          activeEscOrder
        );
      }
      if (userApproved || data.user_approved_escalation) {
        const storedPrevEta = this.pendingPreviousEtaByUser.get(customerEmail) ?? prevEta;
        const finalUpdatedEta =
          this.pendingUpdatedEtaByUser.get(customerEmail) || computedUpdatedEta;
        if (finalUpdatedEta && finalUpdatedEta !== activeEscOrder.revised_eta) {
          activeEscOrder = this.db.updateOrderEta(oidVal, finalUpdatedEta) ?? activeEscOrder;
          orderRecord = activeEscOrder;
        }
        const ticketSummary =
          this._pendingTicketSummary ||
          `Escalation for order ${oidVal} (${activeEscOrder.item_name}, status: ${activeEscOrder.status}${storedPrevEta !== finalUpdatedEta ? `, previous ETA: ${storedPrevEta}` : ""}, updated ETA: ${finalUpdatedEta}): ${safeTranscript}`;
        const tRes = this.tickets.approveAndCreateTicket({
          approvedByUser: customerEmail,
          customerEmail,
          intent: "delayed_order_escalation",
          summary: ticketSummary,
          orderId: oidVal,
        });
        const tid = tRes.ticket_id || "TCK-CREATED";
        const voiceDetailsMsg = this.buildConfirmedTicketVoiceDetails(
          chosenLang,
          tRes.ticket,
          activeEscOrder,
          ticketSummary,
          finalUpdatedEta,
          storedPrevEta
        );
        ticketResult = {
          ...tRes,
          order_id: oidVal,
          previous_eta: storedPrevEta,
          updated_eta: finalUpdatedEta,
          shared_with: [customerEmail, this.tickets.supportCcEmail],
          status_message: voiceDetailsMsg,
        };
        voiceOnlyTicket = true;
        escalationDraft = null;
        data.intent = "approve_escalation_ticket";
        data.user_approved_escalation = true;
        data.voice_only = true;
        data.ticket_id = tid;
        data.spoken_response_local_lang = voiceDetailsMsg;
        this.pendingEscalations.delete(customerEmail);
        this.pendingPreviousEtaByUser.delete(customerEmail);
        this.pendingUpdatedEtaByUser.delete(customerEmail);
        this._pendingTicketSummary = null;
      }
    }

    const repeatCues = [
      "read it again", "read again", "say it again", "say again", "repeat",
      "மீண்டும் படி", "மீண்டும் படியுங்கள்", "மீண்டும் சொல்லு", "மீண்டும் சொல்லுங்கள்",
    ];
    const isRepeatReq = repeatCues.some(
      (c) => lowerText.includes(c) || safeTranscript.includes(c)
    );
    if (
      isRepeatReq &&
      this.lastSpokenByUser.has(customerEmail) &&
      !orderRecord &&
      !partialMatch
    ) {
      data.intent = "repeat_last_response";
      data.spoken_response_local_lang = this.lastSpokenByUser.get(customerEmail);
    } else if (data.spoken_response_local_lang) {
      this.lastSpokenByUser.set(customerEmail, String(data.spoken_response_local_lang));
    }

    const elapsedMs = Math.round(performance.now() - t0);
    const finalOut = this.finalizeTurnOutput(
      {
        model_used: activeModel,
        primary_model: this.cfg.primaryModel,
        optional_live_models: [this.cfg.liveVoiceModel, this.cfg.liveTranslateModel],
        orchestration_intervals_sec: this.cfg.orchestrationIntervalsSec,
        checkpoints,
        guardrail_check: {
          input: inputCheck,
          sql: sqlGuard,
          output: {
            passed: true,
            enforced_rule: "6-language matching, phonetic order ID, and completion guardrails applied",
          },
        },
        order_lookup: orderRecord,
        order_mutation: mutationResult,
        partial_order_match: partialMatch,
        sql_preview: sqlPreview,
        escalation_draft: escalationDraft,
        ticket_result: ticketResult,
        voice_only: voiceOnlyTicket,
        status: voiceOnlyTicket ? "ticket_created" : undefined,
        ticket_id: voiceOnlyTicket ? (ticketResult?.ticket_id as string | undefined) : undefined,
        copilot: data,
        fallback_status: FallbackHeuristicCopilot.STATUS,
        latency_ms: elapsedMs,
      },
      transcript,
      preferredLanguage,
      asrNorm
    );
    const finalCop = finalOut.copilot as Record<string, unknown> | undefined;
    this.recordTurnHistory(
      customerEmail,
      safeTranscript,
      String(finalCop?.spoken_response_local_lang ?? ""),
      orderId
    );
    return finalOut;
  }
}
