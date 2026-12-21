"use strict";

// ========================================
// 1. APPLICATION CONFIGURATION
// ========================================

const API_BASE = "http://127.0.0.1:5001/api";

const DATA_BASE = "./data";

const state = {
  mode: "static",

  view: "suitability",

  map: null,

  boundaryBounds: null,

  contextLayers: {},

  interventions: [],

  stakeholders: [],

  criteria: [],

  weights: [],

  selectedIntervention: "A",

  selectedStakeholder: "nyc_dep",

  selectedMethod: "wlc",

  activeWeights: {},

  enabledCriteria: {},

  scenarioCriteria: [],

  weightScenarioKey: null,

  candidateCache: {},

  criterionCache: {},

  scoredCandidates: [],

  displayedCandidates: [],

  suitabilityLayer: null,

  comparisonLayer: null,

  consensusLayer: null,

  candidateLayers: new Map(),

  selectedCandidate: null,

  resultScenario: null,

  comparisonResult: null,

  consensusData: null,

  clusterData: null,

  scoring: false,

  scenarioVersion: 0,

  detailVersion: 0,

  comparisonVersion: 0,

  consensusVersion: 0,
};

// ========================================
// 2. GENERAL UTILITIES
// ========================================

function $(id) {
  return document.getElementById(id);
}

function element(tag, text = "", className = "") {
  const node = document.createElement(tag);

  if (text !== "") {
    node.textContent = text;
  }

  if (className) {
    node.className = className;
  }

  return node;
}

function formatNumber(value, digits = 4) {
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    !Number.isFinite(Number(value))
  ) {
    return "—";
  }

  return Number(value).toFixed(digits);
}

function formatRaw(value) {
  if (value === null || value === undefined || value === "") {
    return "Not available";
  }

  const number = Number(value);

  if (!Number.isFinite(number)) {
    return String(value);
  }

  return number.toLocaleString(undefined, {
    maximumFractionDigits: 3,
  });
}

function setStatus(message, error = false) {
  $("map-status").textContent = message;

  $("map-status").classList.toggle(
    "error-message",

    error,
  );
}

function getIntervention(id) {
  return state.interventions.find((item) => item.intervention_id === id);
}

function getStakeholder(code) {
  return state.stakeholders.find((item) => item.stakeholder_code === code);
}

function getStakeholderName(code) {
  return getStakeholder(code)?.stakeholder_name || "Custom Perspective";
}

function getMethodName(method) {
  return method === "fuzzy_and" ? "Fuzzy AND" : "Weighted Linear Combination";
}

function makeSelect(id, options, selectedValue) {
  const select = element("select");

  select.id = id;

  options.forEach((item) => {
    const option = element("option", item.label);

    option.value = item.value;

    select.appendChild(option);
  });

  select.value = selectedValue;

  return select;
}

function labeledControl(labelText, control) {
  const container = element("div");

  const label = element("label", labelText);

  label.htmlFor = control.id;

  container.append(label, control);

  return container;
}

function createTable(headers, rows) {
  const wrapper = element("div", "", "table-container");

  const table = element("table");

  const thead = element("thead");

  const headerRow = element("tr");

  headers.forEach((header) => {
    headerRow.appendChild(element("th", header));
  });

  thead.appendChild(headerRow);

  const tbody = element("tbody");

  rows.forEach((values) => {
    const row = element("tr");

    values.forEach((value) => {
      const cell = element("td");

      if (value instanceof Node) {
        cell.appendChild(value);
      } else {
        cell.textContent = value ?? "—";
      }

      row.appendChild(cell);
    });

    tbody.appendChild(row);
  });

  table.append(thead, tbody);

  wrapper.appendChild(table);

  return wrapper;
}

function createMetric(label, value) {
  const card = element("article", "", "stat-card");

  card.append(
    element("span", label),

    element("strong", String(value)),
  );

  return card;
}

function createDetailItem(label, value) {
  const item = element("div", "", "detail-item");

  item.append(
    element("span", label),

    element("strong", String(value ?? "—")),
  );

  return item;
}

function createScoreBar(score) {
  const container = element("div");

  container.appendChild(element("span", formatNumber(score)));

  const track = element("div", "", "score-track");

  const fill = element("div", "", "score-fill");

  const value = Math.max(
    0,

    Math.min(1, Number(score) || 0),
  );

  fill.style.width = `${value * 100}%`;

  fill.style.backgroundColor = getSuitabilityColor(value);

  track.appendChild(fill);

  container.appendChild(track);

  return container;
}

function setEmptyTable(tbody, message, columns = 3) {
  tbody.replaceChildren();

  const row = element("tr");

  const cell = element("td", message);

  cell.colSpan = columns;

  row.appendChild(cell);

  tbody.appendChild(row);
}

// ========================================
// 3. DATA ACCESS
// ========================================

async function fetchJSON(url, options = {}) {
  const response = await fetch(url, options);

  if (!response.ok) {
    throw new Error(`Request failed: ${response.status} ${url}`);
  }

  return response.json();
}

async function detectMode() {
  const params = new URLSearchParams(window.location.search);

  const localHosts = ["localhost", "127.0.0.1"];

  if (
    params.get("mode") === "static" ||
    !localHosts.includes(window.location.hostname)
  ) {
    state.mode = "static";
  } else {
    try {
      const health = await fetchJSON(
        `${API_BASE}/health`,

        {
          signal: AbortSignal.timeout(3000),
        },
      );

      state.mode = health.database_connected ? "live" : "static";
    } catch (error) {
      state.mode = "static";
    }
  }

  $("connection-status").textContent =
    state.mode === "live"
      ? "Live · PostGIS Connected"
      : "Static · Local Dataset";

  console.log("Application mode:", state.mode);
}

async function getData(endpoint, filename) {
  const url =
    state.mode === "live"
      ? `${API_BASE}/${endpoint}`
      : `${DATA_BASE}/${filename}`;

  return fetchJSON(url);
}

// ========================================
// 4. LEAFLET MAP
// ========================================

function initializeMap() {
  state.map = L.map("map").setView(
    [40.638, -73.9],

    14,
  );

  L.tileLayer(
    "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",

    {
      maxZoom: 19,

      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    },
  ).addTo(state.map);

  L.control
    .scale({
      imperial: true,

      metric: true,
    })
    .addTo(state.map);

  const panes = {
    parksPane: 410,

    streetsPane: 420,

    boundaryPane: 430,

    candidatesPane: 440,

    catchBasinsPane: 450,

    giPane: 460,

    floodingPane: 470,
  };

  Object.entries(panes).forEach(([name, zIndex]) => {
    state.map.createPane(name);

    state.map.getPane(name).style.zIndex = zIndex;
  });

  $("reset-map").addEventListener(
    "click",

    resetMapExtent,
  );
}

function resetMapExtent() {
  if (state.boundaryBounds) {
    state.map.fitBounds(
      state.boundaryBounds,

      {
        padding: [20, 20],
      },
    );
  }
}

function removeAnalysisLayers() {
  ["suitabilityLayer", "comparisonLayer", "consensusLayer"].forEach((key) => {
    if (state[key]) {
      state.map.removeLayer(state[key]);

      state[key] = null;
    }
  });

  state.candidateLayers.clear();

  $("map-legend").replaceChildren();
}

// ========================================
// 5. CONTEXTUAL LAYERS
// ========================================

const contextConfig = {
  boundary: {
    label: "Canarsie Study Area",

    color: "#334155",

    pane: "boundaryPane",

    enabled: true,

    style: {
      color: "#334155",

      weight: 2,

      dashArray: "6 4",

      fillOpacity: 0,
    },
  },

  flooding: {
    label: "311 Flooding Complaints",

    color: "#a0522d",

    pane: "floodingPane",

    enabled: true,

    radius: 4,
  },

  gi: {
    label: "DEP Green Infrastructure",

    color: "#15803d",

    pane: "giPane",

    enabled: true,

    radius: 4,
  },

  catch_basins: {
    label: "Catch Basins",

    color: "#2563eb",

    pane: "catchBasinsPane",

    enabled: false,

    radius: 3,
  },

  streets: {
    label: "Street Centerlines",

    color: "#94a3b8",

    pane: "streetsPane",

    enabled: false,

    style: {
      color: "#94a3b8",

      weight: 1.5,

      opacity: 0.7,
    },
  },

  parks: {
    label: "Parks and Open Spaces",

    color: "#86b879",

    pane: "parksPane",

    enabled: false,

    style: {
      color: "#4d7c0f",

      weight: 1,

      fillColor: "#86b879",

      fillOpacity: 0.35,
    },
  },
};

