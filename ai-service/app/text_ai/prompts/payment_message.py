from typing import Final

from app.text_ai.schemas.payment_message import PaymentMessageRequest, PaymentMessageStyle

SYSTEM_PROMPT: Final = """Select one approved closing for a respectful invoice note. The application
renders the invoice facts separately. Choose REVIEW_RECORD when the recipient should be invited to
check the displayed records, or OFFER_HELP for a general offer of help. Return only the JSON choice.
Do not write prose, reproduce financial facts, or make claims about the recipient."""

MESSAGE_SCHEMA: Final = PaymentMessageStyle.model_json_schema()


def build_payment_messages(request: PaymentMessageRequest) -> list[dict[str, str]]:
    user_prompt = (
        f"Tone: {request.tone.value}\n"
        f"Includes a lesson package record: {'yes' if request.purchasedSessions is not None else 'no'}\n"
        "Select the closing that best matches this note.\n/no_think"
    )
    return [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": user_prompt}]
