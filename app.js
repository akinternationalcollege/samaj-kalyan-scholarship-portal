/**
 * Samaj Kalyan Post-Matric Scholarship Management System
 * A K INTERNATIONAL COLLEGE OF HOTEL MANAGEMENT, LAXMANGARH (SIKAR)
 * Course: Bachelor of Hotel Management (BHM)
 */

// Application State
let studentsData = [];
let currentRole = 'secretary'; // 'secretary', 'admin', 'student'
let currentFilters = {
    search: '',
    academicYear: 'ALL',
    status: 'ALL',
    yearOfStudy: 'ALL',
    caste: 'ALL',
    urgency: 'ALL'
};
let statusChartInstance = null;

// Default Credentials (Stored in localStorage, customizable by admin)
const DEFAULT_CREDS = {
    secretaryPin: '1234',
    adminPin: 'admin2026'
};

// Initialize App
document.addEventListener('DOMContentLoaded', () => {
    initCredentials();
    loadStudentsData();
    setupEventListeners();
    renderDashboard();
    initChart();
    checkRoleAccess();
    updateClock();
    setInterval(updateClock, 1000);

    try {
        const params = new URLSearchParams(window.location.search);
        if (params.get('wa') === 'alerts') {
            setTimeout(() => openWhatsAppCampaignModal(), 300);
        }
    } catch (e) {}
});

// Initialize Credentials
function initCredentials() {
    if (!localStorage.getItem('scholarship_creds')) {
        localStorage.setItem('scholarship_creds', JSON.stringify(DEFAULT_CREDS));
    }
}

function getCredentials() {
    return JSON.parse(localStorage.getItem('scholarship_creds') || JSON.stringify(DEFAULT_CREDS));
}

function saveCredentials(creds) {
    localStorage.setItem('scholarship_creds', JSON.stringify(creds));
}

// Load Data from LocalStorage or Latest Published Default Dataset
function loadStudentsData() {
    const saved = localStorage.getItem('samaj_kalyan_students');
    const savedVersion = localStorage.getItem('samaj_kalyan_data_version') || '';
    const remoteVersion = window.DEFAULT_DATA_VERSION || '';
    const hasRemoteDefault = Array.isArray(window.DEFAULT_SCHOLARSHIP_DATA) && window.DEFAULT_SCHOLARSHIP_DATA.length > 0;

    // Auto-replace browser cache whenever GitHub Pages serves a newer published extension snapshot
    if (hasRemoteDefault && (!saved || (remoteVersion && savedVersion !== remoteVersion))) {
        studentsData = JSON.parse(JSON.stringify(window.DEFAULT_SCHOLARSHIP_DATA));
        if (remoteVersion) {
            localStorage.setItem('samaj_kalyan_data_version', remoteVersion);
        }
        saveStudentsData();
        return;
    }

    if (saved) {
        try {
            studentsData = JSON.parse(saved);
        } catch (e) {
            console.error('Failed to parse saved data, loading default', e);
            studentsData = JSON.parse(JSON.stringify(window.DEFAULT_SCHOLARSHIP_DATA || []));
            saveStudentsData();
        }
    } else {
        studentsData = JSON.parse(JSON.stringify(window.DEFAULT_SCHOLARSHIP_DATA || []));
        saveStudentsData();
    }
}

function isClosedApplication(student) {
    const st = (student?.current_status || '').toUpperCase();
    return st.includes('DISBURSED') || st.includes('REJECTED');
}

// Save Data to LocalStorage
function saveStudentsData() {
    localStorage.setItem('samaj_kalyan_students', JSON.stringify(studentsData));
    updateStats();
    if (statusChartInstance) {
        updateChart();
    }
}

// Live Clock in IST
function updateClock() {
    const el = document.getElementById('liveClock');
    if (el) {
        const now = new Date();
        el.innerText = now.toLocaleString('en-IN', {
            timeZone: 'Asia/Kolkata',
            dateStyle: 'medium',
            timeStyle: 'medium'
        });
    }
}

// Setup Event Listeners
function setupEventListeners() {
    // Search
    const searchInput = document.getElementById('searchInput');
    if (searchInput) {
        searchInput.addEventListener('input', (e) => {
            currentFilters.search = e.target.value.trim().toLowerCase();
            renderStudentsTable();
        });
    }

    // Filter selects
    ['filterAcademicYear', 'filterStatus', 'filterYearOfStudy', 'filterCaste'].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.addEventListener('change', (e) => {
                const key = id.replace('filter', '');
                currentFilters[key.charAt(0).toLowerCase() + key.slice(1)] = e.target.value;
                renderStudentsTable();
            });
        }
    });

    // Quick Urgency Pills
    document.querySelectorAll('.urgency-pill').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.urgency-pill').forEach(b => b.classList.remove('bg-indigo-700', 'text-white', 'ring-2', 'ring-indigo-400'));
            btn.classList.add('bg-indigo-700', 'text-white', 'ring-2', 'ring-indigo-400');
            currentFilters.urgency = btn.dataset.urgency;
            renderStudentsTable();
        });
    });

    // File Upload Handler (Excel / CSV)
    const excelUpload = document.getElementById('excelFileInput');
    if (excelUpload) {
        excelUpload.addEventListener('change', handleExcelUpload);
    }
}

// Role Switcher
function switchRole(targetRole) {
    const creds = getCredentials();
    if (targetRole === 'admin') {
        Swal.fire({
            title: 'Admin Access Required',
            text: 'Enter Administrator Passcode (Default: admin2026):',
            input: 'password',
            inputAttributes: {
                autocapitalize: 'off',
                placeholder: 'Enter admin passcode'
            },
            showCancelButton: true,
            confirmButtonText: 'Unlock Admin',
            confirmButtonColor: '#4f46e5'
        }).then((result) => {
            if (result.isConfirmed) {
                if (result.value === creds.adminPin) {
                    currentRole = 'admin';
                    checkRoleAccess();
                    Swal.fire({ icon: 'success', title: 'Admin Mode Enabled', text: 'Full editing, deletion, and settings unlocked.', timer: 1500, showConfirmButton: false });
                } else {
                    Swal.fire({ icon: 'error', title: 'Access Denied', text: 'Incorrect admin passcode.' });
                }
            }
        });
    } else if (targetRole === 'secretary') {
        currentRole = 'secretary';
        checkRoleAccess();
        Swal.fire({ icon: 'info', title: 'Secretary Mode Active', text: 'Operational desk for calling, WhatsApping, and updating student objections.', timer: 1500, showConfirmButton: false });
    } else if (targetRole === 'student') {
        currentRole = 'student';
        checkRoleAccess();
    }
}

function checkRoleAccess() {
    // Update role badges and buttons in header
    const roleBadge = document.getElementById('currentRoleBadge');
    if (roleBadge) {
        if (currentRole === 'admin') {
            roleBadge.className = 'px-3 py-1 text-xs font-bold rounded-full bg-red-100 text-red-800 border border-red-300';
            roleBadge.innerHTML = '<i class="fa-solid fa-shield-halved mr-1"></i> Administrator';
        } else if (currentRole === 'secretary') {
            roleBadge.className = 'px-3 py-1 text-xs font-bold rounded-full bg-blue-100 text-blue-800 border border-blue-300';
            roleBadge.innerHTML = '<i class="fa-solid fa-user-tie mr-1"></i> Secretary Desk';
        } else {
            roleBadge.className = 'px-3 py-1 text-xs font-bold rounded-full bg-green-100 text-green-800 border border-green-300';
            roleBadge.innerHTML = '<i class="fa-solid fa-graduation-cap mr-1"></i> Student View';
        }
    }

    // Toggle view sections
    const adminSecretarySection = document.getElementById('mainManagementSection');
    const studentSection = document.getElementById('studentPortalSection');

    if (currentRole === 'student') {
        if (adminSecretarySection) adminSecretarySection.classList.add('hidden');
        if (studentSection) studentSection.classList.remove('hidden');
    } else {
        if (adminSecretarySection) adminSecretarySection.classList.remove('hidden');
        if (studentSection) studentSection.classList.add('hidden');
    }

    // Toggle Admin-only controls
    const adminControls = document.querySelectorAll('.admin-only');
    adminControls.forEach(el => {
        if (currentRole === 'admin') {
            el.classList.remove('hidden');
        } else {
            el.classList.add('hidden');
        }
    });

    renderStudentsTable();
}

// Render Dashboard Statistics
function updateStats() {
    const total = studentsData.length;
    const instituteObjections = studentsData.filter(s => (s.current_status || '').toUpperCase().includes('OBJECTION BY INSTITUTE')).length;
    const verifierObjections = studentsData.filter(s => (s.current_status || '').toUpperCase().includes('OBJECTION BY VERIFIER')).length;
    const pendingVerifier = studentsData.filter(s => (s.current_status || '').toUpperCase().includes('PENDING WITH VERIFIER')).length;
    const disbursed = studentsData.filter(s => (s.current_status || '').toUpperCase().includes('DISBURSED')).length;
    const bankErrors = studentsData.filter(s => (s.current_status || '').toUpperCase().includes('ACCOUNT') || (s.current_status || '').toUpperCase().includes('IFSC')).length;
    const criticalOverdue = studentsData.filter(s => !isClosedApplication(s) && Number(s.pending_days || 0) >= 45).length;
    const warningDays = studentsData.filter(s => !isClosedApplication(s) && Number(s.pending_days || 0) >= 30 && Number(s.pending_days || 0) < 45).length;

    setText('statTotal', total);
    setText('statInstitute', instituteObjections);
    setText('statVerifier', verifierObjections);
    setText('statPendingVerifier', pendingVerifier);
    setText('statDisbursed', disbursed);
    setText('statBankErrors', bankErrors);
    setText('statCriticalOverdue', criticalOverdue);
    setText('statWarningDays', warningDays);

    // Red alert banner dynamic numbers
    setText('bannerCriticalCount', criticalOverdue);
    setText('bannerInstituteCount', instituteObjections);

    // Live dataset header badge & session dropdown counts
    const yearCounts = {};
    studentsData.forEach(s => {
        if (s.academic_year) yearCounts[s.academic_year] = (yearCounts[s.academic_year] || 0) + 1;
    });
    const activeYears = Object.keys(yearCounts).sort();
    const spanText = activeYears.length > 0 ? `${activeYears[0]} to ${activeYears[activeYears.length - 1]}` : '2022-27';
    setText('preloadedBadgeText', `${total} Applications (${spanText})`);

    if (window.DEFAULT_DATA_UPDATED_AT) {
        const dt = new Date(window.DEFAULT_DATA_UPDATED_AT);
        if (!isNaN(dt.getTime())) {
            setText('dataUpdatedBadge', `• Synced ${dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}`);
        }
    }

    const yearSelect = document.getElementById('filterAcademicYear');
    if (yearSelect) {
        Array.from(yearSelect.options).forEach(opt => {
            if (opt.value === 'ALL') {
                opt.text = `All Sessions (${total} Apps)`;
            } else {
                const c = yearCounts[opt.value] || 0;
                opt.text = c > 0 ? `${opt.value} (${c} Apps)` : `${opt.value} (0)`;
            }
        });
    }

    // Update Auto WhatsApp Alert & Call Desk badges & banner
    const actionable = studentsData.filter(s => isActionableStudent(s));
    setText('waActionableBadge', actionable.length);
    setText('callActionableBadge', actionable.length);
    const waHist = getWaHistory();
    const weekMs = 7 * 24 * 60 * 60 * 1000;
    const unnotified = actionable.filter(s => {
        const entry = waHist[s.application_id];
        return !entry || (Date.now() - (entry.sentAt || 0) > weekMs);
    });
    setText('waUnnotifiedCount', unnotified.length);

    const bannerYearsEl = document.getElementById('waBannerYearButtons');
    if (bannerYearsEl) {
        bannerYearsEl.innerHTML = WA_ACADEMIC_SESSIONS.map(yr => {
            const cnt = unnotified.filter(s => s.academic_year === yr).length;
            const styleCls = cnt > 0
                ? 'bg-white hover:bg-emerald-100 text-emerald-900 border-emerald-400'
                : 'bg-emerald-50/50 text-emerald-700/60 border-emerald-200';
            return `<button onclick="openWhatsAppCampaignModal('${yr}')" class="px-2.5 py-1 text-[11px] font-extrabold rounded-lg border transition shadow-2xs ${styleCls}" title="Open WhatsApp Alert Center ONLY for ${yr}">${yr} (${cnt})</button>`;
        }).join('');
    }

    const waBanner = document.getElementById('waAlertBanner');
    if (waBanner) {
        if (unnotified.length > 0 && !sessionStorage.getItem('sk_wa_banner_dismissed')) {
            waBanner.classList.remove('hidden');
        } else {
            waBanner.classList.add('hidden');
        }
    }
}

function isActionableStudent(student) {
    const st = (student?.current_status || '').toUpperCase();
    if (!st || st.includes('DISBURSED') || st.includes('REJECTED') || st.includes('APPROVED BY DLO')) {
        return false;
    }
    return (
        st.includes('OBJECTION') ||
        st.includes('INCORRECT') ||
        st.includes('ACCOUNT') ||
        st.includes('IFSC') ||
        st.includes('WITHHELD') ||
        st.includes('CLARIFIED')
    );
}

function setText(id, text) {
    const el = document.getElementById(id);
    if (el) el.innerText = text;
}

