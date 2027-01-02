// The parents' screen: the words on a child's card, and that it never gets stuck.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'app/src/main/assets', f), 'utf8');
const ago = minutes => new Date(Date.now() - minutes * 60000).toISOString();
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(done => setImmediate(done)); };

const IDLE = { active_trip: false, is_active: false, latitude: null, longitude: null, signal_lost: false, last_seen: null };
const SILENT = { ...IDLE, signal_lost: true };
const live = () => ({ active_trip: true, is_active: true, latitude: 18.01, longitude: 79.5, speed: 30, timestamp: ago(0), signal_lost: false, last_seen: null });
const CHILD = {
    student_id: 1, name: 'Asha', stop_id: 2, stop_name: 'Main Gate', stop_latitude: 18.05, stop_longitude: 79.5, is_travelling_today: true,
    bus_status: { bus_id: 5, bus_number: '5' }, live_status: 'scheduled', live_status_label: 'Scheduled', no_bus_today: null, no_bus_tomorrow: null,
};

function app({ children = [CHILD], location = IDLE } = {}) {
    const els = {}, events = {}, timers = [], toasts = [];
    const element = () => {
        const classes = new Set();
        return {
            innerHTML: '', textContent: '', querySelectorAll: () => [],
            classList: { add: (...c) => c.forEach(x => classes.add(x)), remove: (...c) => c.forEach(x => classes.delete(x)),
                contains: c => classes.has(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) },
        };
    };
    const document = {
        hidden: false, visibilityState: 'visible', getElementById: id => (id === 'map' ? null : els[id] ||= element()),
        querySelectorAll: () => [], createElement: element, addEventListener: (name, f) => { events[name] = f; },
    };
    const server = { children, location, fails: null, asked: 0 };
    const navigator = { onLine: true };
    const window = { KambusAuth: { getToken: () => 't' }, addEventListener: (name, f) => { events[name] = f; }, location: { hostname: 'app' } };
    const ctx = vm.createContext({
        window, document, navigator, console: { error() {}, warn() {} }, localStorage: { getItem: () => 'parent', removeItem() {} },
        setInterval: (f, ms) => timers.push({ f, ms }), clearInterval() {}, setTimeout: () => 0, MutationObserver: class { observe() {} },
        notifyUser: (...n) => toasts.push(n),
        fetch: async url => {
            if (url.endsWith('/parent/my-children')) server.asked++;
            const fail = typeof server.fails === 'function' ? server.fails(url) : server.fails;
            if (fail === 'network') throw new TypeError('Failed to fetch');
            if (fail === '502') return { ok: false, status: 502, json: async () => { throw new SyntaxError('Unexpected token <'); } };
            if (server.hold) await server.hold;
            const answer = url.includes('/buses/') ? server.location : { parent: { id: 9, name: 'Ravi', phone: '9' }, children: server.children };
            return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(answer)) };
        },
    });
    vm.runInContext(read('eta-engine.js'), ctx);
    window.KambusUI = { noAnswerText: () => 'NO ANSWER', setOfficeNumber() {} };
    vm.runInContext(read('parent.js'), ctx);
    const poll = () => timers.find(t => t.ms === 10000).f();
    return {
        server, navigator, toasts, els, events, poll, window,
        open: async () => { events.DOMContentLoaded(); await settle(); },
        card: () => els.childrenCardsContainer.innerHTML.replace(/\s+/g, ' '),
        block() {
            const html = els.childrenCardsContainer.innerHTML;
            return (html.match(/<div class="pd-eta[^"]*"><b>([^<]*)<\/b>(?:<small>([^<]*)<\/small>)?/) || []).slice(1).map(t => (t || '').replace(/&#39;/g, "'"));
        },
    };
}

async function shows(child, location, words, { extra = null } = {}) {
    const a = app({ children: [{ ...CHILD, ...child }], location });
    await a.open();
    assert.deepEqual(a.block(), words);
    assert.doesNotMatch(a.card(), /unavailable/i, 'no red line');
    if (extra) assert.match(a.card(), new RegExp(extra));
    else assert.doesNotMatch(a.card(), /No bus tomorrow/);
    return a;
}

test('every state of the bus has its own words', async () => {
    await shows({}, IDLE, ['Bus is not running', 'Live location starts with the next trip']);
    await shows({}, SILENT, ['Trip has started', "No signal from the driver's phone yet"]);
    await shows({}, { ...IDLE, active_trip: true, signal_lost: true }, ['Trip has started', "No signal from the driver's phone yet"]);
    await shows({}, { ...SILENT, last_seen: { latitude: 18.01, longitude: 79.5, timestamp: ago(4) } },
        ['Bus offline', "Last seen 4 min ago. No signal from the driver's phone"]);
    await shows({ no_bus_today: { reason: 'Repairs' } }, IDLE, ['No bus today', 'Reason: Repairs']);
    await shows({ no_bus_tomorrow: { reason: 'Holiday' } }, IDLE, ['Bus is not running', 'Live location starts with the next trip'],
        { extra: 'No bus tomorrow. Reason: Holiday' });
    await shows({ bus_status: null }, IDLE, ['No bus assigned yet', 'Contact the transport office']);
    await shows({ is_travelling_today: false, live_status: 'not_travelling' }, IDLE, ["Skipping today's trip", '']);
});

