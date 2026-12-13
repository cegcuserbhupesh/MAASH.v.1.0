export class SixLanguageValidator {
  public static readonly SUPPORTED_LANGUAGES: Record<string, { name: string; bcp47: string }> = {
    en: { name: "English", bcp47: "en-IN" },
    hi: { name: "Hindi", bcp47: "hi-IN" },
    kn: { name: "Kannada", bcp47: "kn-IN" },
    ml: { name: "Malayalam", bcp47: "ml-IN" },
    ta: { name: "Tamil", bcp47: "ta-IN" },
    te: { name: "Telugu", bcp47: "te-IN" },
  };

  public static readonly LIVE_MODELS = new Set(["gemini-4-live", "gemini-4-live-translate"]);

  public validateModelAndLanguages(modelName: string, requestedCodes?: string[] | null) {
    const codes = (requestedCodes && requestedCodes.length > 0
      ? requestedCodes
      : Object.keys(SixLanguageValidator.SUPPORTED_LANGUAGES)
    ).map((c) => c.toLowerCase());

    const invalid = codes.filter((c) => !(c in SixLanguageValidator.SUPPORTED_LANGUAGES));
    const isLiveModel = SixLanguageValidator.LIVE_MODELS.has(modelName);

    return {
      model: modelName,
      is_gemini_4_live_family: isLiveModel,
      live_audio_and_translation_supported: isLiveModel,
      validated_languages: codes
        .filter((c) => c in SixLanguageValidator.SUPPORTED_LANGUAGES)
        .map((c) => ({ code: c, ...SixLanguageValidator.SUPPORTED_LANGUAGES[c] })),
      unsupported_requested_codes: invalid,
      note:
        "Supports live audio and translation across target languages; run per-language " +
        "code-switch and noise tests in the configured Google Cloud project for accuracy verification.",
    };
  }
}
