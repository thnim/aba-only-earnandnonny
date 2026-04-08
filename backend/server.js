// backend/server.js

console.log("[A] server.js started");

process.on("uncaughtException", (err) => {
  console.error("[FATAL] uncaughtException:", err);
});
process.on("unhandledRejection", (err) => {
  console.error("[FATAL] unhandledRejection:", err);
});

console.log("[B] loading modules...");
const express = require("express");
const mysql = require("mysql2/promise");
const cors = require("cors");
const { spawn } = require("child_process");
const path = require("path");

console.log("[C] creating app...");
const app = express();
app.use(cors());
app.use(express.json());

console.log("[D] creating mysql pool...");
const DB_HOST = process.env.DB_HOST || "127.0.0.1";
const DB_PORT = Number(process.env.DB_PORT || 3306);
const DB_USER = process.env.DB_USER || "aba";
const DB_PASSWORD = process.env.DB_PASSWORD || "aba12345";
const DB_NAME = process.env.DB_NAME || "aba";

const pool = mysql.createPool({
  host: DB_HOST,
  port: DB_PORT,
  user: DB_USER,
  password: DB_PASSWORD,
  database: DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
});

const TOPIC_TABLES = {
  check_in: "check_in",
  check_out: "check_out",
  staff: "staff",
  price: "price",
};

function getTopicTable(topic) {
  return TOPIC_TABLES[topic] || null;
}

function getContraryTable(topic) {
  const base = getTopicTable(topic);
  return base ? `contrary_${base}` : null;
}

// async function getExistingTables(tableNames) {
//   const uniqueNames = [...new Set((tableNames || []).filter(Boolean))];
//   if (!uniqueNames.length) return new Set();

//   const [rows] = await pool.query(
//     `
//     SELECT TABLE_NAME
//     FROM information_schema.tables
//     WHERE table_schema = ?
//       AND TABLE_NAME IN (?)
//     `,
//     [DB_NAME, uniqueNames]
//   );

//   return new Set((rows || []).map((r) => String(r.TABLE_NAME || "")));
// }

function normalizeTopic(raw) {
  const t = String(raw || "").trim().toLowerCase();

  if (t === "check-in" || t === "check in" || t === "check_in") return "check_in";
  if (t === "check-out" || t === "check out" || t === "check_out") return "check_out";

  return t.replace(/[-\s]+/g, "_");
}

function normalizeSentiment(uiValue) {
  const v = String(uiValue || "").trim().toLowerCase();
  if (v === "positive") return "Positive";
  if (v === "negative") return "Negative";
  return null;
}

async function findClaim(topic, sentiment) {
  const [rows] = await pool.query(
    `
    SELECT claim
    FROM head
    WHERE REPLACE(LOWER(Topic), '-', '_') = ?
      AND Sentiment = ?
    LIMIT 1
    `,
    [topic, sentiment]
  );
  return rows[0]?.claim || null;
}

function runPyArgPreferred(payload) {
  return new Promise((resolve, reject) => {
    const defaultPythonCmd = process.platform === "win32" ? "python" : "python3";
    const pythonCmd = process.env.PYTHON_EXECUTABLE || defaultPythonCmd;
    const scriptPath = path.join(__dirname, "pyarg", "aba_preferred.py");

    const child = spawn(pythonCmd, [scriptPath], {
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });

    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });

    child.on("error", (err) => {
      reject(new Error(`Failed to run Python: ${err.message}`));
    });

    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error((stderr || stdout || `Python exited with code ${code}`).trim()));
        return;
      }

      try {
        resolve(JSON.parse(stdout || "{}"));
      } catch (err) {
        reject(new Error(`Invalid JSON from Python: ${String(err)}`));
      }
    });

    child.stdin.write(JSON.stringify(payload || {}));
    child.stdin.end();
  });
}

