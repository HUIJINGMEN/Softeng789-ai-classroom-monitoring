from functools import lru_cache

from app.text_ai.settings import text_model_settings
from app.text_ai.providers.openai_compatible_report_summary import OpenAICompatibleSummaryGenerator
from app.text_ai.providers.openai_compatible_payment_message import OpenAICompatiblePaymentMessageGenerator
from app.text_ai.providers.openai_compatible_admin_assistant import OpenAICompatibleAssistantPlanner
from app.text_ai.report_summary_contracts import FeedbackSummaryGenerator
from app.text_ai.payment_message_contracts import PaymentMessageGenerator


@lru_cache
def get_feedback_summary_generator() -> FeedbackSummaryGenerator:
    """Application wiring point for the privately hosted report-summary model."""
    return OpenAICompatibleSummaryGenerator(text_model_settings)


@lru_cache
def get_payment_message_generator() -> PaymentMessageGenerator:
    return OpenAICompatiblePaymentMessageGenerator(text_model_settings)


@lru_cache
def get_admin_assistant_planner() -> OpenAICompatibleAssistantPlanner:
    return OpenAICompatibleAssistantPlanner(text_model_settings)


def close_admin_assistant_planner() -> None:
    if get_admin_assistant_planner.cache_info().currsize == 0:
        return
    get_admin_assistant_planner().close()
    get_admin_assistant_planner.cache_clear()


def close_feedback_summary_generator() -> None:
    """Close the cached inference client without creating one during shutdown."""
    if get_feedback_summary_generator.cache_info().currsize == 0:
        return
    get_feedback_summary_generator().close()
    get_feedback_summary_generator.cache_clear()


def close_payment_message_generator() -> None:
    if get_payment_message_generator.cache_info().currsize == 0:
        return
    get_payment_message_generator().close()
    get_payment_message_generator.cache_clear()
