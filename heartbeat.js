// HOLON-META: {"morphic_field":"agent-state:4c67a2b1-6830-44ec-97b1-7c8f93722add"}
/**
 * Holon Mesh Heartbeat Agent v1.0
 * ================================
 * Runs inside each angel's code-server environment.
 * Connects to the Mesh Orchestrator via WebSocket and:
 * 1. Registers the node (tier, name, domain)
 * 2. Sends heartbeat every 30s with current status
 * 3. Listens for incoming signals and routes them
 * 4. Reports task completion back to orchestrator
 *
 * Usage: node heartbeat.js
 * Env vars:
 *   MESH_URL      - WebSocket URL of orchestrator (default: wss://mesh.ofshore.dev/ws)
 *   NODE_ID       - Unique node ID (default: hostname)
 *   NODE_NAME     - Display name (default: hostname)
 *   NODE_TIER     - 0=orchestrator, 1=archangel, 2=angel (default: 2)
 *   NODE_DOMAIN   - Public domain of this node
 *   NODE_COLOR    - Hex color for visualization
 *   MESH_TOKEN    - Shared secret. Required: TASK signals are refused without it.
 */

const WebSocket = require("ws");
const os = require("os");
const crypto = require("crypto");
const { execSync } = require("child_process");

// ── Config ─────────────────────────────────────────────────────────────────────
const MESH_TOKEN = process.env.MESH_TOKEN;
const MESH_URL   = process.env.MESH_URL   || "wss://mesh.ofshore.dev/ws";
const NODE_ID    = process.env.NODE_ID    || os.hostname();
const NODE_NAME  = process.env.NODE_NAME  || os.hostname().toUpperCase();
const NODE_TIER  = parseInt(process.env.NODE_TIER || "2");
const NODE_DOMAIN = process.env.NODE_DOMAIN || `${NODE_ID}.ofshore.dev`;
const NODE_COLOR = process.env.NODE_COLOR || "#00d4ff";
const HEARTBEAT_INTERVAL = parseInt(process.env.HEARTBEAT_INTERVAL || "30000");

// ── State ──────────────────────────────────────────────────────────────────────
let ws = null;
let reconnectTimer = null;
let heartbeatTimer = null;
let registered = false;
let signalHandlers = new Map();

// ── Authorization ──────────────────────────────────────────────────────────────
// Compare SHA-256 digests so timingSafeEqual always gets equal-length buffers.
// Fails closed: when MESH_TOKEN is unset, nothing is authorized.
function tokenMatches(provided) {
  if (!MESH_TOKEN || typeof provided !== "string") return false;
  const a = crypto.createHash("sha256").update(provided).digest();
  const b = crypto.createHash("sha256").update(MESH_TOKEN).digest();
  return crypto.timingSafeEqual(a, b);
}

// ── System metrics ─────────────────────────────────────────────────────────────
function getSystemMetrics() {
  try {
    const cpuLoad = os.loadavg()[0];
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const memUsed = Math.round(((totalMem - freeMem) / totalMem) * 100);
    const uptime = os.uptime();
    return { cpuLoad: Math.round(cpuLoad * 100) / 100, memUsed, uptime };
  } catch {
    return { cpuLoad: 0, memUsed: 0, uptime: 0 };
  }
}

function measureLatency(start) {
  return Date.now() - start;
}

// ── WebSocket connection ───────────────────────────────────────────────────────
function connect() {
  console.log(`[HEARTBEAT] Connecting to ${MESH_URL}...`);

  ws = new WebSocket(MESH_URL, { handshakeTimeout: 5000 });

  ws.on("open", () => {
    console.log(`[HEARTBEAT] Connected to Mesh Orchestrator`);
    clearTimeout(reconnectTimer);

    // Register node
    const metrics = getSystemMetrics();
    ws.send(JSON.stringify({
      type: "REGISTER",
      nodeId: NODE_ID,
      name: NODE_NAME,
      tier: NODE_TIER,
      domain: NODE_DOMAIN,
      color: NODE_COLOR,
      status: "healthy",
      latency: 0,
      token: MESH_TOKEN,
      ...metrics,
    }));

    // Start heartbeat
    heartbeatTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        const start = Date.now();
        const metrics = getSystemMetrics();
        ws.send(JSON.stringify({
          type: "HEARTBEAT",
          nodeId: NODE_ID,
          status: "healthy",
          latency: measureLatency(start),
          timestamp: new Date().toISOString(),
          ...metrics,
        }));
      }
    }, HEARTBEAT_INTERVAL);
  });

  ws.on("message", (data) => {
    try {
      const msg = JSON.parse(data.toString());

      switch (msg.type) {
        case "REGISTERED":
          registered = true;
          console.log(`[HEARTBEAT] Registered as ${NODE_ID} | Routes: ${msg.routes?.length || 0}`);
          break;

        case "HEARTBEAT_ACK":
          // Silent ack
          break;

        case "SIGNAL":
          handleSignal(msg.signal);
          break;

        case "MESH_UPDATE":
          console.log(`[HEARTBEAT] Mesh update: ${msg.nodes?.length || 0} nodes, ${msg.routes?.length || 0} routes`);
          break;

        case "SIGNAL_ROUTED":
          console.log(`[HEARTBEAT] Signal routed to ${msg.delivered?.length || 0} nodes`);
          break;
      }
    } catch (e) {
      console.error("[HEARTBEAT] Parse error:", e.message);
    }
  });

  ws.on("close", () => {
    console.log("[HEARTBEAT] Disconnected. Reconnecting in 10s...");
    registered = false;
    clearInterval(heartbeatTimer);
    reconnectTimer = setTimeout(connect, 10000);
  });

  ws.on("error", (err) => {
    console.error("[HEARTBEAT] WS error:", err.message);
  });
}

