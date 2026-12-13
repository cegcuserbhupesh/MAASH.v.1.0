import crypto from "node:crypto";
import { DatabaseManager, OrderRecord, TicketRecord } from "./databaseManager.js";

export interface TicketServiceOptions {
  db: DatabaseManager;
  supportCcEmail?: string;
  smtpHost?: string;
  smtpPort?: number;
  smtpUsername?: string;
  smtpPassword?: string;
  smtpFrom?: string;
  smtpUseTls?: boolean;
}

export class TicketAndNotificationService {
  private readonly db: DatabaseManager;
  public readonly supportCcEmail: string;
  private readonly smtpHost: string;

  constructor(opts: TicketServiceOptions) {
    this.db = opts.db;
    this.supportCcEmail = (opts.supportCcEmail || "support@maash.local").trim() || "support@maash.local";
    this.smtpHost = opts.smtpHost ?? "";
  }

  public closeTicketsForOrder(
    orderId: string,
    resolutionNote = "Order marked as received"
  ): string[] {
    return this.db.closeTicketsForOrder(orderId, resolutionNote);
  }

  public draftTicketAndEmail(
    customerEmail: string,
    summary: string,
    orderId?: string | null,
    orderRecord?: OrderRecord | Record<string, unknown> | null
  ) {
    const orderDetailsStr = orderRecord ? JSON.stringify(orderRecord) : "No extra order fields";
    const draftEmailBody =
      `To: ${this.supportCcEmail}\n` +
      `Cc: ${customerEmail}\n` +
      `Customer Contact Email: ${customerEmail}\n` +
      `Order ID: ${orderId || "N/A"}\n` +
      `Order Details: ${orderDetailsStr}\n` +
      `Reported Issue / Negative Impact: ${summary}\n`;

    return {
      prompt_to_user:
        "I detected negative feedback. Do you want to escalate this to the support team? " +
        "Please confirm or approve this draft so I can create your support ticket.",
      draft_email: draftEmailBody,
      customer_email: customerEmail,
      support_email: this.supportCcEmail,
      order_id: orderId ?? null,
    };
  }

  public sendNotificationEmail(
    toEmail: string,
    ccEmail: string,
    subject: string,
    body: string
  ) {
    return {
      delivered: false,
      mode: this.smtpHost ? "offline_fallback" : "draft_and_offline_log",
      to: toEmail,
      cc: ccEmail,
      subject,
      body,
    };
  }

  private findDuplicateTicket(
    orderId: string | null | undefined,
    customerEmail: string,
    intent: string,
    summary: string
  ): TicketRecord | null {
    const normOid = (orderId ?? "").trim();
    const normEmail = (customerEmail ?? "").trim().toLowerCase();
    const normIntent = (intent ?? "").trim();
    const normSummary = (summary ?? "").trim();

    const rows = this.db.listTickets();
    for (const row of rows) {
      if (
        (row.order_id ?? "").trim() === normOid &&
        (row.customer_email ?? "").trim().toLowerCase() === normEmail &&
        (row.intent ?? "").trim() === normIntent &&
        (row.summary ?? "").trim() === normSummary
      ) {
        return row;
      }
    }
    return null;
  }

  public approveAndCreateTicket(params: {
    approvedByUser: string;
    customerEmail: string;
    intent: string;
    summary: string;
    orderId?: string | null;
  }) {
    const { approvedByUser, customerEmail, intent, summary, orderId = null } = params;
    const existing = this.findDuplicateTicket(orderId, customerEmail, intent, summary);
    if (existing) {
      const existingId = existing.ticket_id || "EXISTING";
      return {
        ticket_id: existingId,
        status_message: `Support Ticket created with Support ID: ${existingId}`,
        ticket: existing,
        email_notification: { sent: false, reason: "deduplicated_existing_ticket" },
        deduplicated: true,
      };
    }

    const ticketId = `TCK-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
    const createdAt = new Date().toISOString();
    const ticketRecord: TicketRecord = {
      ticket_id: ticketId,
      order_id: orderId ?? null,
      customer_email: customerEmail,
      support_cc_email: this.supportCcEmail,
      intent,
      summary,
      approved_by_user: approvedByUser,
      created_at: createdAt,
      status: "open",
    };
    this.db.createTicket(ticketRecord);

    const emailBody =
      `Support Ticket ID: ${ticketId}\n` +
      `Customer Email (CC): ${customerEmail}\n` +
      `Order ID: ${orderId || "N/A"}\n` +
      `Intent: ${intent}\n` +
      `Approved By: ${approvedByUser}\n` +
      `Summary: ${summary}\n`;

    const emailResult = this.sendNotificationEmail(
      this.supportCcEmail,
      customerEmail,
      `[${ticketId}] Support Ticket Created (${intent})`,
      emailBody
    );

    return {
      ticket_id: ticketId,
      status_message: `Support Ticket created with Support ID: ${ticketId}`,
      ticket: ticketRecord,
      email_notification: emailResult,
    };
  }
}
