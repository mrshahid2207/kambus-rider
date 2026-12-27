// Students and parents call the office of their own college.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'app/src/main/assets', f), 'utf8');

test('no page has a fixed office number', () => {
    for (const f of fs.readdirSync(path.join(__dirname, '..', 'app/src/main/assets')).filter(f => /\.(html|js)$/.test(f))) {
        assert.doesNotMatch(read(f), /tel:[0-9+]{4,}/, f);
    }
});

test('the emergency warning, More and the parent pages call the office, hidden until the number is known', () => {
    const count = html => [...html.matchAll(/<a data-office-call class="([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(count(read('student.html')), ['kx-alert-call hidden', 'kx-option hidden']);
    assert.deepEqual(count(read('parent.html')), ['pd-office hidden', 'pd-office hidden']);
});

test('the number comes from the server and is forgotten at sign-out', () => {
    assert.match(read('student.js'), /setOfficeNumber\(campusEntitlements\.office_phone\)/);
    assert.match(read('parent.js'), /setOfficeNumber\(data\.office_phone\)/);
    for (const f of ['student.js', 'parent.js']) {
        const js = read(f), from = js.indexOf('const keysToRemove = [');
        assert.match(js.slice(from, js.indexOf(']', from)), /"kambus_office_phone"/);
    }
});
