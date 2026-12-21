# release-overview

Release Overview (version 1.0.1) is a read-only sidebar plugin for Core SDP. For one release at a time it charts the release's defects by priority and by severity and its test runs by result, shows a timeline of sprints and milestones, and rolls up the linked backlog, requirement and test items into counting "cubes". Every chart segment and cube can be selected to list the matching items in a table, with links that open each item in Core SDP.

<img src="images/01-release-overview-dashboard.png" width="460" alt="Release Overview: defects by priority, defects by severity and test runs by result">

## What it shows

The panel title is **Release Overview**. Above the tabs, a header shows the release name, the start and end dates (formatted like `Dec 1, 2026`; `n/a` when a date is missing) and a duration line: `Ended N day(s) ago`, `N day(s) remaining` (highlighted when 14 days or fewer remain), or nothing when the release has no end date.

### Title bar buttons
- **Open in new tab**: shown only when the panel is embedded in a Core SDP dialog. It opens the same bundle in a new browser tab for the release currently shown (`entity_ids` is replaced with that release). The original launch parameters are reused; the new tab removes `xsrf_token` from its address bar after reading it.
- **Version** (info icon): opens a small dialog with the item name, version and build date read from `version.json`, plus a **Copy** button (copies `name version (build date)`; shows "Copied" or "Copy failed"). If `version.json` cannot be read it shows "Version unavailable". Escape or clicking outside closes it.
- When hosted in a Core SDP dialog whose title bar can be found, the two buttons are also mirrored into that title bar and the title is filled in if empty. If the host markup is not recognized, the in-panel header is kept (not verified beyond this logic).

### Release selection
- If exactly one release id is passed in `entity_ids` (one release selected, or the release details view), that release loads directly.
- Otherwise (list view with nothing or several rows selected) a **Select a release** drop-down (first 200 releases, by name) and a **View** button are shown. Changing `entity_ids` in the URL hash (`#entity_ids=...`) reloads the panel.

### Dashboard tab (default)
Three sections, all computed in the browser from the loaded defect and run records. A missing value is grouped as **Not set**. Groups are sorted by count, highest first.
1. **Defects by Priority**: horizontal bar chart; bar length is relative to the largest group; the count is shown at the right.
2. **Defects by Severity**: donut chart with the total in the centre and a legend showing each severity, its count and its rounded percentage.
3. **Test Runs by Result**: horizontal bar chart of the runs' `status` value.

Drill-down: selecting a bar, a donut segment or a legend entry (mouse, Enter or Space) opens a panel below the charts titled e.g. `Defect — Priority: High` with the matching items. Defect columns: ID, Name, Phase, Owner, Priority, Severity. Test run columns: ID, Name, Status. Selecting the same item again, or **Close**, hides it. If nothing matches, "No items found." is shown. Names link to the item in Core SDP (opens in a new tab).

Empty states: "No defects found for this release." and "No test runs found for this release." When a milestone filter is active, a note states that the Defects charts are filtered by that milestone and that Test Runs by Result is not.

### Overview tab
- **Timeline**: a month ruler across the release window, a sprint bar (one segment per sprint of the release, sorted by start date, with name and dates as tooltip; informational only) and milestone markers with connector lines and labels `Name [date]`. Overlapping labels are stacked in lanes. Start and end labels sit underneath.
  - No start or end date on the release: "Set both start and end dates on this release to visualize the timeline."
  - No sprints: a "No sprints in this release" placeholder bar.
  - Milestones without a date are listed as text; if no milestone date field is found, the note says so. With none at all: "No milestones in this release window."
