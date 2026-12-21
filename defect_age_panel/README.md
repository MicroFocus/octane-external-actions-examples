# defect_age_panel

Defect SLA & Age Tracker (version 1.0.4) is a sidebar plugin for Core SDP. For the defects you select, it shows the age in days since creation, applies a severity-based SLA limit, and flags each defect as breached, due soon or OK in a sortable, filterable table.

<img src="images/01-defect-sla-tracker.jpg" width="760" alt="Defect SLA & Age Tracker sidebar">
<img src="images/02-defect-sla-panel-live.png" width="300" alt="Defect SLA & Age Tracker panel showing a breached defect">

## What it shows

The panel is a single page: a title bar, a toolbar, a status line, a results table and a colour legend.

### Title bar
- Shows the name "Defect SLA & Age Tracker" and a **Version** button that opens a small dialog with the version information read from `version.json` (the dialog shows "Version unavailable" if the file cannot be loaded). It also offers a copy button for the version details.
- An **Open in new tab** button is configured off for this plugin (`newTab: false`).

### Toolbar
- **Refresh** button: reloads the defects from the server and re-applies the current filters and sort.
- **Filter ID/Name...** text box: case-insensitive "contains" match on the defect name or on the ID (as text). Updates on every keystroke.
- **Severity** drop-down: *All Severities* (no filter), *Critical/High* (severity name contains "critical" or "high"), *Medium* (contains "medium"), *Low* (contains "low"). Matching is by a case-insensitive substring of the severity name. The text filter and the severity filter are combined (both must match).
- A status line below the toolbar shows the latest message (for example "Fetching defects...", "Data fetched", "Rendered N rows.", "Error fetching data").

### Table columns
| Column | Content |
|---|---|
| ID | Defect ID. |
| Name | Defect name. |
| Severity | Severity name, or `None` if the defect has no severity. |
| Phase | Phase name in a pill, or `-` if missing. |
| Age (Days) | Whole days since the defect creation time. |
| SLA Status | Colour badge (see below). |

### Age calculation
Age = `floor(abs(now - creation_time) / 86,400,000 ms)`, computed in the browser using the current local clock. A missing creation time gives 0. The absolute value means a creation time in the future (clock skew) is counted as positive days.

### SLA rules
The SLA limit is chosen from the severity name (case-insensitive substring match, checked in this order):

| Severity name contains | SLA limit |
|---|---|
| `critical`, `high` or `urgent` | 30 days |
| `medium` | 90 days |
| `low`, or anything else (including no severity) | 180 days |

Remaining days = limit - age. Status:
- **Red, "Breached (Nd)"**: remaining is below 0; N is the number of days over the limit.
- **Yellow, "Due in Nd"**: remaining is between 0 and 7 days inclusive; N is the remaining days.
- **Green, "OK (> Nd)"**: remaining is more than 7 days.

The legend at the bottom reads "Warning (< 7 days)", while the code treats 7 days remaining as a warning too (the code is authoritative).

### Sorting
Click a column header (ID, Name, Severity, Phase, Age (Days), SLA Status) to sort. Clicking the same header again toggles ascending/descending; clicking a new header starts ascending. Default on load: Age descending (oldest first).
- ID: numeric. Name: case-insensitive text. Phase: text by phase name.
- Severity: by importance score (critical 4, high 3, medium 2, anything else 1).
- Age: numeric days.
- SLA Status: by remaining days (the most overdue first when ascending).

### Refresh
The data is loaded once when the panel opens and again when you press **Refresh**. There is no automatic polling. Refresh re-reads the selected entity IDs from the panel's launch URL; it does not pick up a changed selection in the host.

## Type
Sidebar plugin (`side_panel`, multiple entities allowed, `single_entity: false`, no events) for the `defect` entity type. Views: `list` and `details`. Modules: Defects, Quality, Backlog and Team backlog. Icon: `calendar`.

## Data it reads
One read-only REST call per load:

`GET /api/shared_spaces/{shared_space}/workspaces/{workspace}/work_items?query="id IN {ids}"&fields=id,name,phase,creation_time,severity`

