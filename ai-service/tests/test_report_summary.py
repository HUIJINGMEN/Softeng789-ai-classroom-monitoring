import json
import unittest
from datetime import date

import httpx
from pydantic import ValidationError

from app.text_ai.settings import LlmRuntime, PrivateLlmSettings
from app.text_ai.schemas.report_summary import FeedbackSummaryRequest, ReportAudience, ReportSection
from app.text_ai.providers.openai_compatible_report_summary import OpenAICompatibleSummaryGenerator
from app.text_ai.report_summary_contracts import InvalidSummaryResponse, SummaryProviderUnavailable


class OpenAICompatibleSummaryGeneratorTest(unittest.TestCase):
    def setUp(self) -> None:
        self.captured_payload: dict[str, object] | None = None

    def test_factual_sections_use_lower_sampling_temperature_than_learning(self) -> None:
        generator = self._generator(httpx.MockTransport(lambda _: self._valid_response()))
        try:
            request = self._request()
            self.assertEqual(0.7, generator._payload(request)["temperature"])
            request.section = ReportSection.ABSENCES
            self.assertEqual(0.2, generator._payload(request)["temperature"])
        finally:
            generator.close()

    def test_single_class_record_is_not_rewritten_as_a_population_claim(self) -> None:
        def model_must_not_run(_):
            self.fail("A single class source record must not be sent to the model.")

        generator = self._generator(httpx.MockTransport(model_must_not_run))
        self.addCleanup(generator.close)
        result = generator.summarize(self._request().model_copy(update={
            "audience": ReportAudience.CLASS,
            "section": ReportSection.LEARNING,
            "feedback": ["One student needed a reminder to bring a ruler."],
        }))
        self.assertEqual("RECORDS", result.provider)
        self.assertIn("Only one source record was supplied", result.summary)
        self.assertIn("does not establish a class-wide pattern or how many students were affected", result.summary)

    def test_returns_validated_structured_summary(self) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            self.captured_payload = json.loads(request.content)
            return httpx.Response(
                200,
                json={
                    "choices": [
                        {
                            "message": {
                                "content": json.dumps(
                                    {
                                        "summary": "The evidence shows steady progress.",
                                        "strengths": "The student contributed a clear explanation.",
                                        "nextSteps": "Document testing evidence more precisely.",
                                    }
                                )
                            }
                        }
                    ]
                },
            )

        generator = self._generator(httpx.MockTransport(handler))
        result = generator.summarize(self._request())

        self.assertEqual("The evidence shows steady progress.", result.summary)
        self.assertEqual("QWEN:Qwen/Qwen3-30B-A3B", result.provider)
        self.assertIsNotNone(self.captured_payload)
        assert self.captured_payload is not None
        self.assertFalse(self.captured_payload["chat_template_kwargs"]["enable_thinking"])
        self.assertEqual(0.8, self.captured_payload["top_p"])
        self.assertEqual(20, self.captured_payload["top_k"])
        self.assertEqual("json_schema", self.captured_payload["response_format"]["type"])
        messages = self.captured_payload["messages"]
        self.assertNotIn("Test Student", json.dumps(messages))
        generator.close()

    def test_multiple_class_notes_only_allow_next_steps(self) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            self.captured_payload = json.loads(request.content)
            return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(model_output)}}]})

        model_output = {"nextSteps": "Consider a brief materials reminder before the next activity."}
        generator = self._generator(httpx.MockTransport(handler))
        self.addCleanup(generator.close)
        request = self._request().model_copy(update={
            "audience": ReportAudience.CLASS,
            "feedback": ["One student needed a reminder to bring a ruler.", "The class finished the drawing task."],
        })
        result = generator.summarize(request)
        self.assertEqual(result.nextSteps, model_output["nextSteps"])
        self.assertEqual(result.summary, "See the class report records.")
        self.assertEqual(result.strengths, "Not applicable.")
        schema = self.captured_payload["response_format"]["json_schema"]["schema"]
        self.assertEqual(set(schema["properties"]), {"nextSteps"})
        self.assertFalse(schema["additionalProperties"])

        model_output["summary"] = "Some students needed reminders."
        with self.assertRaises(InvalidSummaryResponse):
            generator.summarize(request)

    def test_lm_studio_payload_omits_vllm_specific_parameters(self) -> None:
        payload = self._capture_valid_payload(LlmRuntime.LM_STUDIO)

        self.assertNotIn("top_k", payload)
        self.assertNotIn("min_p", payload)
        self.assertNotIn("chat_template_kwargs", payload)
        self.assertFalse(payload["stream"])

    def test_ollama_payload_disables_reasoning_without_vllm_parameters(self) -> None:
        payload = self._capture_valid_payload(LlmRuntime.OLLAMA)

        self.assertEqual("none", payload["reasoning_effort"])
        self.assertNotIn("top_k", payload)
        self.assertNotIn("min_p", payload)
        self.assertNotIn("chat_template_kwargs", payload)

    def _capture_valid_payload(self, runtime: LlmRuntime) -> dict[str, object]:
        def handler(request: httpx.Request) -> httpx.Response:
            self.captured_payload = json.loads(request.content)
            return self._valid_response()

        generator = self._generator(
            httpx.MockTransport(handler),
            runtime=runtime,
        )
        try:
            generator.summarize(self._request())
        finally:
            generator.close()

        if self.captured_payload is None:
            self.fail("The provider did not send a request payload.")
        return self.captured_payload

    def test_rejects_markdown_or_incomplete_model_output(self) -> None:
        def handler(_: httpx.Request) -> httpx.Response:
            return httpx.Response(
                200,
                json={"choices": [{"message": {"content": "```json\n{}\n```"}}]},
            )

        generator = self._generator(httpx.MockTransport(handler))
        request = self._request()
        with self.assertRaises(InvalidSummaryResponse):
            generator.summarize(request)
        generator.close()

    def test_maps_inference_http_errors_to_provider_unavailable(self) -> None:
        def handler(_: httpx.Request) -> httpx.Response:
            return httpx.Response(503, json={"detail": "model is loading"})

        generator = self._generator(httpx.MockTransport(handler))
        request = self._request()
        with self.assertRaises(SummaryProviderUnavailable):
            generator.summarize(request)
        generator.close()

    def test_rejects_unreadable_provider_envelope(self) -> None:
        def handler(_: httpx.Request) -> httpx.Response:
            return httpx.Response(200, json={"choices": []})

        generator = self._generator(httpx.MockTransport(handler))
        request = self._request()
        with self.assertRaises(InvalidSummaryResponse):
            generator.summarize(request)
        generator.close()

    def test_request_rejects_blank_evidence_and_unknown_fields(self) -> None:
        date_from = date(2026, 7, 1)
        date_to = date(2026, 9, 30)
        with self.assertRaises(ValidationError):
            FeedbackSummaryRequest(
                classLabel="COMPSCI 335",
                dateFrom=date_from,
                dateTo=date_to,
                feedback=["   "],
            )
        with self.assertRaises(ValidationError):
            FeedbackSummaryRequest.model_validate(
                {
                    "classLabel": "COMPSCI 335",
                    "dateFrom": "2026-07-01",
                    "dateTo": "2026-09-30",
                    "feedback": ["Clear contribution."],
                    "studentName": "Must not cross the AI boundary",
                }
            )
        with self.assertRaises(ValidationError):
            FeedbackSummaryRequest(
                classLabel="COMPSCI 335",
                dateFrom=date_from,
                dateTo=date_to,
                feedback=["a" * 4000] * 13,
            )

    @staticmethod
    def _request() -> FeedbackSummaryRequest:
        return FeedbackSummaryRequest(
            classLabel="COMPSCI 335 · 2026 Teaching Year",
            dateFrom=date(2026, 7, 1),
            dateTo=date(2026, 9, 30),
            feedback=["Contributed a clear explanation during the group exercise."],
        )

    @staticmethod
    def _generator(
        transport: httpx.BaseTransport,
        runtime: LlmRuntime = LlmRuntime.VLLM,
    ) -> OpenAICompatibleSummaryGenerator:
        settings = PrivateLlmSettings(
            runtime=runtime,
            base_url="http://qwen.test",
            api_key="test-key",
            model="Qwen/Qwen3-30B-A3B",
            timeout_seconds=5,
        )
        return OpenAICompatibleSummaryGenerator(settings, transport)

    @staticmethod
    def _valid_response() -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "summary": "The evidence shows steady progress.",
                                    "strengths": "The student contributed a clear explanation.",
                                    "nextSteps": "Document testing evidence more precisely.",
                                }
                            )
                        }
                    }
                ]
            },
        )


if __name__ == "__main__":
    unittest.main()
