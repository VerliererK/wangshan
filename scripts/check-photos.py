"""Run local photo regressions through a running Wangshan build and an installed Chromium."""
import argparse
import json
import math
import re
import struct
from collections import Counter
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


def import_photo(page, path):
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
    status.get_by_text('載入附近山頭').wait_for(state='hidden')
    notice = status.inner_text()
    assert '無法載入山頭' not in notice and '部分山頭' not in notice, (path.name, notice)
    assert studio.evaluate('el => el.scrollWidth <= el.clientWidth'), path.name

    return result


def check_photo(page, path):
    result = import_photo(page, path)
    ok = result in {'已自動對齊', '已對齊近景'}
    studio = page.locator('.studio-overlay')
    canvas = studio.locator('.studio-canvas')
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


# Record the canvas commands on the page itself, without modifying the build.
EXPORT_TRACE = """(() => {
    const proto = CanvasRenderingContext2D.prototype
    const {clearRect, beginPath, moveTo, lineTo, stroke, fillText} = proto
    function point(ctx, x, y) {
        const p = ctx.getTransform().transformPoint({x, y})
        return [p.x / ctx.canvas.width, p.y / ctx.canvas.height]
    }
    proto.clearRect = function(...args) {
        this.canvas.peaks = []
        this.caption = false
        this.leader = null
        return clearRect.apply(this, args)
    }
    // Each label has one straight, stroked leader immediately before its
    // marker and text. Ignore the multi-segment diamond and curved capsules.
    proto.beginPath = function() {
        this.segments = null
        this.start = null
        return beginPath.call(this)
    }
    proto.moveTo = function(x, y) {
        this.start = [x, y]
        this.segments = 0
        return moveTo.call(this, x, y)
    }
    proto.lineTo = function(x, y) {
        if (++this.segments === 1) this.end = [x, y]
        return lineTo.call(this, x, y)
    }
    proto.stroke = function(...args) {
        if (this.start && this.segments === 1) {
            this.leader = [...point(this, ...this.start), ...point(this, ...this.end)]
        }
        return stroke.apply(this, args)
    }
    proto.fillText = function(text, ...args) {
        // The caption starts with the brand. Peak metadata uses monospace.
        if (text === '望山') this.caption = true
        if (this.canvas.peaks && !this.caption && !this.font.includes('monospace')) {
            let [x, y] = args
            if (this.textAlign === 'left') x += this.measureText(text).width / 2
            if (this.textBaseline === 'bottom') y -= this.measureText(text).actualBoundingBoxAscent / 2
            const center = point(this, x, y)
            const matrix = this.getTransform()
            const angle = Math.atan2(matrix.b, matrix.a) * 180 / Math.PI
            this.canvas.peaks.push({text, center, leader: this.leader, angle})
            this.leader = null
        }
        return fillText.call(this, text, ...args)
    }
    const encode = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function(...args) {
        if (args[1] === 'image/png') window.exported = this.peaks
        return encode.apply(this, args)
    }
})()"""


def preview(page):
    # ResizeObserver and the subsequent React effect both need to run.
    return page.locator('.studio-canvas').evaluate("""async canvas => {
        for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame)
        return canvas.peaks
    }""")


def choose(page, panel, value):
    page.locator('.studio-tools button').filter(has_text=panel).click()
    choice = page.locator('.studio-choices button').filter(has_text=value)
    choice.click()
    assert choice.get_attribute('aria-pressed') == 'true', value
    labels = preview(page)
    page.get_by_role('button', name='完成', exact=True).click()
    return labels


def download(page, dest, expected_size):
    page.evaluate('window.exported = null')
    with page.expect_download() as result:
        page.locator('.studio-actions .btn-primary').click()
    if dest:
        result.value.save_as(dest)
    with result.value.path().open('rb') as png:
        header = png.read(24)
    assert header[:8] == b'\x89PNG\r\n\x1a\n'
    size = struct.unpack('>II', header[16:])
    assert size == expected_size, (size, expected_size)
    return page.evaluate('window.exported')


def names(labels):
    return sorted(label['text'] for label in labels)


def check_hidden(page, before, target, dest, size):
    # Tap the actual drawn text, including any transforms on a diagonal capsule.
    assert target in names(before), (target, names(before))
    label = next(item for item in before if item['text'] == target)
    box = page.locator('.studio-canvas').bounding_box()
    x = box['x'] + label['center'][0] * box['width']
    y = box['y'] + label['center'][1] * box['height']
    undo = page.get_by_text(f'已隱藏「{target}」', exact=True)
    page.touchscreen.tap(x, y)
    undo.wait_for(timeout=2500)
    page.get_by_role('button', name='復原', exact=True).click()
    assert names(preview(page)) == names(before), target
    page.touchscreen.tap(x, y)
    undo.wait_for(timeout=2500)
    panel = choose(page, '比例', '原始')
    hidden = names(preview(page))
    exported = names(download(page, dest, size))
    assert target not in hidden and names(panel) == hidden == exported, (target, names(panel), hidden, exported)
    page.get_by_role('button', name='更多', exact=True).click()
    page.get_by_title('顯示所有已隱藏山頭').click()
    assert target in names(preview(page)), target


