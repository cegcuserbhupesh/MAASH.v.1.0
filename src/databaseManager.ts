import fs from "node:fs";
import path from "node:path";

export interface UserRecord {
  user_id: number;
  full_name: string;
  email: string;
  role: string;
  preferred_lang: string;
}

export interface OrderRecord {
  order_id: string;
  customer_email: string;
  category: string;
  item_name: string;
  quantity: number;
  amount_inr: number;
  status: string;
  order_date: string;
  revised_eta: string;
}

export interface TicketRecord {
  ticket_id: string;
  order_id: string | null;
  customer_email: string;
  support_cc_email: string;
  intent: string;
  summary: string;
  approved_by_user: string;
  created_at: string;
  status?: string;
}

export interface ConfirmedOrderRecord {
  order_id: string;
  items: string[];
  status: string;
  language: string;
  created_at: string;
}

class SeededRng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0 || 1;
  }

  public next(): number {
    // Mulberry32 deterministic PRNG
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  public randInt(min: number, max: number): number {
    return Math.floor(this.next() * (max - min + 1)) + min;
  }

  public choice<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length)];
  }

  public sample<T>(arr: readonly T[], k: number): T[] {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy.slice(0, k);
  }
}

export class DatabaseManager {
  public static readonly CATEGORIES: Record<string, string[]> = {
    Electronics: ["Counter Barcode Scanner", "Thermal POS Printer", "Handheld RFID Reader"],
    Apparel: ["Staff Apron Pack", "Retail Polo Uniform", "Winter Counter Jacket"],
    Groceries: ["Organic Spice Crate", "Cold-Pressed Oil Case", "Assorted Tea Carton"],
    Home_Kitchen: ["Stainless Storage Set", "Commercial Kettle", "Utility Organizer Rack"],
    Stationery: ["Thermal Receipt Rolls", "Inventory Logbooks", "Label Sticker Pack"],
  };

  public static readonly STATUSES = [
    "placed",
    "packed",
    "shipped",
    "delayed_in_transit",
    "delivered",
  ] as const;

  public static readonly WRITE_PREFIXES = [
    "INSERT",
    "UPDATE",
    "DELETE",
    "CREATE",
    "ALTER",
    "DROP",
    "REPLACE",
  ] as const;

  private readonly csvPath: string;
  private users: UserRecord[] = [];
  private orders = new Map<string, OrderRecord>();
  private tickets: TicketRecord[] = [];
  private confirmedOrders: ConfirmedOrderRecord[] = [];
  private inTransaction = false;
  private txSnapshot: {
    users: UserRecord[];
    orders: Array<[string, OrderRecord]>;
    tickets: TicketRecord[];
  } | null = null;

  constructor(_dbPath: string, csvPath: string) {
    this.csvPath = path.resolve(csvPath);
    try {
      fs.mkdirSync(path.dirname(this.csvPath), { recursive: true });
    } catch {
      // ignore if directory creation fails on read-only FS
    }
  }