// Filter Logic
function getFilteredStudents() {
    return studentsData.filter(student => {
        // Search text
        if (currentFilters.search) {
            const q = currentFilters.search;
            const name = (student.student_name || '').toLowerCase();
            const father = (student.father_name || '').toLowerCase();
            const mob = (student.mobile_number || '').toLowerCase();
            const appId = (student.application_id || '').toLowerCase();
            const notes = (student.objection_details || '').toLowerCase();
            if (!name.includes(q) && !father.includes(q) && !mob.includes(q) && !appId.includes(q) && !notes.includes(q)) {
                return false;
            }
        }

        // Academic Year
        if (currentFilters.academicYear !== 'ALL') {
            if (student.academic_year !== currentFilters.academicYear) return false;
        }

        // Status
        if (currentFilters.status !== 'ALL') {
            const curStatus = (student.current_status || '').toUpperCase();
            if (currentFilters.status === 'INSTITUTE_OBJECTION') {
                if (!curStatus.includes('OBJECTION BY INSTITUTE')) return false;
            } else if (currentFilters.status === 'VERIFIER_OBJECTION') {
                if (!curStatus.includes('OBJECTION BY VERIFIER')) return false;
            } else if (currentFilters.status === 'STUDENT_CLARIFIED') {
                if (!curStatus.includes('CLARIFIED BY STUDENT')) return false;
            } else if (currentFilters.status === 'PENDING_VERIFIER') {
                if (!curStatus.includes('PENDING WITH VERIFIER')) return false;
            } else if (currentFilters.status === 'APPROVED_DLO') {
                if (!curStatus.includes('APPROVED BY DLO')) return false;
            } else if (currentFilters.status === 'DISBURSED') {
                if (!curStatus.includes('DISBURSED')) return false;
            } else if (currentFilters.status === 'WITHHELD') {
                if (!curStatus.includes('WITHHELD')) return false;
            } else if (currentFilters.status === 'REJECTED') {
                if (!curStatus.includes('REJECTED')) return false;
            } else if (currentFilters.status === 'BANK_ERROR') {
                if (!curStatus.includes('ACCOUNT') && !curStatus.includes('IFSC')) return false;
            }
        }

        // Year of study
        if (currentFilters.yearOfStudy !== 'ALL') {
            if ((student.year_of_study || '').toUpperCase() !== currentFilters.yearOfStudy) return false;
        }

        // Caste
        if (currentFilters.caste !== 'ALL') {
            const c = (student.caste_category || '').toUpperCase();
            if (currentFilters.caste === 'SBC') {
                if (c !== 'SBC' && c !== 'MBC' && !c.includes('SPECIAL BACKWARD')) return false;
            } else if (c !== currentFilters.caste) {
                return false;
            }
        }

        // Urgency
        if (currentFilters.urgency !== 'ALL') {
            const pDays = Number(student.pending_days || 0);
            if (currentFilters.urgency === 'OVERDUE_45') {
                if (isClosedApplication(student) || pDays < 45) return false;
            } else if (currentFilters.urgency === 'WARNING_30') {
                if (isClosedApplication(student) || pDays < 30 || pDays >= 45) return false;
            } else if (currentFilters.urgency === 'INSTITUTE_ACTION') {
                if (!(student.current_status || '').toUpperCase().includes('INSTITUTE')) return false;
            } else if (currentFilters.urgency === 'ZERO_ATTENDANCE') {
                if (Number(student.attendance_count || 0) > 0) return false;
            }
        }

        return true;
    });
}

