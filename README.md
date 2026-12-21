<img src="https://upload.wikimedia.org/wikipedia/commons/4/46/OpenText_logo_%282025%29.svg" alt="OpenText logo" width="250">

*Formerly Micro Focus*

# External Actions Examples
This repository contains examples of various ways to use the external actions capability to create custom UI in OpenText Core Software Delivery Platform (SaaS) and OpenText Software Delivery Management (on-premises), referred to here as "the product".

> **NOTICE:**
> 1) By downloading this content you agree to Marketplace Terms of Service and to EULA or Customer Terms for SaaS, as applicable.
> 2) This plugin is provided solely as a code sample. Customers may choose to use, extend or custom it according to their needs

## Start here: install the Extensibility Hub first

<img src="extensibility-hub/images/03-download-tab.png" width="760" alt="Extensibility Hub, Download tab: examples from this repository">

The [Extensibility Hub](extensibility-hub) gives you access to all the examples in this repository directly from Core SDP. It also lets space administrators manage already installed extensions.

- **Manage**: edit, download, replace and delete installed extensions.
- **Download**: browse and install examples from this repository.

1. Download [extensibility-hub.zip](extensibility-hub/dist/extensibility-hub.zip).
2. As a space admin, go to **Settings** > **Management** > **External action editor**. Click **Upload Bundle** and select **Upload New Action** to upload the ZIP.
3. Activate the Hub in the workspace.
4. Open the **Extensibility Hub** button and choose the Download tab to install examples.

See the [Extensibility Hub README](extensibility-hub/README.md) for details.

## Examples

Start with the [Extensibility Hub](extensibility-hub). It gives access to all the other examples and lets you download and install everything in this repository directly from Core SDP.

| Example | Type | Description |
|---|---|---|
| [extensibility-hub](extensibility-hub) | External Action button | Gives access to all the examples in this repository and lets you download and install them directly from Core SDP. Manage installed extensions (edit, download, replace, delete) or install new ones. Start here. |
| [external-details](external-details) | Sidebar plugin | Showcases the plugin URL parameters and events. Use it as a reference for a new plugin. |
| [external_panel_template](external_panel_template) | Sidebar plugin | An empty plugin skeleton to start from. |
| [external_panel_wsjf](external_panel_wsjf) | Sidebar plugin | Shows a feature's WSJF data and updates a field through the REST API. |
| [feature_work_items](feature_work_items) | Sidebar plugin | Lists the work items that belong to the selected feature. |
| [external_action_widget](external_action_widget) | Scripted widget | A dashboard widget that analyzes the backlog by priority, with a drill-down to the entity list. |
| [release-overview](release-overview) | Sidebar plugin | Charts a release's defects by priority and severity, plus its test results. |
| [defect_age_panel](defect_age_panel) | Sidebar plugin | Defect SLA & Age Tracker: shows how old each defect is and flags every SLA breach. |
| [release-scope-timeline](release-scope-timeline) | External Action button | Sprints, milestones and scope counts in one panel. |
| [entity-workflow-plugin](entity-workflow-plugin) | Sidebar plugin | Entity Workflow Plugin for Core SDP: shows an entity's workflow with its current phase highlighted. |

Each example has its own README with details on what it demonstrates, where it appears in the product, and how to deploy and rebuild it.

## Structure of an example

| Folder | Content |
|---|---|
| `src/` | Source files |
| `dist/` | The deployable bundle (`.zip`) and, in some examples, the action definition (`.json`). Newer examples include the action definition inside the ZIP. |
| `images/` | Screenshots used by the example's README |

## Deploy an example

The easiest way is the [Extensibility Hub](extensibility-hub): a space admin downloads its ZIP from `extensibility-hub/dist/`, uploads it with the upload purpose **Upload New Action**, activates it in the workspace, and then installs the other examples from its **Download** tab. To deploy an example by hand, follow these steps.

**Manual deployment**

1. In the product, go to **Settings** > **Management** > **External action editor**.
2. Click **Upload Bundle** and choose **Upload New Action** for new examples, Custom Preview, Pipeline Preview, Panel Template, or the scripted widget. These ZIPs include their own action configuration.
3. Select the example's ZIP and save. Install Custom Preview and Pipeline Preview separately using their respective ZIPs.
4. For WSJF and Work Items, upload the bundle and add its JSON definition in the editor as described in the example's README.

## Documentation
- [Sidebar plugins](https://admhelp.microfocus.com/valueedge/en/latest/Online/Content/AdminGuide/external-actions-sidebars.htm)
- [Scripted widgets](https://admhelp.microfocus.com/valueedge/en/latest/Online/Content/AdminGuide/external-actions-widgets.htm)