- **Milestone filter**: selecting a milestone marker or label (mouse or keyboard) filters the cubes; selecting it again, or the chip's ✕, clears it. A chip reads "Filtered by milestone: … (Epics, Features, Stories, Quality Stories[, Requirements] — Test Runs/Tests unaffected)". If no milestone field is found on epics, features, stories, quality stories or work items, an error banner explains that milestone filtering is not available.
- **Cubes** (in this order): Epics, Features, Stories, Quality Stories, Defects, Requirements, Test Runs, Manual Tests, Automated Tests, Gherkin Tests, Test Suites. Each shows a count and label. Selecting a cube lists its items in a drill-down table (title "<label> in this release"); selecting it again or **Close** hides it.
  - A count with **+** means the loaded list was shorter than the total.
  - A label ending in ***** means the count is indirect (see below).
  - A cube showing "—" and a message is **n/a** and cannot be opened.
  - "not filtered by milestone" appears on cubes the milestone filter does not affect.
  - Drill-down columns: work items ID, Name, Phase, Owner (stories also Sprint); defects add Priority and Severity; requirements ID, Name, Phase; runs ID, Name, Status; tests ID, Name, Phase, Test Type.

## How the numbers are computed
All reads use the API prefix `/api/shared_spaces/{shared_space}/workspaces/{workspace}/`.
- **Epics, Features, Stories, Quality Stories**: `work_items` filtered by subtype and `release = the release` (plus the milestone field when a milestone filter is active); count is `total_count`. Epics, features, stories and quality stories ids are also collected for the requirement count. A failed read shows n/a ("Could not load this count. Reload to retry.") instead of 0.
- **Defects**: `work_items` with subtype `defect` and a reference-to-release field discovered at runtime from `metadata/fields` of the defect entity. If several exist, the one whose label contains "detect" (for example "Detected in Release") is preferred, otherwise the first. The cube shows `via “<field label>”`. Fields read: id, name, subtype, phase, owner, priority, severity. If no such field exists, the cube is n/a ("No reference-to-release field found on Defects on this instance"); if the read fails, n/a ("Failed to load defects using field …"). The Dashboard priority and severity charts use these records.
- **Requirements**: tier 1, a direct reference-to-release field on `requirement_document` or `requirement` (count via `requirements`). Tier 2 (indirect, marked *): a reference-to-work-item field, counted against the ids of the release's epics, features, stories and quality stories. If there are more than 100 such backlog items, the indirect count is n/a ("Indirect count unavailable: more than 100 backlog items…") rather than a partial number. The milestone filter applies only to the indirect path (via the filtered ids).
- **Test Runs**: `runs` linked to the release through a reference-to-release field discovered on `run_manual`, `run_suite` or `run`. Fields: id, name, subtype, status, test. n/a when no such field exists ("No release field found on Run entities") or the read fails.
- **Manual / Automated / Gherkin Tests, Test Suites**: tests have no direct release link. They are the distinct tests (`run.test`) referenced by the release's runs, fetched in chunks of 50 ids and bucketed by subtype (`test_manual`, `test_automated`, `gherkin_test`, `test_suite`; unknown subtypes are skipped). Marked * with the explanation "distinct set of tests executed by this release's test runs". n/a when runs cannot be read.
- **Milestones**: the milestone date field is discovered as the first date or date-time field of `milestone` other than creation time, last modified and lock stamp. Milestones are read directly by a reference-to-release field when one exists; otherwise all milestones (up to 200) are fetched and those dated inside the release window are kept.
- **Sprints**: `sprints` with `release = the release` (up to 200).
- Test runs and tests are never filtered by milestone.

## Type
Sidebar plugin (`side_panel`) named `release_overview_panel` in the Releases module, in the list and details views, for entity type `release`, single entity only. No events.

## Install
1. Download [`dist/release_overview_panel-1.0.1.zip`](dist/release_overview_panel-1.0.1.zip) (a `.sha256` file is alongside it), or install it from the **Download** tab of the [Extensibility Hub](../extensibility-hub).
2. A space admin uploads the ZIP in **Settings** > **Management** > **External action editor**, with the upload purpose **Upload New Action** (imported at shared-space level).
3. Activate the plugin in the workspace, then turn it on in **Manage sidebar tabs**.

