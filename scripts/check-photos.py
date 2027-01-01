"""Run local photo regressions through a running Wangshan build and an installed Chromium."""
import argparse
import math
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

# Only the two untagged reference views need a manually selected camera position.
# These bearings are approximate sanity checks, not ground-truth camera poses.
PRESETS = {'daba.jpg': '中霸坪步道', 'user.jpg': '玉山北峰'}
DIRECTIONS = {
    'daba.jpg': 194, 'user.jpg': 183,
    'commons-105965501.jpg': 174, 'commons-106069014.jpg': 197,
    'commons-154271644.jpg': 199, 'commons-71942470.jpg': 19,
    'commons-154285970.jpg': 276, 'commons-60373937.jpg': 227,
    'commons-132005475.jpg': 17, 'commons-132005476.jpg': 353,
    'commons-116146622.jpg': 328, 'commons-116147090.jpg': 339,
    'commons-93858987.jpg': 196, 'commons-96539059.jpg': 100,
}
# No usable mountain skyline in these close-ups, portrait and fog.
REJECT = {'commons-119934846.jpg', 'commons-192122497.jpg', 'commons-60571695.jpg', 'commons-104924439.jpg'}


def check_photo(page, path):
    previous = page.query_selector('.studio-canvas')
    page.locator('input[type=file]').set_input_files(path)
    if previous:
        previous.wait_for_element_state('hidden')
    page.locator('.studio-canvas').wait_for()
    if path.name in PRESETS:
        page.locator('.studio-header .location-chip').click()
        page.locator('.preset-grid .preset-card').filter(has_text=PRESETS[path.name]).click()
    page.wait_for_function("""() => {
        const s = document.querySelector('.studio-hint-bar')?.textContent
        return /已自動對齊|稜線不明確|無法取得地形|照片無 GPS/.test(s)
    }""")
    notice = page.locator('.studio-hint-bar').inner_text()
    angles = page.locator('.studio-angle input').evaluate_all('els => els.map(e => e.valueAsNumber)')
    ok = '已自動對齊' in notice
    print(path.name, '自動對齊' if ok else notice, *angles, flush=True)
    assert '照片無 GPS' not in notice, f'{path.name} needs EXIF GPS or a configured preset'
    assert '無法取得地形' not in notice, path.name
    assert len(angles) == 4 and all(math.isfinite(v) for v in angles), path.name
    assert page.locator('.studio-overlay').evaluate('el => el.scrollWidth <= el.clientWidth')
    if path.name in DIRECTIONS:
        error = abs((angles[0] - DIRECTIONS[path.name] + 180) % 360 - 180)
        assert ok and error < 12, path.name
    if path.name in REJECT:
        assert not ok, path.name
    return ok


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('photos', type=Path, help='Folder of commons-<pageid>.jpg, daba.jpg and/or user.jpg')
    parser.add_argument('--browser', required=True, help='Path to an existing Chromium executable')
    parser.add_argument('--url', default='http://127.0.0.1:4173/')
    args = parser.parse_args()
    if urlsplit(args.url).hostname not in {'localhost', '127.0.0.1', '::1'}:
        parser.error('Use a local preview server for the photo check')
    files = sorted(args.photos.glob('commons-*.jpg'))
    files.extend(args.photos / name for name in PRESETS if (args.photos / name).is_file())
    if not files:
        parser.error('No matching test photos')

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.browser)
        context = browser.new_context(viewport={'width': 375, 'height': 812}, is_mobile=True, has_touch=True)
        # Exercise only the local build and its bundled terrain tiles.
        origin = urlsplit(args.url).netloc
        context.route('**/*', lambda r: r.continue_() if urlsplit(r.request.url).netloc == origin else r.abort())
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(args.url)
        page.wait_for_timeout(2100)
        page.reload()
        matched = sum(check_photo(page, path) for path in files)
        browser.close()
        assert not errors, errors
        print(f'自動對齊 {matched}/{len(files)}，其餘保留手動設定')


if __name__ == '__main__':
    main()
