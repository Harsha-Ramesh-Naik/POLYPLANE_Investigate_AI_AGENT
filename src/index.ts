import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { globalStore } from './telemetry/store';
import { runAgentLoop, SSEWriter } from './agent/engine';

type Bindings = {
  AI: any;
  ASSETS?: {
    fetch: (req: Request) => Promise<Response>;
  };
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  RESEND_API_KEY?: string;
};

const app = new Hono<{ Bindings: Bindings }>();

// CORS headers for local testing or custom UIs
app.use('/api/*', async (c, next) => {
  await next();
  c.header('Access-Control-Allow-Origin', '*');
  c.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  c.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
});

app.options('/api/*', (c) => c.text('OK'));

// --- Agent Investigation SSE Endpoint ---
app.post('/api/agent/investigate', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const query = body.query || 'Investigate the current active incident and explain what broke, since when, and the root cause. Send an email report if critical.';
  const recipient = body.recipient || undefined;

  return streamSSE(c, async (stream) => {
    const writer: SSEWriter = {
      write: async (event: string, data: any) => {
        await stream.writeSSE({
          event,
          data: JSON.stringify(data)
        });
      }
    };

    await runAgentLoop(
      query,
      c.env.AI,
      writer,
      c.env,
      8,
      { recipient }
    );
  });
});

// --- Telemetry Endpoints ---
app.get('/api/telemetry/topology', (c) => {
  const incident = globalStore.getActiveIncident();
  return c.json({
    activeIncidentId: incident.id,
    incidentName: incident.name,
    description: incident.description,
    symptom: incident.symptom,
    topology: incident.topology
  });
});

app.get('/api/telemetry/incidents', (c) => {
  return c.json({
    activeIncidentId: globalStore.getActiveIncident().id,
    incidents: globalStore.getAllIncidentsList()
  });
});

app.post('/api/telemetry/incident', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  if (!body.incidentId) {
    return c.json({ error: 'incidentId parameter required' }, 400);
  }
  const updated = globalStore.setActiveIncident(body.incidentId);
  return c.json({ status: 'SUCCESS', activeIncident: updated.id, name: updated.name });
});

app.get('/api/telemetry/logs', (c) => {
  const service = c.req.query('service') || 'all';
  const query = c.req.query('query') || '';
  const level = c.req.query('level') || 'ALL';
  const logs = globalStore.searchLogs(service, query, level);
  return c.json({ count: logs.length, logs });
});

app.get('/api/telemetry/traces', (c) => {
  const traceId = c.req.query('traceId');
  const minDurationMs = Number(c.req.query('minDurationMs')) || 0;
  const onlyErrors = c.req.query('onlyErrors') === 'true';
  const traces = globalStore.fetchTraces(traceId, minDurationMs, onlyErrors);
  return c.json({ count: traces.length, traces });
});

// --- Live Outbox Endpoints ---
app.get('/api/outbox', (c) => {
  return c.json({ outbox: globalStore.getOutbox() });
});

app.delete('/api/outbox', (c) => {
  globalStore.clearOutbox();
  return c.json({ status: 'SUCCESS', message: 'Outbox cleared' });
});

// --- Static Asset Serving (Cloudflare Workers Assets / Fallback) ---
app.get('*', async (c) => {
  if (c.env.ASSETS) {
    return await c.env.ASSETS.fetch(c.req.raw);
  }
  return c.text('EdgeSentry API running. Serve static assets via Cloudflare Assets or connect UI.', 200);
});

export default app;
