(function () {
  const hiddenGraphSvg = document.getElementById("graph-canvas");
  const preferredGraphSvg = document.getElementById("preferred-canvas");

  const graphMetaEl = document.getElementById("graph-meta");
  const rawJsonEl = document.getElementById("json-output");
  const preferredMetaEl = document.getElementById("preferred-meta");
  const preferredOutputEl = document.getElementById("preferred-output");

  const backLinkEl = document.getElementById("back-link");
  const toggleAllBtnEl = document.getElementById("toggle-all-btn");

  const statTopicEl = document.getElementById("stat-topic");
  const statSentimentEl = document.getElementById("stat-sentiment");
  const statClaimEl = document.getElementById("stat-claim");
  const statSupportingEl = document.getElementById("stat-supporting");
  const statAttacksEl = document.getElementById("stat-attacks");
  const statSemanticsEl = document.getElementById("stat-semantics");

  const semanticsTitleEl = document.getElementById("semantics-title");
  const layerModeSelectEl = document.getElementById("layer-mode-select");
  const semanticsSelectEl = document.getElementById("semantics-select");
  const strategySelectEl = document.getElementById("strategy-select");
  const extensionListEl = document.getElementById("extension-list");
  const acceptedAssumptionsEl = document.getElementById("accepted-assumptions");

  const SUPPORTED_SEMANTICS = [
    "Stable",
    "Preferred",
    "Conflict-Free",
    "Naive",
    "Admissible",
    "Complete",
    "SemiStable",
    "Grounded",
  ];

  const SUPPORTED_STRATEGIES = ["Credulous", "Skeptical"];
  const SUPPORTED_LAYER_MODES = ["layer1", "layer2"];

  const params = new URLSearchParams(window.location.search);

  const topic = String(params.get("topic") || "").trim();
  const sentiment = String(params.get("sentiment") || "positive").trim();
  const supporting = String(params.get("supporting") || "").trim();
  const attackMode = String(params.get("attack_mode") || "all").trim().toLowerCase();
  const attackDepth = String(params.get("attack_depth") || "1").trim();
  const focusOnly = String(params.get("focus_only") || "1").trim().toLowerCase();

  let showAllContrary = String(params.get("show_all_contrary") || "1").trim().toLowerCase();
  let selectedSemantics = String(params.get("semantics") || "Preferred").trim();
  let selectedStrategy = String(params.get("strategy") || "Credulous").trim();
  let selectedLayerMode = String(params.get("layer_mode") || "layer2").trim().toLowerCase();

  if (!SUPPORTED_SEMANTICS.includes(selectedSemantics)) selectedSemantics = "Preferred";
  if (!SUPPORTED_STRATEGIES.includes(selectedStrategy)) selectedStrategy = "Credulous";
  if (!SUPPORTED_LAYER_MODES.includes(selectedLayerMode)) selectedLayerMode = "layer2";

  let loadedGraph = null;

  const apiBases = (() => {
    const fromQuery = String(params.get("api_base") || "").trim();
    if (fromQuery) return [fromQuery.replace(/\/+$/, "")];
    if (window.location.protocol === "file:") return ["http://localhost:3000"];
    if (window.location.port === "3000") return [""];
    const sameOrigin = "";
    const port3000 = `${window.location.protocol}//${window.location.hostname}:3000`;
    return [sameOrigin, port3000];
  })();

  async function apiFetch(path, options) {
    let lastError = null;
    for (const base of apiBases) {
      const url = `${base}${path}`;
      try {
        const resp = await fetch(url, options);
        if (resp.status === 404 && base !== apiBases[apiBases.length - 1]) continue;
        return resp;
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError || new Error("API request failed");
  }

  function setText(el, value) {
    if (!el) return;
    el.textContent = value == null ? "-" : String(value);
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function createSvgElement(name, attrs = {}) {
    const el = document.createElementNS("http://www.w3.org/2000/svg", name);
    for (const [key, val] of Object.entries(attrs)) {
      el.setAttribute(key, String(val));
    }
    return el;
  }

  const measureCanvas = document.createElement("canvas");
  const measureCtx = measureCanvas.getContext("2d");

  function measureTextWidth(text, fontSize = 13, fontWeight = 500) {
    if (!measureCtx) return String(text || "").length * fontSize * 0.58;
    measureCtx.font = `${fontWeight} ${fontSize}px Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Arial`;
    return measureCtx.measureText(String(text || "")).width;
  }

  function fitTextWithEllipsis(text, maxWidth, fontSize, fontWeight) {
    const raw = String(text || "");
    if (measureTextWidth(raw, fontSize, fontWeight) <= maxWidth) return raw;
    const suffix = "...";
    let out = raw;
    while (out.length > 0 && measureTextWidth(`${out}${suffix}`, fontSize, fontWeight) > maxWidth) {
      out = out.slice(0, -1);
    }
    return `${out}${suffix}`;
  }

  function wrapText(text, maxWidth, fontSize = 13, fontWeight = 500, maxLines = 4) {
    const raw = String(text || "");
    if (!raw.trim()) return [""];

    const tokens = raw.split(/([_\-/\s]+)/).filter(Boolean);
    const lines = [];
    let line = "";

    for (const token of tokens) {
      const candidate = `${line}${token}`;
      if (!line || measureTextWidth(candidate, fontSize, fontWeight) <= maxWidth) {
        line = candidate;
        continue;
      }

      lines.push(line.trim());
      line = token.trimStart();

      if (lines.length >= maxLines - 1) break;
    }

    if (line && lines.length < maxLines) lines.push(line.trim());

    if (lines.length > maxLines) lines.length = maxLines;
    if (lines.length === maxLines) {
      lines[maxLines - 1] = fitTextWithEllipsis(lines[maxLines - 1], maxWidth, fontSize, fontWeight);
    }

    return lines.length ? lines : [""];
  }

  function normalizeExtensions(extensions) {
    if (!Array.isArray(extensions)) return [];
    return extensions
      .filter((ext) => Array.isArray(ext))
      .map((ext) => ext.map((x) => String(x)).filter(Boolean));
  }

  function computeAcceptedAssumptions(extensions, strategy) {
    const normalized = normalizeExtensions(extensions);
    if (!normalized.length) return [];

    if (strategy === "Skeptical") {
      const shared = new Set(normalized[0]);
      for (let i = 1; i < normalized.length; i += 1) {
        const next = new Set(normalized[i]);
        for (const item of [...shared]) {
          if (!next.has(item)) shared.delete(item);
        }
      }
      return [...shared].sort((a, b) => a.localeCompare(b));
    }

    const union = new Set();
    for (const ext of normalized) {
      for (const item of ext) union.add(item);
    }
    return [...union].sort((a, b) => a.localeCompare(b));
  }

  function renderTokens(container, values, emptyValue = "-") {
    if (!container) return;
    container.innerHTML = "";

    const items = Array.isArray(values) ? values : [];
    if (!items.length) {
      const token = document.createElement("span");
      token.className = "token";
      token.textContent = emptyValue;
      container.appendChild(token);
      return;
    }

    for (const value of items) {
      const token = document.createElement("span");
      token.className = "token";
      token.textContent = String(value);
      container.appendChild(token);
    }
  }

  function updateSemanticsHeader() {
    if (semanticsTitleEl) {
      semanticsTitleEl.textContent = `PyArg Semantics (${selectedSemantics})`;
    }
    if (statSemanticsEl) {
      statSemanticsEl.textContent = selectedSemantics;
    }
  }

  function buildNodeLookup(nodes) {
    return new Map(nodes.map((node) => [node.id, node]));
  }

  function getGraphData(rawGraph) {
    const nodes = (rawGraph?.nodes || []).map((n) => n.data).filter(Boolean);
    const edges = (rawGraph?.edges || []).map((e) => e.data).filter(Boolean);
    const clusters = rawGraph?.clusters || [];
    return { nodes, edges, clusters };
  }

  function getNodeStyle(node, acceptedAssumptions) {
    const acceptedSet = acceptedAssumptions || new Set();
    const isAcceptedAssumption = node.type === "assumption" && acceptedSet.has(String(node.label || ""));

    if (node.type === "claim") {
      return {
        fill: "#d1d5db",
        stroke: "#4b5563",
        strokeWidth: 3.3,
        dash: "none",
      };
    }

    const isBad =
      String(node.label || "").toLowerCase().startsWith("bad_") ||
      String(node.clusterId || "").toLowerCase().includes("bad_");

    const base = isBad
      ? { fill: "#fecaca", stroke: "#b91c1c" }
      : { fill: "#86efac", stroke: "#166534" };

    return {
      ...base,
      strokeWidth: isAcceptedAssumption ? 4.2 : (node.isFocus ? 3.8 : 2),
      dash: node.type === "assumption" ? "8 5" : "none",
    };
  }

  function getNodeMetric(node) {
    const isClaim = node.type === "claim";
    const fontSize = isClaim ? 13 : 12;
    const fontWeight = isClaim ? 700 : (node.isFocus ? 700 : 500);
    const minWidth = isClaim ? 190 : 150;
    const maxWidth = isClaim ? 280 : 220;
    const paddingX = isClaim ? 20 : 16;
    const paddingY = 13;
    const lineHeight = isClaim ? 17 : 15;

    const maxTextWidth = maxWidth - paddingX * 2;
    const lines = wrapText(node.label || "", maxTextWidth, fontSize, fontWeight, 4);
    const widest = Math.max(...lines.map((line) => measureTextWidth(line, fontSize, fontWeight)), 0);

    const width = clamp(widest + paddingX * 2, minWidth, maxWidth);
    const height = Math.max(46, lines.length * lineHeight + paddingY * 2);

    return { width, height, lines, fontSize, fontWeight, lineHeight };
  }

  function applyNodeLabel(textEl, metric) {
    const lines = metric.lines || [""];
    const offset = -((lines.length - 1) * metric.lineHeight) / 2 + 4.5;

    textEl.setAttribute("fill", "#111827");
    textEl.setAttribute("font-size", String(metric.fontSize));
    textEl.setAttribute("font-weight", String(metric.fontWeight));
    textEl.setAttribute("text-anchor", "middle");
    textEl.setAttribute("x", "0");
    textEl.setAttribute("y", String(offset));
    textEl.textContent = "";

    lines.forEach((line, index) => {
      const tspan = createSvgElement("tspan", {
        x: 0,
        dy: index === 0 ? 0 : metric.lineHeight,
      });
      tspan.textContent = line;
      textEl.appendChild(tspan);
    });
  }

  function appendCountBadge(group, metric, countValue) {
    const count = Number(countValue);
    if (!Number.isFinite(count) || count <= 0) return;

    const text = String(count);
    const badgeTextWidth = Math.max(16, measureTextWidth(text, 10, 700) + 10);
    const badgeHeight = 16;
    const centerX = metric.width / 2 - badgeTextWidth / 2 - 8;
    const centerY = -metric.height / 2 + badgeHeight / 2 + 6;

    const badge = createSvgElement("rect", {
      x: centerX - badgeTextWidth / 2,
      y: centerY - badgeHeight / 2,
      width: badgeTextWidth,
      height: badgeHeight,
      rx: 8,
      fill: "#111827",
      "fill-opacity": 0.88,
      stroke: "#f8fafc",
      "stroke-width": 1,
    });

    const label = createSvgElement("text", {
      x: centerX,
      y: centerY + 3,
      "text-anchor": "middle",
      "font-size": 10,
      "font-weight": 700,
      fill: "#f8fafc",
    });
    label.textContent = text;

    group.appendChild(badge);
    group.appendChild(label);
  }

  function buildPreferredPayloadFromRawGraph(rawGraph) {
    const { nodes, edges } = getGraphData(rawGraph);
    const nodeById = buildNodeLookup(nodes);

    const assumptions = new Set();
    const language = new Set();
    const rules = [];
    const contraries = {};
    const warnings = [];
    const seenRules = new Set();

    for (const node of nodes) {
      const label = String(node.label || "").trim();
      if (!label) continue;
      language.add(label);
      if (node.type === "assumption") assumptions.add(label);
    }

    for (const edge of edges) {
      if (edge.type !== "support") continue;

      const sourceNode = nodeById.get(edge.source);
      const targetNode = nodeById.get(edge.target);
      if (!sourceNode || !targetNode) continue;

      const premise = String(sourceNode.label || "").trim();
      const conclusion = String(targetNode.label || "").trim();
      if (!premise || !conclusion || premise === conclusion) continue;

      const key = `${premise}=>${conclusion}`;
      if (seenRules.has(key)) continue;
      seenRules.add(key);

      rules.push({
        name: `Rule${rules.length + 1}`,
        premises: [premise],
        conclusion,
      });

      language.add(premise);
      language.add(conclusion);
    }

    for (const edge of edges) {
      if (edge.type !== "attack") continue;

      const sourceNode = nodeById.get(edge.source);
      const targetNode = nodeById.get(edge.target);
      if (!sourceNode || !targetNode || targetNode.type !== "assumption") continue;

      const attacker = String(sourceNode.label || "").trim();
      const targetAssumption = String(targetNode.label || "").trim();
      if (!attacker || !targetAssumption) continue;

      language.add(attacker);

      if (!contraries[targetAssumption]) {
        contraries[targetAssumption] = attacker;
      } else if (contraries[targetAssumption] !== attacker) {
        warnings.push(
          `assumption '${targetAssumption}' has multiple attackers (${contraries[targetAssumption]}, ${attacker}); using first only`
        );
      }
    }

    for (const assumption of assumptions) {
      if (!contraries[assumption]) {
        const synthetic = `not_${assumption}`;
        contraries[assumption] = synthetic;
        language.add(synthetic);
        warnings.push(`assumption '${assumption}' had no attacker; added synthetic contrary '${synthetic}'`);
      }
    }

    return {
      payload: {
        language: [...language],
        assumptions: [...assumptions],
        contraries,
        rules,
        semantics_specification: selectedSemantics,
        strategy_specification: selectedStrategy,
        query: rawGraph?.meta?.claimA || null,
      },
      warnings,
    };
  }

  function pickGraphIds(rawGraph) {
    const { nodes, edges } = getGraphData(rawGraph);
    const meta = rawGraph?.meta || {};
    const nodeById = buildNodeLookup(nodes);

    const claimA = String(meta.claimA || "");
    const claimB = String(meta.claimB || "");
    const focusAssumption = String(meta.focusAssumption || "");
    const focusProposition = String(meta.supporting || "");

    let claimAId = null;
    let claimBId = null;
    let focusPropositionId = null;
    let focusAssumptionId = null;

    for (const node of nodes) {
      const label = String(node.label || "");
      if (node.type === "claim" && label === claimA) claimAId = node.id;
      if (node.type === "claim" && label === claimB) claimBId = node.id;

      if (node.type === "proposition" && label === focusProposition && node.isFocus) {
        focusPropositionId = node.id;
      }

      if (node.type === "assumption" && label === focusAssumption) {
        if (node.isFocus || !focusAssumptionId) {
          focusAssumptionId = node.id;
        }
      }
    }

    const layer1PropIds = focusAssumptionId
      ? [...new Set(
          edges
            .filter((e) => e.type === "attack" && e.target === focusAssumptionId)
            .map((e) => e.source)
        )]
      : [];

    const layer1AssumptionIds = claimBId
      ? [...new Set(
          edges
            .filter((e) => e.type === "support" && e.target === claimBId)
            .map((e) => e.source)
            .filter((id) => nodeById.get(id)?.type === "assumption")
        )]
      : [];

    const layer2PropIds = layer1AssumptionIds.length
      ? [...new Set(
          edges
            .filter((e) => e.type === "attack" && layer1AssumptionIds.includes(e.target))
            .map((e) => e.source)
        )]
      : [];

    return {
      claimAId,
      claimBId,
      focusPropositionId,
      focusAssumptionId,
      layer1PropIds,
      layer1AssumptionIds,
      layer2PropIds,
    };
  }

  function getVisibleGraph(rawGraph, layerMode) {
    const { nodes, edges, clusters } = getGraphData(rawGraph);
    const nodeById = buildNodeLookup(nodes);

    const {
      claimAId,
      claimBId,
      focusPropositionId,
      focusAssumptionId,
      layer1PropIds,
      layer1AssumptionIds,
      layer2PropIds,
    } = pickGraphIds(rawGraph);

    const wantedNodeIds = new Set();
    const wantedEdgeIds = new Set();

    if (claimAId) wantedNodeIds.add(claimAId);
    if (focusPropositionId) wantedNodeIds.add(focusPropositionId);
    if (focusAssumptionId) wantedNodeIds.add(focusAssumptionId);

    for (const edge of edges) {
      if (
        edge.type === "support" &&
        (
          (edge.source === focusPropositionId && edge.target === claimAId) ||
          (edge.source === focusAssumptionId && edge.target === claimAId)
        )
      ) {
        wantedEdgeIds.add(edge.id);
      }
    }

    for (const id of layer1PropIds) wantedNodeIds.add(id);

    for (const edge of edges) {
      if (edge.type === "attack" && edge.target === focusAssumptionId && layer1PropIds.includes(edge.source)) {
        wantedEdgeIds.add(edge.id);
      }
    }

    if (layerMode === "layer2") {
      if (claimBId) wantedNodeIds.add(claimBId);
      for (const id of layer1AssumptionIds) wantedNodeIds.add(id);
      for (const id of layer2PropIds) wantedNodeIds.add(id);

      for (const edge of edges) {
        const isSupportToClaimB =
          edge.type === "support" &&
          edge.target === claimBId &&
          (
            layer1PropIds.includes(edge.source) ||
            layer1AssumptionIds.includes(edge.source)
          );

        const isAttackToLayer1Assumption =
          edge.type === "attack" &&
          layer1AssumptionIds.includes(edge.target) &&
          layer2PropIds.includes(edge.source);

        if (isSupportToClaimB || isAttackToLayer1Assumption) {
          wantedEdgeIds.add(edge.id);
        }
      }
    }

    const visibleEdges = edges.filter((edge) => wantedEdgeIds.has(edge.id));
    const finalNodeIds = new Set();

    for (const edge of visibleEdges) {
      finalNodeIds.add(edge.source);
      finalNodeIds.add(edge.target);
    }

    const visibleNodes = nodes.filter((node) => finalNodeIds.has(node.id));
    return mergeDuplicateDisplayNodes(
      { nodes: visibleNodes, edges: visibleEdges, clusters },
      rawGraph
    );
  }

  function getDisplayLevel(rawGraph, node) {
    const ids = pickGraphIds(rawGraph);

    if (node.id === ids.claimAId) return 0;
    if (node.id === ids.focusPropositionId || node.id === ids.focusAssumptionId) return 1;
    if (ids.layer1PropIds.includes(node.id)) return 2;
    if (node.id === ids.claimBId) return 3;
    if (ids.layer1AssumptionIds.includes(node.id)) return 4;
    if (ids.layer2PropIds.includes(node.id)) return 5;
    return 99;
  }

  function makeDisplayKey(node, rawGraph) {
    const label = String(node.label || "").trim();

    if (node.type === "claim") {
      const level = getDisplayLevel(rawGraph, node);
      return `${level}::${node.type}::${label}`;
    }
    if (node.type === "proposition") {
      return `proposition::${label}`;
    }
    const level = getDisplayLevel(rawGraph, node);
    return `${level}::${node.type}::${label}`;
  }

  function mergeDuplicateDisplayNodes(graph, rawGraph) {
    const mergedNodes = [];
    const mergedEdges = [];
    const oldIdToNewId = new Map();
    const nodeKeyToNode = new Map();

    for (const node of graph.nodes) {
      const key = makeDisplayKey(node, rawGraph);

      if (!nodeKeyToNode.has(key)) {
        const cloned = {
          ...node,
          id: key,
          originalIds: [node.id],
          displayLevel: getDisplayLevel(rawGraph, node),
        };
        nodeKeyToNode.set(key, cloned);
        mergedNodes.push(cloned);
      } else {
        const existing = nodeKeyToNode.get(key);
        existing.originalIds.push(node.id);
        existing.isFocus = Boolean(existing.isFocus || node.isFocus);
        existing.count = Math.max(Number(existing.count) || 0, Number(node.count) || 0) || null;
      }

      oldIdToNewId.set(node.id, key);
    }

    const seenEdges = new Set();

    for (const edge of graph.edges) {
      const newSource = oldIdToNewId.get(edge.source);
      const newTarget = oldIdToNewId.get(edge.target);
      if (!newSource || !newTarget || newSource === newTarget) continue;

      const key = `${edge.type}::${newSource}::${newTarget}`;
      if (seenEdges.has(key)) continue;
      seenEdges.add(key);

      mergedEdges.push({
        id: key,
        source: newSource,
        target: newTarget,
        type: edge.type,
      });
    }

    return {
      nodes: mergedNodes,
      edges: mergedEdges,
      clusters: graph.clusters || [],
    };
  }

  function layoutGraph(graph, baseWidth, baseHeight) {
    const positions = new Map();
    const { nodes } = graph;
    const MAX_PER_ROW = 8;
    const ROW_GAP_X = 34;
    const ROW_GAP_Y = 16;
    const LEVEL_GAP_Y = 38;
    const SIDE_PADDING = 60;
    const TOP_PADDING = 44;

    const levelMap = new Map();
    for (const node of nodes) {
      const level = Number(node.displayLevel ?? 99);
      if (!levelMap.has(level)) levelMap.set(level, []);
      levelMap.get(level).push(node);
    }

    const orderedLevels = [...levelMap.keys()].sort((a, b) => a - b);

    for (const level of orderedLevels) {
      levelMap.get(level).sort((a, b) => {
        const ta = a.type === "claim" ? 0 : (a.type === "proposition" ? 1 : 2);
        const tb = b.type === "claim" ? 0 : (b.type === "proposition" ? 1 : 2);
        if (ta !== tb) return ta - tb;
        return String(a.label || "").localeCompare(String(b.label || ""));
      });
    }

    function splitRows(items, maxPerRow = MAX_PER_ROW) {
      const rows = [];
      for (let i = 0; i < items.length; i += maxPerRow) {
        rows.push(items.slice(i, i + maxPerRow));
      }
      return rows;
    }

    function rowWidth(rowItems) {
      if (!rowItems.length) return 0;
      let total = 0;
      rowItems.forEach((node, idx) => {
        const metric = getNodeMetric(node);
        total += metric.width;
        if (idx > 0) total += ROW_GAP_X;
      });
      return total;
    }

    function rowHeight(rowItems) {
      if (!rowItems.length) return 60;
      return Math.max(...rowItems.map((node) => getNodeMetric(node).height));
    }

    const levelRows = orderedLevels.map((level) => ({
      level,
      rows: splitRows(levelMap.get(level) || []),
    }));

    let widestRow = 0;
    for (const levelInfo of levelRows) {
      for (const row of levelInfo.rows) {
        widestRow = Math.max(widestRow, rowWidth(row));
      }
    }

    const canvasWidth = Math.max(baseWidth, widestRow + SIDE_PADDING * 2);
    let y = TOP_PADDING;

    function placeRow(rowItems, centerY) {
      if (!rowItems.length) return;
      const totalWidth = rowWidth(rowItems);
      let x = (canvasWidth - totalWidth) / 2;

      for (const node of rowItems) {
        const metric = getNodeMetric(node);
        x += metric.width / 2;
        positions.set(node.id, { x, y: centerY });
        x += metric.width / 2 + ROW_GAP_X;
      }
    }

    for (const levelInfo of levelRows) {
      for (const row of levelInfo.rows) {
        const h = rowHeight(row);
        const centerY = y + h / 2;
        placeRow(row, centerY);
        y += h + ROW_GAP_Y;
      }
      y += LEVEL_GAP_Y;
    }

    for (const node of nodes) {
      if (!positions.has(node.id)) {
        positions.set(node.id, { x: canvasWidth / 2, y: TOP_PADDING + 100 });
      }
    }

    const canvasHeight = Math.max(baseHeight, y + 20);
    return { positions, canvasWidth, canvasHeight };
  }

  function fitGraphInPanel(svgEl, width, height) {
    const panel = svgEl?.closest(".graph-panel");
    if (!panel) return;

    const panelWidth = Math.max(1, panel.clientWidth - 20);
    const panelHeight = Math.max(1, panel.clientHeight - 20);

    const fitScale = Math.min(panelWidth / width, panelHeight / height, 1);
    const finalWidth = Math.max(320, Math.floor(width * fitScale));
    const finalHeight = Math.max(220, Math.floor(height * fitScale));

    svgEl.style.width = `${finalWidth}px`;
    svgEl.style.height = `${finalHeight}px`;
    svgEl.style.minWidth = `${finalWidth}px`;
    svgEl.style.display = "block";
    svgEl.style.margin = "0 auto";

    panel.scrollLeft = 0;
    panel.scrollTop = 0;
    panel.style.overflow = "auto";
  }

  function drawGraphToSvg(svgEl, graph, options = {}) {
    if (!svgEl) return;

    const baseWidth = options.width || 1280;
    const baseHeight = options.height || 760;
    const acceptedAssumptions = options.acceptedAssumptions || new Set();

    const layout = layoutGraph(graph, baseWidth, baseHeight);
    const positions = layout.positions;
    const width = layout.canvasWidth;
    const height = layout.canvasHeight;

    svgEl.innerHTML = "";
    svgEl.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svgEl.setAttribute("width", String(width));
    svgEl.setAttribute("height", String(height));

    const defs = createSvgElement("defs", {});

    const supportMarker = createSvgElement("marker", {
      id: `${svgEl.id}-arrow-support`,
      markerWidth: 12,
      markerHeight: 12,
      refX: 10,
      refY: 4,
      orient: "auto",
      markerUnits: "strokeWidth",
    });
    supportMarker.appendChild(createSvgElement("path", {
      d: "M0,0 L0,8 L10,4 z",
      fill: "#111827",
    }));
    defs.appendChild(supportMarker);

    const attackMarker = createSvgElement("marker", {
      id: `${svgEl.id}-arrow-attack`,
      markerWidth: 12,
      markerHeight: 12,
      refX: 10,
      refY: 4,
      orient: "auto",
      markerUnits: "strokeWidth",
    });
    attackMarker.appendChild(createSvgElement("path", {
      d: "M0,0 L0,8 L10,4 z",
      fill: "#dc2626",
    }));
    defs.appendChild(attackMarker);

    svgEl.appendChild(defs);

    const nodeById = buildNodeLookup(graph.nodes);
    const edgeLayer = createSvgElement("g", {});
    const nodeLayer = createSvgElement("g", {});
    svgEl.appendChild(edgeLayer);
    svgEl.appendChild(nodeLayer);

    const connectedEdgeIdsByNode = new Map();
    const incomingAttackIdsByNode = new Map();

    for (const edge of graph.edges) {
      if (!connectedEdgeIdsByNode.has(edge.source)) connectedEdgeIdsByNode.set(edge.source, new Set());
      if (!connectedEdgeIdsByNode.has(edge.target)) connectedEdgeIdsByNode.set(edge.target, new Set());
      connectedEdgeIdsByNode.get(edge.source).add(edge.id);
      connectedEdgeIdsByNode.get(edge.target).add(edge.id);

      if (edge.type === "attack") {
        if (!incomingAttackIdsByNode.has(edge.target)) incomingAttackIdsByNode.set(edge.target, new Set());
        incomingAttackIdsByNode.get(edge.target).add(edge.id);
      }
    }

    function getEdgeAnchor(sourceId, targetId) {
      const sourceNode = nodeById.get(sourceId);
      const targetNode = nodeById.get(targetId);
      const sourcePos = positions.get(sourceId);
      const targetPos = positions.get(targetId);
      if (!sourceNode || !targetNode || !sourcePos || !targetPos) return null;

      const sourceMetric = getNodeMetric(sourceNode);
      const targetMetric = getNodeMetric(targetNode);

      const dx = targetPos.x - sourcePos.x;
      const dy = targetPos.y - sourcePos.y;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;

      const sourceRx = sourceMetric.width / 2;
      const sourceRy = sourceMetric.height / 2;
      const targetRx = targetMetric.width / 2;
      const targetRy = targetMetric.height / 2;

      const sourceDistance = 1 / Math.sqrt((ux * ux) / (sourceRx * sourceRx) + (uy * uy) / (sourceRy * sourceRy));
      const targetDistance = 1 / Math.sqrt((ux * ux) / (targetRx * targetRx) + (uy * uy) / (targetRy * targetRy));

      return {
        sx: sourcePos.x + ux * sourceDistance,
        sy: sourcePos.y + uy * sourceDistance,
        tx: targetPos.x - ux * targetDistance,
        ty: targetPos.y - uy * targetDistance,
      };
    }

    const edgeItems = [];
    for (const edge of graph.edges) {
      const anchor = getEdgeAnchor(edge.source, edge.target);
      if (!anchor) continue;

      let pathData = `M ${anchor.sx} ${anchor.sy} L ${anchor.tx} ${anchor.ty}`;
      if (edge.type === "attack") {
        const isSameRow = Math.abs(anchor.sy - anchor.ty) < 18;
        const curveLift = isSameRow ? 28 : 18;
        const midX = (anchor.sx + anchor.tx) / 2;
        const midY = (anchor.sy + anchor.ty) / 2 - curveLift;
        pathData = `M ${anchor.sx} ${anchor.sy} Q ${midX} ${midY} ${anchor.tx} ${anchor.ty}`;
      }

      const baseStroke = edge.type === "attack" ? "#dc2626" : "#111827";
      const baseOpacity = edge.type === "attack" ? 0.82 : 0.55;
      const baseWidth = edge.type === "attack" ? 2.1 : 1.6;

      const path = createSvgElement("path", {
        d: pathData,
        fill: "none",
        stroke: baseStroke,
        "stroke-opacity": baseOpacity,
        "stroke-width": baseWidth,
        "marker-end": edge.type === "attack"
          ? `url(#${svgEl.id}-arrow-attack)`
          : `url(#${svgEl.id}-arrow-support)`,
      });

      edgeLayer.appendChild(path);
      edgeItems.push({
        edge,
        path,
        baseOpacity,
        baseWidth,
      });
    }

    const nodeItems = [];
    for (const node of graph.nodes) {
      const pos = positions.get(node.id);
      if (!pos) continue;

      const metric = getNodeMetric(node);
      const style = getNodeStyle(node, acceptedAssumptions);
      const hasIncomingAttack = incomingAttackIdsByNode.has(node.id);

      const group = createSvgElement("g", {
        transform: `translate(${pos.x} ${pos.y})`,
        style: `cursor:${hasIncomingAttack ? "pointer" : "default"}`,
      });

      const ellipse = createSvgElement("ellipse", {
        cx: 0,
        cy: 0,
        rx: metric.width / 2,
        ry: metric.height / 2,
        fill: style.fill,
        stroke: style.stroke,
        "stroke-width": style.strokeWidth,
        "stroke-dasharray": style.dash,
      });

      const label = createSvgElement("text", {});
      applyNodeLabel(label, metric);

      group.appendChild(ellipse);
      group.appendChild(label);
      appendCountBadge(group, metric, node.count);

      const title = createSvgElement("title", {});
      title.textContent = hasIncomingAttack
        ? `${String(node.label || "")}\nClick to focus related attacks`
        : String(node.label || "");
      group.appendChild(title);

      nodeLayer.appendChild(group);

      nodeItems.push({
        node,
        group,
        ellipse,
        baseStrokeWidth: style.strokeWidth,
      });
    }

    let selectedNodeId = null;

    function applyFocusState() {
      const activeNodeIds = new Set();
      const activeEdgeIds = new Set();

      if (selectedNodeId) {
        activeNodeIds.add(selectedNodeId);

        for (const edge of graph.edges) {
          if (edge.source === selectedNodeId || edge.target === selectedNodeId) {
            activeEdgeIds.add(edge.id);
            activeNodeIds.add(edge.source);
            activeNodeIds.add(edge.target);
          }
        }

        let changed = true;
        while (changed) {
          changed = false;
          for (const edge of graph.edges) {
            if (activeNodeIds.has(edge.source) || activeNodeIds.has(edge.target)) {
              if (!activeEdgeIds.has(edge.id)) {
                activeEdgeIds.add(edge.id);
                changed = true;
              }
              if (!activeNodeIds.has(edge.source)) {
                activeNodeIds.add(edge.source);
                changed = true;
              }
              if (!activeNodeIds.has(edge.target)) {
                activeNodeIds.add(edge.target);
                changed = true;
              }
            }
          }
        }
      }

      for (const item of edgeItems) {
        const isActive = !selectedNodeId || activeEdgeIds.has(item.edge.id);
        item.path.setAttribute("stroke-opacity", isActive ? String(item.baseOpacity) : "0.08");
        item.path.setAttribute(
          "stroke-width",
          isActive
            ? String(item.baseWidth + (selectedNodeId ? 0.3 : 0))
            : (item.edge.type === "attack" ? "1.0" : "0.9")
        );
      }

      for (const item of nodeItems) {
        const isActive = !selectedNodeId || activeNodeIds.has(item.node.id);
        item.group.setAttribute("opacity", isActive ? "1" : "0.2");

        const isSelected = selectedNodeId === item.node.id;
        item.ellipse.setAttribute(
          "stroke-width",
          isSelected ? String(Number(item.baseStrokeWidth) + 1.8) : String(item.baseStrokeWidth)
        );
      }
    }

    for (const item of nodeItems) {
      const nodeId = item.node.id;
      const connected = connectedEdgeIdsByNode.get(nodeId) || new Set();
      const hasIncomingAttack = incomingAttackIdsByNode.has(nodeId);

      item.group.addEventListener("mouseenter", () => {
        if (selectedNodeId) return;

        for (const edgeItem of edgeItems) {
          const on = connected.has(edgeItem.edge.id);
          edgeItem.path.setAttribute("stroke-opacity", on ? "1" : "0.10");
          edgeItem.path.setAttribute(
            "stroke-width",
            edgeItem.edge.type === "attack"
              ? (on ? "2.8" : "1.2")
              : (on ? "2.0" : "1.0")
          );
        }
      });

      item.group.addEventListener("mouseleave", () => {
        if (selectedNodeId) return;

        for (const edgeItem of edgeItems) {
          edgeItem.path.setAttribute("stroke-opacity", String(edgeItem.baseOpacity));
          edgeItem.path.setAttribute("stroke-width", String(edgeItem.baseWidth));
        }
      });

      if (hasIncomingAttack) {
        item.group.addEventListener("click", (ev) => {
          ev.stopPropagation();
          selectedNodeId = selectedNodeId === nodeId ? null : nodeId;
          applyFocusState();
        });
      }
    }

    svgEl.addEventListener("click", () => {
      if (!selectedNodeId) return;
      selectedNodeId = null;
      applyFocusState();
    });

    applyFocusState();
    requestAnimationFrame(() => fitGraphInPanel(svgEl, width, height));
  }

  function renderSemanticsResults(result) {
    const extensions = normalizeExtensions(result?.extensions);
    const extensionLabels = extensions.length
      ? extensions.map((ext) => `{${ext.join(", ")}}`)
      : ["{}"];

    const accepted = Array.isArray(result?.accepted_assumptions)
      ? result.accepted_assumptions.map((x) => String(x))
      : computeAcceptedAssumptions(extensions, selectedStrategy);

    renderTokens(extensionListEl, extensionLabels, "{}");
    renderTokens(acceptedAssumptionsEl, accepted, "-");

    return new Set(accepted);
  }

  function updateGraphStats(rawGraph) {
    const meta = rawGraph?.meta || {};
    setText(statTopicEl, meta.topic || topic);
    setText(statSentimentEl, meta.sentiment || sentiment);
    setText(statClaimEl, meta.claimA || "-");
    setText(statSupportingEl, meta.supporting || supporting);
    setText(statAttacksEl, meta.attackEdgesCount || 0);
  }

  async function loadSemantics(rawGraph) {
    if (!preferredMetaEl || !preferredOutputEl) return new Set();

    const built = buildPreferredPayloadFromRawGraph(rawGraph);
    const payload = built.payload;
    payload.semantics_specification = selectedSemantics;
    payload.strategy_specification = selectedStrategy;

    if (!payload.rules.length) {
      preferredMetaEl.textContent = `Not enough graph data to compute ${selectedSemantics} extensions.`;
      preferredOutputEl.textContent = JSON.stringify({ payload, warnings: built.warnings }, null, 2);
      renderTokens(extensionListEl, ["{}"], "{}");
      renderTokens(acceptedAssumptionsEl, ["-"], "-");
      return new Set();
    }

    preferredMetaEl.textContent =
      `Running PyArg (${selectedSemantics}) with assumptions=${payload.assumptions.length}, rules=${payload.rules.length}, query=${payload.query || "-"}`;

    try {
      const resp = await apiFetch("/api/pyarg/preferred", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await resp.json();

      if (!resp.ok) {
        preferredMetaEl.textContent = data.error || `Failed to compute ${selectedSemantics} extensions.`;
        preferredOutputEl.textContent = JSON.stringify({ payload, warnings: built.warnings, response: data }, null, 2);
        renderTokens(extensionListEl, ["{}"], "{}");
        renderTokens(acceptedAssumptionsEl, ["-"], "-");
        return new Set();
      }

      preferredMetaEl.textContent =
        `${selectedSemantics}_extensions=${data.count ?? 0}, strategy=${selectedStrategy}, credulous=${data.credulous ?? "-"}, skeptical=${data.skeptical ?? "-"}`;

      preferredOutputEl.textContent = JSON.stringify(
        {
          result: data,
          payload,
          warnings: built.warnings,
        },
        null,
        2
      );

      return renderSemanticsResults(data);
    } catch (err) {
      console.error(err);
      preferredMetaEl.textContent = "Cannot connect to /api/pyarg/preferred.";
      preferredOutputEl.textContent = JSON.stringify({ payload, warnings: built.warnings }, null, 2);
      renderTokens(extensionListEl, ["{}"], "{}");
      renderTokens(acceptedAssumptionsEl, ["-"], "-");
      return new Set();
    }
  }

  async function loadGraph() {
    try {
      const query = new URLSearchParams({
        topic,
        sentiment,
        supporting,
        attack_mode: attackMode,
        attack_depth: attackDepth,
        focus_only: focusOnly,
        show_all_contrary: showAllContrary,
      });

      const resp = await apiFetch(`/api/aba-graph?${query.toString()}`);
      const data = await resp.json();

      if (!resp.ok) {
        graphMetaEl.textContent = data.error || "Failed to load graph.";
        return;
      }

      loadedGraph = data;
      updateSemanticsHeader();
      updateGraphStats(data);

      if (graphMetaEl) {
        const meta = data.meta || {};
        graphMetaEl.textContent =
          `topic=${topic}, sentiment=${sentiment}, supporting=${supporting}, claimA=${meta.claimA ?? "-"}, claimB=${meta.claimB ?? "-"}, attacks=${meta.attackEdgesCount ?? 0}`;
      }

      if (rawJsonEl) {
        rawJsonEl.textContent = JSON.stringify(data, null, 2);
      }

      const debugGraph = getVisibleGraph(data, "layer2");
      drawGraphToSvg(hiddenGraphSvg, debugGraph, {
        width: 1100,
        height: 620,
        acceptedAssumptions: new Set(),
      });

      const acceptedAssumptions = await loadSemantics(data);

      const visibleGraph = getVisibleGraph(data, selectedLayerMode);
      drawGraphToSvg(preferredGraphSvg, visibleGraph, {
        width: 1100,
        height: selectedLayerMode === "layer2" ? 620 : 520,
        acceptedAssumptions,
      });
    } catch (err) {
      console.error(err);
      if (graphMetaEl) graphMetaEl.textContent = "Cannot connect to backend API.";
      if (preferredMetaEl) preferredMetaEl.textContent = "Cannot load semantics because graph API failed.";
    }
  }

  function applyControlChanges() {
    selectedLayerMode = layerModeSelectEl && SUPPORTED_LAYER_MODES.includes(String(layerModeSelectEl.value || "").trim().toLowerCase())
      ? String(layerModeSelectEl.value || "").trim().toLowerCase()
      : "layer2";

    selectedSemantics = semanticsSelectEl && SUPPORTED_SEMANTICS.includes(semanticsSelectEl.value)
      ? semanticsSelectEl.value
      : "Preferred";

    selectedStrategy = strategySelectEl && SUPPORTED_STRATEGIES.includes(strategySelectEl.value)
      ? strategySelectEl.value
      : "Credulous";

    const url = new URL(window.location.href);
    url.searchParams.set("layer_mode", selectedLayerMode);
    url.searchParams.set("semantics", selectedSemantics);
    url.searchParams.set("strategy", selectedStrategy);
    window.history.replaceState(null, "", url.toString());

    updateSemanticsHeader();
    if (loadedGraph) loadGraph();
  }

  function initializePage() {
    if (!topic || !supporting) {
      const message = "Missing query params: topic and supporting are required.";
      if (graphMetaEl) graphMetaEl.textContent = message;
      if (preferredMetaEl) preferredMetaEl.textContent = message;
      return;
    }

    if (backLinkEl) {
      backLinkEl.href = `./Review_category.html?type=${encodeURIComponent(sentiment.toLowerCase())}`;
    }

    if (toggleAllBtnEl) {
      toggleAllBtnEl.hidden = false;
      toggleAllBtnEl.style.display = "none";
      toggleAllBtnEl.addEventListener("click", () => {
        const isAll = showAllContrary === "1" || showAllContrary === "true" || showAllContrary === "yes";
        showAllContrary = isAll ? "0" : "1";

        const url = new URL(window.location.href);
        url.searchParams.set("show_all_contrary", showAllContrary);
        window.history.replaceState(null, "", url.toString());

        loadGraph();
      });
    }

    if (layerModeSelectEl) layerModeSelectEl.value = selectedLayerMode;
    if (semanticsSelectEl) semanticsSelectEl.value = selectedSemantics;
    if (strategySelectEl) strategySelectEl.value = selectedStrategy;

    if (layerModeSelectEl) layerModeSelectEl.addEventListener("change", applyControlChanges);
    if (semanticsSelectEl) semanticsSelectEl.addEventListener("change", applyControlChanges);
    if (strategySelectEl) strategySelectEl.addEventListener("change", applyControlChanges);

    updateSemanticsHeader();
    loadGraph();
  }

  initializePage();
})();