// Render Students Table
function renderStudentsTable() {
    const tbody = document.getElementById('studentsTableBody');
    if (!tbody) return;

    const filtered = getFilteredStudents();
    setText('filteredCount', filtered.length);
    setText('totalCountInTable', studentsData.length);

    if (filtered.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="10" class="px-6 py-12 text-center text-gray-500">
                    <i class="fa-solid fa-folder-open text-4xl text-gray-300 mb-3"></i>
                    <p class="text-base font-semibold">No scholarship records found matching criteria</p>
                    <p class="text-xs text-gray-400 mt-1">Try resetting search or filters</p>
                </td>
            </tr>
        `;
        return;
    }

    tbody.innerHTML = filtered.map((item, index) => {
        const pendingDays = Number(item.pending_days || 0);
        const statusUpper = (item.current_status || '').toUpperCase();
        let daysBadge = '';
        if (statusUpper.includes('DISBURSED')) {
            daysBadge = `<span class="px-2.5 py-1 text-xs font-bold rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1 w-fit">
                <i class="fa-solid fa-circle-check text-emerald-600"></i> Disbursed
            </span>`;
        } else if (statusUpper.includes('REJECTED')) {
            daysBadge = `<span class="px-2.5 py-1 text-xs font-medium rounded-full bg-gray-100 text-gray-700 border border-gray-300 flex items-center gap-1 w-fit">
                <i class="fa-solid fa-ban text-gray-500"></i> Closed (${pendingDays}d)
            </span>`;
        } else if (pendingDays >= 45) {
            daysBadge = `<span class="px-2.5 py-1 text-xs font-extrabold rounded-full bg-red-100 text-red-800 border border-red-300 flex items-center gap-1 w-fit">
                <i class="fa-solid fa-triangle-exclamation text-red-600 animate-pulse"></i> ${pendingDays} Days (Critical)
            </span>`;
        } else if (pendingDays >= 30) {
            daysBadge = `<span class="px-2.5 py-1 text-xs font-bold rounded-full bg-amber-100 text-amber-800 border border-amber-300 flex items-center gap-1 w-fit">
                <i class="fa-solid fa-clock text-amber-600"></i> ${pendingDays} Days (Warning)
            </span>`;
        } else {
            daysBadge = `<span class="px-2.5 py-1 text-xs font-medium rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 flex items-center gap-1 w-fit">
                <i class="fa-solid fa-check text-emerald-600"></i> ${pendingDays} Days
            </span>`;
        }

        // Attendance styling matching portal (0 = Red, >=1 = Green)
        const attendance = Number(item.attendance_count || 0);
        const attendanceHtml = attendance === 0 
            ? `<span class="inline-flex items-center justify-center w-12 py-1 text-xs font-bold text-white bg-red-600 rounded-sm shadow-inner">0</span>`
            : `<span class="inline-flex items-center justify-center w-12 py-1 text-xs font-bold text-white bg-emerald-600 rounded-sm shadow-inner">${attendance}</span>`;

        // Status badge
        let statusBadge = '';
        if (statusUpper.includes('OBJECTION BY INSTITUTE')) {
            statusBadge = `<span class="px-2.5 py-1 text-xs font-bold rounded bg-rose-100 text-rose-900 border border-rose-300 inline-block">
                <i class="fa-solid fa-building-columns mr-1"></i> OBJECTION BY INSTITUTE
            </span>`;
        } else if (statusUpper.includes('OBJECTION BY VERIFIER')) {
            statusBadge = `<span class="px-2.5 py-1 text-xs font-bold rounded bg-orange-100 text-orange-900 border border-orange-300 inline-block">
                <i class="fa-solid fa-circle-exclamation mr-1"></i> OBJECTION BY VERIFIER SJE
            </span>`;
        } else if (statusUpper.includes('CLARIFIED BY STUDENT')) {
            statusBadge = `<span class="px-2.5 py-1 text-xs font-bold rounded bg-blue-100 text-blue-900 border border-blue-300 inline-block">
                <i class="fa-solid fa-reply mr-1"></i> CLARIFIED BY STUDENT
            </span>`;
        } else if (statusUpper.includes('DISBURSED')) {
            statusBadge = `<span class="px-2.5 py-1 text-xs font-bold rounded bg-emerald-100 text-emerald-900 border border-emerald-300 inline-block">
                <i class="fa-solid fa-circle-check mr-1"></i> SCHOLARSHIP DISBURSED
            </span>`;
        } else if (statusUpper.includes('APPROVED BY DLO')) {
            statusBadge = `<span class="px-2.5 py-1 text-xs font-bold rounded bg-teal-100 text-teal-900 border border-teal-300 inline-block">
                <i class="fa-solid fa-stamp mr-1"></i> APPROVED BY DLO-SJE
            </span>`;
        } else if (statusUpper.includes('WITHHELD')) {
            statusBadge = `<span class="px-2.5 py-1 text-xs font-bold rounded bg-red-100 text-red-900 border border-red-300 inline-block">
                <i class="fa-solid fa-hand mr-1"></i> APPLICATION WITHHELD (SJE)
            </span>`;
        } else if (statusUpper.includes('REJECTED')) {
            statusBadge = `<span class="px-2.5 py-1 text-xs font-bold rounded bg-gray-200 text-gray-800 border border-gray-400 inline-block">
                <i class="fa-solid fa-ban mr-1"></i> ${escapeHtml(item.current_status)}
            </span>`;
        } else if (statusUpper.includes('ACCOUNT') || statusUpper.includes('IFSC')) {
            statusBadge = `<span class="px-2.5 py-1 text-xs font-bold rounded bg-purple-100 text-purple-900 border border-purple-300 inline-block">
                <i class="fa-solid fa-credit-card mr-1"></i> INCORRECT ACC / IFSC
            </span>`;
        } else {
            statusBadge = `<span class="px-2.5 py-1 text-xs font-bold rounded bg-amber-50 text-amber-900 border border-amber-300 inline-block">
                <i class="fa-solid fa-hourglass-half mr-1"></i> ${escapeHtml(item.current_status || 'PENDING WITH SJE')}
            </span>`;
        }

        const fatherText = item.father_name ? `<span class="text-[11px] text-gray-500 block">S/O ${escapeHtml(item.father_name)}</span>` : '';

        return `
            <tr class="hover:bg-indigo-50/40 transition border-b border-gray-200 text-sm">
                <td class="px-4 py-3 font-semibold text-gray-700 text-center">${index + 1}</td>
                <td class="px-4 py-3">
                    <div class="font-bold text-gray-900 flex items-center gap-1.5">
                        ${escapeHtml(item.student_name)}
                    </div>
                    ${fatherText}
                    <div class="flex items-center gap-1 mt-1">
                        <span class="px-1.5 py-0.5 text-[11px] font-semibold bg-gray-100 text-gray-700 rounded border">BHM</span>
                        <span class="px-1.5 py-0.5 text-[11px] font-semibold bg-indigo-50 text-indigo-700 rounded border border-indigo-200">${escapeHtml(item.year_of_study || 'Year 1')}</span>
                        <span class="px-1.5 py-0.5 text-[11px] font-semibold bg-purple-50 text-purple-700 rounded border border-purple-200">${escapeHtml(item.academic_year || '')}</span>
                    </div>
                </td>
                <td class="px-4 py-3">
                    <div class="font-mono font-semibold text-gray-800 flex items-center gap-1">
                        ${escapeHtml(item.mobile_number)}
                    </div>
                    <div class="flex items-center gap-1.5 mt-1.5">
                        <button onclick="sendWhatsApp(${item.id})" 
                                class="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded border border-emerald-300 transition" 
                                title="Send WhatsApp alert with prefilled objection notice">
                            <i class="fa-brands fa-whatsapp text-emerald-600"></i> WhatsApp
                        </button>
                        <a href="tel:${escapeHtml(item.mobile_number)}" 
                           class="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded border border-blue-300 transition" 
                           title="Call student">
                            <i class="fa-solid fa-phone text-blue-600"></i> Call
                        </a>
                    </div>
                </td>
                <td class="px-4 py-3">
                    <span class="font-mono text-xs font-medium text-gray-700 block select-all">${escapeHtml(item.application_id)}</span>
                    <span class="text-[11px] text-gray-500 block mt-0.5">${escapeHtml(item.submit_date || '')}</span>
                    <span class="inline-block mt-1 text-[10px] uppercase font-bold px-1.5 py-0.2 bg-gray-100 text-gray-600 rounded">Caste: ${escapeHtml(item.caste_category || 'SC')}</span>
                </td>
                <td class="px-4 py-3">
                    ${statusBadge}
                </td>
                <td class="px-4 py-3 text-center">
                    ${attendanceHtml}
                </td>
                <td class="px-4 py-3">
                    ${daysBadge}
                </td>
                <td class="px-4 py-3 max-w-xs">
                    <p class="text-xs text-gray-800 leading-relaxed font-medium line-clamp-3" title="${escapeHtml(item.objection_details || '')}">
                        ${escapeHtml(item.objection_details || 'Pending review')}
                    </p>
                </td>
                <td class="px-4 py-3 text-center whitespace-nowrap">
                    <div class="flex items-center justify-center gap-1">
                        <button onclick="openViewModal(${item.id})" 
                                class="p-1.5 text-emerald-600 hover:text-emerald-900 hover:bg-emerald-50 rounded transition" 
                                title="View Full Application, Solution & Audit Trail">
                            <i class="fa-solid fa-eye"></i>
                        </button>
                        <button onclick="openEditModal(${item.id})" 
                                class="p-1.5 text-indigo-600 hover:text-indigo-900 hover:bg-indigo-50 rounded transition" 
                                title="Edit / Update Objection">
                            <i class="fa-solid fa-pen-to-square"></i>
                        </button>
                        <button onclick="openNoticeModal(${item.id})" 
                                class="p-1.5 text-amber-600 hover:text-amber-900 hover:bg-amber-50 rounded transition" 
                                title="Print Official Notice Slip">
                            <i class="fa-solid fa-print"></i>
                        </button>
                        ${currentRole === 'admin' ? `
                        <button onclick="deleteStudent(${item.id})" 
                                class="p-1.5 text-red-600 hover:text-red-900 hover:bg-red-50 rounded transition" 
                                title="Delete Record">
                            <i class="fa-solid fa-trash-can"></i>
                        </button>` : ''}
                    </div>
                </td>
            </tr>
        `;
    }).join('');
}

// Chart.js Status Breakdown
function initChart() {
    const ctx = document.getElementById('statusChart');
    if (!ctx) return;

    const counts = getStatusCounts();

    statusChartInstance = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: ['Institute Objection', 'Verifier Objection', 'Student Clarified', 'Pending Verifier', 'Disbursed', 'Bank Error / Others'],
            datasets: [{
                data: [
                    counts.institute,
                    counts.verifier,
                    counts.clarified,
                    counts.pending,
                    counts.disbursed,
                    counts.others
                ],
                backgroundColor: [
                    '#f43f5e', // Rose
                    '#f97316', // Orange
                    '#3b82f6', // Blue
                    '#eab308', // Amber
                    '#10b981', // Emerald
                    '#8b5cf6'  // Purple
                ],
                borderWidth: 2,
                borderColor: '#ffffff'
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: {
                        boxWidth: 12,
                        font: { size: 11 }
                    }
                }
            },
            cutout: '65%'
        }
    });
}

function updateChart() {
    if (!statusChartInstance) return;
    const counts = getStatusCounts();
    statusChartInstance.data.datasets[0].data = [
        counts.institute,
        counts.verifier,
        counts.clarified,
        counts.pending,
        counts.disbursed,
        counts.others
    ];
    statusChartInstance.update();
}

function getStatusCounts() {
    let institute = 0, verifier = 0, clarified = 0, pending = 0, disbursed = 0, others = 0;
    studentsData.forEach(s => {
        const st = (s.current_status || '').toUpperCase();
        if (st.includes('OBJECTION BY INSTITUTE')) institute++;
        else if (st.includes('OBJECTION BY VERIFIER')) verifier++;
        else if (st.includes('CLARIFIED BY STUDENT')) clarified++;
        else if (st.includes('PENDING WITH VERIFIER')) pending++;
        else if (st.includes('DISBURSED')) disbursed++;
        else others++;
    });
    return { institute, verifier, clarified, pending, disbursed, others };
}

const OBJECTION_FIX_RULES = [
    {
        key: 'attendance',
        match: (s, obj, st) => Number(s.attendance_count || 0) === 0 || /ATTEND|ATTENDANCE|ATTENDENCE|उपस्थिति/i.test(obj),
        hi: 'कॉलेज आकर आधार बायोमेट्रिक मशीन पर अपनी मासिक उपस्थिति दर्ज कराएं, उसके बाद कॉलेज द्वारा आपका फॉर्म फॉरवर्ड किया जाएगा।',
        en: 'Visit college immediately and mark Aadhaar biometric attendance.'
    },
    {
        key: 'fee',
        match: (s, obj, st) => /फीस|शुल्क|रसीद|रशीद|FEES?|RECEIPT|RASHID|RASEED|NOT PAID/i.test(obj),
        hi: 'कॉलेज कार्यालय से वर्तमान सत्र की संस्था प्रधान (Principal) की मुहर व हस्ताक्षर सहित PAID ओरिजिनल फीस रसीद लें (सही दिनांक सहित) और SSO पोर्टल पर स्पष्ट PDF अपलोड करें।',
        en: 'Collect Principal-signed & stamped original PAID Fee Receipt with correct date from college and upload clear PDF on SSO.'
    },
    {
        key: 'marksheet',
        match: (s, obj, st) => /अंकतालिका|MARKSHEET|अंतिम उत्तीर्ण|LAST YEAR|गत वर्ष|10\s*वी|CLASS 10|I ST YEAR|COURSE|कोर्स का वर्ष|UNIVERSITY/i.test(obj),
        hi: 'पिछली उत्तीर्ण परीक्षा (10th / 12th / पिछले वर्ष) की ओरिजिनल अंकतालिका की स्पष्ट PDF अपलोड करें तथा SSO आवेदन में पिछली परीक्षा व वर्तमान कोर्स का वर्ष सही भरें।',
        en: 'Upload clear original previous/10th/last-year marksheet PDF and correct last passed exam & current course year on SSO.'
    },
    {
        key: 'caste_domicile',
        match: (s, obj, st) => /मूल निवास|जाति|AUTOVERIFIED|AUTO-VERIFIED|DOMICILE|CASTE/i.test(obj),
        hi: 'ई-मित्र (E-Mitra) पर जाकर अपना नया डिजिटल जाति एवं मूल निवास प्रमाण-पत्र अपने जन-आधार (Jan Aadhaar) में लिंक/अपडेट कराएं ताकि पोर्टल पर Auto-Verify हो सके।',
        en: 'Visit E-Mitra to link/update digital Caste & Domicile certificates with Jan Aadhaar for portal auto-verification.'
    },
    {
        key: 'income',
        match: (s, obj, st) => /वार्षिक आय|ANNUAL INCOME|0\.0|शपथ पत्र|AFFIDAVIT|INCOME/i.test(obj),
        hi: 'ई-मित्र के माध्यम से जन-आधार में परिवार की वार्षिक आय अपडेट कराएं; यदि पोर्टल पर 0.0 रुपये दिख रही हो तो नया आय प्रमाण-पत्र व स्टाम्प शपथ पत्र (Affidavit) PDF अपलोड करें।',
        en: 'Update family annual income in Jan Aadhaar at E-Mitra; upload new income certificate + affidavit PDF if showing Rs 0.0.'
    },
    {
        key: 'bank',
        match: (s, obj, st) => /बैंक|पासबुक|PASS\s*BOOK|PASSBOOK|खाता संख्या|IFSC|ACCOUNT|ग्रामीण बैंक|INCORRECT ACCOUNT/i.test(obj) || st.includes('ACCOUNT') || st.includes('IFSC'),
        hi: 'अपने बैंक जाकर खाते को आधार NPCI DBT से सीड कराएं, नई/बैंक प्रमाणित स्पष्ट पासबुक PDF अपलोड करें और SSO फॉर्म में सही खाता संख्या व IFSC कोड दर्ज करें।',
        en: 'Seed bank account with Aadhaar NPCI DBT, verify Account No. & IFSC on SSO, and upload clear bank-stamped passbook PDF.'
    },
    {
        key: 'gap_dropout',
        match: (s, obj, st) => /पूर्व कोर्स|बीच में|GAP|DISCONTINU/i.test(obj),
        hi: 'पूर्व कोर्स निरस्त/अंतराल के स्पष्ट कारण व प्रमाण-पत्र (TC / Affidavit) के साथ तुरंत कॉलेज छात्रवृत्ति कार्यालय में संपर्क करें।',
        en: 'Contact college scholarship desk immediately with prior course TC / gap affidavit documents.'
    },
    {
        key: 'withheld_file',
        match: (s, obj, st) => st.includes('WITHHELD') || /SUSPECTED|PARA|TECH\.PROBLEM|FILE/i.test(obj),
        hi: 'विभागीय/तकनीकी जांच (SJE File/Suspected) में लंबित है — आधार, जन-आधार, बैंक NPCI स्टेटस व फीस रसीद लेकर तुरंत कॉलेज या जिला समाज कल्याण कार्यालय (SJE) में मिलें।',
        en: 'Flagged for departmental technical check — visit college/District SJE office urgently with Aadhaar, Bank DBT copy & fee receipt.'
    },
    {
        key: 'clarified',
        match: (s, obj, st) => st.includes('CLARIFIED BY STUDENT'),
        hi: 'आपने दस्तावेज अपलोड कर दिए हैं; कृपया कॉलेज कार्यालय में आकर अपना आवेदन SJE को फॉरवर्ड (अग्रषित) करवाएं।',
        en: 'Clarification uploaded — visit college office to verify biometric attendance & forward application to SJE.'
    },
    {
        key: 'institute_pending',
        match: (s, obj, st) => st.includes('OBJECTION BY INSTITUTE') && !/ATTEND|FEES?|रसीद/i.test(obj) && Number(s.attendance_count || 0) > 0,
        hi: 'आवेदन कॉलेज स्तर पर सत्यापन हेतु लंबित है — अपनी फीस रसीद व अंकतालिका की जांच हेतु तुरंत कॉलेज छात्रवृत्ति कार्यालय में संपर्क करें ताकि फॉर्म SJE को फॉरवर्ड हो सके।',
        en: 'Pending at institute desk — visit college office with fee receipt and marksheets so your form can be verified & forwarded to SJE.'
    }
];

function getObjectionSolutions(student) {
    if (!student) return [];
    const obj = String(student.objection_details || '');
    const st = String(student.current_status || '').toUpperCase();
    const matched = OBJECTION_FIX_RULES.filter(rule => rule.match(student, obj, st));
    if (matched.length === 0) {
        matched.push({
            key: 'general',
            hi: 'अपनी SSO ID (sso.rajasthan.gov.in) पर लॉगिन करके वांछित दस्तावेज स्पष्ट PDF में अपलोड करें और कॉलेज कार्यालय में सत्यापन कराएं।',
            en: 'Log in to sso.rajasthan.gov.in, upload clear PDF of requested documents, and confirm at the college desk.'
        });
    }
    return matched;
}

function getNormalizedPhone(mobile) {
    let digits = String(mobile || '').replace(/[^0-9]/g, '');
    if (digits.length === 10) digits = '91' + digits;
    return digits;
}

function buildStudentWhatsAppText(student) {
    const college = 'A K International College of Hotel Management';
    const pendingDays = Number(student.pending_days || 0);
    const solutions = getObjectionSolutions(student);
    const fixLines = solutions.map((s, idx) => `${idx + 1}. ${s.hi}`).join('\n');
    const urgencyNote = pendingDays >= 45
        ? `🔴 *अत्यंत आवश्यक चेतावनी:* आपका आवेदन *${pendingDays} दिन* से लंबित है (45 दिन की समय सीमा पार)! तुरंत निवारण न करने पर छात्रवृत्ति स्थायी रूप से निरस्त हो जाएगी।`
        : (pendingDays >= 30
            ? `🟠 *चेतावनी:* आवेदन *${pendingDays} दिन* से लंबित है। 45 दिन पूरे होने से पहले समाधान करें।`
            : `🔴 *सरकारी नियम:* 45 दिन के भीतर आक्षेप का निवारण न करने पर छात्रवृत्ति स्थायी रूप से निरस्त हो जाएगी।`);

    return `*महत्वपूर्ण छात्रवृत्ति सूचना (Urgent Scholarship Alert)*\n\n` +
        `नमस्ते *${student.student_name}*${student.father_name ? ' (आत्मज श्री ' + student.father_name + ')' : ''},\n` +
        `यह सूचना *${college}*, लक्ष्मणगढ़ (सीकर) के छात्रवृत्ति कार्यालय की तरफ से है।\n\n` +
        `📚 *कोर्स व सत्र:* BHM (${student.year_of_study || 'YEAR 1'}) • सत्र ${student.academic_year || ''}\n` +
        `📋 *आवेदन आईडी:* ${student.application_id}\n` +
        `⚠️ *वर्तमान स्थिति:* ${student.current_status}\n` +
        `📝 *आक्षेप कारण:* ${student.objection_details || 'दस्तावेज सुधार अपेक्षित'}\n` +
        `⏳ *लंबित दिन:* ${pendingDays} दिन | *बायोमेट्रिक उपस्थिति:* ${student.attendance_count ?? 0}\n\n` +
        `🛠️ *आक्षेप कैसे ठीक करें (How to Solve):*\n${fixLines}\n\n` +
        `${urgencyNote}\n\n` +
        `👉 लॉगिन करें: https://sso.rajasthan.gov.in (SJMS Scholarship) या अपने मूल दस्तावेजों सहित कॉलेज कार्यालय में संपर्क करें।\n\n` +
        `- छात्रवृत्ति कार्यालय (A.K. International College, Laxmangarh)`;
}

// WhatsApp Integration with Exact Details & Fix Steps
function sendWhatsApp(studentId) {
    const student = studentsData.find(s => s.id === studentId);
    if (!student) return;

    const cleanPhone = getNormalizedPhone(student.mobile_number);
    if (cleanPhone.length < 12) {
        Swal.fire({ icon: 'warning', title: 'Invalid Mobile Number', text: `No valid 10-digit mobile number found for ${student.student_name}.` });
        return;
    }

    const rawText = buildStudentWhatsAppText(student);
    markWaSent(student);
    updateStats();
    const url = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(rawText)}`;
    window.open(url, '_blank');
}

// Student Self-Service Lookup
function searchStudentSelf() {
    const input = document.getElementById('studentLookupInput').value.trim();
    const resultDiv = document.getElementById('studentLookupResult');
    if (!input) {
        Swal.fire({ icon: 'warning', title: 'Input Required', text: 'Please enter your 10-digit Mobile Number or Application ID' });
        return;
    }

    const cleanInput = input.toLowerCase();
    const match = studentsData.find(s => 
        (s.mobile_number || '').toLowerCase().includes(cleanInput) || 
        (s.application_id || '').toLowerCase().includes(cleanInput)
    );

    if (!match) {
        resultDiv.innerHTML = `
            <div class="bg-red-50 border border-red-200 text-red-800 rounded-lg p-6 text-center">
                <i class="fa-solid fa-circle-xmark text-4xl text-red-500 mb-2"></i>
                <h4 class="text-lg font-bold">No Record Found</h4>
                <p class="text-sm mt-1">We could not find any BHM scholarship record for "${escapeHtml(input)}".</p>
                <p class="text-xs text-gray-600 mt-2">Please double-check your mobile number or visit the college scholarship desk in person.</p>
            </div>
        `;
        resultDiv.classList.remove('hidden');
        return;
    }

    const pendingDays = Number(match.pending_days || 0);
    let alertBanner = '';
    if (pendingDays >= 45) {
        alertBanner = `
            <div class="bg-red-600 text-white p-4 rounded-lg font-bold flex items-center gap-3">
                <i class="fa-solid fa-triangle-exclamation text-2xl"></i>
                <div>
                    <div>CRITICAL ACTION REQUIRED (${pendingDays} Days Pending)</div>
                    <div class="text-xs font-normal">Your application is past 45 days and at immediate risk of permanent cancellation! Rectify on SSO immediately!</div>
                </div>
            </div>
        `;
    } else if (pendingDays >= 30) {
        alertBanner = `
            <div class="bg-amber-500 text-white p-4 rounded-lg font-bold flex items-center gap-3">
                <i class="fa-solid fa-clock text-2xl"></i>
                <div>
                    <div>URGENT ACTION NEEDED (${pendingDays} Days Pending)</div>
                    <div class="text-xs font-normal">Please resolve this objection before it reaches the 45-day deadline.</div>
                </div>
            </div>
        `;
    }

    resultDiv.innerHTML = `
        <div class="bg-white border-2 border-indigo-200 rounded-xl shadow-lg p-6 space-y-4">
            ${alertBanner}
            <div class="flex justify-between items-start border-b pb-4">
                <div>
                    <h3 class="text-xl font-black text-gray-900">${escapeHtml(match.student_name)}</h3>
                    ${match.father_name ? `<p class="text-xs text-gray-500">Father Name: <strong>${escapeHtml(match.father_name)}</strong></p>` : ''}
                    <p class="text-sm text-gray-600 mt-1">Course: <strong class="text-indigo-700">Bachelor of Hotel Management (BHM) - ${escapeHtml(match.year_of_study || '')}</strong></p>
                    <p class="text-xs text-gray-500">Academic Year: ${escapeHtml(match.academic_year || '')} | Institute: A K International College</p>
                </div>
                <div class="text-right">
                    <span class="text-xs font-bold text-gray-500 block">Application ID</span>
                    <span class="font-mono font-bold text-indigo-900 text-sm">${escapeHtml(match.application_id)}</span>
                </div>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                <div class="bg-gray-50 p-4 rounded-lg border">
                    <span class="text-xs font-bold text-gray-500 uppercase block">Current Scholarship Status</span>
                    <span class="text-base font-black text-rose-700 block mt-1">${escapeHtml(match.current_status)}</span>
                    <span class="text-xs text-gray-500 mt-2 block">Biometric Attendance: <strong>${match.attendance_count}</strong></span>
                    ${match.bank_name ? `<span class="text-xs text-gray-500 mt-1 block">Linked Bank: <strong>${escapeHtml(match.bank_name)}</strong> (${escapeHtml(match.ifsc || '')})</span>` : ''}
                </div>
                <div class="bg-gray-50 p-4 rounded-lg border">
                    <span class="text-xs font-bold text-gray-500 uppercase block">Objection Remarks & Instructions</span>
                    <p class="text-sm text-gray-800 font-medium mt-1 leading-relaxed">${escapeHtml(match.objection_details || 'Please contact college secretary.')}</p>
                </div>
            </div>

            <div class="bg-indigo-50 border border-indigo-100 p-4 rounded-lg text-sm text-indigo-950">
                <h5 class="font-bold flex items-center gap-1.5"><i class="fa-solid fa-list-check text-indigo-600"></i> समाधान कैसे करें (Exact Steps to Solve Your Objection):</h5>
                <ol class="list-decimal list-inside text-xs space-y-1.5 mt-2 text-indigo-900">
                    ${getObjectionSolutions(match).map(sol => `<li><strong>${escapeHtml(sol.hi)}</strong><span class="block pl-4 text-[11px] text-indigo-700">${escapeHtml(sol.en)}</span></li>`).join('')}
                    <li>Log in to Rajasthan SSO (<a href="https://sso.rajasthan.gov.in" target="_blank" class="underline font-bold text-indigo-700">sso.rajasthan.gov.in</a>) -> open <strong>SJMS (Scholarship)</strong> -> upload PDF and click <strong>Forward</strong>.</li>
                </ol>
            </div>
        </div>
    `;
    resultDiv.classList.remove('hidden');
}

function setSelectValue(selectId, value, fallback = '') {
    const sel = document.getElementById(selectId);
    if (!sel) return;
    const target = (value || fallback || '').trim();
    if (target && !Array.from(sel.options).some(o => o.value === target)) {
        const opt = document.createElement('option');
        opt.value = target;
        opt.text = target;
        sel.appendChild(opt);
    }
    sel.value = target;
}

// Edit Student Modal
function openEditModal(studentId) {
    const student = studentsData.find(s => s.id === studentId);
    if (!student) return;

    document.getElementById('editStudentId').value = student.id;
    document.getElementById('editStudentName').value = student.student_name || '';
    document.getElementById('editMobile').value = student.mobile_number || '';
    document.getElementById('editAppId').value = student.application_id || '';
    setSelectValue('editAcademicYear', student.academic_year, '2025-26');
    setSelectValue('editYearOfStudy', student.year_of_study, 'YEAR 1');
    setSelectValue('editCaste', student.caste_category, 'SC');
    setSelectValue('editStatus', student.current_status, 'PENDING WITH VERIFIER-SJE/ DEO/ DSEO');
    document.getElementById('editAttendance').value = student.attendance_count ?? 1;
    document.getElementById('editPendingDays').value = student.pending_days ?? 0;
    document.getElementById('editObjection').value = student.objection_details || '';

    document.getElementById('editStudentModal').classList.remove('hidden');
}

function closeEditModal() {
    document.getElementById('editStudentModal').classList.add('hidden');
}

function saveStudentEdit(e) {
    e.preventDefault();
    const id = Number(document.getElementById('editStudentId').value);
    const index = studentsData.findIndex(s => s.id === id);
    if (index === -1) return;

    studentsData[index].student_name = document.getElementById('editStudentName').value.trim();
    studentsData[index].mobile_number = document.getElementById('editMobile').value.trim();
    studentsData[index].application_id = document.getElementById('editAppId').value.trim();
    studentsData[index].academic_year = document.getElementById('editAcademicYear').value;
    studentsData[index].year_of_study = document.getElementById('editYearOfStudy').value;
    studentsData[index].caste_category = document.getElementById('editCaste').value;
    studentsData[index].current_status = document.getElementById('editStatus').value.trim();
    studentsData[index].attendance_count = Number(document.getElementById('editAttendance').value);
    studentsData[index].pending_days = Number(document.getElementById('editPendingDays').value);
    studentsData[index].objection_details = document.getElementById('editObjection').value.trim();

    saveStudentsData();
    closeEditModal();
    renderStudentsTable();
    Swal.fire({ icon: 'success', title: 'Student Updated', text: 'Changes saved successfully!', timer: 1500, showConfirmButton: false });
}

// Add Student Manually Modal
function openAddModal() {
    document.getElementById('addStudentForm').reset();
    document.getElementById('addStudentModal').classList.remove('hidden');
}

function closeAddModal() {
    document.getElementById('addStudentModal').classList.add('hidden');
}

function saveNewStudent(e) {
    e.preventDefault();
    const newStudent = {
        id: Date.now(),
        sr_no: studentsData.length + 1,
        academic_year: document.getElementById('addAcademicYear').value,
        submit_date: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
        student_name: document.getElementById('addStudentName').value.trim(),
        mobile_number: document.getElementById('addMobile').value.trim(),
        application_id: document.getElementById('addAppId').value.trim(),
        year_of_study: document.getElementById('addYearOfStudy').value,
        course: 'BHM',
        caste_category: document.getElementById('addCaste').value,
        scheme_name: 'SCHEME OF POST METRIC SCHOLARSHIP FOR THE SCHEDULE CASTE',
        current_status: document.getElementById('addStatus').value.trim(),
        attendance_count: Number(document.getElementById('addAttendance').value),
        pending_days: Number(document.getElementById('addPendingDays').value),
        objection_details: document.getElementById('addObjection').value.trim(),
        institute: 'A K INTERNATIONAL COLLEGE OF HOTEL MANAGEMENT, LAXMANGARH (SIKAR)'
    };

    studentsData.unshift(newStudent);
    saveStudentsData();
    closeAddModal();
    renderStudentsTable();
    Swal.fire({ icon: 'success', title: 'Student Added', text: 'New student added to scholarship database!', timer: 1500, showConfirmButton: false });
}

// Delete Student (Admin only)
function deleteStudent(id) {
    if (currentRole !== 'admin') {
        Swal.fire({ icon: 'error', title: 'Admin Only', text: 'Only administrators can delete student records.' });
        return;
    }

    const student = studentsData.find(s => s.id === id);
    if (!student) return;

    Swal.fire({
        title: `Delete ${student.student_name}?`,
        text: 'This will remove the student record from this portal.',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#e11d48',
        confirmButtonText: 'Yes, Delete'
    }).then((result) => {
        if (result.isConfirmed) {
            studentsData = studentsData.filter(s => s.id !== id);
            saveStudentsData();
            renderStudentsTable();
            Swal.fire({ icon: 'success', title: 'Deleted', text: 'Student record removed.', timer: 1500, showConfirmButton: false });
        }
    });
}

// Print Notice Slip Modal
function openNoticeModal(id) {
    const student = studentsData.find(s => s.id === id);
    if (!student) return;

    const modalContent = document.getElementById('noticeSlipContent');
    const today = new Date().toLocaleDateString('en-IN', { year: 'numeric', month: 'long', day: 'numeric' });
    const pendingDays = Number(student.pending_days || 0);

    modalContent.innerHTML = `
        <div class="p-6 bg-white border border-gray-300 rounded-lg text-gray-900 font-sans print:border-none print:p-0">
            <!-- Header -->
            <div class="text-center border-b-2 border-indigo-900 pb-4 mb-4">
                <h2 class="text-xl font-black uppercase text-indigo-950 tracking-wide">A K International College of Hotel Management</h2>
                <p class="text-xs font-semibold text-gray-600">Laxmangarh, Sikar, Rajasthan | Approved by Samaj Kalyan Vibhag</p>
                <div class="mt-2 inline-block px-4 py-1 bg-rose-50 border border-rose-300 rounded text-rose-900 text-xs font-bold uppercase">
                    उत्तर मैट्रिक छात्रवृत्ति आक्षेप सूचना पत्र (Post-Matric Scholarship Objection Notice)
                </div>
            </div>

            <!-- Student Info Table -->
            <div class="grid grid-cols-2 gap-y-2 text-xs border border-gray-200 p-3 rounded mb-4 bg-gray-50">
                <div><strong>Student Name / छात्र का नाम:</strong> <span class="text-sm font-bold">${escapeHtml(student.student_name)}</span></div>
                <div><strong>Father Name / पिता का नाम:</strong> <span class="font-bold">${escapeHtml(student.father_name || 'N/A')}</span></div>
                <div><strong>Date of Notice:</strong> ${today}</div>
                <div><strong>Course & Year:</strong> Bachelor of Hotel Management (${escapeHtml(student.year_of_study || '')})</div>
                <div><strong>Academic Year:</strong> ${escapeHtml(student.academic_year || '')}</div>
                <div><strong>Application ID:</strong> <span class="font-mono font-bold">${escapeHtml(student.application_id)}</span></div>
                <div><strong>Mobile No:</strong> ${escapeHtml(student.mobile_number)}</div>
                <div><strong>Bank Name:</strong> ${escapeHtml(student.bank_name || 'N/A')} (${escapeHtml(student.ifsc || '')})</div>
                <div><strong>Caste Category:</strong> ${escapeHtml(student.caste_category || '')}</div>
                <div><strong>Attendance Count:</strong> ${student.attendance_count}</div>
            </div>

            <!-- Objection Box -->
            <div class="border-2 border-rose-400 bg-rose-50 p-4 rounded-lg mb-4">
                <h4 class="text-xs font-bold uppercase text-rose-900 mb-1 flex items-center gap-1.5">
                    <i class="fa-solid fa-triangle-exclamation text-rose-600"></i> Current Objection Status / वर्तमान आक्षेप:
                </h4>
                <div class="text-base font-black text-rose-800">${escapeHtml(student.current_status)}</div>
                <div class="text-xs text-rose-950 mt-1.5 leading-relaxed"><strong>Details / आक्षेप कारण:</strong> ${escapeHtml(student.objection_details || 'Pending documentation/clarification')}</div>
                <div class="text-xs font-bold text-red-700 mt-2">Days Pending / लंबित दिन: ${pendingDays} दिन (समय सीमा: 45 दिन)</div>
            </div>

            <!-- Exact Tailored Solution Steps -->
            <div class="mb-4 text-xs border border-indigo-200 bg-indigo-50/70 p-3 rounded">
                <h5 class="font-bold text-indigo-950 mb-1.5">समाधान के चरण (Exact Steps to Resolve This Application):</h5>
                <ol class="list-decimal list-inside space-y-1 text-[11px] text-indigo-900">
                    ${getObjectionSolutions(student).map(sol => `<li><strong>${escapeHtml(sol.hi)}</strong> (${escapeHtml(sol.en)})</li>`).join('')}
                </ol>
            </div>

            <!-- Required Documents Checklist -->
            <div class="mb-4 text-xs">
                <h5 class="font-bold text-gray-800 mb-1">आवश्यक दस्तावेज (Checklist of Required Documents):</h5>
                <ul class="grid grid-cols-2 gap-1 text-[11px] text-gray-700">
                    <li>[ ] मूल आय प्रमाण पत्र (Valid Income Certificate)</li>
                    <li>[ ] जाति प्रमाण पत्र (Caste Certificate)</li>
                    <li>[ ] 10th / 12th / पूर्व वर्ष की मार्कशीट</li>
                    <li>[ ] कॉलेज फीस रसीद (College Fee Receipt)</li>
                    <li>[ ] बैंक खाता पासबुक / NPCI DBT Seeding Copy</li>
                    <li>[ ] बायोमेट्रिक उपस्थिति सत्यापन (Biometric Attendance)</li>
                </ul>
            </div>

            <!-- Warning Notice -->
            <div class="bg-amber-50 border border-amber-300 p-2.5 rounded text-[11px] text-amber-900 mb-6">
                <strong>चेतावनी:</strong> समाज कल्याण विभाग के नियमानुसार 45 दिन में आक्षेप दूर न करने पर छात्रवृत्ति स्थायी रूप से स्वतः निरस्त हो जाएगी। इसके लिए छात्र स्वयं जिम्मेदार होगा।
            </div>

            <!-- Signatures -->
            <div class="flex justify-between items-end pt-8 border-t text-xs text-gray-700">
                <div class="text-center">
                    <div class="w-36 border-b border-gray-400 mb-1"></div>
                    <div>विद्यार्थी के हस्ताक्षर (Student Signature)</div>
                </div>
                <div class="text-center">
                    <div class="w-36 border-b border-gray-400 mb-1"></div>
                    <div>सचिव / छात्रवृत्ति प्रभारी (Secretary / Incharge)</div>
                    <div class="text-[10px] text-gray-500">A K International College</div>
                </div>
            </div>
        </div>
    `;

    document.getElementById('noticeModal').classList.remove('hidden');
}

function closeNoticeModal() {
    document.getElementById('noticeModal').classList.add('hidden');
}

function printNotice() {
    window.print();
}

// Excel Export (.xlsx)
function exportToExcel() {
    if (typeof XLSX === 'undefined') {
        Swal.fire({ icon: 'error', title: 'SheetJS Missing', text: 'Excel library not ready. Try again in a moment.' });
        return;
    }

    const filtered = getFilteredStudents();
    const exportData = filtered.map((s, idx) => ({
        'Sr No': idx + 1,
        'Academic Year': s.academic_year,
        'Course': 'BHM',
        'Year of Study': s.year_of_study,
        'Student Name': s.student_name,
        'Father Name': s.father_name || '',
        'Mother Name': s.mother_name || '',
        'DOB': s.dob || '',
        'Mobile Number': s.mobile_number,
        'Application Id': s.application_id,
        'Caste Category': s.caste_category,
        'Current Status': s.current_status,
        'Attendance Count': s.attendance_count,
        'Pending Days': s.pending_days,
        'Objection Details': s.objection_details,
        'Bank Name': s.bank_name || '',
        'Bank Acc': s.bank_acc || '',
        'IFSC': s.ifsc || '',
        'Fee Amount': s.fee_amount || s.fee_receipt_amount || '',
        'Submit Date': s.submit_date,
        'Institute': s.institute || 'A K INTERNATIONAL COLLEGE OF HOTEL MANAGEMENT'
    }));

    const worksheet = XLSX.utils.json_to_sheet(exportData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Scholarship_Data');

    const fileName = `Samaj_Kalyan_BHM_Scholarships_${new Date().toISOString().slice(0, 10)}.xlsx`;
    XLSX.writeFile(workbook, fileName);

    Swal.fire({ icon: 'success', title: 'Excel Exported', text: `Downloaded ${exportData.length} records to ${fileName}`, timer: 1500, showConfirmButton: false });
}

// CSV Export
function exportToCSV() {
    const filtered = getFilteredStudents();
    const headers = ['Sr No', 'Academic Year', 'Course', 'Year', 'Student Name', 'Father Name', 'Mobile Number', 'Application ID', 'Caste', 'Current Status', 'Attendance', 'Pending Days', 'Objection Remarks', 'Bank', 'IFSC', 'Submit Date'];
    const rows = filtered.map((s, idx) => [
        idx + 1,
        `"${s.academic_year || ''}"`,
        '"BHM"',
        `"${s.year_of_study || ''}"`,
        `"${(s.student_name || '').replace(/"/g, '""')}"`,
        `"${(s.father_name || '').replace(/"/g, '""')}"`,
        `"${s.mobile_number || ''}"`,
        `"${s.application_id || ''}"`,
        `"${s.caste_category || ''}"`,
        `"${(s.current_status || '').replace(/"/g, '""')}"`,
        s.attendance_count ?? 0,
        s.pending_days ?? 0,
        `"${(s.objection_details || '').replace(/"/g, '""')}"`,
        `"${s.bank_name || ''}"`,
        `"${s.ifsc || ''}"`,
        `"${s.submit_date || ''}"`
    ]);

    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.setAttribute('download', `Samaj_Kalyan_BHM_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

// Excel Upload Handler (.xlsx, .xls, .csv, .json)
function handleExcelUpload(e) {
    const file = e.target.files[0];
    if (!file) return;

    if (file.name.toLowerCase().endsWith('.json')) {
        handleScrapedJsonUpload(e);
        return;
    }

    const reader = new FileReader();
    reader.onload = function(event) {
        try {
            const data = new Uint8Array(event.target.result);
            const workbook = XLSX.read(data, { type: 'array' });
            const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
            const jsonData = XLSX.utils.sheet_to_json(firstSheet, { defval: '' });

            if (!jsonData || jsonData.length === 0) {
                Swal.fire({ icon: 'error', title: 'Empty File', text: 'No rows found in uploaded spreadsheet.' });
                return;
            }

            // Normalization
            const mappedRecords = jsonData.map((row, index) => {
                const getVal = (...keys) => {
                    for (const k of keys) {
                        for (const rowKey of Object.keys(row)) {
                            if (rowKey.toLowerCase().replace(/[^a-z0-9]/g, '').includes(k.toLowerCase().replace(/[^a-z0-9]/g, ''))) {
                                return row[rowKey];
                            }
                        }
                    }
                    return '';
                };

                return {
                    id: Date.now() + index,
                    sr_no: index + 1,
                    academic_year: getVal('academic year', 'year', 'session') || '2025-26',
                    submit_date: getVal('submit date', 'date', 'application date') || new Date().toLocaleDateString('en-IN'),
                    student_name: String(getVal('student name', 'name', 'vidyarthi') || 'Unknown').trim(),
                    father_name: String(getVal('father name', 'father', 'pita') || '').trim(),
                    mobile_number: String(getVal('mobile', 'phone', 'contact') || '').replace(/[^0-9]/g, ''),
                    application_id: String(getVal('application id', 'app id', 'scholarship id') || `APP-${Date.now()}-${index}`).trim(),
                    year_of_study: getVal('year of study', 'study year') || 'YEAR 1',
                    course: 'BHM',
                    caste_category: getVal('caste', 'category') || 'SC',
                    scheme_name: getVal('scheme') || 'SCHEME OF POST METRIC SCHOLARSHIP FOR THE SCHEDULE CASTE',
                    current_status: String(getVal('current status', 'status', 'sthiti') || 'PENDING WITH VERIFIER').trim(),
                    attendance_count: Number(getVal('attendance', 'upsthiti') || 1),
                    pending_days: Number(getVal('pending days', 'days', 'lambi') || 0),
                    objection_details: String(getVal('objection', 'remarks', 'reason', 'details') || 'Imported from Excel').trim(),
                    institute: 'A K INTERNATIONAL COLLEGE OF HOTEL MANAGEMENT, LAXMANGARH (SIKAR)'
                };
            });

            Swal.fire({
                title: `Import ${mappedRecords.length} Students?`,
                text: 'Do you want to append these records to current data, or replace existing data?',
                icon: 'question',
                showCancelButton: true,
                showDenyButton: true,
                confirmButtonText: 'Append to Existing',
                denyButtonText: 'Replace All Data',
                cancelButtonText: 'Cancel',
                confirmButtonColor: '#4f46e5',
                denyButtonColor: '#e11d48'
            }).then((result) => {
                if (result.isConfirmed) {
                    studentsData = [...mappedRecords, ...studentsData];
                    saveStudentsData();
                    renderStudentsTable();
                    Swal.fire({ icon: 'success', title: 'Data Appended', text: `Added ${mappedRecords.length} records!`, timer: 1500, showConfirmButton: false });
                } else if (result.isDenied) {
                    studentsData = mappedRecords;
                    saveStudentsData();
                    renderStudentsTable();
                    Swal.fire({ icon: 'success', title: 'Data Replaced', text: `Database now has ${mappedRecords.length} records!`, timer: 1500, showConfirmButton: false });
                }
            });

        } catch (err) {
            console.error('Failed to parse Excel file', err);
            Swal.fire({ icon: 'error', title: 'Upload Failed', text: 'Could not parse spreadsheet file. Please check format.' });
        }
    };
    reader.readAsArrayBuffer(file);
    e.target.value = '';
}

// Reset to Published Default Dataset
function resetToDefaultData() {
    const defList = Array.isArray(window.DEFAULT_SCHOLARSHIP_DATA) ? window.DEFAULT_SCHOLARSHIP_DATA : [];
    Swal.fire({
        title: 'Reset to Website Dataset?',
        text: `This will restore all ${defList.length} records from the latest published portal snapshot. Any local unsaved edits will be overwritten.`,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#4f46e5',
        confirmButtonText: 'Yes, Restore Default'
    }).then((result) => {
        if (result.isConfirmed) {
            studentsData = JSON.parse(JSON.stringify(defList));
            if (window.DEFAULT_DATA_VERSION) {
                localStorage.setItem('samaj_kalyan_data_version', window.DEFAULT_DATA_VERSION);
            }
            saveStudentsData();
            renderStudentsTable();
            Swal.fire({ icon: 'success', title: 'Restored', text: `All ${studentsData.length} records restored successfully!`, timer: 1500, showConfirmButton: false });
        }
    });
}

// =========================================================================
// SSO LIVE AUTO-SCRAPER MODAL & INTEGRATION HANDLERS
// =========================================================================
function openSsoModal() {
    const modal = document.getElementById('ssoScraperModal');
    if (modal) modal.classList.remove('hidden');
}

function closeSsoModal() {
    const modal = document.getElementById('ssoScraperModal');
    if (modal) modal.classList.add('hidden');
}

// Copy Auto-Scraper Script to Clipboard
async function copyScraperScript() {
    try {
        let scriptText = '';
        try {
            const resp = await fetch('sso_scholarship_scraper.js');
            if (resp.ok) {
                scriptText = await resp.text();
            }
        } catch (e) {
            console.warn('Fetch local scraper failed, using embedded fallback', e);
        }

        if (!scriptText) {
            scriptText = `// Visit GitHub repo to download sso_scholarship_scraper.js\nwindow.open('https://github.com/akinternationalcollege/samaj-kalyan-scholarship-portal/blob/main/sso_scholarship_scraper.js', '_blank');`;
        }

        await navigator.clipboard.writeText(scriptText);
        Swal.fire({
            icon: 'success',
            title: 'Auto-Scraper Copied! 📋',
            html: `
                <div class="text-left text-xs space-y-2 mt-2">
                    <p><strong>Next Steps on SSO Portal:</strong></p>
                    <ol class="list-decimal pl-4 space-y-1 text-slate-700">
                        <li>Log in to <strong>sso.rajasthan.gov.in</strong> and complete biometric fingerprint scan.</li>
                        <li>On <strong>InstituteDashboard.aspx</strong>, press <kbd class="px-1.5 py-0.5 bg-slate-100 border rounded font-mono font-bold">F12</kbd> to open Developer Tools.</li>
                        <li>Click the <strong>Console</strong> tab.</li>
                        <li>Press <kbd class="px-1.5 py-0.5 bg-slate-100 border rounded font-mono font-bold">Ctrl + V</kbd> and hit <kbd class="px-1.5 py-0.5 bg-slate-100 border rounded font-mono font-bold">Enter</kbd>.</li>
                    </ol>
                    <p class="text-indigo-600 font-semibold pt-1">The scraper will auto-dismiss popups, extract all forms for 2022–2027, and download your master Excel & JSON file!</p>
                </div>
            `,
            confirmButtonText: 'Got It!',
            confirmButtonColor: '#4f46e5'
        });
    } catch (err) {
        console.error('Clipboard copy failed:', err);
        Swal.fire({
            icon: 'info',
            title: 'Download Scraper Script',
            text: 'Could not write directly to clipboard. Please download the sso_scholarship_scraper.js file and copy its contents.',
            confirmButtonColor: '#4f46e5'
        });
    }
}