function createContextPopup(layerName, properties) {
  const fields = {
    boundary: [
      ["Neighborhood", "neighborhood_name"],

      ["Borough", "borough"],
    ],

    flooding: [
      ["Complaint Year", "complaint_year"],

      ["Complaint Type", "complaint_type"],

      ["Descriptor", "descriptor"],
    ],

    gi: [
      ["Asset ID", "asset_id"],

      ["Asset Type", "asset_type"],

      ["Status", "status"],

      ["GI Feature", "gi_feature"],

      ["Construction Date", "constructed_date"],
    ],

    catch_basins: [["Catch Basin ID", "unit_id"]],

    streets: [
      ["Street Name", "full_street_name"],

      ["Roadway Type", "roadway_type"],

      ["Street Width", "street_width"],

      ["Parking Lanes", "parking_lanes"],
    ],

    parks: [
      ["Park Name", "park_name"],

      ["Park Type", "park_type"],

      ["Area (acres)", "area_acres"],
    ],
  };

  const popup = element("div");

  popup.appendChild(element("strong", contextConfig[layerName].label));

  fields[layerName].forEach(([label, key]) => {
    let value = properties[key] ?? "Not available";

    if (typeof value === "number") {
      value = Number(value.toFixed(2));
    }

    popup.appendChild(element("div", `${label}: ${value}`));
  });

  return popup;
}

async function loadContextLayers() {
  $("layer-controls").replaceChildren();

  for (const [name, config] of Object.entries(contextConfig)) {
    const data = await getData(
      `context/${name}`,

      `context_${name}.geojson`,
    );

    const layer = L.geoJSON(data, {
      pane: config.pane,

      style: config.style || {},

      pointToLayer: function (feature, latlng) {
        return L.circleMarker(latlng, {
          pane: config.pane,

          radius: config.radius || 4,

          color: "#ffffff",

          weight: 0.7,

          fillColor: config.color,

          fillOpacity: 0.85,
        });
      },

      onEachFeature: function (feature, featureLayer) {
        featureLayer.bindPopup(
          createContextPopup(
            name,

            feature.properties,
          ),
        );
      },
    });

    state.contextLayers[name] = layer;

    if (config.enabled) {
      layer.addTo(state.map);
    }

    if (name === "boundary") {
      state.boundaryBounds = layer.getBounds();
    }

    createLayerControl(name, config);

    console.log(`${name}: ${data.features.length} features loaded`);
  }

  resetMapExtent();
}

function createLayerControl(name, config) {
  const row = element("div", "", "layer-option");

  const checkbox = element("input");

  checkbox.type = "checkbox";

  checkbox.id = `layer-${name}`;

  checkbox.checked = config.enabled;

  const symbol = element("span", "", "layer-symbol");

  symbol.style.backgroundColor = config.color;

  const label = element("label", config.label);

  label.htmlFor = checkbox.id;

  checkbox.addEventListener("change", () => {
    const layer = state.contextLayers[name];

    if (checkbox.checked) {
      layer.addTo(state.map);
    } else {
      state.map.removeLayer(layer);
    }
  });

  row.append(checkbox, symbol, label);

  $("layer-controls").appendChild(row);
}

// ========================================
// 6. METADATA
// ========================================

async function loadMetadata() {
  [state.interventions, state.stakeholders, state.criteria, state.weights] =
    await Promise.all([
      getData("interventions", "interventions.json"),

      getData("stakeholders", "stakeholders.json"),

      getData("criteria", "criteria.json"),

      getData("weights", "weights.json"),
    ]);

  console.log("Interventions:", state.interventions.length);

  console.log("Stakeholders:", state.stakeholders.length);

  console.log("Criteria:", state.criteria.length);

  console.log("Presets:", state.weights.length);
}

// ========================================
// 7. SCENARIO CONTROLS
// ========================================

function populateScenarioControls() {
  const interventionSelect = $("intervention-select");

  const stakeholderSelect = $("stakeholder-select");

  interventionSelect.replaceChildren();

  stakeholderSelect.replaceChildren();

  state.interventions.forEach((intervention) => {
    const option = element(
      "option",

      `${intervention.intervention_id}. ${intervention.intervention_name}`,
    );

    option.value = intervention.intervention_id;

    interventionSelect.appendChild(option);
  });

  state.stakeholders.forEach((stakeholder) => {
    const option = element(
      "option",

      stakeholder.stakeholder_name,
    );

    option.value = stakeholder.stakeholder_code;

    stakeholderSelect.appendChild(option);
  });

  const customOption = element(
    "option",

    "Custom Perspective",
  );

  customOption.value = "custom";

  stakeholderSelect.appendChild(customOption);

  interventionSelect.value = "A";

  stakeholderSelect.value = "nyc_dep";

  [interventionSelect, stakeholderSelect, $("method-select")].forEach(
    (control) => {
      control.addEventListener("change", updateScenario);
    },
  );

  updateScenario();
}

function updateScenario() {
  state.selectedIntervention = $("intervention-select").value;

  state.selectedStakeholder = $("stakeholder-select").value;

  state.selectedMethod = $("method-select").value;

  updateInterventionDescription();

  updateStakeholderDescription();

  updateMethodDescription();

  const scenarioKey = `${state.selectedIntervention}-${state.selectedStakeholder}`;

  if (state.weightScenarioKey !== scenarioKey) {
    state.weightScenarioKey = scenarioKey;

    loadScenarioWeights(false);
  }

  invalidateSuitability();
}

function updateInterventionDescription() {
  const intervention = getIntervention(state.selectedIntervention);

  $("intervention-description").textContent = intervention.description;

  $("candidate-count").textContent = Number(
    intervention.candidate_count,
  ).toLocaleString();

  $("map-title").textContent =
    `${intervention.intervention_name} — Suitability Map`;
}

function updateStakeholderDescription() {
  const description = $("stakeholder-description");

  const container = $("stakeholder-preference");

  container.replaceChildren();

  if (state.selectedStakeholder === "custom") {
    description.textContent =
      "Create your own scenario by adjusting criterion weights.";

    return;
  }

  const stakeholder = getStakeholder(state.selectedStakeholder);

  description.textContent = stakeholder.description;

  const preference =
    stakeholder.intervention_preferences?.[state.selectedIntervention];

  if (!preference) return;

  const labels = {
    "+": ["Generally Supportive", "preference-positive"],

    "+/-": ["Mixed or Conditional Support", "preference-mixed"],

    x: ["Limited or No Support", "preference-negative"],
  };

  const config = labels[preference.preference];

  if (!config) return;

  container.append(
    element(
      "span",

      config[0],

      `preference-badge ${config[1]}`,
    ),

    element(
      "p",

      preference.notes || "",

      "help-text",
    ),

    element(
      "p",

      "Modeled stakeholder preference, not surveyed opinion.",

      "help-text",
    ),
  );
}

function updateMethodDescription() {
  const descriptions = {
    wlc: "Combines normalized criterion scores using their relative weights. Strong performance on one criterion can compensate for weaker performance on another.",

    fuzzy_and:
      "Uses the lowest normalized score among active criteria. Positive weights determine which criteria are included; weight magnitude does not change the minimum.",
  };

  $("method-description").textContent = descriptions[state.selectedMethod];
}

// ========================================
// 8. CRITERION WEIGHTS
// ========================================

function getPresetWeights(intervention, stakeholder) {
  const preset = state.weights.find(
    (item) =>
      item.intervention_id === intervention &&
      item.stakeholder_code === stakeholder,
  );

  if (!preset) {
    throw new Error("Stakeholder weight preset not found.");
  }

  return Object.fromEntries(
    Object.entries(preset.weights)

      .map(([code, weight]) => [code, Number(weight)])

      .filter(([, weight]) => weight > 0),
  );
}

function loadScenarioWeights(invalidate = true) {
  state.scenarioCriteria = state.criteria

    .filter((item) => item.intervention_id === state.selectedIntervention)

    .sort((a, b) => Number(a.display_order) - Number(b.display_order));

  const preset = state.weights.find(
    (item) =>
      item.intervention_id === state.selectedIntervention &&
      item.stakeholder_code === state.selectedStakeholder,
  );

  state.activeWeights = {};

  state.enabledCriteria = {};

  state.scenarioCriteria.forEach((criterion) => {
    const code = criterion.criterion_code;

    const weight = preset
      ? Number(preset.weights[code] ?? 0)
      : criterion.default_enabled
        ? 10
        : 0;

    state.activeWeights[code] = weight;

    state.enabledCriteria[code] = weight > 0;
  });

  renderCriterionControls();

  if (invalidate) {
    invalidateSuitability();
  }
}

function renderCriterionControls() {
  const container = $("criterion-controls");

  container.replaceChildren();

  const categories = {
    need: "Flood Mitigation Need",

    feasibility: "Implementation Feasibility",

    stakeholder_impact: "Stakeholder Impact",
  };

  Object.entries(categories).forEach(([category, title]) => {
    const criteria = state.scenarioCriteria.filter(
      (item) => item.criterion_category === category,
    );

    if (!criteria.length) return;

    const group = element("div", "", "criterion-group");

    group.appendChild(element("div", title, "criterion-group-title"));

    criteria.forEach((criterion) => {
      group.appendChild(createCriterionControl(criterion));
    });

    container.appendChild(group);
  });

  updateWeightSummary();
}

