import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  DocumentPreview, HowToUseModal, InvoiceProcessingGuide, prettyStatus, StatusBadge, WorkflowStepper,
} from "./components";

describe("workflow presentation", () => {
  it("marks the current stage and explains a duplicate hold", () => {
    render(<WorkflowStepper status="DUPLICATE_SUSPECTED" />);
    expect(screen.getByRole("list", { name: /Workflow progress/ })).toBeInTheDocument();
    expect(screen.getByText(/possible duplicate evidence/i)).toBeInTheDocument();
    expect(screen.getByText("Review").closest("li")).toHaveAttribute("aria-current", "step");
  });

  it("renders human-readable status labels", () => {
    render(<StatusBadge status="READY_FOR_PAYMENT" />);
    expect(screen.getByText("Ready for payment")).toBeInTheDocument();
    expect(prettyStatus("NEEDS_REVIEW")).toBe("Needs review");
  });
});

describe("document review preview", () => {
  it("provides zoom, page, and download controls for a PDF", () => {
    render(<DocumentPreview url="/api/v1/invoices/123/document" contentType="application/pdf" filename="invoice.pdf" />);
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous page" })).toBeDisabled();
    expect(screen.getByRole("link", { name: "Download" })).toHaveAttribute("download", "invoice.pdf");
  });
});

describe("invoice processing guide", () => {
  it("displays all 6 invoice processing steps and navigates on action click", () => {
    const onNavigate = vi.fn();
    render(<InvoiceProcessingGuide onNavigate={onNavigate} />);
    expect(screen.getByText("How to process an invoice")).toBeInTheDocument();
    expect(screen.getByText("Upload an invoice")).toBeInTheDocument();
    expect(screen.getByText("Record payment & audit")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Go to Invoices/i }));
    expect(onNavigate).toHaveBeenCalledWith("Invoices");

    fireEvent.click(screen.getByRole("button", { name: /Hide steps/i }));
    expect(screen.queryByText("Upload an invoice")).not.toBeInTheDocument();
  });

  it("renders the quick-reference modal when open and closes on navigation", () => {
    const onClose = vi.fn();
    const onNavigate = vi.fn();
    render(<HowToUseModal open onClose={onClose} onNavigate={onNavigate} />);
    expect(screen.getByRole("dialog", { name: "How to use Northstar" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Open Review queue/i }));
    expect(onNavigate).toHaveBeenCalledWith("Review queue");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
