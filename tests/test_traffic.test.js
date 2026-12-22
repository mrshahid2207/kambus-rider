const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const traffic = require('../app/src/main/assets/traffic.js');
const read = f => fs.readFileSync(path.join(__dirname, '../app/src/main/assets', f), 'utf8');

const picture = over => ({ status: 'ready', level: 'clear', delay_minutes: 0, jams: [], stop_etas: {}, ...over });

test('says something only when there is a real delay', () => {
    assert.equal(traffic.label(null), '');
    assert.equal(traffic.label({ status: 'learning', level: 'unknown', delay_minutes: null }), '');
    assert.equal(traffic.label(picture({ delay_minutes: 2 })), '');
    assert.equal(traffic.label(picture({ delay_minutes: 8, level: 'slow' })), 'Slow traffic, about 8 min delay');
    assert.equal(traffic.label(picture({ delay_minutes: 8 })), 'About 8 min delay');
    assert.equal(traffic.label(picture({ level: 'heavy' })), 'Slow traffic ahead');
});

test('uses the server arrival time only when it has one for the stop', () => {
    const t = picture({ stop_etas: { 7: 12 } });
    assert.equal(traffic.stopEta(t, 7), 12);
    assert.equal(traffic.stopEta(t, 8), null);
    assert.equal(traffic.stopEta({ ...t, status: 'off_route' }, 7), null);
    assert.equal(traffic.stopEta(undefined, 7), null);
});

test('draws slow stretches and clears old ones', () => {
    const drawn = [];
    let cleared = 0;
    const L = { polyline: (points, style) => ({ addTo: () => drawn.push(style.color) }) };
    const group = { clearLayers: () => { cleared++; } };
    traffic.draw(L, group, picture({ jams: [{ level: 'heavy', points: [[1, 2], [3, 4]] }, { level: 'odd', points: [[1, 2], [3, 4]] }] }));
    traffic.draw(L, group, null);
    assert.deepEqual(drawn, ['#ffffff', traffic.COLORS.heavy]);
    assert.equal(cleared, 2);
});

test('student and parent pages load it and clear it when the bus is gone', () => {
    for (const page of ['student.html', 'parent.html']) assert.match(read(page), /src="traffic\.js"/);
    const js = read('student.js');
    for (const fn of ['removeBusMarker', 'showBusOffline'])
        assert.match(js.slice(js.indexOf(`function ${fn}(`)).split('\n').slice(0, 3).join('\n'), /showTraffic\(null\)/);
});

test("the assigned stop carries the id the arrival and wait code uses", () => {
    const js = read('student.js');
    const made = js.slice(js.indexOf('    assignedStop = {'));
    assert.match(made.slice(0, made.indexOf('};')), /\bid: stopData\.stop_id/);
    assert.match(js, /stopEta\(location\.traffic, assignedStop\.id\)/);
});
