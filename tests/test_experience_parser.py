import json
import unittest
from unittest.mock import patch

from app.services import parser


WRAPPED_EXPERIENCE = """Sample Candidate
EXPERIENCE
Software Engineer
Wohaj · QSTP
Oct 2026 – Dec 2026
Gained hands-on experience in software development and strengthened
problem-solving skills in a professional engineering environment.
• Implemented new features to enhance application functionality.
• Resolved software bugs, improving
application stability.
• Optimized UI layouts for mobile devices.
Nov 2026 – Nov 2026
IT Support
LIC · Lusail
Provided on-site IT support during Formula 1 and MotoGP Qatar events, assisting with
technical operations and event technology support.
• Supported IT operations during F1 and MotoGP events.
• Assisted in resolving on-site technical issues.
• Helped maintain reliable event technology infrastructure.
CERTIFICATIONS
Critical Thinking
Deloitte WorldClass
"""


class ExperienceParserTest(unittest.TestCase):
    def test_split_dates_and_wrapped_bullets(self):
        entries = parser.parse_raw_experience(WRAPPED_EXPERIENCE)

        self.assertEqual([entry['position'] for entry in entries], ['Software Engineer', 'IT Support'])
        self.assertEqual([entry['company'] for entry in entries], ['Wohaj', 'LIC'])
        self.assertEqual([entry['location'] for entry in entries], ['QSTP', 'Lusail'])
        self.assertEqual(entries[0]['start_date'], 'Oct 2026')
        self.assertEqual(entries[1]['end_date'], 'Nov 2026')
        self.assertTrue(entries[0]['description'].endswith('problem-solving skills in a professional engineering environment.'))
        self.assertEqual(entries[0]['achievements'][1], 'Resolved software bugs, improving application stability.')
        self.assertEqual([len(entry['achievements']) for entry in entries], [3, 3])

    def test_employer_first_and_inline_current_date(self):
        entries = parser.parse_raw_experience('''EMPLOYMENT HISTORY
Acme Club
Software Engineer | Jan 2022 – Present
1. Maintained the reporting platform.
Experience in a second line for the same bullet.
EDUCATION
Example University
''')
        self.assertEqual(len(entries), 1)
        self.assertEqual(entries[0]['company'], 'Acme Club')
        self.assertEqual(entries[0]['position'], 'Software Engineer')
        self.assertTrue(entries[0]['is_current'])
        self.assertEqual(entries[0]['achievements'], [
            'Maintained the reporting platform. Experience in a second line for the same bullet.',
        ])

    def test_stream_repairs_titles_from_description_fragments(self):
        provider = {'name': 'test provider', 'models': ['test/model']}
        model_data = {'experience': [
            {'position': 'problem-solving skills in a professional engineering environment.',
             'start_date': 'Oct 2026', 'end_date': 'Dec 2026'},
            {'position': 'event technology support.', 'start_date': 'Nov 2026', 'end_date': 'Nov 2026'},
        ]}
        with patch.object(parser, 'get_available_ai_providers', return_value=[provider]), \
                patch.object(parser, 'stream_provider_chat', return_value=iter([json.dumps(model_data)])):
            events = list(parser.stream_parse_resume_with_llm(WRAPPED_EXPERIENCE))

        expected = ['Software Engineer', 'IT Support']
        streamed = [event['item']['position'] for event in events
                    if event['event'] == 'section_item' and event['section'] == 'experience']
        self.assertEqual(streamed, expected)
        self.assertEqual([item['position'] for item in events[-1]['data']['experience']], expected)

    def test_no_work_history(self):
        self.assertEqual(parser.parse_raw_experience('EDUCATION\nExample University'), [])


if __name__ == '__main__':
    unittest.main()
