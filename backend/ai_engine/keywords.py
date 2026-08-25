"""
Keyword / pattern dictionary — sourced directly from the SRD (Section 12, FR-07)
and intent taxonomy (Section 9, FR-04).

This is Layer 1 ("Rules") of the hybrid AI architecture described in Section 25.
It is used both to engineer features for the ML models and to generate the
synthetic training dataset in generate_dataset.py.
"""

CRITICAL_KEYWORDS = [
    "urgent", "emergency", "immediately", "asap", "right now", "critical",
    "payment failed", "money deducted", "account blocked", "service stopped",
    "fraud", "scam",
]

# Extended semantic variants of the CRITICAL list above. The SRD's FR-07
# explicitly requires the keyword engine to support "Synonyms" and "AI
# semantic matching", not just exact keyword matches — this list captures
# common real-world phrasings of the same critical financial-risk situations
# (e.g. "paid but order not confirmed" means the same thing as "money
# deducted" even though it doesn't share a literal keyword).
CRITICAL_SEMANTIC_PHRASES = [
    "paid but", "not confirmed", "amount deducted", "money was deducted",
    "still not confirmed", "already paid", "charged twice", "double charged",
    "no confirmation", "order not received", "account is blocked",
    "cannot access my account", "not able to login",
]

VERY_IMPORTANT_KEYWORDS = [
    "important", "priority", "complaint", "manager", "escalate", "refund",
    "payment", "deadline", "waiting", "not responding",
]

SALES_KEYWORDS = [
    "buy", "purchase", "price", "quotation", "quote", "discount",
    "bulk order", "availability", "demo", "interested",
]

FOLLOWUP_KEYWORDS = [
    "any update", "waiting", "follow up", "follow-up", "please update",
    "no response", "still waiting",
]

# Intent taxonomy (FR-04) -> flattened into a single label space used by the
# ML intent classifier. Each label maps back to a top-level "category" used
# by the priority / recommended-action engine.
INTENT_TAXONOMY = {
    # Sales
    "new_enquiry": "sales",
    "product_enquiry": "sales",
    "price_enquiry": "sales",
    "quotation_request": "sales",
    "purchase_request": "sales",
    "bulk_order": "sales",
    "discount_request": "sales",
    "demo_request": "sales",
    "availability_request": "sales",
    # Customer Support
    "technical_issue": "support",
    "product_issue": "support",
    "service_issue": "support",
    "login_issue": "support",
    "account_issue": "support",
    "delivery_issue": "support",
    "order_issue": "support",
    # Finance
    "payment_failed": "finance",
    "payment_pending": "finance",
    "money_deducted": "finance",
    "refund_request": "finance",
    "invoice_request": "finance",
    "transaction_issue": "finance",
    # Complaint
    "customer_complaint": "complaint",
    "angry_customer": "complaint",
    "escalation": "complaint",
    "poor_service": "complaint",
    "delayed_service": "complaint",
    "manager_request": "complaint",
    # Follow-up
    "followup_required": "followup",
    "waiting_for_response": "followup",
    "status_request": "followup",
    "reminder": "followup",
    "no_response_received": "followup",
    # Other
    "general_enquiry": "other",
    "feedback": "other",
    "appreciation": "other",
    "spam": "other",
    "promotional_message": "other",
    "no_action_required": "other",
}

CATEGORY_EMOJI = {
    "sales": "💰",
    "support": "🛠️",
    "finance": "💳",
    "complaint": "😡",
    "followup": "🔔",
    "other": "💬",
}

PRIORITY_BANDS = [
    ("critical", 90, 100, "🔴", "Critical"),
    ("very_important", 75, 89, "🟠", "Very Important"),
    ("important", 50, 74, "🟡", "Important"),
    ("normal", 25, 49, "🔵", "Normal"),
    ("low", 0, 24, "⚪", "Low"),
]

SENTIMENT_LABELS = ["positive", "neutral", "negative", "very_negative"]
SENTIMENT_EMOJI = {
    "positive": "😊",
    "neutral": "😐",
    "negative": "😞",
    "very_negative": "😡",
}

RECOMMENDED_ACTIONS = {
    "finance": "Contact customer immediately and verify the payment transaction.",
    "complaint": "Escalate to customer support manager.",
    "sales": "Send quotation and follow up with customer.",
    "support": "Assign to support team and investigate the reported issue.",
    "followup": "Send a status update to the customer without further delay.",
    "other": "No immediate action required. Monitor conversation.",
}
