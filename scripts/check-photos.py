"""Run local photo regressions through a running Wangshan build and an installed Chromium."""
import argparse
import json
import math
import re
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

WORLD = {
    f'commons-{key}.jpg': value
    for key, value in json.loads(Path(__file__).with_name('world-photos.json').read_text(encoding='utf-8')).items()
}
TERRARIUM = re.compile(r'https://s3\.amazonaws\.com/elevation-tiles-prod/terrarium/(\d+/\d+/\d+\.png)')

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
    # A manually selected viewpoint persists when switching photos. Exercise
    # the missing-GPS prompt independently for each untagged reference.
    if path.name in PRESETS:
        page.reload()
    previous = page.query_selector('.studio-canvas')
    page.locator('input[type=file]').set_input_files(path)
    if previous:
        previous.wait_for_element_state('hidden')
    studio = page.locator('.studio-overlay')
    canvas = studio.locator('.studio-canvas')
    canvas.wait_for()
    if path.name in PRESETS:
        studio.get_by_role('button', name='選擇拍攝地點').click()
        page.locator('.preset-groups button').filter(has_text='台灣').click()
        page.locator('.preset-grid .preset-card').filter(has_text=PRESETS[path.name]).click()
        studio.locator('.studio-tools').wait_for()

    # Capture the result before the manual-adjustment toast disappears,
    # even if the nearby peak list is still downloading.
    status = studio.get_by_role('status')
    terminal = re.compile('已自動對齊|已對齊近景|找不到清楚的稜線|無法取得地形|照片沒有 GPS')
    result = status.get_by_text(terminal).first.inner_text()
    assert '照片沒有 GPS' not in result, f'{path.name} needs EXIF GPS or a configured preset'
    assert '無法取得地形' not in result, path.name
    ok = result in {'已自動對齊', '已對齊近景'}
    status.get_by_text('載入附近山頭').wait_for(state='hidden')
    notice = status.inner_text()
    assert '無法載入山頭' not in notice and '部分山頭' not in notice, (path.name, notice)
    assert studio.evaluate('el => el.scrollWidth <= el.clientWidth'), path.name

    # Read the full-size preview before the alignment panel resizes it.
    sample = WORLD.get(path.name)
    if sample and 'heading' in sample:
        page.wait_for_function("""names => {
            const labels = document.querySelector('.studio-canvas')?.drawnLabels
            return labels && names.every(name => name in labels)
        }""", arg=sample['labels'], timeout=5000)
        labels = canvas.evaluate('el => el.drawnLabels')
        for label, target in sample.get('pins', {}).items():
            # Coordinates are scaled uniformly to 1000 px wide.
            error = math.dist(target, labels[label])
            print(f'  {path.name} {label} {error:.1f} px', flush=True)
            assert error < 20, (path.name, label, target, labels[label])

    inputs = studio.locator('.studio-angle input')
    assert inputs.count() == 0, path.name
    studio.get_by_role('button', name=re.compile('^對齊')).click()
    studio.get_by_text('進階校正', exact=True).click()
    inputs.first.wait_for()
    angles = inputs.evaluate_all('els => els.map(e => e.valueAsNumber)')
    print(path.name, result, *angles, flush=True)
    assert len(angles) == 4 and all(math.isfinite(v) for v in angles), path.name
    assert studio.locator('.studio-panel-body').evaluate('el => el.scrollWidth <= el.clientWidth'), path.name
    studio.get_by_role('button', name='完成', exact=True).click()
    if path.name in DIRECTIONS:
        error = abs((angles[0] - DIRECTIONS[path.name] + 180) % 360 - 180)
        assert ok and error < 12, path.name
    if path.name == 'commons-96539059.jpg':
        assert result == '已對齊近景', (path.name, result)
    if path.name in REJECT:
        assert not ok, path.name
    if sample:
        if 'heading' in sample:
            error = abs((angles[0] - sample['heading'] + 180) % 360 - 180)
            assert ok and error < 5, path.name
        if sample.get('reject'):
            assert not ok, path.name
        # Verify the actual camera position populated by the app, including
        # photos lacking altitude, direction or conventional DMS seconds.
        studio.get_by_title('切換拍攝地點或輸入 GPS 座標').click()
        value = page.get_by_label('自訂經緯度座標').input_value()
        lat, lon = map(float, value.split(','))
        assert abs(lat - sample['lat']) < .00002 and abs(lon - sample['lon']) < .00002, (path.name, value)
        page.locator('.sheet-header button').click()
    return ok


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('photos', type=Path, help='Folder of commons-<pageid>.jpg, daba.jpg and/or user.jpg')
    parser.add_argument('--browser', required=True, help='Path to an existing Chromium executable')
    parser.add_argument('--url', default='http://127.0.0.1:4173/')
    source = parser.add_mutually_exclusive_group()
    source.add_argument('--tiles', type=Path, help='Local Terrarium directory with z/x/y.png tiles')
    source.add_argument('--terrarium', action='store_true', help='Allow AWS Terrarium tile requests')
    args = parser.parse_args()
    if urlsplit(args.url).hostname not in {'localhost', '127.0.0.1', '::1'}:
        parser.error('Use a local preview server for the photo check')
    files = sorted(args.photos.glob('commons-*.jpg'))
    files.extend(args.photos / name for name in PRESETS if (args.photos / name).is_file())
    if not files:
        parser.error('No matching test photos')
    if any(path.name in WORLD for path in files) and not (args.tiles or args.terrarium):
        parser.error('Choose --tiles or --terrarium to test overseas photos')

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.browser)
        # Service workers can bypass route interception. Block them to enforce
        # the network policy and keep offline replay deterministic.
        context = browser.new_context(viewport={'width': 375, 'height': 812}, is_mobile=True,
                                      has_touch=True, service_workers='block')
        origin = urlsplit(args.url)

        def route(request):
            url = request.request.url
            if urlsplit(url)[:2] == origin[:2]:
                return request.continue_()
            match = TERRARIUM.fullmatch(url)
            if match and args.terrarium:
                return request.continue_()
            if match and args.tiles and (args.tiles / match[1]).is_file():
                return request.fulfill(path=args.tiles / match[1], content_type='image/png',
                                       headers={'Access-Control-Allow-Origin': '*'})
            return request.abort()

        context.route('**/*', route)
        context.add_init_script("""(() => {
            const proto = CanvasRenderingContext2D.prototype
            const clear = proto.clearRect, arc = proto.arc, fill = proto.fillText
            proto.clearRect = function(...args) {
                this.canvas.drawnLabels = Object.create(null)
                this.canvas.lastPin = null
                return clear.apply(this, args)
            }
            proto.arc = function(x, y, ...args) {
                const p = this.getTransform().transformPoint({x, y})
                this.canvas.lastPin = [p.x * 1000 / this.canvas.width, p.y * 1000 / this.canvas.width]
                return arc.call(this, x, y, ...args)
            }
            proto.fillText = function(text, ...args) {
                if (this.canvas.drawnLabels) this.canvas.drawnLabels[text] = this.canvas.lastPin
                return fill.call(this, text, ...args)
            }
        })()""")
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(args.url)
        matched = sum(check_photo(page, path) for path in files)
        browser.close()
        assert not errors, errors
        print(f'自動對齊 {matched}/{len(files)}，其餘保留手動設定')


if __name__ == '__main__':
    main()
