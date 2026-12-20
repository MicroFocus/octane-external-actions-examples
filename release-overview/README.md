# release-overview

Release Overview is a read-only sidebar plugin for Core SDP. It charts a release's defects by priority and severity, together with its test results, and lets you drill down into the matching items.

<img src="images/01-release-overview-dashboard.png" width="460" alt="Release Overview: defects by priority, defects by severity and test runs by result">

## What it shows
- A dashboard for the selected release: defects by priority and severity, and test results.
- A timeline of the release.
- Cube drill-downs: select a bar, donut segment, legend item or cube to list the matching items, then close the drill-down to return.
- A title bar with the version and an Open in new tab button.

## Type
Sidebar plugin (`side_panel`) in the Releases module, in the list and details views. One release at a time.

## Install
1. Download [`dist/release_overview_panel-1.0.1.zip`](dist/release_overview_panel-1.0.1.zip), or install it from the **Download** tab of the [Extensibility Hub](../extensibility-hub).
2. A space admin uploads the ZIP in **Settings** > **Management** > **External action editor**, with the upload purpose **Upload New Action** (imported at shared-space level).
3. Activate the plugin in the workspace, then turn it on in **Manage sidebar tabs**.

## Configuration
None. The plugin only reads data, with the permissions of the signed-in user.

## Known limits
- Counts that cannot be read show n/a.
- Indirect requirement counts are unavailable for very large backlogs.
- Smoke-tested only; not tested with a lower-privileged role.

## Support
This content is provided as-is with community support, and is not covered by OpenText support agreements. Review, test and security-validate before production.

By downloading this content you agree to Marketplace Terms of Service and to Opentext EULA and/or Cloud General Terms and Conditions, as applicable (https://www.opentext.com/agreements).

NOTICE:

1) By downloading this content you agree to Marketplace Terms of Service and to Opentext EULA and/or Cloud General Terms and Conditions, as applicable. ([https://www.opentext.com/agreements](https://www.opentext.com/agreements))

2) This plugin is provided solely as a pre-release software.
