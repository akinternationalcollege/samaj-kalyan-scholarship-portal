/**
 * =========================================================================================
 * SAMAJ KALYAN SCHOLARSHIP CHROME EXTENSION - CONTENT SCRIPT v5.3.0 (MAIN WORLD)
 * A K INTERNATIONAL COLLEGE OF HOTEL MANAGEMENT, LAXMANGARH (SIKAR)
 * Course: Bachelor of Hotel Management (BHM)
 * =========================================================================================
 */

console.log("%c[Samaj Kalyan Extension v5.3.0] Standby in MAIN world on Rajasthan SJE Portal!", "color: #4f46e5; font-size: 16px; font-weight: bold;");

const STORAGE_KEY_STATE = 'samaj_kalyan_scraper_state_v5';
const STORAGE_KEY_DATA = 'samaj_kalyan_scraped_data_v5';
const TARGET_SESSIONS = ['2022-23', '2023-24', '2024-25', '2025-26', '2026-27'];

let lastPortalAlert = '';
let lastHeartbeat = Date.now();
let loopRunning = false;
let pageSizeAttempted = false;
let hudMinimized = false;
let portalDropdownWatched = false;
let preferredSingleYear = '';
let lastGithubHudText = 'GitHub Auto-Sync: Ready';
let lastGithubHudColor = '#94a3b8';
const liveLogs = [];

function addLog(msg) {
    const ts = new Date().toTimeString().slice(0, 8);
    const line = `[${ts}] ${msg}`;
    console.log("[Samaj Kalyan v5.3.0]", msg);
    liveLogs.push(line);
    if (liveLogs.length > 4) liveLogs.shift();
    const logEl = document.getElementById('hudMiniLogs');
    if (logEl) logEl.innerText = liveLogs.join('\n');
}

// Intercept native alerts/confirms ONLY while actively running (never interfere during manual portal use)
try {
    const origAlert = window.alert.bind(window);
    const origConfirm = window.confirm.bind(window);
    const origPrompt = window.prompt.bind(window);
    window.alert = function(msg) {
        if (!state || !state.isRunning || state.isPaused) return origAlert(msg);
        lastPortalAlert = String(msg || '');
        addLog(`Alert dismissed: ${lastPortalAlert.slice(0, 60)}`);
        return true;
    };
    window.confirm = function(msg) {
        if (!state || !state.isRunning || state.isPaused) return origConfirm(msg);
        lastPortalAlert = String(msg || '');
        addLog(`Confirm auto-accepted: ${lastPortalAlert.slice(0, 60)}`);
        return true;
    };
    window.prompt = function(msg, def) {
        if (!state || !state.isRunning || state.isPaused) return origPrompt(msg, def);
        return def || '';
    };
} catch (e) {}

function createFreshState(autoStart = false, singleYear = null) {
    const cleanSingle = singleYear && /20\d{2}-\d{2}/.test(singleYear) ? singleYear : null;
    return {
        isRunning: Boolean(autoStart),
        isPaused: false,
        completedRunPublished: false,
        scanScope: cleanSingle ? 'SINGLE' : 'ALL',
        targetSessions: cleanSingle ? [cleanSingle] : [...TARGET_SESSIONS],
        currentSessionIndex: 0,
        currentPage: 1,
        currentRowIndex: 0,
        waitingForReturn: false,
        lastSearchedSession: null,
        searchRetries: 0,
        pageSyncRetries: 0,
        skippedIds: [],
        attemptCounts: {},
        lastActionTime: Date.now(),
        lastSignature: '',
        sameSignatureCount: 0
    };
}

function getActiveSessions() {
    return Array.isArray(state?.targetSessions) && state.targetSessions.length > 0
        ? state.targetSessions
        : TARGET_SESSIONS;
}

function getCurrentPortalAcademicYear() {
    try {
        const yearSel = getAcademicYearSelect();
        if (!yearSel || yearSel.selectedIndex < 0) return '';
        const txt = (yearSel.options[yearSel.selectedIndex]?.text || '').trim();
        const m = txt.match(/(20\d{2}-\d{2})/);
        return m ? m[1] : '';
    } catch (e) {
        return '';
    }
}

function attachPortalYearWatcher() {
    try {
        const yearSel = getAcademicYearSelect();
        if (!yearSel || portalDropdownWatched || yearSel.dataset.skWatched === '1') return;
        yearSel.dataset.skWatched = '1';
        portalDropdownWatched = true;
        yearSel.addEventListener('change', () => {
            const yr = getCurrentPortalAcademicYear();
            if (yr) preferredSingleYear = yr;
            if (!state.isRunning) createOrUpdateHud();
        });
    } catch (e) {}
}

function wipeAllStorage() {
    try {
        localStorage.removeItem(STORAGE_KEY_STATE);
        localStorage.removeItem(STORAGE_KEY_DATA);
        sessionStorage.removeItem(STORAGE_KEY_STATE);
        sessionStorage.removeItem(STORAGE_KEY_DATA);
        // Clean legacy v4 keys too if present
        localStorage.removeItem('samaj_kalyan_scraper_state_v4');
        localStorage.removeItem('samaj_kalyan_scraped_data_v4');
        sessionStorage.removeItem('samaj_kalyan_scraper_state_v4');
        sessionStorage.removeItem('samaj_kalyan_scraped_data_v4');
        sessionStorage.removeItem('samaj_kalyan_session_active_v4');
    } catch (e) {}
}

function detectPageKind() {
    const url = window.location.href.toLowerCase();
    const bodyText = (document.body ? document.body.innerText : '') || '';
    const isFormByUrl = url.includes('viewstudent') || url.includes('viewapplication') || url.includes('studentdetail') || url.includes('viewform');
    const isFormByDom = !url.includes('institutedashboard') &&
                        !getAcademicYearSelect() &&
                        (/Mother Name/i.test(bodyText) || /माता\s*का\s*नाम/.test(bodyText)) &&
                        (/Account Number/i.test(bodyText) || /Bank Name/i.test(bodyText));
    if (isFormByUrl || isFormByDom) return 'form';

    const isDash = url.includes('institutedashboard') ||
                   Boolean(document.querySelector('select[id*="AcademicYear"]')) ||
                   Boolean(document.querySelector('table[id*="gvStudent"]')) ||
                   getAcademicYearSelect() !== null;
    if (isDash) return 'dashboard';

    return 'other';
}

// Only evaluate "start from scratch" when landing on Dashboard (NEVER wipe inside a form tab!)
(function initFreshCheck() {
    const url = window.location.href.toLowerCase();
    const isForm = url.includes('viewstudent') || url.includes('viewapplication') || url.includes('studentdetail');
    if (isForm) return;

    const navEntries = performance.getEntriesByType ? performance.getEntriesByType('navigation') : [];
    const navType = navEntries && navEntries[0] ? navEntries[0].type : 'navigate';
    const refUrl = (document.referrer || '').toLowerCase();
    const hasRunMarker = (window.name || '').startsWith('SAMAJ_KALYAN_RUN_');

    const shouldReset =
        !hasRunMarker ||
        navType === 'reload' ||
        refUrl.includes('aadharauth') ||
        refUrl.includes('sso.rajasthan');

    if (shouldReset && (url.includes('institutedashboard') || url.includes('scholarship'))) {
        // Wait: if arriving from AadharAuth/SSO or manual Reload/new tab, clear everything and start fresh!
        // Exception: do not wipe on AadharAuth page itself if referrer isn't ready; reset cleanly when Dashboard loads.
        if (url.includes('institutedashboard') || !hasRunMarker || navType === 'reload') {
            console.log(`[Samaj Kalyan v5.0] Fresh start triggered (hasMarker=${hasRunMarker}, nav=${navType}, ref=${refUrl})`);
            wipeAllStorage();
            window.name = 'SAMAJ_KALYAN_RUN_' + Date.now();
        }
    }
})();

let state = null;
try {
    state = JSON.parse(localStorage.getItem(STORAGE_KEY_STATE) || sessionStorage.getItem(STORAGE_KEY_STATE) || 'null');
} catch (e) {
    state = null;
}

if (!state) {
    state = createFreshState();
    saveState();
}

function saveState() {
    try {
        const s = JSON.stringify(state);
        localStorage.setItem(STORAGE_KEY_STATE, s);
        sessionStorage.setItem(STORAGE_KEY_STATE, s);
    } catch (e) {}
}

function reloadStateFromStorage() {
    try {
        const fresh = JSON.parse(localStorage.getItem(STORAGE_KEY_STATE) || sessionStorage.getItem(STORAGE_KEY_STATE) || 'null');
        if (fresh) state = fresh;
    } catch (e) {}
}

function getScrapedData() {
    try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY_DATA) || sessionStorage.getItem(STORAGE_KEY_DATA) || '[]');
    } catch (e) {
        return [];
    }
}

function saveScrapedData(data) {
    try {
        const s = JSON.stringify(data);
        localStorage.setItem(STORAGE_KEY_DATA, s);
        sessionStorage.setItem(STORAGE_KEY_DATA, s);
        updateHudStats();
    } catch (e) {}
}

