export class FallbackHeuristicCopilot {
  public static readonly STATUS = "ON_HOLD_FOR_TRAINING";
  public static readonly TARGET_ACCURACY = 0.99;
  public static readonly TARGET_LANGUAGES = ["en", "hi", "kn", "ml", "ta", "te"];

  public buildHoldResponse(transcript: string) {
    return {
      status: FallbackHeuristicCopilot.STATUS,
      target_accuracy: FallbackHeuristicCopilot.TARGET_ACCURACY,
      target_languages: FallbackHeuristicCopilot.TARGET_LANGUAGES,
      message:
        "Fallback heuristic copilot is on hold while training and validating 6-language " +
        "translation datasets for 0.99 accuracy.",
      transcript,
    };
  }
}
