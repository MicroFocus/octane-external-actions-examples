# release-scope-timeline

Scope Timeline (version 1.0.3) is a read-only Core SDP External Action that puts a release's scope counts, a weekly chart of when work items were assigned to the release, its sprints and milestones, and a late additions table into one large dialog. You choose a cutoff milestone and a late window (7, 14 or 21 days). The action flags the epics, features, stories and defects that joined the release after the cutoff or inside the late window, can show items that were moved out of the release, and can add a quality strip with the tests that cover the release items. Assignment dates are read from the Release-field change history of each item.

<img src="images/01-scope-timeline.jpg" width="760" alt="Scope Timeline dialog: scope counts, chart with sprints and milestones, and the late additions table">
<img src="images/02-tests-quality-strip.jpg" width="760" alt="Scope Timeline with the tests strip switched on">
<img src="images/03-scope-timeline-live.png" width="760" alt="Scope Timeline running on a live release">

## What it shows

### Toolbar
| Control | What it does |
|---|---|
| **Release** | Drop-down with every release in the workspace (name, start and end date), newest start date first. Preselected from the release the action was started on. Changing it loads that release. |
| **Cutoff milestone** | The milestones of the selected release, plus **Release end**. The default is the cutoff you used last for this release in this browser session; otherwise the first milestone whose name contains "test" (case-insensitive); otherwise the first milestone; if the release has no milestones, **Release end**. |
| **Late window before cutoff** | 7, 14 or 21 days (default 14). |
| **Timeline** | **Release start → end** (default) or **Full timeline**, which stretches the chart from the earliest to the latest assignment date if those fall outside the release dates. |
| **Show sprints** | On by default. Shows sprint bands and the sprint lane under the chart and the **Sprint** column in the tables. |
| **Show removed** | On by default. Loads and shows items that were moved out of the release. |
| **Show tests** | Off by default. Loads the covering tests and shows the quality strip, the test chart and the **Tests** tab. |
| **Item types** | Toggle buttons for Epic, Feature, Story and Defect (all on by default). They filter every number, the chart and the tables. |
| **Reload** | Reloads the releases and the selected release from Core SDP. A "Loaded HH:MM" stamp shows when the data was last loaded. |

### Banner
A message above the counts summarises the cutoff:
- Items joined after the cutoff: how many, split into defects, features/epics and stories, how many have high or urgent priority, and (when tests are shown) how many have no covering test. If removed items are shown, it adds how many were removed after the cutoff.
- Nothing joined after a cutoff that is already past: a confirmation.
- The cutoff is still in the future: how many items joined in the late window so far.

### Scope counts
Five tiles, all based on the selected item types:
- **In scope now**: the work items (epic, feature, story, defect) currently assigned to the release. The sub-line shows the scope at release start.
- **Added after cutoff**: items whose assignment date is on or after the cutoff date.
- **Added in late window**: items assigned from (cutoff − window) up to, but not including, the cutoff.
- **High / urgent late**: of all late additions (late window plus after cutoff), those with priority Urgent, Very high, High or Critical (matched case-insensitively by name).
- **Scope growth**: (in scope now − scope at release start) ÷ scope at release start, rounded to a whole percent. Shows "–" if the scope at release start is zero. When removed items are shown, the sub-line reads "+added · −removed since start".

Scope at a given time is the number of current items assigned before that time. When removed items are shown, items that were assigned before that time and removed afterwards are added back.

### Chart: items assigned to the release over time
- One stacked bar per week (Monday start), coloured by type (Epic, Feature, Story, Defect). If the range is longer than 30 weeks, each bar covers several weeks; a note says so. The left axis scales to the busiest bar.
- A line shows the total items in scope (right axis), computed as above up to today.
- Vertical markers show the release start, every milestone, the release end and today; the cutoff marker and label are highlighted. A shaded late zone starts at (cutoff − window).
- Bars in the late zone and bars in the future are styled differently.
- Sprint bands behind the bars and a sprint lane below: each sprint shows its name and the number of items assigned during it. Without sprints a note says "No sprints are defined for this release."
- With **Show removed** a second strip, "Removed from the release", shows removals per week by type (or "none in this view").
- With **Show tests** a third strip, "Tests created (covering release items)", shows tests created per week.
- Notes under the chart tell you when items were assigned before the chart start (still counted in the line), or after the release end (counted in the last bar).