function normalizeAppId(appId) {
    return (appId || '').split('\n')[0].replace(/Current Status.*$/i, '').trim();
}

function addStudentData(record) {
    if (!record) return;
    const existing = getScrapedData();
    const cleanAppId = normalizeAppId(record.application_id);
    if (cleanAppId) record.application_id = cleanAppId;

    const shortId = cleanAppId ? cleanAppId.split(' ')[0] : '';
    const idx = existing.findIndex(e => {
        const eShort = e.application_id ? e.application_id.split(' ')[0] : '';
        if (shortId && eShort) {
            // Strictly match by unique Application ID when both exist (prevents merging two different students with same name or Year 1 vs Year 2!)
            return eShort === shortId;
        }
        return (e.student_name && record.student_name && e.student_name.toUpperCase() === record.student_name.toUpperCase() && e.academic_year === record.academic_year);
    });

    if (idx >= 0) {
        const prev = existing[idx];
        for (const k of Object.keys(record)) {
            if (record[k] !== undefined && record[k] !== '' && record[k] !== null) {
                if (k === 'audit_trail' && Array.isArray(prev[k]) && prev[k].length > 0 && (!Array.isArray(record[k]) || record[k].length === 0)) {
                    continue;
                }
                if (k === 'form_extracted') {
                    prev.form_extracted = Boolean(prev.form_extracted || record.form_extracted);
                    continue;
                }
                prev[k] = record[k];
            }
        }
        existing[idx] = prev;
    } else {
        existing.push(record);
    }
    saveScrapedData(existing);
}

function isRowDone(appId, studentName) {
    const cleanId = normalizeAppId(appId);
    const shortId = cleanId.split(' ')[0];
    if (shortId && Array.isArray(state.skippedIds) && state.skippedIds.includes(shortId)) {
        return true;
    }
    const data = getScrapedData();
    return data.some(d => {
        if (d.form_extracted !== true) return false;
        const dShort = d.application_id ? d.application_id.split(' ')[0] : '';
        if (shortId && dShort) {
            // Strictly match by unique Application ID so Year 2/3 and same-name students are NEVER skipped!
            return dShort === shortId;
        }
        return Boolean(studentName && d.student_name && d.student_name.toUpperCase() === studentName.toUpperCase());
    });
}

// ==========================================
// SAFE POPUP DISMISSER (Only active after user clicks Start; never touches Standby browsing)
// ==========================================
setInterval(() => {
    if (state && state.isRunning && !state.isPaused) {
        dismissAllPopups();
    }
}, 250);

function isStudentFormContainer(el) {
    if (!el) return false;
    const txt = el.innerText || '';
    return (/Mother Name|माता\s*का\s*नाम/i.test(txt) && /Account Number|Bank Name|Jan aadhar/i.test(txt));
}

function dismissAllPopups() {
    try {
        const onFormPage = detectPageKind() === 'form';
        if (onFormPage) return false; // Never auto-click Close on the student form page itself!

        // 1. Check visible dialog/modal containers first (excluding student form modals)
        const modals = Array.from(document.querySelectorAll('.modal, .ui-dialog, div[role="dialog"], .swal2-container, .bootbox'));
        for (const m of modals) {
            if (!isVisible(m) || m.closest('#samajKalyanHud') || isStudentFormContainer(m)) continue;
            const modalBtns = Array.from(m.querySelectorAll('button, input[type="button"], input[type="submit"], a.btn'));
            for (const btn of modalBtns) {
                const txt = (btn.innerText || btn.value || '').trim();
                if (/^(OK|ठीक\s*है|I\s*AGREE|AGREE|CLOSE|बंद\s*करें|PROCEED|YES|हाँ|CONTINUE)$/i.test(txt) || (btn.id && /btnOk|btnConfirm/i.test(btn.id))) {
                    if (isVisible(btn)) {
                        addLog(`Auto-clicked '${txt}' on popup`);
                        btn.click();
                        return true;
                    }
                }
            }
            const xBtn = m.querySelector('.close, [data-dismiss="modal"], [aria-label="Close"], .ui-dialog-titlebar-close');
            if (isVisible(xBtn)) {
                xBtn.click();
                return true;
            }
        }

        // 2. Fallback standalone OK / Agree buttons (never match "Close" globally!)
        const buttons = Array.from(document.querySelectorAll('button, input[type="button"], input[type="submit"], a.btn'));
        for (const btn of buttons) {
            if (btn.closest('#samajKalyanHud') || isStudentFormContainer(btn.closest('.modal, .panel, form'))) continue;
            const txt = (btn.innerText || btn.value || '').trim();
            if (/^(OK|ठीक\s*है|I\s*AGREE|AGREE|PROCEED)$/i.test(txt) || (btn.id && /btnOk|btnConfirm/i.test(btn.id))) {
                if (isVisible(btn)) {
                    addLog(`Auto-clicked '${txt}' notice button`);
                    btn.click();
                    return true;
                }
            }
        }
    } catch (e) {}
    return false;
}

function hasActiveNoticePopup() {
    try {
        const modals = Array.from(document.querySelectorAll('.modal.in, .modal.show, .ui-dialog, div[role="dialog"], .swal2-container, .bootbox'));
        return modals.some(m => isVisible(m) && !m.closest('#samajKalyanHud') && !isStudentFormContainer(m));
    } catch (e) {
        return false;
    }
}