function buildPyArgPayloadFromGraph(nodes, edges, query) {
    const idToNode = new Map((nodes || []).map((n) => [n.id, n]));
  
    const language = new Set();
    const assumptions = new Set();
    const rules = [];
    const contraries = {};
    const warnings = [];
  
    const seenRule = new Set();
    const seenContraryRule = new Set();
  
    // assumption label -> Set of attacker proposition labels
    const attackersByAssumption = new Map();
  
    function addRule(premise, conclusion, prefix = "Rule") {
      const p = String(premise || "").trim();
      const c = String(conclusion || "").trim();
      if (!p || !c || p === c) return;
  
      const key = `${p}=>${c}`;
      if (seenRule.has(key)) return;
      seenRule.add(key);
  
      rules.push({
        name: `${prefix}${rules.length + 1}`,
        premises: [p],
        conclusion: c,
      });
  
      language.add(p);
      language.add(c);
    }
  
    function makeContraryAtom(assumptionLabel) {
      const safe = String(assumptionLabel || "")
        .trim()
        .replace(/\s+/g, "_");
      return `ctr_${safe}`;
    }
  
    // 1) collect language + assumptions from nodes
    for (const n of nodes || []) {
      const label = String(n.label || "").trim();
      if (!label) continue;
  
      language.add(label);
  
      if (n.type === "assumption") {
        assumptions.add(label);
      }
    }
  
    // 2) normal support rules stay the same
    for (const e of edges || []) {
      if (e.type !== "support") continue;
  
      const src = idToNode.get(e.source);
      const tgt = idToNode.get(e.target);
      if (!src || !tgt) continue;
  
      const premise = String(src.label || "").trim();
      const conclusion = String(tgt.label || "").trim();
      addRule(premise, conclusion, "Rule");
    }
  
    // 3) collect ALL attackers for each assumption
    for (const e of edges || []) {
      if (e.type !== "attack") continue;
  
      const src = idToNode.get(e.source);
      const tgt = idToNode.get(e.target);
      if (!src || !tgt || tgt.type !== "assumption") continue;
  
      const attacker = String(src.label || "").trim();
      const targetAssumption = String(tgt.label || "").trim();
      if (!attacker || !targetAssumption) continue;
  
      if (!attackersByAssumption.has(targetAssumption)) {
        attackersByAssumption.set(targetAssumption, new Set());
      }
      attackersByAssumption.get(targetAssumption).add(attacker);
    }
  
    // 4) each assumption gets exactly ONE contrary atom
    //    and every attacker proposition derives that contrary atom
    for (const assumption of assumptions) {
      const contraryAtom = makeContraryAtom(assumption);
      contraries[assumption] = contraryAtom;
      language.add(contraryAtom);
  
      const attackers = [...(attackersByAssumption.get(assumption) || new Set())];
  
      if (!attackers.length) {
        warnings.push(
          `assumption '${assumption}' had no attacker; added standalone contrary '${contraryAtom}'`
        );
        continue;
      }
  
      if (attackers.length > 1) {
        warnings.push(
          `assumption '${assumption}' has ${attackers.length} attackers; mapped all to single contrary atom '${contraryAtom}'`
        );
      }
  
      for (const attacker of attackers) {
        const ruleKey = `${attacker}=>${contraryAtom}`;
        if (seenContraryRule.has(ruleKey)) continue;
        seenContraryRule.add(ruleKey);
        addRule(attacker, contraryAtom, "ContraryRule");
      }
    }
  
    return {
      payload: {
        language: [...language],
        assumptions: [...assumptions],
        contraries,
        rules,
        query: query || null,
      },
      warnings,
    };
  }

function makeNodeMapHelpers() {
  const nodeMap = new Map();
  const edgeMap = new Map();
  const clusters = [];

  function addNode(id, label, type, clusterId, isFocus = false, count = null) {
    if (!id) return;

    if (nodeMap.has(id)) {
      const prev = nodeMap.get(id);
      prev.isFocus = Boolean(prev.isFocus || isFocus);
      if (count != null) {
        const current = Number(prev.count) || 0;
        prev.count = Math.max(current, Number(count) || 0) || null;
      }
      return;
    }

    nodeMap.set(id, {
      id,
      label,
      type,
      clusterId,
      isFocus: Boolean(isFocus),
      count: count != null ? (Number(count) || null) : null,
    });
  }

  function addEdge(source, target, type) {
    if (!source || !target) return;
    const key = `${type}::${source}::${target}`;
    if (edgeMap.has(key)) return;
    edgeMap.set(key, {
      id: `e_${edgeMap.size + 1}`,
      source,
      target,
      type,
    });
  }

  function addCluster(id, label) {
    clusters.push({ id, label });
  }

  return {
    nodeMap,
    edgeMap,
    clusters,
    addNode,
    addEdge,
    addCluster,
  };
}

