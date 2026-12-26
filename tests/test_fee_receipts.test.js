// Every payment of a bus fee has its own receipt, opened in the browser.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FEES = fs.readFileSync(path.join(__dirname, '..', 'app/src/main/assets/fees.js'), 'utf8');

async function shown(fees) {
    const list = { innerHTML: '' };
    const modal = { classList: { add() {}, remove() {} } };
    const window = {};
    vm.runInContext(FEES, vm.createContext({
        window, TypeError, Date, document: { getElementById: id => id === 'myFeesList' ? list : modal },
        fetch: async () => ({ ok: true, json: async () => fees }),
    }));
    await window.KambusFees.open('/student/my-fees', { token: 't', base: 'https://server' });
    return list.innerHTML;
}

const fee = { id: 1, amount: 6000, status: 'partial', due_date: '2099-01-01', paid_amount: 2500, receipt_number: 'OLD-1', payment_mode: 'Cash' };
const payment = { amount: 2500, mode: 'UPI <online>', receipt_number: 'BUS-2026-00001', receipt_path: '/receipts/abc', refunded_amount: 0 };

test('each payment links to its receipt on the server', async () => {
    const html = await shown([{ ...fee, payments: [payment, { ...payment, receipt_path: '/receipts/def', refunded_amount: 500 }] }]);
    assert.match(html, /href="https:\/\/server\/receipts\/abc"/);
    assert.match(html, /href="https:\/\/server\/receipts\/def"/);
    assert.match(html, /₹500 returned/);
    assert.match(html, /UPI &lt;online&gt;/);
    assert.doesNotMatch(html, /OLD-1/);
});

test('a payment from before receipts existed still shows its number', async () => {
    for (const payments of [undefined, []]) {
        const html = await shown([{ ...fee, payments }]);
        assert.match(html, /Receipt: OLD-1/);
        assert.doesNotMatch(html, /Open receipt/);
    }
});
