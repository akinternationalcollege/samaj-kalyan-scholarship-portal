/**
 * Popup Script v5.1.0 for Samaj Kalyan Auto-Extractor Extension
 */

const TARGET_SESSIONS = ['2022-23', '2023-24', '2024-25', '2025-26', '2026-27'];

function sendTabCommand(payload, callback) {
    const msg = typeof payload === 'string' ? { action: payload } : payload;
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (!tabs[0]?.id) {
            if (callback) callback(null);
            return;
        }
        chrome.tabs.sendMessage(tabs[0].id, msg, (response) => {
            if (chrome.runtime.lastError) {
                if (callback) callback(null);
                return;
            }
            if (callback) callback(response || null);
        });
    });
}

document.addEventListener('DOMContentLoaded', () => {
    updatePopupUI();
    refreshGitHubState();
    refreshWaPopupState();
    setInterval(() => {
        updatePopupUI();
        refreshWaPopupState();
    }, 1200);

    document.getElementById('btnStartYear').addEventListener('click', () => {
        const yearVal = document.getElementById('popupYearSelect').value || 'CURRENT';
        sendTabCommand({ action: 'startScan', scope: 'SINGLE', year: yearVal }, () => updatePopupUI());
    });

    document.getElementById('btnStartAll').addEventListener('click', () => {
        sendTabCommand({ action: 'startScan', scope: 'ALL' }, () => updatePopupUI());
    });

    document.getElementById('btnToggle').addEventListener('click', () => {
        sendTabCommand('togglePause', () => updatePopupUI());
    });

    document.getElementById('btnExport').addEventListener('click', () => {
        sendTabCommand('exportData');
    });

    document.getElementById('btnFresh').addEventListener('click', () => {
        sendTabCommand('stopScan', () => updatePopupUI());
    });

    document.getElementById('btnOpenPortal').addEventListener('click', () => {
        chrome.tabs.create({ url: 'https://sjmsnew.rajasthan.gov.in/scholarship/InstituteDashboard.aspx' });
    });

    document.getElementById('btnOpenWebsiteWa').addEventListener('click', () => {
        chrome.tabs.create({ url: 'https://akinternationalcollege.github.io/samaj-kalyan-scholarship-portal/?wa=alerts' });
    });

    document.getElementById('btnStopWaPopup').addEventListener('click', () => {
        chrome.runtime.sendMessage({ action: 'WA_STOP_QUEUE' }, () => refreshWaPopupState());
    });

    document.getElementById('btnToggleSetup').addEventListener('click', () => {
        document.getElementById('ghSetupBox').classList.toggle('hidden');
    });

    document.getElementById('chkAutoPublish').addEventListener('change', (e) => {
        chrome.runtime.sendMessage({
            action: 'SAVE_GH_CONFIG',
            autoPublish: e.target.checked,
            verifyToken: false
        }, () => refreshGitHubState());
    });

    document.getElementById('btnToggleCfSetup').addEventListener('click', () => {
        document.getElementById('cfSetupBox').classList.toggle('hidden');
    });

    document.getElementById('chkAutoCf').addEventListener('change', (e) => {
        chrome.runtime.sendMessage({
            action: 'SAVE_CF_CONFIG',
            autoSync: e.target.checked,
            verifySecret: false
        }, () => refreshGitHubState());
    });

    async function ensureWorkerPermission() {
        try {
            if (chrome.permissions && chrome.permissions.request) {
                await chrome.permissions.request({
                    origins: ['https://priority-siren-relay.ak-college-alerts.workers.dev/*']
                });
            }
        } catch (_e) {}
    }

    document.getElementById('btnSaveCfSecret').addEventListener('click', async () => {
        const adminSecret = document.getElementById('inpCfSecret').value.trim();
        const msgEl = document.getElementById('cfSaveMsg');
        if (!adminSecret) {
            msgEl.style.color = '#fbbf24';
            msgEl.innerText = 'Please paste your Control Panel Admin Secret first.';
            return;
        }
        msgEl.style.color = '#38bdf8';
        msgEl.innerText = 'Verifying Admin Secret with Cloudflare...';

        await ensureWorkerPermission();
        chrome.runtime.sendMessage({ action: 'SAVE_CF_CONFIG', adminSecret, autoSync: true }, (resp) => {
            if (resp && resp.ok) {
                document.getElementById('inpCfSecret').value = '';
                msgEl.style.color = '#34d399';
                msgEl.innerText = 'Connected! Finished scans will now auto-update the Android App too.';
                refreshGitHubState();
            } else {
                msgEl.style.color = '#f87171';
                msgEl.innerText = (resp && resp.error) ? resp.error : 'Verification failed.';
            }
        });
    });

    document.getElementById('btnClearCfSecret').addEventListener('click', () => {
        chrome.runtime.sendMessage({ action: 'SAVE_CF_CONFIG', clearSecret: true, verifySecret: false }, () => {
            const msgEl = document.getElementById('cfSaveMsg');
            msgEl.style.color = '#94a3b8';
            msgEl.innerText = 'Saved Admin Secret cleared.';
            refreshGitHubState();
        });
    });

    async function triggerFullPublishNow() {
        const statusEl = document.getElementById('ghStatusText');
        const cfStatusEl = document.getElementById('cfStatusText');
        statusEl.style.color = '#38bdf8';
        statusEl.innerText = 'Syncing latest extracted data...';
        if (cfStatusEl) {
            cfStatusEl.style.color = '#38bdf8';
            cfStatusEl.innerText = 'Syncing to Android App database...';
        }
        await ensureWorkerPermission();

        sendTabCommand('publishNow', (tabResp) => {
            if (tabResp) {
                refreshGitHubState();
                return;
            }
            chrome.runtime.sendMessage({ action: 'PUBLISH_CACHED_SNAPSHOT' }, (bgResp) => {
                if (bgResp && !bgResp.ok && bgResp.error) {
                    statusEl.style.color = '#f87171';
                    statusEl.innerText = bgResp.error;
                }
                refreshGitHubState();
            });
        });
    }

    async function triggerCfOnlySyncNow() {
        const cfStatusEl = document.getElementById('cfStatusText');
        if (cfStatusEl) {
            cfStatusEl.style.color = '#38bdf8';
            cfStatusEl.innerText = 'Syncing latest records to Android App...';
        }
        await ensureWorkerPermission();
        chrome.runtime.sendMessage({ action: 'SYNC_CF_ONLY' }, (resp) => {
            if (cfStatusEl && resp && !resp.ok && resp.error) {
                cfStatusEl.style.color = '#f87171';
                cfStatusEl.innerText = resp.error;
            }
            refreshGitHubState();
        });
    }

    document.getElementById('btnPublishNow').addEventListener('click', triggerFullPublishNow);
    document.getElementById('btnSyncCfNow').addEventListener('click', triggerCfOnlySyncNow);

    document.getElementById('btnSaveToken').addEventListener('click', () => {
        const token = document.getElementById('inpGhToken').value.trim();
        const msgEl = document.getElementById('ghSaveMsg');
        if (!token) {
            msgEl.style.color = '#fbbf24';
            msgEl.innerText = 'Please paste a GitHub token first.';
            return;
        }
        msgEl.style.color = '#38bdf8';
        msgEl.innerText = 'Verifying repository write access...';

        chrome.runtime.sendMessage({ action: 'SAVE_GH_CONFIG', token, autoPublish: true }, (resp) => {
            if (resp && resp.ok) {
                document.getElementById('inpGhToken').value = '';
                msgEl.style.color = '#34d399';
                msgEl.innerText = `Connected to ${resp.owner}/${resp.repo}! Future finished scans will auto-publish.`;
                refreshGitHubState();
            } else {
                msgEl.style.color = '#f87171';
                msgEl.innerText = (resp && resp.error) ? resp.error : 'Verification failed.';
            }
        });
    });

    document.getElementById('btnClearToken').addEventListener('click', () => {
        chrome.runtime.sendMessage({ action: 'SAVE_GH_CONFIG', clearToken: true, verifyToken: false }, () => {
            const msgEl = document.getElementById('ghSaveMsg');
            msgEl.style.color = '#94a3b8';
            msgEl.innerText = 'Saved GitHub token cleared.';
            refreshGitHubState();
        });
    });
});

