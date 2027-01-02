// Student dashboard: live tracking, polling load, travel status buttons and
// missed-bus allotment.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ASSETS = path.join(__dirname, '..', 'app/src/main/assets');
const STUDENT_JS = fs.readFileSync(path.join(ASSETS, 'student.js'), 'utf8');
const STUDENT_HTML = fs.readFileSync(path.join(ASSETS, 'student.html'), 'utf8');

function extractFunc(src, name) {
    let start = src.indexOf(`async function ${name}(`);
    if (start === -1) start = src.indexOf(`function ${name}(`);
    assert.ok(start !== -1, `${name} must exist`);
    let paren = 0, i = src.indexOf('(', start);
    for (; i < src.length; i++) {
        if (src[i] === '(') paren++;
        else if (src[i] === ')' && --paren === 0) break;
    }
    let depth = 0;
    for (let j = src.indexOf('{', i); j < src.length; j++) {
        if (src[j] === '{') depth++;
        else if (src[j] === '}' && --depth === 0) return src.slice(start, j + 1);
    }
    throw new Error(`unterminated ${name}`);
}

test('the resize handler does not touch temporary-stop.js internals', () => {
    const resize = STUDENT_JS.slice(STUDENT_JS.indexOf('window.addEventListener("resize"'));
    const body = resize.slice(0, resize.indexOf('});'));
    assert.doesNotMatch(body.replace(/\/\/.*$/gm, ''), /tempStopPickerMap/);
    assert.match(body, /map\.invalidateSize\(\)/);
});