  public seedData(orderCount = 1500, daysWindow = 30) {
    const boundedCount = Math.max(1000, Math.min(5000, orderCount));
    const rng = new SeededRng(42);

    if (this.users.length === 0) {
      const customerPool: Array<[string, string, string]> = [
        ["Aarav Sharma", "aarav.sharma@example.com", "hi"],
        ["Priya Nair", "priya.nair@example.com", "ml"],
        ["Karthik Gowda", "karthik.gowda@example.com", "kn"],
        ["Meenakshi Sundaram", "meenakshi.s@example.com", "ta"],
        ["Sai Teja Reddy", "sai.teja@example.com", "te"],
        ["Ananya Iyer", "ananya.iyer@example.com", "en"],
        ["Vikram Joshi", "vikram.joshi@example.com", "hi"],
        ["Divya Menon", "divya.menon@example.com", "ml"],
      ];
      const chosenCustomers = rng.sample(customerPool, 5);
      // Ensure aarav.sharma@example.com is always present for default demo turns
      if (!chosenCustomers.some((c) => c[1] === "aarav.sharma@example.com")) {
        chosenCustomers[0] = customerPool[0];
      }

      const staff: Array<[string, string, string, string]> = [
        ["Demo Lead", "lead@maash-demo.local", "team_lead", "en"],
        ["Riya Kulkarni", "riya.ops@maash.local", "counter_associate", "hi"],
        ["Suresh Babu", "suresh.sup@maash.local", "supervisor", "te"],
        ["Neha Verma", "neha.qa@maash.local", "qa_auditor", "en"],
        ["Deepak Pillai", "deepak.admin@maash.local", "admin", "ml"],
      ];

      const allUsers = [
        ...staff,
        ...chosenCustomers.map(([name, email, lang]): [string, string, string, string] => [
          name,
          email,
          "customer",
          lang,
        ]),
      ];

      this.users = allUsers.map(([full_name, email, role, preferred_lang], idx) => ({
        user_id: idx + 1,
        full_name,
        email,
        role,
        preferred_lang,
      }));
    }

    const customerEmails = this.users
      .filter((u) => u.role === "customer")
      .map((u) => u.email);
    const emailPool = customerEmails.length > 0 ? customerEmails : ["customer1@example.com"];

    if (this.orders.size < 1000) {
      this.orders.clear();
      const nowMs = Date.now();
      const categories = Object.keys(DatabaseManager.CATEGORIES);
      const prices = [299.0, 549.0, 1299.0, 2499.0, 4899.0];

      for (let idx = 1; idx <= boundedCount; idx++) {
        const cat = rng.choice(categories);
        const item = rng.choice(DatabaseManager.CATEGORIES[cat]);
        const qty = rng.randInt(1, 15);
        const amountInr = Math.round(qty * rng.choice(prices) * 100) / 100;
        const status = rng.choice(DatabaseManager.STATUSES);
        const offsetDays = rng.randInt(0, Math.max(1, daysWindow - 1));
        const offsetHours = rng.randInt(0, 23);
        const orderMs = nowMs - (offsetDays * 24 + offsetHours) * 3600 * 1000;
        const etaDays = rng.randInt(2, 6);
        const etaMs = orderMs + etaDays * 24 * 3600 * 1000;

        const orderId = `ORD${10000 + idx}`;
        this.orders.set(orderId, {
          order_id: orderId,
          customer_email: rng.choice(emailPool),
          category: cat,
          item_name: item,
          quantity: qty,
          amount_inr: amountInr,
          status,
          order_date: new Date(orderMs).toISOString().slice(0, 10),
          revised_eta: new Date(etaMs).toISOString().slice(0, 10),
        });
      }
    }

    this.syncCsvFromDb();
    return this.getSummary();
  }

  public getCsvContent(): string {
    const header = [
      "order_id",
      "customer_email",
      "category",
      "item_name",
      "quantity",
      "amount_inr",
      "status",
      "order_date",
      "revised_eta",
    ].join(",");

    const sorted = Array.from(this.orders.values()).sort((a, b) =>
      a.order_id.localeCompare(b.order_id)
    );

    const escapeCsv = (v: string | number) => {
      const s = String(v ?? "");
      if (s.includes(",") || s.includes('"') || s.includes("\n")) {
        return `"${s.replace(/"/g, '""')}"`;
      }
      return s;
    };

    const lines = sorted.map((r) =>
      [
        r.order_id,
        r.customer_email,
        r.category,
        r.item_name,
        r.quantity,
        r.amount_inr,
        r.status,
        r.order_date,
        r.revised_eta,
      ]
        .map(escapeCsv)
        .join(",")
    );

    return [header, ...lines].join("\n") + "\n";
  }

  public syncCsvFromDb(): string {
    try {
      fs.writeFileSync(this.csvPath, this.getCsvContent(), "utf-8");
    } catch {
      // ignore if filesystem is read-only
    }
    return this.csvPath;
  }

  public previewSqlAction(sql: string) {
    const statement = (sql ?? "").trim();
    const upper = statement.toUpperCase();
    const isWrite = DatabaseManager.WRITE_PREFIXES.some((p) => upper.startsWith(p));
    return {
      sql: statement,
      is_write_or_ddl: isWrite,
      requires_preview_approval: isWrite,
      preview_status: "PREVIEW_READY",
    };
  }

