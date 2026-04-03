#!/bin/bash
# Holon Mesh Heartbeat Agent — Install Script
# Run this inside each angel's code-server terminal
# Usage: curl -sSL https://raw.githubusercontent.com/szachmacik/holon-mesh-agent/main/install.sh | bash

set -e

AGENT_DIR="$HOME/.holon-mesh"
MESH_URL="${MESH_URL:-wss://mesh.ofshore.dev/ws}"
NODE_ID="${NODE_ID:-$(hostname)}"
NODE_NAME="${NODE_NAME:-$(hostname | tr '[:lower:]' '[:upper:]')}"
NODE_TIER="${NODE_TIER:-2}"
NODE_DOMAIN="${NODE_DOMAIN:-${NODE_ID}.ofshore.dev}"
NODE_COLOR="${NODE_COLOR:-#00d4ff}"

echo "=== Holon Mesh Heartbeat Agent Installer ==="
echo "Node ID:    $NODE_ID"
echo "Node Name:  $NODE_NAME"
echo "Tier:       $NODE_TIER"
echo "Domain:     $NODE_DOMAIN"
echo "Mesh URL:   $MESH_URL"
echo ""

# Create agent directory
mkdir -p "$AGENT_DIR"
cd "$AGENT_DIR"

# Download agent
if command -v curl &>/dev/null; then
  curl -sSL "https://raw.githubusercontent.com/szachmacik/holon-mesh-agent/main/heartbeat.js" -o heartbeat.js
elif command -v wget &>/dev/null; then
  wget -q "https://raw.githubusercontent.com/szachmacik/holon-mesh-agent/main/heartbeat.js" -O heartbeat.js
else
  echo "ERROR: curl or wget required"
  exit 1
fi

# Create package.json
cat > package.json << EOF
{
  "name": "holon-mesh-agent",
  "version": "1.0.0",
  "main": "heartbeat.js",
  "dependencies": { "ws": "^8.16.0" }
}
EOF

# Install dependencies
npm install --silent

# Create .env
cat > .env << EOF
MESH_URL=$MESH_URL
NODE_ID=$NODE_ID
NODE_NAME=$NODE_NAME
NODE_TIER=$NODE_TIER
NODE_DOMAIN=$NODE_DOMAIN
NODE_COLOR=$NODE_COLOR
HEARTBEAT_INTERVAL=30000
EOF

# Create systemd service (if available)
if command -v systemctl &>/dev/null && [ -d "/etc/systemd/system" ] 2>/dev/null; then
  cat > /tmp/holon-mesh-agent.service << EOF
[Unit]
Description=Holon Mesh Heartbeat Agent
After=network.target

[Service]
Type=simple
User=$USER
WorkingDirectory=$AGENT_DIR
EnvironmentFile=$AGENT_DIR/.env
ExecStart=$(which node) $AGENT_DIR/heartbeat.js
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF
  sudo mv /tmp/holon-mesh-agent.service /etc/systemd/system/
  sudo systemctl daemon-reload
  sudo systemctl enable holon-mesh-agent
  sudo systemctl start holon-mesh-agent
  echo "✓ Systemd service installed and started"
else
  # Fallback: run in background with nohup
  nohup env $(cat .env | xargs) node heartbeat.js > "$AGENT_DIR/agent.log" 2>&1 &
  echo $! > "$AGENT_DIR/agent.pid"
  echo "✓ Agent started (PID: $(cat $AGENT_DIR/agent.pid))"
fi

echo ""
echo "=== Installation complete ==="
echo "Logs: $AGENT_DIR/agent.log"
echo "Stop: kill \$(cat $AGENT_DIR/agent.pid)"