test('live location fetch does not call temporary-stop.js internals', () => {
    // updateTemporaryMapHeading lives inside temporary-stop.js's IIFE; calling it
    // from student.js threw on every poll and reset the ETA banner.
    const body = extractFunc(STUDENT_JS, 'fetchBusLocation');
    // It is reachable only through the window export, and only when that exists.
    assert.doesNotMatch(body.replace(/window\.updateTemporaryMapHeading/g, ''), /updateTemporaryMapHeading\s*\(/);
    assert.match(body, /typeof window\.updateTemporaryMapHeading === "function"/);
    const tempStop = fs.readFileSync(path.join(ASSETS, 'temporary-stop.js'), 'utf8');
    assert.match(tempStop, /window\.updateTemporaryMapHeading\s*=/,
        'temporary-stop.js exports it; student.js calls it only through the guarded window reference');
});

const DETAILS = {
    stop: { ok: true, data: { stop_id: 1 } },
    route_stops: { ok: true, data: { stops: [] } },
    allotment: { ok: true, data: { active: false } },
    temporary_stop_change: { ok: true, data: { active: true, temporary_stop_name: 'North Gate' } },
};

function busLoader({ serverHasDetails = true, early = null, cached = null } = {}) {
    let slow = null;
    const calls = { urls: [], parts: [], myBus: 0, myStop: 0, routeStops: 0, allotment: 0, setView: 0, location: 0 };
    let now = 1_000_000;
    let myBus = { bus_id: 12, bus_number: '12', active_trip: true, assignment_type: 'normal' };
    const sandbox = {
        window: { __earlyBus: early, loadTemporaryStopChange: async (id, ready) => { calls.parts.push(ready ? (await ready.json()) : null); } },
        console: { error() {}, warn() {}, log() {} },
        Date: { now: () => now },
        API_BASE: 'https://mock.local',
        fetch: async (url) => {
            assert.match(url, /\/student\/my-bus(\?details=1)?$/);
            calls.myBus++;
            calls.urls.push(url.split('/student/')[1]);
            if (slow) await slow;
            return { ok: true, status: 200, json: async () => ({ ...myBus, ...(serverHasDetails && url.endsWith('details=1') ? { details: DETAILS } : {}) }) };
        },
    };
    const code = [
        'let studentAssignmentRequest = 0, studentAssignmentVersion = 0, assignedBusId = null;',
        'let studentAssignment = null, regularStudentAssignment = null, assignedStop = null;',
        'let busTripActive = false, busData = null, stopMarker = null;',
        'const map = { setView() { calls.setView++; } };',
        'const ASSIGNMENT_DETAILS_MAX_AGE_MS = 60000;',
        'let assignmentDetailsKey = null, assignmentDetailsLoadedAt = 0, lastStudentBusLoadAt = 0;',
        'let idleMapCenteredStopId = null;',
        'function getToken() { return "jwt"; }',
        'function setEtaBanner(status) { calls.banner = status; }',
        'function getInitialLoginDashboard() { return cached; }',
        'function applyStopDataFromPayload() {}',
        'function syncCachedStudentDashboard() {}',
        'function clearStudentAssignmentTracking() { calls.cleared = (calls.cleared || 0) + 1; assignedStop = null; lastStudentBusLoadAt = 0; assignmentDetailsKey = null; idleMapCenteredStopId = null; }',
        'function updateStudentDashboard() {}',
        'async function loadMyStop() { calls.bannerBeforeStop = calls.banner; calls.myStop++; assignedStop = { id: 1, latitude: 18, longitude: 79.5 }; }',
        'async function loadRouteStops() { calls.routeStops++; }',
        'async function loadActiveAlternativeAllotment() { calls.allotment++; }',
        'function removeBusMarker() {}',
        'function isFreshLocation() { return true; }',
        'function updateBusOnMap() {}',
        'function updateEtaBanner() {}',
        'async function fetchBusLocation() { calls.location++; }',
        extractFunc(STUDENT_JS, 'getAssignmentDetailsKey'),
        'function updateStopCardLabel() {}',
        'function renderNoBusTomorrow(tomorrow) { calls.noBusTomorrow = tomorrow; }',
        'function showBusOffline(seen) { calls.banner = "Bus offline"; calls.seen = seen; }',
        'function showConnectionProblem() { calls.banner = "connection"; }',
        'let studentBusLoad = null;',
        extractFunc(STUDENT_JS, 'answerPart'),
        extractFunc(STUDENT_JS, 'takeEarlyBusAnswer'),
        extractFunc(STUDENT_JS, 'loadStudentBus'),
        'this.loadStudentBus = loadStudentBus;',
    ].join('\n');
    sandbox.calls = calls;
    sandbox.cached = cached;
    vm.createContext(sandbox);
    vm.runInContext(code, sandbox);
    return {
        calls,
        load: (...a) => sandbox.loadStudentBus(...a),
        advance: (ms) => { now += ms; },
        setBus: (patch) => { myBus = { ...myBus, ...patch }; },
        setSlow: (promise) => { slow = promise; },
    };
}

test('a poll refreshes the bus but reuses stop, route and allotment details', async () => {
    const t = busLoader();
    await t.load();
    assert.deepEqual([t.calls.myBus, t.calls.myStop, t.calls.routeStops, t.calls.allotment], [2, 1, 1, 1]);

    t.advance(5000);
    await t.load();
    assert.equal(t.calls.myBus, 3);
    assert.deepEqual([t.calls.myStop, t.calls.routeStops, t.calls.allotment], [1, 1, 1],
        'an unchanged assignment must not refetch its details every poll');

    t.advance(61000);
    await t.load();
    assert.equal(t.calls.myStop, 2, 'details refresh once they are older than a minute');
    assert.deepEqual(t.calls.urls, ['my-bus', 'my-bus?details=1', 'my-bus', 'my-bus?details=1']);
});

test('one answer brings the stop, the route and the temporary stop', async () => {
    const t = busLoader();
    await t.load();
    assert.deepEqual(t.calls.urls, ['my-bus', 'my-bus?details=1'], 'the short answer comes first');
    assert.equal(t.calls.parts[0].temporary_stop_name, 'North Gate');
    // A change noticed by the short refresh costs one more request, not four.
    t.advance(5000);
    t.setBus({ effective_stop_id: 9 });
    await t.load();
    assert.deepEqual(t.calls.urls.slice(2), ['my-bus', 'my-bus?details=1']);
    assert.equal(t.calls.parts[1].temporary_stop_name, 'North Gate');
});

test('an older server without details still works', async () => {
    const t = busLoader({ serverHasDetails: false });
    await t.load();
    assert.deepEqual([t.calls.myStop, t.calls.routeStops, t.calls.allotment, t.calls.parts[0]], [1, 1, 1, null]);
});

test('the answer the page asked for early is used once, and only for the same sign-in', async () => {
    const answer = { ok: true, status: 200, json: async () => ({ bus_id: 12, bus_number: '12', active_trip: false, assignment_type: 'normal' }) };
    let t = busLoader({ early: { token: 'jwt', response: Promise.resolve(answer) } });
    t.setBus({ active_trip: false });
    await t.load(false, { forceDetails: true });
    assert.deepEqual(t.calls.urls, ['my-bus?details=1'], 'the short answer was already there');
    assert.equal(t.calls.banner, 'Trip ended');
    t.advance(5000);
    await t.load();
    assert.deepEqual(t.calls.urls.slice(1), ['my-bus']);

    t = busLoader({ early: { token: 'someone else', response: Promise.resolve(answer) } });
    await t.load();
    assert.equal(t.calls.urls[0], 'my-bus');
    t = busLoader({ early: { token: 'jwt', response: Promise.resolve(null) } }); // no signal at that moment
    await t.load();
    assert.equal(t.calls.urls[0], 'my-bus');
});

test('on a slow connection the 5 s refresh waits instead of discarding the answer', async () => {
    const t = busLoader();
    t.setBus({ active_trip: false });
    let arrive;
    t.setSlow(new Promise(resolve => { arrive = resolve; }));
    const first = t.load(false, { forceDetails: true });
    for (let i = 0; i < 2; i++) { t.advance(5000); await t.load(); }
    assert.equal(t.calls.myBus, 1);
    arrive();
    t.setSlow(null);
    assert.equal(await first, true);
    assert.equal(t.calls.banner, 'Trip ended');
});

test('opening the app says it is checking, whatever was saved last time', () => {
    const seen = {};
    const ctx = vm.createContext({ setEtaBanner: (status, eta) => { seen.eta = eta; }, setEtaPillState: (state) => { seen.pill = state; } });
    vm.runInContext(`${extractFunc(STUDENT_JS, 'showCheckingBus')}; this.show = showCheckingBus;`, ctx);
    ctx.show();
    assert.deepEqual(seen, { eta: 'Checking your bus… • This can take a minute', pill: 'updating' });

    assert.doesNotMatch(STUDENT_JS, /showLastKnownBusStatus/);
    const start = STUDENT_JS.slice(STUDENT_JS.indexOf('const initialLoginData = getInitialLoginDashboard();\n    if (initialLoginData) {\n        if (initialLoginData.bus_id) {\n            updateStudentDashboard'));
    assert.match(start.slice(0, start.indexOf('// 1. Initialize Map')), /\n    }\n    showCheckingBus\(\);/, 'also when nothing was saved');
    assert.match(STUDENT_HTML, /id="etaValue"[^>]*>Checking your bus…</, 'the page itself says it before any script runs');
});

