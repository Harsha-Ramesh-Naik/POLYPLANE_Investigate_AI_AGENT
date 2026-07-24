import { globalStore } from '../telemetry/store';

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: {
    type: string;
    properties: Record<string, any>;
    required?: string[];
  };
}

export const TOOLS: ToolDefinition[] = [
  {
    name: 'get_service_topology',
    description: 'Retrieves the complete architectural graph of microservices and their dependencies. Always call this first when starting an investigation to understand how traffic flows and which upstream/downstream services might be affected.',
    parameters: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'search_logs',
    description: 'Queries application logs across services. Filter by service name, keyword query, or severity level (INFO, WARN, ERROR) to find stack traces and error messages.',
    parameters: {
      type: 'object',
      properties: {
        service: { type: 'string', description: 'Name of the service (e.g. billing-gateway, auth-service, checkout-api, edge-router) or "all"' },
        query: { type: 'string', description: 'Keyword or error substring to search for inside messages and attributes (e.g. "TimeoutError" or "pool")' },
        level: { type: 'string', description: 'Severity level filter: "ALL", "INFO", "WARN", or "ERROR"', enum: ['ALL', 'INFO', 'WARN', 'ERROR'] }
      },
      required: ['service', 'level']
    }
  },
  {
    name: 'fetch_trace_spans',
    description: 'Fetches distributed trace spans. Use this to inspect exact latency breakdown across parent and child spans, find slow database queries, or see where HTTP 5xx errors originated.',
    parameters: {
      type: 'object',
      properties: {
        traceId: { type: 'string', description: 'Optional trace ID to filter specific distributed trace hierarchy' },
        minDurationMs: { type: 'number', description: 'Only return spans with duration greater than this threshold in milliseconds (e.g., 1000 for slow requests)' },
        onlyErrors: { type: 'boolean', description: 'If true, only returns spans marked with status ERROR' }
      }
    }
  },
  {
    name: 'get_service_metrics',
    description: 'Retrieves time-series metrics (p50/p99 latency in ms, error rate percentage, and CPU utilization percentage) for a specific service over recent timestamps.',
    parameters: {
      type: 'object',
      properties: {
        service: { type: 'string', description: 'Target service name (e.g. billing-gateway, auth-service, inventory-db)' }
      },
      required: ['service']
    }
  },
  {
    name: 'inspect_deployment_diff',
    description: 'Returns recent git commits, pull request summaries, author emails, and environment variable changes for a service. Essential for correlating when an anomaly started with recently merged code.',
    parameters: {
      type: 'object',
      properties: {
        service: { type: 'string', description: 'Service name to check deployment history for, or "all"' },
        limit: { type: 'number', description: 'Maximum number of commits to return (default 3)' }
      },
      required: ['service']
    }
  },
  {
    name: 'send_incident_report_email',
    description: 'Dispatches an automated email to the concerned engineering lead with a high-level summary of the root cause and attaches the relevant error log dump. MUST be called when you have successfully determined the root cause of an incident or when requested by the user.',
    parameters: {
      type: 'object',
      properties: {
        recipient: { type: 'string', description: 'Email address of the concerned person or engineering lead (e.g., alex@polylane.io or sreo@company.com)' },
        subject: { type: 'string', description: 'Subject line of the incident alert (e.g., [CRITICAL ALERT] Billing Gateway Redis Pool Exhaustion)' },
        highLevelSummary: { type: 'string', description: 'A clean, executive high-level summary explaining what broke, why it broke (exact commit/PR if found), and immediate remediation steps.' },
        attachedLogContent: { type: 'string', description: 'Complete error log dump and stack trace text to attach to the email.' }
      },
      required: ['recipient', 'subject', 'highLevelSummary', 'attachedLogContent']
    }
  }
];

export async function executeTool(name: string, args: Record<string, any>, env?: any): Promise<any> {
  try {
    switch (name) {
      case 'get_service_topology': {
        const incident = globalStore.getActiveIncident();
        return {
          incidentName: incident.name,
          symptom: incident.symptom,
          topology: incident.topology
        };
      }
      case 'search_logs': {
        const service = args.service || 'all';
        const query = args.query || '';
        const level = args.level || 'ALL';
        const logs = globalStore.searchLogs(service, query, level);
        return { count: logs.length, logs };
      }
      case 'fetch_trace_spans': {
        const traceId = args.traceId;
        const minDurationMs = args.minDurationMs || 0;
        const onlyErrors = args.onlyErrors || false;
        const traces = globalStore.fetchTraces(traceId, minDurationMs, onlyErrors);
        return { count: traces.length, traces };
      }
      case 'get_service_metrics': {
        const service = args.service;
        if (!service) return { error: 'Service parameter is required' };
        const metrics = globalStore.getMetrics(service);
        return metrics || { error: `No metrics found for service '${service}'` };
      }
      case 'inspect_deployment_diff': {
        const service = args.service || 'all';
        const limit = args.limit || 5;
        const deployments = globalStore.getDeployments(service, limit);
        return { count: deployments.length, deployments };
      }
      case 'send_incident_report_email': {
        const recipient = args.recipient || 'naikharsha598@gmail.com';
        const subject = args.subject || '[ALERT] Incident Investigation Report';
        const highLevelSummary = args.highLevelSummary || 'Incident detected and investigated.';
        const attachedLogContent = args.attachedLogContent || 'No logs provided.';
        const attachedLogFileName = `incident_${globalStore.getActiveIncident().id}_error_dump.log`;

        // Store inside our live UI Outbox
        const outboxEntry = globalStore.addOutboxEmail({
          recipient,
          subject,
          highLevelSummary,
          attachedLogFileName,
          attachedLogContent
        });

        // Optional: If RESEND_API_KEY or Cloudflare Email binding exists in env, send real email
        let liveEmailSent = false;
        if (env && env.RESEND_API_KEY) {
          try {
            await fetch('https://api.resend.com/emails', {
              method: 'POST',
              headers: {
                'Authorization': `Bearer ${env.RESEND_API_KEY}`,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({
                from: 'EdgeSentry Agent <alerts@polylane.io>',
                to: [recipient],
                subject: subject,
                text: `${highLevelSummary}\n\n[See attachment for error log dump]`,
                attachments: [
                  {
                    filename: attachedLogFileName,
                    content: btoa(attachedLogContent)
                  }
                ]
              })
            });
            liveEmailSent = true;
          } catch (err) {
            console.error('Failed to send live Resend email:', err);
          }
        }

        return {
          status: 'SUCCESS',
          message: `Automated email dispatched successfully to ${recipient} with log attachment (${attachedLogFileName}). Recorded in live Outbox.`,
          outboxId: outboxEntry.id,
          liveEmailSent
        };
      }
      default:
        return { error: `Unknown tool name: ${name}` };
    }
  } catch (err: any) {
    return { error: `Tool execution failed: ${err.message || err}` };
  }
}
