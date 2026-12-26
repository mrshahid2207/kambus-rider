// The fee list on the student page (My Fees) and the parent page (a child's fees).
(function () {
    "use strict";

    const COLORS = { paid: "#059669", pending: "#d97706", partial: "#2563eb", overdue: "#dc2626", waived: "#6b7280" };
    const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    const rupees = amount => "₹" + Number(amount || 0).toLocaleString("en-IN");
    const note = (text, color = "#6b7280") => `<p style="text-align:center;color:${color};padding:20px">${escapeHtml(text)}</p>`;

    // Opens in the phone's browser, where it can be printed, saved as PDF or shared.
    function receipt(payment, base) {
        const returned = payment.refunded_amount > 0 ? ` · ${rupees(payment.refunded_amount)} returned` : "";
        return `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:8px;padding-top:8px;border-top:1px solid #e2e8f0">
            <p style="font-size:12px;color:#1e3a5f;min-width:0;overflow-wrap:anywhere"><b>${rupees(payment.amount)}</b>${payment.mode ? ` · ${escapeHtml(payment.mode)}` : ""}${returned}<br><span style="font-size:11px;color:#6b7280">${escapeHtml(payment.receipt_number)}${payment.is_test ? " · TEST" : ""}</span></p>
            <a href="${escapeHtml(base + payment.receipt_path)}" style="flex-shrink:0;font-size:12px;font-weight:600;color:#fff;background:#1e3a5f;border-radius:8px;padding:8px 12px;text-decoration:none">Open receipt</a>
        </div>`;
    }

    function card(fee, today, base = "") {
        const payments = fee.payments || [];
        const late = (fee.status === "pending" || fee.status === "partial") && fee.due_date && fee.due_date < today;
        const status = late ? "overdue" : fee.status;
        const color = COLORS[status] || COLORS.waived;
        const small = (text, shade = "#6b7280") => `<p style="font-size:11px;color:${shade}">${escapeHtml(text)}</p>`;
        return `<div style="background:#f8fafc;border-radius:10px;padding:12px;border-left:4px solid ${color}">
            <div style="display:flex;justify-content:space-between;align-items:start;gap:12px">
                <div style="min-width:0">
                    <p style="font-size:14px;font-weight:600;color:#1e3a5f">${rupees(fee.amount)}</p>
                    ${fee.plan_name ? small(fee.plan_name) : ""}
                    ${small(`Due: ${fee.due_date || "-"}`)}
                    ${fee.receipt_number && !payments.length ? small(`Receipt: ${fee.receipt_number}`) : ""}
                </div>
                <div style="text-align:right;flex-shrink:0">
                    <span style="font-size:11px;font-weight:700;text-transform:uppercase;color:${color}">${escapeHtml(status)}</span>
                    ${fee.paid_amount > 0 ? small(`Paid: ${rupees(fee.paid_amount)}`, "#059669") : ""}
                    ${fee.status === "partial" ? small(`Left: ${rupees(fee.amount - fee.paid_amount)}`, "#b45309") : ""}
                    ${fee.payment_mode && !payments.length ? small(fee.payment_mode) : ""}
                </div>
            </div>
            ${payments.map(payment => receipt(payment, base)).join("")}
        </div>`;
    }

    let latest = 0;

    // Fills #myFeesList and shows #myFeesModal.
    async function open(path, { token, base }) {
        const modal = document.getElementById("myFeesModal");
        const list = document.getElementById("myFeesList");
        if (!modal || !list) return;
        const request = ++latest;
        modal.classList.remove("hidden");
        list.innerHTML = note("Loading…");
        let html;
        try {
            if (!token) throw new Error("Please sign in again.");
            const response = await fetch(base + path, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
            if (!response.ok) throw new Error("Couldn’t load the fees. Please try again in a few minutes.");
            const fees = await response.json();
            const now = new Date();
            const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
            html = fees.length ? fees.map(fee => card(fee, today, base)).join("") : note("No bus fees yet.");
        } catch (error) {
            html = note(error instanceof TypeError ? "Couldn’t reach KAMBUS. Check your internet and try again." : error.message, "#dc2626");
        }
        if (request === latest) list.innerHTML = html;  // not a slow answer about another child
    }

    window.KambusFees = { open, close: () => document.getElementById("myFeesModal")?.classList.add("hidden") };
})();