test('a silent trip counts as running and shows where the bus was last seen', async () => {
    const t = busLoader();
    const last_seen = { latitude: 18, longitude: 79.5, timestamp: '2027-01-04T03:00:00Z' };
    t.setBus({ active_trip: false, signal_lost: true, last_seen });
    await t.load();
    assert.equal(t.calls.banner, 'Bus offline');
    assert.deepEqual({ ...t.calls.seen }, { ...last_seen, bus_id: 12 });
    assert.equal(t.calls.location, 1, 'the live position is asked for as long as the trip is on');
    assert.equal(t.calls.setView, 0);
    t.setBus({ signal_lost: false, last_seen: null });
    t.advance(5000);
    await t.load();
    assert.equal(t.calls.banner, 'Trip ended');
});

test('a request that fails is a connection problem, not a missing bus', async () => {
    const t = busLoader();
    t.setSlow(Promise.reject(new TypeError('Failed to fetch')));
    await t.load();
    assert.equal(t.calls.banner, 'connection');
    t.setSlow(null);
    t.setBus({ active_trip: false });
    t.advance(5000);
    await t.load();
    assert.equal(t.calls.banner, 'Trip ended');
    assert.match(STUDENT_JS, /window\.addEventListener\("online", \(\) => loadStudentBus\(true\)\);/);
});

