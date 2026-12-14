from contextlib import redirect_stderr
import io
import json
import os
import unittest
from unittest.mock import patch

import httpx

from app.main import app
from scripts import compare_visual_clip
from scripts.visual_benchmark import gemini

KEY = 'fake-benchmark-secret'
NOTES = {'summary': 'Frames change from red to blue.',
         'observations': [{'frames': [1, 2], 'detail': 'The first two frames are red.'}]}


class GeminiBenchmarkTest(unittest.TestCase):
    def request(self, outcome=None, status=200):
        if outcome is None:
            outcome = {'modelVersion': gemini.MODEL, 'candidates': [{
                'finishReason': 'STOP',
                'content': {'parts': [{'thought': True, 'text': 'internal'}, {'text': json.dumps(NOTES)}]},
            }]}
        sent = []
        real_client = httpx.Client

        def respond(request):
            sent.append(request)
            return httpx.Response(status, json=outcome)

        def client(**kwargs):
            self.assertFalse(kwargs['follow_redirects'])
            self.assertFalse(kwargs['trust_env'])
            return real_client(transport=httpx.MockTransport(respond), **kwargs)

        return sent, client

    def run_benchmark(self, client):
        with patch.object(gemini, 'red_blue_clip', return_value=b'synthetic video'), \
                patch.object(gemini, 'contact_sheet', return_value=b'test jpeg') as sheet, \
                patch.object(gemini.httpx, 'Client', side_effect=client):
            result = gemini.describe_red_blue_case(KEY)
            sheet.assert_called_once_with(b'synthetic video')
            return result

    def test_one_fixed_host_request_with_generated_image_and_no_tools(self):
        sent, client = self.request()
        result = self.run_benchmark(client)
        self.assertEqual(result['description'], NOTES)
        self.assertTrue(result['requiresReview'])
        request, = sent
        self.assertEqual(str(request.url), gemini.URL)
        self.assertEqual(request.headers['x-goog-api-key'], KEY)
        data = json.loads(request.content)
        self.assertNotIn(KEY, str(data))
        self.assertNotIn('tools', data)
        self.assertEqual(data['contents'][0]['parts'][1]['inlineData'], {
            'mimeType': 'image/jpeg', 'data': 'dGVzdCBqcGVn',
        })

    def test_quota_auth_and_upstream_errors_do_not_retry_or_leak_payloads(self):
        for status, text in ((403, 'rejected'), (429, 'quota'), (503, 'HTTP 503')):
            sent, client = self.request(outcome={'error': KEY}, status=status)
            with self.assertRaisesRegex(gemini.BenchmarkError, text) as failure:
                self.run_benchmark(client)
            self.assertNotIn(KEY, str(failure.exception))
            self.assertEqual(len(sent), 1)

    def test_rejects_incomplete_or_out_of_contract_response(self):
        for reason, payload in (('MAX_TOKENS', NOTES), ('STOP', {**NOTES, 'alert': True}),
                                ('STOP', {**NOTES, 'observations': [{'frames': [9], 'detail': 'bad'}]})):
            sent, client = self.request(outcome={'candidates': [{
                'finishReason': reason, 'content': {'parts': [{'text': json.dumps(payload)}]},
            }]})
            with self.assertRaisesRegex(gemini.BenchmarkError, 'valid frame description'):
                self.run_benchmark(client)
            self.assertEqual(len(sent), 1)

    def test_missing_key_and_user_selected_file_never_call_gemini(self):
        for args, message in ((['--synthetic', '--gemini'], gemini.KEY_ENV),
                              (['student.mp4', '--gemini'], 'never a video file')):
            stderr = io.StringIO()
            with patch('sys.argv', ['compare_visual_clip', *args]), patch.dict(os.environ, {gemini.KEY_ENV: ''}), \
                    patch.object(compare_visual_clip, 'describe_red_blue_case') as call, redirect_stderr(stderr):
                with self.assertRaises(SystemExit) as exit:
                    compare_visual_clip.main()
            self.assertEqual(exit.exception.code, 2)
            self.assertIn(message, stderr.getvalue())
            call.assert_not_called()

    def test_application_does_not_mount_a_gemini_route(self):
        self.assertTrue(all('gemini' not in path for path in app.openapi()['paths']))