// ── Signal handler ─────────────────────────────────────────────────────────────
function handleSignal(signal) {
  if (!signal) return;
  // Never log the shared secret that TASK signals carry.
  const loggedPayload = signal.payload && typeof signal.payload === "object"
    ? { ...signal.payload, token: signal.payload.token !== undefined ? "[redacted]" : undefined }
    : signal.payload;
  console.log(`[SIGNAL] ${signal.type} from ${signal.sourceId} | payload:`, loggedPayload);

  // Built-in handlers
  switch (signal.type) {
    case "PING":
      sendSignal({
        type: "RESPONSE",
        sourceId: NODE_ID,
        targets: [signal.sourceId],
        routing: "SHORTEST_PATH",
        payload: { pong: true, nodeId: NODE_ID, timestamp: Date.now() },
      });
      break;

    case "STATUS_REQUEST":
      const metrics = getSystemMetrics();
      sendSignal({
        type: "RESPONSE",
        sourceId: NODE_ID,
        targets: [signal.sourceId],
        routing: "SHORTEST_PATH",
        payload: { nodeId: NODE_ID, name: NODE_NAME, domain: NODE_DOMAIN, ...metrics },
      });
      break;

    case "TASK": {
      // Only execute commands that carry the shared MESH_TOKEN
      if (!tokenMatches(signal.payload?.token)) {
        console.warn(`[TASK] Refused TASK from ${signal.sourceId}: unauthorized`);
        sendSignal({
          type: "RESPONSE",
          sourceId: NODE_ID,
          targets: [signal.sourceId],
          routing: "SHORTEST_PATH",
          payload: { success: false, error: "unauthorized", nodeId: NODE_ID },
        });
        break;
      }
      // Execute task payload
      if (signal.payload?.command) {
        try {
          const result = execSync(signal.payload.command, { timeout: 10000 }).toString().trim();
          sendSignal({
            type: "RESPONSE",
            sourceId: NODE_ID,
            targets: [signal.sourceId],
            routing: "SHORTEST_PATH",
            payload: { success: true, result, nodeId: NODE_ID },
          });
        } catch (e) {
          sendSignal({
            type: "RESPONSE",
            sourceId: NODE_ID,
            targets: [signal.sourceId],
            routing: "SHORTEST_PATH",
            payload: { success: false, error: e.message, nodeId: NODE_ID },
          });
        }
      }
      break;
    }

    case "BROADCAST":
      console.log(`[BROADCAST] Message from ${signal.sourceId}:`, signal.payload);
      break;
  }

  // Custom handlers
  const handler = signalHandlers.get(signal.type);
  if (handler) handler(signal);
}

// ── Send signal ────────────────────────────────────────────────────────────────
function sendSignal(signal) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({
      type: "SIGNAL",
      signal: { ...signal, id: `${NODE_ID}-${Date.now()}`, ttl: 10 },
    }));
  }
}

// ── Public API ─────────────────────────────────────────────────────────────────
module.exports = { sendSignal, onSignal: (type, handler) => signalHandlers.set(type, handler) };

// ── Start ──────────────────────────────────────────────────────────────────────
connect();

console.log(`[HEARTBEAT] Agent started`);
console.log(`[HEARTBEAT] Node: ${NODE_ID} (${NODE_NAME}) | Tier: ${NODE_TIER} | Domain: ${NODE_DOMAIN}`);
console.log(`[HEARTBEAT] Mesh: ${MESH_URL}`);
if (!MESH_TOKEN) {
  console.warn("[HEARTBEAT] MESH_TOKEN is not set: the orchestrator will reject this node's REGISTER and TASK signals will be refused");
}

// Graceful shutdown
process.on("SIGTERM", () => {
  console.log("[HEARTBEAT] Shutting down...");
  clearInterval(heartbeatTimer);
  clearTimeout(reconnectTimer);
  if (ws) ws.close();
  process.exit(0);
});
