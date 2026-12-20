# external-details

A sidebar plugin that showcases the sidebar plugin APIs. Use it as a template for a new plugin project.

> **NOTICE:**
> 1) By downloading this content you agree to Marketplace Terms of Service and to EULA or Customer Terms for SaaS, as applicable.
> 2) This plugin is provided solely as a code sample. Customers may choose to use, extend or custom it according to their needs

## What it demonstrates
- The runtime URL parameters the product passes to a plugin (`shared_space`, `workspace`, `user_login`, `email`, `octane_url`, `entity_ids`, `entity_type`, `query`, and the `context_*` parameters) and how it displays them.
- Sending events from the plugin to the product:
  - `octane_refresh_entity`, `octane_refresh_list`
  - `octane_display_entity`, `octane_select_entity`, `octane_entity_was_added`
  - `octane_read_settings`, `octane_update_settings`
  - `octane_set_dialog_title`, `octane_close_dialog`

## Where it appears
The bundle defines two actions:

| Action | Tab title | Entities | Modules |
|---|---|---|---|
| `general-details-in-panel` | Custom Preview | work items, tests | Backlog, Team backlog |
| `pipeline-details` | Pipeline Preview | pipeline runs | Pipelines |

## Structure
| Folder | Content |
| `src/` | Plugin source: `external-details.html`, `external-details.js` |
| `dist/` | `external-details.zip` (the bundle) and `external-details.json` (the action definitions) |

## Deploy
1. In the product, go to **Settings** > **Management** > **External action editor**.
2. Click **Upload Bundle** and upload `dist/external-details.zip`.
3. Add the contents of `dist/external-details.json` as the action definitions.
4. Save, then select an item in the Backlog grid, or a run in the Pipelines module.

## Using the plugin after deployment
After you deploy the bundle, use the plugin in the product as follows.

A new sidebar tab is off by default. Turn it on in **Manage sidebar tabs** (the sliders icon next to the sidebar tabs).

### 1. Manage sidebar tabs
Turn on **Custom Preview**.

<img src="images/01-manage-sidebar-tabs.png" width="760" alt="Manage sidebar tabs">

### 2. Custom Preview in the Backlog
The URL parameters passed to the plugin, and the buttons that send events.

<img src="images/02-backlog-custom-preview.png" width="760" alt="Custom Preview in the Backlog">

### 3. Select entity
**select entity** sends `octane_select_entity`, and the grid selects feature 2011.

<img src="images/03-select-entity-event.png" width="760" alt="Select entity event">

### 4. Display entity
**display entity** sends `octane_display_entity`, and the product opens work item 2186.

<img src="images/04-display-entity-event.png" width="760" alt="Display entity event">

### 5. Pipeline Preview
The `pipeline-details` action in the **Pipelines** module (Test Runs), with the pipeline context parameters.

<img src="images/05-pipeline-preview.png" width="760" alt="Pipeline Preview">

## Rebuild the bundle
The JSON `url` is `{bundle_url}/external-details/external-details.html`, so the zip must contain a top-level `external-details` folder holding the files from `src/`.

```sh
mkdir -p build/external-details && cp src/* build/external-details/
cd build && zip -r ../dist/external-details.zip external-details
```

See [Sidebar plugins](https://admhelp.microfocus.com/valueedge/en/latest/Online/Content/AdminGuide/external-actions-sidebars.htm) in the help center for the full reference.
