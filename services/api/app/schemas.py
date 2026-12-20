from datetime import date
from decimal import Decimal
from typing import Annotated
from pydantic import BaseModel, ConfigDict, Field, StrictStr


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: Annotated[StrictStr, Field(min_length=3, max_length=254)]
    password: Annotated[StrictStr, Field(min_length=1, max_length=256)]
    organization_id: str | None = None


class SupplierCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Annotated[StrictStr, Field(min_length=1, max_length=200)]
    gstin: Annotated[StrictStr | None, Field(max_length=15)] = None
    email: Annotated[StrictStr | None, Field(max_length=254)] = None


class InvoiceCorrection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    invoice_number: Annotated[StrictStr | None, Field(max_length=100)] = None
    supplier_name: Annotated[StrictStr | None, Field(max_length=200)] = None
    invoice_date: date | None = None
    due_date: date | None = None
    subtotal: Decimal | None = None
    tax_amount: Decimal | None = None
    total_amount: Decimal | None = None
    currency: Annotated[StrictStr | None, Field(min_length=3, max_length=3)] = None
    gstin: Annotated[StrictStr | None, Field(max_length=15)] = None
    purchase_order_number: Annotated[StrictStr | None, Field(max_length=80)] = None


class ReasonRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: Annotated[StrictStr, Field(min_length=3, max_length=1000)]


class ReviewRequest(ReasonRequest):
    decision: Annotated[StrictStr, Field(pattern="^(submit_for_approval|request_changes|reject)$")]


class PaymentRecordRequest(ReasonRequest):
    model_config = ConfigDict(extra="forbid")
    payment_reference: Annotated[StrictStr, Field(min_length=2, max_length=200)]
