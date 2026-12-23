# extensibility-hub

The Extensibility Hub is a Core SDP extension that opens from the **API access** list and brings two tools together in one large dialog: a **Manage** tab to maintain the external actions already installed in a shared space (edit, download, replace, remove, add), and a **Download** tab to browse, review and install the examples published in the public examples repository, without downloading each ZIP by hand. Version 1.53.1.

<img src="images/01-open-from-api-access.png" width="760" alt="Extensibility Hub button in the API access toolbar">

<img src="images/02-manage-tab.png" width="760" alt="Manage tab: installed extensions">

<img src="images/03-download-tab.png" width="760" alt="Download tab: all examples available in this repository">

## What it does

The Hub is a shell with two tabs, **Manage** and **Download**. Each tab runs in its own frame; a tab is loaded the first time you open it. Everything is read and written with the session of the signed-in user.

Shell controls:

- **Tabs** (**Manage**, **Download**): click, or use the keyboard (Left/Right arrows move between tabs, Home/End jump to the first/last tab; only the active tab is in the Tab order).
- **Open in new tab** button: shown only when the Hub runs inside the Core SDP dialog. It opens the same page in a browser tab on the currently active tab (`tab=manager` or `tab=github` is added to the URL). See Security and privacy for a limitation.
- **Version** button (info icon, footer): opens a popover with the item name, version and build date read from the bundle's own `version.json`, plus a **Copy** button (copies `name version (build date)`; the message "Copied" or "Copy failed" is shown). If the file cannot be read it shows "Version unavailable". Escape closes the popover and returns focus to the button. Inside the Core SDP dialog the Hub also adds copies of the **Open in new tab** and **Version** buttons to the dialog title bar (best effort) and shows its name there.
- After the Manage or Download tab changes the registry, the Manage tab is reloaded the next time you switch to it; switching to the Download tab refreshes its installed state (GitHub is not queried again).

### Manage tab

Lists every entry of the shared space's external actions registry. It shows a loading state ("Loading registry…") and a counter ("N entries", or "X of N entries" while filters are active).

**Toolbar**

- **Refresh**: reloads the registry and the workspace list.
- **+ Add new action**: pick a `.zip` bundle to upload as a new action (see workflow below).

**Table columns** (click a header, or press Enter/Space on it, to sort; click again to reverse; the default is Title ascending):

| Column | Content |
| --- | --- |
| Title | Action title (falls back to the name). |
| Name | Action name (key used by the bundle endpoints). |
| Type | `Action (small/medium/large)` when the entry has a `dialog`; `Widget`; `Side Panel`; `Power action` (mode `aviator_chat`); otherwise `New Tab / Admin`. |
| Entity type(s) | Entity types the action appears on. |
| Views | Views the action appears in. |
| Workspace scope | "All workspaces", or **Included:** / **Excluded:** lines with workspace names and ids. |
| Actions | Row buttons, see below. |

**Filters**: a filter row has a text box for Title, Name, Entity type(s), Views and Workspace scope (case-insensitive "contains"), a drop-down for Type (built from the types present), and a **Clear all filters** (×) button.

**Empty states**: "No entries in the registry" (use **Add new action**), and "No entries match the current filters".

**Row buttons**

- **Edit fields** (pencil): opens the edit dialog.
- **Download bundle (.zip)** (down arrow): saves the current bundle as `<name>.zip` after checking it is a zip. Only on entries that have a guid.
- **Replace bundle (.zip)** (up arrow): uploads a new zip over this action's bundle. Only on entries that have a guid.
- **Remove from registry** (×): removes the entry from the registry list.

The protected shared `common` action cannot be edited, replaced or removed here.

**Edit dialog** (fields: Title, Icon, Entity type(s), Dialog, Single entity, Views, Workspaces (include), Exclude workspaces, events, URL; buttons **Save changes** / **Cancel**)

- Name and GUID are read-only. If the entry has a widget or side-panel `mode`, it is shown read-only and is not changed.
- **Title** is required. At least one **Entity type** must be selected (multi-select checklist; types already on the entry that are not in the built-in list stay visible and checked).
- **Icon**: free text with a suggestion list of known icon names. An unknown icon only produces a warning and is saved anyway.
- **Dialog**: `— (New Tab)` (field removed), `small`, `medium` or `large`. **Single entity**: omitted, `true` or `false`.
- **Views**: checkboxes `list`, `details`, `dashboard` (other views already on the entry stay checked).
- **Workspaces (include)** and **Exclude workspaces**: checklists of workspace names. If names cannot be loaded, comma-separated workspace id text boxes are shown instead (ids must be positive whole numbers). With none selected the action is available in all workspaces. You cannot set both an include and an exclude list.
- **events** checkbox and **URL** text area. A URL that contains `{xsrf_token}` but does not start with `{bundle_url}/` is blocked, because it would send the session token to another host.
- Saving re-reads the registry first. If the registry or this entry changed since the page loaded, nothing is saved and you are asked to reload. Otherwise the whole list is written back with one PUT.