function isVisible(el) {
    if (!el) return false;
    try {
        const style = window.getComputedStyle(el);
        return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0' && el.offsetWidth > 0 && el.offsetHeight > 0;
    } catch (e) {
        return false;
    }
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// ==========================================
// ASP.NET UPDATEPANEL & POSTBACK ENGINE
// ==========================================
function isAspNetBusy() {
    try {
        const prm = window.Sys && window.Sys.WebForms && window.Sys.WebForms.PageRequestManager && window.Sys.WebForms.PageRequestManager.getInstance();
        return Boolean(prm && prm.get_isInAsyncPostBack());
    } catch (e) {
        return false;
    }
}

function hookAspNetUpdatePanel() {
    try {
        if (window.__samajKalyanPrmHooked) return;
        const prm = window.Sys && window.Sys.WebForms && window.Sys.WebForms.PageRequestManager && window.Sys.WebForms.PageRequestManager.getInstance();
        if (prm) {
            window.__samajKalyanPrmHooked = true;
            prm.add_endRequest((sender, args) => {
                if (args && args.get_error && args.get_error()) {
                    const errMsg = args.get_error().message || 'Async postback error';
                    addLog(`Portal UpdatePanel error handled: ${errMsg.slice(0, 50)}`);
                    args.set_errorHandled(true);
                } else {
                    addLog("UpdatePanel updated -> continuing...");
                }
                lastHeartbeat = Date.now();
                loopRunning = false;
                setTimeout(runScraperLoop, 500);
            });
            addLog("Hooked ASP.NET PageRequestManager");
        }
    } catch (e) {}
}

function clearAspNetSubmitBlock() {
    try {
        if (typeof window.Page_BlockSubmit !== 'undefined') {
            window.Page_BlockSubmit = false;
        }
    } catch (e) {}
}

function triggerNativeClick(el) {
    if (!el) return false;
    clearAspNetSubmitBlock();

    try {
        el.scrollIntoView({ behavior: 'auto', block: 'center' });
    } catch (e) {}

    // Prefer __doPostBack if present in href or onclick
    const anchor = el.tagName === 'A' ? el : el.closest('a');
    const href = (el.getAttribute('href') || (anchor ? anchor.getAttribute('href') : '') || '').trim();
    const onclick = (el.getAttribute('onclick') || (anchor ? anchor.getAttribute('onclick') : '') || '').trim();

    for (const src of [onclick, href]) {
        if (src.includes('__doPostBack')) {
            const m = src.match(/__doPostBack\s*\(\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]*)['"]\s*\)/);
            if (m && typeof window.__doPostBack === 'function') {
                addLog(`__doPostBack('${m[1]}', '${m[2]}')`);
                window.__doPostBack(m[1], m[2]);
                return true;
            }
        }
    }

    try {
        el.click();
        return true;
    } catch (e) {}

    try {
        el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        return true;
    } catch (e) {}

    return false;
}

// ==========================================
// DOM SELECTORS & LOCATORS
// ==========================================
function getAcademicYearSelect() {
    const direct = document.querySelector('select[id*="AcademicYear"], select[id*="ddlSession"], select[name*="AcademicYear"], select[name*="Session"]');
    if (direct && isVisible(direct)) return direct;
    const selects = Array.from(document.querySelectorAll('select'));
    for (const s of selects) {
        if (!isVisible(s)) continue;
        const txt = s.innerText || '';
        if (txt.includes('2022-23') || txt.includes('2023-24') || txt.includes('2024-25') || txt.includes('2025-26') || txt.includes('2026-27')) {
            return s;
        }
    }
    return null;
}

function getStatusSelect() {
    const direct = document.querySelector('select[id*="Status"], select[name*="Status"]');
    if (direct && isVisible(direct)) return direct;
    const selects = Array.from(document.querySelectorAll('select'));
    for (const s of selects) {
        if (!isVisible(s)) continue;
        const txt = (s.innerText || '').toUpperCase();
        if (txt.includes('ALL') && (txt.includes('OBJECTION') || txt.includes('PENDING') || txt.includes('DISBURSED') || txt.includes('REJECTED'))) {
            return s;
        }
    }
    return null;
}

function getRecordsPerPageSelect() {
    const yearSel = getAcademicYearSelect();
    const statusSel = getStatusSelect();
    const selects = Array.from(document.querySelectorAll('select'));
    for (const s of selects) {
        if (!isVisible(s) || s === yearSel || s === statusSel) continue;
        const id = (s.id || '').toLowerCase();
        const opts = Array.from(s.options).map(o => o.text.trim());
        const parentTxt = (s.parentElement ? s.parentElement.innerText : '').toLowerCase();
        const hasPageSizes = opts.includes('10') && (opts.includes('25') || opts.includes('50') || opts.includes('100') || opts.includes('20'));
        if (id.includes('pagesize') || id.includes('record') || parentTxt.includes('records per page') || hasPageSizes) {
            return s;
        }
    }
    return null;
}

function getSearchButton() {
    const clickableSelector = 'input[type="button"], input[type="submit"], input[type="image"], button, a, div[role="button"]';
    const candidates = Array.from(document.querySelectorAll(clickableSelector));

    for (const b of candidates) {
        if (!isVisible(b) || b.closest('#samajKalyanHud')) continue;
        const val = (b.value || b.innerText || b.textContent || '').trim();
        if (/^search$/i.test(val) || /^खोजें$/i.test(val)) {
            return b;
        }
    }

    for (const b of candidates) {
        if (!isVisible(b) || b.closest('#samajKalyanHud')) continue;
        const id = (b.id || '').toLowerCase();
        const val = (b.value || b.innerText || '').trim().toLowerCase();
        if (id.includes('btnsearch') || id.includes('lnksearch') || (id.includes('search') && val.includes('search'))) {
            return b;
        }
    }
    return null;
}

function getStudentTable() {
    const direct = document.querySelector('table[id*="gvStudent"], table[id*="Grid"], table[id*="Student"]');
    if (direct && isVisible(direct)) return direct;
    const tables = Array.from(document.querySelectorAll('table'));
    for (const t of tables) {
        if (!isVisible(t)) continue;
        const txt = t.innerText || '';
        if ((txt.includes('Application Id') || txt.includes('आवेदन आईडी')) && (txt.includes('Student Name') || txt.includes('विद्यार्थी का नाम'))) {
            return t;
        }
    }
    return null;
}

function getStudentRows(table) {
    if (!table) return [];
    // Only match direct rows of the main GridView table (avoid pager nested tables!)
    const allTr = Array.from(table.querySelectorAll('tr'));
    return allTr.filter(tr => {
        if (tr.closest('table') !== table) return false;
        const directTds = Array.from(tr.children).filter(c => c.tagName === 'TD');
        if (directTds.length < 9) return false;
        const rowTxt = tr.innerText || '';
        return /SCHOLARSHIP\//i.test(rowTxt) || /^\d+$/.test((directTds[0].innerText || '').trim());
    });
}

function getEyeButton(row) {
    const cells = Array.from(row.children).filter(c => c.tagName === 'TD');
    if (cells.length > 0) {
        const actionCell = cells[cells.length - 1];
        const eyeIcon = actionCell.querySelector('.fa-eye, i[class*="eye"], img[src*="view"], img[src*="eye"]');
        if (eyeIcon) {
            return eyeIcon.closest('a, button') || eyeIcon;
        }
        const lnk = actionCell.querySelector('a[id*="View"], a[id*="lnkView"], a[title*="View"], a[title*="देखें"]');
        if (lnk) return lnk;
        const links = actionCell.querySelectorAll('a, button, input[type="image"]');
        if (links.length > 0) return links[0];
    }
    return null;
}

function getCloseButton(doc) {
    const root = doc || document;
    const candidates = Array.from(root.querySelectorAll('input[type="button"], input[type="submit"], button, a.btn, a'));
    const valid = candidates.filter(b => {
        if (!isVisible(b) || b.closest('#samajKalyanHud')) return false;
        const txt = (b.innerText || b.value || '').trim().toLowerCase();
        if (txt.includes('sso') || txt.includes('sign out') || txt.includes('logout')) return false;
        return true;
    });

    // 1. Exact ID match
    const byId = valid.find(b => /btnclose|btnback/i.test(b.id || ''));
    if (byId) return byId;

    // 2. Exact Close text
    const byClose = valid.find(b => /^(close|बंद|close\s*window)$/i.test((b.innerText || b.value || '').trim()));
    if (byClose) return byClose;

    // 3. Partial Close or Back
    return valid.find(b => /close|बंद|^back$|वापस/i.test((b.innerText || b.value || '').trim())) || null;
}

function getCurrentTablePage() {
    const bodyText = (document.body ? document.body.innerText : '') || '';
    const pageOfMatch = bodyText.match(/Page\s+(\d+)\s+of\s+\d+/i);
    if (pageOfMatch) {
        const num = parseInt(pageOfMatch[1], 10);
        if (!isNaN(num)) return num;
    }

    const table = getStudentTable();
    if (table) {
        const allTr = Array.from(table.querySelectorAll('tr'));
        for (const tr of allTr) {
            if (tr.querySelector('a[href*="Page$"]')) {
                const span = tr.querySelector('span');
                if (span) {
                    const num = parseInt(span.innerText.trim(), 10);
                    if (!isNaN(num)) return num;
                }
            }
        }
    }

    // Fallback: Showing X-Y records
    const showMatch = bodyText.match(/Showing\s+(\d+)\s*-\s*(\d+)\s+records/i);
    if (showMatch) {
        const startIdx = parseInt(showMatch[1], 10);
        const endIdx = parseInt(showMatch[2], 10);
        const rows = getStudentRows(table);
        const pageSize = rows.length || (endIdx - startIdx + 1) || 10;
        if (startIdx >= 1 && pageSize > 0) {
            return Math.floor((startIdx - 1) / pageSize) + 1;
        }
    }

    return 1;
}

function getPageLink(doc, pageNum) {
    const root = doc || document;
    const table = getStudentTable();
    const candidates = Array.from(root.querySelectorAll('a[href*="Page$"], .pagination a, tr.pager a, table tr td a'));
    for (const a of candidates) {
        if (!isVisible(a) || a.closest('#samajKalyanHud')) continue;
        // Skip student table eye/pin links
        if (table && a.closest('td')?.parentElement && Array.from(a.closest('td').parentElement.children).filter(c => c.tagName === 'TD').length >= 9) {
            continue;
        }
        const txt = (a.innerText || '').trim();
        const href = a.getAttribute('href') || '';
        if (txt === String(pageNum) || href.includes(`'Page$${pageNum}'`) || href.includes(`"Page$${pageNum}"`)) {
            return a;
        }
    }
    return null;
}

function getNextPageLink(doc) {
    return getPageLink(doc, state.currentPage + 1);
}

function getVisibleModalForm() {
    const modals = Array.from(document.querySelectorAll('.modal, .ui-dialog, div[role="dialog"]'));
    return modals.find(m => isVisible(m) && !m.closest('#samajKalyanHud') && isStudentFormContainer(m));
}

// ==========================================
// FLOATING HEADS-UP DISPLAY (HUD v5.0)
// ==========================================
function createOrUpdateHud() {
    if (!document.body) return;
    let hud = document.getElementById('samajKalyanHud');
    if (!hud) {
        hud = document.createElement('div');
        hud.id = 'samajKalyanHud';
        hud.style.cssText = `
            position: fixed;
            top: 12px;
            right: 12px;
            z-index: 999999;
            background: rgba(15, 23, 42, 0.96);
            color: #f8fafc;
            border: 1.5px solid #3b82f6;
            border-radius: 12px;
            padding: 12px 14px;
            box-shadow: 0 12px 30px rgba(0, 0, 0, 0.55);
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            font-size: 12px;
            width: 340px;
            backdrop-filter: blur(8px);
        `;
        document.body.appendChild(hud);
    }

    attachPortalYearWatcher();
    const activeSessions = getActiveSessions();
    const portalYear = getCurrentPortalAcademicYear();
    const chosenYear = preferredSingleYear || portalYear || '2025-26';
    const currentYear = state.isRunning
        ? (activeSessions[state.currentSessionIndex] || 'Done')
        : (state.completedRunPublished ? 'Done' : 'Standby');
    const totalForms = getScrapedData().length;
    const completedForms = getScrapedData().filter(d => d.form_extracted).length;
    const dotColor = !state.isRunning
        ? (state.completedRunPublished ? '#10b981' : '#64748b')
        : (state.isPaused ? '#f59e0b' : '#10b981');

    if (hudMinimized) {
        hud.style.width = 'auto';
        hud.innerHTML = `
            <div style="display:flex;align-items:center;gap:6px;">
                <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${dotColor};"></span>
                <span style="font-weight:700;color:#60a5fa;">Samaj Kalyan</span>
                ${!state.isRunning
                    ? `<button id="hudStartThisMini" style="padding:4px 8px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;border:none;background:#10b981;color:white;">▶ ${chosenYear}</button>
                       <button id="hudStartAllMini" style="padding:4px 8px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;border:none;background:#4f46e5;color:white;">🌐 All</button>`
                    : `<button id="hudPauseResumeMini" style="padding:4px 8px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;border:none;background:${state.isPaused ? '#10b981' : '#475569'};color:white;">${state.isPaused ? '▶ Resume' : '⏸ Pause'}</button>`}
                <button id="hudExpandBtn" title="Expand panel" style="padding:3px 7px;border-radius:5px;font-size:11px;cursor:pointer;border:1px solid #334155;background:#1e293b;color:#cbd5e1;">▢</button>
            </div>
        `;
        const bThisMini = document.getElementById('hudStartThisMini');
        if (bThisMini) bThisMini.onclick = () => startFreshScan(chosenYear);
        const bAllMini = document.getElementById('hudStartAllMini');
        if (bAllMini) bAllMini.onclick = () => startFreshScan(null);
        const bPause = document.getElementById('hudPauseResumeMini');
        if (bPause) bPause.onclick = () => {
            state.isPaused = !state.isPaused;
            saveState();
            createOrUpdateHud();
            if (!state.isPaused) { lastHeartbeat = Date.now(); runScraperLoop(); }
        };
        const bExp = document.getElementById('hudExpandBtn');
        if (bExp) bExp.onclick = () => { hudMinimized = false; createOrUpdateHud(); };
        return;
    }

    const yearOptionsHtml = [...TARGET_SESSIONS].reverse().map(yr =>
        `<option value="${yr}" ${yr === chosenYear ? 'selected' : ''}>${yr}${yr === portalYear ? ' (Portal)' : ''}</option>`
    ).join('');

    hud.style.width = '345px';
    hud.innerHTML = `
        <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #334155; padding-bottom: 7px; margin-bottom: 8px;">
            <div style="font-weight: 700; color: #60a5fa; display: flex; align-items: center; gap: 6px;">
                <span style="display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: ${dotColor};"></span>
                Samaj Kalyan Auto-Scraper v5.3.0
            </div>
            <div style="display:flex;align-items:center;gap:4px;">
                <span style="font-size: 10px; color: #94a3b8; background: #1e293b; padding: 2px 6px; border-radius: 4px;">Page ${state.currentPage} • Row ${(state.currentRowIndex || 0) + 1}</span>
                <button id="hudMinimizeBtn" title="Minimize" style="padding: 1px 6px; border-radius: 4px; font-size: 11px; cursor: pointer; border: 1px solid #334155; background: #1e293b; color: #94a3b8;">—</button>
            </div>
        </div>
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 8px;">
            <div style="background: #1e293b; padding: 7px; border-radius: 6px;">
                <div style="font-size: 9px; color: #94a3b8; text-transform: uppercase;">Session (${state.isRunning ? Math.min(state.currentSessionIndex + 1, activeSessions.length) + '/' + activeSessions.length : (state.scanScope === 'SINGLE' ? '1-Year' : 'Idle')})</div>
                <div style="font-size: 14px; font-weight: 700; color: #38bdf8;">${currentYear}</div>
            </div>
            <div style="background: #1e293b; padding: 7px; border-radius: 6px;">
                <div style="font-size: 9px; color: #94a3b8; text-transform: uppercase;">Forms Deep-Scanned</div>
                <div id="hudTotalCount" style="font-size: 14px; font-weight: 700; color: #4ade80;">${completedForms} / ${totalForms}</div>
            </div>
        </div>
        <div style="margin-bottom: 8px;">
            <div id="hudStatusMsg" style="font-size: 12px; color: #f8fafc; font-weight: 600; line-height: 1.35; min-height: 18px; word-break: break-word;">${state.isRunning ? 'Running...' : 'Standby — Pick This Year or All Years below.'}</div>
            <div id="hudGithubStatus" style="margin-top: 4px; font-size: 10px; font-weight: 600; color: ${lastGithubHudColor}; background: #0f172a; border: 1px solid #334155; border-radius: 5px; padding: 4px 6px;">${lastGithubHudText}</div>
            <div id="hudMiniLogs" style="margin-top: 5px; font-family: monospace; font-size: 10px; color: #94a3b8; background: #020617; padding: 5px 6px; border-radius: 5px; max-height: 54px; overflow: hidden; white-space: pre-wrap;">${liveLogs.join('\n') || 'Waiting for Start button...'}</div>
        </div>
        ${!state.isRunning ? `
        <div style="display: flex; gap: 5px; align-items: center; margin-bottom: 6px;">
            <select id="hudYearPick" title="Choose single year to scan" style="padding: 6px; border-radius: 6px; font-size: 11px; font-weight: 700; background: #1e293b; color: #f8fafc; border: 1px solid #334155;">
                ${yearOptionsHtml}
            </select>
            <button id="hudStartThisYear" title="Scrape ONLY the selected year & update only that year on GitHub" style="flex: 1.1; padding: 7px 6px; border-radius: 6px; font-size: 11px; font-weight: 800; cursor: pointer; border: none; background: #10b981; color: white;">
                ▶ This Year (${chosenYear})
            </button>
            <button id="hudStartAllYears" title="Scrape ALL years (2022-23 to 2026-27) & replace all GitHub data" style="flex: 1; padding: 7px 6px; border-radius: 6px; font-size: 11px; font-weight: 800; cursor: pointer; border: none; background: #4f46e5; color: white;">
                🌐 All Years
            </button>
        </div>` : ''}
        <div style="display: flex; gap: 5px;">
            ${state.isRunning
                ? `<button id="hudPauseResume" style="flex: 1; padding: 6px 6px; border-radius: 6px; font-size: 11px; font-weight: 600; cursor: pointer; border: none; background: ${state.isPaused ? '#10b981' : '#475569'}; color: white;">${state.isPaused ? '▶ Resume' : '⏸ Pause'}</button>`
                : ''}
            <button id="hudDownloadData" style="flex: 1; padding: 6px 6px; border-radius: 6px; font-size: 11px; font-weight: 600; cursor: pointer; border: none; background: #2563eb; color: white;">
                📥 Export
            </button>
            <button id="hudPublishGithub" title="Push scraped data to GitHub Website" style="flex: 1; padding: 6px 6px; border-radius: 6px; font-size: 11px; font-weight: 700; cursor: pointer; border: none; background: #059669; color: white;">
                🚀 GitHub
            </button>
            <button id="hudResetData" title="Stop and clear scan progress to Standby" style="padding: 6px 8px; border-radius: 6px; font-size: 11px; font-weight: 700; cursor: pointer; border: 1px solid #ef4444; background: #450a0a; color: #fecaca;">
                ■ Stop
            </button>
        </div>
    `;

    const btnMin = document.getElementById('hudMinimizeBtn');
    if (btnMin) {
        btnMin.onclick = () => {
            hudMinimized = true;
            createOrUpdateHud();
        };
    }

    const selYear = document.getElementById('hudYearPick');
    if (selYear) {
        selYear.onchange = () => {
            preferredSingleYear = selYear.value;
            const b = document.getElementById('hudStartThisYear');
            if (b) b.innerText = `▶ This Year (${preferredSingleYear})`;
        };
    }

    const btnThis = document.getElementById('hudStartThisYear');
    if (btnThis) {
        btnThis.onclick = () => {
            const yr = (document.getElementById('hudYearPick')?.value) || getCurrentPortalAcademicYear() || '2025-26';
            startFreshScan(yr);
        };
    }

    const btnAll = document.getElementById('hudStartAllYears');
    if (btnAll) {
        btnAll.onclick = () => startFreshScan(null);
    }

    const btnPause = document.getElementById('hudPauseResume');
    if (btnPause) {
        btnPause.onclick = () => {
            state.isPaused = !state.isPaused;
            saveState();
            createOrUpdateHud();
            if (!state.isPaused) {
                lastHeartbeat = Date.now();
                runScraperLoop();
            }
        };
    }

    const btnDl = document.getElementById('hudDownloadData');
    if (btnDl) {
        btnDl.onclick = () => exportScrapedData();
    }

    const btnPub = document.getElementById('hudPublishGithub');
    if (btnPub) {
        btnPub.onclick = () => triggerGitHubPublish(false);
    }

    const btnReset = document.getElementById('hudResetData');
    if (btnReset) {
        btnReset.onclick = () => stopScanToStandby();
    }
}

function startFreshScan(singleYear = null) {
    let target = singleYear;
    if (target === 'CURRENT') {
        target = getCurrentPortalAcademicYear() || preferredSingleYear || '2025-26';
    }
    const cleanSingle = target && /20\d{2}-\d{2}/.test(target) ? target : null;

    wipeAllStorage();
    window.name = 'SAMAJ_KALYAN_RUN_' + Date.now();
    pageSizeAttempted = false;
    loopRunning = false;
    state = createFreshState(true, cleanSingle);
    saveState();
    lastHeartbeat = Date.now();
    createOrUpdateHud();

    if (cleanSingle) {
        setHudStatus(`Starting single-year scan for ${cleanSingle}...`);
        addLog(`User clicked Start -> Scanning ONLY ${cleanSingle}`);
    } else {
        setHudStatus('Starting full scan across all years (2022-2027)...');
        addLog('User clicked Start -> Scanning ALL sessions (2022-2027)');
    }
    runScraperLoop();
}

function stopScanToStandby() {
    wipeAllStorage();
    window.name = 'SAMAJ_KALYAN_RUN_' + Date.now();
    pageSizeAttempted = false;
    loopRunning = false;
    state = createFreshState(false, null);
    saveState();
    createOrUpdateHud();
    setHudStatus('Standby — Pick This Year or All Years when ready.');
    addLog('Stopped scan -> returned to Standby.');
}

function setGithubHudStatus(text, color = '#94a3b8') {
    lastGithubHudText = text;
    lastGithubHudColor = color;
    const el = document.getElementById('hudGithubStatus');
    if (el) {
        el.innerText = text;
        el.style.color = color;
    }
}

function setHudStatus(msg) {
    addLog(msg);
    const el = document.getElementById('hudStatusMsg');
    if (el) el.innerText = msg;
}

function updateHudStats() {
    const el = document.getElementById('hudTotalCount');
    if (el) {
        const all = getScrapedData();
        const deep = all.filter(d => d.form_extracted).length;
        el.innerText = `${deep} / ${all.length}`;
    }
}

// ==========================================
// STUDENT FORM EXTRACTOR
// ==========================================
function extractCurrentFormFields(container) {
    const root = container || document;
    const text = (root.body ? root.body.innerText : root.innerText) || '';

    const getVal = (regex) => {
        const m = text.match(regex);
        return m ? m[1].trim() : '';
    };

    let app_id = '';
    const mApp = text.match(/(?:Application ID\/[^\n]*\n|Application ID\s*:\s*)([^\r\n]+)/i) ||
                 text.match(/(SCHOLARSHIP\/[0-9-]+\/[0-9A-Z\(\)\s]+)/i);
    if (mApp) {
        app_id = normalizeAppId(mApp[1]);
    }

    const name = getVal(/Name\/\s*नाम\s*([A-Z\s]+?)(?:Date of Birth|Father Name|Gender|\n)/i) ||
                 getVal(/Student Name\/\s*विद्यार्थी का नाम\s*([A-Z\s]+?)(?:\n|$)/i);
    const father = getVal(/Father Name\/\s*पिता\s*का\s*नाम\s*([A-Z\s]+?)(?:Gender|Caste|\n)/i) ||
                   getVal(/Father Name[^\n]*\n([A-Z\s]+)/i);
    const mother = getVal(/Mother Name\/\s*माता\s*का\s*नाम\s*([A-Z\s]+?)(?:Father Name|\n)/i) ||
                   getVal(/Mother Name[^\n]*\n([A-Z\s]+)/i);
    const dob = getVal(/Date of Birth\/[^\n]*\s*([0-9/]{10})/i);
    const mob = getVal(/Student\'s Mobile Number\/[^\n]*\s*(\d{10})/i) || getVal(/Mobile Number\/[^\n]*\s*(\d{10})/i);
    const email = getVal(/Student\'s Email Address\/[^\n]*\s*([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/i);
    const caste = getVal(/Caste Category\/[^\n]*\s*(SC|ST|OBC|GENERAL|SBC)/i) || 'SC';
    const jan_aadhar = getVal(/Jan aadhar ID[^\n]*\n([A-Z0-9]+)/i);
    const aadhaar = getVal(/Aadhaar Number\/[^\n]*\s*([X0-9-]+)/i);
    const district = getVal(/District\/\s*जिला\s*([A-Z\s]+?)(?:City|Block|Panchayat|\n)/i) || 'SIKAR';
    const tehsil = getVal(/Tehsil\/\s*तहसील\s*([A-Z\s]+?)(?:Post|Pin|\n)/i) || 'LAXMANGARH';

    const bank_name = getVal(/Bank Name\/[^\n]*\n([^\n]+?)\s*Branch Name/i) || getVal(/Bank Name[^\n]*\n([^\n]+)/i);
    const bank_acc = getVal(/Account Number\/[^\n]*\n(\d+)/i);
    const ifsc = getVal(/IFSC Code\/[^\n]*\n([A-Z0-9]+)/i);

    const adm_date = getVal(/Date of Admission\/[^\n]*\n([0-9/]+)/i);
    const fee = getVal(/Total Receipt Amount[^0-9\n]*\n([0-9.]+)/i) || '70000.00';
    const current_status = getVal(/Current Status \(Date\/ Time\)\/[^\n]*\n([^\n\(]+)/i) ||
                           getVal(/Current Status\/[^\n]*\n([^\n]+)/i);

    // Find innermost audit trail table (skip Previous Year Scholarship summary rows)
    let auditTrail = [];
    let latestObjection = '';
    const tables = Array.from(root.querySelectorAll('table'));
    const auditTable = tables.find(t => !t.querySelector('table') && /Status Change|Audit Trail|आक्षेप/i.test(t.innerText)) ||
                       tables.find(t => /Status Change|Audit Trail|आक्षेप/i.test(t.innerText));

    if (auditTable) {
        const rows = Array.from(auditTable.querySelectorAll('tr')).slice(1);
        for (const r of rows) {
            if (r.closest('table') !== auditTable) continue;
            const cells = Array.from(r.children).filter(c => c.tagName === 'TD').map(c => c.innerText.trim());
            if (cells.length >= 4) {
                const date = cells[1] || '';
                if (/^SCHOLARSHIP\//i.test(date)) continue; // Ignore previous year summary row
                const status = cells[2] || '';
                const by = cells[3] || '';
                const remark = cells[4] || '';
                auditTrail.push({ date, status, by, remark });
            }
        }

        // 1. Prioritize actual active objections / rejections / withheld reasons (exclude student "OBJECTION CLARIFIED" rows like "DONE"/"OK")
        for (const item of auditTrail) {
            const isDecision = /(withheld|rejected|objection\s*by|incorrect|आक्षेप|निरस्त)/i.test(item.status) && !/clarified/i.test(item.status);
            if (isDecision && item.remark && item.remark.length > 2 && !/^(ok|done|ok\s*done|disbursed|payment sanctioned)$/i.test(item.remark.trim())) {
                latestObjection = item.remark;
                break;
            }
        }
        // 2. If not found (or all active decisions had empty remark), pick any meaningful non-NSP/non-trivial remark
        if (!latestObjection) {
            for (const item of auditTrail) {
                const rem = (item.remark || '').trim();
                if (rem.length > 3 && !/shared with nsp|disbursed|^(ok|done|ok\s*done|approved.*|payment sanctioned)$/i.test(rem)) {
                    latestObjection = rem;
                    break;
                }
            }
        }
        // 3. Clean status-based fallback
        if (!latestObjection) {
            if (/disbursed/i.test(current_status)) {
                latestObjection = 'Scholarship Disbursed';
            } else if (/pending/i.test(current_status)) {
                latestObjection = 'Pending Verification';
            } else {
                latestObjection = current_status || 'Document verification in progress';
            }
        }
    }

    const activeSessions = getActiveSessions();
    let academic_year = activeSessions[state.currentSessionIndex] || '2025-26';
    if (app_id.includes('2022-23')) academic_year = '2022-23';
    else if (app_id.includes('2023-24')) academic_year = '2023-24';
    else if (app_id.includes('2024-25')) academic_year = '2024-25';
    else if (app_id.includes('2025-26')) academic_year = '2025-26';
    else if (app_id.includes('2026-27')) academic_year = '2026-27';

    return {
        id: Date.now() + Math.floor(Math.random() * 1000),
        academic_year,
        student_name: name || 'Student',
        father_name: father || '',
        mother_name: mother || '',
        dob: dob || '',
        mobile_number: mob || '',
        email: email || '',
        caste_category: caste || 'SC',
        jan_aadhar: jan_aadhar || '',
        aadhaar: aadhaar || '',
        district: district || 'SIKAR',
        tehsil: tehsil || 'LAXMANGARH',
        application_id: app_id || '',
        year_of_study: app_id.includes('YEAR 2') ? 'YEAR 2' : (app_id.includes('YEAR 3') ? 'YEAR 3' : 'YEAR 1'),
        course: 'BHM',
        bank_name: bank_name || '',
        bank_acc: bank_acc || '',
        ifsc: ifsc || '',
        admission_date: adm_date || '',
        fee_amount: fee,
        current_status: current_status || 'PENDING',
        objection_details: latestObjection || 'Document verification in progress',
        audit_trail: auditTrail,
        form_extracted: true,
        institute: 'A K INTERNATIONAL COLLEGE OF HOTEL MANAGEMENT, LAXMANGARH (SIKAR)'
    };
}

async function handleFormPage() {
    lastHeartbeat = Date.now();
    setHudStatus("Waiting for student form fields...");

    // Wait up to 5 seconds until student text has rendered
    const waitStart = Date.now();
    while (Date.now() - waitStart < 5000) {
        const txt = (document.body ? document.body.innerText : '') || '';
        if (/SCHOLARSHIP\//i.test(txt) && (/Mother Name|Father Name|माता|पिता/i.test(txt))) {
            break;
        }
        await sleep(300);
    }

    try {
        const formData = extractCurrentFormFields(document);
        if (formData && (formData.student_name || formData.application_id)) {
            addStudentData(formData);
            state.waitingForReturn = false;
            saveState();
            lastHeartbeat = Date.now();
            setHudStatus(`Extracted: ${formData.student_name} (${formData.father_name || 'OK'})`);
        } else {
            addLog("Warning: Could not parse form fields on form page");
        }
    } catch (e) {
        addLog(`Form parse error: ${e.message}`);
    }

    await sleep(700);
    setHudStatus("Closing form to return to dashboard...");

    const closeBtn = getCloseButton(document);
    if (closeBtn) {
        triggerNativeClick(closeBtn);
        // Only fall back after 8 seconds if Close button failed to navigate
        setTimeout(() => {
            if (detectPageKind() === 'form') {
                addLog("Close redirect slow -> trying history.back()");
                if (window.opener) window.close();
                else window.history.back();
            }
        }, 8000);
    } else {
        if (window.opener) window.close();
        else window.history.back();
    }
}

// ==========================================
// DASHBOARD HANDLER (InstituteDashboard.aspx)
// ==========================================
async function handleDashboardPage() {
    lastHeartbeat = Date.now();
    hookAspNetUpdatePanel();

    if (isAspNetBusy()) {
        setHudStatus("Waiting for portal server response...");
        setTimeout(runScraperLoop, 800);
        return;
    }

    // 1. Check inline modal student form first
    const modalForm = getVisibleModalForm();
    if (modalForm) {
        setHudStatus("Extracting student form from modal...");
        await sleep(500);
        try {
            const formData = extractCurrentFormFields(modalForm);
            if (formData && (formData.student_name || formData.application_id)) {
                addStudentData(formData);
                setHudStatus(`Extracted: ${formData.student_name}`);
            }
        } catch (e) {}

        const closeBtn = getCloseButton(modalForm);
        if (closeBtn) triggerNativeClick(closeBtn);
        await sleep(700);
        dismissAllPopups();
        state.waitingForReturn = false;
        saveState();
        setTimeout(runScraperLoop, 600);
        return;
    }

    // 2. Dismiss any sequential welcome/return popups completely before touching controls
    if (hasActiveNoticePopup()) {
        setHudStatus("Dismissing portal notice popup...");
        for (let p = 0; p < 6; p++) {
            dismissAllPopups();
            await sleep(350);
            if (!hasActiveNoticePopup()) {
                await sleep(300); // wait briefly for 2nd sequential popup
                dismissAllPopups();
                if (!hasActiveNoticePopup()) break;
            }
        }
    }

    if (state.waitingForReturn) {
        state.waitingForReturn = false;
        saveState();
    }

    // 3. Check if requested academic session(s) finished
    const activeSessions = getActiveSessions();
    if (state.currentSessionIndex >= activeSessions.length) {
        const doneMsg = state.scanScope === 'SINGLE'
            ? `🎉 Finished ${activeSessions[0]} scan!`
            : "🎉 All sessions (2022-2027) completed!";
        setHudStatus(doneMsg);
        const shouldAutoPublish = !state.completedRunPublished;
        state.isRunning = false;
        state.completedRunPublished = true;
        saveState();
        exportScrapedData();
        if (shouldAutoPublish) {
            await triggerGitHubPublish(true);
        }
        createOrUpdateHud();
        return;
    }

    const targetYear = activeSessions[state.currentSessionIndex];
    const yearSelect = getAcademicYearSelect();
    const statusSelect = getStatusSelect();
    const searchBtn = getSearchButton();

    if (!yearSelect || !searchBtn) {
        setHudStatus("Waiting for Academic Year & Search controls...");
        setTimeout(runScraperLoop, 1500);
        return;
    }

    // 4. Select Academic Year if not already on targetYear
    const currentSelectedYear = (yearSelect.options[yearSelect.selectedIndex]?.text || '').trim();
    if (!currentSelectedYear.includes(targetYear)) {
        setHudStatus(`Selecting Academic Year: ${targetYear}...`);
        let found = false;
        for (let i = 0; i < yearSelect.options.length; i++) {
            if (yearSelect.options[i].text.includes(targetYear)) {
                yearSelect.selectedIndex = i;
                yearSelect.dispatchEvent(new Event('change', { bubbles: true }));
                found = true;
                break;
            }
        }

        if (!found) {
            addLog(`Year ${targetYear} missing in dropdown, skipping.`);
            state.currentSessionIndex++;
            state.currentRowIndex = 0;
            state.currentPage = 1;
            state.lastSearchedSession = null;
            state.searchRetries = 0;
            saveState();
            setTimeout(runScraperLoop, 700);
            return;
        }

        // Wait briefly in case AcademicYear dropdown triggered an UpdatePanel postback
        await sleep(700);
        if (isAspNetBusy()) {
            setHudStatus(`Loading ${targetYear} controls...`);
            return; // endRequest hook will call runScraperLoop
        }
    }

    // 5. Ensure Status dropdown is ALL
    if (statusSelect) {
        const curStatus = (statusSelect.options[statusSelect.selectedIndex]?.text || '').trim().toUpperCase();
        if (curStatus !== 'ALL') {
            for (let i = 0; i < statusSelect.options.length; i++) {
                if (statusSelect.options[i].text.trim().toUpperCase() === 'ALL' || statusSelect.options[i].value.trim().toUpperCase() === 'ALL') {
                    statusSelect.selectedIndex = i;
                    statusSelect.dispatchEvent(new Event('change', { bubbles: true }));
                    addLog("Set Status = ALL");
                    await sleep(400);
                    break;
                }
            }
            if (isAspNetBusy()) return;
            state.lastSearchedSession = targetYear;
            state.searchRetries = 1;
            saveState();
            setHudStatus(`Searching ${targetYear} (Status: ALL)...`);
            triggerNativeClick(getSearchButton() || searchBtn);
            setTimeout(runScraperLoop, 5000);
            return;
        }
    }

    // 6. Locate Student Table (click Search if not loaded yet)
    const table = getStudentTable();
    if (!table || state.lastSearchedSession !== targetYear) {
        // Note: if table exists AND its rows already belong to targetYear, mark lastSearchedSession cleanly
        const existingRows = table ? getStudentRows(table) : [];
        const tableMatchesYear = existingRows.length > 0 && existingRows.some(r => (r.innerText || '').includes(targetYear));

        if (!tableMatchesYear) {
            const bodyTxt = (document.body ? document.body.innerText : '') || '';
            const explicitEmpty = /no record found|कोई रिकॉर्ड नहीं/i.test(bodyTxt) || /no record found/i.test(lastPortalAlert);
            const retries = state.lastSearchedSession === targetYear ? (state.searchRetries || 0) : 0;
            if ((explicitEmpty && retries >= 1) || retries >= 2) {
                lastPortalAlert = '';
                setHudStatus(`No applications for ${targetYear}. Moving to next year.`);
                await sleep(1000);
                state.currentSessionIndex++;
                state.currentRowIndex = 0;
                state.currentPage = 1;
                state.lastSearchedSession = null;
                state.searchRetries = 0;
                saveState();
                setTimeout(runScraperLoop, 700);
                return;
            }

            state.lastSearchedSession = targetYear;
            state.searchRetries = retries + 1;
            saveState();
            setHudStatus(`Clicking Search for ${targetYear} (Try ${state.searchRetries})...`);
            triggerNativeClick(getSearchButton() || searchBtn);
            setTimeout(runScraperLoop, 5000);
            return;
        } else {
            state.lastSearchedSession = targetYear;
            saveState();
        }
    }

    // 7. Try maximizing Records Per Page once per page load to cut down pagination
    if (!pageSizeAttempted) {
        const sizeSel = getRecordsPerPageSelect();
        if (sizeSel) {
            const curSize = parseInt(sizeSel.value || sizeSel.options[sizeSel.selectedIndex]?.text || '10', 10);
            if (!isNaN(curSize) && curSize < 50) {
                let bestIdx = -1;
                let bestNum = curSize;
                for (let i = 0; i < sizeSel.options.length; i++) {
                    const n = parseInt(sizeSel.options[i].text.trim(), 10);
                    if (!isNaN(n) && n > bestNum && n <= 200) {
                        bestNum = n;
                        bestIdx = i;
                    }
                }
                pageSizeAttempted = true;
                if (bestIdx >= 0) {
                    addLog(`Increasing Records Per Page from ${curSize} to ${bestNum}`);
                    sizeSel.selectedIndex = bestIdx;
                    sizeSel.dispatchEvent(new Event('change', { bubbles: true }));
                    setHudStatus(`Expanding table to ${bestNum} records/page...`);
                    setTimeout(runScraperLoop, 4500);
                    return;
                }
            }
        }
        pageSizeAttempted = true;
    }

    // 8. Sync Table Page with state.currentPage
    const curTablePage = getCurrentTablePage();
    if (curTablePage !== state.currentPage) {
        const pageRetries = state.pageSyncRetries || 0;
        const targetPageBtn = getPageLink(document, state.currentPage);
        if (targetPageBtn && pageRetries < 2) {
            state.pageSyncRetries = pageRetries + 1;
            saveState();
            setHudStatus(`Switching to page ${state.currentPage} (Try ${state.pageSyncRetries})...`);
            triggerNativeClick(targetPageBtn);
            setTimeout(runScraperLoop, 5000);
            return;
        } else {
            addLog(`Page sync settled on page ${curTablePage}`);
            state.currentPage = curTablePage;
            state.pageSyncRetries = 0;
            saveState();
        }
    } else {
        state.pageSyncRetries = 0;
    }

    // 9. Read Student Rows
    const rows = getStudentRows(table);
    if (rows.length === 0) {
        setHudStatus(`0 rows in table for ${targetYear}. Next session...`);
        await sleep(1000);
        state.currentSessionIndex++;
        state.currentRowIndex = 0;
        state.currentPage = 1;
        state.lastSearchedSession = null;
        state.searchRetries = 0;
        saveState();
        setTimeout(runScraperLoop, 700);
        return;
    }

    // Save basic table fields for all visible rows first
    preExtractTableRows(rows, targetYear);

    // 10. Find first row on this page not yet deep-extracted or skipped
    let nextRowIdx = -1;
    for (let i = 0; i < rows.length; i++) {
        const cells = Array.from(rows[i].children).filter(c => c.tagName === 'TD').map(c => c.innerText.trim());
        const rName = cells[3] || '';
        const rAppId = normalizeAppId(cells[5] || '');
        if (!isRowDone(rAppId, rName)) {
            nextRowIdx = i;
            break;
        }
    }

    // 11. If all rows on this page are done -> Go to Next Page or Next Year
    if (nextRowIdx === -1) {
        state.currentRowIndex = rows.length;
        const nextPageBtn = getNextPageLink(document);
        if (nextPageBtn) {
            setHudStatus(`Page ${state.currentPage} done! Opening page ${state.currentPage + 1}...`);
            state.currentPage++;
            state.currentRowIndex = 0;
            state.pageSyncRetries = 0;
            state.waitingForReturn = false;
            saveState();
            triggerNativeClick(nextPageBtn);
            setTimeout(runScraperLoop, 5000);
            return;
        } else {
            setHudStatus(`Finished ${targetYear}! Moving to next year...`);
            await sleep(1000);
            state.currentSessionIndex++;
            state.currentPage = 1;
            state.currentRowIndex = 0;
            state.lastSearchedSession = null;
            state.searchRetries = 0;
            state.pageSyncRetries = 0;
            state.waitingForReturn = false;
            saveState();
            setTimeout(runScraperLoop, 800);
            return;
        }
    }

    state.currentRowIndex = nextRowIdx;

    // 12. Open Target Student's Profile
    const targetRow = rows[nextRowIdx];
    const rowCells = Array.from(targetRow.children).filter(c => c.tagName === 'TD').map(c => c.innerText.trim());
    const studentName = rowCells[3] || '';
    const fullAppId = normalizeAppId(rowCells[5] || '');
    const shortId = fullAppId.split(' ')[0] || `${targetYear}_P${state.currentPage}_R${nextRowIdx}`;

    state.attemptCounts = state.attemptCounts || {};
    state.skippedIds = state.skippedIds || [];
    const attempts = state.attemptCounts[shortId] || 0;

    if (attempts >= 2) {
        addLog(`Skipping ${studentName} (${shortId}) after 2 failed open tries.`);
        if (!state.skippedIds.includes(shortId)) state.skippedIds.push(shortId);
        state.waitingForReturn = false;
        saveState();
        setTimeout(runScraperLoop, 400);
        return;
    }

    const eyeBtn = getEyeButton(targetRow);
    if (!eyeBtn) {
        addLog(`No Eye button for ${studentName}, skipping row.`);
        if (!state.skippedIds.includes(shortId)) state.skippedIds.push(shortId);
        saveState();
        setTimeout(runScraperLoop, 400);
        return;
    }

    state.attemptCounts[shortId] = attempts + 1;
    state.waitingForReturn = true;
    state.lastActionTime = Date.now();
    state.lastSignature = `${targetYear}|${state.currentPage}|${shortId}|${attempts + 1}`;
    saveState();
    createOrUpdateHud();

    setHudStatus(`Opening P${state.currentPage} #${nextRowIdx + 1}/${rows.length}: ${studentName}`);
    await sleep(350);

    if (hasActiveNoticePopup()) {
        dismissAllPopups();
        await sleep(300);
    }

    triggerNativeClick(eyeBtn);
    lastHeartbeat = Date.now();

    // Recovery fallback if the Eye click neither opened a new page nor triggered an inline modal within 14s
    setTimeout(() => {
        reloadStateFromStorage();
        if (state.waitingForReturn && Date.now() - (state.lastActionTime || 0) >= 13500 && detectPageKind() === 'dashboard') {
            if (!isAspNetBusy()) {
                addLog(`Timeout waiting for ${studentName} form; recovering...`);
                state.waitingForReturn = false;
                saveState();
                loopRunning = false;
                runScraperLoop();
            }
        }
    }, 14500);
}

function preExtractTableRows(rows, academicYear) {
    for (const row of rows) {
        const cells = Array.from(row.children).filter(c => c.tagName === 'TD').map(c => c.innerText.trim());
        if (cells.length >= 9) {
            const studentName = cells[3] || '';
            const mobile = (cells[4] || '').replace(/[^0-9]/g, '');
            const appId = normalizeAppId(cells[5] || '');
            const status = cells[8] || 'PENDING';
            const attendance = parseInt(cells[9] || '1', 10);
            const pendingDays = parseInt(cells[10] || '0', 10);

            if (studentName && appId) {
                addStudentData({
                    sr_no: cells[0] || '',
                    academic_year: cells[1] || academicYear,
                    submit_date: cells[2] || '',
                    student_name: studentName,
                    mobile_number: mobile,
                    application_id: appId,
                    year_of_study: appId.includes('YEAR 2') ? 'YEAR 2' : (appId.includes('YEAR 3') ? 'YEAR 3' : 'YEAR 1'),
                    course: 'BHM',
                    caste_category: cells[6] || 'SC',
                    scheme_name: cells[7] || 'SCHEME OF POST METRIC SCHOLARSHIP FOR THE SCHEDULE CASTE',
                    current_status: status,
                    attendance_count: isNaN(attendance) ? 1 : attendance,
                    pending_days: isNaN(pendingDays) ? 0 : pendingDays,
                    institute: 'A K INTERNATIONAL COLLEGE OF HOTEL MANAGEMENT, LAXMANGARH (SIKAR)'
                });
            }
        }
    }
}

// ==========================================
// MASTER EXPORT (JSON & CSV)
// ==========================================
function exportScrapedData() {
    const data = getScrapedData();
    if (data.length === 0) {
        alert("No student data has been extracted yet!");
        return;
    }

    const dateStamp = new Date().toISOString().slice(0, 10);
    downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `Samaj_Kalyan_Master_Data_${dateStamp}.json`);

    const headers = [
        'Academic Year', 'Student Name', 'Father Name', 'Mother Name', 'Mobile Number',
        'Application ID', 'Course', 'Year of Study', 'Caste', 'Status',
        'Attendance Count', 'Pending Days', 'Bank Name', 'Account Number', 'IFSC',
        'Fee Amount', 'Objection Remarks', 'Submit Date', 'Institute'
    ];
    const csvRows = data.map((s) => [
        `"${s.academic_year || ''}"`,
        `"${(s.student_name || '').replace(/"/g, '""')}"`,
        `"${(s.father_name || '').replace(/"/g, '""')}"`,
        `"${(s.mother_name || '').replace(/"/g, '""')}"`,
        `"${s.mobile_number || ''}"`,
        `"${s.application_id || ''}"`,
        '"BHM"',
        `"${s.year_of_study || ''}"`,
        `"${s.caste_category || ''}"`,
        `"${(s.current_status || '').replace(/"/g, '""')}"`,
        s.attendance_count ?? 1,
        s.pending_days ?? 0,
        `"${(s.bank_name || '').replace(/"/g, '""')}"`,
        `"${s.bank_acc || ''}"`,
        `"${s.ifsc || ''}"`,
        `"${s.fee_amount || s.fee_receipt_amount || '70000.00'}"`,
        `"${(s.objection_details || '').replace(/"/g, '""')}"`,
        `"${s.submit_date || ''}"`,
        `"${s.institute || 'A K INTERNATIONAL COLLEGE OF HOTEL MANAGEMENT, LAXMANGARH (SIKAR)'}"`
    ]);

    const csvContent = '\uFEFF' + [headers.join(','), ...csvRows.map(r => r.join(','))].join('\n');
    downloadBlob(new Blob([csvContent], { type: 'text/csv;charset=utf-8;' }), `Samaj_Kalyan_Master_Data_${dateStamp}.csv`);
    addLog(`Exported ${data.length} records to JSON & CSV!`);
}

function downloadBlob(blob, filename) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
}

// ==========================================
// MAIN LOOP + WATCHDOG + BFCACHE RESUME
// ==========================================
async function runScraperLoop() {
    if (loopRunning) return;
    loopRunning = true;
    lastHeartbeat = Date.now();

    try {
        reloadStateFromStorage();
        createOrUpdateHud();

        if (!state.isRunning) {
            const activeSessions = getActiveSessions();
            const hasCompleted = state.completedRunPublished || (state.currentSessionIndex >= activeSessions.length && getScrapedData().length > 0);
            setHudStatus(hasCompleted ? "Scan completed! Pick This Year or All Years to run again." : "Standby — Pick This Year or All Years when ready.");
            return;
        }

        if (state.isPaused) {
            setHudStatus("Paused. Click ▶ Resume on HUD.");
            return;
        }

        const kind = detectPageKind();
        if (kind === 'form') {
            await handleFormPage();
            return;
        }

        if (kind === 'dashboard') {
            await handleDashboardPage();
            return;
        }

        setHudStatus("Waiting for Scholarship Institute Dashboard...");
    } catch (err) {
        addLog(`Loop error: ${err.message}`);
        setTimeout(runScraperLoop, 2000);
    } finally {
        loopRunning = false;
    }
}

// Watchdog: recovers automatically if the dashboard stalls for >16 seconds
setInterval(() => {
    reloadStateFromStorage();
    if (!state.isRunning || state.isPaused) return;
    hookAspNetUpdatePanel();

    const idleMs = Date.now() - lastHeartbeat;
    if (idleMs > 16000 && !isAspNetBusy()) {
        addLog(`Watchdog wake-up after ${Math.round(idleMs / 1000)}s idle`);
        loopRunning = false;
        state.waitingForReturn = false;
        saveState();
        runScraperLoop();
    }
}, 3000);

// ==========================================
// BACKGROUND BRIDGE & GITHUB AUTO-PUBLISH
// ==========================================
const pendingBgRequests = new Map();

window.addEventListener('SK_BG_RESULT', (event) => {
    try {
        const msg = typeof event.detail === 'string' ? JSON.parse(event.detail) : event.detail;
        if (!msg || !msg.requestId) return;
        const cb = pendingBgRequests.get(msg.requestId);
        if (cb) {
            pendingBgRequests.delete(msg.requestId);
            cb(msg.result);
        }
    } catch (e) {}
});

function callBackground(type, extraPayload = {}, timeoutMs = 25000) {
    return new Promise((resolve) => {
        const requestId = `ext_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const timer = setTimeout(() => {
            pendingBgRequests.delete(requestId);
            resolve({ ok: false, bridgeMissing: true, error: 'Extension background worker unavailable (console script mode)' });
        }, timeoutMs);

        pendingBgRequests.set(requestId, (result) => {
            clearTimeout(timer);
            resolve(result || { ok: false, error: 'Empty response' });
        });

        window.dispatchEvent(new CustomEvent('SK_EXT_TO_BG', {
            detail: JSON.stringify({ requestId, type, ...extraPayload })
        }));
    });
}

async function refreshGithubHudState() {
    const res = await callBackground('GET_GH_STATE', {}, 2500);
    if (!res || !res.ok) {
        setGithubHudStatus('GitHub Auto-Sync: Console / Standalone Mode', '#94a3b8');
        return;
    }
    if (!res.hasToken) {
        setGithubHudStatus('GitHub Sync: Add Token in Extension Icon (once)', '#f59e0b');
    } else if (res.lastPublishStatus && res.lastPublishStatus.state === 'success') {
        const dt = res.lastPublishStatus.updatedAt ? res.lastPublishStatus.updatedAt.slice(0, 10) : '';
        setGithubHudStatus(`✅ GitHub Synced (${res.lastPublishStatus.count} rows${dt ? ' • ' + dt : ''})`, '#34d399');
    } else if (res.autoPublish) {
        setGithubHudStatus(`🚀 GitHub Auto-Sync Ready (${res.owner}/${res.repo})`, '#38bdf8');
    } else {
        setGithubHudStatus('GitHub Auto-Publish: Manual only', '#94a3b8');
    }
}

async function triggerGitHubPublish(auto = false) {
    const records = getScrapedData();
    if (!records || records.length === 0) {
        setGithubHudStatus('⚠️ No extracted records to publish yet', '#f59e0b');
        return { ok: false, error: 'No records extracted yet' };
    }

    const scannedSessions = getActiveSessions();
    const isSingle = state.scanScope === 'SINGLE' && scannedSessions.length === 1;
    const replaceMode = isSingle ? 'replace_sessions' : 'replace_all';

    setGithubHudStatus(
        isSingle
            ? `⏳ Updating ${scannedSessions[0]} (${records.length} rows) on GitHub...`
            : `⏳ Replacing website data (${records.length} records)...`,
        '#38bdf8'
    );
    addLog(`Publishing ${records.length} records (${replaceMode}) to GitHub website...`);

    const res = await callBackground('PUBLISH_GITHUB', { records, auto, replaceMode, scannedSessions }, 35000);
    if (res && res.ok) {
        if (res.skippedDisabled) {
            setGithubHudStatus('GitHub Auto-Publish paused (click 🚀 GitHub to push)', '#94a3b8');
        } else {
            const cfTag = res.cfOk ? ' + Android App' : '';
            const msg = res.replaceMode === 'replace_sessions' && res.scannedSessions?.length
                ? `✅ Updated ${res.scannedSessions.join(',')}${cfTag} (${res.scannedCount} rows • ${res.count} total)`
                : `✅ Website${cfTag} Updated! ${res.count} records (${(res.commitSha || '').slice(0, 7)})`;
            setGithubHudStatus(msg, '#34d399');
            setHudStatus(`🌐 Synced${cfTag}! (${res.count} total records)`);
            addLog(`Sync succeeded!${res.commitSha ? ' GitHub commit ' + res.commitSha.slice(0, 7) + '.' : ''}${res.cfOk ? ' Android App updated.' : ''}`);
        }
    } else if (res && res.needsToken) {
        setGithubHudStatus('⚠️ Click Extension Icon -> Save GitHub Token once!', '#f59e0b');
        addLog('GitHub token missing: saved snapshot in extension storage.');
    } else {
        const errText = (res && res.error) ? res.error : 'GitHub push failed';
        const prefix = (res && res.cfOk) ? '📱 App synced • ❌ ' : '❌ ';
        setGithubHudStatus(`${prefix}${errText.slice(0, 54)}`, '#f87171');
        addLog(`Publish error: ${errText}`);
    }
    return res;
}

window.addEventListener('SK_BG_TO_EXT', async (event) => {
    try {
        const msg = typeof event.detail === 'string' ? JSON.parse(event.detail) : event.detail;
        if (!msg || !msg.action) return;

        let payload = { ok: true };
        if (msg.action === 'getStatus') {
            reloadStateFromStorage();
            payload = { state, count: getScrapedData().length, portalYear: getCurrentPortalAcademicYear() };
        } else if (msg.action === 'startScan') {
            const singleTarget = msg.scope === 'SINGLE' ? (msg.year || 'CURRENT') : null;
            startFreshScan(singleTarget);
            payload = { state, count: getScrapedData().length, portalYear: getCurrentPortalAcademicYear() };
        } else if (msg.action === 'stopScan') {
            stopScanToStandby();
            payload = { state, count: getScrapedData().length };
        } else if (msg.action === 'togglePause') {
            if (!state.isRunning) {
                startFreshScan();
            } else {
                state.isPaused = !state.isPaused;
                saveState();
                createOrUpdateHud();
                if (!state.isPaused) {
                    lastHeartbeat = Date.now();
                    runScraperLoop();
                }
            }
            payload = { state, count: getScrapedData().length };
        } else if (msg.action === 'exportData') {
            exportScrapedData();
            payload = { ok: true, count: getScrapedData().length };
        } else if (msg.action === 'freshRestart') {
            stopScanToStandby();
            payload = { state, count: getScrapedData().length };
        } else if (msg.action === 'publishNow') {
            payload = await triggerGitHubPublish(false);
        }

        if (msg.requestId) {
            window.dispatchEvent(new CustomEvent('SK_EXT_RESPONSE', {
                detail: JSON.stringify({ requestId: msg.requestId, payload })
            }));
        }
    } catch (e) {}
});

window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
        addLog("Page restored from bfcache -> resuming");
        loopRunning = false;
        setTimeout(runScraperLoop, 400);
    }
});

createOrUpdateHud();
refreshGithubHudState();
runScraperLoop();
