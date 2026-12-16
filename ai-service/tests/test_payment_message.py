import json
import unittest

import httpx
from pydantic import ValidationError

from app.text_ai.settings import LlmRuntime, PrivateLlmSettings
from app.text_ai.schemas.payment_message import PaymentMessageRequest, PaymentMessageTone
from app.text_ai.providers.openai_compatible_payment_message import OpenAICompatiblePaymentMessageGenerator
from app.text_ai.payment_message_contracts import InvalidPaymentMessage, PaymentMessageProviderUnavailable


class OpenAICompatiblePaymentMessageGeneratorTest(unittest.TestCase):
    def setUp(self) -> None:
        self.payload: dict[str, object] | None = None

    def test_returns_reviewable_message_without_student_identity(self) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            self.payload = json.loads(request.content)
            return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps({
                "closing": "OFFER_HELP"
            })}}]})

        generator = self._generator(httpx.MockTransport(handler))
        result = generator.generate(self._request())
        generator.close()

        self.assertEqual(PaymentMessageTone.ENCOURAGE, result.tone)
        self.assertTrue(result.provider.startswith("QWEN:"))
        assert self.payload is not None
        self.assertFalse(self.payload["chat_template_kwargs"]["enable_thinking"])
        prompt = json.dumps(self.payload["messages"])
        self.assertIn("Includes a lesson package record: yes", prompt)
        self.assertNotIn("NZD 500.00", prompt)
        self.assertNotIn("COMPSCI 335", prompt)
        self.assertNotIn("studentName", prompt)
        self.assertIn("10 purchased, 6 attended, 0 chargeable absences recorded, and 4 remaining", result.message)
        self.assertIn("Amount due: NZD 500.00. Due date: 2026-10-20.", result.message)

    def test_chargeable_absence_is_not_given_as_the_cause_of_the_invoice(self) -> None:
        generator = self._generator(httpx.MockTransport(lambda _: httpx.Response(
            200, json={"choices": [{"message": {"content": '{"closing":"REVIEW_RECORD"}'}}]}
        )))
        request = PaymentMessageRequest(
            purchasedSessions=10, attendedSessions=7, chargeableAbsences=1, remainingSessions=2,
            balance="NZD 50.00", dueDate="2026-12-20", tone=PaymentMessageTone.NOTICE,
        )
        result = generator.generate(request)
        generator.close()
        self.assertEqual(
            ["Invoice reminder.",
             "Lesson package: 10 purchased, 7 attended, 1 chargeable absence recorded, and 2 remaining.",
             "Amount due: NZD 50.00. Due date: 2026-12-20.",
             "Please review the details above and contact the office if any record needs correcting."],
            result.message.split("\n\n"),
        )

    def test_both_closings_give_distinct_tones_without_changing_invoice_facts(self) -> None:
        for closing in ("REVIEW_RECORD", "OFFER_HELP"):
            with self.subTest(closing=closing):
                generator = self._generator(httpx.MockTransport(lambda _: httpx.Response(
                    200, json={"choices": [{"message": {"content": json.dumps({"closing": closing})}}]}
                )))
                self.addCleanup(generator.close)
                request = self._request()
                encouraging = generator.generate(request).message.split("\n\n")
                notice = generator.generate(request.model_copy(update={"tone": PaymentMessageTone.NOTICE})).message.split("\n\n")
                self.assertEqual(encouraging[:-1], notice[:-1])
                self.assertNotEqual(encouraging[-1], notice[-1])

    def test_rejects_free_text_even_if_the_closing_choice_is_valid(self) -> None:
        generator = self._generator(httpx.MockTransport(lambda _: httpx.Response(
            200, json={"choices": [{"message": {"content":
                '{"closing":"REVIEW_RECORD","message":"Your attendance caused a fee."}'}}]}
        )))
        with self.assertRaises(InvalidPaymentMessage):
            generator.generate(self._request())
        generator.close()

    def test_rejects_invalid_provider_output(self) -> None:
        generator = self._generator(httpx.MockTransport(
            lambda _: httpx.Response(200, json={"choices": [{"message": {"content": "{}"}}]})
        ))
        request = self._request()
        with self.assertRaises(InvalidPaymentMessage):
            generator.generate(request)
        generator.close()

    def test_maps_provider_failure(self) -> None:
        generator = self._generator(httpx.MockTransport(
            lambda _: httpx.Response(503, json={"detail": "loading"})
        ))
        request = self._request()
        with self.assertRaises(PaymentMessageProviderUnavailable):
            generator.generate(request)
        generator.close()

    def test_requires_complete_session_context_and_forbids_extra_fields(self) -> None:
        with self.assertRaises(ValidationError):
            PaymentMessageRequest(
                purchasedSessions=10,
                balance="NZD 500.00",
                dueDate="2026-10-20",
                tone=PaymentMessageTone.NOTICE,
            )
        with self.assertRaises(ValidationError):
            PaymentMessageRequest.model_validate({
                "balance": "NZD 500.00",
                "dueDate": "2026-10-20",
                "tone": "NOTICE",
                "studentName": "Must stay outside the AI boundary",
            })

    @staticmethod
    def _request() -> PaymentMessageRequest:
        return PaymentMessageRequest(
            courseLabel="COMPSCI 335 · 2026 Teaching Year",
            purchaseDescription="Lesson package",
            purchasedSessions=10,
            attendedSessions=6,
            chargeableAbsences=0,
            remainingSessions=4,
            balance="NZD 500.00",
            dueDate="2026-10-20",
            tone=PaymentMessageTone.ENCOURAGE,
        )

    @staticmethod
    def _generator(transport: httpx.BaseTransport) -> OpenAICompatiblePaymentMessageGenerator:
        return OpenAICompatiblePaymentMessageGenerator(
            PrivateLlmSettings(
                runtime=LlmRuntime.VLLM,
                base_url="http://qwen.test",
                api_key="test-key",
                model="Qwen/Qwen3-30B-A3B",
                timeout_seconds=5,
            ),
            transport,
        )


if __name__ == "__main__":
    unittest.main()
