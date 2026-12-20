from app.extraction import ConservativeTextExtractor


def test_conservative_extractor_uses_labelled_fields_and_keeps_unknowns_null():
    fields = ConservativeTextExtractor().extract(
        "Invoice Number: AC-2026/18\n"
        "Supplier: Cedar Logistics\n"
        "Invoice Date: 19/12/2026\n"
        "Subtotal: INR 1,000.00\n"
        "Tax: INR 180.00\n"
        "Grand Total: INR 1,180.00\n"
        "GSTIN: 27FGHIJ5678K1Z2\n"
        "PO Number: PO-993\n"
    )
    assert fields.invoice_number == "AC-2026/18"
    assert fields.supplier_name == "Cedar Logistics"
    assert fields.invoice_date == "2026-12-19"
    assert fields.subtotal == "1000.00"
    assert fields.tax_amount == "180.00"
    assert fields.total_amount == "1180.00"
    assert fields.purchase_order_number == "PO-993"
    assert fields.due_date is None


def test_extractor_reads_common_labelled_amount_variants():
    fields = ConservativeTextExtractor().extract(
        "Subtotal before Tax 2,808.59\n"
        "Total Tax 505.55\n"
        "Total Invoice Amount 3,314.14\n"
        "GST No.: 06AAACA5313P1ZP\n"
    )
    assert fields.subtotal == "2808.59"
    assert fields.tax_amount == "505.55"
    assert fields.total_amount == "3314.14"
    assert fields.gstin == "06AAACA5313P1ZP"


def test_extractor_does_not_infer_arbitrary_unlabelled_values():
    fields = ConservativeTextExtractor().extract("A random supplier text\n$999.99\nTotal: $999.99")
    assert fields.supplier_name is None
    assert fields.total_amount is None