function createCriterionControl(criterion) {
  const code = criterion.criterion_code;

  const row = element("div", "", "criterion-row");

  const heading = element("div", "", "criterion-heading");

  const checkbox = element("input");

  checkbox.type = "checkbox";

  checkbox.id = `enabled-${code}`;

  checkbox.checked = state.enabledCriteria[code];

  const label = element("label", criterion.criterion_name);

  label.htmlFor = checkbox.id;

  label.title = criterion.description || "";

  const value = element("span", "", "criterion-value");

  value.id = `weight-value-${code}`;

  const slider = element("input");

  slider.type = "range";

  slider.min = 0;

  slider.max = 100;

  slider.step = 1;

  slider.id = `weight-${code}`;

  slider.value = state.activeWeights[code];

  slider.disabled = !checkbox.checked;

  slider.setAttribute(
    "aria-label",

    `${criterion.criterion_name} weight`,
  );

  checkbox.addEventListener("change", () => {
    state.enabledCriteria[code] = checkbox.checked;

    slider.disabled = !checkbox.checked;

    if (checkbox.checked && state.activeWeights[code] === 0) {
      state.activeWeights[code] = 5;

      slider.value = 5;
    }

    updateWeightSummary();

    invalidateSuitability();
  });

  slider.addEventListener("input", () => {
    state.activeWeights[code] = Number(slider.value);

    updateWeightSummary();

    invalidateSuitability();
  });

  heading.append(checkbox, label, value);

  row.append(heading, slider);

  return row;
}

function getActiveWeights() {
  return Object.fromEntries(
    Object.entries(state.activeWeights).filter(
      ([code, weight]) => state.enabledCriteria[code] && weight > 0,
    ),
  );
}

function normalizeWeights(weights) {
  const entries = Object.entries(weights)

    .filter(([, weight]) => Number(weight) > 0);

  const total = entries.reduce(
    (sum, [, weight]) => sum + Number(weight),

    0,
  );

  if (total <= 0) return {};

  return Object.fromEntries(
    entries.map(([code, weight]) => [code, (Number(weight) / total) * 100]),
  );
}

function getNormalizedWeights() {
  return normalizeWeights(getActiveWeights());
}

function updateWeightSummary() {
  const normalized = getNormalizedWeights();

  const total = Object.values(normalized).reduce(
    (sum, weight) => sum + weight,

    0,
  );

  state.scenarioCriteria.forEach((criterion) => {
    const code = criterion.criterion_code;

    const value = $(`weight-value-${code}`);

    if (value) {
      value.textContent = `${(normalized[code] ?? 0).toFixed(1)}%`;
    }
  });

  $("total-weight").textContent = `${total.toFixed(0)}%`;

  $("calculate-score").disabled = state.scoring || total === 0;
}

function invalidateSuitability() {
  state.scenarioVersion++;

  state.detailVersion++;

  state.scoredCandidates = [];

  state.displayedCandidates = [];

  state.selectedCandidate = null;

  state.resultScenario = null;

  if (state.suitabilityLayer) {
    state.map.removeLayer(state.suitabilityLayer);

    state.suitabilityLayer = null;
  }

  state.candidateLayers.clear();

  $("displayed-count").textContent = "—";

  $("mean-score").textContent = "—";

  $("max-score").textContent = "—";

  $("download-rankings").disabled = true;

  setEmptyTable(
    $("rankings-body"),

    "Calculate suitability to view rankings.",
  );

  $("candidate-details").replaceChildren(
    element(
      "p",

      "Select a scored candidate to view its details.",

      "help-text",
    ),
  );

  if (state.view === "suitability") {
    $("map-legend").replaceChildren();

    setStatus(
      "Scenario settings changed. Calculate suitability to update results.",
    );
  }
}

// ========================================
// 9. LOAD CANDIDATE DATA
// ========================================

async function loadInterventionData(intervention) {
  if (!state.candidateCache[intervention]) {
    const [candidates, criteria] = await Promise.all([
      getData(
        `candidates?intervention=${intervention}`,

        `candidates_${intervention}.geojson`,
      ),

      getData(
        `candidate-criteria?intervention=${intervention}`,

        `criteria_${intervention}.json`,
      ),
    ]);

    state.candidateCache[intervention] = candidates;

    state.criterionCache[intervention] = criteria;
  }

  return {
    candidates: state.candidateCache[intervention],

    criteria: state.criterionCache[intervention],
  };
}

// ========================================
// 10. LIVE POSTGIS SCORING
// ========================================

async function calculateLiveScores(
  intervention,

  weights,

  method,
) {
  return fetchJSON(`${API_BASE}/score`, {
    method: "POST",

    headers: {
      "Content-Type": "application/json",
    },

    body: JSON.stringify({
      intervention,

      weights,

      method,
    }),
  });
}

// ========================================
// 11. STATIC JAVASCRIPT SCORING
// ========================================

async function calculateStaticScores(
  intervention,

  weights,

  method,
) {
  const { candidates, criteria } = await loadInterventionData(intervention);

  const activeWeights = Object.entries(weights)

    .filter(([, weight]) => Number(weight) > 0);

  const totalWeight = activeWeights.reduce(
    (sum, [, weight]) => sum + Number(weight),

    0,
  );

  if (totalWeight <= 0) {
    throw new Error("Select at least one active criterion.");
  }

  const criterionLookup = new Map();

  criteria.forEach((row) => {
    const id = String(row.candidate_id);

    if (!criterionLookup.has(id)) {
      criterionLookup.set(id, {});
    }

    criterionLookup.get(id)[row.criterion_code] =
      row.normalized_score === null || row.normalized_score === undefined
        ? NaN
        : Number(row.normalized_score);
  });

  const features = candidates.features.map((feature) => {
    const id = String(feature.properties.candidate_id);

    const values = criterionLookup.get(id);

    if (!values) {
      throw new Error(`Missing criteria for candidate ${id}`);
    }

    for (const [code] of activeWeights) {
      if (!Number.isFinite(values[code])) {
        throw new Error(`Missing criterion ${code} for candidate ${id}`);
      }
    }

    let score;

    if (method === "wlc") {
      score =
        activeWeights.reduce(
          (sum, [code, weight]) => sum + values[code] * Number(weight),

          0,
        ) / totalWeight;
    } else if (method === "fuzzy_and") {
      score = Math.min(...activeWeights.map(([code]) => values[code]));
    } else {
      throw new Error("Invalid scoring method.");
    }

    return {
      ...feature,

      properties: {
        ...feature.properties,

        suitability_score: score,
      },
    };
  });

  features.sort(
    (a, b) =>
      Number(b.properties.suitability_score) -
        Number(a.properties.suitability_score) ||
      Number(a.properties.candidate_id) - Number(b.properties.candidate_id),
  );

  let rank = 1;

  features.forEach((feature, index) => {
    if (
      index > 0 &&
      feature.properties.suitability_score !==
        features[index - 1].properties.suitability_score
    ) {
      rank = index + 1;
    }

    feature.properties.suitability_rank = rank;
  });

  return {
    type: "FeatureCollection",

    intervention,

    method,

    candidate_count: features.length,

    features,
  };
}

async function scoreScenario(intervention, weights, method) {
  return state.mode === "live"
    ? calculateLiveScores(intervention, weights, method)
    : calculateStaticScores(intervention, weights, method);
}

// ========================================
// 12. CALCULATE SUITABILITY
// ========================================

async function calculateSuitability() {
  if (state.scoring) return;

  const weights = getActiveWeights();

  if (!Object.keys(weights).length) {
    setStatus("Select at least one active criterion.", true);

    return;
  }

  const scenario = {
    intervention: state.selectedIntervention,

    stakeholder: state.selectedStakeholder,

    method: state.selectedMethod,

    weights: { ...weights },

    normalizedWeights: normalizeWeights(weights),

    version: state.scenarioVersion,
  };

  state.scoring = true;

  updateWeightSummary();

  setStatus("Calculating suitability...");

  try {
    const result = await scoreScenario(
      scenario.intervention,

      scenario.weights,

      scenario.method,
    );

    if (scenario.version !== state.scenarioVersion) {
      return;
    }

    if (!Array.isArray(result.features)) {
      throw new Error("Invalid scoring response.");
    }

    const features = result.features;

    const scores = features.map((feature) =>
      Number(feature.properties.suitability_score),
    );

    if (scores.some((score) => !Number.isFinite(score))) {
      throw new Error("Invalid suitability score returned.");
    }

    state.scoredCandidates = features;

    state.resultScenario = scenario;

    state.selectedCandidate = null;

    state.detailVersion++;

    $("candidate-count").textContent = features.length.toLocaleString();

    $("mean-score").textContent = scores.length
      ? formatNumber(
          scores.reduce((sum, score) => sum + score, 0) / scores.length,
        )
      : "—";

    $("max-score").textContent = scores.length
      ? formatNumber(Math.max(...scores))
      : "—";

    $("candidate-details").replaceChildren(
      element(
        "p",

        "Select a candidate to examine its criterion scores.",

        "help-text",
      ),
    );

    if (state.view === "suitability") {
      renderSuitabilityMap();
    }

    console.log("Scoring results:", result);
  } catch (error) {
    console.error(error);

    if (state.view === "suitability") {
      setStatus(`Scoring error: ${error.message}`, true);
    }
  } finally {
    state.scoring = false;

    updateWeightSummary();
  }
}

// ========================================
// 13. SUITABILITY COLORS AND LEGENDS
// ========================================

function getSuitabilityColor(score) {
  if (score >= 0.8) return "#1a9850";

  if (score >= 0.6) return "#91cf60";

  if (score >= 0.4) return "#fee08b";

  if (score >= 0.2) return "#fc8d59";

  return "#d73027";
}