**Remove dialog**: asks for confirmation ("Remove entry" / "Cancel"). Removing only takes the entry out of the registry list; bundle files already uploaded to the server are not cleaned up. Removing the Hub itself (`extensibility-hub`) shows a warning that it closes the page.

**Add new action / Replace bundle workflow**

1. Click **+ Add new action** (or a row's **Replace bundle** button) and choose a `.zip` file. A file that is not a `.zip` is refused.
2. The Manage tab finds `action-configuration.json` at the zip root or at any folder depth and checks it before anything is uploaded. It uses the shallowest manifest, warning if several occur at that depth. The Hub keeps a wrapping folder when it matches the action URL, removes it when the URL expects a flatter path and the files can be moved safely, and removes archive clutter (such as `__MACOSX/` and `.DS_Store`). Blocking problems disable the upload button, including invalid zips, bundles larger than 20 MB, unsafe or duplicate file paths, missing or invalid manifests, manifests larger than 1 MB or with a UTF-8 BOM, files without extensions, more than one action in the manifest, missing action names, URLs that would send the token to another host, an action name that already exists (Add), and failed repacking. A different manifest name on Replace produces a warning (the server keeps the existing name), as does a name starting with `zz`. Reading a deflated manifest requires browser support for `DecompressionStream`.
3. A confirmation dialog shows the file name and size, the manifest name, any warnings and layout changes, and the size after repacking when applicable. The reviewed zip is the one uploaded. On Replace it states that the old files are overwritten and no backup is made. It also states that the bundle's code runs with the session of every user who opens the action.
4. Optionally choose **Workspaces (include)**: **All workspaces** or **Selected workspaces** (searchable checklist, or an id text box if names are unavailable; at most 100 ids). If the existing entry has an exclude list, the selector is locked and its scope is kept.
5. Click **Upload and add** / **Replace bundle**, then accept the Terms of use dialog (**Accept and continue**, or **Cancel**). Nothing is written before you accept.
6. After the write, the workspace scope (when chosen, or changed on Replace) is applied with a PUT of the registry and verified by reading it back. If this step fails, the bundle is already uploaded: the dialog stays open with **Retry applying scope** and a warning that the action may be visible in all workspaces.

### Download tab

Reads the examples from the public examples repository on GitHub, anonymously, and lets you review and install them. The toolbar shows the source (`<repository> (main)`, as a link), and a privacy note under the table says that only api.github.com and raw.githubusercontent.com are contacted, anonymously.

**Toolbar**: counter ("N examples" / "X of N examples"), source link, **Refresh** (forces a new read of GitHub and of the registry).

**Table columns**: Example (folder name plus a one-line description), Title, Type (`Widget`, `Side Panel`, `New Tab / Admin`, or `Unknown`), Entity type(s), Views, Status (`Installed` / `Not installed`, with a scope chip such as "Scope: all workspaces" for installed ones), Actions. Rows are sorted by name; the columns are not sortable.

**Filters**: text boxes for Example, Title, Entity type(s) and Views; drop-downs for Type and Status; **Clear all filters** (×).

**Empty states**: "No examples found", "The examples could not be read from GitHub" (use **Refresh**), "No examples match the current filters".

**Row buttons**

- **Download** (down arrow): saves the example's ZIP from GitHub to your computer (size and zip signature checked).
- **Details** (ⓘ): opens a read-only dialog with the example's README (shown as simple text: headings, lists, tables, code; links are plain text, not clickable) and up to 8 screenshots, with **Install** / **Reinstall** and **Close** buttons.
- **Install** or **Reinstall** (up arrow): disabled until the registry has been read successfully, and while a write is running.
- **Remove** (×): only for installed examples. Removes the action from the registry after a confirmation dialog (**Remove** / **Cancel**), then verifies by reading the registry back. Not offered for the protected shared `common` action.

**Install / Reinstall workflow**

1. Click **Install** (or **Reinstall** when already installed). The confirmation dialog opens with **Cancel** focused first, and the Hub downloads and checks the ZIP.
2. Review the facts shown: title, entity types, views, source path and commit, size, the manifest name/title/url/entity type/views/mode, the commit SHA, and the integrity check (the SHA-256 is compared with `dist/<name>.zip.sha256` when published, and a mismatch blocks the install; otherwise the SHA-256 computed by the page is shown). The check results are listed as **Blocked**, **Warning** or **Note**. A notice states that the content is unreviewed third-party content and runs with the session of every user who opens it.
3. During Download-tab installation, the Hub uses the shallowest manifest in the ZIP directly if it is at the root or one folder deep, or if the catalog lists no published JSON for the ZIP. If that manifest is deeper and the catalog lists a published descriptor (normally `dist/<name>.json`), the Hub fetches the descriptor and adds it as a new root manifest before validation. The Hub also needs a published descriptor when the ZIP contains no manifest. When a descriptor is needed, failure to retrieve it, validate it as exactly one action with a name and a URL, or add it to the ZIP blocks installation. The Manage tab accepts manifests at any folder depth, subject to the shared validation and layout checks.
4. Optionally choose **Workspaces (include)** (same selector as in the Manage tab; on Reinstall the current scope is kept unless you change it).
5. Click **Install** / **Replace bundle** and accept the Terms of use. The registry is re-read just before writing; if the action was added or changed by someone else meanwhile, nothing is written.
6. The bundle is uploaded (new action: POST; reinstall: PUT to the existing action), the scope is applied and verified, and the list is refreshed. A scope failure keeps the dialog open with **Retry applying scope**, as in the Manage tab.

## Where it appears

| Item | Value |
| --- | --- |
| Entity type | `api_access` |
| Views | `list` |
| Icon | `manage` |
| Dialog | `large` |
| Events | off |

## Type
External Action button (opens the Hub in a large dialog; no sidebar `mode` in its action definition). Version 1.53.1.

## Install
1. Download the Hub ZIP from [`dist/`](dist) in this repository.
2. A space admin goes to **Settings** > **Management** > **External action editor**, clicks **Upload Bundle**, and uploads the ZIP with the upload purpose **Upload New Action**. The Hub is imported at shared-space level.
3. Activate the Hub in each workspace where you want to use it.
4. Open the Hub from the **API access** list. Use the **Download** tab to install other examples from this repository, and the **Manage** tab to maintain installed extensions.

## Configuration

There is nothing to configure. The Hub is launched with these URL parameters, filled in by Core SDP from its action definition:

| Parameter | Use |
| --- | --- |
| `octane_url` | Base address of Core SDP. It must have the same origin as the page; otherwise the Hub refuses to send requests. |
| `shared_space` | Shared space id (only digits are kept). |
| `workspace` | Forwarded to the tabs; not used by them (not verified elsewhere). |
| `xsrf_token` | Session token for the API calls; removed from the address bar after it is read. The current `XSRF_COOKIE` value is preferred when present. |
| `user_login` | Forwarded to the tabs; not used by them. |
| `tab` | Optional, shell only: `manager` or `github` selects the tab to open (used by **Open in new tab**). Not forwarded to the tabs. |

If `octane_url` or `shared_space` is missing, an error banner says the plugin must be opened from Core SDP.

**Data read and written** (shared space API, `/api/shared_spaces/{id}`):

| Path | Method | Used for |
| --- | --- | --- |
| `/external-entity-actions/` | GET | List the registry. A partial list (`total_count` larger than the data returned) is rejected so it is never written back. |
| `/external-entity-actions` | PUT `{ data: [...] }` | Save edits, removals and workspace scope (whole list). |
| `/external-entity-actions/bundle` | POST (octet-stream) | Add a new action. |
| `/external-entity-actions/{name}/bundle?guid={guid}` | PUT (octet-stream) | Replace a bundle. |
| `/external-entity-actions/{name}/bundle?guid={guid}` | GET | Download a bundle (Manage tab). |
| `/workspaces?fields=id,name&limit=1000` | GET | Workspace names for the pickers (optional; falls back to id text boxes). |

The Download tab also reads, anonymously, `api.github.com` (latest commit of `main` and the file tree at that commit) and `raw.githubusercontent.com` (manifests, README, images, ZIPs and checksums at that pinned commit). It lists every top-level folder that has `dist/*.zip` (folders starting with `.` or `zz` are skipped), using `dist/<name>.json` (action definition), `dist/<name>.zip.sha256` (checksum), `README.md` and up to 8 images from `images/`. The file list is cached in the browser session for 10 minutes; **Refresh** bypasses the cache. Install records (repository, commit, path, SHA-256, time) are kept in the browser's local storage for the shared space.

**Permissions**: writing to the registry (add, replace, edit, remove, install) requires space admin permissions. The exact minimum rights for read-only use are not verified.

## Accessibility and keyboard

- Tabs follow the tab pattern (Left/Right, Home/End).
- Sortable Manage headers are focusable and respond to Enter/Space; `aria-sort` is kept up to date.
- Filters and icon buttons have labels; row buttons name the action they apply to.
- Dialogs keep focus inside, return focus to the opener and close with Escape. Installing starts with **Cancel** focused.
- Counters and empty/loading states in the Download tab are status regions; error banners use the alert role.

## Security and privacy

- Requests with the session token go only to the Core SDP origin that served the page; the token is not sent to GitHub.
- GitHub requests are anonymous (no cookies, no referrer); GitHub sees your IP address and browser. No Core SDP data is sent.
- Downloaded content is unreviewed third-party code. The Hub checks size, zip signature, the bundle manifest and (when published) the SHA-256 checksum, but never executes it. Review before installing.
- Uploads whose URL would send the session token to another host, or that touch the protected shared `common` action, are blocked.
- Known limitation: **Open in new tab** puts the launch parameters, including the session token, in the first request of the new tab (server or proxy logs, history until the address is cleaned).
- The Terms of use must be accepted before every bundle upload or install.

## Known limits
- Installing from the **Download** tab and managing extensions require space admin permissions.
- The **Download** tab lists every top-level folder of this repository that has a `dist/*.zip`. A ZIP must contain `action-configuration.json` or have a published `dist/<name>.json` that the Hub can add at the root. Bundle imports are limited to 20 MB. Reading a manifest and repacking support stored and deflated entries. Adding a root manifest to a ZIP64 archive is unsupported.
- One action per bundle. Replacing a bundle keeps no backup of the old files, and removing an entry does not delete the uploaded files.
- The workspace include/exclude fields are verified by reading the registry back; if the server does not keep them, the Hub reports that the scope was not applied.
- Anonymous GitHub API calls are rate limited (60 per hour per IP address, shared by everyone behind the same network).
- Requires a current Chrome, Edge or Firefox.

## Troubleshooting
- **"Missing octane_url / shared_space"**: open the Hub from the **API access** list in Core SDP, not by its direct address.
- **"octane_url does not match the origin..."**: the launch URL points to a different host than the one serving the Hub.
- **"Failed to load the registry: HTTP ..."**: check your session and permissions, then **Refresh**.
- **"The server returned only N of M actions"**: the list was incomplete; nothing was changed. Try again later.
- **"The registry changed since you loaded it"**: click **Refresh** and repeat the change.
- **Download tab empty or showing an error banner**: GitHub may be rate limiting you (wait, then **Refresh**), or your network or Content Security Policy blocks `api.github.com` / `raw.githubusercontent.com`. If a previous list exists it is shown as the last known list.
- **Install buttons disabled**: the registry could not be read, so the installed state is unknown; fix the error shown and **Refresh**.
- **Upload blocked**: read the "Blocked:" message in the dialog (for example a missing `action-configuration.json`, an existing name when adding an action, or a failed repack).
- **"Bundle uploaded, but the workspace scope was not applied"**: use **Retry applying scope**, or set Workspaces (include) with **Edit** in the Manage tab. Until then the action may be visible in all workspaces.
- **Integrity check failed**: the ZIP does not match the checksum published in the repository; the install is blocked.

## FAQ
- **Can I undo a replace or remove?** No backup is made. Use **Download bundle** in the Manage tab first to keep a copy.
- **Why can't I edit or remove the `common` action?** It is protected because other actions depend on it.
- **Does the Download tab send my data to GitHub?** No Core SDP data or cookies; only your IP address and browser identification are visible to GitHub.
- **What does "Scope: all workspaces" mean?** The entry has no include or exclude list.
- **Do I need to activate the Hub per workspace?** Yes, after the shared-space import (see Install).

## Support
This content is provided as-is with community support, and is not covered by OpenText support agreements. Review, test and security-validate before production.

By downloading this content you agree to Marketplace Terms of Service and to Opentext EULA and/or Cloud General Terms and Conditions, as applicable (https://www.opentext.com/agreements).

NOTICE:

1) By downloading this content you agree to Marketplace Terms of Service and to Opentext EULA and/or Cloud General Terms and Conditions, as applicable. ([https://www.opentext.com/agreements](https://www.opentext.com/agreements))

2) This plugin is provided solely as a pre-release software.
