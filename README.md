# holon-mesh-agent

Heartbeat agent that connects a node to the HOLON Mesh orchestrator over WebSocket.

## Configuration

| Variable | Required | Notes |
| --- | --- | --- |
| `MESH_TOKEN` | **Yes** | Shared secret that must match the orchestrator's `MESH_TOKEN`. It is sent in `REGISTER`, and `TASK` signals are executed only when `payload.token` equals it. If it is unset, `TASK` signals are refused with `error: "unauthorized"` and the orchestrator rejects this node's registration. There is no default value. |
| `MESH_URL` | No | Orchestrator WebSocket URL. |
| `NODE_ID`, `NODE_NAME`, `NODE_TIER`, `NODE_DOMAIN`, `NODE_COLOR`, `HEARTBEAT_INTERVAL` | No | See the header of `heartbeat.js`. |

## Usage

```sh
MESH_TOKEN=... node heartbeat.js
```
