# External Action Widget

## Overview
`external_action_widget` is an example of external widget that includes HTML, CSS, and JavaScript files. 
It also contains data configuration page organized under `configuration_pages` directory.

This package should be bundled into a ZIP file and uploaded directly to the External Action Editor.

## Packaging into a ZIP
You can create a ZIP of the widget using `Compress-Archive`. Replace `<OUTPUT_PATH>` with your desired destination.

# Create the ZIP archive command
`Compress-Archive -Path external_action_widget -DestinationPath <OUTPUT_PATH>\external_action_widget.zip`