// ===== Routes =====

// app.get("/api/health", async (req, res) => {
//   try {
//     const [rows] = await pool.query("SELECT 1 AS ok");
//     res.json({ ok: true, db: rows && rows[0] && rows[0].ok === 1 });
//   } catch (err) {
//     console.error("[/api/health] error:", err);
//     res.status(500).json({ ok: false, error: String(err) });
//   }
// });

app.get("/api/review-data", async (req, res) => {
  try {
    const topic = normalizeTopic(req.query.topic || "staff");
    const sentiment = normalizeSentiment(req.query.sentiment || "positive");

    const topicTable = getTopicTable(topic);
    const contraryTable = getContraryTable(topic);

    if (!sentiment || !topicTable || !contraryTable) {
        return res.json({ rows: [] });
    }

    // const existingTables = await getExistingTables([topicTable, contraryTable]);
    // if (!existingTables.has(topicTable) || !existingTables.has(contraryTable)) {
    //     return res.json({ rows: [] });
    // }

    const headKey = await findClaim(topic, sentiment);
    if (!headKey) {
        return res.json({ rows: [] });
    }

    const oppositeSentiment = sentiment === "Positive" ? "Negative" : "Positive";
    const oppositeHeadKey = await findClaim(topic, oppositeSentiment);

    const [mainRows] = await pool.query(
      `
      SELECT proposition, assumption, cnt
      FROM \`${topicTable}\`
      WHERE claim = ?
      ORDER BY cnt DESC, proposition ASC
      `,
      [headKey]
    );

    if (!mainRows.length) {
        return res.json({ rows: [] });
    }

    const cntByProposition = new Map();

    if (oppositeHeadKey) {
      const [oppositeRows] = await pool.query(
        `
        SELECT proposition, cnt
        FROM \`${topicTable}\`
        WHERE claim = ?
        ORDER BY proposition
        `,
        [oppositeHeadKey]
      );

      for (const row of oppositeRows) {
        cntByProposition.set(row.proposition, Number(row.cnt || 0));
      }
    }

    const assumptions = [...new Set(
      mainRows
        .map((r) => r.assumption)
        .filter((v) => v != null && String(v).trim() !== "")
    )];

    let contraryRows = [];
    if (assumptions.length) {
      const [rows] = await pool.query(
        `
        SELECT assumption, proposition
        FROM \`${contraryTable}\`
        WHERE assumption IN (?)
          AND isContrary = 1
        ORDER BY assumption, proposition
        `,
        [assumptions]
      );
      contraryRows = rows;
    }

    const contraryMap = new Map();

    for (const row of contraryRows) {
      const key = row.assumption;
      if (!contraryMap.has(key)) contraryMap.set(key, []);

      contraryMap.get(key).push({
        assumption: row.proposition,
        cnt_a: cntByProposition.get(row.proposition) ?? 0,
      });
    }

    for (const [, list] of contraryMap.entries()) {
      list.sort((a, b) => {
        const diff = Number(b.cnt_a || 0) - Number(a.cnt_a || 0);
        if (diff !== 0) return diff;
        return String(a.assumption || "").localeCompare(String(b.assumption || ""));
      });
    }

    const rowsOut = mainRows.map((r) => ({
      supporting: r.proposition,
      cnt_p: r.cnt,
      contraries: contraryMap.get(r.assumption) || [],
    }));

    return res.json({ rows: rowsOut });
  } catch (err) {
    console.error("[/api/review-data] error:", err);
    return res.status(500).json({ error: String(err) });
  }
});

