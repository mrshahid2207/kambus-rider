const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ASSETS = path.join(__dirname, '..', 'app/src/main/assets');
const read = name => fs.readFileSync(path.join(ASSETS, name), 'utf8');

const plain = value => JSON.parse(JSON.stringify(value));

function extract(src, start) {
    const from = src.indexOf(start);
    assert.ok(from !== -1, `${start} must exist`);
    let depth = 0;
    for (let i = src.indexOf('{', src.indexOf(')', from)); i < src.length; i++) {
        if (src[i] === '{') depth++;
        if (src[i] === '}' && --depth === 0) return src.slice(from, i + 1);
    }
}

function profileForm({ email = 'a@x.com', password = '', current = '', gender = 'male', locked = true } = {}) {
    const fields = {
        profileEmail: { value: email }, profilePassword: { value: password },
        profileCurrentPassword: { value: current, focus() {} }, profileGender: { value: gender, disabled: locked },
        profileName: { value: 'A' }, profilePhone: { value: '9000000001' }, profileDept: { value: '' },
        profileCurrentPasswordRow: { classList: { toggle(_, hidden) { fields.rowHidden = hidden; } } },
        profileAlert: { className: '', textContent: '', scrollIntoView() {} }
    };
    const sent = [];
    const context = {
        window: {}, API_BASE: '', getToken: () => 't', console, setTimeout: fn => fn(), Boolean, JSON,
        cachedStudentProfile: { email: 'a@x.com', gender: 'male' }, signedOut: 0,
        executeStudentLogout: () => { context.signedOut += 1; },
        document: { getElementById: id => fields[id] || null },
        fetch: async (_, options) => { sent.push(JSON.parse(options.body)); return { ok: true, status: 200, json: async () => ({ sign_in_again: Boolean(password), profile: {} }) }; },
        loadDashboard: async () => {}, KambusNotify: undefined, showToast() {}, showNotification() {}
    };
    const src = read('student.js');
    vm.runInNewContext([
        extract(src, 'function showProfileMessage('),
        extract(src, 'window.updateCurrentPasswordField = function('),
        extract(src, 'window.submitStudentProfile = async function(')
    ].join(';\n'), context);
    return { context, fields, sent, submit: () => context.window.submitStudentProfile({ preventDefault() {} }) };
}

for (const change of [{ password: 'new-one' }, { email: 'b@x.com' }]) {
    test(`current password is asked for: ${Object.keys(change)}`, async () => {
        const empty = profileForm(change);
        await empty.submit();
        assert.equal(empty.fields.rowHidden, false);
        assert.equal(empty.sent.length, 0);
        assert.match(empty.fields.profileAlert.textContent, /current password/);

        const filled = profileForm({ ...change, current: 'old-one' });
        await filled.submit();
        assert.equal(filled.sent[0].current_password, 'old-one');
        assert.equal(filled.context.signedOut, change.password ? 1 : 0);
    });
}

test('other details need no password, and a locked gender is not sent', async () => {
    const form = profileForm();
    await form.submit();
    assert.equal(form.fields.rowHidden, true);
    assert.equal(form.sent[0].current_password, undefined);
    assert.equal(form.sent[0].gender ?? null, null);
});

test('a college nobody has placed is left off the map', () => {
    const src = read('student.js');
    const context = { COLLEGE_LOCATION: { latitude: 18, longitude: 79 }, updateCollegeMarker() {}, Number };
    vm.runInNewContext(extract(src, 'function collegePoints(') + extract(src, 'function applyCollegeLocation('), context);
    context.applyCollegeLocation(undefined);
    assert.deepEqual(plain(context.collegePoints()), [{ latitude: 18, longitude: 79 }]);
    context.applyCollegeLocation(null);
    assert.deepEqual(plain(context.collegePoints()), []);
    context.applyCollegeLocation({ latitude: 17.4, longitude: 78.5 });
    assert.deepEqual(plain(context.collegePoints()), [{ latitude: 17.4, longitude: 78.5 }]);
});
