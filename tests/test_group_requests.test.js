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
const request = { id: 3, message: "<img src=x>", audience: "Bus 4", author_name: "Asha", supporters: 2, status: "open", mine: false, agreed: false };

test("agree, undo, withdraw, and nothing once answered", () => {
    assert.match(card(request), /data-act="agree" data-id="3">I agree/);
    assert.match(card({ ...request, agreed: true }), /data-act="leave" data-id="3">You agreed/);
    assert.match(card({ ...request, mine: true, agreed: true }), /data-mine="1"[^>]*>Withdraw/);
    const answered = card({ ...request, status: "accepted", reply: "<b>Yes" });
    assert.ok(!answered.includes("data-act") && answered.includes("&lt;b&gt;Yes"));
    assert.ok(!card(request).includes("<img"));
});

test("only choices the student has are offered", () => {
    const html = formHtml({ can_write: true, bus_number: null, stop_name: "Alankar" });
    assert.ok(!html.includes('value="bus"'));
    assert.match(html, /value="stop" checked/);
    assert.ok(!formHtml({ can_write: false }).includes("<form"));
});

test("the back button closes both sheets", () => {
    const html = read("student.html");
    assert.ok(html.includes('["routeChangeModal"') && html.includes('["groupRequestsModal"'));
    assert.ok(fs.readFileSync(path.join(main, "java/com/example/kambus/MainActivity.kt"), "utf8").includes("'routeChangeModal'"));
});
