// The bus drives another route: what the student and parent read and can tap.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const assets = path.join(__dirname, "../app/src/main/assets");
const read = name => fs.readFileSync(path.join(assets, name), "utf8");
const context = { window: {}, document: {} };
vm.runInNewContext(read("route-change.js"), context);
const { text, optionsHtml } = context.window.KambusRouteChange;
const change = { id: 1, bus_id: 4, bus_number: "4", start_date: "2026-12-25", end_date: "2026-12-25", must_choose: true, choice: null };

test("the dashboard line says what to do", () => {
    assert.strictEqual(text(null), "");
    assert.match(text(change), /Bus 4 takes another route on 25 Dec\. Tap to choose/);
    assert.match(text({ ...change, end_date: "2026-12-27", must_choose: false }), /25 Dec – 27 Dec\. It still comes to your stop/);
    assert.match(text({ ...change, must_choose: false, choice: { bus_number: "9", stop_name: "Alankar" } }), /You chose Bus 9, Alankar/);
});

test("both kinds of choices are shown and names are escaped", () => {
    const html = optionsHtml({
        route_change: { ...change, choice: { bus_number: "9", stop_name: "Alankar" } },
        stops: [{ stop_id: 7, name: "<b>Gate</b>", distance_km: 1.2 }],
        other_buses: [{ bus_id: 9, bus_number: "9", stop_id: 3, stop_name: "Alankar" }]
    });
    assert.match(html, /data-bus="4" data-stop="7"/);
    assert.match(html, /is-chosen" data-bus="9" data-stop="3"/);
    assert.ok(!html.includes("<b>Gate</b>"));
    assert.match(html, /1\.2 km/);
});

test("both pages load the chooser before they use it", () => {
    for (const page of ["student", "parent"]) {
        const html = read(`${page}.html`);
        assert.ok(html.indexOf("route-change.js") > 0 && html.indexOf("route-change.js") < html.indexOf(`src="${page}.js"`));
    }
    assert.match(read("student.html"), /id="routeChangeNote"/);
});