  public executeSqlStatement(sql: string, mode = "DML", approvedPreview = true) {
    const statement = (sql ?? "").trim().replace(/;+$/, "").trim();
    if (!statement) {
      throw new Error("SQL query cannot be empty.");
    }
    const upper = statement.toUpperCase();
    const isWrite = DatabaseManager.WRITE_PREFIXES.some((p) => upper.startsWith(p));
    if (isWrite && !approvedPreview) {
      throw new Error("Write/DDL SQL requires preview approval before execution.");
    }

    const upperMode = mode.toUpperCase();
    if (upperMode === "TCL") {
      if (upper === "BEGIN" || upper === "BEGIN TRANSACTION") {
        this.inTransaction = true;
        this.txSnapshot = {
          users: structuredClone(this.users),
          orders: Array.from(this.orders.entries()).map(([k, v]) => [k, { ...v }]),
          tickets: structuredClone(this.tickets),
        };
        return { mode: "TCL", status: "transaction_started" };
      }
      if (upper === "COMMIT") {
        this.inTransaction = false;
        this.txSnapshot = null;
        return { mode: "TCL", status: "committed" };
      }
      if (upper === "ROLLBACK") {
        if (this.inTransaction && this.txSnapshot) {
          this.users = this.txSnapshot.users;
          this.orders = new Map(this.txSnapshot.orders);
          this.tickets = this.txSnapshot.tickets;
        }
        this.inTransaction = false;
        this.txSnapshot = null;
        return { mode: "TCL", status: "rolled_back" };
      }
      throw new Error("Unsupported TCL command. Use BEGIN, COMMIT, or ROLLBACK.");
    }

    // Lightweight in-memory SQL interpreter for the sandbox console
    const countMatch = statement.match(
      /^SELECT\s+COUNT\(\*\)(?:\s+AS\s+(\w+))?\s+FROM\s+(\w+)(?:\s+WHERE\s+(.+))?$/i
    );
    if (countMatch) {
      const alias = countMatch[1] || "count";
      const table = countMatch[2].toLowerCase();
      const whereClause = countMatch[3];
      const rows = this.filterTableRows(table, whereClause);
      return {
        mode: upperMode,
        rows_returned: 1,
        rows: [{ [alias]: rows.length }],
      };
    }

    const selectMatch = statement.match(
      /^SELECT\s+(.+?)\s+FROM\s+(\w+)(?:\s+WHERE\s+(.+?))?(?:\s+ORDER\s+BY\s+(\w+)(?:\s+(ASC|DESC))?)?(?:\s+LIMIT\s+(\d+))?$/i
    );
    if (selectMatch) {
      const colsRaw = selectMatch[1].trim();
      const table = selectMatch[2].toLowerCase();
      const whereClause = selectMatch[3];
      const orderCol = selectMatch[4];
      const orderDir = (selectMatch[5] || "ASC").toUpperCase();
      const limit = selectMatch[6] ? parseInt(selectMatch[6], 10) : 100;

      let rows = this.filterTableRows(table, whereClause);
      if (orderCol) {
        rows = [...rows].sort((a, b) => {
          const av = String(a[orderCol] ?? "");
          const bv = String(b[orderCol] ?? "");
          return orderDir === "DESC" ? bv.localeCompare(av) : av.localeCompare(bv);
        });
      }
      rows = rows.slice(0, limit);
      if (colsRaw !== "*") {
        const wanted = colsRaw.split(",").map((c) => c.trim());
        rows = rows.map((r) => {
          const obj: Record<string, unknown> = {};
          for (const c of wanted) {
            obj[c] = r[c];
          }
          return obj;
        });
      }
      return { mode: upperMode, rows_returned: rows.length, rows };
    }

    const updateMatch = statement.match(
      /^UPDATE\s+mock_orders\s+SET\s+(.+?)(?:\s+WHERE\s+(.+))?$/i
    );
    if (updateMatch) {
      const setPart = updateMatch[1];
      const wherePart = updateMatch[2];
      const targetRows = this.filterTableRows("mock_orders", wherePart);
      let affected = 0;

      const assignments = setPart.split(",").map((s) => s.trim());
      for (const row of targetRows) {
        const oid = String(row.order_id);
        const order = this.orders.get(oid);
        if (!order) continue;
        for (const assign of assignments) {
          const eqMatch = assign.match(/^(\w+)\s*=\s*(.+)$/);
          if (!eqMatch) continue;
          const col = eqMatch[1].trim();
          const rawVal = eqMatch[2].trim().replace(/^['"]|['"]$/g, "");
          if (col === "quantity") order.quantity = parseInt(rawVal, 10) || order.quantity;
          else if (col === "customer_email") order.customer_email = rawVal;
          else if (col === "status") order.status = rawVal;
          else if (col === "revised_eta") order.revised_eta = rawVal;
          else if (col === "item_name") order.item_name = rawVal;
        }
        affected += 1;
      }
      this.syncCsvFromDb();
      return { mode: upperMode, rows_affected: affected, status: "ok" };
    }

    if (upper.startsWith("DELETE FROM MOCK_ORDERS")) {
      const whereMatch = statement.match(/WHERE\s+(.+)$/i);
      const targetRows = this.filterTableRows("mock_orders", whereMatch?.[1]);
      for (const row of targetRows) {
        this.orders.delete(String(row.order_id));
      }
      this.syncCsvFromDb();
      return { mode: upperMode, rows_affected: targetRows.length, status: "ok" };
    }

    throw new Error(
      "Supported in-memory SQL console statements: SELECT, UPDATE mock_orders, DELETE FROM mock_orders, and TCL (BEGIN, COMMIT, ROLLBACK)."
    );
  }

  private filterTableRows(table: string, whereClause?: string): Array<Record<string, unknown>> {
    let rows: Array<Record<string, unknown>>;
    if (table === "mock_orders") {
      rows = Array.from(this.orders.values()).map((o) => ({ ...o }));
    } else if (table === "users") {
      rows = this.users.map((u) => ({ ...u }));
    } else if (table === "tickets") {
      rows = this.tickets.map((t) => ({ ...t }));
    } else {
      throw new Error(`Unknown table: ${table}`);
    }

    if (!whereClause) return rows;
    const eqMatch = whereClause
      .trim()
      .match(/^(?:UPPER\()?(\w+)\)?\s*=\s*['"]?([^'"]+)['"]?$/i);
    if (!eqMatch) return rows;
    const col = eqMatch[1];
    const targetVal = eqMatch[2].trim().toUpperCase();
    return rows.filter((r) => String(r[col] ?? "").trim().toUpperCase() === targetVal);
  }

  public getOrder(orderId: string): OrderRecord | null {
    const target = (orderId ?? "").trim().toUpperCase();
    if (!target) return null;
    const direct = this.orders.get(target);
    if (direct) return { ...direct };
    for (const [k, v] of this.orders.entries()) {
      if (k.toUpperCase() === target) return { ...v };
    }
    return null;
  }

  public createAddonOrder(order: OrderRecord): OrderRecord {
    this.orders.set(order.order_id.toUpperCase(), { ...order });
    this.syncCsvFromDb();
    return { ...order };
  }

  public listOrderIds(): string[] {
    return Array.from(this.orders.keys());
  }

  public findOrdersByEmail(
    email: string,
    opts?: { statusPrefix?: string; limit?: number }
  ): OrderRecord[] {
    const cleanEmail = (email ?? "").trim().toLowerCase();
    const statusPrefix = (opts?.statusPrefix ?? "").trim().toLowerCase();
    const limit = Math.max(1, opts?.limit ?? 5);
    const out: OrderRecord[] = [];
    for (const order of this.orders.values()) {
      if (cleanEmail && order.customer_email.toLowerCase() !== cleanEmail) continue;
      if (statusPrefix && !order.status.toLowerCase().startsWith(statusPrefix)) continue;
      out.push({ ...order });
      if (out.length >= limit) break;
    }
    return out;
  }

  public listUsers(): UserRecord[] {
    return this.users.map((u) => ({ ...u }));
  }

  public getUserByEmail(email: string): UserRecord | null {
    const cleaned = (email ?? "").trim().toLowerCase();
    if (!cleaned) return null;
    const found = this.users.find((u) => u.email.trim().toLowerCase() === cleaned);
    return found ? { ...found } : null;
  }

  public createTicket(ticket: TicketRecord): TicketRecord {
    const rec: TicketRecord = {
      ...ticket,
      status: ticket.status ?? "open",
    };
    this.tickets.push(rec);
    return { ...rec };
  }

  public updateOrderQuantity(orderId: string, newQuantity: number): OrderRecord | null {
    if (newQuantity < 1) {
      throw new Error("Quantity must be at least 1.");
    }
    const target = orderId.trim().toUpperCase();
    const order = this.orders.get(target);
    if (!order) return null;
    order.quantity = Math.trunc(newQuantity);
    this.syncCsvFromDb();
    return { ...order };
  }

  public updateOrderEmail(orderId: string, newEmail: string): OrderRecord | null {
    const cleaned = (newEmail ?? "").trim().toLowerCase();
    if (!cleaned.includes("@") || !cleaned.split("@").pop()?.includes(".")) {
      throw new Error("Invalid email address.");
    }
    const target = orderId.trim().toUpperCase();
    const order = this.orders.get(target);
    if (!order) return null;
    order.customer_email = cleaned;
    this.syncCsvFromDb();
    return { ...order };
  }

  public updateOrderEta(orderId: string, revisedEta: string): OrderRecord | null {
    const cleaned = (revisedEta ?? "").trim();
    if (!cleaned) return null;
    const target = orderId.trim().toUpperCase();
    const order = this.orders.get(target);
    if (!order) return null;
    order.revised_eta = cleaned;
    this.syncCsvFromDb();
    return { ...order };
  }

  public closeTicketsForOrder(
    orderId: string,
    resolutionNote = "Order marked as received"
  ): string[] {
    const target = (orderId ?? "").trim().toUpperCase();
    if (!target) return [];
    const closedIds: string[] = [];
    for (const t of this.tickets) {
      if ((t.order_id ?? "").trim().toUpperCase() === target) {
        if ((t.status ?? "open").toLowerCase() !== "closed") {
          closedIds.push(t.ticket_id);
          t.status = "closed";
          const noteSuffix = ` [AUTO-CLOSED: ${resolutionNote}]`;
          if (!t.summary.includes(noteSuffix)) {
            t.summary = `${t.summary}${noteSuffix}`.trim();
          }
        }
      }
    }
    return closedIds;
  }

  public markOrderReceived(orderId: string, receivedTimestamp: string) {
    const target = orderId.trim().toUpperCase();
    const order = this.orders.get(target);
    if (!order) {
      return { order: null, closed_ticket_ids: [] as string[] };
    }
    order.status = "received";
    order.revised_eta = receivedTimestamp;
    this.syncCsvFromDb();
    const closedIds = this.closeTicketsForOrder(
      target,
      `Order received at ${receivedTimestamp}`
    );
    return {
      order: { ...order },
      closed_ticket_ids: closedIds,
    };
  }

  public markOrderDelivered(orderId: string, deliveredTimestamp: string) {
    const target = orderId.trim().toUpperCase();
    const order = this.orders.get(target);
    if (!order) {
      return { order: null };
    }
    order.status = "delivered";
    order.revised_eta = deliveredTimestamp;
    this.syncCsvFromDb();
    return { order: { ...order } };
  }

  public listTickets(): TicketRecord[] {
    return [...this.tickets].sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  public saveConfirmedOrder(record: ConfirmedOrderRecord): void {
    const idx = this.confirmedOrders.findIndex((o) => o.order_id === record.order_id);
    if (idx >= 0) {
      this.confirmedOrders[idx] = { ...record };
    } else {
      this.confirmedOrders.push({ ...record });
    }
  }

  public listConfirmedOrders(limit = 5): ConfirmedOrderRecord[] {
    return this.confirmedOrders.slice(-limit).reverse();
  }

  public getConfirmedOrder(orderId: string): ConfirmedOrderRecord | null {
    const upper = orderId.toUpperCase();
    for (let i = this.confirmedOrders.length - 1; i >= 0; i--) {
      if (this.confirmedOrders[i].order_id.toUpperCase() === upper) {
        return { ...this.confirmedOrders[i], items: [...this.confirmedOrders[i].items] };
      }
    }
    return null;
  }

  public getLatestConfirmedOrder(): ConfirmedOrderRecord | null {
    if (this.confirmedOrders.length === 0) return null;
    const last = this.confirmedOrders[this.confirmedOrders.length - 1];
    return { ...last, items: [...last.items] };
  }

  public getSummary() {
    return {
      orders_count: this.orders.size,
      users_count: this.users.length,
      tickets_count: this.tickets.length,
      csv_export_path: this.csvPath,
    };
  }
}
