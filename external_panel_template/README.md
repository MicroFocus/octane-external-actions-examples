# external_panel_template

An empty sidebar plugin skeleton. Use it as a starting point for a new plugin.

> **NOTICE:**
> 1) By downloading this content you agree to Marketplace Terms of Service and to EULA or Customer Terms for SaaS, as applicable.
> 2) This plugin is provided solely as a code sample. Customers may choose to use, extend or custom it according to their needs

## Contents
`src/` contains:
- `index.html`: loads the product stylesheet (`/ui/external-actions/style/alm-octane-style.css`), `index.css`, and `index.js`
- `index.css`: empty
- `index.js`: empty

For a working plugin that exercises all the plugin APIs, see [external-details](../external-details).

## Structure
| Folder | Content |
|---|---|
| `src/` | The template source files |
| `dist/` | [external_panel_template.zip](dist/external_panel_template.zip) (the installable bundle) and `external_panel_template.json` (the action definition) |

The included action definition displays a blank **Panel Template** sidebar for features in the Backlog and Team backlog. Customize `dist/external_panel_template.json` to change its `name`, `title`, `entity_type`, `modules`, and `url`.

## Using it
1. In the product, go to **Settings** > **Management** > **External action editor**.
2. Click **Upload Bundle**, choose **Upload New Action**, and select `dist/external_panel_template.zip`.
3. Save and enable **Panel Template** under **Manage sidebar tabs**.

To develop your own plugin, copy `src/`, add your logic to `index.js` and `index.css`, and customize the action definition.

## Rebuild the bundle

Run from this example's directory. The ZIP contains a root-level `action-configuration.json` and the source files under `external_panel_template/`, matching the manifest URL.

```sh
build_dir=$(mktemp -d)
mkdir "$build_dir/external_panel_template"
cp src/* "$build_dir/external_panel_template/"
cp dist/external_panel_template.json "$build_dir/action-configuration.json"
(cd "$build_dir" && zip -r "$build_dir/external_panel_template.zip" action-configuration.json external_panel_template)
mv "$build_dir/external_panel_template.zip" dist/external_panel_template.zip
rm -r "$build_dir"
```

See [Sidebar plugins](https://admhelp.microfocus.com/valueedge/en/latest/Online/Content/AdminGuide/external-actions-sidebars.htm) in the help center for the full reference.

## Result after deployment
The screenshots show **Panel Template** for features in the Backlog and Team backlog. Because `index.js` and `index.css` are empty, the panel is blank.

### 1. Manage sidebar tabs
Turn on the new tab.

<img src="images/01-manage-sidebar-tabs.png" width="760" alt="Manage sidebar tabs">

### 2. Empty panel in the Backlog

<img src="images/02-empty-panel-backlog.png" width="760" alt="Empty panel in the Backlog">

### 3. Empty panel in the Team backlog

<img src="images/03-empty-panel-team-backlog.png" width="760" alt="Empty panel in the Team backlog">
