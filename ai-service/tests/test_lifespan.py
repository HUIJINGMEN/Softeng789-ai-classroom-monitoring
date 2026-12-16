import unittest
from unittest.mock import patch

from app.main import app, lifespan


class LifespanTests(unittest.IsolatedAsyncioTestCase):
    @patch('app.main.close_admin_assistant_planner')
    @patch('app.main.close_feedback_summary_generator')
    @patch('app.main.close_payment_message_generator')
    async def test_lifespan_closes_all_cached_clients_when_application_exits_with_an_error(
            self, close_payment, close_feedback, close_assistant):
        with self.assertRaisesRegex(RuntimeError, 'application stopped'):
            async with lifespan(app):
                raise RuntimeError('application stopped')

        close_assistant.assert_called_once_with()
        close_feedback.assert_called_once_with()
        close_payment.assert_called_once_with()
