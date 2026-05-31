/**
 * Sesame Hub 3 IR Proxy - Cloudflare Worker
 *
 * iPhoneショートカットからHTTP POSTを受け取り、
 * WebSocket経由でHub 3に赤外線コマンドを送信する。
 *
 * Usage:
 *   POST https://<worker>.workers.dev/ir
 *   Headers: { "Authorization": "Bearer <AUTH_SECRET>" }
 *   Body: { "action": "on" }  or  { "action": "off" }
 */

export default {
  async fetch(request, env) {
    // CORS preflight
    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: corsHeaders(),
      });
    }

    // Only accept POST to /ir
    const url = new URL(request.url);
    if (url.pathname !== "/ir" || request.method !== "POST") {
      return jsonResponse({ error: "POST /ir only" }, 404);
    }

    // --- Auth check ---
    const authHeader = request.headers.get("Authorization") || "";
    const token = authHeader.replace("Bearer ", "");
    if (!token || token !== env.AUTH_SECRET) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }

    // --- Parse body ---
    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: 'Invalid JSON. Send {"action":"on"} or {"action":"off"}' }, 400);
    }

    const action = (body.action || "").toLowerCase();
    if (action !== "on" && action !== "off") {
      return jsonResponse({ error: 'action must be "on" or "off"' }, 400);
    }

    const command = action === "on" ? env.IR_COMMAND_ON : env.IR_COMMAND_OFF;

    // --- Get Cognito ID token ---
    let idToken;
    try {
      idToken = await refreshCognitoToken(env);
    } catch (err) {
      return jsonResponse({ error: "Token refresh failed", detail: err.message }, 500);
    }

    // --- Send IR command via WebSocket ---
    try {
      const result = await sendIRCommand(env, idToken, command);
      return jsonResponse({ ok: true, action, result });
    } catch (err) {
      return jsonResponse({ error: "IR command failed", detail: err.message }, 500);
    }
  },
};

// ──────────────────────────────────────────────
// Cognito Token Refresh
// ──────────────────────────────────────────────

async function refreshCognitoToken(env) {
  const endpoint = `https://cognito-idp.${env.COGNITO_REGION}.amazonaws.com/`;

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-amz-json-1.1",
      "X-Amz-Target": "AWSCognitoIdentityProviderService.InitiateAuth",
    },
    body: JSON.stringify({
      AuthFlow: "REFRESH_TOKEN_AUTH",
      ClientId: env.COGNITO_CLIENT_ID,
      AuthParameters: {
        REFRESH_TOKEN: env.COGNITO_REFRESH_TOKEN,
        DEVICE_KEY: env.COGNITO_DEVICE_KEY,
      },
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    console.error(`[Cognito Error Detail] Status: ${res.status}, Response: ${text}`);
    throw new Error(`Cognito ${res.status}: ${text}`);
  }

  const data = await res.json();
  const idToken = data?.AuthenticationResult?.IdToken;
  if (!idToken) {
    throw new Error("No IdToken in Cognito response");
  }
  return idToken;
}

// ──────────────────────────────────────────────
// WebSocket IR Command
// ──────────────────────────────────────────────

async function sendIRCommand(env, idToken, command) {
  let wsUrl = `${env.WEBSOCKET_URL}?token=${idToken}&lang=en-US`;

  if (wsUrl.startsWith("wss://")) {
    wsUrl = wsUrl.replace("wss://", "https://");
  }

  // Cloudflare Workers WebSocket client
  const wsResp = await fetch(wsUrl, {
    headers: { Upgrade: "websocket" },
  });

  const ws = wsResp.webSocket;
  if (!ws) {
    throw new Error("WebSocket upgrade failed");
  }
  ws.accept();

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      ws.close();
      reject(new Error("WebSocket timeout (10s)"));
    }, 10000);

    let sendIRDone = false;
    let updateDone = false;

    ws.addEventListener("message", (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return; // ignore non-JSON
      }

      // sendIR response
      if (msg.op === "sendIR" && msg.code === 200) {
        sendIRDone = true;

        // Now send updateRemoteState
        const updatePayload = {
          action: "biz3IRRemote",
          op: "updateRemoteState",
          deviceId: env.HUB3_DEVICE_ID,
          uuid: env.IR_DEVICE_UUID,
          state: command,
          companyID: "ch_CandyhouseMobile",
        };
        ws.send(JSON.stringify(updatePayload));
      }

      // updateRemoteState response
      if (msg.op === "updateRemoteState" && msg.code === 200) {
        updateDone = true;
      }

      // Both done → success
      if (sendIRDone && updateDone) {
        clearTimeout(timeout);
        ws.close();
        resolve("success");
      }
    });

    ws.addEventListener("error", (event) => {
      clearTimeout(timeout);
      reject(new Error("WebSocket error: " + (event.message || "unknown")));
    });

    ws.addEventListener("close", () => {
      clearTimeout(timeout);
      if (sendIRDone && updateDone) {
        resolve("success");
      } else {
        reject(new Error("WebSocket closed before completion"));
      }
    });

    // Send the IR command
    const sendPayload = {
      action: "biz3IRRemote",
      op: "sendIR",
      deviceId: env.HUB3_DEVICE_ID,
      command: command,
      operation: "remoteEmit",
      irType: 49152,
      companyID: "ch_CandyhouseMobile",
      irDeviceUUID: env.IR_DEVICE_UUID,
    };
    ws.send(JSON.stringify(sendPayload));
  });
}

// ──────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...corsHeaders(),
    },
  });
}

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  };
}
