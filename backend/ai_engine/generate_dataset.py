"""
Generates a labeled training dataset for the Intent / Sentiment / Priority
models.

Real customer WhatsApp conversations are private and can't be scraped for
this project, so this generator builds a large, realistic synthetic corpus
using:
  - Sentence templates per intent (grounded in the SRD's example messages)
  - The keyword dictionary from Section 12 (FR-07) injected into templates
  - Randomized urgency / sentiment modifiers
  - A rule-based ground-truth priority score (Section 8, FR-03) used as the
    training label for the priority model, with small random noise added so
    the model has to *generalize* rather than memorize the rule.

Output: backend/data/training_data.csv
Columns: text, intent, category, sentiment, urgency, response_required,
         follow_up, priority_score, priority_band
"""

import random
import csv
import os
import sys

sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from ai_engine.keywords import (
    CRITICAL_KEYWORDS, CRITICAL_SEMANTIC_PHRASES, VERY_IMPORTANT_KEYWORDS,
    SALES_KEYWORDS, FOLLOWUP_KEYWORDS, INTENT_TAXONOMY, PRIORITY_BANDS,
)

random.seed(42)

# ---------------------------------------------------------------------------
# Templates per intent label. {kw} is replaced with a relevant keyword.
# ---------------------------------------------------------------------------
TEMPLATES = {
    "new_enquiry": [
        "Hi, I saw your page online, can you tell me more about your products?",
        "Hello, is your business still active? I'm {kw} in your services.",
        "Good morning, I wanted to know more about what you offer.",
    ],
    "product_enquiry": [
        "Do you have this product in blue color?",
        "What are the specifications of this item?",
        "Can you send me more photos of the product?",
    ],
    "price_enquiry": [
        "What is the {kw} of this item?",
        "How much does the premium package cost?",
        "Can you tell me the {kw} for 10 units?",
    ],
    "quotation_request": [
        "Can you please send the {kw} for this order?",
        "I need a {kw} for 50 pieces by tomorrow.",
        "Please share the {kw} for the annual contract.",
    ],
    "purchase_request": [
        "I want to {kw} this product right now.",
        "Please confirm, I would like to {kw} 2 units.",
        "I am ready to {kw}, please share payment details.",
    ],
    "bulk_order": [
        "We need a {kw} of 500 units for our store.",
        "Do you offer pricing for {kw}?",
        "Can you handle a {kw} of 1000 pieces this month?",
    ],
    "discount_request": [
        "Can I get a {kw} on this order?",
        "Is there any {kw} available for regular customers?",
        "Please offer some {kw} since I'm ordering in bulk.",
    ],
    "demo_request": [
        "Can we schedule a {kw} of your product?",
        "I would like to see a {kw} before purchasing.",
        "Please arrange a {kw} call this week.",
    ],
    "availability_request": [
        "Is this item currently in stock, checking {kw}?",
        "Do you have {kw} for size medium?",
        "Please confirm {kw} before I place the order.",
    ],
    "technical_issue": [
        "The app keeps crashing every time I open it.",
        "I'm facing a technical problem with the website checkout.",
        "The product isn't working as expected, please help.",
    ],
    "product_issue": [
        "The product I received is damaged.",
        "This item stopped working after two days.",
        "I received the wrong product in my order.",
    ],
    "service_issue": [
        "The service I received yesterday was very poor.",
        "Your technician did not complete the installation properly.",
        "The service appointment was not handled well.",
    ],
    "login_issue": [
        "I can't log in to my account, it shows an error.",
        "My password reset link isn't working.",
        "I'm locked out of my account since morning.",
    ],
    "account_issue": [
        "There is a problem with my account details.",
        "My account shows incorrect information.",
        "I need help updating my account settings.",
    ],
    "delivery_issue": [
        "My order hasn't arrived yet, it was supposed to reach yesterday.",
        "The delivery is delayed and nobody informed me.",
        "I placed an order yesterday. I haven't received it.",
    ],
    "order_issue": [
        "My order number 4521 seems to be stuck in processing.",
        "There is an issue with the items in my order.",
        "My order was cancelled without any notice.",
    ],
    "payment_failed": [
        "My {kw}, but the amount was deducted from my account.",
        "I tried to pay but it shows {kw} on my end.",
        "Payment did not go through, {kw} error shown.",
    ],
    "payment_pending": [
        "My payment is showing as pending for 2 days now.",
        "I paid but the status still says pending.",
        "Why is my transaction still pending?",
    ],
    "money_deducted": [
        "Sir, I paid ₹5,000 but my order is still not confirmed.",
        "The amount was deducted from my bank but the order shows unpaid.",
        "Money was deducted twice for the same order, please check urgently.",
        "I already paid for this but there's no confirmation of my order.",
    ],
    "refund_request": [
        "I would like to request a {kw} for my cancelled order.",
        "Please process my {kw} as soon as possible.",
        "I need a {kw} since the product was defective.",
    ],
    "invoice_request": [
        "Can you please send me the invoice for my last order?",
        "I need the GST invoice for accounting purposes.",
        "Please share the invoice copy for order 4521.",
    ],
    "transaction_issue": [
        "There is a mismatch in my transaction history.",
        "I see a duplicate transaction on my statement.",
        "My transaction failed but I was charged twice.",
    ],
    "customer_complaint": [
        "I am very unhappy with the service I received.",
        "This is a {kw}, I expected much better from you.",
        "I want to file a {kw} about my recent experience.",
    ],
    "angry_customer": [
        "This is absolutely unacceptable, I am extremely frustrated.",
        "I am furious, nobody has helped me for days.",
        "I am extremely angry about how this was handled.",
    ],
    "escalation": [
        "Please {kw} this to your senior team immediately.",
        "I want to {kw} this issue, it's been ignored too long.",
        "This needs to be {kw}d, I'm not satisfied with the response.",
    ],
    "poor_service": [
        "The {kw} I got today was really disappointing.",
        "I experienced {kw} from your support team.",
        "This is the second time I've faced {kw} from you.",
    ],
    "delayed_service": [
        "The {kw} has been going on for over a week now.",
        "I've experienced {kw} again with my request.",
        "This {kw} is really affecting my business.",
    ],
    "manager_request": [
        "Can I speak to the {kw} please, this is important.",
        "Please connect me with a {kw} right away.",
        "I want to talk to your {kw} about this issue.",
    ],
    "followup_required": [
        "I sent a message two days ago, {kw} please.",
        "Just checking in, {kw} on my request?",
        "{kw}, I haven't heard back from anyone.",
    ],
    "waiting_for_response": [
        "I am still {kw} for a reply from your team.",
        "Been {kw} for a response since morning.",
        "I'm {kw}, could you please respond?",
    ],
    "status_request": [
        "What is the current status of my request?",
        "Can you update me on where things stand?",
        "Please let me know the status of my order.",
    ],
    "reminder": [
        "Just a gentle reminder about my pending request.",
        "This is a reminder regarding my earlier message.",
        "Following up as a reminder on my order.",
    ],
    "no_response_received": [
        "I have contacted you three times and nobody is responding.",
        "You haven't replied to any of my messages.",
        "Nobody from your team has responded to me yet.",
    ],
    "general_enquiry": [
        "What are your working hours?",
        "Where is your office located?",
        "Do you deliver to my area?",
    ],
    "feedback": [
        "I wanted to share some feedback about my recent purchase.",
        "Here's some feedback on the service I received.",
        "I have a suggestion to improve your product.",
    ],
    "appreciation": [
        "Thank you very much. Your service was excellent.",
        "Really appreciate your quick help, thank you!",
        "Great experience overall, thanks for the support.",
    ],
    "spam": [
        "Congratulations! You have won a free prize, click here.",
        "Earn money fast from home, limited offer, click now.",
        "Get a free loan approved instantly, reply YES.",
    ],
    "promotional_message": [
        "Check out our new collection launching this weekend!",
        "Flat 50% off on all items today only.",
        "Exclusive festive sale starts tomorrow, don't miss out.",
    ],
    "no_action_required": [
        "Okay, noted, thanks.",
        "Alright, got it.",
        "Sure, sounds good.",
    ],
}

