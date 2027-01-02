// A tapped notification opens its screen for students and for parents.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = name => fs.readFileSync(path.join(__dirname, '..', 'app/src/main/assets', name), 'utf8');
const STUDENT = read('student.js'), PARENT = read('parent.js');

test('student: each type opens its screen', () => {
    const did = [];
    const say = name => () => did.push(name);
    let layers = 2;
    const window = {
        KambusFriends: { open: say('friends') }, KambusGroupRequests: { open: say('groups') }, openPermanentStopModal: say('stop'),
        kambusHandleBack: () => { did.push('back'); return layers-- > 0; }, scrollTo: say('top'),
    };
    vm.runInNewContext(STUDENT.slice(STUDENT.indexOf('const HOME_NOTIFICATIONS')), {
        window, Set, loadMyFees: say('fees'), openDriverPollsModal: say('polls'), loadStudentBus: say('bus'),
    });
    const open = type => { did.length = 0; return [window.kambusOpenNotification(type), ...did]; };
    assert.deepEqual(open('fee_assigned'), [true, 'fees']);
    assert.deepEqual(open('fee_payment'), [true, 'fees']);
    assert.deepEqual(open('friends'), [true, 'friends']);
    assert.deepEqual(open('group_request'), [true, 'groups']);
    assert.deepEqual(open('driver_complaint_poll'), [true, 'polls']);
    assert.deepEqual(open('permanent_stop_rejected'), [true, 'stop']);
    assert.deepEqual(open('bus_changed'), [true, 'back', 'back', 'back', 'top', 'bus']);
    for (const type of ['bus_near', 'no_bus_day']) {
        layers = 0;
        assert.deepEqual(open(type), [true, 'back', 'top', 'bus']);
    }
    assert.deepEqual(open('announcement'), [false]);
});

function parent(children) {
    const did = [];
    const ctx = vm.createContext({
        window: { KambusFees: { close() {} } }, linkedChildren: [], historyFilterChildId: 'all', did,
        fetchMyChildren: async () => { ctx.linkedChildren = children; }, setTimeout: f => f(),
        switchTab: tab => did.push(`${tab} ${ctx.historyFilterChildId}`),
        openFees: index => did.push(`fees ${index}`), focusChildOnMap: index => did.push(`map ${index}`),
    });
    vm.runInContext(PARENT.slice(PARENT.indexOf('const LIVE_NOTIFICATIONS'), PARENT.indexOf('window.parentApp = {')), ctx);
    return async (type, payload = {}) => {
        did.length = 0;
        ctx.historyFilterChildId = 'all';
        return [await ctx.window.kambusOpenNotification(type, payload), ...did];
    };
}

test('parent: the right child is shown', async () => {
    const open = parent([{ id: 70, bus_id: 1 }, { id: 71, bus_id: 2 }]);
    assert.deepEqual(await open('fee_payment', { student_id: '71' }), [true, 'live all', 'fees 1']);
    assert.deepEqual(await open('scan_drop', { student_id: 71 }), [true, 'history 71']);
    assert.deepEqual(await open('delay_alert', { bus_id: '2' }), [true, 'live all', 'map 1']);
    assert.deepEqual(await open('announcement'), [false]);
});

test('parent: a child who is no longer linked opens no wrong child', async () => {
    const open = parent([{ id: 70, bus_id: null }, { id: 71, bus_id: 2 }]);
    assert.deepEqual(await open('sos_alert', { student_id: 99 }), [true, 'live all']);
    assert.deepEqual(await open('fee_payment', { student_id: 99 }), [true, 'live all']);
    assert.deepEqual(await open('scan_boarding', { student_id: 99 }), [true, 'history all']);
    assert.deepEqual(await open('delay_alert', {}), [true, 'live all']);
});

test('parent: an only child needs no id, but another child’s id is not theirs', async () => {
    const open = parent([{ id: 70, bus_id: 1 }]);
    assert.deepEqual(await open('fee_payment'), [true, 'live all', 'fees 0']);
    assert.deepEqual(await open('fee_payment', { student_id: 99 }), [true, 'live all']);
});
