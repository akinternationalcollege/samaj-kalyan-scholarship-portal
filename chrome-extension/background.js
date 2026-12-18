/**
 * Samaj Kalyan Auto-Extractor v5.1.0 - Background Service Worker
 * Handles dataset normalization, file generation, and atomic GitHub publishing.
 */

const DEFAULT_GH_CONFIG = {
    owner: 'akinternationalcollege',
    repo: 'samaj-kalyan-scholarship-portal',
    branch: 'main',
    autoPublish: true,
    token: ''
};

const STORAGE_GH_CONFIG = 'sk_github_config_v1';
const STORAGE_GH_STATUS = 'sk_github_status_v1';
const STORAGE_LAST_SNAPSHOT = 'sk_last_scraped_snapshot_v1';

const DEFAULT_CF_CONFIG = {
    workerUrl: 'https://priority-siren-relay.ak-college-alerts.workers.dev',
    adminSecret: '',
    autoSync: true
};

const STORAGE_CF_CONFIG = 'sk_cloudflare_config_v1';
const STORAGE_CF_STATUS = 'sk_cloudflare_status_v1';

const YEAR_ORDER = {
    '2026-27': 0,
    '2025-26': 1,
    '2024-25': 2,
    '2023-24': 3,
    '2022-23': 4
};

let publishInFlight = null;

/** Encodes arbitrary UTF-8 strings cleanly to Base64 (safe for Devanagari text). */
function utf8ToBase64(text) {
    if (typeof TextEncoder !== 'undefined') {
        const bytes = new TextEncoder().encode(text);
        let binary = '';
        const chunkSize = 0x8000;
        for (let i = 0; i < bytes.length; i += chunkSize) {
            binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
        }
        return btoa(binary);
    }
    return Buffer.from(text, 'utf8').toString('base64');
}

/** Decodes GitHub UTF-8 Base64 content cleanly (safe for Devanagari text). */
function base64ToUtf8(b64) {
    const clean = String(b64 || '').replace(/\s+/g, '');
    if (!clean) return '';
    if (typeof TextDecoder !== 'undefined') {
        const bin = atob(clean);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) {
            bytes[i] = bin.charCodeAt(i);
        }
        return new TextDecoder('utf-8').decode(bytes);
    }
    return Buffer.from(clean, 'base64').toString('utf8');
}

/** Merges new records for selected session(s) cleanly without disturbing untouched years. */
function mergeRecordsForSessions(existingRecords, newRecords, scannedSessions) {
    const sessionSet = new Set(Array.isArray(scannedSessions) ? scannedSessions : []);
    const kept = Array.isArray(existingRecords)
        ? existingRecords.filter(r => r && !sessionSet.has(inferAcademicYear(r)))
        : [];
    return normalizeDataset([...kept, ...(Array.isArray(newRecords) ? newRecords : [])]);
}

