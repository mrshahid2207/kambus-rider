// "Register here" is there only while the server says that students may register themselves.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'app/src/main/assets/index.html'), 'utf8');
const cut = (from, to) => {
    const start = HTML.indexOf(from), end = HTML.indexOf(to, start);
    assert.ok(start >= 0 && end > start, from);
    return HTML.slice(start, end);
};

function signInPage(answer, storage = {}) {
    const row = { style: { display: HTML.match(/id="signupLinkRow"[^>]*display: (\w+)/)[1] } };
    const asked = [];
    const context = vm.createContext({
        API_BASE: 'https://api', t: key => key, hideLoginError() {}, currentRole: 'student',
        localStorage: { getItem: key => storage[key] ?? null },
        document: { getElementById: id => (id === 'signupLinkRow' ? row : null) },
        fetch: async url => { asked.push(url); if (answer instanceof Error) throw answer; return answer; },
    });
    vm.runInContext(cut('let studentSignupOpen', '/* Language Bottom Sheet'), context);
    return { context, asked, shown: () => row.style.display !== 'none' };
}
const colleges = (...open) => ({ ok: true, json: async () => open.map((student_signup, i) => ({ id: i + 1, student_signup })) });

test('hidden until the server says it is open', async () => {
    const page = signInPage(colleges(true, false));
    assert.equal(page.shown(), false, 'hidden before any script runs');
    page.context.setRole('student');
    assert.equal(page.shown(), false, 'and until the answer is there');
    await page.context.askIfSignupIsOpen();
    assert.deepEqual(page.asked, ['https://api/auth/campuses']);
    assert.equal(page.shown(), true);
    page.context.setRole('parent');
    assert.equal(page.shown(), false);
    page.context.setRole('student');
    assert.equal(page.shown(), true);
});

for (const [name, answer] of [
    ['closed', colleges(false, false)],
    ['an older server that does not say', colleges(undefined)],
    ['an error', { ok: false, json: async () => ({ detail: 'no' }) }],
    ['an unexpected answer', { ok: true, json: async () => ({}) }],
    ['no internet', new TypeError('Failed to fetch')],
]) {
    test(`stays hidden on every change of role: ${name}`, async () => {
        const page = signInPage(answer);
        await page.context.askIfSignupIsOpen();
        for (const role of ['student', 'parent', 'student']) {
            page.context.setRole(role);
            assert.equal(page.shown(), false, role);
        }
    });
}

test('never for a school', async () => {
    const page = signInPage(colleges(true), { kambus_campus_type: 'School' });
    await page.context.askIfSignupIsOpen();
    assert.equal(page.shown(), false);
});

test('the page asks when it opens', () => {
    assert.match(cut('document.addEventListener("DOMContentLoaded"', 'function showLoginError'), /askIfSignupIsOpen\(\)/);
});

test('"Registration is closed" does not open the window for the code', () => {
    const context = vm.createContext({});
    vm.runInContext(cut('function readableDetail', 'function getPendingVerifyEmail'), context);
    assert.equal(context.isEmailNotVerifiedError('Registration is closed. Please ask the transport office to add you.'), false);
    assert.equal(context.isEmailNotVerifiedError('Your email is not verified yet. Please verify your email with the OTP verification code.'), true);
});