def shifted(before, after):
    # Compare in normalized image coordinates, independent of preview DPI.
    def matches(label, other):
        if label['text'] != other['text'] or not label['leader'] or not other['leader']:
            return False
        left = label['center'] + label['leader']
        right = other['center'] + other['leader']
        return all(abs(a - b) < .002 for a, b in zip(left, right, strict=True))

    return [label['text'] for label in before if not any(matches(label, other) for other in after)]


EXPORT_CASES = {
    'commons-106069014.jpg': ('玉山主峰', (1920, 1440)),
    'commons-62739568.jpg': ('Cima Piccola', (1920, 1080)),
    'commons-32946777.jpg': ('聖母峰', (1200, 800)),
}


def check_exports(page, files, artifacts):
    rows = []
    for path in files:
        target, original = EXPORT_CASES[path.name]
        sizes = {'原始': original, '9:16': (1080, 1920), '4:5': (1080, 1350),
                 '1:1': (1080, 1080), '16:9': (1920, 1080)}
        result = import_photo(page, path)
        assert result in {'已自動對齊', '已對齊近景'}, path.name
        for style, slug in [('膠囊風', 'capsule'), ('極簡海報', 'poster')]:
            choose(page, '樣式', style)
            for aspect, size in sizes.items():
                panel = choose(page, '比例', aspect)
                before = preview(page)
                key = f"{path.stem}-{slug}-{aspect.replace(':', 'x').replace('原始', 'original')}"
                if artifacts:
                    page.screenshot(path=artifacts / f'{key}-preview.png')
                after = download(page, artifacts and artifacts / f'{key}.png', size)
                expected_angle = -45 if slug == 'capsule' else 0
                for frame in (panel, before, after):
                    for label in frame:
                        # The preview transform may round width and height independently.
                        assert abs(label['angle'] - expected_angle) < .2, (key, label)
                    if path.name == 'commons-106069014.jpg':
                        assert target in names(frame), (key, names(frame))
                        assert not {'尾寮山', '白雲山', '西阿里關山', '刣牛湖山'}.intersection(names(frame)), (key, names(frame))
                a, b = Counter(names(before)), Counter(names(after))
                row = dict(case=key, preview=names(before), export=names(after),
                           missing=list((a - b).elements()), added=list((b - a).elements()),
                           panel=names(panel), panel_shifted=shifted(before, panel),
                           shifted=shifted(before, after), match=bool(a) and a == b)
                rows.append(row)
                print(json.dumps(row, ensure_ascii=False), flush=True)

            # Keep collecting the full matrix on older builds with known layout differences.
            if not all(r['match'] and not r['shifted'] for r in rows[-len(sizes):]):
                continue
            # Exercise a second size and the hit targets after returning to portrait.
            page.set_viewport_size({'width': 812, 'height': 375})
            landscape = preview(page)
            page.set_viewport_size({'width': 375, 'height': 812})
            portrait = preview(page)
            assert names(landscape) == names(portrait) == names(before), key
            assert not shifted(before, landscape) and not shifted(before, portrait), key
            check_hidden(page, portrait, target, artifacts and artifacts / f'{path.stem}-{slug}-hidden.png', original)

    if artifacts:
        (artifacts / 'labels.json').write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding='utf-8')
    count = sum(row['match'] for row in rows)
    print(f'山名一致 {count}/{len(rows)}')
    failures = [r['case'] for r in rows if not r['match'] or r['panel'] != r['preview']
                or r['shifted'] or r['panel_shifted']]
    assert count == 30 and not failures, failures


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('photos', type=Path, help='Folder of commons-<pageid>.jpg, daba.jpg and/or user.jpg')
    parser.add_argument('--browser', required=True, help='Path to an existing Chromium executable')
    parser.add_argument('--url', default='http://127.0.0.1:4173/')
    parser.add_argument('--exports', action='store_true', help='Compare all 30 preview / PNG label sets')
    parser.add_argument('--artifacts', type=Path, help='Save previews, PNGs and label report for --exports')
    source = parser.add_mutually_exclusive_group()
    source.add_argument('--tiles', type=Path, help='Local Terrarium directory with z/x/y.png tiles')
    source.add_argument('--terrarium', action='store_true', help='Allow AWS Terrarium tile requests')
    args = parser.parse_args()
    if urlsplit(args.url).hostname not in {'localhost', '127.0.0.1', '::1'}:
        parser.error('Use a local preview server for the photo check')
    if args.exports:
        files = [args.photos / name for name in EXPORT_CASES]
        for path in files:
            if not path.is_file():
                parser.error(f'Missing export regression photo: {path}')
    else:
        files = sorted(args.photos.glob('commons-*.jpg'))
        files.extend(args.photos / name for name in PRESETS if (args.photos / name).is_file())
    if args.artifacts:
        if not args.exports:
            parser.error('--artifacts requires --exports')
        args.artifacts.mkdir(exist_ok=True, parents=True)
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
        context.add_init_script(EXPORT_TRACE if args.exports else """(() => {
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
        if args.exports:
            check_exports(page, files, args.artifacts)
        else:
            matched = sum(check_photo(page, path) for path in files)
            print(f'自動對齊 {matched}/{len(files)}，其餘保留手動設定')
        browser.close()
        assert not errors, errors


if __name__ == '__main__':
    main()
