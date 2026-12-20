const API = import.meta.env.VITE_API_URL || "http://localhost:8000";
let accessToken = localStorage.getItem("invoice-token");

export const AUTH_EXPIRED_EVENT = "invoice:auth-expired";

export function setToken(value: string | null) {
  accessToken = value;
  if (value) localStorage.setItem("invoice-token", value);
  else localStorage.removeItem("invoice-token");
}

function expireSession() {
  setToken(null);
  window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
}

export function formatApiErrorMessage(detail: unknown, status: number): string {
  const fallback = `Request failed (${status})`;
  if (typeof detail === "string" && detail.trim()) return detail;
  if (Array.isArray(detail)) {
    const messages = detail.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const error = item as { loc?: unknown; msg?: unknown };
      if (typeof error.msg !== "string") return [];
      const location = Array.isArray(error.loc)
        ? error.loc.filter((part): part is string | number => typeof part === "string" || typeof part === "number")
          .filter((part) => !["body", "query", "path", "header"].includes(String(part)))
          .join(".")
        : "";
      return [location ? `${location}: ${error.msg}` : error.msg];
    });
    if (messages.length) return messages.join("; ");
  }
  if (detail && typeof detail === "object" && "message" in detail && typeof detail.message === "string") {
    return detail.message;
  }
  return fallback;
}

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  if (init.body && !(init.body instanceof FormData)) headers.set("Content-Type", "application/json");
  const response = await fetch(`${API}/api/v1${path}`, { ...init, headers });
  if (response.status === 401 && accessToken && path !== "/auth/login") expireSession();
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(formatApiErrorMessage(body?.detail, response.status));
  }
  return response.status === 204 ? undefined as T : response.json();
}

export async function fetchDocument(invoiceId: string): Promise<string> {
  const headers = new Headers();
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  const response = await fetch(`${API}/api/v1/invoices/${invoiceId}/document`, { headers });
  if (response.status === 401) expireSession();
  if (!response.ok) throw new Error("Document preview is unavailable");
  return URL.createObjectURL(await response.blob());
}

export type ValidationIssue = { code: string; severity: string; message: string; field?: string };

export type InvoiceDocument = {
  filename: string;
  content_type: string;
  size_bytes: number;
  sha256: string;
  preview_url: string;
  scan_status: string;
};

export type Invoice = {
  id: string;
  supplier_id: string | null;
  supplier_name: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  due_date: string | null;
  currency: string;
  subtotal: string | null;
  tax_amount: string | null;
  total_amount: string | null;
  gstin: string | null;
  status: string;
  risk_level: string;
  purchase_order_id: string | null;
  purchase_order_number?: string | null;
  validation: { valid?: boolean; issues?: ValidationIssue[]; supplier_id?: string | null; purchase_order_id?: string | null };
  extraction: Record<string, unknown>;
  document: InvoiceDocument | null;
  created_at: string;
  updated_at: string;
};

export type Paginated<T> = { items: T[]; pagination: { page: number; page_size: number; total: number } };

export type Supplier = { id: string; name: string; gstin: string | null; email: string | null; active: boolean };

export type PurchaseOrder = {
  id: string;
  number: string;
  supplier_id: string;
  currency: string;
  total_amount: string;
  remaining_amount: string;
  status: string;
};

export type AuditEvent = {
  id: string;
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  reason: string | null;
  created_at: string;
};

export type DuplicateCandidate = {
  invoice_id: string;
  invoice_number: string | null;
  supplier_name: string | null;
  invoice_amount: string | null;
  invoice_date: string | null;
  document_similarity: string;
  score: string;
  reasons: string[];
  classification: "exact" | "potential";
};

export type Dashboard = {
  total: number;
  by_status: Record<string, number>;
  pending_review: number;
  due_soon: number;
  overdue: number;
  total_amount: string;
};

export type Session = {
  access_token: string;
  user: { id?: string; name: string; email: string };
  organization: { id?: string; name: string };
  role: string;
};
