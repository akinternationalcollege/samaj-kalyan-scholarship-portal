/**
 * Samaj Kalyan Auto-Extractor v5.2.0 - Portal Website Bridge
 * Connects https://akinternationalcollege.github.io/samaj-kalyan-scholarship-portal/ to Extension background worker.
 */
(() => {
    const EXT_VERSION = '5.2.0';

    function emitToPage(eventName, detailObj) {
        window.dispatchEvent(new CustomEvent(eventName, {
            detail: JSON.stringify(detailObj)
        }));
    }

    window.addEventListener('SK_PORTAL_CMD', (event) => {
        try {
            const msg = typeof event.detail === 'string' ? JSON.parse(event.detail) : event.detail;
            if (!msg || !msg.action) return;

            chrome.runtime.sendMessage(msg, (response) => {
                const err = chrome.runtime.lastError;
                emitToPage('SK_PORTAL_RESP', {
                    requestId: msg.requestId || null,
                    payload: err ? { ok: false, error: err.message } : (response || { ok: false, error: 'No response' })
                });
            });
        } catch (e) {}
    });

    chrome.runtime.onMessage.addListener((msg) => {
        if (msg && msg.action === 'WA_PROGRESS') {
            emitToPage('SK_PORTAL_PROGRESS', msg.progress || {});
        }
    });

    emitToPage('SK_PORTAL_BRIDGE_READY', { ok: true, version: EXT_VERSION });
})();
