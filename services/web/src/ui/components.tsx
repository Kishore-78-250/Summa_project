import { useState } from "react";
import { Badge, Button, Card } from "@fluentui/react-components";
import {
  ArrowRightRegular, ArrowUploadRegular, BookOpenRegular, CheckmarkCircleRegular,
  ChevronDownRegular, ChevronUpRegular, ClipboardTaskRegular, DismissRegular,
  DocumentRegular, PeopleRegular, ShieldTaskRegular, SparkleRegular,
} from "@fluentui/react-icons";

export type GuideTargetPage = "Overview" | "Invoices" | "Review queue" | "Approvals" | "Suppliers" | "Purchase orders" | "Audit log" | "Settings";

export interface ProcessingStep {
  step: number;
  title: string;
  description: string;
  stage: string;
  actionLabel?: string;
  targetPage?: GuideTargetPage;
  icon: React.ReactElement;
}

export const INVOICE_PROCESSING_STEPS: ProcessingStep[] = [
  {
    step: 1,
    title: "Add suppliers & POs",
    description: "Register vendor names, GSTINs, and AP emails in Suppliers so incoming invoices match automatically.",
    stage: "Setup",
    actionLabel: "Open Suppliers",
    targetPage: "Suppliers",
    icon: <PeopleRegular />,
  },
  {
    step: 2,
    title: "Upload an invoice",
    description: "Drag and drop or browse a PDF, PNG, or JPG invoice in Invoices. Each upload is queued safely.",
    stage: "Uploaded",
    actionLabel: "Go to Invoices",
    targetPage: "Invoices",
    icon: <ArrowUploadRegular />,
  },
  {
    step: 3,
    title: "AI extraction & rule checks",
    description: "The worker extracts fields with confidence scores, validates totals and GSTIN format, and flags duplicates.",
    stage: "Processing",
    icon: <SparkleRegular />,
  },
  {
    step: 4,
    title: "Resolve exceptions",
    description: "Inspect the original document alongside AI suggestions, correct any fields with a reason, and submit.",
    stage: "Review queue",
    actionLabel: "Open Review queue",
    targetPage: "Review queue",
    icon: <ClipboardTaskRegular />,
  },
  {
    step: 5,
    title: "Approve & release",
    description: "Authorized approvers approve or reject the invoice, then finance releases it for external payment.",
    stage: "Approvals",
    actionLabel: "Open Approvals",
    targetPage: "Approvals",
    icon: <CheckmarkCircleRegular />,
  },
  {
    step: 6,
    title: "Record payment & audit",
    description: "After transferring funds outside the app, record the bank/UTR reference. Every step is logged.",
    stage: "Paid & Audited",
    actionLabel: "View Audit log",
    targetPage: "Audit log",
    icon: <ShieldTaskRegular />,
  },
];

export const WORKFLOW_STAGES = [
  { key: "UPLOADED", label: "Uploaded" },
  { key: "PROCESSING", label: "Processing" },
  { key: "NEEDS_REVIEW", label: "Review" },
  { key: "PENDING_APPROVAL", label: "Approval" },
  { key: "APPROVED", label: "Approved" },
  { key: "READY_FOR_PAYMENT", label: "Payment" },
  { key: "PAID", label: "Paid" },
] as const;

const STATUS_STAGE: Record<string, string> = {
  DUPLICATE_SUSPECTED: "NEEDS_REVIEW",
  PROCESSING_FAILED: "PROCESSING",
};

const STATUS_COLOR: Record<string, "brand" | "danger" | "important" | "informative" | "severe" | "subtle" | "success" | "warning"> = {
  UPLOADED: "informative",
  PROCESSING: "informative",
  NEEDS_REVIEW: "warning",
  DUPLICATE_SUSPECTED: "severe",
  PENDING_APPROVAL: "important",
  APPROVED: "success",
  READY_FOR_PAYMENT: "brand",
  PAID: "success",
  REJECTED: "danger",
  PROCESSING_FAILED: "danger",
  CANCELLED: "subtle",
};