KEYWORD_INTENT_MAP = {
    "price_enquiry": ["price", "quote"],
    "quotation_request": ["quotation", "quote"],
    "purchase_request": ["buy", "purchase"],
    "bulk_order": ["bulk order"],
    "discount_request": ["discount"],
    "demo_request": ["demo"],
    "availability_request": ["availability"],
    "new_enquiry": ["interested"],
    "payment_failed": ["payment failed"],
    "money_deducted": ["money deducted"],
    "refund_request": ["refund"],
    "escalation": ["escalate"],
    "poor_service": ["poor service"] if False else ["service"],
    "delayed_service": ["delayed service"] if False else ["service"],
    "manager_request": ["manager"],
    "followup_required": ["follow up", "any update", "please update"],
    "waiting_for_response": ["waiting", "still waiting"],
    "customer_complaint": ["complaint"],
}

URGENCY_PREFIXES_HIGH = [
    "URGENT - ", "Emergency! ", "This is critical, ", "I need this ASAP. ",
    "Please respond immediately, ", "I need this right now - ",
]
URGENCY_SUFFIXES_LOW = [
    " Whenever you get a chance is fine.",
    " No rush at all.",
    " Take your time.",
]

NEGATIVE_INTENSIFIERS = ["extremely", "very", "really", "seriously"]

