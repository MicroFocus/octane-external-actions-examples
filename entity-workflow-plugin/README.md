# entity-workflow-plugin

Entity Workflow Plugin for Core SDP is a sidebar plugin that shows an entity's workflow in the sidebar, with the entity's current phase highlighted. It is also published on the [OpenText Marketplace](https://marketplace.opentext.com/appdelivery/content/entity-workflow-plugin-for-core-sdp).

<img src="images/01-workflow-panel.png" width="300" alt="Workflow panel showing a defect's phases with the current phase highlighted">

## What it does
- Draws the workflow of the selected entity as a diagram of phases, grouped by metaphase.
- Highlights the entity's current phase.
- Can write the entity's phase through the REST API. It handles blocked transitions and required fields (for example, a target release).

## Type
Sidebar plugin (`single_entity: true`).

## Where it appears
A **Workflow** tab in the sidebar, in the list and details views of these entity types: work item, test, requirement document, task, BDD specification, model and unit. It is available in the Backlog, Team backlog, Quality, Defects, Requirements and Model-based testing modules, and in the My work pages.

## Install
1. Download [`dist/entity-workflow-plugin.zip`](dist/entity-workflow-plugin.zip), or install it from the **Download** tab of the [Extensibility Hub](../extensibility-hub).
2. A space admin uploads the ZIP in **Settings** > **Management** > **External action editor**, with the upload purpose **Upload New Action** (imported at shared-space level). The ZIP already contains its action definition (`action-configuration.json`).
3. Activate the plugin in the workspace, then turn on **Workflow** in **Manage sidebar tabs**.

## Configuration
No configuration is needed. The plugin reads `shared_space`, `workspace`, `entity_ids`, `entity_type`, `octane_url` and `xsrf_token` from the URL defined in `src/action-configuration.json`.

## Known limits
- The plugin writes the entity phase, so users need permission to edit that entity.
- The ZIP is a flat bundle (files at the root, no top-level folder), so the action URL is `{bundle_url}/index.html`.

## Source
The files in `src/` are the contents of the ZIP: `action-configuration.json`, `index.html`, `plugin.js`, `style.css` and `version.json`. The version (`1.1.2`) is only in `version.json`; it is not displayed in the UI. To rebuild, zip them at the root of the archive:

```sh
cd src && zip ../dist/entity-workflow-plugin.zip action-configuration.json index.html plugin.js style.css version.json
```

## Support
This content is provided as-is with community support, and is not covered by OpenText support agreements. Review, test and security-validate before production.

By downloading this content you agree to Marketplace Terms of Service and to Opentext EULA and/or Cloud General Terms and Conditions, as applicable (https://www.opentext.com/agreements).

NOTICE:

1) By downloading this content you agree to Marketplace Terms of Service and to Opentext EULA and/or Cloud General Terms and Conditions, as applicable. ([https://www.opentext.com/agreements](https://www.opentext.com/agreements))

2) This plugin is provided solely as a pre-release software.
