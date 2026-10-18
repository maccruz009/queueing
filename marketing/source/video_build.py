"""Builds video.html (all images embedded) for the MMG Queue marketing video."""
import base64, json, os

ROOT = r'\\wsl.localhost\Ubuntu\home\mmgsys\projects\mwc_queueing'
SHOTS = os.path.join(ROOT, 'marketing', 'shots')
HERE = os.path.dirname(os.path.abspath(__file__))

def data(path):
    return 'data:image/png;base64,' + base64.b64encode(open(path, 'rb').read()).decode()

# preset: A = card right, B = card left, C = rises from below, D = flies in from far away
# pulse: [x, y] in screenshot pixels to highlight, or None
# chips: [icon (Material Symbols name), text] or [icon, label, number] for a counting badge
SCENES = [
    dict(file='01-kiosk-welcome.png', preset='A', tag='Self-service kiosk', title='Skip the line. Tap the kiosk.', sub='Your queue number in seconds',
         pulse=[1260, 611], chips=[['touch_app', 'Tap to start'], ['bolt', 'Under a minute'], ['checklist', '3 simple steps']]),
    dict(file='02-kiosk-type.png', preset='B', tag='Priority lane', title='Seniors & PWD? Priority lane.', sub='One tap to choose, no forms to fill',
         pulse=[960, 468], chips=[['elderly', 'Senior Citizen'], ['accessible', 'PWD'], ['verified', 'Served first, fairly']]),
    dict(file='03-kiosk-department.png', preset='C', tag='Pick a department', title='Pick where you\u2019re going.', sub='See how many are waiting, live',
         pulse=None, chips=[['apartment', '8 departments'], ['groups', 'Live waiting count']]),
    dict(file='04-kiosk-ticket.png', preset='A', tag='Your ticket', title='Your number. Printed.', sub='Know exactly how many are ahead of you',
         pulse=[1262, 355], chips=[['confirmation_number', 'R-024'], ['format_list_numbered', '3 ahead of you'], ['print', 'Printed instantly']]),
    dict(file='05-board.png', preset='D', tag='TV display board', title='Now calling: you.', sub='Number and window on screen, announced aloud',
         pulse=[360, 430], chips=[['campaign', 'Called aloud'], ['tv', 'Next in line on screen'], ['smart_display', 'Ads between calls']]),
    dict(file='06-staff.png', preset='B', tag='Staff console', title='One tap. Next patient.', sub='Fair order: a priority patient after every 2 regular',
         pulse=[644, 532], chips=[['touch_app', 'Call \u00b7 Recall \u00b7 Skip'], ['swap_horiz', 'Transfer departments'], ['timer', 'Serving timer']]),
    dict(file='07-dashboard.png', preset='C', tag='Live dashboard', title='Every queue. One screen.', sub='Waiting, served and open windows, live',
         pulse=None, chips=[['confirmation_number', 'Tickets today', 58], ['hourglass_top', 'Waiting now', 13], ['task_alt', 'Served', 45]]),
    dict(file='08-reports.png', preset='A', tag='Reports', title='Waiting times you can measure.', sub='Daily history by department and by staff',
         pulse=[945, 370], chips=[['trending_down', 'Avg wait \u221224%'], ['calendar_month', 'Daily history'], ['download', 'Export to CSV']]),
    dict(file='09-displays.png', preset='D', tag='Displays', title='Every TV, under control.', sub='Reload, identify and remote in from the admin',
         pulse=[618, 578], chips=[['restart_alt', 'Remote reload'], ['wifi', 'Live status'], ['desktop_windows', 'Remote control']]),
    dict(file='10-kiosks.png', preset='B', tag='Kiosks', title='Ready before the doors open.', sub='Auto wake each morning, alerts when offline',
         pulse=[418, 688], chips=[['alarm', 'Auto wake 7:00 AM'], ['notifications_active', 'Offline alerts'], ['print', 'Printer status']]),
]

for s in SCENES:
    s['src'] = data(os.path.join(SHOTS, s.pop('file')))
logo = data(os.path.join(ROOT, 'frontend', 'public', 'logo.png'))

html = open(os.path.join(HERE, 'video_template.html'), encoding='utf-8').read()
html = html.replace('__SCENES__', json.dumps(SCENES)).replace('__LOGO__', json.dumps(logo)).replace('__MUSIC__', open(os.path.join(HERE, 'music.js'), encoding='utf-8').read())
open(os.path.join(HERE, 'video.html'), 'w', encoding='utf-8', newline='').write(html)
print('video.html', round(len(html) / 1e6, 1), 'MB')