function refreshGitHubState() {
    chrome.runtime.sendMessage({ action: 'GET_GH_STATE' }, (resp) => {
        if (!resp || !resp.ok) return;

        const badge = document.getElementById('ghBadge');
        const statusText = document.getElementById('ghStatusText');
        const setupBox = document.getElementById('ghSetupBox');
        const lnkWebsite = document.getElementById('lnkWebsite');
        const lnkCommit = document.getElementById('lnkCommit');

        document.getElementById('chkAutoPublish').checked = resp.autoPublish !== false;
        if (resp.websiteUrl) lnkWebsite.href = resp.websiteUrl;

        const cf = resp.cf || {};
        const cfBadge = document.getElementById('cfBadge');
        const cfStatusText = document.getElementById('cfStatusText');
        const cfSetupBox = document.getElementById('cfSetupBox');
        const chkAutoCf = document.getElementById('chkAutoCf');
        if (chkAutoCf) chkAutoCf.checked = cf.autoSync !== false;

        if (cfBadge && cfStatusText && cfSetupBox) {
            if (!cf.hasSecret) {
                cfBadge.className = 'badge badge-warn';
                cfBadge.innerText = 'Secret Needed';
                cfSetupBox.classList.remove('hidden');
                cfStatusText.style.color = '#fbbf24';
                cfStatusText.innerText = 'Add Control Panel Admin Secret once so finished scans auto-update AK College phones.';
            } else {
                cfBadge.className = 'badge badge-ok';
                cfBadge.innerText = 'Connected';
                const lastCf = cf.lastStatus;
                if (lastCf && lastCf.state === 'success') {
                    const cfWhen = lastCf.updatedAt ? new Date(lastCf.updatedAt).toLocaleString() : '';
                    cfStatusText.style.color = '#34d399';
                    cfStatusText.innerText = `Synced ${lastCf.count} students${cfWhen ? ' (' + cfWhen + ')' : ''}.`;
                } else if (lastCf && lastCf.state === 'error') {
                    cfStatusText.style.color = '#f87171';
                    cfStatusText.innerText = `Last Android sync error: ${lastCf.message}`;
                } else {
                    cfStatusText.style.color = '#cbd5e1';
                    cfStatusText.innerText = 'Auto-updates Android App student logins on every finished scan.';
                }
            }
        }

        if (!resp.hasToken) {
            badge.className = 'badge badge-warn';
            badge.innerText = 'Token Needed';
            setupBox.classList.remove('hidden');
            statusText.style.color = '#fbbf24';
            statusText.innerText = resp.cachedCount
                ? `Cached ${resp.cachedCount} scanned forms ready. Add GitHub Token below to push.`
                : 'Add GitHub Token once below so scans auto-publish on finish.';
            return;
        }

        badge.className = 'badge badge-ok';
        badge.innerText = 'Connected';

        const last = resp.lastPublishStatus;
        if (last && last.state === 'success') {
            const when = last.updatedAt ? new Date(last.updatedAt).toLocaleString() : '';
            statusText.style.color = '#34d399';
            statusText.innerText = `Synced ${last.count} records${when ? ' (' + when + ')' : ''}.`;
            if (last.commitUrl) {
                lnkCommit.href = last.commitUrl;
                lnkCommit.classList.remove('hidden');
            }
        } else if (last && last.state === 'error') {
            statusText.style.color = '#f87171';
            statusText.innerText = `Last error: ${last.message}`;
        } else {
            statusText.style.color = '#cbd5e1';
            statusText.innerText = `Auto-publishes on scan completion to ${resp.owner}/${resp.repo}.`;
        }
    });
}

