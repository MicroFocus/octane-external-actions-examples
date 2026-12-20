# release-scope-timeline

Release timeline (Scope Timeline) is a Core SDP External Action that puts a release's sprints, milestones and scope counts in one panel. Pick a cutoff milestone and a late window: it flags the items that joined the release after the cutoff and shows how the scope grew over time.

<img src="images/01-scope-timeline.jpg" width="760" alt="Scope Timeline dialog: scope counts, chart with sprints and milestones, and the late additions table">
<img src="images/02-tests-quality-strip.jpg" width="760" alt="Scope Timeline with the tests strip switched on">

## What it shows
- Scope counts: items in scope now, added after the cutoff, added in the late window, high or urgent late additions, and scope growth.
- A chart of the items assigned to the release over time, with the release start and end, the cutoff milestone, other milestones and the sprints. Removed items and the tests created for release items can be switched on.
- Tabs that list the late additions, all items, removed items and tests. The list can be exported to CSV.
- A title bar with the version and an Open in new tab button.

## Type
External Action button (large dialog) on a release, in the list and details views. One release at a time.

## Install
1. Download [`dist/release-scope-timeline-1.0.3.zip`](dist/release-scope-timeline-1.0.3.zip), or install it from the **Download** tab of the [Extensibility Hub](../extensibility-hub).
2. A space admin uploads the ZIP in **Settings** > **Management** > **External action editor**, with the upload purpose **Upload New Action** (imported at shared-space level).
3. Activate the action in the workspace. Open a release and choose **Scope Timeline** from the **More** menu.

## Configuration
None to install. In the dialog you choose the release, the cutoff milestone, the late window (7, 14 or 21 days), the timeline range, and whether to show sprints, removed items, tests and item types. The action never writes data in Core SDP: it only sends read requests. The only file it writes is the CSV you choose to export.

## Known limits
- Not verified: epic items, roles other than administrator, dark theme.
- Assignment dates come from the release field history.
- Needs a modern browser and read access to the release and its items.

## Support
This content is provided as-is with community support, and is not covered by OpenText support agreements. Review, test and security-validate before production.

By downloading this content you agree to Marketplace Terms of Service and to Opentext EULA and/or Cloud General Terms and Conditions, as applicable (https://www.opentext.com/agreements).

NOTICE:

1) By downloading this content you agree to Marketplace Terms of Service and to Opentext EULA and/or Cloud General Terms and Conditions, as applicable. ([https://www.opentext.com/agreements](https://www.opentext.com/agreements))

2) This plugin is provided solely as a pre-release software.
