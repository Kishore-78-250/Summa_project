import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Badge, Button, Card, Field, Input, Spinner, Toaster, Toast, ToastTitle,
  useId, useToastController,
} from "@fluentui/react-components";
import {
  AddRegular, ArrowUploadRegular, CheckmarkCircleRegular, ClipboardTaskRegular,
  DocumentRegular, HomeRegular, PeopleRegular, QuestionCircleRegular,
  ReceiptRegular, SettingsRegular, ShieldTaskRegular,
} from "@fluentui/react-icons";
import {
  AuditEvent, AUTH_EXPIRED_EVENT, Dashboard, DuplicateCandidate, fetchDocument, Invoice,
  Paginated, PurchaseOrder, request, Session, setToken, Supplier, ValidationIssue,
} from "../api/client";
import {
  DocumentPreview, EmptyState, HowToUseModal, InvoiceProcessingGuide, prettyStatus, RiskBadge,
  SectionLabel, SeverityChip, StatusBadge, WORKFLOW_STAGES, WorkflowStepper,
} from "./components";

type Page = "Overview" | "Invoices" | "Review queue" | "Approvals" | "Suppliers" | "Purchase orders" | "Audit log" | "Settings";

const PAGE_META: Record<Page, string> = {
  Overview: "Your accounts-payable workspace at a glance",
  Invoices: "Every document, extraction and status in one inbox",
  "Review queue": "Resolve exceptions before anything moves forward",
  Approvals: "Human approval, payment release and recorded payments",
  Suppliers: "Organization-scoped supplier records",
  "Purchase orders": "Committed spend and remaining PO value",
  "Audit log": "Who changed what, and why",
  Settings: "Access, policy and retention for this workspace",
};

const navSections: { caption: string; items: { name: Page; icon: React.ReactElement }[] }[] = [
  {
    caption: "WORKFLOW",
    items: [
      { name: "Overview", icon: <HomeRegular /> },
      { name: "Invoices", icon: <DocumentRegular /> },
      { name: "Review queue", icon: <ClipboardTaskRegular /> },
      { name: "Approvals", icon: <CheckmarkCircleRegular /> },
    ],
  },
  {
    caption: "DIRECTORY & GOVERNANCE",
    items: [
      { name: "Suppliers", icon: <PeopleRegular /> },
      { name: "Purchase orders", icon: <ReceiptRegular /> },
      { name: "Audit log", icon: <ShieldTaskRegular /> },
      { name: "Settings", icon: <SettingsRegular /> },
    ],
  },
];

const ALL_STATUSES = [
  "UPLOADED", "PROCESSING", "NEEDS_REVIEW", "DUPLICATE_SUSPECTED", "PENDING_APPROVAL",
  "APPROVED", "READY_FOR_PAYMENT", "PAID", "REJECTED", "PROCESSING_FAILED", "CANCELLED",
];

function initials(name: string) {
  return name.split(/\s+/).map((part) => part[0]).filter(Boolean).slice(0, 2).join("").toUpperCase();
}