### Interactions
- Click a bar to list the items assigned that week; click a single colour segment to list only that type. Click again to clear.
- Click a sprint to list the items assigned during it. Click a removed bar or a test bar to list those entries.
- The selection opens a **Selected period** tab with a filter strip and a **Clear selection** button.
- Hovering any bar, sprint or the late zone shows a tooltip with the same text that is used as its accessible name (counts per type and a hint to click).
- Item and test IDs are links that open the entity in Core SDP in a new tab.

### Tables (tabs)
- **Late additions (n)**: items assigned on or after the start of the late window.
- **All items (n)**.
- **Removed (n)**: only when removed items are shown and loaded.
- **Tests (n)**: only when tests are shown and loaded.
- **Selected period (n)**: only while a chart selection is active.

Item tables list ID, Type, Name, Assigned on, Vs. cutoff (days before/after, or "same day"), Assigned by, Moved from, Sprint (if sprints are on), Tests (if tests are on), Phase, Priority and Risk. Risk is **After cutoff**, **Late window** or **Planned**. A "≈" before the date marks an item with no Release change in history (the creation date is used). "Moved from" shows the previous release name, "Created in release", or "No release". Tables are sorted newest first and show at most 500 rows; the CSV export contains all rows of the current view.

The Removed table shows Removed on, Vs. cutoff, Removed by, Moved to (and the current release if different), In release since, Phase, Priority and When. The Tests table shows ID, Type, Name, Created on, Vs. cutoff, Created by, up to three covered release items ("+n more") and When.

### Quality strip (Show tests)
Four tiles, dated by test creation:
- **Tests covering scope**: number of tests linked to the release items, with the three most common test types (Manual, Gherkin, Automated, Suite, Scenario, Codeless, Model-based).
- **Tests created after cutoff**, with the number created in the late window.
- **Items without tests**: features, stories and defects with no covering test, with the covered percentage. Epics are not counted.
- **Late additions without tests**: the same count restricted to late additions.

Tests are matched through their covered content (Backlog coverage). A test that covers only items of a type you switched off is hidden.

### CSV export
**Export CSV** exports the table you are looking at: items (including the Selected period and Late additions tabs), removed items, or tests. The file is named `scope-timeline_<release>_<tab>.csv`, is UTF-8 with a byte order mark, and cells starting with `=`, `+`, `-`, `@`, tab or carriage return are prefixed with an apostrophe to prevent spreadsheet formula injection. The item export adds a "Date source" column (history or creation date).

### Title bar
The dialog title shows "Scope Timeline". An **Open in new tab** button (only when embedded in the dialog) reopens the page with the same parameters but without the session token, and a **Version** button shows item name, version, build number and build date (from `version.json`).

### Keyboard and accessibility
Controls are native buttons, selects and checkboxes. Toggle buttons expose `aria-pressed`; the tab strip uses tab roles with Left/Right/Home/End arrow navigation; the loaded stamp is an `aria-live` region; the version popover closes with Escape; bars and sprints have accessible names. A full accessibility audit is not verified.

## How the dates are determined
For each item the action reads its history logs and looks at changes of the `release` field. The assignment date is the time of the last change that set the field to the selected release (or item creation with the release). If none is found, the item's creation time is used and the item is marked "≈". The header note reads "Assignment dates from Release-field history: x of y items." Removed items are work items (epic, feature, story, defect) that are no longer in the release, were modified since 30 days before the earliest assignment/release start, and whose history shows the last move away from this release.

## Type
External Action button (large dialog) on a release (`entity_type` release), shown in the list and details views, one release at a time (`single_entity`). No events.

## Install
1. Download [`dist/release-scope-timeline-1.0.3.zip`](dist/release-scope-timeline-1.0.3.zip) (SHA-256 in `dist/release-scope-timeline-1.0.3.zip.sha256`), or install it from the **Download** tab of the [Extensibility Hub](../extensibility-hub).
2. A space admin uploads the ZIP in **Settings** > **Management** > **External action editor**, with the upload purpose **Upload New Action** (imported at shared-space level).
3. Activate the action in the workspace.
4. Open **Releases**, in the list or the details view, and use the **Scope Timeline** External Action button (the exact menu location is not verified in the source).

