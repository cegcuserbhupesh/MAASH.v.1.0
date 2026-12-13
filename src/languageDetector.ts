export const LANG_TO_BCP47: Record<string, string> = {
  en: "en-IN",
  hi: "hi-IN",
  ta: "ta-IN",
  te: "te-IN",
  kn: "kn-IN",
  ml: "ml-IN",
};

export const BCP47_TO_SHORT: Record<string, string> = Object.fromEntries(
  Object.entries(LANG_TO_BCP47).map(([k, v]) => [v.toLowerCase(), k])
);

export const ROMANIZED_MARKERS: Record<string, readonly string[]> = {
  hi: [
    "kya", "hai", "hain", "mera", "meri", "mere", "kab", "kal", "aaj", "hoga", "hogi",
    "nahi", "nahin", "chahiye", "bhejo", "batao", "bataiye", "kitna", "kitni", "kripya",
    "dhanyavad", "namaste", "haan", "thik", "theek", "karo", "kijiye", "aaya", "mila",
    "galat", "samasya", "shikayat", "ruko", "abhi", "tak", "kyun", "kaise",
  ],
  ta: [
    "enna", "eppo", "eppadi", "varum", "venum", "vendum", "illa", "illai", "aam", "aama",
    "sari", "seri", "pannungo", "pannunga", "pannu", "enoda", "ennoda", "unga", "kudukka",
    "nandri", "vanakkam", "theriyala", "varala", "thappu", "evlo", "evvalavu", "konjam",
    "sollunga", "anuppunga", "kidaikkum", "pugaar", "aachu",
  ],
  te: [
    "enti", "eppudu", "ela", "vastundi", "vastadhi", "kavali", "kavala", "ledu", "ledhu",
    "avunu", "sare", "cheyandi", "chesanu", "naaku", "naku", "undi", "dhanyavadalu",
    "namaskaram", "teliyadu", "raledu", "thappu", "entha", "cheppandi", "pampandi",
    "samasya", "ippudu",
  ],
  kn: [
    "enu", "yavaga", "hege", "barutte", "beku", "beda", "illa", "houdu", "sari", "maadi",
    "madri", "nanna", "ide", "dhanyavada", "namaskara", "gotilla", "bandilla", "thappu",
    "eshtu", "heli", "kaluhisi", "samasye", "eega",
  ],
  ml: [
    "enthu", "entha", "eppol", "eppazha", "engane", "varum", "venam", "illa", "athe",
    "sheri", "cheyyoo", "cheyyuka", "ente", "undu", "und", "nanni", "namaskaram",
    "ariyilla", "vannilla", "thettu", "ethra", "parayoo", "ayakkuka", "prashnam", "ippol",
  ],
};

export function detectScriptLanguages(text: string): string[] {
  const langs: string[] = [];
  if (/[\u0B80-\u0BFF]/.test(text)) langs.push("ta");
  if (/[\u0C00-\u0C7F]/.test(text)) langs.push("te");
  if (/[\u0900-\u097F]/.test(text)) langs.push("hi");
  if (/[\u0C80-\u0CFF]/.test(text)) langs.push("kn");
  if (/[\u0D00-\u0D7F]/.test(text)) langs.push("ml");
  if (/[A-Za-z]{2,}/.test(text)) langs.push("en");
  return langs;
}

export function predictLanguages(
  text: string,
  preferredLanguage?: string | null
): [string[], boolean] {
  const raw = (text ?? "").trim();
  const langs = detectScriptLanguages(raw);
  const low = raw.toLowerCase();
  const tokens = new Set(low.match(/[a-z]+/g) ?? []);

  const explicitPatterns: Array<[RegExp, string]> = [
    [/\b(?:in|reply in|speak in|switch to|use)\s+tamil\b/i, "ta"],
    [/\b(?:in|reply in|speak in|switch to|use)\s+telugu\b/i, "te"],
    [/\b(?:in|reply in|speak in|switch to|use)\s+hindi\b/i, "hi"],
    [/\b(?:in|reply in|speak in|switch to|use)\s+kannada\b/i, "kn"],
    [/\b(?:in|reply in|speak in|switch to|use)\s+malayalam\b/i, "ml"],
  ];
  for (const [pat, code] of explicitPatterns) {
    if (pat.test(raw) && !langs.includes(code)) {
      langs.unshift(code);
    }
  }

  const indicScripts = langs.filter((c) => c !== "en");
  if (indicScripts.length === 0 && tokens.size > 0) {
    const scores: Record<string, number> = {};
    for (const [code, markers] of Object.entries(ROMANIZED_MARKERS)) {
      let hits = 0;
      for (const m of markers) {
        if (tokens.has(m)) hits += 1;
      }
      if (hits >= 2 || (tokens.size <= 3 && hits >= 1)) {
        scores[code] = hits;
      }
    }
    const entries = Object.entries(scores);
    if (entries.length > 0) {
      entries.sort((a, b) => b[1] - a[1]);
      const bestCode = entries[0][0];
      const idx = langs.indexOf(bestCode);
      if (idx === -1) {
        langs.unshift(bestCode);
      } else if (idx !== 0) {
        langs.splice(idx, 1);
        langs.unshift(bestCode);
      }
    }
  }

  let prefShort: string | null = null;
  if (typeof preferredLanguage === "string" && preferredLanguage.trim()) {
    const pLow = preferredLanguage.trim().toLowerCase();
    if (pLow !== "auto") {
      const head = pLow.split("-")[0];
      prefShort = BCP47_TO_SHORT[pLow] ?? (head in LANG_TO_BCP47 ? head : null);
    }
  }

  if (prefShort) {
    const idx = langs.indexOf(prefShort);
    if (idx === -1) {
      langs.unshift(prefShort);
    } else if (idx !== 0) {
      langs.splice(idx, 1);
      langs.unshift(prefShort);
    }
  }

  if (langs.length === 0) {
    langs.push("en");
  }

  return [langs, langs.length > 1];
}

export function predictBcp47Lang(text: string, preferredLanguage?: string | null): string {
  const [langs] = predictLanguages(text, preferredLanguage);
  return LANG_TO_BCP47[langs[0]] ?? "en-IN";
}
