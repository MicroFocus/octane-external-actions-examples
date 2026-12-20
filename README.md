<img src="https://upload.wikimedia.org/wikipedia/commons/4/46/OpenText_logo_%282025%29.svg" alt="OpenText logo" width="250">

*Formerly Micro Focus*

# External Actions Examples
This repository contains examples of various ways to use the external actions capability to create custom UI in OpenText Core Software Delivery Platform (SaaS) and OpenText Software Delivery Management (on-premises), referred to here as "the product".

> **NOTICE:**
> 1) By downloading this content you agree to Marketplace Terms of Service and to EULA or Customer Terms for SaaS, as applicable.
> 2) This plugin is provided solely as a code sample. Customers may choose to use, extend or custom it according to their needs

## Examples

| Example | Type | Description |
|---|---|---|
| [external-details](external-details) | Sidebar plugin | Showcases the plugin URL parameters and events. Use it as a reference for a new plugin. |
| [external_panel_template](external_panel_template) | Sidebar plugin | An empty plugin skeleton to start from. |
| [external_panel_wsjf](external_panel_wsjf) | Sidebar plugin | Shows a feature's WSJF data and updates a field through the REST API. |
| [feature_work_items](feature_work_items) | Sidebar plugin | Lists the work items that belong to the selected feature. |
| [external_action_widget](external_action_widget) | Scripted widget | A dashboard widget that analyzes the backlog by priority, with a drill-down to the entity list. |

Each example has its own README with details on what it demonstrates, where it appears in the product, and how to deploy and rebuild it.

## Structure of an example

| Folder | Content |
|---|---|
| `src/` | Source files |
| `dist/` | The deployable bundles (`.zip`) and action definitions (`.json`) |

## Deploy an example
1. In the product, go to **Settings** > **Management** > **External action editor**.
2. Click **Upload Bundle** and choose **Upload New Action** for Custom Preview, Pipeline Preview, Panel Template, or the scripted widget. These ZIPs include their own action configuration.
3. Select the example's ZIP and save. Install Custom Preview and Pipeline Preview separately using their respective ZIPs.
4. For WSJF and Work Items, upload the bundle and add its JSON definition in the editor as described in the example's README.

## Documentation
- [Sidebar plugins](https://admhelp.microfocus.com/valueedge/en/latest/Online/Content/AdminGuide/external-actions-sidebars.htm)
- [Scripted widgets](https://admhelp.microfocus.com/valueedge/en/latest/Online/Content/AdminGuide/external-actions-widgets.htm)
