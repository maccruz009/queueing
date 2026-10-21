import json, os, sys, tempfile, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import narration

class T(unittest.TestCase):
    def test_words_to_seconds(self):
        ev = {'type': 'WordBoundary', 'offset': 12_500_000, 'duration': 3_000_000, 'text': 'MEDQ'}
        self.assertEqual(narration.word(ev), {'text': 'MEDQ', 'start': 1.25, 'end': 1.55})

    def test_lines_match_spec_word_count(self):
        lines = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'lines.json'), encoding='utf-8'))
        self.assertEqual([l['id'] for l in lines], ['intro', 'kiosk', 'board', 'staff', 'insight', 'handsoff', 'results', 'outro'])
        self.assertEqual(sum(len(l['text'].split()) for l in lines), 224)

    def test_refuses_partial_output(self):
        out = tempfile.mkdtemp()
        open(os.path.join(out, 'keep.txt'), 'w').write('old')
        async def boom(*a): raise RuntimeError('network down')
        with self.assertRaises(RuntimeError):
            narration.render_all([{'id': 'a', 'text': 'x'}], 'voice', out, synth=boom)
        self.assertEqual(os.listdir(out), ['keep.txt'])   # old files untouched, nothing half-written

if __name__ == '__main__':
    unittest.main()