function updatePopupUI() {
    sendTabCommand('getStatus', (response) => {
        if (!response) {
            document.getElementById('extStatus').innerText = 'Open Rajasthan SJE Dashboard tab to control live scan.';
            return;
        }

        const state = response.state || {};
        const count = response.count || 0;
        const sessions = Array.isArray(state.targetSessions) && state.targetSessions.length > 0 ? state.targetSessions : TARGET_SESSIONS;
        const isDone = Boolean(state.completedRunPublished || (state.currentSessionIndex >= sessions.length && count > 0));
        const currentYear = !state.isRunning
            ? (isDone ? 'Completed' : 'Standby')
            : (sessions[state.currentSessionIndex] || 'Done');

        document.getElementById('extSession').innerText = currentYear;
        document.getElementById('extCount').innerText = `${count} Forms`;

        const portalOpt = document.querySelector('#popupYearSelect option[value="CURRENT"]');
        if (portalOpt && response.portalYear) {
            portalOpt.text = `Portal (${response.portalYear})`;
        }

        const startRow = document.getElementById('popupStartRow');
        const toggleBtn = document.getElementById('btnToggle');

        if (!state.isRunning) {
            document.getElementById('extStatus').innerText = isDone
                ? `Completed! ${count} records ready. Choose This Year or All Years.`
                : 'Standby — Choose This Year or All Years to begin.';
            if (startRow) startRow.classList.remove('hidden');
            if (toggleBtn) toggleBtn.classList.add('hidden');
        } else {
            if (startRow) startRow.classList.add('hidden');
            if (toggleBtn) toggleBtn.classList.remove('hidden');
            if (state.isPaused) {
                document.getElementById('extStatus').innerText = `Paused (${currentYear}). Click ▶ Resume.`;
                toggleBtn.innerText = '▶ Resume';
                toggleBtn.className = 'btn btn-success';
            } else {
                const scopeLbl = state.scanScope === 'SINGLE' ? `${currentYear} Only` : currentYear;
                document.getElementById('extStatus').innerText = `Scanning P${state.currentPage || 1} row #${(state.currentRowIndex || 0) + 1} (${scopeLbl})...`;
                toggleBtn.innerText = '⏸ Pause';
                toggleBtn.className = 'btn btn-primary';
            }
        }
    });
}

function refreshWaPopupState() {
    chrome.runtime.sendMessage({ action: 'WA_GET_STATUS' }, (resp) => {
        if (!resp || !resp.ok || !resp.queue) return;
        const q = resp.queue;
        const card = document.getElementById('waPopupCard');
        const badge = document.getElementById('waPopupBadge');
        const txt = document.getElementById('waPopupText');
        const stopBtn = document.getElementById('btnStopWaPopup');
        if (!card) return;

        if (!q.running && q.total === 0) {
            card.classList.add('hidden');
            return;
        }
        card.classList.remove('hidden');
        badge.innerText = q.running ? `Sending ${(q.sentCount || 0) + (q.failedCount || 0)}/${q.total}` : 'Finished';
        badge.className = q.running ? 'badge badge-ok' : 'badge badge-warn';
        txt.innerText = q.statusText || '';
        stopBtn.classList.toggle('hidden', !q.running);
    });
}