/** Escapes a single CSV cell value consistently. */
function csvEscape(value) {
    if (value === undefined || value === null) return '';
    const str = String(value).replace(/\r\n|\r|\n/g, ' ');
    if (/[",]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}

/** Computes a deterministic non-cryptographic hash for duplicate-push protection. */
function fnv1aHash(str) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
        hash ^= str.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
}

function isValidStudentRecord(item) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
    const hasName = typeof item.student_name === 'string' && item.student_name.trim().length > 0;
    const hasAppId = typeof item.application_id === 'string' && item.application_id.trim().length > 0;
    return hasName || hasAppId;
}

function normalizeYearOfStudy(item) {
    const appId = String(item.application_id || '').toUpperCase();
    const raw = String(item.year_of_study || '').toUpperCase().trim();
    if (raw === 'YEAR 1' || raw === 'YEAR 2' || raw === 'YEAR 3') return raw;
    if (appId.includes('YEAR 2') || appId.includes('SEMESTER 3') || appId.includes('SEMESTER 4')) return 'YEAR 2';
    if (appId.includes('YEAR 3') || appId.includes('SEMESTER 5') || appId.includes('SEMESTER 6')) return 'YEAR 3';
    return 'YEAR 1';
}

function inferAcademicYear(item) {
    if (item.academic_year && /^\d{4}-\d{2}$/.test(String(item.academic_year).trim())) {
        return String(item.academic_year).trim();
    }
    const m = String(item.application_id || '').match(/(20\d{2}-\d{2})/);
    return m ? m[1] : '2025-26';
}

/**
 * Normalizes and deduplicates raw scraped student records strictly by Application ID
 * while guaranteeing unique numeric IDs and newest-first session ordering.
 */
function normalizeDataset(rawRecords) {
    if (!Array.isArray(rawRecords)) return [];

    const byKey = new Map();
    for (const raw of rawRecords) {
        if (!isValidStudentRecord(raw)) continue;

        const cleanAppId = String(raw.application_id || '').split('\n')[0].replace(/Current Status.*$/i, '').trim();
        const shortId = cleanAppId ? cleanAppId.split(' ')[0] : '';
        const academicYear = inferAcademicYear(raw);
        const dedupeKey = shortId || `${academicYear}|${String(raw.student_name || '').toUpperCase().trim()}`;

        const prev = byKey.get(dedupeKey) || {};
        const merged = { ...prev, ...raw };
        if (Array.isArray(prev.audit_trail) && prev.audit_trail.length > 0 && (!Array.isArray(raw.audit_trail) || raw.audit_trail.length === 0)) {
            merged.audit_trail = prev.audit_trail;
        }
        merged.application_id = cleanAppId || merged.application_id;
        merged.academic_year = academicYear;
        merged.form_extracted = Boolean(prev.form_extracted || raw.form_extracted);
        byKey.set(dedupeKey, merged);
    }

    const sorted = Array.from(byKey.values()).sort((a, b) => {
        const ya = YEAR_ORDER[a.academic_year] ?? 99;
        const yb = YEAR_ORDER[b.academic_year] ?? 99;
        if (ya !== yb) return ya - yb;
        const sa = parseInt(a.sr_no, 10) || 999999;
        const sb = parseInt(b.sr_no, 10) || 999999;
        if (sa !== sb) return sa - sb;
        return String(a.application_id || '').localeCompare(String(b.application_id || ''));
    });

    const usedIds = new Set();
    const baseId = Date.now();

    return sorted.map((item, idx) => {
        let uid = Number(item.id);
        if (!Number.isFinite(uid) || uid <= 0 || usedIds.has(uid)) {
            uid = baseId + idx + 1;
            while (usedIds.has(uid)) uid++;
        }
        usedIds.add(uid);

        const feeAmt = String(item.fee_amount || item.fee_receipt_amount || '70000.00');
        const pendingNum = Number(item.pending_days);
        const attNum = Number(item.attendance_count);
        const yearSr = parseInt(item.sr_no, 10);

        return {
            id: uid,
            sr_no: Number.isFinite(yearSr) && yearSr > 0 ? yearSr : idx + 1,
            academic_year: item.academic_year,
            submit_date: String(item.submit_date || item.admission_date || '').trim(),
            student_name: String(item.student_name || 'Unknown Student').toUpperCase().trim(),
            father_name: String(item.father_name || '').toUpperCase().trim(),
            mother_name: String(item.mother_name || '').toUpperCase().trim(),
            dob: String(item.dob || '').trim(),
            mobile_number: String(item.mobile_number || '').replace(/[^0-9]/g, ''),
            email: String(item.email || '').trim(),
            application_id: String(item.application_id || '').trim(),
            year_of_study: normalizeYearOfStudy(item),
            course: 'BHM',
            caste_category: String(item.caste_category || 'SC').toUpperCase().trim(),
            scheme_name: String(item.scheme_name || 'SCHEME OF POST METRIC SCHOLARSHIP FOR THE SCHEDULE CASTE').trim(),
            current_status: String(item.current_status || 'PENDING WITH VERIFIER').trim(),
            attendance_count: Number.isFinite(attNum) ? attNum : 1,
            pending_days: Number.isFinite(pendingNum) ? pendingNum : 0,
            objection_details: String(item.objection_details || 'Verified on Rajasthan SSO Portal').trim(),
            bank_name: String(item.bank_name || '').trim(),
            bank_acc: String(item.bank_acc || '').trim(),
            ifsc: String(item.ifsc || '').trim(),
            jan_aadhar: String(item.jan_aadhar || '').trim(),
            aadhaar: String(item.aadhaar || '').trim(),
            district: String(item.district || 'SIKAR').trim(),
            tehsil: String(item.tehsil || 'LAXMANGARH').trim(),
            admission_date: String(item.admission_date || '').trim(),
            fee_amount: feeAmt,
            fee_receipt_amount: feeAmt,
            audit_trail: Array.isArray(item.audit_trail) ? item.audit_trail : [],
            form_extracted: Boolean(item.form_extracted),
            institute: String(item.institute || 'A K INTERNATIONAL COLLEGE OF HOTEL MANAGEMENT, LAXMANGARH (SIKAR)').trim()
        };
    });
}

/** Builds repository data files (`scholarship_data.json`, `scholarship_data.csv`, `data.js`). */
function buildPortalFiles(normalized, nowIso) {
    const updatedAt = nowIso || new Date().toISOString();
    const version = `${updatedAt}|${normalized.length}`;
    const jsonText = JSON.stringify(normalized, null, 2);

    const headers = [
        'id', 'sr_no', 'academic_year', 'submit_date', 'student_name', 'father_name',
        'mother_name', 'dob', 'mobile_number', 'email', 'application_id', 'year_of_study',
        'course', 'caste_category', 'scheme_name', 'current_status', 'attendance_count',
        'pending_days', 'objection_details', 'bank_name', 'bank_acc', 'ifsc',
        'district', 'tehsil', 'jan_aadhar', 'aadhaar', 'admission_date', 'fee_amount', 'institute'
    ];

    const lines = [headers.join(',')];
    for (const s of normalized) {
        lines.push([
            s.id,
            s.sr_no,
            s.academic_year,
            s.submit_date,
            s.student_name,
            s.father_name,
            s.mother_name,
            s.dob,
            s.mobile_number,
            s.email,
            s.application_id,
            s.year_of_study,
            s.course,
            s.caste_category,
            s.scheme_name,
            s.current_status,
            s.attendance_count,
            s.pending_days,
            s.objection_details,
            s.bank_name,
            s.bank_acc,
            s.ifsc,
            s.district,
            s.tehsil,
            s.jan_aadhar,
            s.aadhaar,
            s.admission_date,
            s.fee_amount,
            s.institute
        ].map(csvEscape).join(','));
    }

    const csvText = '\uFEFF' + lines.join('\n') + '\n';
    const dataJsText = [
        `window.DEFAULT_DATA_VERSION = ${JSON.stringify(version)};`,
        `window.DEFAULT_DATA_UPDATED_AT = ${JSON.stringify(updatedAt)};`,
        `window.DEFAULT_SCHOLARSHIP_DATA = ${jsonText};`,
        ''
    ].join('\n');

    return {
        version,
        updatedAt,
        payloadHash: fnv1aHash(jsonText),
        jsonText,
        csvText,
        dataJsText
    };
}

async function githubFetch(url, token, options = {}) {
    const resp = await fetch(url, {
        ...options,
        headers: {
            'Authorization': `Bearer ${token}`,
            'Accept': 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'Content-Type': 'application/json',
            ...(options.headers || {})
        }
    });

    const bodyText = await resp.text();
    let parsed = null;
    try {
        parsed = bodyText ? JSON.parse(bodyText) : null;
    } catch (e) {}

    if (!resp.ok) {
        const apiMsg = parsed && parsed.message ? parsed.message : `HTTP ${resp.status}`;
        const err = new Error(`GitHub API ${resp.status}: ${apiMsg}`);
        err.status = resp.status;
        throw err;
    }
    return parsed;
}

async function getConfig() {
    const res = await chrome.storage.local.get([STORAGE_GH_CONFIG, STORAGE_GH_STATUS]);
    const cfg = { ...DEFAULT_GH_CONFIG, ...(res[STORAGE_GH_CONFIG] || {}) };
    if (!cfg.owner || cfg.owner === 'revengerspro1') {
        cfg.owner = DEFAULT_GH_CONFIG.owner;
    }
    return { cfg, lastStatus: res[STORAGE_GH_STATUS] || null };
}

function getWebsiteUrl(cfg) {
    return `https://${cfg.owner}.github.io/${cfg.repo}/`;
}

async function savePublishStatus(statusObj) {
    await chrome.storage.local.set({ [STORAGE_GH_STATUS]: statusObj });
}

async function getCloudflareConfig() {
    const res = await chrome.storage.local.get([STORAGE_CF_CONFIG, STORAGE_CF_STATUS]);
    const cfCfg = { ...DEFAULT_CF_CONFIG, ...(res[STORAGE_CF_CONFIG] || {}) };
    if (!cfCfg.workerUrl) cfCfg.workerUrl = DEFAULT_CF_CONFIG.workerUrl;
    return { cfCfg, lastCfStatus: res[STORAGE_CF_STATUS] || null };
}

async function saveCloudflareStatus(statusObj) {
    await chrome.storage.local.set({ [STORAGE_CF_STATUS]: statusObj });
}

async function hasOriginPermission(originUrl) {
    try {
        if (typeof chrome !== 'undefined' && chrome.permissions && typeof chrome.permissions.contains === 'function') {
            const u = new URL(originUrl);
            return await chrome.permissions.contains({ origins: [`${u.origin}/*`] });
        }
    } catch (_e) {}
    return true;
}

function buildCloudflareStudentsPayload(records) {
    return (Array.isArray(records) ? records : []).map((s) => ({
        id: s.id,
        sr_no: s.sr_no,
        academic_year: s.academic_year,
        submit_date: s.submit_date,
        student_name: s.student_name,
        father_name: s.father_name,
        mother_name: s.mother_name,
        dob: s.dob,
        mobile_number: s.mobile_number,
        email: s.email,
        application_id: s.application_id,
        year_of_study: s.year_of_study,
        course: s.course,
        caste_category: s.caste_category,
        scheme_name: s.scheme_name,
        current_status: s.current_status,
        attendance_count: s.attendance_count,
        pending_days: s.pending_days,
        objection_details: s.objection_details,
        bank_name: s.bank_name,
        bank_acc: s.bank_acc,
        ifsc: s.ifsc,
        jan_aadhar: s.jan_aadhar,
        aadhaar: s.aadhaar,
        district: s.district,
        tehsil: s.tehsil,
        admission_date: s.admission_date,
        fee_amount: s.fee_amount,
        fee_receipt_amount: s.fee_receipt_amount,
        audit_trail: Array.isArray(s.audit_trail) ? s.audit_trail.slice(0, 25) : [],
        institute: s.institute
    }));
}

async function syncDatasetToCloudflare(cfCfg, records, payloadHash) {
    const baseUrl = String(cfCfg.workerUrl || DEFAULT_CF_CONFIG.workerUrl).replace(/\/+$/, '');
    const secret = String(cfCfg.adminSecret || '').trim();
    if (!secret) {
        return { ok: false, needsSecret: true, error: 'Admin Secret not configured' };
    }

    const permGranted = await hasOriginPermission(baseUrl);
    if (!permGranted) {
        const permErr = 'Extension host permission missing for Cloudflare — Remove & Load unpacked in chrome://extensions (or click Sync in Extension popup).';
        await saveCloudflareStatus({ state: 'error', count: records.length, timestamp: Date.now(), message: permErr });
        return { ok: false, needsPermission: true, error: permErr };
    }

    await saveCloudflareStatus({
        state: 'syncing',
        message: `Syncing ${records.length} records to Android App...`,
        count: records.length,
        timestamp: Date.now()
    });

    const payloadBody = JSON.stringify({ students: buildCloudflareStudentsPayload(records) });

    try {
        let resp = null;
        let lastNetErr = null;
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                resp = await fetch(`${baseUrl}/api/admin/students/sync`, {
                    method: 'POST',
                    cache: 'no-store',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Admin-Secret': secret
                    },
                    body: payloadBody
                });
                lastNetErr = null;
                break;
            } catch (netErr) {
                lastNetErr = netErr;
                if (attempt < 2) {
                    await sleepMs(1000 * (attempt + 1));
                }
            }
        }

        if (lastNetErr || !resp) {
            let diag = (lastNetErr && lastNetErr.message) ? lastNetErr.message : 'Failed to fetch';
            if (/failed to fetch|networkerror/i.test(diag)) {
                try {
                    const h = await fetch(`${baseUrl}/api/health`, { cache: 'no-store' });
                    if (h.ok) {
                        diag = 'CORS/Permission block on POST — click Remove & Load unpacked in chrome://extensions';
                    } else {
                        diag = `Cloudflare server HTTP ${h.status}`;
                    }
                } catch (_e) {
                    diag = 'Network/ISP blocked workers.dev from Chrome';
                }
            }
            throw new Error(diag);
        }

        const bodyText = await resp.text();
        let parsed = null;
        try {
            parsed = bodyText ? JSON.parse(bodyText) : null;
        } catch (e) {}

        if (!resp.ok || !parsed || !parsed.ok) {
            const msg = (parsed && parsed.error) ? parsed.error : `Cloudflare HTTP ${resp.status}`;
            throw new Error(msg);
        }

        const nowIso = new Date().toISOString();
        const okStatus = {
            state: 'success',
            count: parsed.count || records.length,
            skipped: parsed.skipped || 0,
            payloadHash,
            updatedAt: nowIso,
            timestamp: Date.now(),
            message: `Synced ${parsed.count || records.length} students to Android App`
        };
        await saveCloudflareStatus(okStatus);
        return { ok: true, ...okStatus };
    } catch (err) {
        const errStatus = {
            state: 'error',
            count: records.length,
            timestamp: Date.now(),
            message: err.message || 'Android App sync failed'
        };
        await saveCloudflareStatus(errStatus);
        return { ok: false, error: errStatus.message };
    }
}