test('no signal does not wipe the temporary stop, and it is back when the app opens', async () => {
    const src = fs.readFileSync(path.join(ASSETS, 'temporary-stop.js'), 'utf8');
    const store = { kambus_user_id: '7' };
    let reply = null;
    const ctx = vm.createContext({
        window: {}, console: { warn() {} }, fetch: async () => { if (!reply) throw new Error('offline'); return reply; },
        localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: k => { delete store[k]; } },
    });
    vm.runInContext([
        'let temporaryStopChange = null, currentTemporaryContext = null; const SAVED_KEY = "kambus_temporary_stop";',
        'function getAuthToken() { return "jwt"; } function getApiBase() { return ""; } function renderTemporaryStopStatus() {}',
        ...['saveTemporaryStop', 'showSavedTemporaryStop', 'loadTemporaryStopChange'].map(n => extractFunc(src, n)),
        'this.load = loadTemporaryStopChange; this.showSaved = showSavedTemporaryStop; this.reset = () => { temporaryStopChange = null; window.temporaryStopChange = null; };',
    ].join('\n'), ctx);
    const answer = (status, data) => ({ ok: status === 200, status, json: async () => data });
    reply = answer(200, { active: true, temporary_stop_name: 'North Gate', end_date: '2999-01-01' });
    await ctx.load();
    for (reply of [null, answer(503, {})]) assert.equal((await ctx.load()).temporary_stop_name, 'North Gate');
    ctx.reset();
    ctx.showSaved();
    assert.equal(ctx.window.temporaryStopChange.temporary_stop_name, 'North Gate');
    ctx.reset(); store.kambus_user_id = '8'; ctx.showSaved();
    assert.equal(ctx.window.temporaryStopChange, null, 'never another account\'s stop');
    reply = answer(200, { active: false });
    assert.equal(await ctx.load(), null);
    assert.equal(store.kambus_temporary_stop, undefined);
});

test('a changed assignment or a forced refresh reloads the details at once', async () => {
    const t = busLoader();
    await t.load();
    t.advance(5000);
    t.setBus({ temporary_change_id: 7 });
    await t.load();
    assert.equal(t.calls.myStop, 2);

    t.advance(5000);
    await t.load(true);
    assert.equal(t.calls.myStop, 3);
});

test('resume and focus firing together load the bus once', async () => {
    const t = busLoader();
    await t.load();
    const before = t.calls.myBus;
    t.advance(200);
    await t.load();
    assert.equal(t.calls.myBus, before);
    await t.load(false, { forceDetails: true });
    assert.ok(t.calls.myBus > before, 'an explicit forceDetails call is never skipped');
});

test('with no trip running the map centres on the stop once, not every poll', async () => {
    const t = busLoader();
    t.setBus({ active_trip: false });
    await t.load();
    t.advance(5000); await t.load();
    t.advance(5000); await t.load();
    assert.equal(t.calls.setView, 1);

    t.setBus({ active_trip: true });
    t.advance(5000); await t.load();
    t.setBus({ active_trip: false });
    t.advance(5000); await t.load();
    assert.equal(t.calls.setView, 2, 'a new idle period centres again');
});

