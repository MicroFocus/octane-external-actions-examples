# extensibility-hub

The Extensibility Hub is a Core SDP extension that gives access to every other example in this repository and lets users download and install them directly from Core SDP. It also lets a space admin manage the extensions that are already installed.

<img src="images/01-open-from-api-access.png" width="760" alt="Extensibility Hub button in the API access toolbar">

<img src="images/02-manage-tab.png" width="760" alt="Manage tab: installed extensions">
<img src="images/03-download-tab.png" width="760" alt="Download tab: examples from this repository">


## What it does
The Hub has two tabs:

In the supplied v1.52.0 build, the tabs are labeled **Actions Manager** and **Public**. The screenshots use the labels **Manage** and **Download**, respectively.

- **Manage**: edit, download, replace and delete the extensions that are installed.
- **Download**: installs the examples from this repository, so you do not need to download each ZIP by hand.

## Type
External Action button (opens the Hub in a large dialog; no sidebar `mode` in its action definition). Version 1.52.0.

## Install
1. Download the Hub ZIP from [`dist/`](dist) in this repository.
2. A space admin goes to **Settings** > **Management** > **External action editor**, clicks **Upload Bundle**, and uploads the ZIP with the upload purpose **Upload New Action**. The Hub is imported at shared-space level.
3. Activate the Hub in each workspace where you want to use it.
4. Open the Hub. Use the **Download** tab to install other examples from this repository, and the **Manage** tab to maintain installed extensions.

## Configuration
None. The Hub reads `octane_url`, `shared_space`, `workspace`, `xsrf_token` and `user_login` from the URL in its action definition. The **Download** tab reads this repository anonymously from `api.github.com` and `raw.githubusercontent.com`, so the browser must be allowed to reach those hosts.

## Known limits
- Installing from the **Download** tab and managing extensions require space admin permissions.
- The **Download** tab lists every top-level folder of this repository that has a `dist/*.zip`. It also uses `dist/<name>.json` (action definition), `dist/<name>.zip.sha256` (checksum), `README.md` and up to 8 images from `images/`.
- A ZIP must have `action-configuration.json` at its top level, or a `dist/<name>.json` that the Hub can add there.
- Requires a current Chrome, Edge or Firefox.
## Support
This content is provided as-is with community support, and is not covered by OpenText support agreements. Review, test and security-validate before production.

By downloading this content you agree to Marketplace Terms of Service and to Opentext EULA and/or Cloud General Terms and Conditions, as applicable (https://www.opentext.com/agreements).

NOTICE:

1) By downloading this content you agree to Marketplace Terms of Service and to Opentext EULA and/or Cloud General Terms and Conditions, as applicable. ([https://www.opentext.com/agreements](https://www.opentext.com/agreements))

2) This plugin is provided solely as a pre-release software.