// Handle Scraped JSON File Upload
function handleScrapedJsonUpload(e) {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function(event) {
        try {
            const rawJson = JSON.parse(event.target.result);
            if (!Array.isArray(rawJson) || rawJson.length === 0) {
                Swal.fire({ icon: 'error', title: 'Invalid JSON', text: 'Uploaded file must be a JSON array containing student records.' });
                return;
            }

            // Standardize and normalize imported scraped records
            const normalized = rawJson.map((item, idx) => {
                let pendingDays = item.pending_days !== undefined ? Number(item.pending_days) : 0;
                if (!pendingDays && item.current_status && item.current_status.includes('OBJECTION')) {
                    pendingDays = 45; // default flag if not specified
                }

                return {
                    id: item.id || Date.now() + idx,
                    sr_no: idx + 1,
                    academic_year: item.academic_year || '2025-26',
                    submit_date: item.submit_date || item.admission_date || new Date().toLocaleDateString('en-IN'),
                    student_name: (item.student_name || 'Unknown Student').toUpperCase().trim(),
                    father_name: (item.father_name || '').toUpperCase().trim(),
                    mother_name: (item.mother_name || '').toUpperCase().trim(),
                    dob: item.dob || '',
                    mobile_number: String(item.mobile_number || '').replace(/[^0-9]/g, ''),
                    email: item.email || '',
                    application_id: item.application_id || `APP-${Date.now()}-${idx}`,
                    year_of_study: item.year_of_study || (item.application_id && item.application_id.includes('YEAR 2') ? 'YEAR 2' : (item.application_id && item.application_id.includes('YEAR 3') ? 'YEAR 3' : 'YEAR 1')),
                    course: 'BHM',
                    caste_category: item.caste_category || 'SC',
                    scheme_name: item.scheme_name || 'SCHEME OF POST METRIC SCHOLARSHIP FOR THE SCHEDULE CASTE',
                    current_status: (item.current_status || 'PENDING WITH VERIFIER').trim(),
                    attendance_count: item.attendance_count !== undefined ? Number(item.attendance_count) : 1,
                    pending_days: pendingDays,
                    objection_details: item.objection_details || 'Verified on Rajasthan SSO Portal',
                    bank_name: item.bank_name || '',
                    bank_acc: item.bank_acc || '',
                    ifsc: item.ifsc || '',
                    jan_aadhar: item.jan_aadhar || '',
                    aadhaar: item.aadhaar || '',
                    district: item.district || 'SIKAR',
                    tehsil: item.tehsil || 'LAXMANGARH',
                    fee_receipt_amount: item.fee_amount || item.fee_receipt_amount || '70000.00',
                    institute: item.institute || 'A K INTERNATIONAL COLLEGE OF HOTEL MANAGEMENT, LAXMANGARH (SIKAR)',
                    audit_trail: item.audit_trail || []
                };
            });

            Swal.fire({
                title: `Import ${normalized.length} Scraped Records?`,
                text: `Found ${normalized.length} student records from Rajasthan SSO Portal. Merge with existing data, or replace everything?`,
                icon: 'question',
                showCancelButton: true,
                showDenyButton: true,
                confirmButtonText: 'Merge & Update',
                denyButtonText: 'Replace All Data',
                cancelButtonText: 'Cancel',
                confirmButtonColor: '#4f46e5',
                denyButtonColor: '#e11d48'
            }).then((result) => {
                if (result.isConfirmed) {
                    // Merge by application_id
                    const appMap = new Map();
                    studentsData.forEach(s => appMap.set(s.application_id, s));
                    normalized.forEach(s => appMap.set(s.application_id, s));
                    studentsData = Array.from(appMap.values());
                    saveStudentsData();
                    renderStudentsTable();
                    closeSsoModal();
                    Swal.fire({ icon: 'success', title: 'Data Merged!', text: `Total database now has ${studentsData.length} students!`, timer: 2000, showConfirmButton: false });
                } else if (result.isDenied) {
                    studentsData = normalized;
                    saveStudentsData();
                    renderStudentsTable();
                    closeSsoModal();
                    Swal.fire({ icon: 'success', title: 'Database Replaced!', text: `Loaded ${studentsData.length} records!`, timer: 2000, showConfirmButton: false });
                }
            });

        } catch (err) {
            console.error('Failed to parse JSON:', err);
            Swal.fire({ icon: 'error', title: 'Invalid JSON File', text: 'Could not read the JSON data. Ensure it was downloaded from the SSO Scraper.' });
        }
    };
    reader.readAsText(file);
    e.target.value = '';
}

