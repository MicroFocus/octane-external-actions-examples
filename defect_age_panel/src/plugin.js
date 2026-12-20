/**
 * CORE SDP PLUGIN: Defect Age & SLA Calculator
 * Function: Tracks defect age against severity-based SLAs.
 */

// Digit-only sanitization for ids used in API paths and queries (patterns.md section 103)
function numericParam(v) {
    return String(v === undefined || v === null ? '' : v).replace(new RegExp('[^0-9]', 'g'), '');
}

// Digit-only comma separated id list
function numericList(v) {
    var out = [];
    String(v === undefined || v === null ? '' : v).split(',').forEach(function (p) {
        var n = numericParam(p);
        if (n) { out.push(n); }
    });
    return out.join(',');
}

// HTML escaping for any value inserted through innerHTML
function escapeHtml(value) {
    return String(value === undefined || value === null ? '' : value)
        .split('&').join('&amp;')
        .split('<').join('&lt;')
        .split('>').join('&gt;')
        .split('"').join('&quot;')
        .split("'").join('&#39;');
}

var launchParams = new URLSearchParams(window.location.search);

var config = {
    sharedSpace: numericParam(launchParams.get('shared_space')),
    workspace: numericParam(launchParams.get('workspace')),
    entityIds: numericList(launchParams.get('entity_ids')),
    xsrfToken: launchParams.get('xsrf_token') || ''
};

