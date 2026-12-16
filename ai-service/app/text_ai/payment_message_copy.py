"""Render invoice facts from the request, not from generated prose."""
from app.text_ai.schemas.payment_message import PaymentMessageRequest, PaymentMessageTone


def render_payment_message(request: PaymentMessageRequest, closing: str) -> str:
    sections = [f"Invoice for {request.courseLabel}." if request.courseLabel else "Invoice reminder."]
    if request.purchasedSessions is not None:
        absence_label = "chargeable absence" if request.chargeableAbsences == 1 else "chargeable absences"
        sections.append(
            f"Lesson package: {request.purchasedSessions} purchased, {request.attendedSessions} attended, "
            f"{request.chargeableAbsences} {absence_label} recorded, and {request.remainingSessions} remaining."
        )
    # The amount comes from the invoice, not from the lesson record.
    sections.append(f"Amount due: {request.balance}. Due date: {request.dueDate}.")
    if request.tone == PaymentMessageTone.ENCOURAGE:
        closing_text = ("We're happy to help if you'd like us to go through the record with you."
                        if closing == "REVIEW_RECORD"
                        else "Please let us know if you need a hand with this invoice.")
    else:
        closing_text = ("Please review the details above and contact the office if any record needs correcting."
                        if closing == "REVIEW_RECORD"
                        else "Please check the amount and due date above. Contact the office with any questions.")
    sections.append(closing_text)
    return "\n\n".join(sections)
