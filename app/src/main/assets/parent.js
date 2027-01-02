// ========================================================================
// KAMBUS - Parent Portal: Multi-Child Live Tracking & Attendance History
// ========================================================================

(function () {
    "use strict";

    // --------------------------------------------------------------------
    // Configuration & Constants
    // --------------------------------------------------------------------
    const API_BASE = window.KAMBUS_API_BASE ||
        (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
            ? "http://127.0.0.1:8000"
            : "https://kambus-backend.onrender.com");

    // 8 distinct, accessible color themes for linked children
    const CHILD_PALETTE = [
        {
            id: "blue",
            name: "Blue",
            primary: "#2F6690",
            secondary: "#1d4ed8",
            bgLight: "#eff6ff",
            border: "#bfdbfe",
            text: "#173541",
            badgeBg: "#dbeafe",
            badgeText: "#1e40af"
        },
        {
            id: "emerald",
            name: "Emerald",
            primary: "#256B4C",
            secondary: "#047857",
            bgLight: "#ecfdf5",
            border: "#a7f3d0",
            text: "#065f46",
            badgeBg: "#d1fae5",
            badgeText: "#065f46"
        },
        {
            id: "amber",
            name: "Amber",
            primary: "#9A6A12",
            secondary: "#b45309",
            bgLight: "#fffbeb",
            border: "#fde68a",
            text: "#92400e",
            badgeBg: "#fef3c7",
            badgeText: "#92400e"
        },
        {
            id: "purple",
            name: "Purple",
            primary: "#6B5B95",
            secondary: "#6d28d9",
            bgLight: "#f5f3ff",
            border: "#ddd6fe",
            text: "#5b21b6",
            badgeBg: "#ede9fe",
            badgeText: "#5b21b6"
        },
        {
            id: "rose",
            name: "Rose",
            primary: "#A8485A",
            secondary: "#be123c",
            bgLight: "#fff1f2",
            border: "#fecdd3",
            text: "#9f1239",
            badgeBg: "#ffe4e6",
            badgeText: "#9f1239"
        },
        {
            id: "teal",
            name: "Teal",
            primary: "#2E7D7A",
            secondary: "#0f766e",
            bgLight: "#f0fdfa",
            border: "#99f6e4",
            text: "#115e59",
            badgeBg: "#ccfbf1",
            badgeText: "#115e59"
        },
        {
            id: "orange",
            name: "Orange",
            primary: "#B5562B",
            secondary: "#c2410c",
            bgLight: "#fff7ed",
            border: "#fed7aa",
            text: "#9a3412",
            badgeBg: "#ffedd5",
            badgeText: "#9a3412"
        },
        {
            id: "indigo",
            name: "Indigo",
            primary: "#4F5D95",
            secondary: "#4338ca",
            bgLight: "#eef2ff",
            border: "#c7d2fe",
            text: "#3730a3",
            badgeBg: "#e0e7ff",
            badgeText: "#3730a3"
        }
    ];

    function getChildColor(index) {
        return CHILD_PALETTE[index % CHILD_PALETTE.length];
    }

    // --------------------------------------------------------------------
    // State Management
    // --------------------------------------------------------------------
    let parentData = null;
    let linkedChildren = [];
    let busLocations = {}; // bus_id -> location object; missing while requests fail
    let childrenRequest = 0;
    let childrenLoad = null; // the request on its way
    // The map starts on a fixed default view; it is fitted to the children's
    // buses and stops once, when they are first known. After that the parent
    // stays in control of the view.
    let hasFittedInitialView = false;
    let tripHistoryData = null;
    let activeTab = "live"; // "live" | "history"
    let historyFilterChildId = "all";
    let pollTimer = null;
    let expandedChildIds = new Set();
    let selectedChildIndex = null;

    // Leaflet map objects
    let map = null;
    let busMarkers = {}; // bus_id -> L.Marker
    let stopMarkers = {}; // child_id -> L.Marker
    let routePolylines = {}; // child_id -> L.Polyline
    const trafficLayers = {};   // bus id -> slow stretches on the map

    // --------------------------------------------------------------------
    // Utility Functions
    // --------------------------------------------------------------------
    // Token access lives in kambus-auth.js (KambusAuth).
    function getToken() {
        return window.KambusAuth.getToken();
    }

    function getRole() {
        return localStorage.getItem("kambus_role");
    }

    function escapeHtml(str) {
        return String(str ?? "").replace(/[&<>"']/g, c => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;"
        })[c]);
    }

    function formatBusLabel(busNumberOrId) {
        if (!busNumberOrId || busNumberOrId === "Unassigned") return "Bus Unassigned";
        const str = String(busNumberOrId).trim();
        return str.toLowerCase().startsWith("bus") ? str : `Bus ${str}`;
    }

    function distanceInMetres(lat1, lon1, lat2, lon2) {
        const toRad = deg => (deg * Math.PI) / 180;
        const R = 6371000;
        const dLat = toRad(lat2 - lat1);
        const dLon = toRad(lon2 - lon1);
        const a = Math.sin(dLat / 2) ** 2 +
                  Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
        return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    function formatTime(isoStr) {
        if (!isoStr) return "--";
        try {
            const d = new Date(isoStr);
            if (isNaN(d.getTime())) return isoStr;
            return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        } catch (e) {
            return isoStr;
        }
    }

    function formatDate(dateStr) {
        if (!dateStr) return "--";
        try {
            const d = new Date(dateStr);
            if (isNaN(d.getTime())) return dateStr;
            return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
        } catch (e) {
            return dateStr;
        }
    }

    // --------------------------------------------------------------------
    // Authentication & Session
    // --------------------------------------------------------------------
    function checkAuth() {
        const token = getToken();
        const role = getRole();
        if (!token || role !== "parent") {
            showLoginView();
            return false;
        }
        return true;
    }

    function showLoginView() {
        const loginView = document.getElementById("parentLoginView");
        const zeroView = document.getElementById("zeroChildrenView");
        const liveView = document.getElementById("liveTrackingView");
        const historyView = document.getElementById("tripHistoryView");
        const tabBar = document.getElementById("parentTabBar");

        if (loginView) loginView.classList.remove("hidden");
        if (zeroView) zeroView.classList.add("hidden");
        if (liveView) liveView.classList.add("hidden");
        if (historyView) historyView.classList.add("hidden");
        if (tabBar) tabBar.classList.add("hidden");

        const headerName = document.getElementById("headerParentName");
        if (headerName) headerName.textContent = "Please sign in";

        if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
        }
    }

    function hideLoginView() {
        const loginView = document.getElementById("parentLoginView");
        const tabBar = document.getElementById("parentTabBar");
        if (loginView) loginView.classList.add("hidden");
        if (tabBar) tabBar.classList.remove("hidden");
    }

    async function handleLoginForm(event) {
        event.preventDefault();
        const errEl = document.getElementById("parentLoginError");
        const submitBtn = document.getElementById("btnParentSignIn");
        const phoneOrId = document.getElementById("loginPhoneOrId")?.value.trim();
        const password = document.getElementById("loginPassword")?.value;
        const rememberMe = document.getElementById("loginRememberMe")?.checked;

        if (errEl) {
            errEl.classList.add("hidden");
            errEl.textContent = "";
        }

        if (!phoneOrId || !password) {
            if (errEl) {
                errEl.textContent = "Please enter both Phone / Login ID and password.";
                errEl.classList.remove("hidden");
            }
            return;
        }

        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.innerHTML = `<span>Signing in...</span>`;
        }

        try {
            const res = await fetch(`${API_BASE}/auth/login/rider`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    identifier: phoneOrId,
                    password: password
                })
            });

            const data = await res.json();
            if (!res.ok) {
                throw new Error(data.detail || "Invalid login credentials. Please try again.");
            }

            if (!data.access_token || data.role !== "parent") {
                throw new Error("Invalid parent session received from server.");
            }

            window.KambusAuth.setToken(data.access_token);
            localStorage.setItem("kambus_role", data.role);
            localStorage.setItem("kambus_user_id", data.user_id || "");

            if (window.AndroidSession && typeof window.AndroidSession.saveSession === "function") {
                try {
                    window.AndroidSession.saveSession(data.access_token, data.role, String(data.user_id || ""), null);
                } catch (_) {}
            }

            if (rememberMe) {
                localStorage.setItem("kambus_remember", "true");
                localStorage.setItem("kambus_saved_identifier", phoneOrId);
                localStorage.setItem("kambus_saved_role", "parent");
            }

            hideLoginView();
            await registerDeviceToken();
            await initApp();

            if (typeof notifyUser === "function") {
                notifyUser("ok", "Welcome", "Signed in successfully.");
            }

        } catch (err) {
            if (errEl) {
                errEl.textContent = err.message;
                errEl.classList.remove("hidden");
            }
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.innerHTML = `<span>Sign In</span><svg class="w-4 h-4" aria-hidden="true"><use href="icons.svg#icon-arrow-right"/></svg>`;
            }
        }
    }

    function togglePasswordVisible() {
        const input = document.getElementById("loginPassword");
        const icon = document.getElementById("loginEyeIcon");
        if (!input || !icon) return;
        const isPassword = input.type === "password";
        input.type = isPassword ? "text" : "password";
        icon.innerHTML = `<use href="icons.svg#icon-${isPassword ? 'eye-slash' : 'eye'}"/>`;
    }

    async function logout() {
        if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
        }
        const token = getToken();
        if (token) {
            try {
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), 1800);
                await fetch(`${API_BASE}/auth/logout`, {
                    method: "POST",
                    headers: {
                        "Authorization": `Bearer ${token}`,
                        "Content-Type": "application/json"
                    },
                    signal: controller.signal,
                    keepalive: true
                }).catch(() => {});
                clearTimeout(timeoutId);
            } catch (_) {}
        }
        window.KambusAuth.clearToken();
        const keysToRemove = [
            "kambus_role",
            "kambus_user_id",
            "kambus_parent_device_token",
            "kambus_office_phone",
            "role",
            "user_id"
        ];
        for (const k of keysToRemove) {
            try { localStorage.removeItem(k); } catch (_) {}
        }
        try { sessionStorage.clear(); } catch (_) {}
        if (window.AndroidSession && typeof window.AndroidSession.clearSession === "function") {
            try {
                window.AndroidSession.clearSession();
            } catch (_) {}
        }
        window.location.replace("index.html");
    }

    // --------------------------------------------------------------------
    // Device Token Registration (Push Notifications)
    // --------------------------------------------------------------------
    // Only the phone's real FCM token is ever sent. Earlier versions invented a
    // "parent-web-..." id when none was available; saving it overwrote the real
    // token the Android app had registered, so boarding alerts stopped arriving.
    function getNativePushToken() {
        try {
            if (window.AndroidSession && typeof window.AndroidSession.getFcmToken === "function") {
                return window.AndroidSession.getFcmToken() || null;
            }
            if (window.AndroidInterface && typeof window.AndroidInterface.getDeviceToken === "function") {
                return window.AndroidInterface.getDeviceToken() || null;
            }
        } catch (e) {}
        return null;
    }

    async function registerDeviceToken() {
        try { localStorage.removeItem("kambus_parent_device_token"); } catch (e) {}
        const token = getToken();
        if (!token) return;
        const deviceToken = getNativePushToken();
        if (!deviceToken) return;  // browser, or Firebase hasn't issued a token yet

        try {
            await fetch(`${API_BASE}/parent/device-token`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${token}`
                },
                body: JSON.stringify({ device_token: deviceToken })
            });
        } catch (e) {
            // Silently continue if device token fails
        }
    }

    // --------------------------------------------------------------------
    // Leaflet Map Initialization
    // --------------------------------------------------------------------
    function initMap() {
        if (map) return;
        const mapContainer = document.getElementById("map");
        if (!mapContainer || typeof L === "undefined") return;

        // Default map centre
        map = L.map("map", {
            zoomControl: false,
            attributionControl: false
        }).setView([17.51, 78.52], 13);

        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
            maxZoom: 19
        }).addTo(map);
    }

    // Keeps markers clear of what sits on top of the map: the locate/refresh
    // buttons on the right and the children's name chips along the bottom.
    const MAP_FIT_PADDING = { paddingTopLeft: [40, 50], paddingBottomRight: [80, 90] };

    function fitAllMarkers() {
        if (!map) return;
        const latLngs = [];

        // Collect all bus locations
        Object.values(busLocations).forEach(loc => {
            if (loc && Number.isFinite(Number(loc.latitude)) && Number.isFinite(Number(loc.longitude))) {
                latLngs.push([Number(loc.latitude), Number(loc.longitude)]);
            }
        });

        // Collect all children stop locations
        linkedChildren.forEach(child => {
            if (Number.isFinite(Number(child.stop_latitude)) && Number.isFinite(Number(child.stop_longitude))) {
                latLngs.push([Number(child.stop_latitude), Number(child.stop_longitude)]);
            }
        });

        if (latLngs.length === 1) {
            map.setView(latLngs[0], 15);
        } else if (latLngs.length > 1) {
            map.fitBounds(L.latLngBounds(latLngs), { ...MAP_FIT_PADDING, maxZoom: 16 });
        }
    }

    function focusChildOnMap(childIndex) {
        selectedChildIndex = childIndex;
        document.querySelectorAll(".pd-card").forEach((el, i) => el.classList.toggle("sel", i === childIndex));
        if (!map) return;
        const child = linkedChildren[childIndex];
        if (!child) return;

        const points = [];
        const busLoc = child.bus_id ? busLocations[child.bus_id] : null;

        if (busLoc && Number.isFinite(Number(busLoc.latitude))) {
            points.push([Number(busLoc.latitude), Number(busLoc.longitude)]);
        }
        if (Number.isFinite(Number(child.stop_latitude))) {
            points.push([Number(child.stop_latitude), Number(child.stop_longitude)]);
        }

        if (points.length === 1) {
            map.setView(points[0], 16);
        } else if (points.length > 1) {
            map.fitBounds(L.latLngBounds(points), { ...MAP_FIT_PADDING, maxZoom: 16 });
        }

        // Open bus marker popup if available
        if (child.bus_id && busMarkers[child.bus_id]) {
            busMarkers[child.bus_id].openPopup();
        }
    }

    // --------------------------------------------------------------------
    // Custom Marker Icons (Child Color Coded)
    // --------------------------------------------------------------------
    function createBusMarkerIcon(color, busNumber, childNames) {
        const namesLabel = childNames.length > 1 ? `${childNames.length} children` : (childNames[0] || "");
        return L.divIcon({
            className: "leaflet-div-icon",
            html: `
                <div style="position:relative;display:flex;flex-direction:column;align-items:center;">
                    <div class="bus-marker-bubble" style="background:${color.primary};border:2px solid #ffffff;">
                        <svg style="width:13px;height:13px;fill:none;stroke:currentColor;stroke-width:2.2;" viewBox="0 0 24 24"><use href="icons.svg#icon-bus"/></svg>
                        <span>Bus ${escapeHtml(busNumber || '')}</span>
                    </div>
                    <div class="bus-marker-arrow" style="border-top:6px solid ${color.primary};"></div>
                    <span style="font-size:12px;font-weight:700;background:rgba(255,255,255,0.95);color:${color.text};padding:1px 6px;border-radius:4px;border:1px solid ${color.border};box-shadow:0 2px 4px rgba(0,0,0,0.1);margin-top:2px;max-width:90px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                        ${escapeHtml(namesLabel)}
                    </span>
                </div>
            `,
            iconSize: [90, 52],
            iconAnchor: [45, 26],
            popupAnchor: [0, -26]
        });
    }

    function createStopMarkerIcon(color, stopName, childName) {
        return L.divIcon({
            className: "leaflet-div-icon",
            html: `
                <div style="position:relative;display:flex;flex-direction:column;align-items:center;">
                    <div class="stop-marker-bubble" style="border-color:${color.primary};color:${color.primary};">
                        <svg style="width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:2.2;" viewBox="0 0 24 24"><use href="icons.svg#icon-map-pin"/></svg>
                    </div>
                    <span style="font-size:12px;font-weight:700;background:rgba(255,255,255,0.95);color:#173541;padding:1px 5px;border-radius:3px;border:1px solid #CBD6D9;box-shadow:0 1px 3px rgba(0,0,0,0.08);margin-top:2px;max-width:80px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                        ${escapeHtml(stopName || childName + "'s Stop")}
                    </span>
                </div>
            `,
            iconSize: [80, 44],
            iconAnchor: [40, 22],
            popupAnchor: [0, -22]
        });
    }

    function hasValidCoords(loc) {
        return Boolean(
            loc &&
            loc.latitude !== null &&
            loc.latitude !== undefined &&
            loc.longitude !== null &&
            loc.longitude !== undefined &&
            loc.latitude !== "" &&
            loc.longitude !== "" &&
            Number.isFinite(Number(loc.latitude)) &&
            Number.isFinite(Number(loc.longitude)) &&
            !(Number(loc.latitude) === 0 && Number(loc.longitude) === 0)
        );
    }

    // --------------------------------------------------------------------
    // ETA Calculation (Matching student ETA math)
    // --------------------------------------------------------------------
    function connectionProblem() {
        return navigator.onLine === false
            ? ["No internet", "Check your mobile data or Wi-Fi"]
            : ["Can't reach Kambus", "Trying again…"];
    }

    function tripIsOn(busLoc) {
        return busLoc?.active_trip === true || busLoc?.signal_lost === true;
    }

    // Why there is no live bus on a child's card: [big text, small text].
    function noLiveBus(busLoc, child) {
        if (!child.bus_id) return ["No bus assigned yet", "Contact the transport office"];
        if (!busLoc) return connectionProblem();
        const seenAt = Date.parse(busLoc.last_seen?.timestamp);
        if (busLoc.signal_lost === true && Number.isFinite(seenAt)) {
            return ["Bus offline", `${window.KambusEta.lastSeenLabel(seenAt)}. No signal from the driver's phone`];
        }
        if (tripIsOn(busLoc)) return ["Trip has started", "No signal from the driver's phone yet"];
        if (child.no_bus_today) return ["No bus today", `Reason: ${child.no_bus_today.reason}`];
        return ["Bus is not running", "Live location starts with the next trip"];
    }

    function calculateEta(busLoc, child) {
        if (!hasValidCoords(busLoc)) {
            const [etaText, subText] = noLiveBus(busLoc, child);
            return { etaText, subText, isLive: false, distanceText: "--" };
        }

        if (child.stop_latitude == null || child.stop_longitude == null || !Number.isFinite(Number(child.stop_latitude))) {
            return {
                etaText: "Stop coordinates unassigned",
                subText: "Contact school admin",
                isLive: false,
                distanceText: "--"
            };
        }

        const distanceM = distanceInMetres(
            Number(busLoc.latitude),
            Number(busLoc.longitude),
            Number(child.stop_latitude),
            Number(child.stop_longitude)
        );

        const distanceText = distanceM >= 1000
            ? `${(distanceM / 1000).toFixed(1)} km`
            : `${Math.round(distanceM)} m`;

        if (distanceM <= 150) {
            return {
                etaText: "Arriving at stop now",
                subText: `${distanceText} away • ${child.stop_name || 'Assigned Stop'}`,
                isLive: true,
                distanceText: distanceText
            };
        }

        let speedKmh = Number(busLoc.speed);
        if (!Number.isFinite(speedKmh) || speedKmh < 5) {
            speedKmh = 25; // default urban school bus speed in km/h
        }

        // No route line on the parent screen, so estimate road distance from the
        // straight line (shared helper in eta-engine.js) and clamp the speed.
        const etaLib = window.KambusEta;
        const trafficEta = window.KambusTraffic?.stopEta(busLoc.traffic, child.stop_id) ?? null;
        const minutes = trafficEta !== null ? trafficEta : etaLib
            ? etaLib.etaMinutes(distanceM * etaLib.ROAD_FACTOR, speedKmh, 0)
            : Math.max(1, Math.ceil(distanceM / ((speedKmh * 1000) / 60)));

        return {
            etaText: `~${minutes} min`,
            subText: `${distanceText} away • Heading to ${child.stop_name || 'Stop'}`,
            isLive: true,
            distanceText: distanceText
        };
    }

    // --------------------------------------------------------------------
    // GPS Signal Freshness & Status
    // --------------------------------------------------------------------
    function getGpsStatus(busLoc, child) {
        if (!child.bus_id || !hasValidCoords(busLoc)) {
            return {
                dotClass: "gps-dot-unavailable",
                label: "unavailable",
                textClass: "gps-text-unavailable",
                subText: "Waiting for driver signal"
            };
        }

        const timestamp = busLoc.timestamp;
        const locationTime = timestamp ? Date.parse(timestamp) : NaN;
        if (!Number.isFinite(locationTime)) {
            return {
                dotClass: "gps-dot-unavailable",
                label: "unavailable",
                textClass: "gps-text-unavailable",
                subText: "Waiting for driver signal"
            };
        }

        const now = Date.now();
        const ageMs = now - locationTime;
        const GPS_STALE_AFTER_MS = 90 * 1000;
        const isStale = ageMs > GPS_STALE_AFTER_MS;

        const eta = calculateEta(busLoc, child);

        if (isStale) {
            const lastSeen = window.KambusEta
                ? window.KambusEta.lastSeenLabel(locationTime, now)
                : "Last updated earlier";
            return {
                dotClass: "gps-dot-stale",
                label: "bus offline",
                textClass: "gps-text-stale",
                subText: eta.isLive ? `${lastSeen} • ${eta.distanceText} from stop` : lastSeen
            };
        }

        return {
            dotClass: "gps-dot-live live-pulse-dot",
            label: "Live location",
            textClass: "gps-text-live",
            subText: eta.isLive ? `${eta.etaText} • ${eta.distanceText}` : "Tracking active"
        };
    }

    function toggleCard(cardKey) {
        const keyStr = String(cardKey);
        const cardEl = document.getElementById(`childCard-${keyStr}`);
        if (!cardEl) return;

        const isExpanded = expandedChildIds.has(keyStr);
        if (isExpanded) {
            expandedChildIds.delete(keyStr);
            cardEl.classList.remove("expanded");
            cardEl.querySelector(".child-card-expandable")?.classList.remove("expanded");
            cardEl.querySelector(".child-card-chevron")?.classList.remove("rotate-180");
            cardEl.setAttribute("aria-expanded", "false");
        } else {
            expandedChildIds.add(keyStr);
            cardEl.classList.add("expanded");
            cardEl.querySelector(".child-card-expandable")?.classList.add("expanded");
            cardEl.querySelector(".child-card-chevron")?.classList.add("rotate-180");
            cardEl.setAttribute("aria-expanded", "true");
        }
    }

    // --------------------------------------------------------------------
    // Data Loading: Children & Live Bus Locations
    // --------------------------------------------------------------------
    async function fetchMyChildren() {
        const token = getToken();
        if (!token) return;
        const request = ++childrenRequest;
        const thisLoad = childrenLoad = { at: Date.now() };

        try {
            const res = await fetch(`${API_BASE}/parent/my-children`, {
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${token}`
                }
            });

            if (res.status === 401) {
                logout();
                return;
            }

            const data = await res.json();
            if (request !== childrenRequest) return;  // a newer request is on its way
            if (!res.ok) throw new Error(data.detail || "Failed to load linked children.");

            parentData = data.parent || {};
            linkedChildren = (Array.isArray(data.children) ? data.children : []).map(child => ({
                ...child,
                id: child.student_id || child.id,
                bus_id: child.bus_id || child.bus_status?.bus_id || null,
                bus_number: child.bus_number || child.bus_status?.bus_number || null,
                route_name: child.route_name || child.bus_status?.route_name || null
            }));

            // Update header info
            const headerName = document.getElementById("headerParentName");
            if (headerName) {
                headerName.textContent = parentData.name ? parentData.name : "Parent Portal";
            }
            const countBadge = document.getElementById("childrenCountBadge");
            if (countBadge) countBadge.textContent = String(linkedChildren.length);
            const tabBadge = document.getElementById("tabBadgeChildrenCount");
            if (tabBadge) tabBadge.textContent = String(linkedChildren.length);

            // Handle zero children state
            if (linkedChildren.length === 0) {
                renderZeroChildrenState();
                return;
            }

            // Normal state: linked children present
            document.getElementById("zeroChildrenView")?.classList.add("hidden");
            document.getElementById(activeTab === "live" ? "liveTrackingView" : "tripHistoryView")?.classList.remove("hidden");

            initMap();
            renderMapLegend();
            await fetchAllBusLocations();
            if (request !== childrenRequest) return;
            renderChildrenCards();
            updateMapVisuals();

        } catch (err) {
            if (request !== childrenRequest) return;
            console.error("fetchMyChildren error:", err);
            // Old minutes are no longer true: the cards say that the connection is missing.
            busLocations = {};
            if (!parentData || linkedChildren.length > 0) renderChildrenCards();
            updateMapVisuals();
        } finally {
            if (childrenLoad === thisLoad) childrenLoad = null;
        }
    }

    function renderZeroChildrenState() {
        document.getElementById("liveTrackingView")?.classList.add("hidden");
        document.getElementById("tripHistoryView")?.classList.add("hidden");
        const zeroView = document.getElementById("zeroChildrenView");
        if (zeroView) zeroView.classList.remove("hidden");

        const nameEl = document.getElementById("zeroParentName");
        const phoneEl = document.getElementById("zeroParentPhone");
        const idEl = document.getElementById("zeroParentId");

        if (nameEl) nameEl.textContent = parentData?.name || "--";
        if (phoneEl) phoneEl.textContent = parentData?.phone || "--";
        if (idEl) idEl.textContent = parentData?.id ? `P-${parentData.id}` : "--";
    }

    async function fetchAllBusLocations() {
        const token = getToken();
        if (!token || linkedChildren.length === 0) return;

        // Collect unique bus IDs
        const uniqueBusIds = [...new Set(linkedChildren.map(c => c.bus_id).filter(Boolean))];
        // Forget buses no linked child rides any more (e.g. after a bus change).
        Object.keys(busLocations).forEach(id => {
            if (!uniqueBusIds.some(b => String(b) === id)) delete busLocations[id];
        });

        await Promise.all(uniqueBusIds.map(async busId => {
            let loc = null;
            try {
                const res = await fetch(`${API_BASE}/buses/${busId}/location`, {
                    headers: {
                        "Content-Type": "application/json",
                        "Authorization": `Bearer ${token}`
                    }
                });
                if (res.ok) {
                    loc = await res.json();
                }
            } catch (e) {
                // The card says that the connection is missing
            }
            if (loc) busLocations[busId] = loc;
            else delete busLocations[busId];
        }));
    }

    // --------------------------------------------------------------------
    // Rendering: Multi-Child Cards
    // --------------------------------------------------------------------
    function statusPill(child, isOff, busLoc) {
        const s = child.live_status;
        if (s === "on_bus") return ["on", "On the bus"];
        if (s === "dropped" || s === "dropped_off") return ["drop", "Dropped off"];
        if (isOff) return ["off", "Not travelling"];
        if (child.bus_id && !busLoc) return ["idle", "Checking…"];
        if (s === "bus_en_route" || tripIsOn(busLoc)) return ["way", "Bus on the way"];
        if (child.no_bus_today) return ["idle", "No bus"];
        return ["idle", child.live_status_label || "Scheduled"];
    }

    // How close the bus is, over the last 20 minutes of its approach.
    function journeyLine(etaText) {
        const n = String(etaText).match(/\d+/);
        const mins = n ? Math.min(20, Number(n[0])) : /arriv|now|here/i.test(etaText) ? 0 : 20;
        const p = ((1 - mins / 20) * 0.88).toFixed(2);
        return `<div class="journey" style="--p:${p}" aria-hidden="true"><span class="journey-bus"><svg><use href="icons.svg#icon-bus"/></svg></span><span class="journey-end"><svg><use href="icons.svg#icon-map-pin"/></svg></span></div>`;
    }

    function renderChildrenCards() {
        const container = document.getElementById("childrenCardsContainer");
        if (!container) return;
        if (!parentData) {
            const [title, line] = connectionProblem();
            container.innerHTML = `<div class="pd-empty"><b>${escapeHtml(title)}</b>${escapeHtml(line)}</div>`;
            return;
        }
        if (linkedChildren.length === 0) {
            container.innerHTML = `<div class="pd-empty"><b>No linked children</b>Ask the transport office to link your child.</div>`;
            return;
        }
        container.innerHTML = linkedChildren.map((child, index) => {
            const cardKey = String(child.id || index);
            const color = getChildColor(index);
            const busLoc = child.bus_id ? busLocations[child.bus_id] : null;
            const eta = calculateEta(busLoc, child);
            const gps = getGpsStatus(busLoc, child);
            const isOff = child.is_travelling_today === false || child.live_status === "not_travelling";
            const [pillCls, pillText] = statusPill(child, isOff, busLoc);
            const etaBlock = isOff
                ? `<div class="pd-eta idle"><b>Skipping today's trip</b></div>`
                : gps.label === "bus offline"
                    ? `<div class="pd-eta idle"><b>Bus offline</b><small>${escapeHtml(gps.subText)}</small></div>`
                : eta.isLive
                    ? `<div class="pd-eta"><b>${escapeHtml(eta.etaText)}</b><small>${escapeHtml(eta.subText)}</small>${journeyLine(eta.etaText)}</div>`
                    : `<div class="pd-eta idle"><b>${escapeHtml(eta.etaText)}</b><small>${escapeHtml(eta.subText)}</small></div>`;
            const tomorrowBlock = child.no_bus_tomorrow
                ? `<div class="pd-delay"><svg aria-hidden="true"><use href="icons.svg#icon-alert"/></svg>${escapeHtml(`No bus tomorrow. Reason: ${child.no_bus_tomorrow.reason}`)}</div>` : "";
            const gpsBlock = gps.label === "unavailable" ? ""  // the block above says why
                : `<div class="pd-gps"><span class="gps-dot ${gps.dotClass}"></span><span class="${gps.textClass}">${escapeHtml(gps.label)}</span></div>`;
            const traffic = eta.isLive && !isOff && gps.label !== "bus offline" ? busLoc.traffic : null;
            const delayText = window.KambusTraffic?.label(traffic) || "";
            const delayBlock = delayText
                ? `<div class="pd-delay ${traffic.level === "heavy" ? "is-heavy" : ""}"><svg aria-hidden="true"><use href="icons.svg#icon-alert"/></svg>${escapeHtml(delayText)}</div>` : "";
            return `
            <article class="pd-card ${selectedChildIndex === index ? "sel" : ""} ${isOff ? "off" : ""}" id="childCard-${cardKey}"
                     data-child-id="${cardKey}" style="--c:${color.primary}" tabindex="0"
                     onclick="window.parentApp?.focusChild?.(${index})"
                     onkeydown="if(event.key==='Enter'){window.parentApp?.focusChild?.(${index});}">
                <div class="pd-top">
                    <div class="pd-av">${escapeHtml((child.name || "C").charAt(0).toUpperCase())}</div>
                    <div class="pd-who"><b>${escapeHtml(child.name)}</b><span>${escapeHtml(formatBusLabel(child.bus_number || child.bus_id))}${child.roll_number ? ", Roll " + escapeHtml(child.roll_number) : ""}</span></div>
                    <span class="pd-pill ${pillCls}">${escapeHtml(pillText)}</span>
                </div>
                ${etaBlock}
                ${delayBlock}
                ${tomorrowBlock}
                ${gpsBlock}
                <div class="pd-facts">
                    <div><span>Route</span><b>${escapeHtml(child.route_name || "Standard route")}</b></div>
                    <div><span>Pickup stop</span><b>${escapeHtml(child.stop_name || "Not assigned")}</b></div>
                </div>
                ${child.route_change ? `<div class="pd-facts" onclick="event.stopPropagation()" style="display:block">
                    <button type="button" class="pd-btn ${child.route_change.must_choose ? "pri" : ""}" style="width:100%;height:auto;padding:10px 12px;text-align:left" onclick="window.parentApp?.openRouteChange?.(${index})">${escapeHtml(window.KambusRouteChange.text(child.route_change))}</button></div>` : ""}
                <div class="pd-acts" onclick="event.stopPropagation()">
                    <button type="button" class="pd-btn ${isOff ? 'warn' : ''}" onclick="window.parentApp?.toggleNotTravelling?.(${index})">${isOff ? "Resume Travelling" : "Not travelling"}</button>
                    <button type="button" class="pd-btn pri" onclick="window.parentApp?.openTemporaryStop?.(${index})">Stop Change</button>
                    <button type="button" class="pd-btn" style="grid-column:1/-1" onclick="window.parentApp?.openFees?.(${index})">Bus fees</button>
                </div>
            </article>`;
        }).join("");
    }

    // --------------------------------------------------------------------
    // Rendering: Interactive Map Legend
    // --------------------------------------------------------------------
    function renderMapLegend() {
        const list = document.getElementById("legendItemsList");
        if (!list) return;
        list.innerHTML = linkedChildren.map((child, index) => {
            const color = getChildColor(index);
            return `<button type="button" class="pd-chip" onclick="window.parentApp?.focusChild?.(${index})" title="Show ${escapeHtml(child.name)} on the map">
                <i style="background:${color.primary}">${escapeHtml((child.name || "C").charAt(0).toUpperCase())}</i>${escapeHtml(child.name)}</button>`;
        }).join("");
    }

    // --------------------------------------------------------------------
    // Map Visuals: Markers, Stops & Connecting Lines
    // --------------------------------------------------------------------
    function updateMapVisuals() {
        if (!map) return;

        // Group children by bus_id to prevent overlapping bus markers
        const busChildrenMap = {};
        linkedChildren.forEach((child, index) => {
            const busId = child.bus_id;
            if (!busId) return;
            if (!busChildrenMap[busId]) {
                busChildrenMap[busId] = {
                    busNumber: child.bus_number || String(busId),
                    children: [],
                    primaryColor: getChildColor(index)
                };
            }
            busChildrenMap[busId].children.push({
                child: child,
                index: index,
                color: getChildColor(index)
            });
        });

        // 0. Remove what no longer applies: a bus whose trip ended (no live
        //    location) or that no child rides now, and the stop marker / dashed
        //    line of a child who is no longer linked or has no bus location.
        Object.keys(busMarkers).forEach(busId => {
            if (!busChildrenMap[busId] || !hasValidCoords(busLocations[busId])) {
                map.removeLayer(busMarkers[busId]);
                delete busMarkers[busId];
            }
        });
        const currentChildIds = new Set(linkedChildren.map(c => String(c.id)));
        Object.keys(stopMarkers).forEach(childId => {
            if (!currentChildIds.has(childId)) {
                map.removeLayer(stopMarkers[childId]);
                delete stopMarkers[childId];
            }
        });
        Object.keys(routePolylines).forEach(childId => {
            const child = linkedChildren.find(c => String(c.id) === childId);
            const busLoc = child && child.bus_id ? busLocations[child.bus_id] : null;
            const hasStop = child && Number.isFinite(Number(child.stop_latitude)) && Number.isFinite(Number(child.stop_longitude));
            if (!child || !hasStop || !hasValidCoords(busLoc)) {
                map.removeLayer(routePolylines[childId]);
                delete routePolylines[childId];
            }
        });

        // 1. Update Bus Markers
        Object.keys(busChildrenMap).forEach(busId => {
            const group = busChildrenMap[busId];
            const loc = busLocations[busId];
            if (!hasValidCoords(loc)) return;

            const lat = Number(loc.latitude);
            const lon = Number(loc.longitude);
            const childNames = group.children.map(c => c.child.name);
            const icon = createBusMarkerIcon(group.primaryColor, group.busNumber, childNames);

            if (busMarkers[busId]) {
                busMarkers[busId].setLatLng([lat, lon]);
                busMarkers[busId].setIcon(icon);
            } else {
                const marker = L.marker([lat, lon], { icon: icon }).addTo(map);
                marker.bindPopup(`
                    <div style="font-family:sans-serif;padding:2px;">
                        <strong style="color:#173541;font-size:13px;">Bus ${escapeHtml(group.busNumber)}</strong>
                        <p style="margin:4px 0 0;font-size:12px;color:#52707A;">Assigned to: ${escapeHtml(childNames.join(", "))}</p>
                        <p style="margin:2px 0 0;font-size:12px;color:#256B4C;">Speed: ${Math.round(loc.speed || 0)} km/h</p>
                    </div>
                `);
                busMarkers[busId] = marker;
            }
        });

        // Slow stretches of road on the way
        if (typeof KambusTraffic !== "undefined") {
            Object.keys(trafficLayers).forEach(id => {
                if (!hasValidCoords(busLocations[id])) KambusTraffic.draw(L, trafficLayers[id], null);
            });
            Object.keys(busLocations).forEach(id => {
                if (!hasValidCoords(busLocations[id])) return;
                trafficLayers[id] = trafficLayers[id] || L.layerGroup().addTo(map);
                KambusTraffic.draw(L, trafficLayers[id], busLocations[id].traffic);
            });
        }

        // 2. Update Stop Markers & Polylines per child
        linkedChildren.forEach((child, index) => {
            const color = getChildColor(index);
            const childId = child.id;
            const hasStop = Number.isFinite(Number(child.stop_latitude)) && Number.isFinite(Number(child.stop_longitude));

            if (hasStop) {
                const stopLat = Number(child.stop_latitude);
                const stopLon = Number(child.stop_longitude);
                const stopIcon = createStopMarkerIcon(color, child.stop_name, child.name);

                if (stopMarkers[childId]) {
                    stopMarkers[childId].setLatLng([stopLat, stopLon]);
                    stopMarkers[childId].setIcon(stopIcon);
                } else {
                    const marker = L.marker([stopLat, stopLon], { icon: stopIcon }).addTo(map);
                    marker.bindPopup(`
                        <div style="font-family:sans-serif;padding:2px;">
                            <strong style="color:${color.text};font-size:12px;">${escapeHtml(child.name)}'s Stop</strong>
                            <p style="margin:3px 0 0;font-size:12px;color:#173541;">${escapeHtml(child.stop_name || 'Assigned Stop')}</p>
                        </div>
                    `);
                    stopMarkers[childId] = marker;
                }

                // Connect bus location to stop with dashed line in child's color
                const busLoc = child.bus_id ? busLocations[child.bus_id] : null;
                if (hasValidCoords(busLoc)) {
                    const busLatLng = [Number(busLoc.latitude), Number(busLoc.longitude)];
                    const stopLatLng = [stopLat, stopLon];

                    if (routePolylines[childId]) {
                        routePolylines[childId].setLatLngs([busLatLng, stopLatLng]);
                    } else {
                        const line = L.polyline([busLatLng, stopLatLng], {
                            color: color.primary,
                            weight: 3,
                            dashArray: "6, 6",
                            opacity: 0.8
                        }).addTo(map);
                        routePolylines[childId] = line;
                    }
                }
            }
        });

        if (!hasFittedInitialView && hasMapPoints()) {
            hasFittedInitialView = true;
            map.invalidateSize();
            fitAllMarkers();
        }
    }

    function hasMapPoints() {
        if (Object.values(busLocations).some(hasValidCoords)) return true;
        return linkedChildren.some(child =>
            Number.isFinite(Number(child.stop_latitude)) && Number.isFinite(Number(child.stop_longitude)));
    }

    // --------------------------------------------------------------------
    // 30-Day Trip History
    // --------------------------------------------------------------------
    async function loadTripHistory() {
        const token = getToken();
        if (!token) return;

        const container = document.getElementById("historyContentContainer");
        const filterSelect = document.getElementById("historyChildFilter");

        if (container) {
            container.innerHTML = `
                <div class="text-center py-12 text-xs text-ink-muted">
                    <svg class="w-6 h-6 animate-spin mx-auto mb-2 text-brand" aria-hidden="true"><use href="icons.svg#icon-spinner"/></svg>
                    <span>Loading 30-day boarding and drop records...</span>
                </div>
            `;
        }

        try {
            const res = await fetch(`${API_BASE}/parent/trip-history?days=30`, {
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${token}`
                }
            }).catch(() => null);
            if (!res) throw new Error(window.KambusUI.noAnswerText());

            if (res.status === 401) {
                logout();
                return;
            }

            const data = await res.json().catch(() => null);
            if (!data) throw new Error(window.KambusUI.noAnswerText());
            if (!res.ok) throw new Error(data.detail || "Failed to load trip history.");

            // Backend: { days, children: [{ student_id, student_name, roll_number, events }] }
            tripHistoryData = {
                days: data.days,
                history: (Array.isArray(data.children) ? data.children : []).map(c => ({
                    child: { id: c.student_id, name: c.student_name, roll_number: c.roll_number },
                    events: Array.isArray(c.events) ? c.events : []
                }))
            };

            // Populate filter options if needed
            if (filterSelect && filterSelect.options.length <= 1) {
                const existing = new Set();
                tripHistoryData.history.forEach(item => {
                    if (item.child && !existing.has(String(item.child.id))) {
                        existing.add(String(item.child.id));
                        const opt = document.createElement("option");
                        opt.value = String(item.child.id);
                        opt.textContent = item.child.name;
                        filterSelect.appendChild(opt);
                    }
                });
            }
            // A tapped notification may have chosen the child.
            if (filterSelect) {
                filterSelect.value = historyFilterChildId;
                if (filterSelect.selectedIndex < 0) filterSelect.value = historyFilterChildId = "all";
            }

            renderTripHistory();

        } catch (err) {
            if (container) {
                container.innerHTML = `
                    <div class="p-6 text-center text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl">
                        ${escapeHtml(err.message)}
                    </div>
                `;
            }
        }
    }

    function renderTripHistory() {
        const container = document.getElementById("historyContentContainer");
        if (!container || !tripHistoryData) return;
        const items = (tripHistoryData.history || []).filter(it => historyFilterChildId === "all" || String(it.child?.id) === String(historyFilterChildId));
        if (items.length === 0) {
            container.innerHTML = `<div class="pd-empty"><b>No trip records yet</b>Boarding and drop-off scans from the last 30 days will show up here.</div>`;
            return;
        }
        container.innerHTML = items.map((item, index) => {
            const child = item.child || {};
            const idx = linkedChildren.findIndex(c => String(c.id) === String(child.id));
            const color = getChildColor(idx >= 0 ? idx : index);
            const events = Array.isArray(item.events) ? item.events : [];
            const boards = events.filter(e => e.direction === "boarding").length;
            const byDay = {};
            events.forEach(ev => { const k = formatHistoryDay(ev); (byDay[k] = byDay[k] || []).push(ev); });
            // Group by the backend's IST date; formatDate() would shift a bare
            // "YYYY-MM-DD" through UTC and can land on the previous day.
            const days = Object.keys(byDay).map(day => `
                <div class="pd-day"><h4>${escapeHtml(day)}</h4>${byDay[day].map(ev => `
                    <div class="pd-ev"><time>${escapeHtml(ev.time || formatTime(ev.timestamp))}</time>
                        <span class="tag ${ev.direction === "boarding" ? "b" : "d"}">${ev.direction === "boarding" ? "Boarded" : "Dropped off"}</span>
                        <span class="bus">${escapeHtml(formatBusLabel(ev.bus_number || child.bus_number))}</span></div>`).join("")}
                </div>`).join("");
            return `<div class="pd-hcard" style="--c:${color.primary}">
                <header><div class="pd-av" style="width:40px;height:40px;font-size:16px">${escapeHtml((child.name || "C").charAt(0).toUpperCase())}</div>
                    <div class="pd-who"><b>${escapeHtml(child.name)}</b><span>${escapeHtml(child.roll_number ? "Roll " + child.roll_number : "")}</span></div>
                    <em>${boards} boarded<br>${events.length - boards} dropped off</em></header>
                ${days || `<div class="pd-empty">No scans for ${escapeHtml(child.name)} in the last 30 days.</div>`}
            </div>`;
        }).join("");
    }

    function formatHistoryDay(ev) {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ev.date || "");
        if (m) {
            const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
            return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
        }
        return formatDate(ev.timestamp);
    }

    function filterTripHistory(childId) {
        historyFilterChildId = childId;
        renderTripHistory();
    }

    // --------------------------------------------------------------------
    // Tab Navigation
    // --------------------------------------------------------------------
    function switchTab(tab) {
        activeTab = tab;
        const liveView = document.getElementById("liveTrackingView");
        const historyView = document.getElementById("tripHistoryView");
        const tabBtnLive = document.getElementById("tabBtnLive");
        const tabBtnHistory = document.getElementById("tabBtnHistory");

        if (tab === "live") {
            if (liveView) liveView.classList.remove("hidden");
            if (historyView) historyView.classList.add("hidden");
            tabBtnLive?.classList.add("active");
            tabBtnHistory?.classList.remove("active");
            if (map) {
                setTimeout(() => {
                    map.invalidateSize();
                    fitAllMarkers();
                }, 100);
            }
        } else {
            if (liveView) liveView.classList.add("hidden");
            if (historyView) historyView.classList.remove("hidden");
            tabBtnLive?.classList.remove("active");
            tabBtnHistory?.classList.add("active");
            loadTripHistory();
        }
    }

    // --------------------------------------------------------------------
    // Notification Feed Decorator (Tagging with Child Color)
    // --------------------------------------------------------------------
    function setupNotificationDecorators() {
        const list = document.getElementById("kambusNotificationList");
        if (!list) return;

        const observer = new MutationObserver(() => {
            const items = list.querySelectorAll(".kambus-notification-item");
            items.forEach(item => {
                if (item.dataset.parentEnhanced) return;
                item.dataset.parentEnhanced = "true";

                const strong = item.querySelector("strong");
                const text = strong ? strong.textContent : "";

                // Find matching child
                const matchIndex = linkedChildren.findIndex(c => text.includes(c.name));
                if (matchIndex >= 0) {
                    const child = linkedChildren[matchIndex];
                    const color = getChildColor(matchIndex);

                    const badge = document.createElement("span");
                    badge.style.cssText = `
                        display: inline-block;
                        font-size: 12px;
                        font-weight: 700;
                        padding: 1px 6px;
                        border-radius: 9999px;
                        background: ${color.bgLight};
                        color: ${color.text};
                        border: 1px solid ${color.border};
                        margin-bottom: 4px;
                    `;
                    badge.textContent = child.name;
                    item.insertBefore(badge, item.firstChild);
                }
            });
        });

        observer.observe(list, { childList: true, subtree: true });
    }

    // --------------------------------------------------------------------
    // Polling & Lifecycle
    // --------------------------------------------------------------------
    async function refreshData(forceFull = false) {
        if (!checkAuth()) return;
        await fetchMyChildren();
        if (activeTab === "history" || forceFull) {
            await loadTripHistory();
        }
        if (typeof notifyUser === "function" && forceFull) {
            notifyUser("ok", "Updated", "Latest tracking data loaded.");
        }
    }

    async function initApp() {
        if (!checkAuth()) return;
        hideLoginView();
        const firstLoad = fetchMyChildren();
        setupNotificationDecorators();

        // 10-second polling for live GPS updates while on live tracking
        if (!pollTimer) {
            pollTimer = setInterval(async () => {
                // Also without children: the first request may have failed, or one is linked later.
                if (document.hidden || (activeTab !== "live" && linkedChildren.length > 0)) return;
                // A sleeping server needs up to a minute: wait for the answer on its way.
                if (childrenLoad && Date.now() - childrenLoad.at < 60000) return;
                await fetchMyChildren();
            }, 10000);
        }
        await firstLoad;
    }

    // --------------------------------------------------------------------
    // Campus Plan Entitlements & Live Auto-Refresh
    // --------------------------------------------------------------------
    async function loadParentCampusEntitlements() {
        const token = getToken();
        if (!token) return;
        try {
            const res = await fetch(`${API_BASE}/me/entitlements`, {
                headers: {
                    "Authorization": `Bearer ${token}`,
                    "Accept": "application/json"
                }
            });
            if (res.ok) {
                const data = await res.json();
                window.parentCampusEntitlements = data;
                window.campusEntitlements = data;
                window.KambusUI?.setOfficeNumber(data.office_phone);
            }
        } catch (e) {
            console.warn("Could not load parent entitlements:", e);
        }
    }

    window.hasEntitlement = function(featureName) {
        if (!window.campusEntitlements || !Array.isArray(window.campusEntitlements.features)) {
            const basicAllowed = ["live_gps_tracking", "push_notifications", "peer_corroborated_driver_complaints"];
            return basicAllowed.includes(featureName);
        }
        return window.campusEntitlements.features.includes(featureName);
    };

    window.showPlanUpgradePrompt = function(featureName) {
        const title = `${featureName} is not available`;
        const message = "Your school's KAMBUS plan does not include this. Please ask the transport office.";
        if (typeof notifyUser === "function") {
            notifyUser("warn", title, message);
        } else {
            alert(`${title}\n${message}`);
        }
    };

    window.loadCampusEntitlements = loadParentCampusEntitlements;

    // --------------------------------------------------------------------
    // DOM Ready Initialization & Global API Export
    // --------------------------------------------------------------------
    document.addEventListener("DOMContentLoaded", () => {
        initApp();
        registerDeviceToken();
        loadParentCampusEntitlements();

        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible") {
                loadParentCampusEntitlements();
            }
        });
        window.addEventListener("focus", () => {
            loadParentCampusEntitlements();
        });
        window.addEventListener("online", () => refreshData());
        setInterval(() => {
            loadParentCampusEntitlements();
        }, 60000);
    });

    async function toggleNotTravelling(index) {
        const child = linkedChildren[index];
        if (!child) return;
        if (typeof window.markStudentNotTravelling === "function") {
            const isOff = child.is_travelling_today === false || child.live_status === "not_travelling";
            try {
                await window.markStudentNotTravelling({
                    studentId: child.student_id || child.id,
                    studentName: child.name,
                    status: isOff ? "travelling" : "not_travelling",
                    onSuccess: async () => {
                        await fetchMyChildren();
                    }
                });
            } catch (err) {
                console.error("toggleNotTravelling error:", err);
            }
        }
    }

    function openRouteChange(index) {
        const child = linkedChildren[index];
        if (child) window.KambusRouteChange.open({ studentId: child.student_id || child.id, onSaved: () => fetchMyChildren() });
    }

    function openFees(index) {
        const child = linkedChildren[index];
        if (!child) return;
        document.getElementById("myFeesTitle").textContent = `Bus fees of ${child.name || "your child"}`;
        window.KambusFees.open(`/parent/child-fees/${encodeURIComponent(child.student_id || child.id)}`, { token: getToken(), base: API_BASE });
    }

    async function openTemporaryStop(index) {
        const child = linkedChildren[index];
        if (!child) return;
        if (typeof hasEntitlement === "function" && !hasEntitlement("temporary_stop_change")) {
            if (typeof window.showPlanUpgradePrompt === "function") {
                window.showPlanUpgradePrompt("Temporary Stop Change");
            } else {
                alert("Temporary Stop Change is not available.");
            }
            return;
        }
        if (typeof window.openTemporaryStopModal === "function") {
            try {
                await window.openTemporaryStopModal({
                    studentId: child.student_id || child.id,
                    studentName: child.name,
                    assignedStop: child.stop_id ? {
                        stop_id: child.stop_id,
                        name: child.stop_name,
                        latitude: child.stop_latitude,
                        longitude: child.stop_longitude
                    } : null,
                    busId: child.bus_id || child.bus_status?.bus_id || null,
                    busNumber: child.bus_number || child.bus_status?.bus_number || null,
                    onSuccess: async () => {
                        await fetchMyChildren();
                    }
                });
            } catch (err) {
                console.error("openTemporaryStop error:", err);
            }
        }
    }

    // A tapped notification opens its screen (notification-center.js).
    const LIVE_NOTIFICATIONS = ["eta_approaching", "delay_alert", "route_change", "sos_alert"];

    async function openNotification(type, payload) {
        const isFee = type === "fee_assigned" || type === "fee_payment";
        const isScan = type === "scan_boarding" || type === "scan_drop";
        if (!isFee && !isScan && !LIVE_NOTIFICATIONS.includes(type)) return false;

        if (!linkedChildren.length) await fetchMyChildren();  // the app was opened by this tap
        const studentId = Number(payload.student_id);
        let index = linkedChildren.findIndex(child => studentId ? Number(child.id) === studentId
            : payload.bus_id && Number(child.bus_id) === Number(payload.bus_id));
        if (!studentId && index < 0 && linkedChildren.length === 1) index = 0;

        window.KambusFees?.close();
        if (isScan) {
            historyFilterChildId = index < 0 ? "all" : String(linkedChildren[index].id);
            switchTab("history");
            return true;
        }
        switchTab("live");
        if (index < 0) return true;
        if (isFee) openFees(index);
        else setTimeout(() => focusChildOnMap(index), 150);  // after switchTab has fitted the map
        return true;
    }
    window.kambusOpenNotification = openNotification;

    window.parentApp = {
        initApp: initApp,
        switchTab: switchTab,
        focusChild: focusChildOnMap,
        fitAllMarkers: fitAllMarkers,
        filterTripHistory: filterTripHistory,
        refreshData: refreshData,
        handleLoginForm: handleLoginForm,
        togglePasswordVisible: togglePasswordVisible,
        toggleCard: toggleCard,
        toggleNotTravelling: toggleNotTravelling,
        openTemporaryStop: openTemporaryStop,
        openRouteChange: openRouteChange,
        openFees: openFees,
        logout: logout
    };

})();