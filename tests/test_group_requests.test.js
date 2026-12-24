// Group requests: what each student can tap, and that text is escaped.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const main = path.join(__dirname, "../app/src/main");
const read = name => fs.readFileSync(path.join(main, "assets", name), "utf8");
const context = { window: {}, document: {} };
vm.runInNewContext(read("group-requests.js"), context);
const { card, formHtml } = context.window.KambusGroupRequests;
const request = { id: 3, message: "<img src=x>", author_name: "Asha", status: "open", mine: false, students: [{ name: "Asha", roll_number: "B1" }, { name: "<i>Ravi", roll_number: "B2" }] };

test("the writer withdraws, a member leaves, nothing once answered", () => {
    assert.match(card(request), /data-act="leave" data-id="3">Leave this group/);
    assert.match(card({ ...request, mine: true }), /data-mine="1" data-id="3">Withdraw/);
    const answered = card({ ...request, status: "accepted", reply: "<b>Yes" });
    assert.ok(!answered.includes("data-act") && answered.includes("&lt;b&gt;Yes"));
    const html = card(request);
    assert.ok(html.includes("2 students in this group") && html.includes("&lt;i&gt;Ravi (B2)") && !html.includes("<img"));
});

test("complaints say what they are about and that action was taken", () => {
    const html = card({ ...request, kind: "complaint", about: "Driver <Ravi>, Bus 4", status: "accepted" });
    assert.ok(html.includes("Complaint • Driver &lt;Ravi&gt;, Bus 4") && html.includes("Action taken"));
});

test("people are chosen from friends, and only what may be sent is offered", () => {
    const both = { can_write: { request: true, complaint: true } };
    const html = formHtml(both, [{ student_id: 5, name: "<b>Ravi" }]);
    assert.match(html, /type="checkbox" name="friend" value="5"/);
    assert.ok(html.includes("&lt;b&gt;Ravi") && html.includes('value="complaint"'));
    assert.ok(!formHtml({ can_write: { request: true, complaint: false } }, [{ student_id: 5, name: "R" }]).includes('value="complaint"'));
    assert.match(formHtml(both, []), /data-act="friends">Add friends/);
    assert.ok(!formHtml({ can_write: { request: false, complaint: false } }, []).includes("<form"));
});

test("the friends list shows who asks, who boarded, and escapes names", () => {
    const scope = { window: {}, document: {} };
    vm.runInNewContext(read("friends.js"), scope);
    const html = scope.window.KambusFriends.listHtml({
        incoming: [{ id: 1, name: "<i>Asha", roll_number: "B1" }], outgoing: [{ id: 2, roll_number: "B2" }],
        friends: [{ id: 3, name: "Ravi", boarding: "On Bus 4 since 8:10 AM" }, { id: 4, name: "Meena", boarding: null }]
    });
    assert.ok(html.includes("&lt;i&gt;Asha") && html.includes("On Bus 4 since 8:10 AM") && html.includes("Does not share boarding"));
    assert.match(html, /data-act="accept" data-id="1"/);
    assert.match(html, /data-act="takeback" data-id="2"/);
});

test("the back button closes both sheets", () => {
    const html = read("student.html");
    assert.ok(html.includes('["routeChangeModal"') && html.includes('["groupRequestsModal"') && html.includes('["friendsModal"'));
    assert.ok(fs.readFileSync(path.join(main, "java/com/example/kambus/MainActivity.kt"), "utf8").includes("'routeChangeModal'"));
});

test("the friends icon on the dashboard shows a dot only while somebody waits", async () => {
    assert.match(read("student.html"), /id="friendsBtn"[^>]*KambusFriends\.open\(\)/);
    const hidden = {};
    let incoming = [{ id: 1 }];
    const scope = {
        window: { KambusAuth: { getToken: () => "t" }, KambusRouteChange: { ask: async () => ({ incoming }) } },
        document: { getElementById: id => id === "friendsModal" ? null : { classList: { toggle: (_, off) => { hidden[id] = off; } }, setAttribute() {} } }
    };
    vm.runInNewContext(read("friends.js"), scope);
    scope.window.KambusFriends.refresh();
    await new Promise(setImmediate);
    assert.strictEqual(hidden.friendsBadge, false);
    incoming = [];
    scope.window.KambusFriends.refresh();
    await new Promise(setImmediate);
    assert.strictEqual(hidden.friendsBadge, true);
});
