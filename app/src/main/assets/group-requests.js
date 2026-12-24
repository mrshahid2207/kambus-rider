// Group requests: one student writes, others agree, the office answers once.
(function () {
    const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g,
        c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const LABELS = { open: "Waiting for the office", accepted: "Accepted", declined: "Declined", expired: "Closed without an answer" };

    function students(count) {
        return `${Number(count)} student${Number(count) === 1 ? "" : "s"}`;
    }

    function card(request) {
        const open = request.status === "open";
        const button = !open ? "" : request.mine
            ? `<button type="button" class="gr-btn" data-act="leave" data-mine="1" data-id="${Number(request.id)}">Withdraw</button>`
            : request.agreed
                ? `<button type="button" class="gr-btn" data-act="leave" data-id="${Number(request.id)}">You agreed. Undo</button>`
                : `<button type="button" class="gr-btn is-main" data-act="agree" data-id="${Number(request.id)}">I agree</button>`;
        return `<article class="gr-card">
            <span class="gr-meta">${escapeHtml(request.mine ? "You" : request.author_name || "A student")} • ${escapeHtml(request.audience)}</span>
            <p class="gr-text">${escapeHtml(request.message)}</p>
            <span class="gr-state is-${escapeHtml(request.status)}">${escapeHtml(LABELS[request.status] || request.status)} • ${students(request.supporters)}</span>
            ${request.reply ? `<p class="gr-reply"><b>Office:</b> ${escapeHtml(request.reply)}</p>` : ""}${button}</article>`;
    }

    function formHtml(answer) {
        if (!answer.can_write) return `<p class="gr-hint">You can write a new one when your open request is answered or withdrawn.</p>`;
        const choices = [
            answer.bus_number && ["bus", `Bus ${answer.bus_number}`],
            answer.stop_name && ["stop", answer.stop_name],
            ["college", "Whole college"]
        ].filter(Boolean);
        return `<form id="groupRequestForm">
            <label for="groupRequestText">Ask for something together</label>
            <textarea id="groupRequestText" class="kx-textarea" rows="3" maxlength="300" placeholder="e.g. Please start the evening bus at 5:00" required></textarea>
            <fieldset><legend>Who can agree?</legend><div class="gr-choices">${choices.map(([value, label], i) =>
                `<label><input type="radio" name="audience" value="${value}"${i === 0 ? " checked" : ""}><span>${escapeHtml(label)}</span></label>`).join("")}</div></fieldset>
            <button type="submit" class="gr-btn is-main">Send group request</button></form>`;
    }

    function sheet() {
        let modal = document.getElementById("groupRequestsModal");
        if (modal) return modal;
        modal = document.createElement("div");
        modal.id = "groupRequestsModal";
        modal.className = "hidden kambus-modal-backdrop";
        modal.style.zIndex = "2150";
        modal.innerHTML = `<div class="kx-sheet rc-sheet" role="dialog" aria-modal="true" aria-labelledby="groupRequestsTitle">
            <h3 id="groupRequestsTitle">Group requests</h3>
            <p>Others agree, and the office answers once for everybody.</p>
            <p id="groupRequestsMessage" class="rc-message" role="status"></p>
            <div id="groupRequestsList"></div>
            <div id="groupRequestsNew"></div>
            <button type="button" id="groupRequestsClose" class="rc-close">Close</button></div>`;
        document.body.appendChild(modal);
        modal.addEventListener("click", event => {
            if (event.target === modal || event.target.id === "groupRequestsClose") return close();
            const button = event.target.closest?.("[data-act]");
            if (button) act(button);
        });
        modal.addEventListener("submit", event => {
            event.preventDefault();
            send(event.target);
        });
        return modal;
    }

    function close() {
        document.getElementById("groupRequestsModal")?.classList.add("hidden");
    }

    function say(message, bad = false) {
        const line = document.getElementById("groupRequestsMessage");
        line.textContent = message;
        line.classList.toggle("is-bad", bad);
        if (message) line.scrollIntoView?.({ block: "nearest" });
    }

    let latest = 0;

    async function load() {
        const turn = ++latest;
        const answer = await window.KambusRouteChange.ask("/student/group-requests");
        if (turn !== latest) return;
        const list = answer.group_requests || [];
        document.getElementById("groupRequestsList").innerHTML = list.map(card).join("") ||
            `<p class="gr-hint">No group requests yet.</p>`;
        // Never wipe what the student is typing.
        if (!document.getElementById("groupRequestText")?.value || !answer.can_write) {
            document.getElementById("groupRequestsNew").innerHTML = formHtml(answer);
        }
    }

    async function change(path, options, button) {
        if (button.disabled) return false;
        button.disabled = true;
        try {
            const saved = await window.KambusRouteChange.ask(path, options);
            if (options.body) document.getElementById("groupRequestForm")?.reset();
            await load().catch(() => {});
            say(saved.message);
        } catch (error) {
            await load().catch(() => {});
            say(error.message, true);
        } finally {
            button.disabled = false;
        }
    }

    async function act(button) {
        const leaving = button.dataset.act === "leave";
        if (button.dataset.mine && !await confirm("Withdraw this request? It disappears for everybody.")) return;
        await change(`/student/group-requests/${Number(button.dataset.id)}/agree`, { method: leaving ? "DELETE" : "POST" }, button);
    }

    async function send(form) {
        const message = form.querySelector("textarea").value.trim();
        if (!message) return say("Please write what you ask for.", true);
        const audience = form.querySelector("input[name=audience]:checked").value;
        await change("/student/group-requests", { method: "POST", body: JSON.stringify({ message, audience }) }, form.querySelector("button"));
    }

    async function open() {
        if (typeof window.hasEntitlement === "function" && !window.hasEntitlement("student_to_admin_query")) {
            window.showPlanUpgradePrompt("Group requests", "Premium", "Students ask the transport office for something together.");
            return;
        }
        sheet().classList.remove("hidden");
        say("");
        try {
            await load();
        } catch (error) {
            say(error.message, true);
        }
    }

    // A push arrived: show the news if the sheet is open.
    function refresh() {
        const modal = document.getElementById("groupRequestsModal");
        if (modal && !modal.classList.contains("hidden")) load().catch(() => {});
    }

    window.KambusGroupRequests = { open, close, refresh, card, formHtml };
})();
