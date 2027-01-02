// The words on the student's first screen, for everything that is not a bus on its way.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'app/src/main/assets', f), 'utf8');
const JS = read('student.js'), HTML = read('student.html');
const between = (src, from, to) => {
    const start = src.indexOf(from), end = src.indexOf(to, start);
    assert.ok(start >= 0 && end > start, `${from} … ${to}`);
    return src.slice(start, end);
};
const NOW = Date.parse('2027-01-04T03:00:00Z');
const SEEN = { latitude: 18.01, longitude: 79.5, timestamp: '2027-01-04T02:57:00Z' };

function element() {
    const classes = new Set();
    return {
        textContent: '', dataset: {}, style: { setProperty() {} }, attributes: {},
        setAttribute(name, value) { this.attributes[name] = value; },
        querySelector() { return (this.label ||= element()); },
        classList: {
            add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c),
            toggle: (c, on = !classes.has(c)) => (on ? classes.add(c) : classes.delete(c)),
        },
    };
}

function screen({ bus = { no_bus_today: null }, answer = null, online = true, tripActive = true } = {}) {
    const els = {}, map = [];
    const get = id => (els[id] ||= element());
    const ctx = vm.createContext({
        window: {}, console: { error() {}, warn() {} }, document: { getElementById: get }, navigator: { onLine: online },
        API_BASE: '', Date: class extends Date { static now() { return NOW; } }, map, studentAssignment: bus,
        MutationObserver: class { observe() {} },
        fetch: async () => { if (!answer) throw new TypeError('Failed to fetch'); return { ok: true, status: 200, json: async () => answer }; },
    });
    vm.runInContext([
        'const GPS_STALE_AFTER_MS = 120000, GPS_GRACE_PERIOD_MS = 30000, ARRIVAL_DISTANCE_METRES = 80, PASSED_DISTANCE_METRES = 140, FALLBACK_SPEED_KMH = 15;',
        `let busTripActive = ${tripActive}, assignedBusId = 5, studentAssignmentVersion = 0, busData = null, studentStopPassed = false;`,
        'let hasArrivedAtAssignedStop = false, lastKnownLocation = null, lastLocationReceivedAt = null, lastEtaMinutes = null, lastMovingEtaMinutes = null, stoppedSince = null;',
        'let currentStudentRouteLatLngs = [], routeStops = [], assignedStop = { id: 2, name: "Main Gate", latitude: 18.02, longitude: 79.5 };',
        'let busMarker = null; function getToken() { return "jwt"; } function showTraffic() {} function updateMyStopLive() {}',
        'function removeBusMarker() { map.push("removed"); busMarker = null; }',
        'function updateBusOnMap(at) { map.push(`bus at ${at.latitude}`); busMarker = { getElement: () => document.getElementById("marker") }; }',
        read('eta-engine.js'),
        between(JS, 'function setEtaBanner(', '// ========================================================================\n// ETA CALCULATION'),
        between(JS, 'function updateEtaBanner(', 'if (!locationIsFresh) {') + 'return; }',
        between(JS, 'async function fetchBusLocation(', '// ========================================================================\n// LOAD STUDENT BUS'),
        between(JS, 'function showCheckingBus(', '// ===='),
        between(JS, 'function renderNoBusTomorrow(', '// Says which trips'),
        'const draw = () => {' + between(HTML, '(function () {\n    const line = document.getElementById("journey")', '</script>') + '};',
        'Object.assign(this, { setEtaBanner, updateEtaBanner, showBusOffline, fetchBusLocation, showCheckingBus, renderNoBusTomorrow, draw, tripActive: () => busTripActive });',
    ].join('\n'), ctx);
    return {
        ctx, map, els,
        reads() {
            ctx.draw();
            return { label: get('etaHeroLabel').textContent, big: get('etaValue').textContent, line: get('myStopEta').textContent };
        },
        pill: () => get('etaLivePill').dataset.state,
    };
}