// Utility: HTML Escaper
function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

// =========================================================================
// VIEW FULL APPLICATION DETAILS, SOLUTION & AUDIT TRAIL MODAL
// =========================================================================
function openViewModal(studentId) {
    const s = studentsData.find(x => x.id === studentId);
    if (!s) return;

    const auditRows = Array.isArray(s.audit_trail) ? s.audit_trail : [];
    const auditHtml = auditRows.length > 0
        ? `<table class="w-full text-left border-collapse border border-gray-200 text-[11px]">
            <thead>
                <tr class="bg-slate-800 text-white">
                    <th class="p-2 border border-slate-700">Date</th>
                    <th class="p-2 border border-slate-700">Status / Action</th>
                    <th class="p-2 border border-slate-700">By</th>
                    <th class="p-2 border border-slate-700">Remark</th>
                </tr>
            </thead>
            <tbody>
                ${auditRows.map(a => `
                    <tr class="odd:bg-white even:bg-slate-50">
                        <td class="p-2 border border-gray-200 font-mono whitespace-nowrap">${escapeHtml(a.date || '-')}</td>
                        <td class="p-2 border border-gray-200 font-bold text-slate-800">${escapeHtml(a.status || '-')}</td>
                        <td class="p-2 border border-gray-200 font-mono">${escapeHtml(a.by || '-')}</td>
                        <td class="p-2 border border-gray-200 text-slate-700">${escapeHtml(a.remark || '-')}</td>
                    </tr>
                `).join('')}
            </tbody>
           </table>`
        : '<p class="text-xs text-gray-500 italic">No audit trail rows available.</p>';

    const solutionsHtml = getObjectionSolutions(s).map((sol, idx) => `
        <li class="bg-white border border-emerald-200 rounded-lg p-2.5">
            <div class="font-bold text-emerald-950">${idx + 1}. ${escapeHtml(sol.hi)}</div>
            <div class="text-[11px] text-emerald-700 mt-0.5">${escapeHtml(sol.en)}</div>
        </li>
    `).join('');

    document.getElementById('viewStudentContent').innerHTML = `
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
            <div><span class="text-gray-500 font-semibold">Student Name:</span> <strong class="text-slate-900">${escapeHtml(s.student_name)}</strong></div>
            <div><span class="text-gray-500 font-semibold">Application ID:</span> <strong class="font-mono text-indigo-800">${escapeHtml(s.application_id)}</strong></div>
            <div><span class="text-gray-500 font-semibold">Father Name:</span> <strong>${escapeHtml(s.father_name || 'N/A')}</strong></div>
            <div><span class="text-gray-500 font-semibold">Mother Name:</span> <strong>${escapeHtml(s.mother_name || 'N/A')}</strong></div>
            <div><span class="text-gray-500 font-semibold">Mobile:</span> <strong class="font-mono">${escapeHtml(s.mobile_number || 'N/A')}</strong></div>
            <div><span class="text-gray-500 font-semibold">DOB / Caste:</span> <strong>${escapeHtml(s.dob || 'N/A')} (${escapeHtml(s.caste_category || '')})</strong></div>
            <div><span class="text-gray-500 font-semibold">Jan Aadhaar:</span> <strong class="font-mono">${escapeHtml(s.jan_aadhar || 'N/A')}</strong></div>
            <div><span class="text-gray-500 font-semibold">Aadhaar (Masked):</span> <strong class="font-mono">${escapeHtml(s.aadhaar || 'N/A')}</strong></div>
            <div><span class="text-gray-500 font-semibold">District / Tehsil:</span> <strong>${escapeHtml(s.district || '')} / ${escapeHtml(s.tehsil || '')}</strong></div>
            <div><span class="text-gray-500 font-semibold">Admission / Fee:</span> <strong>${escapeHtml(s.admission_date || 'N/A')} • Rs ${escapeHtml(String(s.fee_amount || s.fee_receipt_amount || '70000.00'))}</strong></div>
            <div class="md:col-span-2 bg-white border border-gray-200 rounded-lg p-2.5">
                <span class="text-gray-500 font-semibold">Bank Account:</span>
                <strong class="text-slate-900">${escapeHtml(s.bank_name || 'N/A')}</strong> •
                Acc: <strong class="font-mono">${escapeHtml(s.bank_acc || 'N/A')}</strong> •
                IFSC: <strong class="font-mono">${escapeHtml(s.ifsc || 'N/A')}</strong>
            </div>
        </div>

        <div class="border border-rose-200 bg-rose-50/70 rounded-xl p-3 space-y-1">
            <div class="font-black text-rose-900 uppercase">Current Status: ${escapeHtml(s.current_status)}</div>
            <div class="text-rose-950 font-medium">${escapeHtml(s.objection_details || 'No remarks')}</div>
        </div>

        <div class="border border-emerald-200 bg-emerald-50/50 rounded-xl p-3 space-y-2">
            <div class="flex items-center justify-between">
                <h4 class="font-black text-emerald-900">🛠️ Step-by-Step Solution (समाधान कैसे करें)</h4>
                <button onclick="sendWhatsApp(${s.id})" class="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold flex items-center gap-1.5">
                    <i class="fa-brands fa-whatsapp"></i> Send Fix Alert on WhatsApp
                </button>
            </div>
            <ul class="space-y-1.5">${solutionsHtml}</ul>
        </div>

        <div class="space-y-2">
            <h4 class="font-black text-slate-800">📜 Official SJE Audit Trail (${auditRows.length} entries)</h4>
            <div class="max-h-60 overflow-y-auto">${auditHtml}</div>
        </div>
    `;
    document.getElementById('viewStudentModal').classList.remove('hidden');
}