test('the 5 s poll skips work while the app is in the background', () => {
    const start = extractFunc(STUDENT_JS, 'startLiveTracking');
    assert.match(start, /document\.hidden/);
    assert.doesNotMatch(start.replace(/\/\/.*$/gm, ''), /fetchBusLocation\s*\(/,
        'loadStudentBus already fetches the location; a second call doubles the requests');
    assert.doesNotMatch(start.replace(/\/\/.*$/gm, ''), /checkActiveDriverAlerts\s*\(/,
        'driver alerts already poll on their own 10 s timer');
    assert.match(STUDENT_JS, /driverAlertsInterval = setInterval\(\(\) => \{\s*if \(!document\.hidden\) checkActiveDriverAlerts\(\);/);
});

function fakeEl() {
    const classes = new Set();
    return {
        innerText: '', innerHTML: '', title: '', disabled: false,
        set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach(c => classes.add(c)); },
        get className() { return [...classes].join(' '); },
        classList: {
            add: (...c) => c.forEach(x => classes.add(x)),
            remove: (...c) => c.forEach(x => classes.delete(x)),
            contains: (c) => classes.has(c),
            toggle: (c, on) => (on === undefined ? !classes.has(c) : on) ? classes.add(c) : classes.delete(c),
        },
    };
}

function travelUi() {
    const els = {};
    ['btnNotTravelling', 'btnIcon', 'btnText', 'driverComplaintButton', 'btnWaitRequest', 'waitIcon', 'waitBtnText', 'waitModal']
        .forEach(id => { els[id] = fakeEl(); });
    const sandbox = { document: { getElementById: id => els[id] || null }, window: {} };
    vm.createContext(sandbox);
    vm.runInContext([
        'var studentTravellingToday = true, travelStatusKnown = true, pendingDriverComplaintPolls = [];',
        'function closeDriverComplaintAlert() {}',
        'function updateDriverPollsBadge() {}',
        extractFunc(STUDENT_JS, 'updateWaitRequestButton'),
        extractFunc(STUDENT_JS, 'updateTravelStatusUI'),
        'this.updateTravelStatusUI = updateTravelStatusUI;',
    ].join('\n'), sandbox);
    return { els, ui: sandbox.updateTravelStatusUI };
}

test('travel status buttons keep the shared action-button style in every state', () => {
    const { els, ui } = travelUi();
    ui({ status: 'not_travelling', start_date: '2026-12-15', end_date: '2026-12-17' });
    assert.ok(els.btnNotTravelling.classList.contains('action-btn'));
    assert.ok(els.btnNotTravelling.classList.contains('is-skipped'));
    assert.equal(els.btnText.innerText, 'Skipped til 12/17');
    assert.ok(els.btnWaitRequest.classList.contains('action-btn'));
    assert.equal(els.btnWaitRequest.disabled, true);
    assert.equal(els.waitBtnText.innerText, 'Wait Unavailable');
    assert.match(els.waitIcon.innerHTML, /^<svg[\s\S]*<use href="icons\.svg#icon-lock"\/><\/svg>$/,
        'a bare <use> inside the wait icon span renders nothing');

    ui('travelling');
    assert.equal(els.btnNotTravelling.className, 'action-btn');
    assert.equal(els.btnText.innerText, 'Not Travelling');
    assert.equal(els.btnWaitRequest.disabled, false);
    assert.equal(els.waitBtnText.innerText, 'Request Wait');
    assert.match(els.waitIcon.innerHTML, /icon-clock/);
});

test('the disabled wait button keeps the label hooks used to re-enable it', () => {
    const restore = extractFunc(STUDENT_HTML, 'restoreWaitRequestButton');
    const branch = restore.slice(restore.indexOf('if (!available'));
    const unavailable = branch.slice(0, branch.indexOf('return;'));
    assert.match(unavailable, /id="waitBtnText"/);
    assert.match(unavailable, /id="waitIcon"/);
    assert.match(STUDENT_HTML, /#btnNotTravelling\.is-skipped\s*\{/);
});

test('the alt-bus note sits in the action grid instead of covering the header', () => {
    const grid = STUDENT_HTML.slice(STUDENT_HTML.indexOf('id="actionGrid"'));
    const gridEnd = grid.indexOf('id="btnTemporaryStop"');
    assert.ok(grid.indexOf('id="missedBusStatus"') > 0 && grid.indexOf('id="missedBusStatus"') < gridEnd);
    assert.equal((STUDENT_HTML.match(/id="missedBusStatus"/g) || []).length, 1);
    assert.doesNotMatch(STUDENT_HTML, /id="missedBusStatus"[^>]*position:\s*fixed/);
    // .action-btn uses display:inline-flex !important, so .hidden needs help.
    assert.match(STUDENT_HTML, /#actionGrid > \.hidden\s*\{\s*display:\s*none !important;/);
});

test('a successful missed-bus allotment is confirmed and the button label restored', async () => {
    const notes = [];
    const submit = { disabled: false, innerHTML: '<svg></svg><span>Find My Alt Bus</span>' };
    const order = [];
    const sandbox = {
        window: {},
        console: { error() {} },
        API_BASE: 'https://mock.local',
        Number, Math,
        document: { getElementById: id => (id === 'confirmMissedBusBtn' ? submit : null) },
        fetch: async () => ({
            ok: true,
            json: async () => ({ success: true, alternative_bus_number: '21', stop_name: 'Ashok Nagar', eta_minutes: 6.4 }),
        }),
    };
    vm.createContext(sandbox);
    sandbox.notes = notes; sandbox.order = order;
    vm.runInContext([
        'let studentFeatureSubmitting = false, activeAlternativeAllotment = null;',
        'function getToken() { return "jwt"; }',
        'function featureNotify(type, title, message) { notes.push({ type, title, message }); }',
        'async function getOptionalStudentCoordinates() { return {}; }',
        'function closeMissedBusModal() { order.push("close"); }',
        'function updateMissedBusButtonUI() { order.push("ui"); }',
        'function clearStudentAssignmentTracking() { order.push("clear"); }',
        'async function loadStudentBus() { order.push("load"); }',
        extractFunc(STUDENT_JS, 'requestAlternativeBus'),
        'this.requestAlternativeBus = requestAlternativeBus;',
    ].join('\n'), sandbox);

    await sandbox.requestAlternativeBus();
    assert.deepEqual([...order], ['close', 'ui', 'clear', 'load']);
    assert.equal(notes.length, 1);
    assert.equal(notes[0].type, 'success');
    assert.equal(notes[0].message, 'Board Bus 21 today. It should reach Ashok Nagar in about 6 min.');
    assert.equal(submit.innerHTML, '<svg></svg><span>Find My Alt Bus</span>');
    assert.equal(submit.disabled, false);
});

test('admin chat reads naive server times as UTC and escapes the admin name', () => {
    const ctx = vm.createContext({});
    vm.runInContext(`${extractFunc(STUDENT_JS, 'parseServerTime')}; this.parse = parseServerTime;`, ctx);
    assert.equal(ctx.parse('2026-12-15T09:38:24.948511').toISOString(), '2026-12-15T09:38:24.948Z');
    assert.equal(ctx.parse('2026-12-15T09:38:24Z').toISOString(), '2026-12-15T09:38:24.000Z');
    assert.equal(ctx.parse('2026-12-15T15:08:24+05:30').toISOString(), '2026-12-15T09:38:24.000Z');
    assert.equal(ctx.parse(null), null);
    assert.equal(ctx.parse('not a date'), null);

    const history = extractFunc(STUDENT_JS, 'loadAdminMessageHistory');
    assert.doesNotMatch(history, /new Date\(m\./);
    assert.match(history, /escapeHtml\(m\.admin_name/);
    assert.doesNotMatch(history, /\$\{e\.message\}/);
});

function complaintSandbox(confirmAnswer) {
    const posts = [];
    const sandbox = {
        console: { error() {} },
        API_BASE: 'https://mock.local',
        document: { querySelectorAll: () => [] },
        KambusNotify: {
            notify() {},
            confirm: async (opts) => { sandbox.asked = opts; return confirmAnswer; },
        },
        fetch: async (url, opts) => { posts.push(JSON.parse(opts.body)); return { ok: true, json: async () => ({}) }; },
    };
    vm.createContext(sandbox);
    vm.runInContext([
        'let driverComplaintSubmitting = false, travelStatusKnown = true, studentTravellingToday = true;',
        'function getToken() { return "jwt"; }',
        'function closeDriverComplaintModal() {}',
        extractFunc(STUDENT_JS, 'formatComplaintReason'),
        extractFunc(STUDENT_JS, 'submitDriverComplaint'),
        'this.submit = submitDriverComplaint;',
        'this.isBusy = () => driverComplaintSubmitting;',
    ].join('\n'), sandbox);
    return { sandbox, posts };
}

test('a driver report is only sent after the student confirms it', async () => {
    const no = complaintSandbox(false);
    await no.sandbox.submit('over_speeding_rash_driving');
    assert.equal(no.posts.length, 0);
    assert.match(no.sandbox.asked.message, /Rash \/ Over Speeding/);
    assert.equal(no.sandbox.isBusy(), false, 'cancelling must not leave the form locked');

    const yes = complaintSandbox(true);
    await yes.sandbox.submit('driver_not_on_time');
    assert.deepEqual(yes.posts, [{ reason: 'driver_not_on_time', description: null }]);
});

test('a poll card does not repeat the reason code as its description', () => {
    const body = extractFunc(STUDENT_JS, 'renderDriverPollsList');
    assert.match(body, /descriptionRepeatsReason/);
});

test('Android back closes the open student layer instead of the app', () => {
    const kt = fs.readFileSync(path.join(__dirname, '..', 'app/src/main/java/com/example/kambus/MainActivity.kt'), 'utf8');
    assert.match(kt, /window\.kambusHandleBack\(\) \? 'closed' : 'root'/);
    const start = STUDENT_HTML.indexOf('window.kambusHandleBack = function');
    assert.ok(start > 0);
    const body = STUDENT_HTML.slice(start, STUDENT_HTML.indexOf('\n    };\n', start));
    for (const id of ['kambusSheetBackdrop', 'kambusNotificationPanel', 'stopSelectorModal', 'driverPollsModal',
        'driverComplaintModal', 'messageAdminModal', 'studentProfileModal', 'missedBusModal', 'waitModal',
        'notTravellingModal', 'passModal', 'logoutConfirmModal', 'studentMenuDrawer']) {
        assert.ok(body.includes(id), `${id} must close on back`);
    }
    // Every modal on the page must be reachable from the back handler.
    const modalIds = [...STUDENT_HTML.matchAll(/<div id="([A-Za-z]+Modal)"/g)].map(m => m[1]);
    for (const id of modalIds) assert.ok(body.includes(id), `${id} is not handled by back`);
});

test('a student with no bus sees a clear empty state, not endless placeholders', () => {
    const els = {};
    const el = () => ({ textContent: '', attrs: { href: '#' }, cls: new Set(),
        removeAttribute(k) { delete this.attrs[k]; }, setAttribute(k, v) { this.attrs[k] = v; },
        classList: null });
    ['studentBusRoute', 'myStopName', 'myStopEta', 'myStopDistance', 'driverName', 'driverDetails', 'driverPhoneLink']
        .forEach(id => { els[id] = el(); els[id].classList = { add: (...c) => c.forEach(x => els[id].cls.add(x)) }; });
    const ctx = vm.createContext({ document: { getElementById: id => els[id] || null } });
    vm.runInContext(`${extractFunc(STUDENT_JS, 'showUnassignedState')}; showUnassignedState();`, ctx);
    assert.equal(els.studentBusRoute.textContent, 'No bus assigned yet');
    assert.equal(els.myStopName.textContent, 'Not assigned');
    assert.equal(els.driverName.textContent, 'No driver yet');
    assert.equal(els.driverPhoneLink.attrs.href, undefined, 'Call must not dial anything');
    assert.ok(els.driverPhoneLink.cls.has('pointer-events-none'));
    assert.match(extractFunc(STUDENT_JS, 'loadStudentBus'), /No bus assigned to this student"\) \{[\s\S]{0,120}showUnassignedState\(\)/);
});

test('"Bus is not running" shows before the stop and route have loaded', async () => {
    const t = busLoader();
    t.setBus({ active_trip: false });
    await t.load();
    assert.equal(t.calls.bannerBeforeStop, 'Trip ended');
});

test('a new stop on the same bus reloads the stop at the next poll', async () => {
    const t = busLoader();
    t.setBus({ effective_stop_id: 1 });
    await t.load();
    t.advance(5000);
    t.setBus({ effective_stop_id: 4 });
    await t.load();
    assert.equal(t.calls.myStop, 2);
});

test('the dashboard names the temporary stop and the trips it covers', () => {
    const ctx = vm.createContext({});
    vm.runInContext(`${extractFunc(STUDENT_JS, '_formatAssignmentShortDate')}; ${extractFunc(STUDENT_JS, 'temporaryStopNote')}; this.note = temporaryStopNote;`, ctx);
    const base = { active: true, start_date: '2026-12-23', end_date: '2026-12-25' };
    assert.equal(ctx.note({ ...base, evening_temporary_stop_name: 'B' }), 'Temporary evening stop till 25 Dec: B');
    assert.equal(ctx.note({ ...base, morning_temporary_stop_name: 'A', evening_temporary_stop_name: 'B' }), 'Temporary stops till 25 Dec: morning A, evening B');
    assert.equal(ctx.note({ ...base, active: false, scheduled: true, morning_temporary_stop_name: 'A', evening_temporary_stop_name: 'A' }), 'Temporary stop from 23 Dec till 25 Dec: A');
    assert.equal(ctx.note(null), '');
    assert.equal(ctx.note({ ...base, active: false }), '');
});

test('the stop stays on the dashboard while the bus is not running', () => {
    const css = fs.readFileSync(path.join(ASSETS, 'student.css'), 'utf8');
    assert.doesNotMatch(css, /is-off \.hero-stop \{[^}]*display: none/);
    assert.match(STUDENT_HTML, /id="temporaryStopNote"/);
});

test('opening the app during a trip is not taken for a new bus', async () => {
    // The saved dashboard says null, the server leaves the field out.
    const saved = { bus_id: 12, bus_number: '12', active_trip: true, allotment_id: null };
    const t = busLoader({ cached: saved });
    await t.load();
    assert.equal(t.calls.cleared || 0, 0, 'the same bus: nothing starts again');

    for (const patch of [{ bus_id: 13 }, { allotment_id: 7 }]) {
        const changed = busLoader({ cached: { ...saved } });
        changed.setBus(patch);
        await changed.load();
        assert.equal(changed.calls.cleared, 1, 'a real change still loads everything again');
    }
});

// ---------------------------------------------------------------- travel status
function travelStatus(answers) {
    const els = {}, notes = [];
    ['btnNotTravelling', 'btnIcon', 'btnText', 'driverComplaintButton', 'btnWaitRequest', 'waitIcon', 'waitBtnText', 'waitModal']
        .forEach(id => { els[id] = fakeEl(); });
    els.btnText.innerText = 'Not Travelling';
    const run = { asked: 0, now: 0, most: 0 };
    const ctx = vm.createContext({
        document: { getElementById: id => els[id] || null }, console: { error() {}, warn() {} },
        window: { openWaitModal() { notes.push('opened'); }, sendWaitRequest() { notes.push('sent'); } },
        KambusNotify: { notify: n => notes.push(n.message) },
        API_BASE: '', getToken: () => 'jwt',
        fetch: async () => {
            run.asked++; run.now++; run.most = Math.max(run.most, run.now);
            try { return await answers.shift()(); } finally { run.now--; }
        },
    });
    vm.runInContext([
        'var studentTravellingToday = true, travelStatusKnown = false, pendingDriverComplaintPolls = [];',
        'function closeDriverComplaintAlert() {} function updateDriverPollsBadge() {}',
        STUDENT_JS.match(/let travelStatusLoading = .*/)?.[0] || '',
        ...['loadTravelStatus', 'updateWaitRequestButton', 'updateTravelStatusUI', 'protectWaitRequestFunctions'].map(f => extractFunc(STUDENT_JS, f)),
        'protectWaitRequestFunctions();',
    ].join('\n'), ctx);
    return { ctx, els, notes, run };
}
const noInternet = async () => { throw new TypeError('Failed to fetch'); };
const badGateway = async () => ({ ok: false, status: 502, json: async () => { throw new SyntaxError('Unexpected token <'); } });
const serverError = async () => ({ ok: false, status: 500, json: async () => ({ detail: 'x' }) });
const says = status => async () => ({ ok: true, status: 200, json: async () => ({ status }) });

test('a failed travel status request never says the student is not travelling', async () => {
    for (const failure of [noInternet, badGateway, serverError]) {
        const t = travelStatus([failure, says('travelling')]);
        await t.ctx.loadTravelStatus();
        assert.equal(t.els.btnText.innerText, 'Not Travelling');
        assert.ok(!t.els.btnNotTravelling.classList.contains('is-skipped'));
        assert.equal(t.ctx.travelStatusKnown && !t.ctx.studentTravellingToday, false, 'reporting the driver stays possible');
        assert.equal(t.els.btnWaitRequest.disabled, true);
        t.ctx.window.openWaitModal();
        await t.ctx.window.sendWaitRequest(5);
        assert.equal(t.notes.length, 2);
        t.notes.forEach(n => assert.doesNotMatch(n, /opened|sent|not travelling/i));

        await t.ctx.loadTravelStatus();
        assert.equal(t.els.btnWaitRequest.disabled, false, 'the answer is here');
        await t.ctx.loadTravelStatus();
        assert.equal(t.run.asked, 2, 'a known status is not asked for again');
    }
});

test('the server saying "not travelling" still does', async () => {
    const t = travelStatus([says('not_travelling')]);
    await t.ctx.loadTravelStatus();
    assert.equal(t.els.btnText.innerText, 'Skipped Today');
    t.ctx.window.openWaitModal();
    assert.match(t.notes[0], /marked yourself as not travelling/);
});

test('two travel status requests never run at once, and a slow answer does not undo a tap', async () => {
    let answer;
    const t = travelStatus([() => new Promise(done => { answer = done; })]);
    const first = t.ctx.loadTravelStatus();
    await t.ctx.loadTravelStatus();
    assert.deepEqual([t.run.asked, t.run.most], [1, 1]);
    t.ctx.updateTravelStatusUI('not_travelling');  // the student marked it meanwhile
    answer(await says('travelling')());
    await first;
    assert.equal(t.els.btnText.innerText, 'Skipped Today');
});

test('an unknown travel status is asked for again by the refresh and when the phone is back online', () => {
    const timer = extractFunc(STUDENT_JS, 'startLiveTracking').split('setInterval(')[1];
    assert.match(timer, /await loadStudentBus\(\);[\s\S]*loadTravelStatus\(\);/);
    assert.match(STUDENT_JS, /addEventListener\("online", \(\) => loadTravelStatus\(\)\);/);
});
