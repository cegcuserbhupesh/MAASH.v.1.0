import fs from "node:fs";
import path from "node:path";

export interface PolicyItem {
  id: string;
  title: string;
  category: string;
  approved_passage: string;
}

export interface PoliciesPayload {
  version: string;
  updated_at?: string;
  policies: PolicyItem[];
}

function escapeHtml(val: string): string {
  return String(val ?? "").replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      case "'":
        return "&#39;";
      default:
        return ch;
    }
  });
}

export class PolicyManager {
  private readonly jsonPath: string;

  constructor(jsonPath: string) {
    this.jsonPath = path.resolve(jsonPath);
  }

  public loadPolicies(): PoliciesPayload {
    if (!fs.existsSync(this.jsonPath)) {
      return { version: "0.0", policies: [] };
    }
    try {
      const raw = fs.readFileSync(this.jsonPath, "utf-8").replace(/^\uFEFF/, "");
      return JSON.parse(raw) as PoliciesPayload;
    } catch {
      return { version: "0.0", policies: [] };
    }
  }

  public renderHtml(): string {
    const data = this.loadPolicies();
    const itemsHtml = (data.policies ?? []).map(
      (p) => `
        <article style="border:1px solid #cbd5e1;border-radius:8px;padding:12px;margin-bottom:10px;background:#f8fafc;">
          <div style="font-weight:700;color:#0f172a;">${escapeHtml(p.id ?? "")} : ${escapeHtml(p.title ?? "")}</div>
          <div style="font-size:12px;color:#475569;margin:4px 0;">Category: ${escapeHtml(p.category ?? "")}</div>
          <p style="margin:6px 0 0;color:#1e293b;">${escapeHtml(p.approved_passage ?? "")}</p>
        </article>
      `
    );
    const joined = itemsHtml.length > 0 ? itemsHtml.join("\n") : "<p>No policies loaded.</p>";
    const ver = escapeHtml(String(data.version ?? ""));
    return `
      <section id="maash-policies-view" data-version="${ver}">
        <h3>Approved Policies and FAQs (v${ver})</h3>
        ${joined}
      </section>
    `;
  }
}