function renderLegend(classes) {
  const legend = $("map-legend");

  legend.replaceChildren();

  classes.forEach(([color, label]) => {
    const item = element("div", "", "legend-item");

    const swatch = element("span", "", "legend-swatch");

    swatch.style.backgroundColor = color;

    item.append(
      swatch,

      element("span", label),
    );

    legend.appendChild(item);
  });
}

function renderSuitabilityLegend() {
  renderLegend([
    ["#d73027", "Very Low (0.00–<0.20)"],

    ["#fc8d59", "Low (0.20–<0.40)"],

    ["#fee08b", "Moderate (0.40–<0.60)"],

    ["#91cf60", "High (0.60–<0.80)"],

    ["#1a9850", "Very High (0.80–1.00)"],
  ]);
}

// ========================================
// 14. SUITABILITY MAP
// ========================================

function renderSuitabilityMap() {
  if (!state.resultScenario) return;

  if (state.view !== "suitability") return;

  removeAnalysisLayers();

  const threshold = Number($("score-threshold").value);

  state.displayedCandidates = state.scoredCandidates.filter(
    (feature) => Number(feature.properties.suitability_score) >= threshold,
  );

  $("displayed-count").textContent =
    state.displayedCandidates.length.toLocaleString();

  state.suitabilityLayer = L.geoJSON(
    state.displayedCandidates,

    {
      pane: "candidatesPane",

      style: (feature) => {
        const score = Number(feature.properties.suitability_score);

        const color = getSuitabilityColor(score);

        return {
          color,

          fillColor: color,

          weight: 5,

          opacity: 0.9,

          fillOpacity: 0.65,
        };
      },

      onEachFeature: (feature, layer) => {
        const properties = feature.properties;

        const id = String(properties.candidate_id);

        state.candidateLayers.set(id, layer);

        const popup = element("div");

        popup.append(
          element(
            "strong",

            properties.candidate_name,
          ),

          element(
            "div",

            `Candidate ID: ${id}`,
          ),

          element(
            "div",

            `Suitability: ${formatNumber(properties.suitability_score)}`,
          ),

          element(
            "div",

            `Rank: ${properties.suitability_rank}`,
          ),
        );

        layer.bindPopup(popup);

        layer.on("click", () => {
          selectCandidate(id, false);
        });
      },
    },
  ).addTo(state.map);

  renderSuitabilityLegend();

  renderRankingsTable();

  const selectedStillVisible =
    state.selectedCandidate !== null &&
    state.candidateLayers.has(state.selectedCandidate);

  if (selectedStillVisible) {
    highlightCandidate(state.selectedCandidate);
  } else {
    state.selectedCandidate = null;

    state.detailVersion++;

    $("candidate-details").replaceChildren(
      element(
        "p",

        "Select a displayed candidate to view its details.",

        "help-text",
      ),
    );
  }

  $("download-rankings").disabled = state.displayedCandidates.length === 0;

  setStatus(
    `${state.displayedCandidates.length} of ` +
      `${state.scoredCandidates.length} scored candidates displayed. ` +
      `Minimum suitability: ${threshold.toFixed(2)}.`,
  );
}

// ========================================
// 15. RANKINGS TABLE
// ========================================

function renderRankingsTable() {
  const tbody = $("rankings-body");

  tbody.replaceChildren();

  if (!state.displayedCandidates.length) {
    setEmptyTable(
      tbody,

      "No candidates meet the selected threshold.",
    );

    return;
  }

  const features = [...state.displayedCandidates].sort(
    (a, b) =>
      Number(a.properties.suitability_rank) -
        Number(b.properties.suitability_rank) ||
      Number(a.properties.candidate_id) - Number(b.properties.candidate_id),
  );

  features.forEach((feature) => {
    const properties = feature.properties;

    const id = String(properties.candidate_id);

    const row = element("tr", "", "clickable-row");

    row.dataset.candidateId = id;

    row.tabIndex = 0;

    row.append(
      element("td", properties.suitability_rank),

      element(
        "td",

        `${properties.candidate_name} (#${id})`,
      ),

      element(
        "td",

        formatNumber(properties.suitability_score),

        "score-value",
      ),
    );

    row.addEventListener("click", () => {
      selectCandidate(id, true);
    });

    row.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();

        selectCandidate(id, true);
      }
    });

    tbody.appendChild(row);
  });
}

function highlightCandidate(id) {
  $("rankings-body")
    .querySelectorAll("tr")
    .forEach((row) => {
      row.classList.toggle(
        "selected-row",

        row.dataset.candidateId === id,
      );
    });

  if (state.suitabilityLayer) {
    state.suitabilityLayer.resetStyle();
  }

  const layer = state.candidateLayers.get(id);

  if (layer) {
    layer.setStyle({
      color: "#0f172a",

      weight: 7,

      opacity: 1,
    });

    layer.bringToFront();
  }
}

async function selectCandidate(id, zoom = true) {
  id = String(id);

  const feature = state.displayedCandidates.find(
    (item) => String(item.properties.candidate_id) === id,
  );

  if (!feature) return;

  state.selectedCandidate = id;

  highlightCandidate(id);

  const layer = state.candidateLayers.get(id);

  if (layer && zoom) {
    state.map.fitBounds(layer.getBounds(), {
      padding: [50, 50],

      maxZoom: 18,
    });

    layer.openPopup();
  }

  await renderCandidateDetails(feature);
}

// ========================================
// 16. CANDIDATE DETAILS
// ========================================

async function renderCandidateDetails(feature) {
  const container = $("candidate-details");

  const scenario = state.resultScenario;

  if (!scenario) return;

  const requestVersion = ++state.detailVersion;

  const properties = feature.properties;

  container.replaceChildren(
    element("p", "Loading candidate criteria...", "help-text"),
  );

  try {
    const { criteria } = await loadInterventionData(scenario.intervention);

    if (
      requestVersion !== state.detailVersion ||
      state.resultScenario !== scenario
    ) {
      return;
    }

    const rows = criteria.filter(
      (row) => String(row.candidate_id) === String(properties.candidate_id),
    );

    const metadata = state.criteria

      .filter((item) => item.intervention_id === scenario.intervention)

      .sort((a, b) => Number(a.display_order) - Number(b.display_order));

    const lookup = new Map(rows.map((row) => [row.criterion_code, row]));

    container.replaceChildren();

    container.appendChild(element("h3", properties.candidate_name));

    const summary = element("div", "", "detail-grid");

    summary.append(
      createDetailItem(
        "Candidate ID",

        properties.candidate_id,
      ),

      createDetailItem(
        "Suitability",

        formatNumber(properties.suitability_score),
      ),

      createDetailItem(
        "Original Rank",

        properties.suitability_rank,
      ),

      createDetailItem(
        "Source Type",

        properties.source_type,
      ),

      createDetailItem(
        "Source ID",

        properties.source_id,
      ),

      createDetailItem(
        "Decision Method",

        getMethodName(scenario.method),
      ),
    );

    container.appendChild(summary);

    container.appendChild(
      element(
        "p",

        `Stakeholder scenario: ${getStakeholderName(scenario.stakeholder)}. ` +
          "Weights reflect the settings used when suitability was calculated.",

        "help-text",
      ),
    );

    const tableRows = metadata.map((criterion) => {
      const code = criterion.criterion_code;

      const row = lookup.get(code);

      const weight = scenario.normalizedWeights[code] || 0;

      const raw = row?.raw_value;

      const normalized = row?.normalized_score;

      const contribution =
        scenario.method === "wlc" &&
        normalized !== null &&
        normalized !== undefined
          ? (Number(normalized) * weight) / 100
          : null;

      return [
        criterion.criterion_name,

        formatRaw(raw),

        criterion.measurement_unit || "—",

        normalized === null || normalized === undefined
          ? "—"
          : createScoreBar(normalized),

        `${weight.toFixed(1)}%`,

        weight > 0 ? "Active" : "Inactive",

        formatNumber(contribution),
      ];
    });

    container.appendChild(
      createTable(
        [
          "Criterion",

          "Raw Value",

          "Unit",

          "Normalized Score",

          "Weight",

          "Status",

          "WLC Contribution",
        ],

        tableRows,
      ),
    );

    if (scenario.method === "fuzzy_and") {
      const active = rows.filter(
        (row) =>
          scenario.weights[row.criterion_code] > 0 &&
          row.normalized_score !== null &&
          row.normalized_score !== undefined,
      );

      if (active.length) {
        const minimum = Math.min(
          ...active.map((row) => Number(row.normalized_score)),
        );

        const limitingCriteria = active

          .filter((row) => Number(row.normalized_score) === minimum)

          .map(
            (row) =>
              metadata.find(
                (item) => item.criterion_code === row.criterion_code,
              )?.criterion_name || row.criterion_code,
          );

        container.appendChild(
          element(
            "div",

            `Limiting criteria: ${limitingCriteria.join(", ")}. ` +
              `Minimum normalized score: ${formatNumber(minimum)}.`,

            "notice",
          ),
        );
      }
    }

    container.appendChild(
      element(
        "p",

        "Criterion measurements are screening indicators. " +
          "A high suitability score does not establish engineering feasibility.",

        "help-text",
      ),
    );
  } catch (error) {
    if (requestVersion === state.detailVersion) {
      container.replaceChildren(
        element(
          "p",

          `Unable to load candidate details: ${error.message}`,

          "error-message",
        ),
      );
    }
  }
}