var app = {
    rawData: [],      // All fetched data
    displayData: [],  // Filtered and sorted data
    sortConfig: { key: 'days', dir: 'desc' }, // Default sort: Oldest first

    // SECURITY: XSRF token from the {xsrf_token} URL param, falling back to XSRF_COOKIE
    getXsrf: function () {
        if (config.xsrfToken) { return config.xsrfToken; }
        var pairs = document.cookie.split('; ');
        for (var i = 0; i < pairs.length; i++) {
            if (pairs[i].indexOf('XSRF_COOKIE=') === 0) {
                return decodeURIComponent(pairs[i].substring('XSRF_COOKIE='.length));
            }
        }
        return '';
    },

    // LOGGING (never logs URLs, tokens or response payloads)
    log: function (msg) {
        var timestamp = new Date().toISOString().split('T')[1].slice(0, -1);
        console.log('[SLA_Plugin ' + timestamp + '] ' + msg);
        var statusEl = document.getElementById('status-bar');
        if (statusEl) { statusEl.textContent = msg; }
    },

    // BUSINESS LOGIC: SLA Calculation
    // Returns: { maxDays: number, status: 'red'|'yellow'|'green', remaining: number }
    getSlaInfo: function (severityName, daysPast) {
        var sev = (severityName || '').toLowerCase();
        var maxDays = 180; // Default Low

        if (sev.indexOf('critical') >= 0 || sev.indexOf('high') >= 0 || sev.indexOf('urgent') >= 0) {
            maxDays = 30;
        } else if (sev.indexOf('medium') >= 0) {
            maxDays = 90;
        } else if (sev.indexOf('low') >= 0) {
            maxDays = 180;
        }

        var status = 'green';
        var remaining = maxDays - daysPast;

        if (remaining < 0) {
            status = 'red';
        } else if (remaining <= 7) {
            status = 'yellow';
        }

        return { maxDays: maxDays, status: status, remaining: remaining };
    },

    // UTILITY: Calculate days past
    calculateDaysPast: function (isoDateString) {
        if (!isoDateString) { return 0; }
        var created = new Date(isoDateString);
        var now = new Date();
        var diffTime = Math.abs(now - created);
        return Math.floor(diffTime / (1000 * 60 * 60 * 24));
    },

    // API: Fetch Data
    fetchDefects: async function (ids) {
        this.log('Fetching defects...');
        var fields = 'id,name,phase,creation_time,severity';
        var url = '/api/shared_spaces/' + config.sharedSpace + '/workspaces/' + config.workspace +
            '/work_items?query="id IN ' + ids + '"&fields=' + fields;

        try {
            var headers = {
                'Content-Type': 'application/json',
                'XSRF-HEADER': this.getXsrf(),
                'ALM-OCTANE-TECH-PREVIEW': 'true'
            };

            var response = await fetch(url, { method: 'GET', headers: headers });
            var data = await response.json();

            if (data.errors) { throw new Error(data.errors[0].description); }

            this.log('Data fetched');
            return data.data || [];

        } catch (err) {
            this.log('Error fetching data');
            return [];
        }
    },

    // PROCESSING: Sort and Filter
    applyFilter: function () {
        var text = document.getElementById('filterInput').value.toLowerCase();
        var sevFilter = document.getElementById('severityFilter').value.toLowerCase();

        this.displayData = this.rawData.filter(function (d) {
            var name = (d.name || '').toLowerCase();
            var id = (d.id || '').toString();
            var sev = ((d.severity && d.severity.name) || '').toLowerCase();

            var matchText = name.indexOf(text) >= 0 || id.indexOf(text) >= 0;

            var matchSev = true;
            if (sevFilter === 'critical') { matchSev = sev.indexOf('critical') >= 0 || sev.indexOf('high') >= 0; }
            else if (sevFilter) { matchSev = sev.indexOf(sevFilter) >= 0; }

            return matchText && matchSev;
        });

        this.applySort(); // Re-sort after filter
    },

    sort: function (key) {
        // Toggle direction if clicking same header
        if (this.sortConfig.key === key) {
            this.sortConfig.dir = this.sortConfig.dir === 'asc' ? 'desc' : 'asc';
        } else {
            this.sortConfig.key = key;
            this.sortConfig.dir = 'asc';
        }
        this.applySort();
    },

    applySort: function () {
        var self = this;
        var key = this.sortConfig.key;
        var dir = this.sortConfig.dir === 'asc' ? 1 : -1;

        this.displayData.sort(function (a, b) {
            var valA, valB;

            if (key === 'id') { valA = parseInt(a.id, 10); valB = parseInt(b.id, 10); }
            else if (key === 'name') { valA = (a.name || '').toLowerCase(); valB = (b.name || '').toLowerCase(); }
            else if (key === 'severity') {
                // Custom sort for severity importance
                var score = function (s) {
                    var n = ((s && s.name) || '').toLowerCase();
                    if (n.indexOf('critical') >= 0) { return 4; }
                    if (n.indexOf('high') >= 0) { return 3; }
                    if (n.indexOf('medium') >= 0) { return 2; }
                    return 1;
                };
                valA = score(a.severity); valB = score(b.severity);
            }
            else if (key === 'phase') { valA = (a.phase && a.phase.name) || ''; valB = (b.phase && b.phase.name) || ''; }
            else if (key === 'days') {
                valA = self.calculateDaysPast(a.creation_time);
                valB = self.calculateDaysPast(b.creation_time);
            }
            else if (key === 'sla') {
                // Sort by remaining days (Urgency)
                var daysA = self.calculateDaysPast(a.creation_time);
                var daysB = self.calculateDaysPast(b.creation_time);
                valA = self.getSlaInfo(a.severity && a.severity.name, daysA).remaining;
                valB = self.getSlaInfo(b.severity && b.severity.name, daysB).remaining;
            }

            if (valA < valB) { return -1 * dir; }
            if (valA > valB) { return 1 * dir; }
            return 0;
        });

        this.render();
    },

    // UI: Render Table (every inserted value is escaped)
    render: function () {
        var tbody = document.getElementById('tableBody');
        tbody.innerHTML = '';

        if (this.displayData.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding: 20px;">No defects found.</td></tr>';
            return;
        }

        var html = '';
        for (var i = 0; i < this.displayData.length; i++) {
            var defect = this.displayData[i];
            var daysPast = this.calculateDaysPast(defect.creation_time);
            var severityName = defect.severity ? defect.severity.name : 'None';
            var phaseName = defect.phase ? defect.phase.name : '-';

            // SLA Logic
            var sla = this.getSlaInfo(severityName, daysPast);

            // Badge Styles
            var slaBadge = '';
            if (sla.status === 'red') { slaBadge = '<span class="badge red-bg">Breached (' + escapeHtml(Math.abs(sla.remaining)) + 'd)</span>'; }
            else if (sla.status === 'yellow') { slaBadge = '<span class="badge yellow-bg">Due in ' + escapeHtml(sla.remaining) + 'd</span>'; }
            else { slaBadge = '<span class="badge green-bg">OK (&gt; ' + escapeHtml(sla.remaining) + 'd)</span>'; }

            html += '<tr>' +
                '<td class="id-col">' + escapeHtml(defect.id) + '</td>' +
                '<td>' + escapeHtml(defect.name) + '</td>' +
                '<td>' + escapeHtml(severityName) + '</td>' +
                '<td><span class="phase-pill">' + escapeHtml(phaseName) + '</span></td>' +
                '<td style="text-align: center;">' + escapeHtml(daysPast) + '</td>' +
                '<td style="text-align: center;">' + slaBadge + '</td>' +
                '</tr>';
        }
        tbody.innerHTML = html;

        this.log('Rendered ' + this.displayData.length + ' rows.');
    },

    // INIT
    init: async function () {
        this.log('Initializing...');
        if (!config.entityIds) {
            this.displayData = [];
            this.render(); // Show empty
            return;
        }

        // 1. Fetch
        this.rawData = await this.fetchDefects(config.entityIds);

        // 2. Initial Filter & Sort (defaults)
        this.applyFilter();
    }
};

window.addEventListener('DOMContentLoaded', function () {
    var refreshBtn = document.getElementById('refreshBtn');
    var filterInput = document.getElementById('filterInput');
    var severityFilter = document.getElementById('severityFilter');
    var heads = document.querySelectorAll('th[data-sort]');
    var i;
    if (refreshBtn) { refreshBtn.addEventListener('click', function () { app.init(); }); }
    if (filterInput) { filterInput.addEventListener('input', function () { app.applyFilter(); }); }
    if (severityFilter) { severityFilter.addEventListener('change', function () { app.applyFilter(); }); }
    for (i = 0; i < heads.length; i++) {
        heads[i].addEventListener('click', (function (key) { return function () { app.sort(key); }; })(heads[i].getAttribute('data-sort')));
    }
    app.init();
});

/* Title bar: name, Version button and open-in-new-tab are built by sdp-titlebar.js (loaded before this file). */
function initHostTitle(name) {
    if (window.SDP_TITLEBAR_API && window.SDP_TITLEBAR_API.setTitle) { window.SDP_TITLEBAR_API.setTitle(name); }
}
initHostTitle('Defect SLA & Age Tracker');
