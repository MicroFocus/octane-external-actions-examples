# external_panel_wsjf

A sidebar plugin that shows a feature's WSJF data and lets the user update a field through the product REST API.

> **NOTICE:**
> 1) By downloading this content you agree to Marketplace Terms of Service and to EULA or Customer Terms for SaaS, as applicable.
> 2) This plugin is provided solely as a code sample. Customers may choose to use, extend or custom it according to their needs

## What it demonstrates
- Reading a feature's `name`, `wsjf_cod`, `rroe`, and `job_size` fields with the REST API.
- Updating a field (`job_size`) with a `PUT` request, including the `XSRF-HEADER` taken from the `XSRF_COOKIE` cookie.
- Refreshing the updated feature in the grid with the `octane_refresh_entity` event.
- Reacting to selection changes through `onhashchange`.

## Where it appears
A **WSJF** tab in the sidebar of the **Backlog** and **Team backlog** grids, for a single selected feature (`single_entity: true`).

## Structure
| Folder | Content |
| `src/` | Plugin source: `index.html`, `index.js`, `index.css` |
| `dist/` | `external_panel_wsjf.zip` (the bundle) and `external_panel_wsjf.json` (the action definition) |

## Deploy
1. In the product, go to **Settings** > **Management** > **External action editor**.
2. Click **Upload Bundle** and upload `dist/external_panel_wsjf.zip`.
3. Add the contents of `dist/external_panel_wsjf.json` as the action definition.
4. Save, then select a feature in the Backlog grid and open the **WSJF** tab.

## Using the plugin after deployment
After you deploy the bundle, use the plugin in the product as follows.

A new sidebar tab is off by default. Turn it on in **Manage sidebar tabs** (the sliders icon next to the sidebar tabs). The grid in the screenshots has the **WSJF job size** column added so the update is visible.

### 1. Manage sidebar tabs
Turn on **WSJF**.

<img src="images/01-manage-sidebar-tabs.png" width="760" alt="Manage sidebar tabs">

### 2. WSJF tab
The selected feature's name, WSJF COD, and job size.

<img src="images/02-wsjf-panel-single-feature.png" width="760" alt="WSJF tab">

### 3. Edit the job size
Change the value and click **Update**.

<img src="images/03-edit-job-size.png" width="760" alt="Edit the job size">

### 4. Grid refreshed
The plugin sends `octane_refresh_entity`, and the grid shows the new value.

<img src="images/04-grid-refreshed.png" width="760" alt="Grid refreshed">

### 5. Team backlog
The same tab in the Team backlog **Features** grid.

<img src="images/05-team-backlog.png" width="760" alt="Team backlog">

## Rebuild the bundle
The JSON `url` is `{bundle_url}/external_panel_wsjf/index.html`, so the zip must contain a top-level `external_panel_wsjf` folder holding the files from `src/`.

```sh
mkdir -p build/external_panel_wsjf && cp src/* build/external_panel_wsjf/
cd build && zip -r ../dist/external_panel_wsjf.zip external_panel_wsjf
```

See [Sidebar plugins](https://admhelp.microfocus.com/valueedge/en/latest/Online/Content/AdminGuide/external-actions-sidebars.htm) in the help center for the full reference.