async function verifyGitHubWriteAccess(owner, repo, token) {
    const baseApi = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    const repoInfo = await githubFetch(baseApi, token);
    if (repoInfo.permissions && repoInfo.permissions.push === false) {
        throw new Error(`Token does not have push/write permission on ${owner}/${repo}.`);
    }
    try {
        await githubFetch(`${baseApi}/git/blobs`, token, {
            method: 'POST',
            body: JSON.stringify({ content: 'IA==', encoding: 'base64' })
        });
    } catch (err) {
        if (err.status === 403) {
            throw new Error(
                `Token is missing "Contents: Read and write" permission on ${owner}/${repo}. Edit your token on GitHub -> Repository permissions -> set Contents = Read and write.`
            );
        }
        throw err;
    }
}

async function fetchPublicDatasetJson(cfg) {
    const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/${encodeURIComponent(cfg.branch)}/scholarship_data.json?t=${Date.now()}`;
    const resp = await fetch(rawUrl);
    if (resp.status === 404) return [];
    if (!resp.ok) {
        throw new Error(`Public fetch HTTP ${resp.status}`);
    }
    const parsed = await resp.json();
    return Array.isArray(parsed) ? parsed : [];
}

async function fetchRemoteDatasetJson(cfg) {
    const baseApi = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`;
    try {
        const fileMeta = await githubFetch(`${baseApi}/contents/scholarship_data.json?ref=${encodeURIComponent(cfg.branch)}`, cfg.token);
        if (fileMeta && fileMeta.content) {
            const parsed = JSON.parse(base64ToUtf8(fileMeta.content));
            return Array.isArray(parsed) ? parsed : [];
        }
        if (fileMeta && fileMeta.sha) {
            const blob = await githubFetch(`${baseApi}/git/blobs/${fileMeta.sha}`, cfg.token);
            if (blob && blob.content) {
                const parsed = JSON.parse(base64ToUtf8(blob.content));
                return Array.isArray(parsed) ? parsed : [];
            }
        }
    } catch (err) {
        if (err.status === 404) return [];
        if (err.status === 401 || err.status === 403) {
            try {
                return await fetchPublicDatasetJson(cfg);
            } catch (_pubErr) {}
        }
        throw err;
    }
    return [];
}