// ---------------------------------------------------------------- 1. lost signal
test('a lost signal shows the grey bus and when it was last seen', async () => {
    const s = screen({ answer: { active_trip: false, is_active: false, trip_status: 'inactive', latitude: null, signal_lost: true, last_seen: SEEN } });
    await s.ctx.fetchBusLocation();
    assert.deepEqual(s.reads(), { label: 'Last seen', big: '3 min ago', line: "No signal from the driver's phone" });
    assert.equal(s.pill(), 'offline');
    assert.deepEqual(s.map, ['bus at 18.01']);
    assert.ok(s.els.marker.classList.contains('bus-offline'), 'the bus is grey');
    assert.equal(s.ctx.tripActive(), true, 'the app keeps asking, so the live bus comes back by itself');
});

test('a trip whose phone has sent nothing yet has no "last seen"', async () => {
    const s = screen({ answer: { active_trip: true, is_active: true, trip_status: 'active', latitude: null, signal_lost: true, last_seen: null } });
    await s.ctx.fetchBusLocation();
    assert.deepEqual(s.reads(), { label: '', big: 'Trip has started', line: "No signal from the driver's phone yet" });
    assert.deepEqual(s.map, ['removed']);
    assert.equal(s.ctx.tripActive(), true);
});

test('a trip that is over, or a server that does not know signal_lost yet: not running', async () => {
    for (const more of [{ signal_lost: false, last_seen: null }, {}]) {
        const s = screen({ answer: { active_trip: false, is_active: false, trip_status: 'inactive', latitude: null, ...more } });
        await s.ctx.fetchBusLocation();
        assert.equal(s.reads().big, 'Bus is not running');
        assert.equal(s.ctx.tripActive(), false);
    }
});

// ---------------------------------------------------------------- 2. and 3. no answer yet, no answer at all
test('checking, no internet, and a server that cannot be reached', async () => {
    let s = screen();
    s.ctx.showCheckingBus();
    assert.deepEqual(s.reads(), { label: '', big: 'Checking your bus…', line: 'This can take a minute' });
    s = screen({ online: false });
    await s.ctx.fetchBusLocation();
    assert.deepEqual(s.reads(), { label: '', big: 'No internet', line: 'Check your mobile data or Wi-Fi' });
    s = screen({ online: true });
    await s.ctx.fetchBusLocation();
    assert.deepEqual(s.reads(), { label: '', big: "Can't reach Kambus", line: 'Trying again…' });
});

// ---------------------------------------------------------------- 5. the bus has passed
test('after the stop the line is gone and the words say why', () => {
    const s = screen();
    s.ctx.updateEtaBanner({ ...SEEN, timestamp: '2027-01-04T02:59:59Z', stop_passed: true });
    assert.deepEqual(s.reads(), { label: '', big: 'Passed', line: 'Bus has left your stop' });
    assert.equal(s.els.journey.style.display, 'none');
    s.ctx.setEtaBanner('Live • On the way', '~7 mins', true);
    s.reads();
    assert.equal(s.els.journey.style.display, '', 'and back for the next trip');
    assert.equal((JS.match(/"Passed • Bus has left your stop"/g) || []).length, 2, 'also when the phone itself notices it');
});

// ---------------------------------------------------------------- 7. no-bus days
test('no bus today: that and the reason instead of "Bus is not running"', () => {
    const s = screen({ bus: { no_bus_today: { reason: 'Holiday' } } });
    s.ctx.setEtaBanner('Trip ended', 'Bus is not travelling');
    assert.deepEqual(s.reads(), { label: '', big: 'No bus today', line: 'Reason: Holiday' });
    s.ctx.setEtaBanner('Live • On the way', '~7 mins', true);
    assert.equal(s.reads().big, '~7 mins', 'the driver drives anyway: the live bus');
});

test('no bus tomorrow is a line below, as plain text', () => {
    const s = screen();
    const note = () => [s.els.noBusTomorrowNote.textContent, s.els.noBusTomorrowNote.classList.contains('hidden')];
    s.ctx.renderNoBusTomorrow({ reason: '<b>Repairs</b>' });
    assert.deepEqual(note(), ['No bus tomorrow. Reason: <b>Repairs</b>', false]);
    s.ctx.renderNoBusTomorrow(undefined); // also an older server
    assert.deepEqual(note(), ['', true]);
    assert.match(HTML, /<p id="noBusTomorrowNote" class="hero-temp hidden"><\/p>/);
    assert.match(JS, /if \(data\.type === "no_bus_day"\) scheduleWsBusRefresh\(\);/, 'an open app changes at once');
});