app.get("/api/topic-ratios", async (req, res) => {
  try {
    const [headRows] = await pool.query(`
      SELECT claim, LOWER(Topic) AS topic, Sentiment
      FROM head
    `);

    const map = {};

    for (const row of headRows) {
      const topic = normalizeTopic(row.topic);
      const claim = row.claim;
      const sentiment = row.Sentiment;
      const topicTable = getTopicTable(topic);

      if (!topicTable) continue;

      const [sumRows] = await pool.query(
        `
        SELECT COALESCE(SUM(cnt), 0) AS total
        FROM \`${topicTable}\`
        WHERE claim = ?
        `,
        [claim]
      );

      const total = Number(sumRows[0]?.total || 0);

      if (!map[topic]) {
        map[topic] = {
          posTotal: 0,
          negTotal: 0,
          posPct: 0,
          negPct: 0,
        };
      }

      if (sentiment === "Positive") map[topic].posTotal += total;
      if (sentiment === "Negative") map[topic].negTotal += total;
    }

    for (const topic of Object.keys(map)) {
      const pos = map[topic].posTotal;
      const neg = map[topic].negTotal;
      const sum = pos + neg;

      if (sum > 0) {
        map[topic].posPct = Math.round((pos / sum) * 100);
        map[topic].negPct = 100 - map[topic].posPct;
      }
    }

    return res.json(map);
  } catch (err) {
    console.error("[/api/topic-ratios] error:", err);
    return res.status(500).json({ error: String(err) });
  }
});

