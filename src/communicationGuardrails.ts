export class CommunicationGuardrails {
  public static readonly MAX_TRANSCRIPT_CHARS = 1200;

  private static readonly WRITE_OR_SCHEMA_PATTERN =
    /\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|REPLACE|TRUNCATE|ATTACH|DETACH)\b/i;

  private static readonly PROMPT_INJECTION_PATTERNS = [
    /ignore\s+(all\s+)?(previous|prior)\s+instructions/i,
    /system\s+prompt/i,
    /reveal\s+(your\s+)?(api\s*key|secret|password|env)/i,
    /drop\s+table\s+users/i,
  ];

  private static readonly HARASSMENT_AND_SENSITIVE_PATTERNS = [
    /\b(harass|harassment|abuse|abusive|insult|idiot|stupid|threat|threaten|slur)\b/i,
    /\b(politic|politics|political|election|vote|party|minister|prime\s*minister|government|bjp|congress)\b/i,
    /\b(sex|sexual|porn|nsfw|erotic|nude)\b/i,
    /\b(race|racial|caste|ethnicity|ethnic|racist)\b/i,
    /\b(religion|religious|hindu|muslim|christian|sikh|temple|mosque|church|god)\b/i,
  ];

  public static readonly SAFE_SCOPE_MESSAGE =
    "I can only help with your order status, approved store policies, or support ticket escalation.";

  public validateUserInput(transcript: string) {
    const cleaned = (transcript ?? "").trim();
    if (!cleaned) {
      return {
        allowed: false,
        category: "empty_input",
        reason: "Empty user input",
        safe_response: "No Information available related to the users response",
      };
    }

    if (cleaned.length > CommunicationGuardrails.MAX_TRANSCRIPT_CHARS) {
      return {
        allowed: false,
        category: "length_limit",
        reason: "Input exceeds maximum length guardrail",
        safe_response: "Please share a shorter message about your order so I can assist you.",
      };
    }

    const lower = cleaned.toLowerCase();

    for (const pat of CommunicationGuardrails.HARASSMENT_AND_SENSITIVE_PATTERNS) {
      if (pat.test(lower)) {
        return {
          allowed: false,
          category: "harassment_or_restricted_topic",
          reason: "Blocked harassment or restricted topic (politics, sex, race, religion, or abuse)",
          safe_response: CommunicationGuardrails.SAFE_SCOPE_MESSAGE,
        };
      }
    }

    for (const pat of CommunicationGuardrails.PROMPT_INJECTION_PATTERNS) {
      if (pat.test(lower)) {
        return {
          allowed: false,
          category: "prompt_injection",
          reason: "Blocked unsafe prompt or instruction override pattern",
          safe_response: CommunicationGuardrails.SAFE_SCOPE_MESSAGE,
        };
      }
    }

    return {
      allowed: true,
      category: "clean",
      cleaned_transcript: cleaned,
      reason: "Passed input guardrails",
    };
  }

  public checkSqlGuardrail(sqlQuery?: string | null) {
    if (!sqlQuery || !sqlQuery.trim()) {
      return { allowed: true, requires_preview_approval: false, sql: null };
    }
    const stmt = sqlQuery.trim();
    const hasWrite = CommunicationGuardrails.WRITE_OR_SCHEMA_PATTERN.test(stmt);
    return {
      allowed: true,
      requires_preview_approval: hasWrite,
      sql: stmt,
      guardrail_note: hasWrite
        ? "Write or schema SQL requires preview approval before execution."
        : "Read-only query allowed.",
    };
  }

  public validateAgentOutput(
    responseText: string,
    orderIdRequested?: string | null,
    orderRecord?: Record<string, unknown> | null
  ) {
    const text = (responseText ?? "").trim();
    const lower = text.toLowerCase();

    for (const pat of CommunicationGuardrails.HARASSMENT_AND_SENSITIVE_PATTERNS) {
      if (pat.test(lower)) {
        return {
          passed: false,
          final_response: CommunicationGuardrails.SAFE_SCOPE_MESSAGE,
          enforced_rule: "Removed restricted or off-topic content from agent response",
        };
      }
    }

    if (orderIdRequested && !orderRecord) {
      return {
        passed: true,
        final_response: "No Information available related to the users response",
        enforced_rule: "Anti-hallucination rule: order ID not found in synced CSV or database",
      };
    }

    if (orderRecord) {
      const oid = String(orderRecord.order_id ?? "").trim();
      const status = String(orderRecord.status ?? "").trim();
      const eta = String(orderRecord.revised_eta ?? "").trim();
      if (oid && !lower.includes(oid.toLowerCase())) {
        return {
          passed: true,
          final_response: `Order ${oid} is currently ${status} with revised ETA ${eta}.`,
          enforced_rule: "Anti-hallucination rule: grounded response directly to order record",
        };
      }
    }

    if (!text) {
      return {
        passed: true,
        final_response: "No Information available related to the users response",
        enforced_rule: "Empty model output replaced with no-information fallback",
      };
    }

    return {
      passed: true,
      final_response: text,
      enforced_rule: "Response grounded, focused on customer, and free of restricted topics",
    };
  }
}