export function prettyStatus(status: string) {
  return status.replaceAll("_", " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
}

export function StatusBadge({ status }: { status: string }) {
  return <Badge appearance="tint" color={STATUS_COLOR[status] ?? "informative"}>{prettyStatus(status)}</Badge>;
}

export function RiskBadge({ level }: { level: string }) {
  const color = level === "high" ? "danger" : level === "medium" ? "warning" : level === "low" ? "success" : "subtle";
  return <Badge appearance="tint" color={color as "danger"}>{level === "unknown" ? "Not assessed" : `${level} risk`}</Badge>;
}

export function SeverityChip({ severity }: { severity: string }) {
  const color = severity === "error" ? "danger" : severity === "warning" ? "warning" : "informative";
  return <Badge appearance="tint" color={color as "danger"} size="small">{severity}</Badge>;
}

export function WorkflowStepper({ status }: { status: string }) {
  const rejected = status === "REJECTED";
  const cancelled = status === "CANCELLED";
  const resolved = STATUS_STAGE[status] ?? status;
  const current = rejected ? 2 : cancelled ? 0 : WORKFLOW_STAGES.findIndex((stage) => stage.key === resolved);
  return (
    <div className="workflow-stepper-wrap">
      <ol className="workflow-stepper" aria-label={`Workflow progress: ${prettyStatus(status)}`}>
        {WORKFLOW_STAGES.map((stage, index) => {
          const state = index < current ? "done" : index === current ? "current" : "upcoming";
          return (
            <li key={stage.key} className={`workflow-step ${state}`} aria-current={state === "current" ? "step" : undefined}>
              <span className="workflow-dot">{index < current ? "✓" : index + 1}</span>
              <span className="workflow-label">{stage.label}</span>
            </li>
          );
        })}
      </ol>
      {rejected && <div className="workflow-terminal danger">Rejected by a human decision. The record is retained for audit.</div>}
      {cancelled && <div className="workflow-terminal">Cancelled. The record is retained for audit.</div>}
      {status === "DUPLICATE_SUSPECTED" && <div className="workflow-terminal warning">Held in review: possible duplicate evidence needs a human decision.</div>}
      {status === "PROCESSING_FAILED" && <div className="workflow-terminal danger">Processing failed. Retry processing or continue with human review.</div>}
    </div>
  );
}

export function EmptyState({ title, body, action }: { title: string; body: string; action?: React.ReactNode }) {
  return (
    <div className="empty-state">
      <div className="empty-icon"><DocumentRegular /></div>
      <b>{title}</b>
      <p>{body}</p>
      {action}
    </div>
  );
}

export function DocumentPreview({ url, contentType, filename }: { url: string; contentType?: string; filename?: string }) {
  const [zoom, setZoom] = useState(100);
  const [page, setPage] = useState(1);
  if (!url) {
    return <EmptyState title="Document unavailable" body="The original document could not be loaded for this invoice." />;
  }
  const isPdf = contentType === "application/pdf";
  return (
    <div className="document-viewer">
      <div className="document-toolbar">
        {isPdf && (
          <div className="document-page-control">
            <Button size="small" appearance="subtle" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>‹</Button>
            <span>Page {page}</span>
            <Button size="small" appearance="subtle" aria-label="Next page" onClick={() => setPage((value) => value + 1)}>›</Button>
          </div>
        )}
        <div className="document-zoom-control">
          <Button size="small" appearance="subtle" aria-label="Zoom out" disabled={zoom <= 50} onClick={() => setZoom((value) => Math.max(50, value - 10))}>−</Button>
          <span>{zoom}%</span>
          <Button size="small" appearance="subtle" aria-label="Zoom in" disabled={zoom >= 180} onClick={() => setZoom((value) => Math.min(180, value + 10))}>+</Button>
          <a className="document-download" href={url} download={filename || "invoice-document"}>Download</a>
        </div>
      </div>
      {contentType?.startsWith("image/") ? (
        <div className="document-image-stage">
          <img className="document-image" style={{ width: `${zoom}%` }} src={url} alt={`Original invoice document${filename ? `: ${filename}` : ""}`} />
        </div>
      ) : (
        <iframe title="Invoice document preview" src={`${url}#page=${page}&zoom=${zoom}`} className="document-frame" style={{ height: `${260 + (zoom - 100) * 2}px` }} />
      )}
    </div>
  );
}

export function SectionLabel({ children, tone }: { children: React.ReactNode; tone?: "ai" | "rule" | "human" }) {
  return <span className={`mini-label ${tone ? `mini-label-${tone}` : ""}`}>{children}</span>;
}

export function InvoiceProcessingGuide({
  onNavigate,
  collapsible = true,
  defaultExpanded = true,
}: {
  onNavigate?: (page: GuideTargetPage) => void;
  collapsible?: boolean;
  defaultExpanded?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  return (
    <Card className="panel-card guide-card" aria-label="How to use this website for invoice processing">
      <div className="guide-header">
        <div className="guide-title-group">
          <div className="guide-icon"><BookOpenRegular /></div>
          <div>
            <div className="eyebrow">WORKFLOW GUIDE</div>
            <h3>How to process an invoice</h3>
            <p>Follow these 6 steps from document upload to audited payment record.</p>
          </div>
        </div>
        {collapsible && (
          <Button
            appearance="subtle"
            size="small"
            icon={expanded ? <ChevronUpRegular /> : <ChevronDownRegular />}
            iconPosition="after"
            onClick={() => setExpanded((value) => !value)}
            aria-expanded={expanded}
          >
            {expanded ? "Hide steps" : "Show steps"}
          </Button>
        )}
      </div>

      {expanded && (
        <ol className="guide-grid">
          {INVOICE_PROCESSING_STEPS.map((item) => (
            <li key={item.step} className="guide-step">
              <div className="guide-step-top">
                <span className="guide-step-num" aria-hidden="true">Step {item.step}</span>
                <Badge appearance="tint" color="informative" size="small">{item.stage}</Badge>
              </div>
              <div className="guide-step-head">
                <span className="guide-step-icon">{item.icon}</span>
                <h4>{item.title}</h4>
              </div>
              <p>{item.description}</p>
              {onNavigate && item.targetPage && item.actionLabel && (
                <button type="button" className="guide-step-link" onClick={() => onNavigate(item.targetPage!)}>
                  <span>{item.actionLabel}</span>
                  <ArrowRightRegular />
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

export function HowToUseModal({
  open,
  onClose,
  onNavigate,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (page: GuideTargetPage) => void;
}) {
  if (!open) return null;
  return (
    <div className="guide-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="guide-modal-title" onClick={onClose}>
      <div className="guide-modal" onClick={(event) => event.stopPropagation()}>
        <div className="guide-modal-head">
          <div>
            <div className="eyebrow">INVOICE PROCESSING GUIDE</div>
            <h2 id="guide-modal-title">How to use Northstar</h2>
            <p>End-to-end steps to upload, validate, approve, and record invoice payments.</p>
          </div>
          <Button appearance="subtle" icon={<DismissRegular />} aria-label="Close guide" onClick={onClose} />
        </div>
        <ol className="guide-grid guide-grid-modal">
          {INVOICE_PROCESSING_STEPS.map((item) => (
            <li key={item.step} className="guide-step">
              <div className="guide-step-top">
                <span className="guide-step-num" aria-hidden="true">Step {item.step}</span>
                <Badge appearance="tint" color="informative" size="small">{item.stage}</Badge>
              </div>
              <div className="guide-step-head">
                <span className="guide-step-icon">{item.icon}</span>
                <h4>{item.title}</h4>
              </div>
              <p>{item.description}</p>
              {item.targetPage && item.actionLabel && (
                <button
                  type="button"
                  className="guide-step-link"
                  onClick={() => {
                    onNavigate(item.targetPage!);
                    onClose();
                  }}
                >
                  <span>{item.actionLabel}</span>
                  <ArrowRightRegular />
                </button>
              )}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
