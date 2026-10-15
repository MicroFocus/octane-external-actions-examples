(function () {
    // Default settings
    let defaultSubType = 'story';
    let defaultGraphDisplayType = 'number';

    const preview = document.getElementById("preview");
    let params = {};
    let filtersMap = {};
    let convertedQuery = "";
    let widgetConfig = {};

    // Parse URL query or hash parameters into params object
    const parseParams = (input) => {
        if (!input) return;
        input.substring(1).split('&').forEach(pairStr => {
            if (!pairStr) return;
            const [key, value] = pairStr.split('=');
            params[key] = decodeURIComponent(value);
        });
    };

    // Normalize query string by removing surrounding quotes and parentheses
    const normalizeQuery = (q) => {
        if (!q) return null;
        return q.replace(/^"(.*)"$/, "$1").replace(/^\((.*)\)$/, "$1");
    };

    // Map subtype to display label
    const getSubTypeLabel = (value) => {
        return { defect: 'Defects', story: 'User Stories' }[value] || value;
    };

    // Create a priority row with label, colored square, and button
    const createPriorityRow = (group, priority) => {
        // Colored square
        const colorSquare = document.createElement("div");
        colorSquare.className = "priority-color-square";
        Object.assign(colorSquare.style, {
            width: "12px",
            height: "12px",
            marginRight: "6px",
            borderRadius: "2px",
            backgroundColor: "#ccc"
        });

        // Label
        const label = document.createElement("span");
        label.textContent = `${group.items.length} - ${priority}`;

        // Label container
        const labelContainer = document.createElement("div");
        labelContainer.style.display = "flex";
        labelContainer.style.alignItems = "center";
        labelContainer.appendChild(colorSquare);
        labelContainer.appendChild(label);

        // Button
        const button = document.createElement("button");
        button.className = "widget-button";
        button.textContent = "Show Entity List";
        button.style.marginLeft = "10px";
        button.onclick = () => showEntityList(group.id, priority);

        // Row container
        const row = document.createElement("div");
        Object.assign(row.style, {
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: "5px"
        });
        row.setAttribute("data-priority-id", group.id);
        row.appendChild(labelContainer);
        row.appendChild(button);

        return row;
    };

    // Count items by priority and create the grouped display container
    const countItemsByPriority = (items) => {
        const priorityGroups = items
        .reduce((acc, item) => {
            const key = item.priority?.name || "Unnasigned";
            if (!acc[key]) {
                acc[key] = { items: [], id: item.priority.id };
            }
            acc[key].items.push(item);
            return acc;
        }, {});

        const container = document.createElement("div");
        container.className = "number-display-container";

        Object.entries(priorityGroups).forEach(([priority, group]) => {
            if (priority !== 'Unassigned') {
                container.appendChild(createPriorityRow(group, priority));
            }
        });

        // Request colors for all priority groups that have IDs
        const entityItems = Object.values(priorityGroups)
            .filter(g => g.id)
            .map(g => ({ entity_type: "list_node", entity_id: g.id }));

        if (entityItems.length > 0) {
            window.parent.postMessage({
                event_name: "octane_get_entity_color",
                workspace: params.workspace,
                shared_space: params.shared_space,
                data: { entities: entityItems }
            }, "*");
        }

        return container;
    };

    const showEntityList = (priorityId, priorityLabel) => {
        const ownerWindow = window.opener || window.parent;
        if (!ownerWindow) return;

        const defaultQuery = `(subtype='${defaultSubType}')`;
        const savedQuery = normalizeQuery(convertedQuery ? JSON.parse(convertedQuery) : "");
        let finalQuery = savedQuery ? `(${defaultQuery};(${savedQuery}))` : defaultQuery;
        if (priorityId != null) {
            finalQuery = `(${finalQuery};priority={id='${priorityId}'})`; 
        }
        else {
            finalQuery = `(${finalQuery};priority={null})`; 
        }

        ownerWindow.postMessage({
            event_name: "octane_display_entity_list",
            workspace: params.workspace,
            shared_space: params.shared_space,
            data: {
                panel_id: params.panel_id,
                entity_type: "work_item",
                subtypes: [defaultSubType],
                query: finalQuery,
                title: `${getSubTypeLabel(defaultSubType)} with priority: ${priorityLabel}`
            }
        }, "*");
    };

    function waitForConvertedQuery() {
        return new Promise(resolve => {
            const handler = (event) => {
                if (event.data?.event_name === "octane_filter_converted_to_query") {
                    window.removeEventListener("message", handler);
                    const query = event.data?.data?.query ?? "";
                    resolve(query);
                }
            };
            window.addEventListener("message", handler);
        });
    }

    function waitForWidgetConfiguration() {
        return new Promise(resolve => {
            const handler = (event) => {
                if (event.data?.event_name === "octane_widget_configuration") {
                    window.removeEventListener("message", handler);
                    resolve(event.data.data?.config || {});
                }
            };
            window.addEventListener("message", handler);
        });
    }

    async function fetchParams() {
        params = {};
        parseParams(document.location.search);
        parseParams(document.location.hash);

        if (!params.workspace) {
            preview.textContent = "Missing workspace";
            return;
        }

        window.parent.postMessage({
            event_name: 'octane_read_widget_configuration',
            workspace: params.workspace,
            shared_space: params.shared_space,
            data: { panel_id: params.panel_id }
        }, '*');

        widgetConfig = await waitForWidgetConfiguration();

        if (widgetConfig.filter && widgetConfig.filter_id) {
            filtersMap[widgetConfig.filter_id] = widgetConfig.filter;

            window.parent.postMessage({
            event_name: "octane_convert_filter_to_query",
            workspace: params.workspace,
            shared_space: params.shared_space,
            data: {
                panel_id: params.panel_id,
                filter_id: widgetConfig.filter_id || "",
                filter: filtersMap[widgetConfig.filter_id] || null,
                entity_type: "work_item"
            }
        }, '*');

            convertedQuery = await waitForConvertedQuery();
        }

        defaultSubType = widgetConfig.subType ?? defaultSubType;
        defaultGraphDisplayType = widgetConfig.graphDisplayType ?? defaultGraphDisplayType;

        if (!defaultSubType) {
            preview.textContent = "No entity selected yet.";
            return;
        }

        const defaultQuery = `((subtype='${defaultSubType}');subtype IN 'story','defect')`;
        const savedQuery = normalizeQuery(convertedQuery ? JSON.parse(convertedQuery) : "");
        let finalQuery = savedQuery ? `(${defaultQuery};(${savedQuery}))` : defaultQuery;
        // Append priority not null
        finalQuery = `(${finalQuery};!priority={null})`;
        finalQuery = `"${finalQuery}"`;
        const encodedQuery = encodeURIComponent(finalQuery);

        // Build the final URL
        const url = `${params.octane_url}/api/shared_spaces/${params.shared_space}/workspaces/${params.workspace}/work_items/?fields=name,author,priority&query=${encodedQuery}`;

        try {
            const response = await fetch(url);
            if (!response.ok) throw new Error("Network response was not ok");

            const data = await response.json();
            const items = (data.data ?? []).map(item => ({
                id: item.id,
                name: item.name,
                author: item.author?.name || "-",
                priority: { name: item.priority?.name, id: item.priority?.id }
            }));

            preview.innerHTML = "";

            if (defaultGraphDisplayType === "number") {
                // Total count
                const totalContainer = document.createElement("div");
                totalContainer.className = "number-display-container";
                totalContainer.innerHTML = `
                    <div class="number-display-title">${getSubTypeLabel(defaultSubType)}</div>
                    <div class="number-display-count">${data.data.length ?? 0}</div>
                `;
                preview.appendChild(totalContainer);

                // Grouped by priority
                preview.appendChild(countItemsByPriority(items));
            }
        } catch (error) {
            console.error("Fetch error:", error);
            preview.textContent = "Error loading data.";
        }
    }

    window.addEventListener('message', (event) => {
        const { event_name, data } = event.data || {};

        if (event_name === 'octane_entity_color') {
            const entities = data?.entities || [];
            entities.forEach(item => {
                const row = document.querySelector(`[data-priority-id="${item.entity_id}"]`);
                if (!row) return;

                const label = row.querySelector('span');
                const colorSquare = row.querySelector(".priority-color-square");
                const colorHex = item?.color?.hex || "#1fad2dff";

                if (label) label.style.color = colorHex;
                if (colorSquare) colorSquare.style.backgroundColor = colorHex;
            });
        }
    });

    window.onhashchange = fetchParams;
    fetchParams();
})();
