// SOS and My Fees, run as the student page runs them: kambus-ui.js makes
// confirm() return a Promise, so an unanswered dialog must not send anything.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'app/src/main/assets/student.js'), 'utf8');
const SOS = SRC.slice(SRC.indexOf('let _sosCooldown'), SRC.indexOf('window.triggerSOS'));

function page({ confirmed, status = 200 }) {
    const sent = [], said = [];
    const ctx = vm.createContext({
        API_BASE: '', console: { error() {} }, setTimeout() {}, navigator: {},
        getToken: () => 't', alert: text => said.push(text), confirm: async () => confirmed,
        fetch: async (url, options) => {
            sent.push(JSON.parse(options.body));
            if (status === 0) throw new TypeError('offline');
            return { ok: status < 400, status };
        },
    });
    vm.runInContext(SOS, ctx);
    return { sent, said, sos: () => ctx.triggerSOS() };
}

test('Cancel sends no SOS', async () => {
    const p = page({ confirmed: false });
    await p.sos();
    assert.deepEqual(p.sent, []);
});

test('Confirm sends one SOS with a text note', async () => {
    const p = page({ confirmed: true });
    await Promise.all([p.sos(), p.sos()]);
    assert.equal(p.sent.length, 1);
    assert.equal(typeof p.sent[0].message, 'string');
    assert.match(p.said[0], /sent!/);
});

test('a failed SOS says so and can be sent again at once', async () => {
    for (const status of [0, 500]) {
        const p = page({ confirmed: true, status });
        await p.sos();
        assert.match(p.said[0], /NOT sent/);
        await p.sos();
        assert.equal(p.sent.length, 2);
    }
});

test('My Fees escapes what the server sends', () => {
    const fees = SRC.slice(SRC.indexOf('async function loadMyFees'), SRC.indexOf('window.loadMyFees'));
    assert.doesNotMatch(fees, /\$\{f\.(?:receipt_number|payment_mode|status)\}/);
});
