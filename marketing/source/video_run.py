"""video_run.py frames  -> preview PNGs in scratchpad/frames
   video_run.py record  -> marketing/mmg-queue-video.mp4"""
import base64, json, os, subprocess, sys, time, urllib.request, shutil, pathlib

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, 'pylib'))
import websocket  # noqa: E402

CHROME = r'C:\Program Files\Google\Chrome\Application\chrome.exe'
OUT = r'\\wsl.localhost\Ubuntu\home\mmgsys\projects\mwc_queueing\marketing\mmg-queue-video.mp4'
PORT = 9411
mode = sys.argv[1]
times = [float(x) for x in sys.argv[2:]] or [3, 6.5, 13, 30, 45, 62, 72]

prof = os.path.join(HERE, 'chrome-vid')
proc = subprocess.Popen([CHROME, '--headless=new', f'--remote-debugging-port={PORT}', '--hide-scrollbars',
                         f'--user-data-dir={prof}', '--window-size=1920,1080', 'about:blank'])
try:
    for _ in range(50):
        try:
            tabs = json.load(urllib.request.urlopen(f'http://127.0.0.1:{PORT}/json')); break
        except Exception:
            time.sleep(0.2)
    ws = websocket.create_connection(next(t for t in tabs if t['type'] == 'page')['webSocketDebuggerUrl'], suppress_origin=True)
    n = [0]

    def send(method, **params):
        n[0] += 1; my = n[0]; ws.send(json.dumps({'id': my, 'method': method, 'params': params}))
        while True:
            m = json.loads(ws.recv())
            if m.get('id') == my:
                if 'error' in m: raise RuntimeError(m['error'])
                return m.get('result', {})

    def js(e):
        r = send('Runtime.evaluate', expression=e, returnByValue=True, awaitPromise=True)
        if 'exceptionDetails' in r: raise RuntimeError(r['exceptionDetails'])
        return r['result'].get('value')

    send('Emulation.setDeviceMetricsOverride', width=1920, height=1080, deviceScaleFactor=1, mobile=False)
    send('Page.enable')
    send('Page.navigate', url=pathlib.Path(os.path.join(HERE, 'video.html')).as_uri())
    time.sleep(3)
    print('ready', js('ready()'))

    if mode == 'frames':
        os.makedirs(os.path.join(HERE, 'frames'), exist_ok=True)
        for t in times:
            js(f'drawAt({t})'); time.sleep(0.2)
            png = base64.b64decode(send('Page.captureScreenshot', format='png')['data'])
            open(os.path.join(HERE, 'frames', f't{t:05.1f}.png'), 'wb').write(png)
            print('frame', t)
    else:
        print('recorded', js('encodeMp4()'))
        size = js('window.__vid.length'); parts = []
        for i in range(0, size, 4_000_000):
            parts.append(js(f'window.__vid.slice({i}, {i + 4_000_000})'))
        open(OUT, 'wb').write(base64.b64decode(''.join(parts)))
        print('saved', OUT, os.path.getsize(OUT))
        size = js('window.__wav.length'); parts = []
        for i in range(0, size, 4_000_000):
            parts.append(js(f'window.__wav.slice({i}, {i + 4_000_000})'))
        wav = OUT.replace('-video.mp4', '-music.wav')
        open(wav, 'wb').write(base64.b64decode(''.join(parts)))
        print('saved', wav, os.path.getsize(wav))
    ws.close()
finally:
    proc.kill(); time.sleep(1)
    shutil.rmtree(prof, ignore_errors=True)
