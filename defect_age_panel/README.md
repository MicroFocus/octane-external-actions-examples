# defect_age_panel

Defect SLA & Age Tracker is a sidebar plugin for Core SDP. It shows how old each defect is and flags every SLA breach.

<img src="images/01-defect-sla-tracker.jpg" width="760" alt="Defect SLA & Age Tracker sidebar">
<img src="images/02-defect-sla-panel-live.png" width="300" alt="Defect SLA & Age Tracker panel showing a breached defect">

## What it shows
- The age in days of each selected defect, based on its creation time.
- An SLA status per defect, based on its severity: 30 days for critical, high or urgent; 90 days for medium; 180 days for low (and for any other severity).
- A flag on every SLA breach (red when the SLA is exceeded, yellow when 7 days or fewer remain, green otherwise).
- Sorting and filtering by ID, name and severity. A title bar shows the version (1.0.4) and a Refresh button reloads the data.

## Type
Sidebar plugin (`side_panel`, multiple entities allowed) for defects, in the Defects, Quality, Backlog and Team backlog modules.

## Install
1. Download [`dist/defect_age_panel-1.0.4.zip`](dist/defect_age_panel-1.0.4.zip), or install it from the **Download** tab of the [Extensibility Hub](../extensibility-hub).
2. A space admin uploads the ZIP in **Settings** > **Management** > **External action editor**, with the upload purpose **Upload New Action** (imported at shared-space level).
3. Activate the plugin in the workspace, then turn it on in **Manage sidebar tabs**.

## Configuration
None in the UI. The SLA limits are constants in `src/plugin.js` (`getSlaInfo`); edit them there and rebuild the ZIP (zip the files of `src/` at the root of the archive).

## Known limits
- The SLA limits are fixed and depend on matching words in the severity name (critical, high, urgent, medium, low).
- The plugin reads the defects through the REST API using the IDs of the selected entities.

## Support
This content is provided as-is with community support, and is not covered by OpenText support agreements. Review, test and security-validate before production.

By downloading this content you agree to Marketplace Terms of Service and to Opentext EULA and/or Cloud General Terms and Conditions, as applicable (https://www.opentext.com/agreements).

NOTICE:

1) By downloading this content you agree to Marketplace Terms of Service and to Opentext EULA and/or Cloud General Terms and Conditions, as applicable. ([https://www.opentext.com/agreements](https://www.opentext.com/agreements))

2) This plugin is provided solely as a pre-release software.