function formatMoney(invoice: Invoice) {
  if (!invoice.total_amount) return <span className="muted">Not extracted</span>;
  const value = Number(invoice.total_amount);
  const text = Number.isFinite(value)
    ? value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : invoice.total_amount;
  return `${invoice.currency} ${text}`;
}

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [page, setPage] = useState<Page>("Overview");
  const [booting, setBooting] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [guideOpen, setGuideOpen] = useState(false);
  const toasterId = useId("toaster");
  const { dispatchToast } = useToastController(toasterId);

  const notify = useCallback((message: string, intent: "success" | "error" = "success") =>
    dispatchToast(<Toast><ToastTitle>{message}</ToastTitle></Toast>, { intent, timeout: 4000 }), [dispatchToast]);

  const signIn = useCallback((result: Session) => {
    setToken(result.access_token);
    setSession(result);
    setError("");
    setNotice("");
  }, []);

  const signOut = useCallback(() => {
    setToken(null);
    setSession(null);
    setPage("Overview");
  }, []);

  useEffect(() => {
    const onExpired = () => {
      setSession(null);
      setNotice("Your session expired. Sign in again to continue.");
    };
    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired);
  }, []);

  useEffect(() => {
    const token = localStorage.getItem("invoice-token");
    if (!token) { setBooting(false); return; }
    request<Omit<Session, "access_token">>("/auth/me")
      .then((me) => setSession({ access_token: token, ...me }))
      .catch(() => setToken(null))
      .finally(() => setBooting(false));
  }, []);

  const reload = useCallback(async () => {
    if (!session) return;
    setBusy(true);
    setError("");
    try {
      const overview = request<Dashboard>("/analytics/overview");
      let pageData: Promise<void> = Promise.resolve();
      if (page === "Overview" || page === "Invoices" || page === "Review queue" || page === "Approvals") {
        const size = page === "Overview" ? 8 : 100;
        pageData = request<Paginated<Invoice>>(`/invoices?page_size=${size}`).then((result) => setInvoices(result.items));
      } else if (page === "Suppliers") {
        pageData = request<Supplier[]>("/suppliers").then(setSuppliers);
      } else if (page === "Purchase orders") {
        pageData = request<PurchaseOrder[]>("/purchase-orders").then(setPurchaseOrders);
      } else if (page === "Audit log") {
        pageData = request<Paginated<AuditEvent>>("/audit-events").then((result) => setAuditEvents(result.items));
      }
      const [stats] = await Promise.all([overview, pageData]);
      setDashboard(stats);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [session, page, refreshKey]);

  useEffect(() => { void reload(); }, [reload]);

  // While documents are queued, poll so the worker's progress shows up without a manual refresh.
  useEffect(() => {
    if (!session) return;
    if (!invoices.some((invoice) => invoice.status === "UPLOADED" || invoice.status === "PROCESSING")) return;
    const timer = window.setTimeout(() => setRefreshKey((key) => key + 1), 6000);
    return () => window.clearTimeout(timer);
  }, [session, invoices]);

  const refresh = useCallback(() => setRefreshKey((key) => key + 1), []);

  if (booting) return <div className="center"><Spinner label="Loading workspace…" /></div>;
  if (!session) return <Login onSuccess={signIn} notice={notice} />;

  const counts = dashboard?.by_status ?? {};
  const reviewCount = (counts.NEEDS_REVIEW ?? 0) + (counts.DUPLICATE_SUSPECTED ?? 0);
  const approvalCount = counts.PENDING_APPROVAL ?? 0;

  return (
    <div className="app-shell">
      <Toaster toasterId={toasterId} />
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">N</div>
          <div><strong>Northstar</strong><small>Invoice operations</small></div>
        </div>
        <div className="workspace">
          <span className="workspace-avatar">{session.organization.name.slice(0, 1)}</span>
          <div><b>{session.organization.name}</b><small>{session.role.replaceAll("_", " ")}</small></div>
        </div>
        <nav aria-label="Main navigation">
          {navSections.map((section) => (
            <div className="nav-section" key={section.caption}>
              <div className="nav-caption">{section.caption}</div>
              {section.items.map((item) => (
                <button
                  key={item.name}
                  className={`nav-item ${page === item.name ? "active" : ""}`}
                  aria-current={page === item.name ? "page" : undefined}
                  onClick={() => setPage(item.name)}
                >
                  {item.icon}
                  <span>{item.name}</span>
                  {item.name === "Review queue" && reviewCount > 0 && <span className="nav-count">{reviewCount}</span>}
                  {item.name === "Approvals" && approvalCount > 0 && <span className="nav-count">{approvalCount}</span>}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="user-avatar">{initials(session.user.name)}</div>
          <div className="user-details"><b>{session.user.name}</b><small>{session.user.email}</small></div>
          <button className="logout" onClick={signOut} aria-label="Sign out" title="Sign out">↗</button>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div>
            <div className="breadcrumbs">Workspace <span>/</span> {page}</div>
            <h1>{page}</h1>
            <p className="page-subtitle">{PAGE_META[page]}</p>
          </div>
          <div className="top-actions">
            <span className="environment-tag"><i /> Local workspace</span>
            <Button appearance="subtle" icon={<QuestionCircleRegular />} onClick={() => setGuideOpen(true)}>How to use</Button>
            <Button appearance="subtle" onClick={refresh} disabled={busy}>Refresh</Button>
            <div className="top-avatar" title={`${session.user.name} · ${session.role.replaceAll("_", " ")}`}>{initials(session.user.name)}</div>
          </div>
        </header>
        {busy && <div className="page-progress" role="progressbar" aria-label="Loading page data" />}

        <div className="page-body">
          {error && (
            <div className="error-banner" role="alert">
              <span>{error}</span>
              <button className="banner-dismiss" onClick={() => setError("")} aria-label="Dismiss error">×</button>
            </div>
          )}

          {page === "Overview" && <Overview dashboard={dashboard} invoices={invoices} onNavigate={setPage} loading={busy} />}
          {page === "Invoices" && <InvoiceInbox invoices={invoices} loading={busy} onRefresh={refresh} notify={notify} />}
          {page === "Review queue" && (
            <ReviewQueue
              invoices={invoices.filter((invoice) => ["NEEDS_REVIEW", "DUPLICATE_SUSPECTED"].includes(invoice.status))}
              loading={busy} onRefresh={refresh} notify={notify}
            />
          )}
          {page === "Approvals" && <ApprovalCenter invoices={invoices} role={session.role} loading={busy} onRefresh={refresh} notify={notify} />}
          {page === "Suppliers" && <SupplierDirectory suppliers={suppliers} loading={busy} onRefresh={refresh} notify={notify} />}
          {page === "Purchase orders" && <PurchaseOrders rows={purchaseOrders} loading={busy} />}
          {page === "Audit log" && <AuditLog rows={auditEvents} loading={busy} />}
          {page === "Settings" && <SettingsPage role={session.role} />}
        </div>
      </main>
      <HowToUseModal open={guideOpen} onClose={() => setGuideOpen(false)} onNavigate={setPage} />
    </div>
  );
}

function Login({ onSuccess, notice }: { onSuccess: (session: Session) => void; notice: string }) {
  const [email, setEmail] = useState("ap@demo.local");
  const [password, setPassword] = useState("local-dev-only");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      onSuccess(await request<Session>("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="login-page">
      <aside className="login-aside">
        <div className="brand brand-light">
          <div className="brand-mark">N</div>
          <div><strong>Northstar</strong><small>Invoice operations</small></div>
        </div>
        <div className="login-message">
          <div className="eyebrow">ACCOUNTS PAYABLE, IN CONTROL</div>
          <h1>Clarity from<br />invoice to decision.</h1>
          <p>Bring document evidence, deterministic checks and human approvals into one trusted workspace.</p>
          <div className="login-points">
            <span>✓ Tenant-scoped workspaces</span>
            <span>✓ Explainable validations</span>
            <span>✓ Auditable human decisions</span>
          </div>
        </div>
        <small className="login-legal">AI suggestions support review. They never approve invoices or initiate payments.</small>
      </aside>
      <div className="login-form-wrap">
        <form className="login-form" onSubmit={submit}>
          <div className="eyebrow">WELCOME BACK</div>
          <h2>Sign in to your workspace</h2>
          <p>Use your organization account to continue.</p>
          {notice && <div className="info-banner" role="status">{notice}</div>}
          {error && <div className="error-banner" role="alert">{error}</div>}
          <Field label="Work email" required>
            <Input type="email" autoComplete="username" value={email} onChange={(_, data) => setEmail(data.value)} required />
          </Field>
          <Field label="Password" required>
            <Input type="password" autoComplete="current-password" value={password} onChange={(_, data) => setPassword(data.value)} required />
          </Field>
          <Button appearance="primary" type="submit" disabled={busy}>{busy ? <Spinner size="tiny" /> : "Sign in"}</Button>
          <div className="demo-hint">Local demo workspace · ap@demo.local / local-dev-only</div>
        </form>
      </div>
    </div>
  );
}

function Overview({ dashboard, invoices, onNavigate, loading }: { dashboard: Dashboard | null; invoices: Invoice[]; onNavigate: (page: Page) => void; loading: boolean }) {
  const cards = [
    { label: "Invoices in workspace", value: dashboard?.total, meta: "Across every workflow stage", accent: "blue", icon: <DocumentRegular /> },
    { label: "Needs attention", value: dashboard?.pending_review, meta: "Review or duplicate evidence", accent: "amber", icon: <ClipboardTaskRegular /> },
    { label: "Due in 7 days", value: dashboard?.due_soon, meta: "Based on invoice due date", accent: "violet", icon: "◷" },
    { label: "Overdue", value: dashboard?.overdue, meta: "Unpaid past due date", accent: "red", icon: "!" },
  ];
  const byStatus = dashboard?.by_status ?? {};
  const pipelineMax = Math.max(1, ...WORKFLOW_STAGES.map((stage) => byStatus[stage.key] ?? 0));
  const exceptionStatuses = ["DUPLICATE_SUSPECTED", "PROCESSING_FAILED", "REJECTED", "CANCELLED"].filter((status) => (byStatus[status] ?? 0) > 0);
  return (
    <div className="stack">
      <section className="welcome-strip">
        <div>
          <div className="eyebrow">YOUR AP WORKSPACE</div>
          <h2>Good work starts with a clear queue.</h2>
          <p>Review exceptions, confirm evidence and keep every decision traceable.</p>
        </div>
        <div className="welcome-actions">
          {(dashboard?.pending_review ?? 0) > 0 && (
            <Button appearance="subtle" className="welcome-secondary" onClick={() => onNavigate("Review queue")}>
              Review {dashboard?.pending_review} open
            </Button>
          )}
          <Button appearance="primary" icon={<ArrowUploadRegular />} onClick={() => onNavigate("Invoices")}>Upload invoice</Button>
        </div>
      </section>

      <div className="metric-grid">
        {cards.map((card) => (
          <Card className="metric-card" key={card.label}>
            <div className={`metric-icon ${card.accent}`}>{card.icon}</div>
            <div className="metric-label">{card.label}</div>
            <div className="metric-value">{loading && card.value === undefined ? "…" : card.value ?? "…"}</div>
            <div className="metric-meta">{card.meta}</div>
          </Card>
        ))}
      </div>

      <InvoiceProcessingGuide onNavigate={onNavigate} />

      <div className="overview-grid">
        <Card className="panel-card">
          <div className="panel-heading">
            <div><h3>Recent invoices</h3><p>Latest activity in your organization</p></div>
            <Button appearance="subtle" onClick={() => onNavigate("Invoices")}>View all →</Button>
          </div>
          {invoices.length
            ? <InvoiceTable invoices={invoices.slice(0, 6)} compact onSelect={() => onNavigate("Invoices")} />
            : <EmptyState title="No invoices yet" body="Upload an invoice to start the review workflow." />}
        </Card>

        <Card className="panel-card workflow-card">
          <div className="panel-heading"><div><h3>Workflow snapshot</h3><p>Current invoice distribution</p></div></div>
          <div className="pipeline">
            {WORKFLOW_STAGES.map((stage) => (
              <div className="pipeline-row" key={stage.key}>
                <span className="pipeline-label">{stage.label}</span>
                <div className="pipeline-track"><div className="pipeline-fill" style={{ width: `${Math.round(((byStatus[stage.key] ?? 0) / pipelineMax) * 100)}%` }} /></div>
                <b>{byStatus[stage.key] ?? 0}</b>
              </div>
            ))}
            {exceptionStatuses.map((status) => (
              <div className="pipeline-row exception" key={status}>
                <span className="pipeline-label">{prettyStatus(status)}</span>
                <div className="pipeline-track"><div className="pipeline-fill" style={{ width: `${Math.round(((byStatus[status] ?? 0) / pipelineMax) * 100)}%` }} /></div>
                <b>{byStatus[status]}</b>
              </div>
            ))}
          </div>
          <div className="ai-note">
            <span>✦</span>
            <div><b>Decision support, not autopilot</b><p>Suggestions and rule checks are always distinct from a human decision.</p></div>
          </div>
        </Card>
      </div>
    </div>
  );
}

function InvoiceInbox({ invoices, loading, onRefresh, notify }: { invoices: Invoice[]; loading: boolean; onRefresh: () => void; notify: (message: string, intent?: "success" | "error") => void }) {
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [pageNumber, setPageNumber] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const PAGE_SIZE = 10;

  const filtered = useMemo(() => invoices.filter((invoice) =>
    `${invoice.supplier_name || ""} ${invoice.invoice_number || ""}`.toLowerCase().includes(query.trim().toLowerCase())
    && (!statusFilter || invoice.status === statusFilter)), [invoices, query, statusFilter]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const visible = filtered.slice((pageNumber - 1) * PAGE_SIZE, pageNumber * PAGE_SIZE);

  useEffect(() => { setPageNumber(1); }, [query, statusFilter]);

  async function upload(file?: File) {
    if (!file) return;
    const body = new FormData();
    body.append("file", file);
    setUploading(true);
    try {
      await request("/invoices/upload", { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body });
      notify("Invoice uploaded and queued for processing");
      onRefresh();
    } catch (e) {
      notify((e as Error).message, "error");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="stack">
      <div
        className={`upload-dropzone ${dragging ? "dragging" : ""}`}
        onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          void upload(event.dataTransfer.files?.[0]);
        }}
        onClick={() => !uploading && fileInput.current?.click()}
        role="button"
        tabIndex={0}
        aria-label="Upload invoice by clicking or dropping a file"
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            fileInput.current?.click();
          }
        }}
      >
        <div className="upload-dropzone-icon">{uploading ? <Spinner size="small" /> : <ArrowUploadRegular />}</div>
        <div className="upload-dropzone-copy">
          <b>{uploading ? "Uploading invoice…" : "Drop an invoice here, or click to browse"}</b>
          <span>Supports PDF, PNG, and JPG · Stored privately and queued for extraction</span>
        </div>
        <Badge appearance="tint" color="informative">PDF · PNG · JPG</Badge>
      </div>

      <div className="toolbar">
        <div className="search-wrap">
          <Input aria-label="Search invoices" placeholder="Search supplier or invoice number" value={query} onChange={(_, data) => setQuery(data.value)} />
        </div>
        <div className="toolbar-actions">
          <select aria-label="Filter by status" className="status-filter" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
            <option value="">All statuses</option>
            {ALL_STATUSES.map((status) => <option value={status} key={status}>{prettyStatus(status)}</option>)}
          </select>
          <input ref={fileInput} className="visually-hidden" type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" onChange={(event) => void upload(event.target.files?.[0])} />
          <Button appearance="primary" icon={uploading ? <Spinner size="tiny" /> : <AddRegular />} disabled={uploading} onClick={() => fileInput.current?.click()}>Upload invoice</Button>
        </div>
      </div>

      <Card className="panel-card table-card">
        <div className="table-caption">
          <div><h3>Invoice inbox</h3><p>{filtered.length} records · Private organization workspace</p></div>
          <Badge appearance="tint" color="informative">PDF · JPG · PNG</Badge>
        </div>
        {loading && !invoices.length
          ? <div className="loading-area"><Spinner label="Loading invoices…" /></div>
          : visible.length
            ? <InvoiceTable invoices={visible} selectedId={selectedId} onSelect={(invoice) => setSelectedId(invoice.id)} />
            : <EmptyState title={query || statusFilter ? "No matching invoices" : "Your inbox is clear"} body={query || statusFilter ? "Try a different search or status." : "Use Upload invoice to securely add the first document."} />}
        {filtered.length > PAGE_SIZE && <Pagination page={pageNumber} totalPages={totalPages} total={filtered.length} onChange={setPageNumber} />}
      </Card>

      {selectedId && <InvoiceDetailPanel invoiceId={selectedId} onClose={() => setSelectedId(null)} onChanged={onRefresh} notify={notify} />}
      <p className="footnote">Uploaded documents are stored privately. Local mode uses a filesystem adapter; configure Azure Blob Storage for deployed environments.</p>
    </div>
  );
}

function Pagination({ page, totalPages, total, onChange }: { page: number; totalPages: number; total: number; onChange: (page: number) => void }) {
  return (
    <div className="pagination">
      <span>{total} records</span>
      <div>
        <Button size="small" appearance="subtle" disabled={page <= 1} onClick={() => onChange(page - 1)}>Previous</Button>
        <span className="page-indicator">Page {page} of {totalPages}</span>
        <Button size="small" appearance="subtle" disabled={page >= totalPages} onClick={() => onChange(page + 1)}>Next</Button>
      </div>
    </div>
  );
}

function InvoiceTable({ invoices, onSelect, compact, selectedId }: { invoices: Invoice[]; onSelect?: (invoice: Invoice) => void; compact?: boolean; selectedId?: string | null }) {
  return (
    <div className="table-scroll">
      <table className="data-table">
        <thead>
          <tr>
            <th>Supplier / invoice</th>
            {!compact && <th>Invoice date</th>}
            <th>Amount</th>
            <th>Status</th>
            <th>Risk</th>
            {onSelect && <th aria-label="Actions" />}
          </tr>
        </thead>
        <tbody>
          {invoices.map((invoice) => (
            <tr key={invoice.id} className={selectedId === invoice.id ? "selected" : undefined}>
              <td>
                <div className="supplier-cell">
                  <span className="supplier-logo">{(invoice.supplier_name || "U").slice(0, 1).toUpperCase()}</span>
                  <span><b>{invoice.supplier_name || "Supplier not matched"}</b><small>{invoice.invoice_number || "Number pending extraction"}</small></span>
                </div>
              </td>
              {!compact && <td>{invoice.invoice_date || "—"}</td>}
              <td className="amount-cell">{formatMoney(invoice)}</td>
              <td><StatusBadge status={invoice.status} /></td>
              <td><RiskBadge level={invoice.risk_level} /></td>
              {onSelect && <td><button className="row-link" onClick={() => onSelect(invoice)}>View</button></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function useInvoiceEvidence(invoiceId: string | null) {
  const [detail, setDetail] = useState<Invoice | null>(null);
  const [duplicates, setDuplicates] = useState<DuplicateCandidate[]>([]);
  const [documentUrl, setDocumentUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!invoiceId) { setDetail(null); setDuplicates([]); setDocumentUrl(""); return; }
    let active = true;
    let createdUrl = "";
    setLoading(true);
    Promise.all([
      request<Invoice>(`/invoices/${invoiceId}`),
      request<DuplicateCandidate[]>(`/invoices/${invoiceId}/duplicates`).catch(() => [] as DuplicateCandidate[]),
    ]).then(([value, candidates]) => {
      if (!active) return;
      setDetail(value);
      setDuplicates(candidates);
      if (value.document) {
        fetchDocument(value.id).then((url) => {
          if (active) { createdUrl = url; setDocumentUrl(url); }
          else URL.revokeObjectURL(url);
        }).catch(() => setDocumentUrl(""));
      } else setDocumentUrl("");
    }).catch(() => undefined).finally(() => { if (active) setLoading(false); });
    return () => { active = false; if (createdUrl) URL.revokeObjectURL(createdUrl); };
  }, [invoiceId, version]);

  return { detail, duplicates, documentUrl, loading, refresh: () => setVersion((v) => v + 1) };
}

function InvoiceDetailPanel({ invoiceId, onClose, onChanged, notify }: { invoiceId: string; onClose: () => void; onChanged: () => void; notify: (message: string, intent?: "success" | "error") => void }) {
  const { detail, duplicates, documentUrl, loading, refresh } = useInvoiceEvidence(invoiceId);
  const [retrying, setRetrying] = useState(false);

  async function retryProcessing() {
    if (!detail) return;
    setRetrying(true);
    try {
      await request(`/invoices/${detail.id}/process`, { method: "POST" });
      notify("Invoice queued for processing");
      onChanged();
      refresh();
    } catch (e) {
      notify((e as Error).message, "error");
    } finally {
      setRetrying(false);
    }
  }

  const canRetry = detail && ["UPLOADED", "PROCESSING_FAILED"].includes(detail.status);
  return (
    <Card className="decision-panel">
      <div className="panel-heading">
        <div>
          <div className="eyebrow">INVOICE EVIDENCE</div>
          <h3>{detail?.supplier_name || "Invoice"} · {detail?.invoice_number || "Number pending"}</h3>
          <div className="heading-badges">{detail && <><StatusBadge status={detail.status} /><RiskBadge level={detail.risk_level} /></>}</div>
        </div>
        <div className="heading-actions">
          {canRetry && <Button size="small" appearance="secondary" disabled={retrying} onClick={() => void retryProcessing()}>{retrying ? <Spinner size="tiny" /> : "Retry processing"}</Button>}
          <Button appearance="subtle" onClick={onClose}>Close</Button>
        </div>
      </div>
      {detail && <WorkflowStepper status={detail.status} />}
      {loading && !detail
        ? <div className="loading-area"><Spinner label="Loading evidence…" /></div>
        : detail && (
          <>
            <div className="detail-columns">
              <div className="document-panel">
                <SectionLabel>ORIGINAL DOCUMENT</SectionLabel>
                <DocumentPreview url={documentUrl} contentType={detail.document?.content_type} filename={detail.document?.filename} />
              </div>
              <div>
                <SectionLabel tone="ai">AI SUGGESTION</SectionLabel>
                <FieldList values={detail.extraction} />
                <SectionLabel tone="rule">RULE VALIDATION</SectionLabel>
                <IssueList issues={detail.validation?.issues ?? []} />
                <SectionLabel>DUPLICATE EVIDENCE</SectionLabel>
                <DuplicateList candidates={duplicates} />
              </div>
            </div>
            <div className="detail-footer">
              <span>Supplier match: <b>{detail.supplier_id ? "matched" : "not matched"}</b></span>
              <span>Invoice date: <b>{detail.invoice_date || "unknown"}</b></span>
              <span>Due date: <b>{detail.due_date || "unknown"}</b></span>
              <span>GSTIN: <b>{detail.gstin || "not extracted"}</b></span>
            </div>
          </>
        )}
    </Card>
  );
}

const HIDDEN_EXTRACTION_KEYS = new Set(["raw_ocr_text", "human_corrections", "field_confidence", "missing_fields"]);
function FieldList({ values }: { values: Record<string, unknown> }) {
  const entries = Object.entries(values ?? {}).filter(([key, value]) => !HIDDEN_EXTRACTION_KEYS.has(key) && (typeof value !== "object" || value === null));
  if (!entries.length) return <p className="muted-note">No structured values were extracted. Enter verified fields in the review form.</p>;
  const confidence = (values.field_confidence && typeof values.field_confidence === "object" ? values.field_confidence : {}) as Record<string, unknown>;
  return (
    <div className="field-evidence">
      {entries.map(([key, value]) => (
        <p key={key}>
          <b>{key.replaceAll("_", " ")}</b>
          <span>{value === null || value === "" ? "Unknown" : String(value)}</span>
          {confidence[key] !== undefined && (
            <small className={`confidence ${Number(confidence[key]) >= 0.7 ? "high" : "low"}`}>
              {Math.round(Number(confidence[key]) * 100)}% confidence
            </small>
          )}
        </p>
      ))}
    </div>
  );
}

function IssueList({ issues }: { issues: ValidationIssue[] }) {
  if (!issues.length) return <p className="ok-note">No rule exceptions recorded.</p>;
  const categories = [
    { title: "Missing information", codes: ["FIELD_MISSING", "TOTALS_MISSING"] },
    { title: "Supplier matching", codes: ["SUPPLIER_UNMATCHED"] },
    { title: "GSTIN validation", codes: ["GSTIN_FORMAT_INVALID"] },
    { title: "Arithmetic validation", codes: ["TOTAL_MISMATCH", "CURRENCY_INVALID"] },
    { title: "Purchase order matching", codes: ["PO_UNMATCHED", "PO_SUPPLIER_MISMATCH", "PO_VALUE_EXCEEDED"] },
  ];
  const recommendedAction = (issue: ValidationIssue) => {
    if (issue.code === "FIELD_MISSING" || issue.code === "TOTALS_MISSING") return "Enter or verify the missing field.";
    if (issue.code === "SUPPLIER_UNMATCHED") return "Match the supplier or register and select the correct supplier.";
    if (issue.code === "GSTIN_FORMAT_INVALID") return "Verify the GSTIN in the source document.";
    if (issue.code === "TOTAL_MISMATCH") return "Recheck subtotal, tax and total amounts.";
    if (issue.code === "PO_UNMATCHED") return "Correct the PO number or add the purchase order.";
    if (issue.code === "PO_SUPPLIER_MISMATCH") return "Verify that the invoice supplier matches the PO supplier.";
    if (issue.code === "PO_VALUE_EXCEEDED") return "Correct the invoice amount or split the invoice against an approved PO.";
    return "Review the source document and correct the extracted value.";
  };
  return (
    <div className="validation-groups">
      {categories.map((category) => {
        const categoryIssues = issues.filter((issue) => category.codes.includes(issue.code));
        if (!categoryIssues.length) return null;
        return (
          <section className="validation-group" key={category.title}>
            <h4>{category.title}</h4>
            {categoryIssues.map((issue, index) => (
              <div key={`${issue.code}-${index}`} className={`issue-row ${issue.severity}`}>
                <SeverityChip severity={issue.severity} />
                <div className="issue-copy">
                  <b>{issue.message}</b>
                  <span>Reason: {issue.code.replaceAll("_", " ").toLowerCase()}</span>
                  <small>Recommended action: {recommendedAction(issue)}</small>
                </div>
              </div>
            ))}
          </section>
        );
      })}
      {issues.filter((issue) => !categories.some((category) => category.codes.includes(issue.code))).map((issue, index) => (
        <section className="validation-group" key={`other-${issue.code}-${index}`}>
          <h4>Other validation</h4>
          <div className={`issue-row ${issue.severity}`}>
            <SeverityChip severity={issue.severity} />
            <div className="issue-copy"><b>{issue.message}</b><small>Recommended action: {recommendedAction(issue)}</small></div>
          </div>
        </section>
      ))}
    </div>
  );
}

function DuplicateList({ candidates }: { candidates: DuplicateCandidate[] }) {
  if (!candidates.length) return <p className="ok-note">No duplicate candidates found.</p>;
  return (
    <ul className="duplicate-list">
      {candidates.map((candidate) => (
        <li key={candidate.invoice_id}>
          <div className={`duplicate-type ${candidate.classification}`}>{candidate.classification === "exact" ? "Exact duplicate" : "Potential duplicate"}</div>
          <b>{Math.round(Number(candidate.score) * 100)}% match</b>
          <dl>
            <div><dt>Invoice number</dt><dd>{candidate.invoice_number || `#${candidate.invoice_id.slice(0, 8)}`}</dd></div>
            <div><dt>Supplier</dt><dd>{candidate.supplier_name || "Not matched"}</dd></div>
            <div><dt>Amount</dt><dd>{candidate.invoice_amount || "Not extracted"}</dd></div>
            <div><dt>Invoice date</dt><dd>{candidate.invoice_date || "Unknown"}</dd></div>
            <div><dt>Document similarity</dt><dd>{Math.round(Number(candidate.document_similarity) * 100)}%</dd></div>
          </dl>
          <small>Reason: {candidate.reasons.map((reason) => reason.replaceAll("_", " ")).join(" · ")}</small>
        </li>
      ))}
    </ul>
  );
}

const EMPTY_CORRECTIONS = {
  invoice_number: "", supplier_name: "", invoice_date: "", due_date: "", subtotal: "",
  tax_amount: "", total_amount: "", currency: "INR", gstin: "", purchase_order_number: "",
};
type CorrectionForm = typeof EMPTY_CORRECTIONS;

function ReviewQueue({ invoices, loading, onRefresh, notify }: { invoices: Invoice[]; loading: boolean; onRefresh: () => void; notify: (message: string, intent?: "success" | "error") => void }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [corrections, setCorrections] = useState<CorrectionForm>(EMPTY_CORRECTIONS);
  const [correctionReason, setCorrectionReason] = useState("");
  const [decisionReason, setDecisionReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const { detail, duplicates, documentUrl, loading: detailLoading, refresh } = useInvoiceEvidence(selectedId);

  useEffect(() => {
    if (!detail) return;
    setCorrections({
      invoice_number: detail.invoice_number ?? "",
      supplier_name: detail.supplier_name ?? "",
      invoice_date: detail.invoice_date ?? "",
      due_date: detail.due_date ?? "",
      subtotal: detail.subtotal ?? "",
      tax_amount: detail.tax_amount ?? "",
      total_amount: detail.total_amount ?? "",
      currency: detail.currency || "INR",
      gstin: detail.gstin ?? "",
      purchase_order_number: detail.purchase_order_number ?? "",
    });
    setCorrectionReason("");
    setDecisionReason("");
  }, [detail]);

  const blocking = (detail?.validation?.issues ?? []).filter((issue) => issue.severity === "error");
  const canDecide = decisionReason.trim().length >= 3 && !deciding;

  async function saveCorrections() {
    if (!detail || correctionReason.trim().length < 3) return;
    setSaving(true);
    try {
      const payload: Record<string, string | null> = {};
      for (const [key, value] of Object.entries(corrections)) {
        if (key === "currency" && !value) continue;
        payload[key] = value === "" ? null : value;
      }
      await request(`/invoices/${detail.id}?reason=${encodeURIComponent(correctionReason)}`, { method: "PATCH", body: JSON.stringify(payload) });
      notify("Corrections saved and audited");
      refresh();
      onRefresh();
    } catch (e) {
      notify((e as Error).message, "error");
    } finally {
      setSaving(false);
    }
  }

  async function decide(decision: "submit_for_approval" | "reject") {
    if (!detail || decisionReason.trim().length < 3) return;
    setDeciding(true);
    try {
      await request(`/invoices/${detail.id}/review`, { method: "POST", body: JSON.stringify({ decision, reason: decisionReason }) });
      notify(decision === "reject" ? "Invoice rejected and audited" : "Invoice submitted for approval");
      setSelectedId(null);
      onRefresh();
    } catch (e) {
      notify((e as Error).message, "error");
    } finally {
      setDeciding(false);
    }
  }

  return (
    <div className="stack">
      <div className="queue-intro">
        <div>
          <div className="eyebrow">EVIDENCE FIRST</div>
          <h2>Review exceptions</h2>
          <p>Confirm fields, supplier match and rule evidence before submission.</p>
        </div>
        <Badge appearance="tint" color="warning">{invoices.length} open</Badge>
      </div>

      <Card className="panel-card table-card">
        {loading && !invoices.length
          ? <div className="loading-area"><Spinner label="Loading review queue…" /></div>
          : invoices.length
            ? <QueueTable invoices={invoices} actionLabel="Review" onSelect={(invoice) => setSelectedId(invoice.id)} />
            : <EmptyState title="Queue is clear" body="New exceptions and duplicate evidence will appear here." />}
      </Card>

      {selectedId && (
        <Card className="decision-panel">
          <div className="panel-heading">
            <div>
              <div className="eyebrow">REVIEW WORKSPACE</div>
              <h3>{detail?.supplier_name || "Loading invoice…"} · {detail?.invoice_number || "Number pending"}</h3>
              <div className="heading-badges">{detail && <><StatusBadge status={detail.status} /><RiskBadge level={detail.risk_level} /></>}</div>
            </div>
            <Button appearance="subtle" onClick={() => setSelectedId(null)}>Close</Button>
          </div>
          {detail && <WorkflowStepper status={detail.status} />}
          {detailLoading && !detail
            ? <div className="loading-area"><Spinner label="Loading evidence…" /></div>
            : detail ? (
              <>
                <div className="review-columns">
                  <div className="document-panel">
                    <SectionLabel>ORIGINAL DOCUMENT</SectionLabel>
                    <DocumentPreview url={documentUrl} contentType={detail.document?.content_type} filename={detail.document?.filename} />
                    <SectionLabel>DUPLICATE EVIDENCE</SectionLabel>
                    <DuplicateList candidates={duplicates} />
                  </div>
                  <div>
                    <SectionLabel tone="ai">AI SUGGESTION · VERIFY AGAINST THE DOCUMENT</SectionLabel>
                    <FieldList values={detail.extraction} />
                    <SectionLabel tone="rule">RULE VALIDATION</SectionLabel>
                    <IssueList issues={detail.validation?.issues ?? []} />
                  </div>
                </div>

                <div className="correction-section">
                  <SectionLabel tone="human">HUMAN CORRECTION</SectionLabel>
                  <div className="correction-grid">
                    <Field label="Invoice number"><Input value={corrections.invoice_number} onChange={(_, data) => setCorrections({ ...corrections, invoice_number: data.value })} /></Field>
                    <Field label="Supplier"><Input value={corrections.supplier_name} onChange={(_, data) => setCorrections({ ...corrections, supplier_name: data.value })} /></Field>
                    <Field label="Invoice date"><Input type="date" value={corrections.invoice_date} onChange={(_, data) => setCorrections({ ...corrections, invoice_date: data.value })} /></Field>
                    <Field label="Due date"><Input type="date" value={corrections.due_date} onChange={(_, data) => setCorrections({ ...corrections, due_date: data.value })} /></Field>
                    <Field label="Subtotal"><Input inputMode="decimal" value={corrections.subtotal} onChange={(_, data) => setCorrections({ ...corrections, subtotal: data.value })} /></Field>
                    <Field label="Tax"><Input inputMode="decimal" value={corrections.tax_amount} onChange={(_, data) => setCorrections({ ...corrections, tax_amount: data.value })} /></Field>
                    <Field label="Total"><Input inputMode="decimal" value={corrections.total_amount} onChange={(_, data) => setCorrections({ ...corrections, total_amount: data.value })} /></Field>
                    <Field label="Currency"><Input maxLength={3} value={corrections.currency} onChange={(_, data) => setCorrections({ ...corrections, currency: data.value.toUpperCase() })} /></Field>
                    <Field label="GSTIN"><Input maxLength={15} value={corrections.gstin} onChange={(_, data) => setCorrections({ ...corrections, gstin: data.value.toUpperCase() })} /></Field>
                    <Field label="Purchase order number"><Input value={corrections.purchase_order_number} onChange={(_, data) => setCorrections({ ...corrections, purchase_order_number: data.value.toUpperCase() })} /></Field>
                    <Field label="Correction reason" hint="Recorded in the audit log"><Input value={correctionReason} onChange={(_, data) => setCorrectionReason(data.value)} placeholder="Why are these values changing?" /></Field>
                    <div className="correction-submit">
                      <Button appearance="secondary" disabled={correctionReason.trim().length < 3 || saving} onClick={() => void saveCorrections()}>{saving ? <Spinner size="tiny" /> : "Save corrections"}</Button>
                    </div>
                  </div>
                </div>

                <div className="decision-box">
                  <SectionLabel tone="human">HUMAN DECISION</SectionLabel>
                  {blocking.length > 0 && (
                    <div className="info-banner warning" role="status">
                      {blocking.length} blocking rule issue{blocking.length > 1 ? "s" : ""} must be resolved by correcting the fields above before this invoice can be submitted for approval.
                    </div>
                  )}
                  <Field label="Decision reason (required)" hint="Stored with the audit record">
                    <Input value={decisionReason} onChange={(_, data) => setDecisionReason(data.value)} placeholder="Summarize the evidence behind your decision" />
                  </Field>
                  <div className="decision-actions">
                    <Button appearance="secondary" disabled={!canDecide} onClick={() => void decide("reject")}>Reject invoice</Button>
                    <Button appearance="primary" disabled={!canDecide || blocking.length > 0} onClick={() => void decide("submit_for_approval")}>Submit for approval</Button>
                  </div>
                </div>
              </>
            ) : <EmptyState title="Invoice could not be loaded" body="Refresh the queue and try again." />}
        </Card>
      )}
    </div>
  );
}

function QueueTable({ invoices, onSelect, actionLabel }: { invoices: Invoice[]; onSelect: (invoice: Invoice) => void; actionLabel: string }) {
  return (
    <div className="table-scroll">
      <table className="data-table">
        <thead><tr><th>Supplier / invoice</th><th>Amount</th><th>Exception evidence</th><th>Status</th><th /></tr></thead>
        <tbody>
          {invoices.map((invoice) => {
            const issues = invoice.validation?.issues ?? [];
            const errors = issues.filter((issue) => issue.severity === "error").length;
            return (
              <tr key={invoice.id}>
                <td><b>{invoice.supplier_name || "Unmatched supplier"}</b><small>{invoice.invoice_number || "Invoice number unknown"}</small></td>
                <td className="amount-cell">{formatMoney(invoice)}</td>
                <td>{errors ? <span className="evidence-error">{errors} blocking issue{errors > 1 ? "s" : ""}</span> : issues.length ? `${issues.length} warning${issues.length > 1 ? "s" : ""}` : <span className="muted">No rule exceptions</span>}</td>
                <td><StatusBadge status={invoice.status} /></td>
                <td><Button size="small" appearance="secondary" onClick={() => onSelect(invoice)}>{actionLabel}</Button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

type ApprovalTab = "awaiting" | "release" | "completed";

function ApprovalCenter({ invoices, role, loading, onRefresh, notify }: { invoices: Invoice[]; role: string; loading: boolean; onRefresh: () => void; notify: (message: string, intent?: "success" | "error") => void }) {
  const [tab, setTab] = useState<ApprovalTab>("awaiting");
  const awaiting = invoices.filter((invoice) => invoice.status === "PENDING_APPROVAL");
  const release = invoices.filter((invoice) => invoice.status === "APPROVED" || invoice.status === "READY_FOR_PAYMENT");
  const completed = invoices.filter((invoice) => invoice.status === "PAID");
  return (
    <div className="stack">
      <div className="queue-intro">
        <div>
          <div className="eyebrow">HUMAN DECISION REQUIRED</div>
          <h2>Approvals &amp; payment release</h2>
          <p>Approval, release and payment recording are separate audited steps. No money moves from this app.</p>
        </div>
        <Badge appearance="tint" color="informative" className="nowrap">{awaiting.length + release.length} in flight</Badge>
      </div>

      <div className="tabs" role="tablist" aria-label="Approval stages">
        <TabButton active={tab === "awaiting"} count={awaiting.length} onClick={() => setTab("awaiting")}>Awaiting approval</TabButton>
        <TabButton active={tab === "release"} count={release.length} onClick={() => setTab("release")}>Payment release</TabButton>
        <TabButton active={tab === "completed"} count={completed.length} onClick={() => setTab("completed")}>Completed</TabButton>
      </div>

      {tab === "awaiting" && <ApprovalDecisions invoices={awaiting} role={role} loading={loading} onRefresh={onRefresh} notify={notify} />}
      {tab === "release" && <PaymentRelease invoices={release} role={role} loading={loading} onRefresh={onRefresh} notify={notify} />}
      {tab === "completed" && <CompletedInvoices invoices={completed} loading={loading} />}
    </div>
  );
}

function TabButton({ active, count, onClick, children }: { active: boolean; count: number; onClick: () => void; children: React.ReactNode }) {
  return (
    <button role="tab" aria-selected={active} className={`tab-button ${active ? "active" : ""}`} onClick={onClick}>
      {children}<span className="tab-count">{count}</span>
    </button>
  );
}

function ApprovalDecisions({ invoices, role, loading, onRefresh, notify }: { invoices: Invoice[]; role: string; loading: boolean; onRefresh: () => void; notify: (message: string, intent?: "success" | "error") => void }) {
  const canApprove = ["organization_admin", "approver"].includes(role);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const { detail, documentUrl, loading: detailLoading } = useInvoiceEvidence(selectedId);

  async function decide(action: "approve" | "reject") {
    if (!detail || reason.trim().length < 3) return;
    setBusy(true);
    try {
      await request(`/invoices/${detail.id}/${action}`, { method: "POST", body: JSON.stringify({ reason }) });
      notify(action === "approve" ? "Invoice approved and decision audited" : "Invoice rejected and audited");
      setSelectedId(null);
      setReason("");
      onRefresh();
    } catch (e) {
      notify((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Card className="panel-card table-card">
        {loading && !invoices.length
          ? <div className="loading-area"><Spinner label="Loading approvals…" /></div>
          : invoices.length
            ? <QueueTable invoices={invoices} actionLabel="Decide" onSelect={(invoice) => { setSelectedId(invoice.id); setReason(""); }} />
            : <EmptyState title="Nothing awaiting approval" body="Invoices submitted from review will appear here for an authorized approver." />}
      </Card>
      {selectedId && (
        <Card className="decision-panel">
          <div className="panel-heading">
            <div>
              <div className="eyebrow">APPROVAL DECISION</div>
              <h3>{detail?.supplier_name || "Loading invoice…"} · {detail?.invoice_number || "Number pending"}</h3>
              <div className="heading-badges">{detail && <><StatusBadge status={detail.status} /><RiskBadge level={detail.risk_level} /></>}</div>
            </div>
            <Button appearance="subtle" onClick={() => setSelectedId(null)}>Close</Button>
          </div>
          {detail && <WorkflowStepper status={detail.status} />}
          {detailLoading && !detail
            ? <div className="loading-area"><Spinner label="Loading evidence…" /></div>
            : detail && (
              <>
                <div className="review-columns">
                  <div className="document-panel">
                    <SectionLabel>ORIGINAL DOCUMENT</SectionLabel>
                    <DocumentPreview url={documentUrl} contentType={detail.document?.content_type} filename={detail.document?.filename} />
                  </div>
                  <div>
                    <SectionLabel tone="rule">RULE VALIDATION</SectionLabel>
                    <IssueList issues={detail.validation?.issues ?? []} />
                    <SectionLabel tone="ai">EXTRACTED FIELDS</SectionLabel>
                    <FieldList values={detail.extraction} />
                  </div>
                </div>
                {!canApprove && <div className="info-banner warning" role="status">Your role can view this invoice but cannot approve or reject it. An approver or organization admin must decide.</div>}
                <div className="decision-box">
                  <SectionLabel tone="human">HUMAN DECISION</SectionLabel>
                  <Field label="Decision reason (required)" hint="Stored with the audit record">
                    <Input value={reason} onChange={(_, data) => setReason(data.value)} placeholder="Summarize the evidence behind your decision" />
                  </Field>
                  <div className="decision-actions">
                    <Button appearance="secondary" disabled={!canApprove || busy || reason.trim().length < 3} onClick={() => void decide("reject")}>Reject invoice</Button>
                    <Button appearance="primary" disabled={!canApprove || busy || reason.trim().length < 3} onClick={() => void decide("approve")}>Approve invoice</Button>
                  </div>
                </div>
              </>
            )}
        </Card>
      )}
    </>
  );
}

function PaymentRelease({ invoices, role, loading, onRefresh, notify }: { invoices: Invoice[]; role: string; loading: boolean; onRefresh: () => void; notify: (message: string, intent?: "success" | "error") => void }) {
  const canRelease = ["organization_admin", "finance_operator", "approver"].includes(role);
  const canRecord = ["organization_admin", "finance_operator"].includes(role);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const { detail, loading: detailLoading } = useInvoiceEvidence(selectedId);

  const needsReference = detail?.status === "READY_FOR_PAYMENT";
  const allowed = detail?.status === "APPROVED" ? canRelease : canRecord;
  const canAct = !!detail && allowed && reason.trim().length >= 3 && (!needsReference || reference.trim().length >= 2) && !busy;

  async function act() {
    if (!detail || !canAct) return;
    setBusy(true);
    try {
      if (detail.status === "APPROVED") {
        await request(`/invoices/${detail.id}/ready-for-payment`, { method: "POST", body: JSON.stringify({ reason }) });
        notify("Invoice released to payment operations");
      } else {
        await request(`/invoices/${detail.id}/record-payment`, { method: "POST", body: JSON.stringify({ reason, payment_reference: reference }) });
        notify("Payment recorded against the invoice");
      }
      setSelectedId(null);
      setReason("");
      setReference("");
      onRefresh();
    } catch (e) {
      notify((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Card className="panel-card table-card">
        <div className="table-caption">
          <div><h3>Payment release</h3><p>Approved invoices move to payment operations; payment is recorded after it happens outside this app.</p></div>
          <Badge appearance="tint" color="brand">No money movement</Badge>
        </div>
        {loading && !invoices.length
          ? <div className="loading-area"><Spinner label="Loading payment queue…" /></div>
          : invoices.length
            ? <QueueTable invoices={invoices} actionLabel={invoices.some((invoice) => invoice.status === "READY_FOR_PAYMENT") ? "Manage" : "Release"} onSelect={(invoice) => { setSelectedId(invoice.id); setReason(""); setReference(""); }} />
            : <EmptyState title="No invoices in payment release" body="Invoices approved by an approver will appear here." />}
      </Card>
      {selectedId && (
        <Card className="decision-panel">
          <div className="panel-heading">
            <div>
              <div className="eyebrow">PAYMENT RECORD</div>
              <h3>{detail?.supplier_name || "Loading invoice…"} · {detail?.invoice_number || "Number pending"}</h3>
              <div className="heading-badges">{detail && <><StatusBadge status={detail.status} /><RiskBadge level={detail.risk_level} /></>}</div>
            </div>
            <Button appearance="subtle" onClick={() => setSelectedId(null)}>Close</Button>
          </div>
          {detail && <WorkflowStepper status={detail.status} />}
          {detailLoading && !detail
            ? <div className="loading-area"><Spinner label="Loading payment details…" /></div>
            : detail && (
              <div className="payment-panel">
                <div className="payment-summary">
                  <span className="mini-label">AMOUNT</span>
                  <strong>{formatMoney(detail)}</strong>
                  <span className="mini-label">DUE DATE</span>
                  <b>{detail.due_date || "Not set"}</b>
                  <span className="mini-label">PAYMENT REFERENCE</span>
                  <b>Recorded only after the transfer is made outside this app</b>
                </div>
                {!allowed && <div className="info-banner warning" role="status">Your role can view this invoice but cannot {needsReference ? "record a payment" : "release it for payment"}.</div>}
                <Field label={needsReference ? "Payment reference (required)" : "Release reason (required)"} hint={needsReference ? "Bank/UTR reference for the completed transfer" : "Why is this invoice ready for payment?"}>
                  <Input value={needsReference ? reference : reason} onChange={(_, data) => needsReference ? setReference(data.value) : setReason(data.value)} placeholder={needsReference ? "e.g. UTR-123456" : "e.g. Matches PO and approval policy"} />
                </Field>
                {needsReference && (
                  <Field label="Reason (required)" hint="Stored with the audit record">
                    <Input value={reason} onChange={(_, data) => setReason(data.value)} placeholder="e.g. Bank transfer confirmed by finance" />
                  </Field>
                )}
                <div className="decision-actions">
                  <Button appearance="primary" disabled={!canAct} onClick={() => void act()}>
                    {busy ? <Spinner size="tiny" /> : detail.status === "APPROVED" ? "Mark ready for payment" : "Record payment"}
                  </Button>
                </div>
              </div>
            )}
        </Card>
      )}
    </>
  );
}

function CompletedInvoices({ invoices, loading }: { invoices: Invoice[]; loading: boolean }) {
  return (
    <Card className="panel-card table-card">
      <div className="table-caption"><div><h3>Completed</h3><p>Payments recorded against approved invoices</p></div><Badge appearance="tint" color="success">{invoices.length} paid</Badge></div>
      {loading && !invoices.length
        ? <div className="loading-area"><Spinner /></div>
        : invoices.length
          ? <InvoiceTable invoices={invoices} />
          : <EmptyState title="No completed payments" body="Invoices appear here after a payment is recorded." />}
    </Card>
  );
}

function SupplierDirectory({ suppliers, loading, onRefresh, notify }: { suppliers: Supplier[]; loading: boolean; onRefresh: () => void; notify: (message: string, intent?: "success" | "error") => void }) {
  const [name, setName] = useState("");
  const [gstin, setGstin] = useState("");
  const [email, setEmail] = useState("");
  const [saving, setSaving] = useState(false);
  async function create(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      await request("/suppliers", { method: "POST", body: JSON.stringify({ name, gstin: gstin || null, email: email || null }) });
      setName("");
      setGstin("");
      setEmail("");
      notify("Supplier added");
      onRefresh();
    } catch (err) {
      notify((err as Error).message, "error");
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="stack">
      <Card className="panel-card">
        <div className="panel-heading"><div><h3>Supplier directory</h3><p>Suppliers are scoped to this organization</p></div><Badge appearance="tint" color="informative">{suppliers.length} suppliers</Badge></div>
        {loading && !suppliers.length
          ? <div className="loading-area"><Spinner /></div>
          : suppliers.length
            ? <div className="directory-list">
              {suppliers.map((supplier) => (
                <div className="directory-row" key={supplier.id}>
                  <span className="supplier-logo">{supplier.name.slice(0, 1).toUpperCase()}</span>
                  <div><b>{supplier.name}</b><small>{supplier.gstin || "GSTIN not recorded"} · {supplier.email || "No AP email"}</small></div>
                  <Badge appearance="tint" color={supplier.active ? "success" : "subtle"}>{supplier.active ? "Active" : "Inactive"}</Badge>
                </div>
              ))}
            </div>
            : <EmptyState title="No suppliers yet" body="Add the first supplier below; extraction matches invoices against this directory." />}
      </Card>
      <Card className="panel-card">
        <h3>Add a supplier</h3>
        <p className="panel-copy">GSTIN is validated for format only, never as proof of tax registration.</p>
        <form className="inline-form" onSubmit={create}>
          <Field label="Supplier name" required><Input value={name} onChange={(_, data) => setName(data.value)} required /></Field>
          <Field label="GSTIN (format only)"><Input maxLength={15} value={gstin} onChange={(_, data) => setGstin(data.value.toUpperCase())} /></Field>
          <Field label="AP email"><Input type="email" value={email} onChange={(_, data) => setEmail(data.value)} /></Field>
          <Button appearance="primary" type="submit" disabled={saving}>{saving ? <Spinner size="tiny" /> : "Add supplier"}</Button>
        </form>
      </Card>
    </div>
  );
}

function PurchaseOrders({ rows, loading }: { rows: PurchaseOrder[]; loading: boolean }) {
  return (
    <Card className="panel-card table-card">
      <div className="table-caption">
        <div><h3>Purchase orders</h3><p>Remaining value is checked against invoice totals during validation</p></div>
        <Badge appearance="tint" color="informative">{rows.length} POs</Badge>
      </div>
      {loading && !rows.length
        ? <div className="loading-area"><Spinner /></div>
        : rows.length
          ? (
            <div className="table-scroll">
              <table className="data-table">
                <thead><tr><th>PO number</th><th>Supplier</th><th>Currency</th><th>Total</th><th>Remaining</th><th>Status</th></tr></thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td><b>{row.number}</b><small>{row.id.slice(0, 8)}</small></td>
                      <td>{row.supplier_id.slice(0, 8)}</td>
                      <td>{row.currency}</td>
                      <td className="amount-cell">{row.currency} {Number(row.total_amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
                      <td className="amount-cell">{row.currency} {Number(row.remaining_amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
                      <td><Badge appearance="tint" color={row.status === "open" ? "success" : "subtle"}>{row.status}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
          : <EmptyState title="No purchase orders" body="Purchase orders come from your finance system. Invoices that reference them are matched during validation." />}
    </Card>
  );
}

function summarizeDetails(value: Record<string, unknown> | null | undefined) {
  if (!value || !Object.keys(value).length) return "—";
  const text = JSON.stringify(value);
  return text.length > 140 ? `${text.slice(0, 140)}…` : text;
}

function AuditLog({ rows, loading }: { rows: AuditEvent[]; loading: boolean }) {
  return (
    <Card className="panel-card table-card">
      <div className="table-caption"><div><h3>Audit trail</h3><p>Append-only record of uploads, corrections, reviews, approvals and payments</p></div><Badge appearance="tint" color="informative">{rows.length} events</Badge></div>
      {loading && !rows.length
        ? <div className="loading-area"><Spinner /></div>
        : rows.length
          ? (
            <div className="table-scroll">
              <table className="data-table">
                <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Entity</th><th>Reason / details</th></tr></thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td className="nowrap">{new Date(row.created_at).toLocaleString()}</td>
                      <td>{row.actor_id ? <code className="mono">{row.actor_id.slice(0, 8)}</code> : <Badge appearance="tint" color="subtle">System worker</Badge>}</td>
                      <td><Badge appearance="tint" color="informative">{row.action}</Badge></td>
                      <td>{row.entity_type} · <code className="mono">{row.entity_id.slice(0, 8)}</code></td>
                      <td className="audit-details">{row.reason || summarizeDetails(row.after)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
          : <EmptyState title="No audit events yet" body="Consequential decisions and changes will be recorded here." />}
    </Card>
  );
}

function SettingsPage({ role }: { role: string }) {
  return (
    <div className="settings-grid">
      <Card className="panel-card">
        <h3>Identity &amp; access</h3>
        <p>Current role: <Badge appearance="tint" color="informative">{role.replaceAll("_", " ")}</Badge></p>
        <p>Local demo authentication is enabled. Production sign-in should use Microsoft Entra ID / External ID with organization-level tenant isolation.</p>
      </Card>
      <Card className="panel-card">
        <h3>Processing policy</h3>
        <p>OCR and extraction are decision support. Human approval is required; payment initiation is not available in this app.</p>
        <p>GSTIN validation checks format only, not tax compliance.</p>
      </Card>
      <Card className="panel-card">
        <h3>Document retention</h3>
        <p>Original files remain immutable in storage. Local mode stores files under the ignored <code>data/</code> folder.</p>
        <p>Set organization-specific retention, malware scanning, encryption, key rotation and backup policy before production use.</p>
      </Card>
      <Card className="panel-card">
        <h3>External AI</h3>
        <p>No external model provider is configured. Unknown values remain blank for human review, and invoice text is treated as untrusted input.</p>
      </Card>
    </div>
  );
}
