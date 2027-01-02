// Notifications and Friends: a request that fails is told in plain words.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'app/src/main/assets', f), 'utf8');

function page(fetchAnswer, online) {
    const list = { removeAttribute() {}, replaceChildren(note) { this.text = note.textContent; } };
    const document = {
        readyState: 'loading', addEventListener() {}, createElement: () => ({}),
        getElementById: id => (id === 'kambusNotificationList' ? list : null),
    };
    const window = { KambusAuth: { getToken: () => 't' }, addEventListener() {}, document };
    const ctx = vm.createContext({ window, document, navigator: { onLine: online }, localStorage: {}, console, setTimeout, fetch: fetchAnswer });
    ['kambus-ui.js', 'notification-center.js', 'route-change.js'].forEach(f => vm.runInContext(read(f), ctx));
    return { window, list };
}
const failed = async () => { throw new TypeError('Failed to fetch'); };
const badGateway = async () => ({ ok: false, status: 502, json: async () => { throw new SyntaxError('Unexpected token <'); } });
const NO_INTERNET = 'No internet. Check your mobile data or Wi-Fi.';
const NO_SERVER = "Can't reach Kambus. Try again in a moment.";

for (const [what, answer, online, words] of [
    ['no internet', failed, false, NO_INTERNET],
    ['no answer', failed, true, NO_SERVER],
    ['a 502 page', badGateway, true, NO_SERVER],
]) {
    test(`${what}: Notifications and Friends say so`, async () => {
        const { window, list } = page(answer, online);
        await window.KambusNotificationCenter.refresh();
        assert.equal(list.text, words);
        // friends.js shows the message of this error.
        await assert.rejects(window.KambusRouteChange.ask('/student/friends'), { message: words });
    });
}

test('what the server itself says is still shown', async () => {
    const { window, list } = page(async () => ({ ok: false, status: 403, json: async () => ({ detail: 'Not in your plan' }) }), true);
    await window.KambusNotificationCenter.refresh();
    assert.equal(list.text, 'Not in your plan');
    await assert.rejects(window.KambusRouteChange.ask('/student/friends'), { message: 'Not in your plan' });
});
