# external_action_widget

A scripted widget for the product dashboard. It shows a backlog analysis of work items grouped by priority, with a drill-down to the entity list.

> **NOTICE:**
> 1) By downloading this content you agree to Marketplace Terms of Service and to EULA or Customer Terms for SaaS, as applicable.
> 2) This plugin is provided solely as a code sample. Customers may choose to use, extend or custom it according to their needs

## What it demonstrates
- A widget display page and a configuration page (**Data** tab) that read and save the widget configuration with `octane_read_widget_configuration` and `octane_update_widget_configuration`.
- Advanced filtering: `octane_show_filter_dialog` and `octane_convert_filter_to_query`.
- Using the product's colors in the visualization: `octane_get_entity_color`.
- Drill-down: `octane_display_entity_list` opens a dialog with the matching entities.

## Where it appears
In the dashboard widget gallery, under **My Organization**, as **External widget action**.

## Structure
| Folder | Content |
| `src/` | Widget source: `index.html`, `index.js`, `index.css`, and `configuration_pages/data_page/` |
| `dist/` | `external_action_widget.zip` (the bundle) and `external_action_widget.json` (the action definition) |

The same JSON is included in the zip as `action-configuration.json`.

## Deploy
1. In the product, go to **Settings** > **Management** > **External action editor**.
2. Click **Upload Bundle**, choose **Upload New Action**, and select `dist/external_action_widget.zip`.
3. Click **Save**.
4. Add the widget to a dashboard from the widget gallery and click **Configure**.

## Using the widget after deployment
After you deploy the bundle, use the widget in the product as follows.

### 1. Widget gallery
The widget is listed under **My Organization**.

<img src="images/01-widget-gallery.png" width="760" alt="Widget gallery">

### 2. On the dashboard
The number of user stories, grouped by priority, with a **Show Entity List** button for each priority.

<img src="images/02-widget-on-dashboard.png" width="760" alt="Widget on the dashboard">

### 3. Configuration, Data tab
The configuration page that is implemented in `src/configuration_pages/data_page`.

<img src="images/03-configuration-data-tab.png" width="760" alt="Configuration Data tab">

### 4. Advanced filter
**Configure Filter** opens the product's advanced filter dialog.

<img src="images/04-advanced-filter.png" width="760" alt="Advanced filter">

### 5. Drill-down
**Show Entity List** opens a dialog with the matching entities.

<img src="images/05-drilldown-entity-list.png" width="760" alt="Drill-down entity list">

## Rebuild the bundle
The JSON URLs start with `{bundle_url}/external_action_widget/`. The original zip has a single top-level `external_action_widget` folder that holds the `src/` files plus `action-configuration.json` (the same content as `dist/external_action_widget.json`):

```sh
mkdir -p build/external_action_widget && cp -R src/* build/external_action_widget/
cp dist/external_action_widget.json build/external_action_widget/action-configuration.json
cd build && zip -r ../dist/external_action_widget.zip external_action_widget
```

See [Scripted widgets](https://admhelp.microfocus.com/valueedge/en/latest/Online/Content/AdminGuide/external-actions-widgets.htm) in the help center for the full reference.
