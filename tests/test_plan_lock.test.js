// What the college's plan does not include: a small lock, and a message a student understands.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../app/src/main/assets/student.js"), "utf8");
const part = source.slice(source.indexOf("function hasEntitlement("), source.indexOf("window.hasEntitlement = hasEntitlement;"));

function page(features) {
    const buttons = {}, told = [];
    for (const id of ["btnWaitRequest", "btnTemporaryStop", "drawerRequestAdmin", "drawerGroupRequests"]) {
        const attributes = {};
        buttons[id] = { attributes, setAttribute: (k, v) => { attributes[k] = v; }, removeAttribute: k => { delete attributes[k]; } };
    }
    const context = { campusEntitlements: { features }, document: { getElementById: id => buttons[id] || null }, KambusNotify: { notify: one => told.push(one) } };
    vm.createContext(context);
    vm.runInContext(part, context);
    return { context, told, locked: () => Object.keys(buttons).filter(id => "data-plan-locked" in buttons[id].attributes) };
}

test("only what the plan lacks is locked, and a better plan unlocks it at once", () => {
    const { context, locked } = page(["live_gps_tracking"]);
    context.applyStudentFeatureGating();
    assert.deepEqual(locked(), ["btnWaitRequest", "btnTemporaryStop", "drawerRequestAdmin", "drawerGroupRequests"]);
    context.campusEntitlements.features = ["wait_request", "temporary_stop_change"];
    context.applyStudentFeatureGating();
    assert.deepEqual(locked(), ["drawerRequestAdmin", "drawerGroupRequests"]);
    context.campusEntitlements.features.push("student_to_admin_query");
    context.applyStudentFeatureGating();
    assert.deepEqual(locked(), []);
});

test("the message names no plan and says whom to ask", () => {
    const { context, told } = page([]);
    context.showPlanUpgradePrompt("Wait Request");
    assert.equal(told[0].title, "Wait Request is not available");
    assert.match(told[0].message, /ask your transport office/);
    assert.doesNotMatch(told[0].title + told[0].message, /Top|Premium|Allow students/);
});

test("the stop change form does not open when the plan lacks it", () => {
    const selector = fs.readFileSync(path.join(__dirname, "../app/src/main/assets/stop-selector.js"), "utf8");
    const open = selector.slice(selector.indexOf("Say so before the form is filled in"), selector.indexOf('document.getElementById("stopSelectorModal")', selector.indexOf("Say so before the form is filled in")));
    assert.match(open, /hasEntitlement\("temporary_stop_change"\)[\s\S]*return;/);
    assert.ok(!open.includes('"permanent"'));
});