function closeViewModal() {
    document.getElementById('viewStudentModal').classList.add('hidden');
}

// =========================================================================
// AUTO WHATSAPP WEB ALERT & OBJECTION SOLUTION CENTER
// =========================================================================
const WA_HISTORY_KEY = 'samaj_kalyan_wa_history_v1';
const WA_ACADEMIC_SESSIONS = ['2022-23', '2023-24', '2024-25', '2025-26', '2026-27'];
let waExtensionConnected = false;
let waExtensionVersion = '';
let waSelectedYear = 'ALL';
let waQueueItems = [];
let waSelectedIds = new Set();
let waPreviewStudentId = null;
let waManualCursor = 0;
let waCampaignRunning = false;
let waPendingBridgeRequests = new Map();

function getWaHistory() {
    try {
        return JSON.parse(localStorage.getItem(WA_HISTORY_KEY) || '{}');
    } catch (e) {
        return {};
    }
}

function markWaSent(student, statusLabel = 'sent') {
    if (!student || !student.application_id) return;
    const hist = getWaHistory();
    hist[student.application_id] = {
        sentAt: Date.now(),
        studentName: student.student_name,
        mobile: student.mobile_number,
        status: statusLabel
    };
    localStorage.setItem(WA_HISTORY_KEY, JSON.stringify(hist));
}

function clearWaAlertHistory() {
    localStorage.removeItem(WA_HISTORY_KEY);
    updateStats();
    renderWaCampaignList();
    Swal.fire({ icon: 'success', title: 'Alert Log Reset', text: '7-day duplicate filter cleared.', timer: 1400, showConfirmButton: false });
}

function dismissWaBanner() {
    sessionStorage.setItem('sk_wa_banner_dismissed', '1');
    const b = document.getElementById('waAlertBanner');
    if (b) b.classList.add('hidden');
}

