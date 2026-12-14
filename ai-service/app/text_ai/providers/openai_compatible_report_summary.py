from __future__ import annotations

import httpx
from pydantic import ValidationError

from app.text_ai.settings import PrivateLlmSettings
from app.text_ai.schemas.report_summary import (
    ClassLearningAdvice,
    FeedbackSummaryContent,
    FeedbackSummaryRequest,
    FeedbackSummaryResponse,
    ReportAudience,
    ReportSection,
)
from app.text_ai.report_summary_contracts import InvalidSummaryResponse, SummaryProviderUnavailable
from app.text_ai.prompts.report_summary import SUMMARY_SCHEMA, build_summary_messages
from app.text_ai.providers.openai_compatible_client import OpenAIChatClient
from app.text_ai.providers.openai_compatible_runtime import runtime_options


def _class_learning(request: FeedbackSummaryRequest) -> bool:
    return request.audience == ReportAudience.CLASS and request.section == ReportSection.LEARNING


class OpenAICompatibleSummaryGenerator:
    """Generate Qwen drafts through a supported OpenAI-compatible runtime."""

    def __init__(
        self,
        settings: PrivateLlmSettings,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._settings = settings
        self._client = OpenAIChatClient(
            settings.base_url,
            settings.api_key,
            settings.timeout_seconds,
            transport,
        )

    def summarize(self, request: FeedbackSummaryRequest) -> FeedbackSummaryResponse:
        class_learning = _class_learning(request)
        if class_learning and len(request.feedback) == 1:
            # A note is not a student count. Preserve the teacher's note in Source records
            # rather than publishing a model's paraphrase of sparse evidence.
            return FeedbackSummaryResponse(
                summary="Only one source record was supplied for this section. It does not establish a class-wide pattern or how many students were affected.",
                strengths="Not enough recorded evidence to identify a class-wide strength.",
                nextSteps="Review the source record before deciding whether to follow up with an individual student or the class.",
                provider="RECORDS",
            )
        try:
            content = self._client.complete(self._payload(request))
        except httpx.HTTPError as exc:
            raise SummaryProviderUnavailable("Qwen inference is temporarily unavailable.") from exc
        except ValueError as exc:
            raise InvalidSummaryResponse("Qwen returned an unreadable response.") from exc
        try:
            if class_learning:
                advice = ClassLearningAdvice.model_validate_json(content)
                # Keep the adapter response contract. Spring composes the facts from its saved snapshot.
                validated = FeedbackSummaryContent(
                    summary="See the class report records.",
                    strengths="Not applicable.",
                    nextSteps=advice.nextSteps,
                )
            else:
                validated = FeedbackSummaryContent.model_validate_json(content)
        except ValidationError as exc:
            raise InvalidSummaryResponse("Qwen returned an invalid summary structure.") from exc

        return FeedbackSummaryResponse(
            **validated.model_dump(),
            provider=f"QWEN:{self._settings.model}",
        )

    def close(self) -> None:
        self._client.close()

    def _payload(self, request: FeedbackSummaryRequest) -> dict[str, object]:
        class_learning = _class_learning(request)
        payload: dict[str, object] = {
            "model": self._settings.model,
            "messages": build_summary_messages(request),
            "temperature": 0.7 if request.section == ReportSection.LEARNING and not class_learning else 0.2,
            "top_p": 0.8,
            "max_tokens": 300 if class_learning else 700,
            "stream": False,
            "response_format": {
                "type": "json_schema",
                "json_schema": {
                    "name": "class_learning_advice" if class_learning else "feedback_summary",
                    "strict": True,
                    "schema": ClassLearningAdvice.model_json_schema() if class_learning else SUMMARY_SCHEMA,
                },
            },
        }
        payload.update(runtime_options(self._settings.runtime))
        return payload
