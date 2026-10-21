"""narration.py samples        -> ../audio/samples/<voice>.mp3 (4 voices reading the first two lines)
   narration.py lines <voice>  -> ../audio/line-<id>.mp3 + ../audio/timings.json
Only the script text is sent to Microsoft's online speech service."""
import asyncio, json, os, shutil, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, 'pylib'))
AUDIO = os.path.join(HERE, '..', 'audio')
VOICES = ['en-US-AvaMultilingualNeural', 'en-US-AndrewMultilingualNeural', 'en-PH-RosaNeural', 'en-PH-JamesNeural']
RATE = '+10%'  # Rosa reads slowly by default (~140 wpm at -4%); this fits the 95 s cap


def word(ev):
    s = ev['offset'] / 1e7
    return {'text': ev['text'], 'start': round(s, 3), 'end': round(s + ev['duration'] / 1e7, 3)}


async def synth(text, voice, mp3):
    import edge_tts
    words, audio = [], bytearray()
    async for ev in edge_tts.Communicate(text, voice, rate=RATE, boundary='WordBoundary').stream():
        if ev['type'] == 'audio':
            audio += ev['data']
        elif ev['type'] == 'WordBoundary':
            words.append(word(ev))
    if not audio or not words:
        raise RuntimeError(f'{voice}: empty result')
    with open(mp3, 'wb') as f:
        f.write(audio)
    return words


def render_all(lines, voice, out, synth=synth):
    """All lines or nothing: rendered into a temp folder, moved into `out` only when every line worked."""
    tmp = tempfile.mkdtemp(prefix='medq-voice-')
    try:
        timings = []
        for l in lines:
            f = f"line-{l['id']}.mp3"
            words = asyncio.run(synth(l['text'], voice, os.path.join(tmp, f)))
            timings.append({'id': l['id'], 'file': f, 'duration': round(words[-1]['end'] + 0.25, 3), 'words': words})
        with open(os.path.join(tmp, 'timings.json'), 'w', encoding='utf-8') as f:
            json.dump(timings, f, indent=1)
        for f in os.listdir(tmp):
            shutil.move(os.path.join(tmp, f), os.path.join(out, f))
        return timings
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    lines = json.load(open(os.path.join(HERE, 'lines.json'), encoding='utf-8'))
    if sys.argv[1] == 'samples':
        d = os.path.join(AUDIO, 'samples')
        os.makedirs(d, exist_ok=True)
        for v in VOICES:
            asyncio.run(synth(lines[0]['text'] + ' ' + lines[1]['text'], v, os.path.join(d, f'{v}.mp3')))
            print('sample', v)
    else:
        os.makedirs(AUDIO, exist_ok=True)
        t = render_all(lines, sys.argv[2], AUDIO)
        print('lines', len(t), 'total voice', round(sum(x['duration'] for x in t), 1), 's')