INTENTS_HIGH_URGENCY_DEFAULT = {
    "payment_failed", "money_deducted", "escalation", "angry_customer",
    "account_issue", "login_issue", "no_response_received",
}
INTENTS_NEGATIVE_SENTIMENT_DEFAULT = {
    "technical_issue", "product_issue", "service_issue", "login_issue",
    "delivery_issue", "order_issue", "payment_failed", "payment_pending",
    "money_deducted", "customer_complaint", "angry_customer", "escalation",
    "poor_service", "delayed_service", "no_response_received",
}
INTENTS_POSITIVE_SENTIMENT_DEFAULT = {"appreciation"}
INTENTS_FOLLOWUP = {
    "followup_required", "waiting_for_response", "status_request",
    "reminder", "no_response_received",
}
INTENTS_NO_RESPONSE_NEEDED = {"appreciation", "no_action_required", "spam"}


def contains_any(text, keywords):
    t = text.lower()
    return any(k in t for k in keywords)


def compute_priority_score(text, intent, category, sentiment, urgency, follow_up, repeated=False):
    """Rule-based ground-truth score per Section 8 (FR-03)."""
    score = 20
    t = text.lower()

    if contains_any(t, CRITICAL_KEYWORDS):
        score += 45
    if contains_any(t, CRITICAL_SEMANTIC_PHRASES):
        score += 38
    if contains_any(t, VERY_IMPORTANT_KEYWORDS):
        score += 20
    if contains_any(t, FOLLOWUP_KEYWORDS):
        score += 10

    if category == "finance":
        score += 25
    elif category == "complaint":
        score += 22
    elif category == "support":
        score += 10
    elif category == "sales":
        score += 8
    elif category == "followup":
        score += 12

    if sentiment == "very_negative":
        score += 20
    elif sentiment == "negative":
        score += 10
    elif sentiment == "positive":
        score -= 8

    if urgency == "high":
        score += 15
    elif urgency == "low":
        score -= 10

    if follow_up:
        score += 8
    if repeated:
        score += 12

    score += random.randint(-6, 6)  # noise -> model must generalize
    return max(0, min(100, score))


def band_for_score(score):
    for key, lo, hi, emoji, label in PRIORITY_BANDS:
        if lo <= score <= hi:
            return key, label
    return "low", "Low"


def build_dataset(samples_per_intent=45):
    rows = []
    for intent, category in INTENT_TAXONOMY.items():
        templates = TEMPLATES.get(intent, ["General message about {intent}.".format(intent=intent)])
        kw_pool = KEYWORD_INTENT_MAP.get(intent, [])
        for _ in range(samples_per_intent):
            template = random.choice(templates)
            kw = random.choice(kw_pool) if kw_pool and "{kw}" in template else ""
            text = template.format(kw=kw) if "{kw}" in template else template

            # sentiment
            if intent in INTENTS_POSITIVE_SENTIMENT_DEFAULT:
                sentiment = "positive"
            elif intent in INTENTS_NEGATIVE_SENTIMENT_DEFAULT:
                sentiment = random.choice(["negative", "negative", "very_negative"])
                if sentiment == "very_negative":
                    text = f"{random.choice(NEGATIVE_INTENSIFIERS)} {text}"
            else:
                sentiment = random.choice(["neutral", "neutral", "positive"])

            # urgency
            if intent in INTENTS_HIGH_URGENCY_DEFAULT:
                urgency = "high"
                if random.random() < 0.5:
                    text = random.choice(URGENCY_PREFIXES_HIGH) + text
            else:
                urgency = random.choice(["low", "medium", "medium"])
                if urgency == "low" and random.random() < 0.4:
                    text = text + random.choice(URGENCY_SUFFIXES_LOW)

            follow_up = intent in INTENTS_FOLLOWUP
            response_required = intent not in INTENTS_NO_RESPONSE_NEEDED
            repeated = follow_up and random.random() < 0.4

            score = compute_priority_score(text, intent, category, sentiment, urgency, follow_up, repeated)
            band_key, band_label = band_for_score(score)

            rows.append({
                "text": text,
                "intent": intent,
                "category": category,
                "sentiment": sentiment,
                "urgency": urgency,
                "response_required": int(response_required),
                "follow_up": int(follow_up),
                "priority_score": score,
                "priority_band": band_key,
            })
    random.shuffle(rows)
    return rows


if __name__ == "__main__":
    out_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data")
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, "training_data.csv")

    rows = build_dataset(samples_per_intent=45)
    with open(out_path, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)

    print(f"Generated {len(rows)} samples -> {out_path}")
