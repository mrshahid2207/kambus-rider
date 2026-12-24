// Friends: ask by roll number, both must accept. Friends see each other board
// (if shared) and can be added to group requests.
(function () {
    const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g,
        c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

    function listHtml(answer) {
        const person = (entry, small, buttons) => `<div class="gr-person"><div><b>${escapeHtml(entry.name || entry.roll_number)}</b>
            <span>${escapeHtml(small)}</span></div><div class="gr-acts">${buttons}</div></div>`;
        const button = (act, id, label, main = false) =>
            `<button type="button" class="gr-btn${main ? " is-main" : ""}" data-act="${act}" data-id="${Number(id)}">${label}</button>`;
        const incoming = (answer.incoming || []).map(entry => person(entry, entry.roll_number,
            button("accept", entry.id, "Accept", true) + button("decline", entry.id, "Decline")));
        const friends = (answer.friends || []).map(entry => person(entry, entry.boarding || "Does not share boarding",
            button("remove", entry.id, "Remove")));
        const outgoing = (answer.outgoing || []).map(entry => person(entry, "Waiting for their answer", button("takeback", entry.id, "Cancel")));
        return (incoming.length ? `<h4>Want to be your friend</h4>${incoming.join("")}` : "") +
            `<h4>Your friends</h4>${friends.join("") || `<p>No friends yet. Add one with the roll number.</p>`}` +
            (outgoing.length ? `<h4>You asked</h4>${outgoing.join("")}` : "");
    }

    const part = id => document.getElementById(id);

    function sheet() {
        let modal = part("friendsModal");
        if (modal) return modal;
        modal = document.createElement("div");
        modal.id = "friendsModal";
        modal.className = "hidden kambus-modal-backdrop";
        modal.style.zIndex = "2150";
        modal.innerHTML = `<div class="kx-sheet rc-sheet" role="dialog" aria-modal="true" aria-labelledby="friendsTitle">
            <h3 id="friendsTitle">Friends</h3>
            <p id="friendsMessage" class="rc-message" role="status"></p>
            <form id="friendsForm"><label for="friendRoll">Add a friend</label>
                <div class="gr-add"><input id="friendRoll" class="kx-input" type="text" autocapitalize="characters" autocomplete="off" maxlength="50" placeholder="Roll number" required>
                <button type="submit" class="gr-btn is-main">Ask</button></div></form>
            <div id="friendsList"></div>
            <label class="gr-share"><input type="checkbox" id="friendsShare"><span>Friends can see when I board the bus</span></label>
            <p class="gr-small">Boarding is known only when your pass is scanned.</p>
            <button type="button" id="friendsClose" class="rc-close">Close</button></div>`;
        document.body.appendChild(modal);
        modal.addEventListener("click", event => {
            if (event.target === modal || event.target.id === "friendsClose") return close();
            const button = event.target.closest?.("[data-act]");
            if (button) act(button);
        });
        modal.addEventListener("submit", event => {
            event.preventDefault();
            const roll = part("friendRoll").value.trim();
            if (roll) change("", { method: "POST", body: JSON.stringify({ roll_number: roll }) }, event.target.querySelector("button"))
                .then(done => { if (done) part("friendRoll").value = ""; });
        });
        part("friendsShare").addEventListener("change", event =>
            change("/sharing", { method: "PATCH", body: JSON.stringify({ share: event.target.checked }) }, event.target));
        return modal;
    }

    function close() {
        part("friendsModal")?.classList.add("hidden");
    }

    function say(message, bad = false) {
        part("friendsMessage").textContent = message;
        part("friendsMessage").classList.toggle("is-bad", bad);
        if (message) part("friendsMessage").scrollIntoView?.({ block: "nearest" });
    }

    // The dot on the dashboard icon: somebody waits for an answer.
    function showWaiting(answer) {
        const waiting = (answer.incoming || []).length;
        part("friendsBadge")?.classList.toggle("hidden", !waiting);
        part("friendsBtn")?.setAttribute("aria-label", waiting ? `Friends, ${waiting} waiting for your answer` : "Friends");
    }

    async function check() {
        if (window.KambusAuth?.getToken()) showWaiting(await window.KambusRouteChange.ask("/student/friends"));
    }

    let latest = 0;

    async function load() {
        const turn = ++latest;
        const answer = await window.KambusRouteChange.ask("/student/friends");
        if (turn !== latest) return;
        showWaiting(answer);
        part("friendsList").innerHTML = listHtml(answer);
        part("friendsShare").checked = answer.share_boarding;
    }

    async function change(path, options, button) {
        if (button.disabled) return false;
        button.disabled = true;
        try {
            const saved = await window.KambusRouteChange.ask(`/student/friends${path}`, options);
            await load().catch(() => {});
            say(saved.message);
            return true;
        } catch (error) {
            await load().catch(() => {});
            say(error.message, true);
            return false;
        } finally {
            button.disabled = false;
        }
    }

    async function act(button) {
        const id = Number(button.dataset.id);
        if (button.dataset.act === "accept") return change(`/${id}/accept`, { method: "POST" }, button);
        if (button.dataset.act === "remove" && !await confirm("Remove this friend? Neither of you sees the other any more.")) return;
        return change(`/${id}`, { method: "DELETE" }, button);
    }

    async function open() {
        sheet().classList.remove("hidden");
        say("");
        try {
            await load();
        } catch (error) {
            say(error.message, true);
        }
    }

    function refresh() {
        const modal = part("friendsModal");
        (modal && !modal.classList.contains("hidden") ? load() : check()).catch(() => {});
    }

    // After the dashboard itself, so the bus status is never held up.
    window.addEventListener?.("load", () => setTimeout(refresh, 3000));

    window.KambusFriends = { open, close, refresh, listHtml };
})();