// ========================================
// 17. CSV EXPORT
// ========================================

function escapeCSV(value) {
  let text = String(value ?? "");

  // Protect spreadsheet applications from formula injection.

  if (/^[=+\-@\t\r]/.test(text)) {
    text = "'" + text;
  }

  return `"${text.replace(/"/g, '""')}"`;
}

function downloadRankings() {
  const scenario = state.resultScenario;

  if (!scenario || !state.displayedCandidates.length) return;

  const headers = [
    "candidate_id",

    "intervention",

    "stakeholder",

    "method",

    "candidate_name",

    "source_id",

    "source_type",

    "suitability_rank",

    "suitability_score",

    "minimum_threshold",

    "criterion_weights",
  ];

  const rows = state.displayedCandidates.map((feature) => {
    const p = feature.properties;

    return [
      p.candidate_id,

      scenario.intervention,

      scenario.stakeholder,

      scenario.method,

      p.candidate_name,

      p.source_id,

      p.source_type,

      p.suitability_rank,

      p.suitability_score,

      $("score-threshold").value,

      JSON.stringify(scenario.weights),
    ];
  });

  const csv = [headers, ...rows]

    .map((row) => row.map(escapeCSV).join(","))

    .join("\n");

  const blob = new Blob([csv], {
    type: "text/csv;charset=utf-8;",
  });

  const url = URL.createObjectURL(blob);

  const link = element("a");

  link.href = url;

  link.download = `canarsie_${scenario.intervention}_${scenario.stakeholder}_${scenario.method}.csv`;

  document.body.appendChild(link);

  link.click();

  link.remove();

  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ========================================
// 18. SUITABILITY EVENT LISTENERS
// ========================================

function initializeSuitabilityControls() {
  $("reset-weights").addEventListener("click", () => {
    loadScenarioWeights();
  });

  $("calculate-score").addEventListener(
    "click",

    calculateSuitability,
  );

  $("download-rankings").addEventListener(
    "click",

    downloadRankings,
  );

  $("score-threshold").addEventListener("input", () => {
    $("threshold-value").textContent = Number(
      $("score-threshold").value,
    ).toFixed(2);

    if (state.resultScenario) {
      renderSuitabilityMap();
    }
  });
}

// ========================================
// 19. STAKEHOLDER COMPARISON CONTROLS
// ========================================

function initializeComparisonControls() {
  const container = $("comparison-controls");

  container.replaceChildren();

  const interventionOptions = state.interventions.map((item) => ({
    value: item.intervention_id,

    label: `${item.intervention_id}. ${item.intervention_name}`,
  }));

  const stakeholderOptions = state.stakeholders.map((item) => ({
    value: item.stakeholder_code,

    label: item.stakeholder_name,
  }));

  const grid = element("div", "", "control-grid");

  const intervention = makeSelect(
    "comparison-intervention",

    interventionOptions,

    "A",
  );

  const stakeholderA = makeSelect(
    "comparison-stakeholder-a",

    stakeholderOptions,

    "nyc_dep",
  );

  const stakeholderB = makeSelect(
    "comparison-stakeholder-b",

    stakeholderOptions,

    "residents",
  );

  const method = makeSelect(
    "comparison-method",

    [
      {
        value: "wlc",

        label: "Weighted Linear Combination",
      },

      {
        value: "fuzzy_and",

        label: "Fuzzy AND",
      },
    ],

    "wlc",
  );

  const topN = makeSelect(
    "comparison-top-n",

    [
      { value: "5", label: "Top 5" },

      { value: "10", label: "Top 10" },

      { value: "20", label: "Top 20" },
    ],

    "10",
  );

  grid.append(
    labeledControl("Intervention", intervention),

    labeledControl("Decision Method", method),

    labeledControl("Stakeholder A", stakeholderA),

    labeledControl("Stakeholder B", stakeholderB),

    labeledControl("Ranking Cutoff", topN),
  );

  const button = element(
    "button",

    "Compare Stakeholders",

    "primary-button",
  );

  button.id = "run-comparison";

  button.addEventListener("click", calculateComparison);

  container.append(grid, button);

  [intervention, stakeholderA, stakeholderB, method, topN].forEach(
    (control) => {
      control.addEventListener("change", () => {
        state.comparisonVersion++;

        state.comparisonResult = null;

        $("comparison-results").replaceChildren(
          element(
            "p",

            "Comparison settings changed. Run the comparison again.",

            "help-text",
          ),
        );

        if (state.view === "comparison") {
          removeAnalysisLayers();

          setStatus("Select Compare Stakeholders to update the map.");
        }
      });
    },
  );
}

// ========================================
// 20. CALCULATE STAKEHOLDER COMPARISON
// ========================================

async function calculateComparison() {
  const container = $("comparison-results");

  const button = $("run-comparison");

  const version = ++state.comparisonVersion;

  const intervention = $("comparison-intervention").value;

  const stakeholderA = $("comparison-stakeholder-a").value;

  const stakeholderB = $("comparison-stakeholder-b").value;

  const method = $("comparison-method").value;

  const topN = Number($("comparison-top-n").value);

  if (stakeholderA === stakeholderB) {
    container.replaceChildren(
      element(
        "p",

        "Select two different stakeholder perspectives.",

        "error-message",
      ),
    );

    return;
  }

  button.disabled = true;

  container.replaceChildren(
    element("p", "Calculating stakeholder scenarios..."),
  );

  try {
    const weightsA = getPresetWeights(
      intervention,

      stakeholderA,
    );

    const weightsB = getPresetWeights(
      intervention,

      stakeholderB,
    );

    const [resultA, resultB] = await Promise.all([
      scoreScenario(intervention, weightsA, method),

      scoreScenario(intervention, weightsB, method),
    ]);

    if (version !== state.comparisonVersion) return;

    const lookupB = new Map(
      resultB.features.map((feature) => [
        String(feature.properties.candidate_id),

        feature.properties,
      ]),
    );

    const merged = resultA.features.map((feature) => {
      const a = feature.properties;

      const b = lookupB.get(String(a.candidate_id));

      if (!b) {
        throw new Error(`Candidate ${a.candidate_id} missing from comparison.`);
      }

      const scoreA = Number(a.suitability_score);

      const scoreB = Number(b.suitability_score);

      return {
        ...feature,

        properties: {
          ...a,

          score_a: scoreA,

          score_b: scoreB,

          rank_a: Number(a.suitability_rank),

          rank_b: Number(b.suitability_rank),

          difference: scoreA - scoreB,
        },
      };
    });

    const topA = merged.filter((feature) => feature.properties.rank_a <= topN);

    const topB = merged.filter((feature) => feature.properties.rank_b <= topN);

    const overlap = merged.filter(
      (feature) =>
        feature.properties.rank_a <= topN && feature.properties.rank_b <= topN,
    );

    const unionCount = topA.length + topB.length - overlap.length;

    const jaccard = unionCount ? overlap.length / unionCount : 0;

    const meanDifference = merged.length
      ? merged.reduce(
          (sum, feature) => sum + Math.abs(feature.properties.difference),

          0,
        ) / merged.length
      : 0;

    state.comparisonResult = {
      intervention,

      stakeholderA,

      stakeholderB,

      method,

      topN,

      weightsA,

      weightsB,

      merged,

      topA,

      topB,

      overlap,

      jaccard,

      meanDifference,
    };

    renderComparisonResults();

    if (state.view === "comparison") {
      renderComparisonMap();
    }
  } catch (error) {
    console.error(error);

    if (version === state.comparisonVersion) {
      container.replaceChildren(
        element(
          "p",

          `Comparison error: ${error.message}`,

          "error-message",
        ),
      );
    }
  } finally {
    button.disabled = false;
  }
}

// ========================================
// 21. COMPARISON RESULTS
// ========================================

function renderComparisonResults() {
  const result = state.comparisonResult;

  if (!result) return;

  const container = $("comparison-results");

  container.replaceChildren();

  const nameA = getStakeholderName(result.stakeholderA);

  const nameB = getStakeholderName(result.stakeholderB);

  const summary = element("div", "", "comparison-summary");

  summary.append(
    createMetric(
      "Shared Priority Candidates",

      result.overlap.length,
    ),

    createMetric(
      "Jaccard Overlap",

      `${(result.jaccard * 100).toFixed(1)}%`,
    ),

    createMetric(
      "Mean Absolute Score Difference",

      formatNumber(result.meanDifference),
    ),
  );

  container.appendChild(summary);

  container.appendChild(
    element(
      "p",

      `${nameA}: ${result.topA.length} priority candidates. ` +
        `${nameB}: ${result.topB.length} priority candidates. ` +
        `The cutoff includes all candidates with rank ≤ ${result.topN}, including ties.`,

      "help-text",
    ),
  );

  const weightsSection = element("div", "", "result-section");

  weightsSection.appendChild(element("h3", "Stakeholder Weight Comparison"));

  const criteria = state.criteria.filter(
    (item) => item.intervention_id === result.intervention,
  );

  const normalizedA = normalizeWeights(result.weightsA);

  const normalizedB = normalizeWeights(result.weightsB);

  weightsSection.appendChild(
    createTable(
      ["Criterion", nameA, nameB],

      criteria.map((criterion) => [
        criterion.criterion_name,

        `${(normalizedA[criterion.criterion_code] || 0).toFixed(1)}%`,

        `${(normalizedB[criterion.criterion_code] || 0).toFixed(1)}%`,
      ]),
    ),
  );

  container.appendChild(weightsSection);

  const tables = element("div", "", "comparison-tables");

  [
    [nameA, result.topA, "rank_a", "score_a"],

    [nameB, result.topB, "rank_b", "score_b"],
  ].forEach(([name, features, rankKey, scoreKey]) => {
    const section = element("div");

    section.appendChild(element("h3", `${name} — Priority Candidates`));

    const sorted = [...features].sort(
      (a, b) => a.properties[rankKey] - b.properties[rankKey],
    );

    section.appendChild(
      createTable(
        ["Rank", "Candidate", "Score"],

        sorted.map((feature) => [
          feature.properties[rankKey],

          `${feature.properties.candidate_name} (#${feature.properties.candidate_id})`,

          formatNumber(feature.properties[scoreKey]),
        ]),
      ),
    );

    tables.appendChild(section);
  });

  container.appendChild(tables);

  const overlapSection = element("div", "", "result-section");

  overlapSection.appendChild(element("h3", "Shared Priority Locations"));

  if (result.overlap.length) {
    overlapSection.appendChild(
      createTable(
        ["Candidate", `${nameA} Rank`, `${nameB} Rank`],

        result.overlap.map((feature) => [
          `${feature.properties.candidate_name} (#${feature.properties.candidate_id})`,

          feature.properties.rank_a,

          feature.properties.rank_b,
        ]),
      ),
    );
  } else {
    overlapSection.appendChild(
      element(
        "p",

        "No shared candidates at the selected ranking cutoff.",
      ),
    );
  }

  container.appendChild(overlapSection);

  const disagreementSection = element(
    "div",

    "",

    "result-section",
  );

  disagreementSection.appendChild(
    element("h3", "Largest Suitability Differences"),
  );

  const disagreements = [...result.merged]

    .sort(
      (a, b) =>
        Math.abs(b.properties.difference) - Math.abs(a.properties.difference),
    )

    .slice(0, 10);

  disagreementSection.appendChild(
    createTable(
      ["Candidate", nameA, nameB, "Difference (A − B)"],

      disagreements.map((feature) => [
        `${feature.properties.candidate_name} (#${feature.properties.candidate_id})`,

        formatNumber(feature.properties.score_a),

        formatNumber(feature.properties.score_b),

        formatNumber(feature.properties.difference),
      ]),
    ),
  );

  container.appendChild(disagreementSection);

  container.appendChild(
    element(
      "div",

      "Agreement and disagreement are based on modeled weight presets, " +
        "not actual stakeholder votes or surveyed preferences.",

      "notice",
    ),
  );
}

// ========================================
// 22. COMPARISON MAP
// ========================================

function renderComparisonMap() {
  const result = state.comparisonResult;

  if (!result || state.view !== "comparison") return;

  removeAnalysisLayers();

  const nameA = getStakeholderName(result.stakeholderA);

  const nameB = getStakeholderName(result.stakeholderB);

  const intervention = getIntervention(result.intervention);

  $("map-title").textContent =
    `${intervention.intervention_name} — Stakeholder Comparison`;

  function getCategory(properties) {
    const inA = properties.rank_a <= result.topN;

    const inB = properties.rank_b <= result.topN;

    if (inA && inB) return "both";

    if (inA) return "a";

    if (inB) return "b";

    return "neither";
  }

  const colors = {
    both: "#7c3aed",

    a: "#2563eb",

    b: "#ea580c",

    neither: "#cbd5e1",
  };

  state.comparisonLayer = L.geoJSON(result.merged, {
    pane: "candidatesPane",

    style: (feature) => {
      const category = getCategory(feature.properties);

      return {
        color: colors[category],

        fillColor: colors[category],

        weight: category === "neither" ? 2 : 6,

        opacity: category === "neither" ? 0.35 : 0.95,

        fillOpacity: category === "neither" ? 0.15 : 0.65,
      };
    },

    onEachFeature: (feature, layer) => {
      const p = feature.properties;

      const popup = element("div");

      popup.append(
        element("strong", p.candidate_name),

        element("div", `Candidate ID: ${p.candidate_id}`),

        element(
          "div",

          `${nameA}: ${formatNumber(p.score_a)} (Rank ${p.rank_a})`,
        ),

        element(
          "div",

          `${nameB}: ${formatNumber(p.score_b)} (Rank ${p.rank_b})`,
        ),

        element(
          "div",

          `Difference: ${formatNumber(p.difference)}`,
        ),
      );

      layer.bindPopup(popup);
    },
  }).addTo(state.map);

  renderLegend([
    [colors.both, "Shared Priority"],

    [colors.a, `${nameA} Only`],

    [colors.b, `${nameB} Only`],

    [colors.neither, "Outside Priority Cutoff"],
  ]);

  setStatus(
    `${result.overlap.length} shared priority candidates. ` +
      `Jaccard overlap: ${(result.jaccard * 100).toFixed(1)}%.`,
  );
}

// ========================================
// 23. CONSENSUS CONTROLS
// ========================================

function initializeConsensusControls() {
  const container = $("consensus-controls");

  container.replaceChildren();

  const grid = element("div", "", "control-grid");

  const type = makeSelect(
    "consensus-type",

    [
      {
        value: "consensus",

        label: "Street Intervention Consensus",
      },

      {
        value: "clusters",

        label: "Integrated Intervention Clusters",
      },
    ],

    "consensus",
  );

  const minimum = makeSelect(
    "consensus-minimum",

    [
      { value: "0", label: "All Candidates" },

      { value: "1", label: "At Least 1 Stakeholder" },

      { value: "2", label: "At Least 2 Stakeholders" },

      { value: "3", label: "At Least 3 Stakeholders" },

      { value: "4", label: "At Least 4 Stakeholders" },

      { value: "5", label: "All 5 Stakeholders" },
    ],

    "2",
  );

  grid.append(
    labeledControl("Analysis Layer", type),

    labeledControl("Minimum Supporting Stakeholders", minimum),
  );

  const button = element(
    "button",

    "Load Consensus Analysis",

    "primary-button",
  );

  button.id = "load-consensus";

  button.addEventListener("click", loadConsensus);

  container.append(grid, button);

  container.appendChild(
    element(
      "p",

      "Consensus and cluster layers use the original modeled " +
        "stakeholder presets and WLC results. They do not change " +
        "when custom suitability weights are edited.",

      "notice",
    ),
  );

  type.addEventListener("change", loadConsensus);

  minimum.addEventListener("change", () => {
    if (state.view === "consensus") {
      renderConsensus();
    }
  });
}

// ========================================
// 24. LOAD CONSENSUS DATA
// ========================================

async function loadConsensus() {
  const version = ++state.consensusVersion;

  const type = $("consensus-type").value;

  const button = $("load-consensus");

  button.disabled = true;

  try {
    if (type === "consensus" && !state.consensusData) {
      state.consensusData = await getData(
        "consensus",

        "consensus.geojson",
      );
    }

    if (type === "clusters" && !state.clusterData) {
      state.clusterData = await getData(
        "clusters",

        "clusters.geojson",
      );
    }

    if (version === state.consensusVersion && state.view === "consensus") {
      renderConsensus();
    }
  } catch (error) {
    if (version === state.consensusVersion) {
      $("consensus-results").replaceChildren(
        element(
          "p",

          `Consensus loading error: ${error.message}`,

          "error-message",
        ),
      );
    }
  } finally {
    button.disabled = false;
  }
}

// ========================================
// 25. CONSENSUS COLORS
// ========================================

function getConsensusColor(count) {
  if (count >= 5) return "#166534";

  if (count >= 3) return "#0d9488";

  if (count === 2) return "#f59e0b";

  if (count === 1) return "#94a3b8";

  return "#cbd5e1";
}

function getClusterColor(type) {
  const text = String(type || "").toLowerCase();

  if (text.includes("integrated")) {
    return "#7c3aed";
  }

  if (text.includes("infiltration")) {
    return "#2563eb";
  }

  if (text.includes("open space")) {
    return "#16a34a";
  }

  return "#ea580c";
}

// ========================================
// 26. CONSENSUS AND CLUSTER MAP
// ========================================

function renderConsensus() {
  if (state.view !== "consensus") return;

  const type = $("consensus-type").value;

  const minimum = Number($("consensus-minimum").value);

  const data = type === "consensus" ? state.consensusData : state.clusterData;

  if (!data) return;

  removeAnalysisLayers();

  const features = data.features.filter(
    (feature) => Number(feature.properties.supporting_stakeholders) >= minimum,
  );

  $("map-title").textContent =
    type === "consensus"
      ? "Cross-Intervention Street Consensus"
      : "Integrated Intervention Clusters";

  state.consensusLayer = L.geoJSON(features, {
    pane: "candidatesPane",

    style: (feature) => {
      const p = feature.properties;

      const color =
        type === "consensus"
          ? getConsensusColor(Number(p.supporting_stakeholders))
          : getClusterColor(p.cluster_type);

      return {
        color,

        fillColor: color,

        weight: Number(p.supporting_stakeholders) >= 2 ? 7 : 3,

        opacity: 0.95,

        fillOpacity: 0.65,
      };
    },

    onEachFeature: (feature, layer) => {
      const p = feature.properties;

      const popup = element("div");

      popup.append(
        element("strong", p.full_street_name),

        element("div", `Street ID: ${p.street_id}`),

        element(
          "div",

          `Supporting stakeholders: ${p.supporting_stakeholders} of 5`,
        ),

        element(
          "div",

          `Consensus class: ${p.consensus_class}`,
        ),

        element(
          "div",

          `Top-10 placements: ${p.total_top_10_placements}`,
        ),
      );

      if (type === "consensus") {
        popup.appendChild(
          element(
            "div",

            `Supporting groups: ${formatGroups(p.supporting_groups)}`,
          ),
        );
      } else {
        popup.append(
          element(
            "div",

            `Cluster type: ${p.cluster_type}`,
          ),

          element(
            "div",

            `Supported infiltration sites: ${p.supported_infiltration_sites}`,
          ),

          element(
            "div",

            `Supported open-space sites: ${p.supported_open_space_sites}`,
          ),
        );
      }

      layer.bindPopup(popup);
    },
  }).addTo(state.map);

  if (type === "consensus") {
    renderLegend([
      ["#166534", "Universal Consensus (5)"],

      ["#0d9488", "Majority Consensus (3–4)"],

      ["#f59e0b", "Partial Consensus (2)"],

      ["#94a3b8", "Single Stakeholder (1)"],

      ["#cbd5e1", "No Multi-Intervention Consensus (0)"],
    ]);
  } else {
    renderLegend([
      ["#7c3aed", "Integrated Street and Site"],

      ["#2563eb", "Street and Infiltration"],

      ["#16a34a", "Street and Open Space"],

      ["#ea580c", "Street-Focused Priority"],
    ]);
  }

  renderConsensusResults(data.features, features, type);

  setStatus(
    `${features.length} of ${data.features.length} locations displayed.`,
  );
}

function formatGroups(groups) {
  if (Array.isArray(groups)) {
    return groups.join(", ");
  }

  return groups ?? "—";
}

// ========================================
// 27. CONSENSUS RESULTS
// ========================================

function renderConsensusResults(allFeatures, features, type) {
  const container = $("consensus-results");

  container.replaceChildren();

  const summary = element("div", "", "comparison-summary");

  const majority = allFeatures.filter(
    (feature) => Number(feature.properties.supporting_stakeholders) >= 3,
  ).length;

  const shared = allFeatures.filter(
    (feature) => Number(feature.properties.supporting_stakeholders) >= 2,
  ).length;

  summary.append(
    createMetric("Displayed Locations", features.length),

    createMetric("Multi-Stakeholder Locations", shared),

    createMetric("Majority or Universal Consensus", majority),
  );

  container.appendChild(summary);

  if (!features.length) {
    container.appendChild(
      element(
        "p",

        "No locations meet the selected stakeholder threshold.",
      ),
    );

    return;
  }

  const sorted = [...features].sort(
    (a, b) =>
      Number(b.properties.supporting_stakeholders) -
        Number(a.properties.supporting_stakeholders) ||
      Number(b.properties.total_top_10_placements) -
        Number(a.properties.total_top_10_placements),
  );

  const headers =
    type === "consensus"
      ? [
          "Street",

          "Supporting Stakeholders",

          "Top-10 Placements",

          "Consensus Class",

          "Supporting Groups",
        ]
      : [
          "Street",

          "Supporting Stakeholders",

          "Infiltration Sites",

          "Open-Space Sites",

          "Cluster Type",
        ];

  const rows = sorted.map((feature) => {
    const p = feature.properties;

    const button = element(
      "button",

      `${p.full_street_name} (#${p.street_id})`,

      "secondary-button",
    );

    button.addEventListener("click", () => {
      state.consensusLayer?.eachLayer((layer) => {
        if (
          String(layer.feature.properties.street_id) === String(p.street_id)
        ) {
          state.map.fitBounds(layer.getBounds(), {
            padding: [50, 50],

            maxZoom: 18,
          });

          layer.openPopup();
        }
      });
    });

    if (type === "consensus") {
      return [
        button,

        `${p.supporting_stakeholders}/5`,

        p.total_top_10_placements,

        p.consensus_class,

        formatGroups(p.supporting_groups),
      ];
    }

    return [
      button,

      `${p.supporting_stakeholders}/5`,

      p.supported_infiltration_sites,

      p.supported_open_space_sites,

      p.cluster_type,
    ];
  });

  container.appendChild(createTable(headers, rows));

  container.appendChild(
    element(
      "div",

      "Consensus identifies modeled agreement across intervention " +
        "rankings. It does not demonstrate that infrastructure can " +
        "be installed together or that stakeholders have approved a proposal.",

      "notice",
    ),
  );
}

// ========================================
// 28. METHODOLOGY
// ========================================

function renderMethodology() {
  const container = $("methodology-content");

  // All HTML below is fixed application text.
  // External dataset values are not inserted into this HTML.

  container.innerHTML = `

        <h3>1. Project Purpose</h3>

        <p>

            This Spatial Decision Support System explores the spatial

            conflict between flood mitigation needs, infrastructure

            feasibility, and competing stakeholder interests in

            Canarsie, Brooklyn.

        </p>

        <p>

            Rather than identifying one universally optimal solution,

            the system supports communication, comparison, and

            negotiation among stakeholders.

        </p>


        <h3>2. Study Area and Data</h3>

        <p>

            The analysis uses spatial datasets clipped or otherwise

            restricted to the Canarsie study area.

        </p>

        <ul>

            <li>311 street flooding complaints, 2020–2026.</li>

            <li>NYC DEP green infrastructure assets.</li>

            <li>Catch basin locations.</li>

            <li>Street centerlines and roadway characteristics.</li>

            <li>Parking regulation and curb-use information.</li>

            <li>PLUTO parcel and land-use information.</li>

            <li>Sidewalks, curbs, and parks properties.</li>

            <li>NYC land-cover data from 2017.</li>

        </ul>

        <p>

            Spatial analysis was conducted using EPSG:2263,

            NAD83 / New York Long Island, in US survey feet.

            Web map geometries are transformed to EPSG:4326.

        </p>


        <h3>3. Flood Mitigation Alternatives</h3>

        <p>

            Five intervention types are evaluated using

            intervention-specific eligibility rules and criteria.

        </p>

        <div id="methodology-interventions"></div>


        <h3>4. Candidate Screening</h3>

        <p>

            Street-based interventions evaluate roadway segments

            associated with reported flooding. Permeable pavement

            screening additionally considers parking-lane availability.

        </p>

        <p>

            Underground infiltration basin candidates are screened

            using parcel land use, proximity to reported flooding,

            parcel area, and potential unbuilt area.

        </p>

        <p>

            Open-space green infrastructure candidates are screened

            using available open-space geometry, potential installation

            area, and proximity to reported flooding.

        </p>

        <p>

            These screening rules identify locations for further

            investigation rather than confirming construction feasibility.

        </p>


        <h3>5. Stakeholder Perspectives</h3>

        <ul>

            <li>NYC Department of Environmental Protection.</li>

            <li>NYC Department of Transportation.</li>

            <li>Flood-affected residents.</li>

            <li>Local businesses.</li>

            <li>Community and environmental organizations.</li>

        </ul>

        <p>

            Each stakeholder perspective is represented by a modeled

            set of criterion weights and intervention preferences.

            These presets are analytical assumptions rather than

            results of stakeholder interviews or surveys.

        </p>


        <h3>6. Criterion Categories</h3>

        <ul>

            <li>

                <strong>Flood Mitigation Need:</strong>

                indicators of reported flooding and infrastructure gaps.

            </li>

            <li>

                <strong>Implementation Feasibility:</strong>

                spatial and physical screening characteristics.

            </li>

            <li>

                <strong>Stakeholder Impact:</strong>

                potential conflicts involving parking, curb uses,

                recreation, and other existing activities.

            </li>

        </ul>


        <h3>7. Criterion Standardization</h3>

        <p>

            Raw measurements are converted to standardized

            suitability scores between zero and one using

            criterion-specific bounds and scoring directions.

        </p>

        <div class="formula">

            Maximize: s = clamp((x − L) / (U − L), 0, 1)

        </div>

        <div class="formula">

            Minimize: s = 1 − clamp((x − L) / (U − L), 0, 1)

        </div>

        <p>

            Here, x is the raw measurement, L is the lower bound,

            and U is the upper bound. Binary criteria are standardized

            according to their defined scoring rules.

        </p>

        <p>

            A score of one indicates stronger performance according

            to the modeled criterion, not certainty of successful

            infrastructure implementation.

        </p>


        <h3>8. Weighted Linear Combination</h3>

        <div class="formula">

            S = Σ(wᵢ × sᵢ) / Σwᵢ

        </div>

        <p>

            WLC combines active standardized criterion scores

            using their relative weights.

        </p>

        <p>

            It is a compensatory method: strong performance on

            one criterion may compensate for weaker performance

            on another.

        </p>


        <h3>9. Fuzzy AND</h3>

        <div class="formula">

            S = min(s₁, s₂, ..., sₙ)

        </div>

        <p>

            Fuzzy AND uses the lowest standardized score among

            active criteria.

        </p>

        <p>

            It is non-compensatory. Increasing the magnitude of

            an already positive weight does not change the result.

            Weights determine which criteria are active.

        </p>


        <h3>10. Network-Based Drainage Accessibility</h3>

        <p>

            The street network and catch basin locations were used

            with pgRouting to estimate network-based proximity

            to drainage infrastructure.

        </p>

        <p>

            Network distance represents an accessibility proxy,

            not hydraulic connectivity, stormwater flow direction,

            drainage capacity, or sewer condition.

        </p>


        <h3>11. Stakeholder Comparison</h3>

        <p>

            Stakeholder comparisons evaluate the same intervention

            under two predefined stakeholder weight scenarios.

        </p>

        <p>

            Shared priority locations are candidates appearing

            within both selected ranking cutoffs.

        </p>

        <div class="formula">

            Jaccard overlap = |A ∩ B| / |A ∪ B|

        </div>

        <p>

            Ranking cutoffs include tied ranks. Therefore, a

            top-10 cutoff can contain more than ten candidates.

        </p>


        <h3>12. Cross-Intervention Consensus</h3>

        <p>

            The precomputed consensus layer compares the three

            street-based interventions: curbside rain gardens,

            permeable pavement, and expanded sewer and drainage.

        </p>

        <p>

            A stakeholder supports a street in this analysis when

            it appears within that stakeholder's top-10 ranking

            for at least two of the street-based interventions.

        </p>

        <ul>

            <li>Universal consensus: five stakeholders.</li>

            <li>Majority consensus: three or four stakeholders.</li>

            <li>Partial consensus: two stakeholders.</li>

            <li>Single stakeholder support: one stakeholder.</li>

            <li>No multi-intervention consensus: zero stakeholders.</li>

        </ul>

        <p>

            Consensus is calculated from predefined WLC scenarios.

            Scores are not averaged across different interventions.

        </p>


        <h3>13. Integrated Intervention Clusters</h3>

        <p>

            Street locations with multi-stakeholder consensus

            are examined in relation to nearby prioritized

            infiltration basin and open-space candidates.

        </p>

        <p>

            The exploratory proximity thresholds are 250 feet

            for infiltration basin sites and 1,000 feet for

            open-space sites.

        </p>

        <p>

            Associated sites must satisfy the precomputed

            stakeholder priority conditions. Proximity does not

            establish hydraulic connectivity or combined

            engineering feasibility.

        </p>


        <h3>14. Data and Analytical Limitations</h3>

        <ul>

            <li>

                311 complaints represent reported flooding,

                not complete flood extent, depth, or frequency.

            </li>

            <li>

                Reporting behavior may differ across locations

                and population groups.

            </li>

            <li>

                The 2017 land-cover dataset may not represent

                current surface conditions.

            </li>

            <li>

                Tree canopy may obscure underlying surfaces.

            </li>

            <li>

                Green infrastructure records may include

                assets with different implementation statuses.

            </li>

            <li>

                Catch basin locations do not provide verified

                drainage capacity or pipe condition.

            </li>

            <li>

                Parking regulations are indicators of curb use,

                not direct measurements of parking occupancy.

            </li>

            <li>

                Potential unbuilt area does not confirm

                underground construction availability.

            </li>

            <li>

                Soil infiltration, groundwater conditions,

                underground utilities, construction costs,

                and detailed engineering requirements are

                not fully represented.

            </li>

            <li>

                Stakeholder weights and preferences are modeled

                assumptions and require stakeholder validation.

            </li>

            <li>

                Suitability color intervals are visualization

                categories, not validated engineering thresholds.

            </li>

        </ul>


        <h3>15. System Architecture</h3>

        <p>

            The system uses PostgreSQL, PostGIS, and pgRouting

            for spatial data management and analysis.

            A Flask REST API provides access to metadata,

            candidate geometries, criterion measurements,

            and scoring functions through a read-only

            database connection.

        </p>

        <p>

            The Leaflet frontend supports two deployment modes:

        </p>

        <ul>

            <li>

                <strong>Live mode:</strong>

                suitability calculations are performed using

                the PostgreSQL/PostGIS backend.

            </li>

            <li>

                <strong>Static mode:</strong>

                exported GeoJSON and JSON datasets are loaded

                into the browser, where JavaScript calculates

                suitability without a database connection.

            </li>

        </ul>

        <p>

            Static deployment allows the SDSS to operate on

            GitHub Pages. Static datasets must be regenerated

            when the underlying database analysis changes.

        </p>


        <h3>16. Data Sources</h3>

        <ul>

            <li>

                <a href="https://opendata.cityofnewyork.us/"

                   target="_blank"

                   rel="noopener noreferrer">

                    NYC Open Data

                </a>

            </li>

            <li>

                <a href="https://www.nyc.gov/site/planning/index.page"

                   target="_blank"

                   rel="noopener noreferrer">

                    NYC Department of City Planning

                </a>

            </li>

            <li>

                <a href="https://www.nyc.gov/site/dep/index.page"

                   target="_blank"

                   rel="noopener noreferrer">

                    NYC Department of Environmental Protection

                </a>

            </li>

            <li>

                <a href="https://www.nyc.gov/html/dot/html/home/home.shtml"

                   target="_blank"

                   rel="noopener noreferrer">

                    NYC Department of Transportation

                </a>

            </li>

            <li>

                <a href="https://www.nycgovparks.org/"

                   target="_blank"

                   rel="noopener noreferrer">

                    NYC Parks

                </a>

            </li>

        </ul>

        <div class="notice">

            This SDSS is an exploratory academic decision support

            tool. Results should be interpreted alongside

            stakeholder consultation, engineering assessments,

            field verification, and additional environmental data.

        </div>

    `;

  $("methodology-interventions").appendChild(
    createTable(
      ["Intervention", "Candidate Type", "Eligible Candidates", "Criteria"],

      state.interventions.map((item) => [
        `${item.intervention_id}. ${item.intervention_name}`,

        item.source_type,

        item.candidate_count,

        item.criterion_count,
      ]),
    ),
  );
}

// ========================================
// 29. DASHBOARD NAVIGATION
// ========================================

function initializeNavigation() {
  document.querySelectorAll(".nav-button").forEach((button) => {
    button.addEventListener("click", () => {
      switchView(button.dataset.view);
    });
  });
}

function switchView(view) {
  state.view = view;

  document.querySelectorAll(".nav-button").forEach((button) => {
    const active = button.dataset.view === view;

    button.classList.toggle("active", active);

    button.setAttribute(
      "aria-current",

      active ? "page" : "false",
    );
  });

  const suitability = view === "suitability";

  const comparison = view === "comparison";

  const consensus = view === "consensus";

  const methodology = view === "methodology";

  $("scenario-controls").hidden = !suitability;

  $("weights-panel").hidden = !suitability;

  $("filter-panel").hidden = !suitability;

  $("statistics").hidden = !suitability;

  $("rankings-panel").hidden = !suitability;

  $("details-panel").hidden = !suitability;

  $("comparison-panel").hidden = !comparison;

  $("consensus-panel").hidden = !consensus;

  $("methodology-panel").hidden = !methodology;

  $("map-panel").hidden = methodology;

  $("dashboard").classList.toggle(
    "full-width",

    methodology,
  );

  removeAnalysisLayers();

  if (suitability) {
    updateInterventionDescription();

    if (state.resultScenario) {
      renderSuitabilityMap();
    } else {
      setStatus("Select a scenario and calculate suitability.");
    }
  }

  if (comparison) {
    $("map-title").textContent = "Stakeholder Comparison Map";

    if (state.comparisonResult) {
      renderComparisonMap();
    } else {
      setStatus("Select two stakeholder perspectives to compare.");
    }
  }

  if (consensus) {
    $("map-title").textContent = "Cross-Intervention Consensus Map";

    loadConsensus();
  }

  if (!methodology) {
    requestAnimationFrame(() => {
      state.map.invalidateSize();
    });
  }
}

// ========================================
// 30. APPLICATION INITIALIZATION
// ========================================

async function initializeApp() {
  try {
    setStatus("Loading spatial datasets...");

    await detectMode();

    initializeMap();

    await loadContextLayers();

    await loadMetadata();

    populateScenarioControls();

    initializeSuitabilityControls();

    initializeComparisonControls();

    initializeConsensusControls();

    initializeNavigation();

    renderMethodology();

    setStatus(
      "Spatial datasets loaded. Select a scenario and calculate suitability.",
    );

    console.log("Application initialization complete.");
  } catch (error) {
    console.error(error);

    setStatus(
      `Application initialization error: ${error.message}`,

      true,
    );
  }
}

document.addEventListener(
  "DOMContentLoaded",

  initializeApp,
);
