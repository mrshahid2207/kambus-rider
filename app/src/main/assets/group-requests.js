// Group requests and complaints: friends send the office one, the office answers once.
(function () {
    const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g,
        c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const LABELS = { open: "Waiting for the office", accepted: "Accepted", declined: "Declined", expired: "Closed without an answer" };

    function students(count) {
        return `${Number(count)} student${Number(count) === 1 ? "" : "s"}`;
    }

    function card(request) {
        const members = request.students || [];
        return `<article class="gr-card">
            <span class="gr-meta">${request.kind === "complaint" ? `Complaint${request.about ? ` • ${escapeHtml(request.about)}` : ""}` : "Request"} • ${request.mine ? "sent by you" : `sent by ${escapeHtml(request.author_name || "a student")}`}</span>
            <p class="gr-text">${escapeHtml(request.message)}</p>
            <span class="gr-state is-${escapeHtml(request.status)}">${escapeHtml(request.kind === "complaint" && request.status === "accepted" ? "Action taken" : LABELS[request.status] || request.status)}</span>
            ${request.reply ? `<p class="gr-reply"><b>Office:</b> ${escapeHtml(request.reply)}</p>` : ""}
            <details><summary>${students(members.length)} in this group</summary><ul>${members.map(member =>
                `<li>${escapeHtml(member.name || "Student")} (${escapeHtml(member.roll_number)})</li>`).join("")}</ul></details>
            ${request.status === "open" ? `<button type="button" class="gr-btn" data-act="leave"${request.mine ? ` data-mine="1"` : ""} data-id="${Number(request.id)}">${request.mine ? "Withdraw" : "Leave this group"}</button>` : ""}</article>`;
    }

    function choices(name, type, options, checked) {
        return `<div class="gr-choices">${options.map(([value, label]) =>
            `<label><input type="${type}" name="${name}" value="${escapeHtml(value)}"${value === checked ? " checked" : ""}><span>${escapeHtml(label)}</span></label>`).join("")}</div>`;
    }

    function formHtml(answer, friends) {
        const kinds = [["request", "Request"], ["complaint", "Complaint"]].filter(([kind]) => answer.can_write[kind]);
        if (!kinds.length) return `<p class="gr-hint">You can send a new one when your open ones are answered or withdrawn.</p>`;
        if (!friends.length) {
            return `<p class="gr-hint">Add friends first. Then you can send the office a request or complaint together.</p>
                <button type="button" class="gr-btn is-main" data-act="friends">Add friends</button>`;
        }
        return `<form id="groupRequestForm">
            <fieldset><legend>What do you send?</legend>${choices("kind", "radio", kinds, kinds[0][0])}</fieldset>
            <fieldset id="groupRequestAbout"><legend>What is it about?</legend>${choices("about", "radio",
                [["driver", "Driver"], ["bus", "Bus"], ["other", "Something else"]], "other")}</fieldset>
            <label for="groupRequestText">Write it here</label>
            <textarea id="groupRequestText" class="kx-textarea" rows="3" maxlength="300" required></textarea>
            <fieldset><legend>Which friends are in it?</legend>${choices("friend", "checkbox", friends.map(friend => [friend.student_id, friend.name]))}</fieldset>
            <button type="button" class="gr-link" data-act="friends">Add more friends</button>
            <button type="submit" class="gr-btn is-main">Send to the office</button></form>`;
    }

    function showKind() {
        const kind = document.querySelector("#groupRequestForm input[name=kind]:checked")?.value;
        if (!kind) return;
        document.getElementById("groupRequestAbout").classList.toggle("hidden", kind !== "complaint");
        document.getElementById("groupRequestText").placeholder = kind === "complaint"
            ? "e.g. The bus skips our stop in the evening" : "e.g. Please start the evening bus at 5:00";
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
            <p>Ask or complain together with friends. The office answers once, for all of you.</p>
            <p id="groupRequestsMessage" class="rc-message" role="status"></p>
            <div id="groupRequestsList"></div>
            <div id="groupRequestsNew"></div>
            <button type="button" id="groupRequestsClose" class="rc-close">Close</button></div>`;
        document.body.appendChild(modal);
        modal.addEventListener("click", event => {
            if (event.target === modal || event.target.id === "groupRequestsClose") return close();
            const button = event.target.closest?.("[data-act]");
            if (button?.dataset.act === "friends") {
                close();
                window.KambusFriends.open();
            } else if (button) act(button);
        });
        modal.addEventListener("change", event => {
            if (event.target.name === "kind") showKind();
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
        const [answer, people] = await Promise.all([
            window.KambusRouteChange.ask("/student/group-requests"), window.KambusRouteChange.ask("/student/friends")]);
        if (turn !== latest) return;
        const list = answer.group_requests || [];
        document.getElementById("groupRequestsList").innerHTML = list.map(card).join("") ||
            `<p class="gr-hint">No group requests yet.</p>`;
        // Never wipe what the student is typing.
        if (!document.getElementById("groupRequestText")?.value) {
            document.getElementById("groupRequestsNew").innerHTML = formHtml(answer, people.friends || []);
            showKind();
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
        const question = button.dataset.mine ? "Withdraw this for the whole group?" : "Leave this group? It goes on with the others.";
        if (!await confirm(question)) return;
        await change(`/student/group-requests/${Number(button.dataset.id)}/leave`, { method: "POST" }, button);
    }

    async function send(form) {
        const message = form.querySelector("textarea").value.trim();
        const friendIds = [...form.querySelectorAll("input[name=friend]:checked")].map(box => Number(box.value));
        if (!message) return say("Please write what it is about.", true);
        if (!friendIds.length) return say("Tap at least one friend.", true);
        const picked = name => form.querySelector(`input[name=${name}]:checked`).value;
        await change("/student/group-requests", {
            method: "POST", body: JSON.stringify({ message, kind: picked("kind"), about: picked("about"), friend_ids: friendIds })
        }, form.querySelector("button[type=submit]"));
    }

    async function open() {
        if (typeof window.hasEntitlement === "function" && !window.hasEntitlement("student_to_admin_query")) {
            window.showPlanUpgradePrompt("Group requests", "Premium", "Several students ask the transport office together.");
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
