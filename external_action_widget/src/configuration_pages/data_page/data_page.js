// src/configuration_pages/data_page.js

(function() {

    let params = {};
    let filtersMap = {};
    let widgetConfig = {};

    let savedSubType = 'story';
    let savedEntityType = 'work_item';

    // URL Param Handling
    const addParam = pairStr => {
        if (!pairStr) return;
        const [key, value] = pairStr.split('=');
        params[key] = decodeURIComponent(value || '');
    };

    const parseParams = input => {
        if (!input) return;
        input.replace(/^[?#]/, '')
            .split('&')
            .forEach(addParam);
    };

    async function fetchParams() {
        params = {};
        parseParams(document.location.search);
        parseParams(document.location.hash);
    }

    window.onhashchange = fetchParams;
    window.addEventListener('popstate', fetchParams);

    fetchParams();

    window.parent.postMessage({
        event_name: 'octane_read_widget_configuration',
        workspace: params.workspace,
        shared_space: params.shared_space,
        data: { panel_id: params.panel_id }
    }, '*');

    // Messaging Helpers
    const sendMessage = msg => (window.opener || window.parent)?.postMessage(msg, "*");

    const postUpdateConfig = config => {
        sendMessage({
            event_name: "octane_update_widget_configuration",
            workspace: params.workspace,
            shared_space: params.shared_space,
            data: {
                config,
                panel_id: params.panel_id
            }
        });
    };

    let isFilterDialogOpen = false;

    const escKeyHandler = (e) => {
        if (e.key === "Escape" && isFilterDialogOpen) {
            isFilterDialogOpen = false;
            document.removeEventListener("keydown", escKeyHandler);

            sendMessage({
                event_name: "octane_esc_close_filter_dialog",
                workspace: params.workspace,
                shared_space: params.shared_space,
                data: {
                    panel_id: params.panel_id
                }
            });
        }
    };

    // Filter Actions
    function handleShowAdvancedFilters(buttonId) {
        if (!isFilterDialogOpen) {
            isFilterDialogOpen = true;
            document.addEventListener("keydown", escKeyHandler);
        }

        sendMessage({
            event_name: "octane_show_filter_dialog",
            workspace: params.workspace,
            shared_space: params.shared_space,
            data: {
                panel_id: params.panel_id,
                filter_id: buttonId,
                entity_type: savedEntityType,
                subtypes: [savedSubType],
                excludedFields: [],
                filter: filtersMap[buttonId] || null,
            }
        });
    }

    document.addEventListener("DOMContentLoaded", () => {
        const addFilterButton = document.getElementById("add-filter-btn");

        if (addFilterButton) {
            addFilterButton.addEventListener("click", () => handleShowAdvancedFilters("add-filter-btn"));
        }

        // Dropdown Handling
        const dropdown = document.getElementById("entity");

        if (dropdown) {
            dropdown.value = savedSubType;

            dropdown.addEventListener("change", () => {
                savedSubType = dropdown.value;
                postUpdateConfig({ ...widgetConfig, subType: dropdown.value });
            });
        }
    });

    // Incoming Messages
    window.addEventListener("message", event => {
        const { event_name, data } = event.data || {};

        if (event_name === "octane_filter_dialog_closed") {
            isFilterDialogOpen = false;
            document.removeEventListener("keydown", escKeyHandler);
        }

        if (event_name === "octane_widget_configuration") {
            widgetConfig = data?.config || {};
            savedSubType = widgetConfig.subType ?? savedSubType;
            savedEntityType = widgetConfig.entityType ?? savedEntityType;
            if (widgetConfig.filter && widgetConfig.filter_id) {
                filtersMap[widgetConfig.filter_id] = widgetConfig.filter;
            }

            const dropdown = document.getElementById("entity");
            if (dropdown) {
                dropdown.value = savedSubType;
            }
        }

        if (event_name === "octane_filter_dialog_closed" && data.updated) {
            filtersMap[data.filter_id] = data.filter;

            postUpdateConfig({ filter: { ...data.filter }, filter_id: data.filter_id, entityType: savedEntityType,
                graphDisplayType:'number', subType: savedSubType

            });
        }
    });
})();
