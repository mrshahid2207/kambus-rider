// SOS and My Fees, run as the student page runs them: kambus-ui.js makes
// confirm() return a Promise, so an unanswered dialog must not send anything.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'app/src/main/assets/student.js'), 'utf8');
const SOS = SRC.slice(SRC.indexOf('let _sosCooldown'), SRC.indexOf('window.triggerSOS'));

function page({ confirmed, status = 200, answer = {} }) {
    const sent = [], said = [], asked = [];
    const ctx = vm.createContext({
        API_BASE: '', console: { error() {} }, setTimeout() {}, navigator: {},
        getToken: () => 't', alert: text => said.push(text), confirm: async text => { asked.push(text); return confirmed; },
        fetch: async (url, options) => {
            sent.push(JSON.parse(options.body));
            if (status === 0) throw new TypeError('offline');
            return { ok: status < 400, status, json: async () => { if (answer === null) throw new SyntaxError('cut off'); return answer; } };
        },
    });
    vm.runInContext(SOS, ctx);
    return { sent, said, asked, sos: () => ctx.triggerSOS() };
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
    assert.match(p.said[0], /^SOS sent\./);
});

test('the SOS names only the people who were told', async () => {
    const office = 'SOS sent. Your college office has been told.';
    for (const [answer, text] of [
        [{ parents_told: 0 }, office],
        [{ parents_told: 1 }, `${office} Your parent has been told too.`],
        [{ parents_told: 2 }, `${office} Your parents have been told too.`],
        [{}, office], [null, office], // an older server, an answer cut off halfway
    ]) {
        const p = page({ confirmed: true, answer });
        await p.sos();
        assert.deepEqual(p.asked, ['Send an SOS alert to your college office?']);
        assert.deepEqual(p.said, [text]);
    }
    const again = page({ confirmed: true, status: 429 });
    await again.sos();
    assert.deepEqual(again.said, ['SOS already sent. Your college office has been told.']);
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

// ── The fee list, shared by the student page and the parent page ──
const FEES = fs.readFileSync(path.join(__dirname, '..', 'app/src/main/assets/fees.js'), 'utf8');

function feePage(answer) {
    const list = { innerHTML: '' }, shown = new Set(['hidden']), asked = [];
    const modal = { classList: { add: c => shown.add(c), remove: c => shown.delete(c) } };
    const window = {};
    vm.runInNewContext(FEES, {
        window, Date, TypeError,
        document: { getElementById: id => ({ myFeesModal: modal, myFeesList: list })[id] },
        fetch: async url => { asked.push(url); return answer(url); },
    });
    return { list, shown, asked, open: p => window.KambusFees.open(p, { token: 't', base: 'https://x' }) };
}
const ok = fees => ({ ok: true, json: async () => fees });

test('the fee list shows plan, balance and overdue, and escapes text', async () => {
    const p = feePage(() => ok([{ amount: 5000, paid_amount: 2000, status: 'partial', due_date: '2020-01-01', plan_name: '<b>Sem</b>', receipt_number: '<i>' }]));
    await p.open('/student/my-fees');
    assert.equal(p.shown.has('hidden'), false);
    assert.match(p.list.innerHTML, /overdue/);
    assert.match(p.list.innerHTML, /Left: ₹3,000/);
    assert.match(p.list.innerHTML, /&lt;b&gt;Sem/);
    assert.doesNotMatch(p.list.innerHTML, /<b>|<i>/);
});

test('a slow answer about one child does not replace the next child’s fees', async () => {
    let release;
    const p = feePage(url => url.endsWith('/1') ? new Promise(done => { release = () => done(ok([{ amount: 111, status: 'pending' }])); }) : ok([{ amount: 222, status: 'pending' }]));
    const first = p.open('/parent/child-fees/1');
    await p.open('/parent/child-fees/2');
    release();
    await first;
    assert.match(p.list.innerHTML, /₹222/);
});

test('a failed load says so', async () => {
    const p = feePage(() => ({ ok: false, status: 500 }));
    await p.open('/student/my-fees');
    assert.match(p.list.innerHTML, /Couldn’t load/);
});

test('both pages have the fee sheet and load fees.js before their own script', () => {
    for (const page of ['student', 'parent']) {
        const html = fs.readFileSync(path.join(__dirname, '..', `app/src/main/assets/${page}.html`), 'utf8');
        assert.match(html, /id="myFeesList"/);
        assert.ok(html.indexOf('src="fees.js"') > 0 && html.indexOf('src="fees.js"') < html.indexOf(`src="${page}.js"`), page);
    }
    const parent = fs.readFileSync(path.join(__dirname, '..', 'app/src/main/assets/parent.js'), 'utf8');
    assert.match(parent, /\/parent\/child-fees\//);
});