function sendPortalBridgeCmd(action, extra = {}, timeoutMs = 4000) {
    return new Promise((resolve) => {
        const requestId = `portal_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const timer = setTimeout(() => {
            waPendingBridgeRequests.delete(requestId);
            resolve(null);
        }, timeoutMs);

        waPendingBridgeRequests.set(requestId, (res) => {
            clearTimeout(timer);
            resolve(res);
        });

        window.dispatchEvent(new CustomEvent('SK_PORTAL_CMD', {
            detail: JSON.stringify({ requestId, action, ...extra })
        }));
    });
}

window.addEventListener('SK_PORTAL_BRIDGE_READY', (event) => {
    try {
        const d = typeof event.detail === 'string' ? JSON.parse(event.detail) : event.detail;
        waExtensionConnected = true;
        waExtensionVersion = d?.version || '5.2.0';
        updateWaBridgeBannerUI();
    } catch (e) {}
});

window.addEventListener('SK_PORTAL_RESP', (event) => {
    try {
        const msg = typeof event.detail === 'string' ? JSON.parse(event.detail) : event.detail;
        if (!msg || !msg.requestId) return;
        const cb = waPendingBridgeRequests.get(msg.requestId);
        if (cb) {
            waPendingBridgeRequests.delete(msg.requestId);
            cb(msg.payload);
        }
    } catch (e) {}
});

window.addEventListener('SK_PORTAL_PROGRESS', (event) => {
    try {
        const p = typeof event.detail === 'string' ? JSON.parse(event.detail) : event.detail;
        if (p) applyWaCampaignProgress(p);
    } catch (e) {}
});

function updateWaBridgeBannerUI() {
    const box = document.getElementById('waBridgeStatusBox');
    const title = document.getElementById('waBridgeTitle');
    const sub = document.getElementById('waBridgeSub');
    if (!box || !title || !sub) return;

    if (waExtensionConnected) {
        box.className = 'lg:col-span-2 bg-emerald-50 border border-emerald-300 rounded-xl p-3 flex items-center justify-between gap-3';
        title.innerText = `✅ Chrome Extension v${waExtensionVersion} Auto-Sender Ready`;
        sub.innerText = 'Clicking Auto-Send will message each checked student through your open web.whatsapp.com tab safely.';
    } else {
        box.className = 'lg:col-span-2 bg-amber-50 border border-amber-300 rounded-xl p-3 flex items-center justify-between gap-3';
        title.innerText = '⚠️ Reload Chrome Extension v5.2.0 for Hands-Free Auto-Send';
        sub.innerText = 'Or use "Open Next in WhatsApp Web (Manual 1-by-1)" right below without the extension.';
    }
}

async function openWhatsAppCampaignModal(preferredYear) {
    const modal = document.getElementById('waCampaignModal');
    if (!modal) return;

    if (typeof preferredYear === 'string' && (preferredYear === 'ALL' || WA_ACADEMIC_SESSIONS.includes(preferredYear))) {
        waSelectedYear = preferredYear;
    } else if (currentFilters.academicYear && currentFilters.academicYear !== 'ALL') {
        waSelectedYear = currentFilters.academicYear;
    } else {
        waSelectedYear = 'ALL';
    }

    modal.classList.remove('hidden');
    renderWaCampaignList();

    const ping = await sendPortalBridgeCmd('WA_PING', {}, 1500);
    if (ping && ping.ok) {
        waExtensionConnected = true;
        waExtensionVersion = ping.version || '5.2.0';
        if (ping.queue && ping.queue.running) {
            applyWaCampaignProgress(ping.queue);
        }
    }
    updateWaBridgeBannerUI();
}

function closeWhatsAppCampaignModal() {
    const modal = document.getElementById('waCampaignModal');
    if (modal) modal.classList.add('hidden');
}

function selectWaYear(year) {
    waSelectedYear = year || 'ALL';
    renderWaCampaignList();
}

/** Shared queue filter used cleanly by both WhatsApp Alert Center and SIM Call Desk. */
function filterQueuePool({ mode, selectedYear = 'ALL', skipRecent = true, historyMap = {}, cooldownMs = 0, ignoreYear = false }) {
    const now = Date.now();
    return studentsData.filter(s => {
        if (mode !== 'EVERYONE' && !isActionableStudent(s)) return false;
        if (!ignoreYear && selectedYear !== 'ALL' && s.academic_year !== selectedYear) return false;
        const st = (s.current_status || '').toUpperCase();
        const days = Number(s.pending_days || 0);

        if (mode === 'OVERDUE_45' && days < 45) return false;
        if (mode === 'ZERO_ATTENDANCE' && Number(s.attendance_count || 0) > 0) return false;
        if (mode === 'SJE_VERIFIER' && !st.includes('OBJECTION BY VERIFIER')) return false;
        if (mode === 'INSTITUTE' && !st.includes('OBJECTION BY INSTITUTE')) return false;

        if (skipRecent && cooldownMs > 0) {
            const entry = historyMap[s.application_id];
            const ts = entry ? (entry.sentAt || entry.calledAt || 0) : 0;
            if (ts && (now - ts <= cooldownMs)) return false;
        }
        return true;
    });
}

/** Shared per-year pill bar renderer for queue modals. */
function renderYearFilterPills({ containerId, badgeId, pool, selectedYear, clickHandlerName, accent = 'emerald' }) {
    const bar = document.getElementById(containerId);
    if (!bar) return;

    const choices = [
        { value: 'ALL', label: 'All Years', count: pool.length },
        ...WA_ACADEMIC_SESSIONS.map(yr => ({
            value: yr,
            label: yr,
            count: pool.filter(s => s.academic_year === yr).length
        }))
    ];

    const activeCls = accent === 'sky'
        ? 'bg-sky-600 text-white border-sky-700 ring-2 ring-sky-300 shadow-xs'
        : 'bg-emerald-600 text-white border-emerald-700 ring-2 ring-emerald-300 shadow-xs';
    const activeBadgeCls = accent === 'sky' ? 'bg-sky-800 text-white' : 'bg-emerald-800 text-white';
    const hoverCls = accent === 'sky'
        ? 'bg-white text-slate-800 border-slate-300 hover:bg-sky-50 hover:border-sky-400'
        : 'bg-white text-slate-800 border-slate-300 hover:bg-emerald-50 hover:border-emerald-400';

    bar.innerHTML = choices.map(c => {
        const active = selectedYear === c.value;
        const cls = active ? activeCls : (c.count > 0 ? hoverCls : 'bg-gray-100 text-gray-400 border-gray-200 hover:bg-gray-200');
        return `<button type="button" onclick="${clickHandlerName}('${c.value}')" class="px-3 py-1.5 rounded-lg border text-xs font-extrabold transition ${cls}">
            ${c.label} <span class="ml-1 px-1.5 py-0.2 rounded-full text-[10px] ${active ? activeBadgeCls : 'bg-slate-100 text-slate-700'}">${c.count}</span>
        </button>`;
    }).join('');

    setText(badgeId, selectedYear === 'ALL' ? 'Showing: All Academic Years' : `Showing ONLY: ${selectedYear}`);
}

function getFilteredWaQueue(ignoreYear = false) {
    const mode = document.getElementById('waQueueFilter')?.value || 'ALL_ACTIONABLE';
    const skipRecent = document.getElementById('waSkipRecentCheck')?.checked !== false;
    return filterQueuePool({
        mode,
        selectedYear: waSelectedYear,
        skipRecent,
        historyMap: getWaHistory(),
        cooldownMs: 7 * 24 * 60 * 60 * 1000,
        ignoreYear
    });
}

function renderWaYearButtons(allFilteredPool) {
    renderYearFilterPills({
        containerId: 'waYearButtonsBar',
        badgeId: 'waActiveYearBadge',
        pool: allFilteredPool,
        selectedYear: waSelectedYear,
        clickHandlerName: 'selectWaYear',
        accent: 'emerald'
    });
}

function renderWaCampaignList() {
    const listEl = document.getElementById('waQueueList');
    if (!listEl) return;

    const allPool = getFilteredWaQueue(true);
    renderWaYearButtons(allPool);

    waQueueItems = waSelectedYear === 'ALL' ? allPool : allPool.filter(s => s.academic_year === waSelectedYear);
    waSelectedIds = new Set(
        waQueueItems.filter(s => getNormalizedPhone(s.mobile_number).length >= 12).map(s => s.id)
    );
    waManualCursor = 0;

    const hist = getWaHistory();
    if (waQueueItems.length === 0) {
        const yrText = waSelectedYear === 'ALL' ? 'all sessions' : `session ${waSelectedYear}`;
        listEl.innerHTML = `<div class="p-6 text-center text-gray-500">No students match in <strong>${yrText}</strong> (or already alerted within 7 days). Uncheck "Skip students alerted in last 7 days" or choose another year above.</div>`;
        setText('waPreviewTarget', 'No matching student');
        const bodyEl = document.getElementById('waPreviewBody');
        if (bodyEl) bodyEl.innerText = `No pending actionable alerts for ${yrText} under current filter.`;
        setText('waPreviewFixes', '');
        updateWaSelectionCount();
        return;
    }

    listEl.innerHTML = waQueueItems.map(s => {
        const phoneOk = getNormalizedPhone(s.mobile_number).length >= 12;
        const sent = hist[s.application_id];
        const sentBadge = sent
            ? `<span class="px-1.5 py-0.5 text-[10px] font-bold rounded bg-emerald-100 text-emerald-800">Sent ${new Date(sent.sentAt).toLocaleDateString('en-IN')}</span>`
            : `<span class="px-1.5 py-0.5 text-[10px] font-bold rounded bg-amber-100 text-amber-800">Pending Alert</span>`;

        return `
            <div onclick="previewWaStudent(${s.id})" class="p-2.5 flex items-start gap-2.5 hover:bg-emerald-50/50 cursor-pointer ${waPreviewStudentId === s.id ? 'bg-emerald-50' : ''}">
                <input type="checkbox" class="mt-1 wa-row-check" data-id="${s.id}"
                       ${waSelectedIds.has(s.id) ? 'checked' : ''} ${phoneOk ? '' : 'disabled'}
                       onclick="event.stopPropagation(); toggleSingleWaCheckbox(${s.id}, this.checked)">
                <div class="flex-1 min-w-0">
                    <div class="flex items-center justify-between gap-2">
                        <span class="font-bold text-slate-900 truncate">${escapeHtml(s.student_name)} <span class="text-[10px] text-indigo-700 font-semibold">(${escapeHtml(s.academic_year)})</span></span>
                        ${sentBadge}
                    </div>
                    <div class="text-[11px] text-slate-600 flex items-center gap-2 mt-0.5">
                        <span class="font-mono ${phoneOk ? 'text-emerald-700 font-semibold' : 'text-red-600'}">${escapeHtml(s.mobile_number || 'No Mobile')}</span>
                        <span>•</span>
                        <span>${Number(s.pending_days || 0)}d pending</span>
                        <span>•</span>
                        <span>Att: ${s.attendance_count ?? 0}</span>
                    </div>
                    <div class="text-[10.5px] text-rose-800 truncate mt-0.5">${escapeHtml(s.objection_details || s.current_status)}</div>
                </div>
            </div>
        `;
    }).join('');

    updateWaSelectionCount();
    if (waQueueItems.length > 0) {
        previewWaStudent(waQueueItems[0].id);
    }
}

function toggleSingleWaCheckbox(id, checked) {
    if (checked) waSelectedIds.add(id);
    else waSelectedIds.delete(id);
    updateWaSelectionCount();
}

function toggleAllWaCheckboxes(checked) {
    waSelectedIds.clear();
    if (checked) {
        waQueueItems.forEach(s => {
            if (getNormalizedPhone(s.mobile_number).length >= 12) waSelectedIds.add(s.id);
        });
    }
    document.querySelectorAll('.wa-row-check').forEach(cb => {
        if (!cb.disabled) cb.checked = checked;
    });
    updateWaSelectionCount();
}

function updateWaSelectionCount() {
    setText('waSelectedCount', waSelectedIds.size);
}

function previewWaStudent(studentId) {
    const s = studentsData.find(x => x.id === studentId);
    if (!s) return;
    waPreviewStudentId = studentId;
    setText('waPreviewTarget', `${s.student_name} (${s.mobile_number || 'N/A'})`);
    const bodyEl = document.getElementById('waPreviewBody');
    if (bodyEl) bodyEl.innerText = buildStudentWhatsAppText(s);
    const sols = getObjectionSolutions(s);
    setText('waPreviewFixes', `Auto-matched ${sols.length} solution step(s): ${sols.map(x => x.key).join(', ')}`);
}

function sendNextWaOneByOne() {
    const chosen = waQueueItems.filter(s => waSelectedIds.has(s.id));
    if (chosen.length === 0) {
        Swal.fire({ icon: 'info', title: 'No Students Selected', text: 'Select at least one student with a valid phone number.' });
        return;
    }
    if (waManualCursor >= chosen.length) waManualCursor = 0;
    const student = chosen[waManualCursor];
    waManualCursor++;
    previewWaStudent(student.id);
    sendWhatsApp(student.id);
    renderWaCampaignList();
}

async function startWaAutoCampaign() {
    if (!waExtensionConnected) {
        Swal.fire({
            icon: 'info',
            title: 'Chrome Extension v5.2.0 Needed',
            html: 'To auto-send inside <strong>web.whatsapp.com</strong>:<br>1. Click <strong>Reload (↻)</strong> in <code>chrome://extensions</code> so v5.2.0 loads.<br>2. Sign into <strong>web.whatsapp.com</strong> in Chrome.<br>3. Refresh this website tab.<br><br>Or click <strong>Open Next in WhatsApp Web (Manual 1-by-1)</strong> right now.'
        });
        return;
    }

    const chosen = waQueueItems.filter(s => waSelectedIds.has(s.id));
    if (chosen.length === 0) {
        Swal.fire({ icon: 'warning', title: 'Select Students', text: 'Check at least one student to send WhatsApp alerts.' });
        return;
    }

    const delaySec = Number(document.getElementById('waDelaySelect')?.value || '12');
    const okConfirm = await Swal.fire({
        title: `Auto-Send ${chosen.length} WhatsApp Alerts?`,
        html: `This will send tailored objection &amp; fix alerts via your logged-in <strong>web.whatsapp.com</strong> tab spaced every <strong>${delaySec}–${delaySec + 4} seconds</strong>.<br><br>Keep Chrome open while it runs.`,
        icon: 'question',
        showCancelButton: true,
        confirmButtonColor: '#059669',
        confirmButtonText: `Yes, Auto-Send ${chosen.length}`
    });
    if (!okConfirm.isConfirmed) return;

    const payloadItems = chosen.map(s => ({
        id: s.id,
        application_id: s.application_id,
        student_name: s.student_name,
        phone: getNormalizedPhone(s.mobile_number),
        message: buildStudentWhatsAppText(s)
    }));

    document.getElementById('waProgressCard')?.classList.remove('hidden');
    waCampaignRunning = true;

    const resp = await sendPortalBridgeCmd('WA_START_QUEUE', { items: payloadItems, delaySeconds: delaySec }, 8000);
    if (!resp || !resp.ok) {
        waCampaignRunning = false;
        Swal.fire({ icon: 'error', title: 'Could Not Start Queue', text: resp?.error || 'Extension bridge did not respond. Reload the page and extension.' });
    }
}

async function stopWaAutoCampaign() {
    await sendPortalBridgeCmd('WA_STOP_QUEUE', {}, 3000);
    waCampaignRunning = false;
}

function applyWaCampaignProgress(p) {
    const card = document.getElementById('waProgressCard');
    if (card) card.classList.remove('hidden');

    const total = Number(p.total || 0);
    const done = Number((p.sentCount || 0) + (p.failedCount || 0));
    const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;

    setText('waProgressCounter', `${done} / ${total}`);
    const bar = document.getElementById('waProgressBar');
    if (bar) bar.style.width = `${pct}%`;

    if (p.lastItem && p.lastItem.ok && p.lastItem.application_id) {
        const studentObj = studentsData.find(s => s.application_id === p.lastItem.application_id || s.id === p.lastItem.id);
        if (studentObj) {
            markWaSent(studentObj, 'auto_sent');
            updateStats();
        }
    }

    if (p.running) {
        waCampaignRunning = true;
        setText('waProgressHeadline', p.statusText || 'Sending WhatsApp alerts...');
        setText('waProgressDetail', `Sent: ${p.sentCount || 0} • Skipped/Failed: ${p.failedCount || 0}`);
    } else {
        waCampaignRunning = false;
        setText('waProgressHeadline', p.pausedReason || `✅ Campaign Finished (${p.sentCount || 0} sent, ${p.failedCount || 0} skipped/failed)`);
        setText('waProgressDetail', p.statusText || 'Complete');
        renderWaCampaignList();
    }
}

// =========================================================================
// FREE SIM CALL DESK (SELECT STUDENTS -> ONE-BY-ONE PHONE LINK QUEUE)
// =========================================================================
const CALL_HISTORY_KEY = 'samaj_kalyan_call_history_v1';
let callSelectedYear = 'ALL';
let callPoolItems = [];
let callSelectedIds = new Set();
let callSessionQueue = [];
let callSessionCursor = 0;
let callSessionStats = { answered: 0, no_answer: 0, skipped: 0 };

function getCallHistory() {
    try {
        return JSON.parse(localStorage.getItem(CALL_HISTORY_KEY) || '{}');
    } catch (e) {
        return {};
    }
}

function saveCallOutcome(student, outcome) {
    if (!student || !student.application_id) return;
    const hist = getCallHistory();
    hist[student.application_id] = {
        calledAt: Date.now(),
        outcome,
        studentName: student.student_name,
        mobile: student.mobile_number
    };
    localStorage.setItem(CALL_HISTORY_KEY, JSON.stringify(hist));
}

function clearCallHistory() {
    localStorage.removeItem(CALL_HISTORY_KEY);
    renderCallQueueList();
    Swal.fire({ icon: 'success', title: 'Call Log Cleared', text: '24-hour call filter reset.', timer: 1300, showConfirmButton: false });
}

function buildStudentCallScript(student) {
    const sols = getObjectionSolutions(student);
    const primaryFix = sols[0] ? sols[0].hi : 'कॉलेज छात्रवृत्ति कार्यालय में संपर्क करें।';
    return `नमस्ते ${student.student_name}, यह कॉल A.K. International College, लक्ष्मणगढ़ की तरफ से है। आपकी समाज कल्याण छात्रवृत्ति सत्र ${student.academic_year || ''} में "${student.objection_details || student.current_status}" का आक्षेप लगा हुआ है (लंबित दिन: ${Number(student.pending_days || 0)})। कृपया इसे अभी तुरंत प्रभाव से ठीक करवाएं — ${primaryFix} — ताकि आपकी छात्रवृत्ति आगे बढ़ाई जा सके। धन्यवाद।`;
}

function triggerPhoneLinkDial(mobile) {
    const clean = getNormalizedPhone(mobile);
    if (clean.length < 12) return false;
    const a = document.createElement('a');
    a.href = `tel:+${clean}`;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return true;
}

function openCallDeskModal(preferredYear) {
    const modal = document.getElementById('callDeskModal');
    if (!modal) return;

    if (typeof preferredYear === 'string' && (preferredYear === 'ALL' || WA_ACADEMIC_SESSIONS.includes(preferredYear))) {
        callSelectedYear = preferredYear;
    } else if (currentFilters.academicYear && currentFilters.academicYear !== 'ALL') {
        callSelectedYear = currentFilters.academicYear;
    } else {
        callSelectedYear = 'ALL';
    }

    stopCallSpeech();
    document.getElementById('callSelectionView')?.classList.remove('hidden');
    document.getElementById('callActiveView')?.classList.add('hidden');
    modal.classList.remove('hidden');
    renderCallQueueList();
}

function closeCallDeskModal() {
    stopCallSpeech();
    const modal = document.getElementById('callDeskModal');
    if (modal) modal.classList.add('hidden');
}

function selectCallYear(year) {
    callSelectedYear = year || 'ALL';
    renderCallQueueList();
}

function renderCallQueueList() {
    const listEl = document.getElementById('callQueueList');
    if (!listEl) return;

    const mode = document.getElementById('callQueueFilter')?.value || 'ALL_ACTIONABLE';
    const skipRecent = document.getElementById('callSkipRecentCheck')?.checked !== false;
    const hist = getCallHistory();
    const dayMs = 24 * 60 * 60 * 1000;

    const fullPool = filterQueuePool({
        mode,
        selectedYear: callSelectedYear,
        skipRecent,
        historyMap: hist,
        cooldownMs: dayMs,
        ignoreYear: true
    });

    renderYearFilterPills({
        containerId: 'callYearButtonsBar',
        badgeId: 'callActiveYearBadge',
        pool: fullPool,
        selectedYear: callSelectedYear,
        clickHandlerName: 'selectCallYear',
        accent: 'sky'
    });

    callPoolItems = callSelectedYear === 'ALL' ? fullPool : fullPool.filter(s => s.academic_year === callSelectedYear);
    callSelectedIds = new Set(
        callPoolItems.filter(s => getNormalizedPhone(s.mobile_number).length >= 12).map(s => s.id)
    );

    if (callPoolItems.length === 0) {
        const yrText = callSelectedYear === 'ALL' ? 'all sessions' : `session ${callSelectedYear}`;
        listEl.innerHTML = `<div class="p-6 text-center text-gray-500">No students match in <strong>${yrText}</strong> (or already called within 24h). Uncheck "Skip called in last 24h" or switch year above.</div>`;
        updateCallSelectionCounts();
        return;
    }

    listEl.innerHTML = callPoolItems.map(s => {
        const phoneOk = getNormalizedPhone(s.mobile_number).length >= 12;
        const histEntry = hist[s.application_id];
        let callBadge = `<span class="px-1.5 py-0.5 text-[10px] font-bold rounded bg-sky-100 text-sky-800">Ready to Call</span>`;
        if (histEntry) {
            const lbl = histEntry.outcome === 'answered' ? 'Answered' : 'No Answer';
            const cls = histEntry.outcome === 'answered' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800';
            callBadge = `<span class="px-1.5 py-0.5 text-[10px] font-bold rounded ${cls}">${lbl} (${new Date(histEntry.calledAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })})</span>`;
        }

        return `
            <label class="p-2.5 flex items-start gap-2.5 hover:bg-sky-50/50 cursor-pointer">
                <input type="checkbox" class="mt-1 call-row-check" data-id="${s.id}"
                       ${callSelectedIds.has(s.id) ? 'checked' : ''} ${phoneOk ? '' : 'disabled'}
                       onchange="toggleSingleCallCheckbox(${s.id}, this.checked)">
                <div class="flex-1 min-w-0">
                    <div class="flex items-center justify-between gap-2">
                        <span class="font-bold text-slate-900 truncate">${escapeHtml(s.student_name)} <span class="text-[10px] text-sky-700 font-semibold">(${escapeHtml(s.academic_year)})</span></span>
                        ${callBadge}
                    </div>
                    <div class="text-[11px] text-slate-600 flex items-center gap-2 mt-0.5">
                        <span class="font-mono ${phoneOk ? 'text-sky-700 font-bold' : 'text-red-600'}">${escapeHtml(s.mobile_number || 'No Mobile')}</span>
                        <span>•</span>
                        <span>${Number(s.pending_days || 0)}d pending</span>
                        <span>•</span>
                        <span>${escapeHtml(s.current_status)}</span>
                    </div>
                    <div class="text-[10.5px] text-rose-800 truncate mt-0.5">${escapeHtml(s.objection_details || '')}</div>
                </div>
            </label>
        `;
    }).join('');

    updateCallSelectionCounts();
}

function toggleSingleCallCheckbox(id, checked) {
    if (checked) callSelectedIds.add(id);
    else callSelectedIds.delete(id);
    updateCallSelectionCounts();
}

function toggleAllCallCheckboxes(checked) {
    callSelectedIds.clear();
    if (checked) {
        callPoolItems.forEach(s => {
            if (getNormalizedPhone(s.mobile_number).length >= 12) callSelectedIds.add(s.id);
        });
    }
    document.querySelectorAll('.call-row-check').forEach(cb => {
        if (!cb.disabled) cb.checked = checked;
    });
    updateCallSelectionCounts();
}

function updateCallSelectionCounts() {
    setText('callSelectedCount', callSelectedIds.size);
    setText('callStartBtnCount', callSelectedIds.size);
}

function startCallQueueSession() {
    const selected = callPoolItems.filter(s => callSelectedIds.has(s.id));
    if (selected.length === 0) {
        Swal.fire({ icon: 'warning', title: 'Select Students', text: 'Check at least one student with a valid phone number.' });
        return;
    }

    callSessionQueue = selected;
    callSessionCursor = 0;
    callSessionStats = { answered: 0, no_answer: 0, skipped: 0 };

    document.getElementById('callSelectionView')?.classList.add('hidden');
    document.getElementById('callActiveView')?.classList.remove('hidden');

    renderCurrentCallCard(true);
}

function stopCallQueueSession() {
    stopCallSpeech();
    document.getElementById('callActiveView')?.classList.add('hidden');
    document.getElementById('callSelectionView')?.classList.remove('hidden');
    renderCallQueueList();
}

function renderCurrentCallCard(shouldAutoDial = false) {
    stopCallSpeech();
    const total = callSessionQueue.length;
    const student = callSessionQueue[callSessionCursor];
    if (!student) return;

    const pct = Math.round((callSessionCursor / total) * 100);
    setText('callSessionProgressLabel', `Calling ${callSessionCursor + 1} of ${total} (${student.academic_year})`);
    setText('callSessionCounters', `Answered: ${callSessionStats.answered} • No Answer: ${callSessionStats.no_answer}`);
    const bar = document.getElementById('callSessionProgressBar');
    if (bar) bar.style.width = `${pct}%`;

    const script = buildStudentCallScript(student);
    const sols = getObjectionSolutions(student);
    const card = document.getElementById('callActiveStudentCard');
    if (card) {
        card.innerHTML = `
            <div class="flex flex-wrap items-start justify-between gap-2 border-b pb-3">
                <div>
                    <h4 class="text-lg font-black text-slate-900">${escapeHtml(student.student_name)}</h4>
                    <p class="text-xs text-slate-600">${student.father_name ? `S/O <strong>${escapeHtml(student.father_name)}</strong> • ` : ''}BHM (${escapeHtml(student.year_of_study || 'YEAR 1')}) • Session <strong>${escapeHtml(student.academic_year)}</strong></p>
                </div>
                <div class="text-right">
                    <div class="text-lg font-mono font-black text-sky-700">+91 ${escapeHtml(student.mobile_number)}</div>
                    <div class="text-[11px] font-mono text-gray-500">${escapeHtml(student.application_id)}</div>
                </div>
            </div>

            <div class="bg-rose-50 border border-rose-200 rounded-lg p-3 text-xs space-y-1">
                <div class="font-extrabold text-rose-900">⚠️ Objection (${Number(student.pending_days || 0)} Days Pending):</div>
                <div class="text-rose-950 font-medium">${escapeHtml(student.objection_details || student.current_status)}</div>
            </div>

            <div class="bg-sky-50 border-2 border-sky-300 rounded-xl p-3.5 space-y-2">
                <div class="flex flex-wrap items-center justify-between gap-2">
                    <span class="text-xs font-black text-sky-950 uppercase">🗣️ Hindi Message to Speak When Student Picks Up:</span>
                    <div class="flex items-center gap-1.5">
                        <button type="button" onclick="speakCallScript()" class="px-2.5 py-1 bg-white hover:bg-sky-100 text-sky-800 border border-sky-300 rounded-lg text-[11px] font-bold">
                            🔊 Listen Voice Preview
                        </button>
                        <button type="button" onclick="sendWhatsApp(${student.id})" class="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold">
                            💬 Send WhatsApp Fix
                        </button>
                    </div>
                </div>
                <p id="callScriptText" class="text-sm font-bold text-slate-900 leading-relaxed bg-white p-3 rounded-lg border border-sky-200">${escapeHtml(script)}</p>
            </div>

            <div class="text-xs space-y-1">
                <div class="font-bold text-gray-700">Fix Steps (Tell student / verify):</div>
                <ul class="list-disc list-inside text-[11px] text-gray-700 space-y-0.5">
                    ${sols.map(sol => `<li>${escapeHtml(sol.hi)}</li>`).join('')}
                </ul>
            </div>
        `;
    }

    const autoDial = document.getElementById('callAutoDialToggle')?.checked !== false;
    if (shouldAutoDial && autoDial) {
        triggerPhoneLinkDial(student.mobile_number);
    }
}

function dialCurrentCallStudent() {
    const student = callSessionQueue[callSessionCursor];
    if (student) triggerPhoneLinkDial(student.mobile_number);
}

function markCallOutcomeAndNext(outcome) {
    const student = callSessionQueue[callSessionCursor];
    if (student) {
        if (outcome === 'answered') {
            callSessionStats.answered++;
            saveCallOutcome(student, 'answered');
        } else if (outcome === 'no_answer') {
            callSessionStats.no_answer++;
            saveCallOutcome(student, 'no_answer');
        } else {
            callSessionStats.skipped++;
        }
    }

    callSessionCursor++;
    if (callSessionCursor >= callSessionQueue.length) {
        stopCallQueueSession();
        Swal.fire({
            icon: 'success',
            title: 'Call Queue Completed!',
            text: `Called ${callSessionQueue.length} selected students — Answered: ${callSessionStats.answered}, No Answer: ${callSessionStats.no_answer}, Skipped: ${callSessionStats.skipped}.`
        });
        return;
    }

    renderCurrentCallCard(true);
}

function speakCallScript() {
    try {
        if (typeof window.speechSynthesis === 'undefined') return;
        stopCallSpeech();
        const student = callSessionQueue[callSessionCursor];
        if (!student) return;
        const utter = new SpeechSynthesisUtterance(buildStudentCallScript(student));
        utter.lang = 'hi-IN';
        utter.rate = 0.95;
        window.speechSynthesis.speak(utter);
    } catch (e) {}
}

function stopCallSpeech() {
    try {
        if (typeof window.speechSynthesis !== 'undefined') {
            window.speechSynthesis.cancel();
        }
    } catch (e) {}
}
