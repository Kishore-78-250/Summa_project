"""Provider-independent, conservative OCR/extraction adapters.

Local mode extracts searchable PDF text with pypdf and optionally runs Tesseract.
No external model is called by default; absent/ambiguous values stay null.
"""
import io
import re
from datetime import datetime
from decimal import Decimal, InvalidOperation
from typing import Protocol

from pydantic import BaseModel, ConfigDict, ValidationError


class InvoiceFields(BaseModel):
    model_config = ConfigDict(extra="forbid")
    invoice_number: str | None = None
    supplier_name: str | None = None
    invoice_date: str | None = None
    due_date: str | None = None
    subtotal: str | None = None
    tax_amount: str | None = None
    total_amount: str | None = None
    gstin: str | None = None
    currency: str | None = None
    purchase_order_number: str | None = None


class Extractor(Protocol):
    provider: str
    version: str

    def extract(self, text: str) -> InvoiceFields: ...


def ocr_document(filename: str, content_type: str, content: bytes) -> tuple[str, str]:
    if content_type == "application/pdf":
        from pypdf import PdfReader
        reader = PdfReader(io.BytesIO(content), strict=True)
        if len(reader.pages) > 50:
            raise ValueError("PDF exceeds the 50-page processing limit")
        text = "\n".join((page.extract_text() or "") for page in reader.pages)
        if text.strip():
            return text[:50000], "pypdf-text"
        raise ValueError("Scanned PDF requires an OCR provider; no text layer was detected")
    if content_type in ("image/png", "image/jpeg", "image/jpg"):
        try:
            from PIL import Image
            image = Image.open(io.BytesIO(content))
            if image.width > 10000 or image.height > 10000 or image.width * image.height > 40_000_000:
                raise ValueError("Image dimensions exceed processing limits")
            import pytesseract
            return pytesseract.image_to_string(image)[:50000], "tesseract-local"
        except ImportError as exc:
            raise ValueError("Tesseract OCR is not installed; document is queued for human review") from exc
    raise ValueError("Unsupported document type")


def _find(pattern: str, text: str) -> str | None:
    match = re.search(pattern, text, flags=re.IGNORECASE | re.MULTILINE)
    if not match:
        return None
    return match.group(1).strip(" \t:#-")


def _amount(raw: str | None) -> str | None:
    if not raw:
        return None
    normalized = raw.replace(",", "").replace("₹", "").replace("INR", "").strip()
    try:
        return str(Decimal(normalized).quantize(Decimal("0.01")))
    except InvalidOperation:
        return None


def _date(raw: str | None) -> str | None:
    if not raw:
        return None
    raw = raw.strip()
    for fmt in ("%d/%m/%Y", "%d-%m-%Y", "%Y-%m-%d", "%d %b %Y"):
        try:
            return datetime.strptime(raw, fmt).date().isoformat()
        except ValueError:
            continue
    return None


AMOUNT = r"(?:INR|₹|Rs\.?)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)"


class ConservativeTextExtractor:
    provider = "local-regex"
    version = "2"

    def extract(self, text: str) -> InvoiceFields:
        # Labelled values only; never infer a supplier or amount from arbitrary prose.
        values = {
            "invoice_number": _find(r"^\s*(?:invoice|inv)\.?\s*(?:no|number|#)\.?\s*[:#-]?\s*([A-Z0-9][A-Z0-9/_-]{1,39})\s*$", text),
            "supplier_name": _find(r"^\s*(?:supplier|vendor)\s*(?:name)?\s*[:#-]\s*(.{2,100})$", text),
            "invoice_date": _date(_find(r"^\s*invoice\s*date\s*[:#-]?\s*([0-9]{1,4}[/-][A-Za-z0-9/-]+|[0-9]{1,2}\s+[A-Za-z]{3}\s+[0-9]{4})\s*$", text)),
            "due_date": _date(_find(r"^\s*due\s*date\s*[:#-]?\s*([0-9]{1,4}[/-][A-Za-z0-9/-]+|[0-9]{1,2}\s+[A-Za-z]{3}\s+[0-9]{4})\s*$", text)),
            "subtotal": _amount(_find(r"^\s*sub\s*-?\s*total(?:\s+before\s+tax)?\s*[:#-]?\s*" + AMOUNT + r"\s*$", text)),
            "tax_amount": _amount(_find(r"^\s*(?:total\s*)?tax(?:\s*amount)?\s*[:#-]?\s*" + AMOUNT + r"\s*$", text)),
            "total_amount": _amount(_find(r"^\s*(?:grand\s*total|total\s*invoice\s*amount|invoice\s*total|total\s*amount|amount\s*(?:due|payable)|total)\s*(?:\(inr\)|\(₹\))?\s*[:#-]?\s*" + AMOUNT + r"\s*$", text)),
            "gstin": _find(r"^\s*(?:GSTIN|GST\s*(?:no|number)\.?)\s*[:#-]?\s*([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])", text),
            "purchase_order_number": _find(r"^\s*(?:purchase\s*order|PO)\s*(?:no|number|#)?\s*[:#-]\s*([A-Z0-9/_-]{2,40})\s*$", text),
            "currency": "INR" if "₹" in text or re.search(r"\bINR\b", text, re.I) else None,
        }
        try:
            return InvoiceFields.model_validate(values)
        except ValidationError:
            return InvoiceFields()


def extract_invoice(content: bytes, filename: str, content_type: str) -> tuple[dict, str]:
    text, ocr_provider = ocr_document(filename, content_type, content)
    fields = ConservativeTextExtractor().extract(text)
    result = fields.model_dump()
    result.update({
        "raw_ocr_text": text,
        "ocr_provider": ocr_provider,
        "extractor_provider": ConservativeTextExtractor.provider,
        "extractor_version": ConservativeTextExtractor.version,
        "field_confidence": {key: (0.72 if value is not None else 0.0) for key, value in fields.model_dump().items()},
    })
    return result, text