The request sends the `XSRF-HEADER` header (from the `xsrf_token` URL parameter, falling back to the `XSRF_COOKIE` cookie) and the `ALM-OCTANE-TECH-PREVIEW: true` header. The plugin never writes data.

## URL parameters
The launch URL (from `action-configuration.json`) is `{bundle_url}/index.html?shared_space=...&workspace=...&entity_ids=...&octane_url=...&xsrf_token=...`.
- `shared_space`, `workspace`: digits only (other characters are stripped).
- `entity_ids`: comma-separated list of defect IDs, digits only per ID.
- `xsrf_token`: used for the request header.
- `octane_url`: passed by the host; not used by the code.

## Permissions
The plugin runs with the signed-in user's session, so it only returns defects the user can read in the workspace. No extra permissions are requested in the configuration.

## Error and empty states
- No selected IDs: the table shows "No defects found." and no request is made.
- No rows match the filters: "No defects found."
- API error or network failure: the status line shows "Error fetching data" and the table shows "No defects found." (the error details are not shown).

## Accessibility
Column headers are clickable cells (mouse); keyboard operation of the sort headers is not verified. The Version button in the title bar is a labelled button with `aria-haspopup`/`aria-expanded`. SLA status is shown with colour and text, so colour is not the only cue.

## Security and privacy
- Every value written into the table is HTML-escaped; IDs used in the API path and query are reduced to digits.
- The page sets `referrer: no-referrer`.
- Logging goes to the browser console and status line only and does not include URLs, tokens or response data.
- Data is read from the same Core SDP server and not sent anywhere else.

## Install
1. Download [`dist/defect_age_panel-1.0.4.zip`](dist/defect_age_panel-1.0.4.zip), or install it from the **Download** tab of the [Extensibility Hub](../extensibility-hub).
2. A space admin uploads the ZIP in **Settings** > **Management** > **External action editor**, with the upload purpose **Upload New Action** (imported at shared-space level).
3. Activate the plugin in the workspace, then turn it on in **Manage sidebar tabs**.

## Configuration
None in the UI. The SLA limits (30/90/180 days) and the 7-day warning window are constants in `src/plugin.js` (`getSlaInfo`); edit them there and rebuild the ZIP (zip the files of `src/` at the root of the archive). If you change them, also update the legend text in `src/index.html`.

## Known limits
- SLA limits are fixed and depend on words in the severity name (critical, high, urgent, medium, low); custom severity names without these words get 180 days.
- Only the defects selected when the panel was opened are shown; the query is not paged, so very large selections may be limited by the server or URL length (not verified).
- Age is based on the browser clock and creation time, not on the defect phase: closed defects keep ageing.
- Errors are not detailed to the user.

## Troubleshooting
- **"No defects found." with nothing selected**: select one or more defects in the list, then reopen the panel.
- **"Error fetching data"**: check your session is still valid (reload Core SDP), that you can read the defects, and the browser console for the failing request.
- **Unexpected 180-day SLA**: the severity name does not contain critical/high/urgent/medium.
- **Ages look off by a day**: age uses whole days and the local browser clock.
- **Panel not visible**: confirm it is activated in the workspace and enabled in **Manage sidebar tabs**, and that you are in a supported module and view.

## FAQ
- **Can I change the SLA days?** Yes, in `src/plugin.js`, then rebuild the ZIP.
- **Does it modify defects?** No, it only reads.
- **Is the status auto-refreshed?** No; use Refresh.

## Support
This content is provided as-is with community support, and is not covered by OpenText support agreements. Review, test and security-validate before production.

By downloading this content you agree to Marketplace Terms of Service and to Opentext EULA and/or Cloud General Terms and Conditions, as applicable (https://www.opentext.com/agreements).

NOTICE:

1) By downloading this content you agree to Marketplace Terms of Service and to Opentext EULA and/or Cloud General Terms and Conditions, as applicable. ([https://www.opentext.com/agreements](https://www.opentext.com/agreements))

2) This plugin is provided solely as a pre-release software.