test('a trip on a no-bus day shows the live bus', async () => {
    const a = app({ children: [{ ...CHILD, no_bus_today: { reason: 'Repairs' } }], location: live() });
    await a.open();
    assert.match(a.block()[0], /^~\d+ min$/);
    assert.match(a.card(), /Live location/);
    await shows({ no_bus_today: { reason: 'Repairs' } }, SILENT, ['Trip has started', "No signal from the driver's phone yet"]);
});

test('an older server without the new fields', async () => {
    const { no_bus_today, no_bus_tomorrow, ...child } = CHILD;
    const { signal_lost, last_seen, ...idle } = IDLE;
    await shows({ ...child }, idle, ['Bus is not running', 'Live location starts with the next trip']);
    await shows({ ...child }, { ...idle, active_trip: true }, ['Trip has started', "No signal from the driver's phone yet"]);
});

test('the reason is shown as text, never as HTML', async () => {
    const reason = '<img src=x onerror=alert(1)>';
    const a = app({ children: [{ ...CHILD, no_bus_today: { reason }, no_bus_tomorrow: { reason } }] });
    await a.open();
    assert.doesNotMatch(a.card(), /<img/);
});

test('a first request that fails says why, and the page recovers on its own', async () => {
    const a = app();
    a.server.fails = 'network';
    a.navigator.onLine = false;
    await a.open();
    assert.match(a.card(), /No internet.*Check your mobile data or Wi-Fi/);
    assert.notEqual(a.els.childrenCountBadge?.textContent, '0');
    a.navigator.onLine = true;
    await a.poll();
    assert.match(a.card(), /Can&#39;t reach Kambus.*Trying again…/);
    a.server.fails = '502';
    await a.poll();
    assert.match(a.card(), /Can&#39;t reach Kambus/);
    assert.deepEqual(a.toasts, [], 'the page says it; no message on top every 10 seconds');
    a.server.fails = null;
    await a.poll();
    assert.equal(a.block()[0], 'Bus is not running');
    assert.equal(a.els.childrenCountBadge.textContent, '1');
    assert.match(read('parent.html'), /id="childrenCountBadge"[^>]*><\/span>/, 'no "0" before the answer');
});

test('back online loads at once', async () => {
    const a = app();
    a.server.fails = 'network';
    await a.open();
    a.server.fails = null;
    a.events.online();
    await settle();
    assert.equal(a.block()[0], 'Bus is not running');
});

test('old minutes and "Live location" go when requests fail', async () => {
    for (const fails of ['network', '502', url => url.includes('/buses/') && 'network']) {
        const a = app({ location: live(), children: [{ ...CHILD, live_status: 'bus_en_route' }] });
        await a.open();
        assert.match(a.block()[0], /^~\d+ min$/);
        a.server.fails = fails;
        await a.poll();
        assert.deepEqual(a.block(), ["Can't reach Kambus", 'Trying again…']);
        assert.doesNotMatch(a.card(), /~\d+ min|Live location|unavailable|on the way/);
        a.server.fails = null;
        await a.poll();
        assert.match(a.block()[0], /^~\d+ min$/);
    }
});

test('a newly linked child appears without a tap', async () => {
    const a = app({ children: [] });
    await a.open();
    assert.ok(!a.els.zeroChildrenView.classList.contains('hidden'));
    a.server.children = [CHILD];
    await a.poll();
    assert.ok(a.els.zeroChildrenView.classList.contains('hidden'));
    assert.ok(!a.els.liveTrackingView.classList.contains('hidden'));
    assert.equal(a.block()[0], 'Bus is not running');
});

test('a slow answer is waited for, not asked for again', async () => {
    const a = app();
    let go;
    a.server.hold = new Promise(done => { go = done; });
    await a.open();
    await a.poll();
    assert.equal(a.server.asked, 1);
    go();
    await settle();
    assert.equal(a.block()[0], 'Bus is not running');
});

test('the history page does not say "Failed to fetch"', async () => {
    for (const fails of ['network', '502']) {
        const a = app();
        await a.open();
        a.server.fails = fails;
        a.window.parentApp.switchTab('history');
        await settle();
        assert.match(a.els.historyContentContainer.innerHTML, /NO ANSWER/);
    }
});
