# feature_work_items

A sidebar plugin that lists the work items (defects, user stories, quality stories) belonging to the selected feature. Clicking an item's ID opens it in the product.

> **NOTICE:**
> 1) By downloading this content you agree to Marketplace Terms of Service and to EULA or Customer Terms for SaaS, as applicable.
> 2) This plugin is provided solely as a code sample. Customers may choose to use, extend or custom it according to their needs

## What it demonstrates
- Reading the current selection from the `entity_ids` URL hash parameter and reacting to selection changes (`onhashchange`) without reloading the plugin.
- Querying the product REST API for the children of the selected features.
- Matching the product's look and feel with the built-in styles.
- Navigating to an entity with the `octane_display_entity` event.

## Where it appears
A **Work Items** tab in the sidebar of the **Backlog** and **Team backlog** grids, for features.

## Structure
| Folder | Content |
| `src/` | Plugin source: `work_items.html`, `work_items.js`, `work_items.css` |
| `dist/` | `feature_work_items.zip` (the bundle) and `feature_work_items.json` (the action definition) |

## Deploy
1. In the product, go to **Settings** > **Management** > **External action editor**.
2. Click **Upload Bundle** and upload `dist/feature_work_items.zip`.
3. Add the contents of `dist/feature_work_items.json` as the action definition.
4. Save, then open a feature in the Backlog grid and select the **Work Items** tab.

## Using the plugin after deployment
After you deploy the bundle, use the plugin in the product as follows.

A new sidebar tab is off by default. Turn it on in **Manage sidebar tabs** (the sliders icon next to the sidebar tabs).

### 1. Manage sidebar tabs
Turn on **Work Items**.

<img src="images/01-manage-sidebar-tabs.png" width="760" alt="Manage sidebar tabs">

### 2. One feature selected
The tab lists the work items of the selected feature.

<img src="images/02-backlog-single-feature.png" width="760" alt="One feature selected">

### 3. Several features selected
The tab lists the work items of all the selected features.

<img src="images/03-backlog-multiple-features.png" width="760" alt="Several features selected">

### 4. Team backlog
The same tab in the Team backlog **Features** grid.

<img src="images/04-team-backlog.png" width="760" alt="Team backlog">

### 5. Navigation
Clicking an ID sends `octane_display_entity` and opens that work item.

<img src="images/05-navigate-to-work-item.png" width="760" alt="Navigate to a work item">

## Rebuild the bundle
The JSON `url` is `{bundle_url}/feature_work_items/work_items.html`, so the zip must contain a top-level `feature_work_items` folder holding the files from `src/`.

```sh
mkdir -p build/feature_work_items && cp src/* build/feature_work_items/
cd build && zip -r ../dist/feature_work_items.zip feature_work_items
```

See [Sidebar plugins](https://admhelp.microfocus.com/valueedge/en/latest/Online/Content/AdminGuide/external-actions-sidebars.htm) in the help center for the full reference.
