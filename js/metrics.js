// =========================================================
// i4uManage LIVE METRICS
// =========================================================

const METRICS_API =
    "/api/metrics";


// =========================================================
// VISITOR ID
// Anonymous ID per browser/device
// =========================================================

function getI4uVisitorId() {

    const storageKey =
        "i4umanage_visitor_id";


    let visitorId =
        localStorage.getItem(
            storageKey
        );


    if (visitorId) {

        return visitorId;

    }


    visitorId =
        typeof crypto !== "undefined" &&
        typeof crypto.randomUUID === "function"

            ? crypto.randomUUID()

            :
            (
                "i4u-" +
                Date.now() +
                "-" +
                Math.random()
                    .toString(36)
                    .slice(2)
            );


    localStorage.setItem(
        storageKey,
        visitorId
    );


    return visitorId;

}


// =========================================================
// UPDATE NUMBER
// =========================================================

function updateMetricValue(
    name,
    value
) {

    const elements =
        document.querySelectorAll(
            `[data-metric="${name}"]`
        );


    elements.forEach(
        element => {

            element.textContent =
                Number(value || 0)
                    .toLocaleString(
                        "ms-MY"
                    );

        }
    );

}


// =========================================================
// LOAD METRICS
// =========================================================

async function loadI4uMetrics() {

    try {

        const response =
            await fetch(
                METRICS_API,
                {
                    method:
                        "GET",

                    cache:
                        "no-store"
                }
            );


        const data =
            await response.json();


        if (
            !response.ok ||
            !data.success
        ) {

            throw new Error(
                data.error ||
                "Metrics unavailable."
            );

        }


        updateMetricValue(
            "totalKertasKerja",
            data.totalKertasKerja
        );


        updateMetricValue(
            "totalSlaid",
            data.totalSlaid
        );


        updateMetricValue(
            "totalBahagian",
            data.totalBahagian
        );


        updateMetricValue(
            "documentOpens",
            data.documentOpens
        );


        updateMetricValue(
            "totalUsers",
            data.totalUsers
        );


    } catch (error) {

        console.error(
            "i4uManage metrics error:",
            error
        );

    }

}


// =========================================================
// REGISTER UNIQUE VISITOR
// =========================================================

async function registerI4uVisitor() {

    try {

        const visitorId =
            getI4uVisitorId();


        await fetch(
            METRICS_API,
            {
                method:
                    "POST",

                headers: {
                    "Content-Type":
                        "application/json"
                },

                body:
                    JSON.stringify({

                        event:
                            "visitor",

                        visitorId:
                            visitorId

                    }),

                keepalive:
                    true
            }
        );


    } catch (error) {

        console.warn(
            "Visitor metric failed:",
            error
        );

    }

}


// =========================================================
// DOCUMENT OPEN
// =========================================================

function trackI4uDocumentOpen() {

    const visitorId =
        getI4uVisitorId();


    fetch(
        METRICS_API,
        {
            method:
                "POST",

            headers: {
                "Content-Type":
                    "application/json"
            },

            body:
                JSON.stringify({

                    event:
                        "document-open",

                    visitorId:
                        visitorId

                }),

            keepalive:
                true
        }
    )
    .catch(
        error => {

            console.warn(
                "Document metric failed:",
                error
            );

        }
    );

}


// =========================================================
// DOCUMENT CLICK TRACKER
// =========================================================

document.addEventListener(
    "click",
    event => {

        const documentLink =
            event.target.closest(
                ".flat-document-open, " +
                ".akd-open-document, " +
                "[data-track-document-open]"
            );


        if (!documentLink) {
            return;
        }


        trackI4uDocumentOpen();

    }
);


// =========================================================
// START
// =========================================================

async function initI4uMetrics() {
    await registerI4uVisitor();
    // Only catalogue pages need the slower document totals.
    if (document.querySelector('[data-metric]:not([data-metric="totalVisits"])')) {
        await loadI4uMetrics();
    }
}

if (
    document.readyState === "loading"
) {

    document.addEventListener(
        "DOMContentLoaded",
        initI4uMetrics,
        {
            once: true
        }
    );

} else {

    initI4uMetrics();

}


// =========================================================
// GLOBAL ACCESS
// =========================================================

window.i4uMetrics = {

    refresh:
        loadI4uMetrics,

    trackDocumentOpen:
        trackI4uDocumentOpen

};

// Portal entries have a separate counter from lifetime unique visitors.
// Keep the same entry ID across refreshes, retries and internal navigation.
(() => {
    const panel = document.querySelector('[data-live-visits]');
    const key = 'i4umanage.entry.v1';
    const idleMs = 30 * 60 * 1000;
    const refreshMs = 30000;
    let entry, timer, busy = false, lastTotal = null;

    function saveEntry() {
        try { sessionStorage.setItem(key, JSON.stringify(entry)); } catch { /* Storage may be blocked. */ }
    }

    function beginEntry() {
        let previous;
        try { previous = JSON.parse(sessionStorage.getItem(key)); } catch { /* Use navigation hints. */ }
        const now = Date.now();
        const navigation = performance.getEntriesByType('navigation')[0]?.type || 'navigate';
        let internal = false;
        try { internal = new URL(document.referrer).origin === location.origin; } catch { /* Direct entry. */ }
        const newArrival = navigation === 'navigate' && !internal;
        const expired = previous && now - previous.last >= idleMs;
        if (newArrival || expired) {
            const id = globalThis.crypto?.randomUUID?.() || ('v-' + now + '-' + Math.random().toString(36).slice(2));
            entry = {id, last: now, pending: true};
        } else {
            entry = {id: previous?.id, last: now, pending: Boolean(previous?.id && previous.pending)};
        }
        saveEntry();
    }

    async function refresh() {
        if (busy || document.hidden || (!panel && !entry.pending)) return;
        clearTimeout(timer);
        busy = true;
        const writing = entry.pending;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        try {
            const response = await fetch(METRICS_API + '?scope=visits', {
                cache: 'no-store', signal: controller.signal,
                ...(writing ? {
                    method: 'POST', keepalive: true, headers: {'Content-Type':'application/json'},
                    body: JSON.stringify({event:'visit', visitId:entry.id})
                } : {method:'GET'})
            });
            const data = await response.json();
            if (!response.ok || !data.success || !Number.isSafeInteger(data.totalVisits) || data.totalVisits < 0) {
                throw new Error('Visit counter unavailable');
            }
            if (writing) {
                entry.pending = false;
                saveEntry();
            }
            if (panel) {
                lastTotal = Math.max(lastTotal ?? 0, data.totalVisits);
                updateMetricValue('totalVisits', lastTotal);
                panel.dataset.state = 'live';
            }
        } catch {
            if (panel) panel.dataset.state = lastTotal === null ? 'offline' : 'stale';
        } finally {
            busy = false;
            clearTimeout(timeout);
            if (!document.hidden && (panel || entry.pending)) timer = setTimeout(refresh, refreshMs);
        }
    }

    function resume() {
        if (document.hidden) return;
        if (!entry) beginEntry();
        refresh();
    }
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) clearTimeout(timer);
        else resume();
    });
    window.addEventListener('pagehide', () => {
        clearTimeout(timer);
        if (entry) { entry.last = Date.now(); saveEntry(); }
    });
    window.addEventListener('pageshow', event => { if (event.persisted) resume(); });
    resume();
})();
