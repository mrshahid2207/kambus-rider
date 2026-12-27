// The student's first screen: four everyday buttons, SOS on its own, the rest under More.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'app/src/main/assets', f), 'utf8');
const HTML = read('student.html'), JS = read('student.js'), CSS = read('student.css');
const between = (from, to) => HTML.slice(HTML.indexOf(from), HTML.indexOf(to, HTML.indexOf(from)));

const MAP = between('<main', '</main>');
const FOOTER = between('<footer id="actionFooter"', '</footer>');
const MORE = between('<div id="moreModal"', '<!-- MY FEES MODAL -->');

test('the row holds four buttons and SOS is not one of them', () => {
    const ids = [...FOOTER.matchAll(/<button id="(\w+)"[^>]*class="action-btn"/g)].map(m => m[1]);
    assert.deepEqual(ids, ['btnWaitRequest', 'btnNotTravelling', 'btnMissedBus', 'btnMore']);
    assert.match(MAP, /<button id="btnSOS"[^>]*onclick="triggerSOS\(\)"/);
    assert.equal(HTML.match(/id="btnSOS"/g).length, 1);
});

test('the complaint button stays beside Call', () => {
    assert.match(FOOTER, /id="driverComplaintButton"[\s\S]*id="driverPhoneLink"/);
});

test('More closes itself, then opens Stop Change or My Fees; Back closes it', () => {
    for (const [id, opens] of [['btnTemporaryStop', 'openTemporaryStopModal()'], ['btnMyFees', 'loadMyFees()']]) {
        const click = MORE.match(new RegExp(`id="${id}"[^>]*onclick="([^"]+)"`))[1];
        assert.match(click, /moreModal'\)\.classList\.add\('hidden'\)/);
        assert.ok(click.endsWith(opens));
    }
    assert.match(HTML, /\["moreModal", \(\) =>/);
});

test('the first span of Stop Change is its label, because its state is written there', () => {
    const button = MORE.slice(MORE.indexOf('id="btnTemporaryStop"'));
    assert.match(button.slice(0, button.indexOf('</button>')), /^(?:(?!<span)[\s\S])*<span class="truncate">Stop Change<\/span>/);
});

test('SOS keeps its room: the map has a least height and a warning does not lie over it', () => {
    assert.match(CSS, /main\.flex-1\.min-h-0\.relative \{ min-height:/);
    assert.match(CSS, /\.alert-stack:has\(> \.kx-alert:not\(\.hidden\)\) \{ position: relative;/);
    assert.match(CSS, /#navyHero \{ flex: 0 1 auto; min-height: 0; overflow-y: auto/);
});

test('only an unusual state gets a word above the arrival time', () => {
    const start = JS.indexOf('function setEtaBanner(');
    const source = JS.slice(start, JS.indexOf('const ETA_PILL_LABELS', start));
    const els = {};
    const el = id => (els[id] ||= { textContent: '', setAttribute() {}, classList: { toggle() {} } });
    const ctx = vm.createContext({ document: { getElementById: el }, setEtaPillState() {}, console });
    vm.runInContext(source, ctx);
    const label = (...args) => { ctx.setEtaBanner(...args); return els.etaHeroLabel.textContent; };
    assert.equal(label('Live • On the way', '~11 mins', true), '');
    assert.equal(label('Bus offline', '6 min ago • No signal'), 'Last seen');
    assert.equal(label('Trip ended', '--'), 'Right now');
    assert.equal(label('No bus assigned yet', 'Contact the transport office'), 'To get a bus');
});
