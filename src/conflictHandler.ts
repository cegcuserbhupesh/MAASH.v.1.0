export const CONFLICT_KEYWORDS: readonly string[] = [
  // English
  "conflict",
  "contradict",
  "mismatch",
  "discrepancy",
  "wrong quantity",
  "wrong item",
  "wrong order",
  "double charged",
  "charged twice",
  "duplicate charge",
  "billed twice",
  "does not match",
  "doesn't match",
  "not what i ordered",
  "dispute",
  // Hindi
  "विवाद",
  "गलत मात्रा",
  "गलत आइटम",
  "मेल नहीं खाता",
  "दो बार चार्ज",
  "अंतर",
  "galat",
  "mismatch hai",
  // Tamil
  "முரண்பாடு",
  "தவறான அளவு",
  "தவறான பொருள்",
  "பொருந்தவில்லை",
  "இரண்டு முறை",
  "மோதல்",
  // Telugu
  "విభేదం",
  "తప్పు పరిమాణం",
  "సరిపోలడం లేదు",
  "రెండుసార్లు ఛార్జ్",
  // Kannada
  "ಸಂಘರ್ಷ",
  "ತಪ್ಪು ಪ್ರಮಾಣ",
  "ಹೊಂದಿಕೆಯಾಗುತ್ತಿಲ್ಲ",
  "ಎರಡು ಬಾರಿ",
  // Malayalam
  "വൈരുദ്ധ്യം",
  "തെറ്റായ അളവ്",
  "പൊരുത്തപ്പെടുന്നില്ല",
  "രണ്ടു തവണ",
];

export const VOICE_ONLY_TICKET_TEMPLATES: Record<string, string> = {
  "en-IN":
    "Conflict detected in your request. I have created support ticket {ticket_id}" +
    "{order_part} and notified the support team. Summary: {summary}.",
  "hi-IN":
    "आपके अनुरोध में विरोधाभास पाया गया है। मैंने सपोर्ट टिकट {ticket_id}" +
    "{order_part} बना दिया है और सपोर्ट टीम को भेज दिया है। विवरण: {summary}।",
  "ta-IN":
    "உங்கள் கோரிக்கையில் முரண்பாடு கண்டறியப்பட்டது. ஆதரவு டிக்கெட் {ticket_id}" +
    "{order_part} உருவாக்கப்பட்டு ஆதரவு குழுவிற்கு அனுப்பப்பட்டுள்ளது. விவரம்: {summary}.",
  "te-IN":
    "మీ అభ్యర్థనలో విభేదం గుర్తించబడింది. సపోర్ట్ టికెట్ {ticket_id}" +
    "{order_part} సృష్టించబడింది మరియు సపోర్ట్ టీమ్‌కు పంపబడింది. వివరాలు: {summary}.",
  "kn-IN":
    "ನಿಮ್ಮ ವಿನಂತಿಯಲ್ಲಿ ಸಂಘರ್ಷ ಕಂಡುಬಂದಿದೆ. ಬೆಂಬಲ ಟಿಕೆಟ್ {ticket_id}" +
    "{order_part} ರಚಿಸಲಾಗಿದೆ ಮತ್ತು ಬೆಂಬಲ ತಂಡಕ್ಕೆ ಕಳುಹಿಸಲಾಗಿದೆ. ವಿವರ: {summary}.",
  "ml-IN":
    "നിങ്ങളുടെ അഭ്യർത്ഥനയിൽ വൈരുദ്ധ്യം കണ്ടെത്തി. സപ്പോർട്ട് ടിക്കറ്റ് {ticket_id}" +
    "{order_part} സൃഷ്ടിച്ച് സപ്പോർട്ട് ടീമിന് അയച്ചിട്ടുണ്ട്. വിശദാംശങ്ങൾ: {summary}.",
};

export const ORDER_PART_TEMPLATES: Record<string, string> = {
  "en-IN": " for order {order_id}",
  "hi-IN": " (ऑर्डर {order_id} के लिए)",
  "ta-IN": " (ஆர்டர் {order_id})",
  "te-IN": " (ఆర్డర్ {order_id})",
  "kn-IN": " (ಆರ್ಡರ್ {order_id})",
  "ml-IN": " (ഓർഡർ {order_id})",
};

export interface ConflictDetectionResult {
  reason: string;
  order_id: string | null;
}

export function detectAudioConflict(
  text: string,
  orderRecord?: { order_id?: string; status?: string } | Record<string, unknown> | null
): ConflictDetectionResult | null {
  const raw = (text ?? "").trim();
  if (!raw) return null;
  const low = raw.toLowerCase();

  // 1. Multiple distinct order IDs in a single instruction
  const orderIds = Array.from(new Set(raw.match(/\bORD[- ]?\d{3,6}\b/gi) ?? []));
  const normalizedOids = orderIds.map((o) => {
    const up = o.toUpperCase().replace(/\s+/g, "-");
    return up.startsWith("ORD-") ? up : up.replace("ORD", "ORD-");
  });
  const uniqueOids = Array.from(new Set(normalizedOids));
  if (uniqueOids.length >= 2) {
    return {
      reason: `Conflicting order IDs mentioned in audio input: ${uniqueOids.join(", ")}`,
      order_id: uniqueOids[0],
    };
  }

  // 2. Contradictory actions in the same utterance
  const hasCancel = /\b(cancel|stop|abort|रद्द|ரத்து)\b/i.test(low);
  const hasCreateOrDeliver = /\b(create|deliver|ship|confirm|place order|बनाओ|உருவாக்கு)\b/i.test(low);
  if (hasCancel && hasCreateOrDeliver && !/\bticket\b/i.test(low)) {
    const oid =
      uniqueOids[0] ?? (orderRecord?.order_id ? String(orderRecord.order_id) : null);
    return {
      reason: "Contradictory order instructions detected (both create/deliver and cancel requested).",
      order_id: oid,
    };
  }

  // 3. Explicit conflict / mismatch / discrepancy keywords across 6 languages
  for (const kw of CONFLICT_KEYWORDS) {
    if (low.includes(kw) || raw.includes(kw)) {
      const oid =
        uniqueOids[0] ?? (orderRecord?.order_id ? String(orderRecord.order_id) : null);
      return {
        reason: `Customer reported a conflict/discrepancy (${kw}): ${raw.slice(0, 160)}`,
        order_id: oid,
      };
    }
  }

  // 4. Data conflict against an existing order record
  if (orderRecord && typeof orderRecord === "object") {
    const status = String(orderRecord.status ?? "").toLowerCase();
    if (status === "cancelled" && /\b(update|change|increase|deliver|pack)\b/i.test(low)) {
      const oid = orderRecord.order_id ? String(orderRecord.order_id) : null;
      return {
        reason: `Conflict with order ${oid}: order is already Cancelled.`,
        order_id: oid,
      };
    }
  }

  return null;
}

export function buildVoiceOnlyTicketReply(
  langCode: string,
  ticketId: string,
  summary: string,
  orderId?: string | null
): string {
  const template = VOICE_ONLY_TICKET_TEMPLATES[langCode] ?? VOICE_ONLY_TICKET_TEMPLATES["en-IN"];
  let orderPart = "";
  if (orderId) {
    const opTpl = ORDER_PART_TEMPLATES[langCode] ?? ORDER_PART_TEMPLATES["en-IN"];
    orderPart = opTpl.replace("{order_id}", orderId);
  }
  return template
    .replace("{ticket_id}", ticketId)
    .replace("{order_part}", orderPart)
    .replace("{summary}", summary);
}