async function commitDatasetToGitHubOnce(cfg, files, count, commitTitle) {
    const baseApi = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`;
    const branchRef = `heads/${encodeURIComponent(cfg.branch)}`;

    const refData = await githubFetch(`${baseApi}/git/ref/${branchRef}`, cfg.token);
    const headSha = refData.object.sha;

    const headCommit = await githubFetch(`${baseApi}/git/commits/${headSha}`, cfg.token);
    const baseTreeSha = headCommit.tree.sha;

    const blobSpecs = [
        { path: 'data.js', content: files.dataJsText },
        { path: 'scholarship_data.json', content: files.jsonText },
        { path: 'scholarship_data.csv', content: files.csvText }
    ];

    const blobs = await Promise.all(
        blobSpecs.map(spec =>
            githubFetch(`${baseApi}/git/blobs`, cfg.token, {
                method: 'POST',
                body: JSON.stringify({ content: utf8ToBase64(spec.content), encoding: 'base64' })
            }).then(b => ({ path: spec.path, mode: '100644', type: 'blob', sha: b.sha }))
        )
    );

    const newTree = await githubFetch(`${baseApi}/git/trees`, cfg.token, {
        method: 'POST',
        body: JSON.stringify({ base_tree: baseTreeSha, tree: blobs })
    });

    const dateLabel = files.updatedAt.slice(0, 10);
    const newCommit = await githubFetch(`${baseApi}/git/commits`, cfg.token, {
        method: 'POST',
        body: JSON.stringify({
            message: `${commitTitle || `Auto-update scholarship data (${count} records)`} [${dateLabel}]`,
            tree: newTree.sha,
            parents: [headSha]
        })
    });

    await githubFetch(`${baseApi}/git/refs/${branchRef}`, cfg.token, {
        method: 'PATCH',
        body: JSON.stringify({ sha: newCommit.sha, force: false })
    });

    return {
        commitSha: newCommit.sha,
        commitUrl: `https://github.com/${cfg.owner}/${cfg.repo}/commit/${newCommit.sha}`
    };
}

