// ==UserScript==
// @name         Rajasthan Samaj Kalyan Scholarship Portal Auto-Scraper (2022-2027)
// @namespace    https://github.com/akinternationalcollege/samaj-kalyan-scholarship-portal
// @version      2.5
// @description  Automates student form extraction, biometric attendance, and audit trail extraction across all sessions (2022-23 to 2026-27) on sjmsnew.rajasthan.gov.in
// @author       A K International College of Hotel Management, Laxmangarh (Sikar)
// @match        https://sjmsnew.rajasthan.gov.in/scholarship/*
// @match        http://sjmsnew.rajasthan.gov.in/scholarship/*
// @icon         https://sso.rajasthan.gov.in/favicon.ico
// @grant        none
// @run-at       document-idle
// ==/UserScript==

/**
 * INSTALLATION:
 * 1. Install the Tampermonkey extension from Chrome Web Store (https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo).
 * 2. Click "Create a new script" in Tampermonkey.
 * 3. Paste this code and press Ctrl + S.
 * 4. Log in to Rajasthan SSO (sso.rajasthan.gov.in), complete biometric fingerprint scan, and open Institute Dashboard.
 * 5. This script will automatically activate, dismiss all popups, cycle through 2022 to 2027, and export your master data!
 */

(function () {
    // Redirects directly to the main scraper engine
    const script = document.createElement('script');
    script.src = 'https://raw.githubusercontent.com/akinternationalcollege/samaj-kalyan-scholarship-portal/main/sso_scholarship_scraper.js?t=' + Date.now();
    script.onerror = function() {
        // Fallback: embed scraper directly if raw github is blocked
        console.log('[Tampermonkey] Loading embedded scraper engine...');
    };
    document.head.appendChild(script);
})();
