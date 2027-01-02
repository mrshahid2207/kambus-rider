// The bus drives another route for some days.
// Says so on the dashboard and lets the student or parent choose another stop
// or bus for those days. Used by student.html and parent.html.
(function () {
    const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g,
        c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

    function day(value) {
        const [year, month, date] = String(value || "").split("-").map(Number);
        return year ? new Date(year, month - 1, date).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "";
    }

    function when(change) {
        return change.start_date === change.end_date ? `on ${day(change.start_date)}` : `${day(change.start_date)} – ${day(change.end_date)}`;
    }

    // One line for the dashboard, "" when there is nothing to say.
    function text(change) {
        if (!change) return "";
        const first = `Bus ${change.bus_number} takes another route ${when(change)}`;
        if (change.must_choose) return `${first}. Tap to choose your stop`;
        if (change.choice) return `${first}. You chose Bus ${change.choice.bus_number}, ${change.choice.stop_name}`;
        return `${first}. It still comes to your stop`;
    }

    function optionsHtml(answer) {
        const change = answer.route_change;
        const chosen = change.choice || {};
        const option = (bus, busNumber, stopId, stopName, small) => {
            const picked = chosen.bus_number === busNumber && chosen.stop_name === stopName;
            return `<button type="button" class="rc-option${picked ? " is-chosen" : ""}" data-bus="${Number(bus)}" data-stop="${Number(stopId)}">
                <b>${escapeHtml(stopName)}</b><span>${escapeHtml(small)}${picked ? " • Your choice" : ""}</span></button>`;
        };
        const stops = (answer.stops || []).map(stop => option(change.bus_id, change.bus_number, stop.stop_id, stop.name,
            stop.distance_km == null ? `Bus ${change.bus_number}` : `Bus ${change.bus_number} • ${stop.distance_km} km from your usual stop`));
        const others = (answer.other_buses || []).map(bus => option(bus.bus_id, bus.bus_number, bus.stop_id, bus.stop_name, `Bus ${bus.bus_number}`));
        return (others.length ? `<h4>Keep your usual stop, take another bus</h4>${others.join("")}` : "") +
            (stops.length ? `<h4>Stay on Bus ${escapeHtml(change.bus_number)}, choose another stop</h4>${stops.join("")}` : "");
    }

    function sheet() {
        let modal = document.getElementById("routeChangeModal");
        if (modal) return modal;
        modal = document.createElement("div");
        modal.id = "routeChangeModal";
        modal.className = "hidden kambus-modal-backdrop";
        modal.style.zIndex = "2150";
        modal.innerHTML = `<div class="kx-sheet rc-sheet" role="dialog" aria-modal="true" aria-labelledby="routeChangeTitle">
            <h3 id="routeChangeTitle">Choose your stop</h3>
            <p id="routeChangeText"></p>
            <div id="routeChangeOptions"></div>
            <p id="routeChangeMessage" class="rc-message" role="status"></p>
            <button type="button" id="routeChangeClose" class="rc-close">Close</button></div>`;
        document.body.appendChild(modal);
        modal.addEventListener("click", event => {
            if (event.target === modal || event.target.id === "routeChangeClose") modal.classList.add("hidden");
        });
        return modal;
    }

    async function ask(path, options = {}) {
        const base = window.API_BASE || window.KAMBUS_API_BASE || "https://kambus-backend.onrender.com";
        const response = await fetch(base + path, {
            ...options,
            headers: { "Content-Type": "application/json", "Authorization": `Bearer ${window.KambusAuth.getToken()}` }
        }).catch(() => null);
        const data = await response?.json().catch(() => null);
        if (!data) throw new Error(window.KambusUI.noAnswerText());
        if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : "This did not work. Please try again.");
        return data;
    }

    async function open({ studentId = null, onSaved = null } = {}) {
        const modal = sheet();
        const part = id => modal.querySelector("#" + id);
        const say = (message, bad = false) => {
            part("routeChangeMessage").textContent = message;
            part("routeChangeMessage").classList.toggle("is-bad", bad);
        };
        modal.classList.remove("hidden");
        part("routeChangeText").textContent = "Loading…";
        part("routeChangeOptions").replaceChildren();
        say("");

        const load = async () => {
            const answer = await ask(`/student/route-change${studentId ? `?student_id=${encodeURIComponent(studentId)}` : ""}`);
            const change = answer.route_change;
            if (!change) {
                part("routeChangeText").textContent = "The bus drives its usual route. Your usual stop applies.";
                part("routeChangeOptions").replaceChildren();
                return;
            }
            const needed = change.must_choose || change.choice;
            part("routeChangeTitle").textContent = needed ? "Choose your stop" : "Other bus route";
            part("routeChangeText").textContent = `Bus ${change.bus_number} takes ${change.route_name || "another route"} ${when(change)}.` +
                (change.note ? ` ${change.note}` : "") +
                (needed ? ` It does not come to ${answer.usual_stop_name || "your usual stop"}. After that, your usual stop comes back.` : " It still comes to your stop.");
            part("routeChangeOptions").innerHTML = needed ? optionsHtml(answer) : "";
            part("routeChangeOptions").querySelectorAll(".rc-option").forEach(button => {
                button.onclick = () => choose(change, button);
            });
        };

        const choose = async (change, button) => {
            const buttons = [...part("routeChangeOptions").querySelectorAll("button")];
            if (buttons.some(b => b.disabled)) return;
            buttons.forEach(b => { b.disabled = true; });
            say("Saving…");
            try {
                const saved = await ask(`/student/route-change/${Number(change.id)}/choose`, {
                    method: "POST",
                    body: JSON.stringify({ bus_id: Number(button.dataset.bus), stop_id: Number(button.dataset.stop), student_id: studentId ? Number(studentId) : null })
                });
                say(`Saved: ${saved.message}`);
                Promise.resolve(onSaved?.(saved)).catch(() => {});
                await load().catch(() => {});
            } catch (error) {
                await load().catch(() => {});
                say(error.message, true);
            } finally {
                part("routeChangeOptions").querySelectorAll("button").forEach(b => { b.disabled = false; });
            }
        };

        try {
            await load();
        } catch (error) {
            part("routeChangeText").textContent = "";
            say(error.message, true);
        }
    }

    window.KambusRouteChange = { text, optionsHtml, open, ask };
})();