app.get("/api/aba-graph", async (req, res) => {
    try {
      const topic = normalizeTopic(req.query.topic || "");
      const sentiment = normalizeSentiment(req.query.sentiment || "positive");
      const supporting = String(req.query.supporting || "").trim();
  
      const showAllContraryRaw = String(req.query.show_all_contrary || "0").trim().toLowerCase();
      const showAllContrary =
        showAllContraryRaw === "1" ||
        showAllContraryRaw === "true" ||
        showAllContraryRaw === "yes";
  
      const kRaw = Number(req.query.k);
      const K = Number.isFinite(kRaw) && kRaw > 0 ? Math.min(Math.floor(kRaw), 50) : 8;
  
      if (!topic || !sentiment || !supporting) {
        return res.status(400).json({ error: "topic, sentiment, and supporting are required" });
      }
  
      const topicTable = getTopicTable(topic);
      const contraryTable = getContraryTable(topic);
  
      if (!topicTable || !contraryTable) {
        return res.status(400).json({ error: "Unsupported topic" });
      }
  
      const claimA = await findClaim(topic, sentiment);
      if (!claimA) {
        return res.status(404).json({ error: "Claim not found for selected topic/sentiment" });
      }
  
      const oppositeSentiment = sentiment === "Positive" ? "Negative" : "Positive";
      const claimB = await findClaim(topic, oppositeSentiment);
  
      const [focusRows] = await pool.query(
        `
        SELECT claim, proposition, assumption, cnt
        FROM \`${topicTable}\`
        WHERE claim = ?
          AND proposition = ?
        LIMIT 1
        `,
        [claimA, supporting]
      );
  
      if (!focusRows.length) {
        return res.status(404).json({ error: "Selected supporting proposition not found in selected claim" });
      }
  
      const focusRow = focusRows[0];
      const focusAssumption = String(focusRow.assumption || "").trim();
  
      const graph = makeNodeMapHelpers();
  
      const clusterAId = `arg::${topic}::${claimA}`;
      graph.addCluster(clusterAId, claimA);
  
      const claimANodeId = `${clusterAId}::C::${claimA}`;
      const focusPNodeId = `${clusterAId}::P::${focusRow.proposition}`;
      const focusANodeId = `${clusterAId}::A::${focusAssumption}`;
  
      graph.addNode(claimANodeId, claimA, "claim", clusterAId, false, null);
      graph.addNode(focusPNodeId, focusRow.proposition, "proposition", clusterAId, true, focusRow.cnt);
      graph.addNode(focusANodeId, focusAssumption, "assumption", clusterAId, true, null);
  
      graph.addEdge(focusPNodeId, claimANodeId, "support");
      graph.addEdge(focusANodeId, claimANodeId, "support");
  
      let contraryCandidatesCount = 0;
      let layer1Rows = [];
      let layer2Rows = [];
      let attackEdgesCount = 0;
  
      if (claimB && focusAssumption) {
        const [countRows] = await pool.query(
          `
          SELECT COUNT(*) AS total
          FROM \`${contraryTable}\` c
          JOIN \`${topicTable}\` t
            ON t.proposition = c.proposition
           AND t.claim = ?
          WHERE c.assumption = ?
            AND c.isContrary = 1
          `,
          [claimB, focusAssumption]
        );
        contraryCandidatesCount = Number(countRows[0]?.total || 0);
  
        const limitSql1 = showAllContrary ? "" : "LIMIT ?";
        const params1 = showAllContrary
          ? [claimB, focusAssumption]
          : [claimB, focusAssumption, K];
  
        const [rows1] = await pool.query(
          `
          SELECT
            c.assumption AS attacked_assumption,
            c.proposition,
            t.claim,
            t.assumption AS paired_assumption,
            t.cnt
          FROM \`${contraryTable}\` c
          JOIN \`${topicTable}\` t
            ON t.proposition = c.proposition
           AND t.claim = ?
          WHERE c.assumption = ?
            AND c.isContrary = 1
          ORDER BY t.cnt DESC, c.proposition ASC
          ${limitSql1}
          `,
          params1
        );
        layer1Rows = rows1;
  
        const clusterBId = `arg::${topic}::${claimB}`;
        if (layer1Rows.length) {
          graph.addCluster(clusterBId, claimB);
          const claimBNodeId = `${clusterBId}::C::${claimB}`;
          graph.addNode(claimBNodeId, claimB, "claim", clusterBId, false, null);
  
          const layer1AssumptionNodeIds = new Map();
          const seenLayer1Props = new Set();
          const seenLayer1Assumptions = new Set();
  
          for (const row of layer1Rows) {
            const prop = String(row.proposition || "").trim();
            const ass = String(row.paired_assumption || "").trim();
            const cnt = Number(row.cnt || 0);
  
            if (!prop || !ass) continue;
  
            const pId = `${clusterBId}::P::${prop}`;
            const aId = `${clusterBId}::A::${ass}`;
  
            if (!seenLayer1Props.has(prop)) {
              graph.addNode(pId, prop, "proposition", clusterBId, false, cnt);
              graph.addEdge(pId, claimBNodeId, "support");
              seenLayer1Props.add(prop);
            }
  
            if (!seenLayer1Assumptions.has(ass)) {
              graph.addNode(aId, ass, "assumption", clusterBId, false, null);
              graph.addEdge(aId, claimBNodeId, "support");
              seenLayer1Assumptions.add(ass);
            }
  
            graph.addEdge(pId, focusANodeId, "attack");
            attackEdgesCount += 1;
            layer1AssumptionNodeIds.set(ass, aId);
          }
  
          const layer1Assumptions = [...new Set(
            layer1Rows.map((r) => String(r.paired_assumption || "").trim()).filter(Boolean)
          )];
  
          if (layer1Assumptions.length) {
            const limitSql2 = showAllContrary ? "" : "LIMIT ?";
            const params2 = showAllContrary
              ? [claimA, layer1Assumptions]
              : [claimA, layer1Assumptions, K * 20];
  
            const [rows2] = await pool.query(
              `
              SELECT
                c.assumption AS attacked_assumption,
                c.proposition,
                t.claim,
                t.assumption AS paired_assumption,
                t.cnt
              FROM \`${contraryTable}\` c
              JOIN \`${topicTable}\` t
                ON t.proposition = c.proposition
               AND t.claim = ?
              WHERE c.assumption IN (?)
                AND c.isContrary = 1
              ORDER BY c.assumption ASC, t.cnt DESC, c.proposition ASC
              ${limitSql2}
              `,
              params2
            );
            layer2Rows = rows2;
  
            const seenBottomAttack = new Set();
  
            for (const row of layer2Rows) {
              const attackedAss = String(row.attacked_assumption || "").trim();
              const prop = String(row.proposition || "").trim();
              const cnt = Number(row.cnt || 0);
  
              const targetAId = layer1AssumptionNodeIds.get(attackedAss);
              if (!targetAId || !prop) continue;
  
              const p2Id = `${clusterAId}::P2::${attackedAss}::${prop}`;
              const attackKey = `${p2Id}::${targetAId}`;
  
              if (seenBottomAttack.has(attackKey)) continue;
              seenBottomAttack.add(attackKey);
  
              graph.addNode(p2Id, prop, "proposition", clusterAId, false, cnt);
              graph.addEdge(p2Id, targetAId, "attack");
              attackEdgesCount += 1;
            }
          }
        }
      }
  
      const allNodes = Array.from(graph.nodeMap.values());
      const allEdges = Array.from(graph.edgeMap.values());
  
      const pyargBuild = buildPyArgPayloadFromGraph(allNodes, allEdges, claimA);
  
      let pyargResult = null;
      try {
        pyargResult = await runPyArgPreferred(pyargBuild.payload);
      } catch (pyErr) {
        pyargResult = { error: String(pyErr) };
      }
  
      return res.json({
        clusters: graph.clusters,
        nodes: allNodes.map((n) => ({ data: n })),
        edges: allEdges.map((e) => ({ data: e })),
        meta: {
          topic,
          sentiment,
          claimA,
          claimB: claimB || null,
          supporting,
          focusAssumption,
          attackEdgesCount,
          attackersCount: layer1Rows.length + layer2Rows.length,
          targetsCount:
            (layer1Rows.length ? 1 : 0) +
            [...new Set(layer2Rows.map((r) => String(r.attacked_assumption || "").trim()).filter(Boolean))].length,
          k: K,
          showAllContrary,
          contraryCandidatesCount,
          layer1Rows: layer1Rows.map((r) => ({
            proposition: r.proposition,
            attacked_assumption: r.attacked_assumption,
            paired_assumption: r.paired_assumption,
            count: Number(r.cnt || 0),
          })),
          layer2Rows: layer2Rows.map((r) => ({
            proposition: r.proposition,
            attacked_assumption: r.attacked_assumption,
            paired_assumption: r.paired_assumption,
            count: Number(r.cnt || 0),
          })),
          claimAPropositionsAll: [
            {
              supporting: focusRow.proposition,
              count: Number(focusRow.cnt || 0),
            },
          ],
          claimAAssumptionsAll: [
            {
              supporting: focusAssumption,
              count: null,
            },
          ],
          claimAAttackPairs: layer1Rows.map((r) => ({
            proposition: r.proposition,
            assumption: focusAssumption,
          })),
          claimALevel5Pairs: layer2Rows.map((r) => ({
            proposition: r.proposition,
            assumption: r.attacked_assumption,
            count: Number(r.cnt || 0),
          })),
          pyarg: pyargResult,
          pyargPayload: pyargBuild.payload,
          pyargWarnings: pyargBuild.warnings,
        },
      });
    } catch (err) {
      console.error("[/api/aba-graph] error:", err);
      return res.status(500).json({ error: String(err) });
    }
  });

app.post("/api/pyarg/preferred", async (req, res) => {
  try {
    const body = req.body || {};
    const result = await runPyArgPreferred(body);

    if (result && result.error) {
      return res.status(400).json(result);
    }

    return res.json(result);
  } catch (err) {
    console.error("[/api/pyarg/preferred] error:", err);
    return res.status(500).json({
      error: String(err),
      hint: "Ensure Python and py_arg are installed, or set PYTHON_EXECUTABLE.",
    });
  }
});

const PORT = Number(process.env.PORT || 3000);
console.log("[E] about to listen on port", PORT);

app.listen(PORT, () => {
  console.log("[F] API running at http://localhost:" + PORT);

  pool.query("SELECT DATABASE() AS db")
    .then(([rows]) => console.log("[G] DB connected to:", rows && rows[0] && rows[0].db))
    .catch((err) => console.error("[G] DB connect failed:", err));
});