## Configuration
There are no settings in the panel. Core SDP launches `index.html` with these URL parameters: `shared_space`, `workspace`, `entity_ids`, `entity_type`, `octane_url`, `xsrf_token`.
- `shared_space` and `workspace` must be numeric (non-digits are removed); otherwise the panel shows "Missing or invalid shared_space / workspace in the launch URL — open this panel from Core SDP." and makes no API calls.
- `octane_url` is honored only if it has the same origin as the page; otherwise the page origin is used.
- `entity_ids` is a comma-separated list of release ids; only exactly one id loads a release directly.
- `xsrf_token` is read once, kept in memory (cookie `OCTANE_XSRF_TOKEN` is the fallback) and removed from the address bar. It is sent as the `XSRF-HEADER` request header.

**Permissions and privacy:** the plugin only reads data (GET), with the signed-in user's permissions and the current session. Data that the user cannot read appears as n/a or missing. It has no storage, no analytics and no calls to other hosts; the page sets `no-referrer`.

**Security:** values from Core SDP are HTML-escaped before display; links use `noopener noreferrer`. A request guard blocks any API call outside the selected workspace and disallows redirects, and shows a warning banner for failed requests (401, 403, 5xx) or incomplete related data.

**Accessibility:** tabs use tab/tabpanel roles with Left/Right arrow navigation; bars, donut segments, legend entries, cubes and milestone markers are keyboard-operable buttons (Enter or Space) with labels such as "High: 3"; the version dialog and error banner use dialog and alert roles; the donut has an overall text label. Colors are a fixed palette; color contrast not verified.

**Performance:** data loads when a release is opened, with a loading spinner ("Loading release overview...", "Counting linked items..."). There is no refresh button or auto-refresh: reload the panel (or reselect the release) to refresh. Failed requests with HTTP 429 or 5xx are retried up to 3 times with back-off for the main reads. List requests ask for 200 records; the request guard fetches the remaining pages (up to a safety limit) so totals are complete where possible, and stops with a visible error if pagination fails or data changes meanwhile.

## Known limits
- Counts that cannot be read show n/a; a failed read is never shown as 0.
- Indirect requirement counts are unavailable for more than 100 backlog items.
- Field names for defect, run, milestone and requirement linkage are discovered per instance; if the instance has none, the related cube or chart is n/a or empty.
- Charts are built from loaded records: where a "first 200" note appears, charts and drill-downs reflect only the loaded items. Whether that situation still occurs given automatic paging is not verified.
- Test Runs by Result, runs and tests ignore the milestone filter. The Dashboard reflects a milestone filter chosen on the Overview tab when you return to the Dashboard.
- Release picker lists at most 200 releases.
- Smoke-tested only; not tested with a lower-privileged role.

## Troubleshooting
- **"Missing or invalid shared_space / workspace"**: open the panel from Core SDP (not by a hand-typed URL).
- **"Failed to load release: HTTP 4xx/5xx"**: check access to the release, then reload.
- **Cube shows "—"**: read the message under it; it names the missing field or failed request.
- **Yellow warning banner**: a request failed or data was incomplete; reload before relying on totals.
- **Defect counts differ from your expectation**: check the field named in `via “…”` on the Defects cube.
- **Milestone filtering not available**: no milestone reference field exists on backlog items on this instance.
- **Charts show "No defects/test runs found"**: no items are linked to the release through the discovered field.

## FAQ
- *Can it change data?* No; it only reads.
- *Why are tests counted via runs?* Tests have no release field; they are the tests executed by the release's runs.
- *Does it support several releases at once?* No, one release at a time.

## Support
This content is provided as-is with community support, and is not covered by OpenText support agreements. Review, test and security-validate before production.

By downloading this content you agree to Marketplace Terms of Service and to Opentext EULA and/or Cloud General Terms and Conditions, as applicable (https://www.opentext.com/agreements).

NOTICE:

1) By downloading this content you agree to Marketplace Terms of Service and to Opentext EULA and/or Cloud General Terms and Conditions, as applicable. ([https://www.opentext.com/agreements](https://www.opentext.com/agreements))

2) This plugin is provided solely as a pre-release software.