## Configuration
Nothing to configure at install time. The action definition passes these URL parameters to `index.html`: `shared_space`, `workspace`, `entity_ids`, `entity_type`, `octane_url`, `xsrf_token` and `context_release`.
- `shared_space` and `workspace` must be numeric; without them the dialog shows "Missing workspace context".
- The initial release is the first value of `entity_ids`, then `context_release`, then the release remembered in this browser session. With none of them the dialog asks you to select a release.
- `octane_url` is used for item links only when it has the same origin as the page; otherwise the page origin is used.
- `xsrf_token` is kept in memory and removed from the address bar; if absent, the XSRF cookie of the browser is used.
- Your choices (release, cutoff per release, window, timeline range, sprints, removed and tests switches) are stored in the browser's session storage for the session. Item type filters are not stored.

### Data read (API paths)
All requests are GET, under `/api/shared_spaces/{shared_space}/workspaces/{workspace}`:
- `/releases`, `/releases/{id}`
- `/sprints` and `/milestones` filtered by the release
- `/work_items` (epic, feature, story, defect in the release; candidates for removed items)
- `/history_logs` (Release-field changes, batched 25 items per request, with a per-item fallback)
- `/tests` filtered by covered content (only when **Show tests** is on)

### Permissions
The user needs read access to releases, sprints, milestones, work items, history logs and (for the quality strip) tests. The action never writes data in Core SDP. Other roles than administrator: not verified.

## Performance and limits
- Pagination caps: 1,000 releases, 600 sprints, 300 milestones, 10,000 work items; history is capped per request set. When a cap is hit the header note says "Some data was truncated (very large release)", and the removed and test views show "truncated" notes.
- Requests run four at a time; failed requests with HTTP 429 or 5xx are retried up to three times with back-off.
- Tables render at most 500 rows (the CSV has all).
- The chart groups weeks so that it never has more than 30 bars.

## Security and privacy
Read-only; no data is sent to third parties. All text from Core SDP is escaped and sanitised before display. The session token is not left in the address bar and is not passed to the new tab. The page sets `no-referrer`. The only file written is the CSV you export.

## Error and empty states
- Missing workspace context, 401 (session expired), 403 (no permission), or other HTTP errors appear in a banner ("Could not load releases/the release", "Could not reload").
- "Select a release to see when its items were assigned." when no release is chosen.
- Empty tables: "No items joined in the late window.", "No items of the selected types in this release.", "No items … were removed …", "No tests cover the selected release items".
- Removed or test loading failures are shown in the chart/quality strip without blocking the rest.

## Known limits
- Only epics, features, stories and defects are counted; other work item types are not verified.
- Assignment dates come from the release field history; items without it use the creation date (≈).
- The chart is weekly (or multi-week); there is no zoom or scrolling control.
- Removed items only cover items modified in the search window; items moved out long ago may be missing.
- Dark theme and roles other than administrator: not verified.
- Needs a modern browser.

## Troubleshooting
- **"Missing workspace context"**: start the action from a release in Core SDP, not from a copied link without parameters.
- **"Your session has expired"**: close the dialog, refresh Core SDP, retry.
- **403**: ask for read access to the listed data.
- **Many "≈" dates**: history is not available for those items; dates are approximate.
- **"Some data was truncated"**: the release is very large; use the CSV and narrow by item type.
- **No cutoff options other than Release end**: the release has no milestones.
- **Removed or test strips never finish**: use **Reload**, or switch the toggle off and on.

## FAQ
- **Does it change anything?** No, it only reads.
- **Why does "Added in late window" not equal the Late additions tab?** The tab includes the items added after the cutoff as well.
- **Are my toggles saved?** Per browser session only.

## Support
This content is provided as-is with community support, and is not covered by OpenText support agreements. Review, test and security-validate before production.

By downloading this content you agree to Marketplace Terms of Service and to Opentext EULA and/or Cloud General Terms and Conditions, as applicable (https://www.opentext.com/agreements).

NOTICE:

1) By downloading this content you agree to Marketplace Terms of Service and to Opentext EULA and/or Cloud General Terms and Conditions, as applicable. ([https://www.opentext.com/agreements](https://www.opentext.com/agreements))

2) This plugin is provided solely as a pre-release software.
