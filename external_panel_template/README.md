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
| `src/` | The template source files |
| `dist/` | `external_panel_template.zip` (the bundle) |

There is no action definition (JSON) for the template. Start from the JSON of another example, such as [external_panel_wsjf](../external_panel_wsjf/dist/external_panel_wsjf.json), and change `name`, `title`, `entity_type`, `modules`, and `url`.

## Using it
1. Copy `src/` and add your logic to `index.js` and `index.css`.
2. Create a zip with a top-level folder that matches the folder name used in your JSON `url` (`{bundle_url}/<folder>/index.html`).
3. In the product, go to **Settings** > **Management** > **External action editor**, upload the bundle, and add your JSON definition.

See [Sidebar plugins](https://admhelp.microfocus.com/valueedge/en/latest/Online/Content/AdminGuide/external-actions-sidebars.htm) in the help center for the full reference.

## Result after deployment
The template has no JSON of its own. The screenshots use a sidebar plugin named **Panel Template** that loads the template for features in the Backlog and Team backlog. Because `index.js` and `index.css` are empty, the panel is blank.

### 1. Manage sidebar tabs
Turn on the new tab.

<img src="images/01-manage-sidebar-tabs.png" width="760" alt="Manage sidebar tabs">

### 2. Empty panel in the Backlog

<img src="images/02-empty-panel-backlog.png" width="760" alt="Empty panel in the Backlog">

### 3. Empty panel in the Team backlog

<img src="images/03-empty-panel-team-backlog.png" width="760" alt="Empty panel in the Team backlog">