async function handlePublishRequest(rawRecords, autoTrigger, options = {}) {
    if (publishInFlight) {
        return publishInFlight;
    }

    publishInFlight = (async () => {
        const replaceMode = options.replaceMode === 'replace_sessions' ? 'replace_sessions' : 'replace_all';
        const scannedSessions = Array.isArray(options.scannedSessions) ? options.scannedSessions.filter(Boolean) : [];
        const scannedNormalized = normalizeDataset(rawRecords);
        if (scannedNormalized.length === 0) {
            return { ok: false, error: 'No valid student records found to publish.' };
        }

        await chrome.storage.local.set({
            [STORAGE_LAST_SNAPSHOT]: {
                records: scannedNormalized,
                replaceMode,
                scannedSessions,
                savedAt: new Date().toISOString()
            }
        });

        const [{ cfg, lastStatus }, { cfCfg, lastCfStatus }] = await Promise.all([
            getConfig(),
            getCloudflareConfig()
        ]);
        const websiteUrl = getWebsiteUrl(cfg);
        const wantGitHub = Boolean(cfg.token) && (!autoTrigger || cfg.autoPublish !== false);
        const wantCloudflare = Boolean(cfCfg.adminSecret) && (!autoTrigger || cfCfg.autoSync !== false);

        if (!wantGitHub && !wantCloudflare) {
            if (autoTrigger && (cfg.token || cfCfg.adminSecret)) {
                return { ok: true, skippedDisabled: true, count: scannedNormalized.length, websiteUrl };
            }
            const status = {
                state: 'needs_token',
                message: `Scan finished (${scannedNormalized.length} records). Add GitHub Token or Admin Secret in Popup to auto-publish.`,
                count: scannedNormalized.length,
                websiteUrl,
                timestamp: Date.now()
            };
            await savePublishStatus(status);
            return { ok: false, needsToken: true, error: status.message, count: scannedNormalized.length, websiteUrl };
        }

        let finalRecords = scannedNormalized;
        let commitTitle = `Auto-update scholarship data (${scannedNormalized.length} records)`;

        if (replaceMode === 'replace_sessions' && scannedSessions.length > 0) {
            let existingRemote;
            try {
                existingRemote = cfg.token
                    ? await fetchRemoteDatasetJson(cfg)
                    : await fetchPublicDatasetJson(cfg);
            } catch (err) {
                const errStatus = {
                    state: 'error',
                    message: `Aborted partial merge to keep other years safe: ${err.message}`,
                    count: scannedNormalized.length,
                    websiteUrl,
                    timestamp: Date.now()
                };
                await savePublishStatus(errStatus);
                return { ok: false, ghOk: false, cfOk: false, error: errStatus.message, count: scannedNormalized.length, websiteUrl };
            }
            finalRecords = mergeRecordsForSessions(existingRemote, scannedNormalized, scannedSessions);
            commitTitle = `Auto-update ${scannedSessions.join(',')} (${scannedNormalized.length} rows, total ${finalRecords.length})`;
        }

        const files = buildPortalFiles(finalRecords);
        let ghResult = { skipped: true };

        if (wantGitHub) {
            const ghDuplicate =
                autoTrigger &&
                lastStatus &&
                lastStatus.state === 'success' &&
                lastStatus.payloadHash === files.payloadHash &&
                Date.now() - (lastStatus.timestamp || 0) < 120000;

            if (ghDuplicate) {
                ghResult = {
                    ok: true,
                    skippedDuplicate: true,
                    commitSha: lastStatus.commitSha,
                    commitUrl: lastStatus.commitUrl
                };
            } else {
                await savePublishStatus({
                    state: 'publishing',
                    message: `Publishing ${finalRecords.length} records to GitHub...`,
                    count: finalRecords.length,
                    websiteUrl,
                    timestamp: Date.now()
                });

                try {
                    const commitResult = await commitDatasetToGitHubOnce(cfg, files, finalRecords.length, commitTitle);
                    const successStatus = {
                        state: 'success',
                        message: replaceMode === 'replace_sessions' && scannedSessions.length > 0
                            ? `Updated ${scannedSessions.join(',')} (${scannedNormalized.length} rows) • ${finalRecords.length} total on website`
                            : `Published ${finalRecords.length} records to GitHub website`,
                        count: finalRecords.length,
                        scannedCount: scannedNormalized.length,
                        replaceMode,
                        scannedSessions,
                        commitSha: commitResult.commitSha,
                        commitUrl: commitResult.commitUrl,
                        websiteUrl,
                        payloadHash: files.payloadHash,
                        updatedAt: files.updatedAt,
                        timestamp: Date.now()
                    };
                    await savePublishStatus(successStatus);
                    ghResult = { ok: true, commitSha: commitResult.commitSha, commitUrl: commitResult.commitUrl };
                } catch (err) {
                    if (err.status === 409 || err.status === 422) {
                        try {
                            const retryCommit = await commitDatasetToGitHubOnce(cfg, files, finalRecords.length, commitTitle);
                            const successStatus = {
                                state: 'success',
                                message: replaceMode === 'replace_sessions' && scannedSessions.length > 0
                                    ? `Updated ${scannedSessions.join(',')} (${scannedNormalized.length} rows) • ${finalRecords.length} total on website`
                                    : `Published ${finalRecords.length} records to GitHub website`,
                                count: finalRecords.length,
                                scannedCount: scannedNormalized.length,
                                replaceMode,
                                scannedSessions,
                                commitSha: retryCommit.commitSha,
                                commitUrl: retryCommit.commitUrl,
                                websiteUrl,
                                payloadHash: files.payloadHash,
                                updatedAt: files.updatedAt,
                                timestamp: Date.now()
                            };
                            await savePublishStatus(successStatus);
                            ghResult = { ok: true, commitSha: retryCommit.commitSha, commitUrl: retryCommit.commitUrl };
                        } catch (retryErr) {
                            const errStatus = {
                                state: 'error',
                                message: retryErr.message || 'GitHub publish failed',
                                count: finalRecords.length,
                                websiteUrl,
                                timestamp: Date.now()
                            };
                            await savePublishStatus(errStatus);
                            ghResult = { ok: false, error: errStatus.message };
                        }
                    } else {
                        const friendlyMsg = err.status === 403
                            ? `Missing 'Contents: Read and write' on ${cfg.owner}/${cfg.repo} (${err.message})`
                            : (err.message || 'GitHub publish failed');
                        const errStatus = {
                            state: 'error',
                            message: friendlyMsg,
                            count: finalRecords.length,
                            websiteUrl,
                            timestamp: Date.now()
                        };
                        await savePublishStatus(errStatus);
                        ghResult = { ok: false, error: errStatus.message };
                    }
                }
            }
        }

        let cfResult = { skipped: true };
        if (wantCloudflare) {
            const cfDuplicate =
                autoTrigger &&
                lastCfStatus &&
                lastCfStatus.state === 'success' &&
                lastCfStatus.payloadHash === files.payloadHash &&
                Date.now() - (lastCfStatus.timestamp || 0) < 120000;

            if (cfDuplicate) {
                cfResult = { ok: true, skippedDuplicate: true, count: lastCfStatus.count || finalRecords.length };
            } else {
                cfResult = await syncDatasetToCloudflare(cfCfg, finalRecords, files.payloadHash);
            }
        }

        const ghOk = !wantGitHub || Boolean(ghResult.ok);
        const cfOk = !wantCloudflare || Boolean(cfResult.ok);
        const overallOk = ghOk && cfOk;
        const errors = [];
        if (wantGitHub && !ghResult.ok) errors.push(ghResult.error || 'GitHub publish failed');
        if (wantCloudflare && !cfResult.ok) errors.push('Android App: ' + (cfResult.error || 'Sync failed'));

        return {
            ok: overallOk,
            ghOk: wantGitHub ? Boolean(ghResult.ok) : null,
            cfOk: wantCloudflare ? Boolean(cfResult.ok) : null,
            ghError: wantGitHub && !ghResult.ok ? (ghResult.error || 'GitHub publish failed') : undefined,
            cfError: wantCloudflare && !cfResult.ok ? (cfResult.error || 'Sync failed') : undefined,
            error: errors.length > 0 ? errors.join(' | ') : undefined,
            count: finalRecords.length,
            scannedCount: scannedNormalized.length,
            replaceMode,
            scannedSessions,
            commitSha: ghResult.commitSha,
            commitUrl: ghResult.commitUrl,
            cfSync: cfResult,
            websiteUrl,
            updatedAt: files.updatedAt
        };
    })().finally(() => {
        publishInFlight = null;
    });

    return publishInFlight;
}

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (!msg || !msg.action) return false;

        if (msg.action === 'GET_GH_STATE') {
            Promise.all([getConfig(), getCloudflareConfig(), chrome.storage.local.get([STORAGE_LAST_SNAPSHOT])])
                .then(([{ cfg, lastStatus }, { cfCfg, lastCfStatus }, snapRes]) => {
                    const snap = snapRes[STORAGE_LAST_SNAPSHOT] || null;
                    sendResponse({
                        ok: true,
                        hasToken: Boolean(cfg.token),
                        owner: cfg.owner,
                        repo: cfg.repo,
                        branch: cfg.branch,
                        autoPublish: cfg.autoPublish !== false,
                        websiteUrl: getWebsiteUrl(cfg),
                        lastPublishStatus: lastStatus,
                        cf: {
                            hasSecret: Boolean(cfCfg.adminSecret),
                            autoSync: cfCfg.autoSync !== false,
                            workerUrl: cfCfg.workerUrl,
                            lastStatus: lastCfStatus
                        },
                        cachedCount: snap && Array.isArray(snap.records) ? snap.records.length : 0,
                        cachedAt: snap ? snap.savedAt : null
                    });
                })
                .catch(err => sendResponse({ ok: false, error: err.message }));
            return true;
        }

        if (msg.action === 'SAVE_CF_CONFIG') {
            if (sender.tab) {
                sendResponse({ ok: false, error: 'Forbidden from tab context' });
                return false;
            }
            (async () => {
                const { cfCfg } = await getCloudflareConfig();
                const updated = {
                    workerUrl: String(msg.workerUrl || cfCfg.workerUrl || DEFAULT_CF_CONFIG.workerUrl).trim().replace(/\/+$/, ''),
                    autoSync: msg.autoSync !== undefined ? Boolean(msg.autoSync) : cfCfg.autoSync,
                    adminSecret: msg.adminSecret !== undefined && String(msg.adminSecret).trim() !== ''
                        ? String(msg.adminSecret).trim()
                        : (msg.clearSecret ? '' : cfCfg.adminSecret)
                };

                if (updated.adminSecret && msg.verifySecret !== false) {
                    const verifyResp = await fetch(`${updated.workerUrl}/api/admin/state`, {
                        headers: { 'X-Admin-Secret': updated.adminSecret }
                    });
                    if (!verifyResp.ok) {
                        const errBody = await verifyResp.text().catch(() => '');
                        let parsed = null;
                        try { parsed = JSON.parse(errBody); } catch (e) {}
                        throw new Error((parsed && parsed.error) || `Control Panel rejected secret (HTTP ${verifyResp.status})`);
                    }
                }

                await chrome.storage.local.set({ [STORAGE_CF_CONFIG]: updated });
                sendResponse({
                    ok: true,
                    hasSecret: Boolean(updated.adminSecret),
                    autoSync: updated.autoSync,
                    workerUrl: updated.workerUrl
                });
            })().catch(err => sendResponse({ ok: false, error: err.message }));
            return true;
        }

        // Only allow the extension's own Popup/Options pages (never content scripts/webpages) to read/modify PAT settings
        if (msg.action === 'SAVE_GH_CONFIG') {
            if (sender.tab) {
                sendResponse({ ok: false, error: 'Forbidden from tab context' });
                return false;
            }
            (async () => {
                const { cfg } = await getConfig();
                const updated = {
                    owner: String(msg.owner || cfg.owner || DEFAULT_GH_CONFIG.owner).trim(),
                    repo: String(msg.repo || cfg.repo || DEFAULT_GH_CONFIG.repo).trim(),
                    branch: String(msg.branch || cfg.branch || DEFAULT_GH_CONFIG.branch).trim(),
                    autoPublish: msg.autoPublish !== undefined ? Boolean(msg.autoPublish) : cfg.autoPublish,
                    token: msg.token !== undefined && String(msg.token).trim() !== '' ? String(msg.token).trim() : (msg.clearToken ? '' : cfg.token)
                };

                if (updated.token && msg.verifyToken !== false) {
                    await verifyGitHubWriteAccess(updated.owner, updated.repo, updated.token);
                }

                await chrome.storage.local.set({ [STORAGE_GH_CONFIG]: updated });
                sendResponse({
                    ok: true,
                    hasToken: Boolean(updated.token),
                    owner: updated.owner,
                    repo: updated.repo,
                    branch: updated.branch,
                    autoPublish: updated.autoPublish,
                    websiteUrl: getWebsiteUrl(updated)
                });
            })().catch(err => sendResponse({ ok: false, error: err.message }));
            return true;
        }

        if (msg.action === 'PUBLISH_GITHUB') {
            handlePublishRequest(msg.records, Boolean(msg.auto), {
                replaceMode: msg.replaceMode,
                scannedSessions: msg.scannedSessions
            })
                .then(res => sendResponse(res))
                .catch(err => sendResponse({ ok: false, error: err.message }));
            return true;
        }

        if (msg.action === 'PUBLISH_CACHED_SNAPSHOT') {
            if (sender.tab) {
                sendResponse({ ok: false, error: 'Forbidden from tab context' });
                return false;
            }
            (async () => {
                const res = await chrome.storage.local.get([STORAGE_LAST_SNAPSHOT]);
                const snap = res[STORAGE_LAST_SNAPSHOT];
                if (snap && Array.isArray(snap.records) && snap.records.length > 0) {
                    return handlePublishRequest(snap.records, false, {
                        replaceMode: snap.replaceMode,
                        scannedSessions: snap.scannedSessions
                    });
                }
                const { cfg } = await getConfig();
                const remoteRecords = cfg.token ? await fetchRemoteDatasetJson(cfg) : await fetchPublicDatasetJson(cfg);
                if (Array.isArray(remoteRecords) && remoteRecords.length > 0) {
                    return handlePublishRequest(remoteRecords, false, { replaceMode: 'replace_all' });
                }
                return { ok: false, error: 'No completed scan snapshot cached yet.' };
            })()
                .then(res => sendResponse(res))
                .catch(err => sendResponse({ ok: false, error: err.message }));
            return true;
        }

        if (msg.action === 'SYNC_CF_ONLY') {
            if (sender.tab) {
                sendResponse({ ok: false, error: 'Forbidden from tab context' });
                return false;
            }
            (async () => {
                const [{ cfg }, { cfCfg }, res] = await Promise.all([
                    getConfig(),
                    getCloudflareConfig(),
                    chrome.storage.local.get([STORAGE_LAST_SNAPSHOT])
                ]);
                if (!cfCfg.adminSecret) {
                    return { ok: false, error: 'Paste Control Panel Admin Secret first.' };
                }
                const snap = res[STORAGE_LAST_SNAPSHOT];
                let records = null;
                if (snap && Array.isArray(snap.records) && snap.records.length > 0) {
                    records = snap.records;
                    if (snap.replaceMode === 'replace_sessions' && Array.isArray(snap.scannedSessions) && snap.scannedSessions.length > 0) {
                        const existingRemote = cfg.token ? await fetchRemoteDatasetJson(cfg) : await fetchPublicDatasetJson(cfg);
                        records = mergeRecordsForSessions(existingRemote, records, snap.scannedSessions);
                    }
                } else {
                    records = cfg.token ? await fetchRemoteDatasetJson(cfg) : await fetchPublicDatasetJson(cfg);
                }
                if (!Array.isArray(records) || records.length === 0) {
                    return { ok: false, error: 'No student records available to sync yet.' };
                }
                const files = buildPortalFiles(records);
                return syncDatasetToCloudflare(cfCfg, records, files.payloadHash);
            })()
                .then(res => sendResponse(res))
                .catch(err => sendResponse({ ok: false, error: err.message }));
            return true;
        }

        if (msg.action === 'WA_PING' || msg.action === 'WA_GET_STATUS') {
            sendResponse({ ok: true, version: '5.3.0', queue: getPublicWaState() });
            return false;
        }

        if (msg.action === 'WA_START_QUEUE') {
            if (!isAllowedPortalSender(sender)) {
                sendResponse({ ok: false, error: 'Unauthorized origin for WhatsApp queue' });
                return false;
            }
            startWaCampaign(msg.items, msg.delaySeconds, sender.tab?.id || null)
                .then(res => sendResponse(res))
                .catch(err => sendResponse({ ok: false, error: err.message }));
            return true;
        }

        if (msg.action === 'WA_STOP_QUEUE') {
            if (!isAllowedPortalSender(sender)) {
                sendResponse({ ok: false, error: 'Unauthorized origin' });
                return false;
            }
            stopWaCampaign();
            sendResponse({ ok: true, queue: getPublicWaState() });
            return false;
        }

        return false;
    });
}

