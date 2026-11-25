#!/usr/bin/env python3
"""Give every Android release a sortable file name and title, and its plain-language notes.

  FaceLedger-b017-v1.2.0-2026-11-25.apk     (b = build number, zero-padded so it sorts right)

Nothing is deleted: files are renamed in place. Safe to run again (only changes what differs).
Notes come from .github/release-notes.json (build number -> what changed for the shop).
"""
import datetime, json, os, re, subprocess, sys

REPO = os.environ['GITHUB_REPOSITORY']
HERE = os.path.dirname(os.path.abspath(__file__))
NOTES = {int(k): v for k, v in json.load(open(os.path.join(HERE, '..', 'release-notes.json'))).items()}
VERSION = json.load(open(os.path.join(HERE, '..', '..', 'offline', 'package.json')))['version']
INSTALL = 'Install: open this page on the phone, tap {name}, then open it. It installs over older versions and keeps your data.'
OLD = ('Built before version numbers were added inside the app: Android sees every build up to b017 as the same '
       'version, so the one installed last simply replaces the one before.')


def gh(*args):
    return subprocess.run(['gh', 'api', *args], check=True, capture_output=True, text=True).stdout


def dhaka(iso):
    return datetime.datetime.fromisoformat(iso.replace('Z', '+00:00')) + datetime.timedelta(hours=6)


def main():
    rels = json.loads(gh(f'repos/{REPO}/releases?per_page=100'))
    for r in rels:
        m = re.fullmatch(r'build-(\d+)', r['tag_name'])
        if not m:
            continue
        n = int(m.group(1))
        t = dhaka(r['created_at'])
        b = f'b{n:03d}'
        ver = r['name'].split(' · v')[1].split(' ')[0] if ' · v' in (r['name'] or '') else ('1.2.0' if n <= 17 else VERSION)
        name = f'FaceLedger-{b}-v{ver}-{t:%Y-%m-%d}.apk'
        title = f"FaceLedger {b} · v{ver} · {t.day} {t:%b %Y}, {t.strftime('%I:%M %p').lstrip('0')}"
        body = r['body'] or ''
        if n in NOTES or not body.strip():
            body = (NOTES.get(n, '') + '\n\n' + INSTALL.format(name=name)).strip()
            if n <= 17:
                body += '\n\n' + OLD
        for a in r['assets']:
            if a['name'].endswith('.apk') and a['name'] != name:
                gh('-X', 'PATCH', f"repos/{REPO}/releases/assets/{a['id']}", '-f', f'name={name}')
                print(f"{r['tag_name']}: {a['name']} -> {name}")
        if r['name'] != title or (r['body'] or '') != body:
            gh('-X', 'PATCH', f"repos/{REPO}/releases/{r['id']}", '-f', f'name={title}', '-f', f'body={body}')
            print(f"{r['tag_name']}: title -> {title}")


if __name__ == '__main__':
    sys.exit(main())