// =========================================================================
// WHATSAPP WEB CAMPAIGN RUNNER (v5.2.0)
// =========================================================================
const waQueueState = {
    running: false,
    stopRequested: false,
    total: 0,
    sentCount: 0,
    failedCount: 0,
    statusText: 'Idle',
    pausedReason: '',
    portalTabId: null,
    lastItem: null
};

function isAllowedPortalSender(sender) {
    if (!sender || !sender.tab) return true; // Extension popup
    const u = String(sender.tab.url || '').toLowerCase();
    return (
        u.startsWith('https://akinternationalcollege.github.io/samaj-kalyan-scholarship-portal') ||
        u.startsWith('http://localhost') ||
        u.startsWith('http://127.0.0.1') ||
        u.startsWith('file://')
    );
}

function getPublicWaState() {
    return {
        running: waQueueState.running,
        total: waQueueState.total,
        sentCount: waQueueState.sentCount,
        failedCount: waQueueState.failedCount,
        statusText: waQueueState.statusText,
        pausedReason: waQueueState.pausedReason,
        lastItem: waQueueState.lastItem
    };
}

function sleepMs(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function emitWaProgress() {
    const payload = { action: 'WA_PROGRESS', progress: getPublicWaState() };
    if (waQueueState.portalTabId) {
        chrome.tabs.sendMessage(waQueueState.portalTabId, payload).catch(() => {});
    }
    try {
        const tabs = await chrome.tabs.query({
            url: ['https://akinternationalcollege.github.io/samaj-kalyan-scholarship-portal/*', 'http://localhost/*', 'http://127.0.0.1/*']
        });
        for (const t of tabs) {
            if (t.id && t.id !== waQueueState.portalTabId) {
                chrome.tabs.sendMessage(t.id, payload).catch(() => {});
            }
        }
    } catch (e) {}
}

async function getOrCreateWaTab() {
    const existing = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
    if (existing && existing.length > 0) {
        return existing[0].id;
    }
    const created = await chrome.tabs.create({ url: 'https://web.whatsapp.com/', active: true });
    return created.id;
}

function navigateTabAndWait(tabId, targetUrl, timeoutMs = 25000) {
    return new Promise((resolve) => {
        let settled = false;
        const finish = (ok) => {
            if (settled) return;
            settled = true;
            chrome.tabs.onUpdated.removeListener(onUpdated);
            clearTimeout(timer);
            resolve(ok);
        };

        const onUpdated = (updatedTabId, changeInfo) => {
            if (updatedTabId === tabId && changeInfo.status === 'complete') {
                finish(true);
            }
        };

        const timer = setTimeout(() => finish(false), timeoutMs);
        chrome.tabs.onUpdated.addListener(onUpdated);
        chrome.tabs.update(tabId, { url: targetUrl, active: true }).catch(() => finish(false));
    });
}

async function dispatchSendOnWaTab(tabId, jobId, phone) {
    for (let attempt = 0; attempt < 5; attempt++) {
        try {
            const resp = await chrome.tabs.sendMessage(tabId, { action: 'WA_SEND_CURRENT', jobId, phone });
            if (resp) return resp;
        } catch (e) {
            // Content script may still be hydrating after navigation
        }
        await sleepMs(1500);
    }
    return { ok: false, error: 'WhatsApp Web tab did not respond (reload web.whatsapp.com and try again).' };
}

function sanitizeWaItems(rawItems) {
    if (!Array.isArray(rawItems)) return [];
    const clean = [];
    for (const item of rawItems.slice(0, 200)) {
        if (!item || typeof item !== 'object') continue;
        const phone = String(item.phone || '').replace(/[^0-9]/g, '');
        const msg = String(item.message || '').trim();
        if (phone.length < 10 || !msg) continue;
        clean.push({
            id: item.id,
            application_id: String(item.application_id || ''),
            student_name: String(item.student_name || 'Student'),
            phone: phone.length === 10 ? `91${phone}` : phone,
            message: msg
        });
    }
    return clean;
}

function stopWaCampaign() {
    if (waQueueState.running) {
        waQueueState.stopRequested = true;
        waQueueState.pausedReason = 'Stopped by user';
        waQueueState.statusText = 'Stopping after current step...';
        emitWaProgress();
    }
}

async function startWaCampaign(rawItems, delaySeconds, portalTabId) {
    if (waQueueState.running) {
        return { ok: false, error: 'A WhatsApp alert campaign is already running.' };
    }

    const items = sanitizeWaItems(rawItems);
    if (items.length === 0) {
        return { ok: false, error: 'No valid student phone numbers or messages found in queue.' };
    }

    const minDelayMs = Math.max(10, Math.min(45, Number(delaySeconds) || 12)) * 1000;

    waQueueState.running = true;
    waQueueState.stopRequested = false;
    waQueueState.total = items.length;
    waQueueState.sentCount = 0;
    waQueueState.failedCount = 0;
    waQueueState.pausedReason = '';
    waQueueState.statusText = `Starting WhatsApp Web queue for ${items.length} students...`;
    waQueueState.portalTabId = portalTabId;
    waQueueState.lastItem = null;
    await emitWaProgress();

    // Run asynchronously so caller receives immediate start confirmation
    (async () => {
        try {
            const waTabId = await getOrCreateWaTab();

            for (let i = 0; i < items.length; i++) {
                if (waQueueState.stopRequested) break;

                const item = items[i];
                const jobId = `wa_${Date.now()}_${i}_${item.phone}`;
                waQueueState.statusText = `Opening chat (${i + 1}/${items.length}): ${item.student_name}...`;
                waQueueState.lastItem = null;
                await emitWaProgress();

                const targetUrl = `https://web.whatsapp.com/send?phone=${encodeURIComponent(item.phone)}&text=${encodeURIComponent(item.message)}&app_absent=0`;
                await navigateTabAndWait(waTabId, targetUrl, 25000);
                await sleepMs(1800);

                if (waQueueState.stopRequested) break;

                const sendRes = await dispatchSendOnWaTab(waTabId, jobId, item.phone);
                if (sendRes && sendRes.ok) {
                    waQueueState.sentCount++;
                    waQueueState.lastItem = { ...item, ok: true };
                    waQueueState.statusText = `Sent (${i + 1}/${items.length}) to ${item.student_name}`;
                } else if (sendRes && sendRes.needsLogin) {
                    waQueueState.failedCount++;
                    waQueueState.lastItem = { ...item, ok: false, error: sendRes.error };
                    waQueueState.pausedReason = 'Paused: Scan WhatsApp Web QR code once, then start queue again.';
                    waQueueState.statusText = waQueueState.pausedReason;
                    break;
                } else {
                    waQueueState.failedCount++;
                    waQueueState.lastItem = { ...item, ok: false, error: sendRes?.error || 'Skipped' };
                    waQueueState.statusText = `Skipped ${item.student_name}: ${sendRes?.error || 'Unavailable'}`;
                }
                await emitWaProgress();

                if (i < items.length - 1 && !waQueueState.stopRequested) {
                    const jitterMs = minDelayMs + Math.floor(Math.random() * 4000);
                    waQueueState.statusText = `Waiting ${Math.round(jitterMs / 1000)}s before next student (${i + 2}/${items.length})...`;
                    await emitWaProgress();
                    await sleepMs(jitterMs);
                }
            }
        } catch (err) {
            waQueueState.pausedReason = `Stopped with error: ${err.message}`;
        } finally {
            waQueueState.running = false;
            if (!waQueueState.pausedReason) {
                waQueueState.statusText = `Done! Sent ${waQueueState.sentCount} alerts (${waQueueState.failedCount} skipped/failed).`;
            }
            if (waQueueState.portalTabId) {
                chrome.tabs.update(waQueueState.portalTabId, { active: true }).catch(() => {});
            }
            await emitWaProgress();
        }
    })();

    return { ok: true, started: items.length };
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        normalizeDataset,
        buildPortalFiles,
        utf8ToBase64,
        base64ToUtf8,
        mergeRecordsForSessions,
        csvEscape,
        fnv1aHash,
        sanitizeWaItems
    };
}
