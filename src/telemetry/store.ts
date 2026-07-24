import { INCIDENTS, IncidentScenario, LogEntry, TraceSpan, ServiceMetrics, DeploymentEvent } from './incidents';

export interface OutboxEmail {
  id: string;
  recipient: string;
  subject: string;
  highLevelSummary: string;
  attachedLogFileName: string;
  attachedLogContent: string;
  sentAt: string;
}

export class TelemetryStore {
  private activeIncidentId: string = 'incident-1';
  private outbox: OutboxEmail[] = [];
  private customLogs: LogEntry[] = [];

  constructor() {
    // Initialize outbox empty or with a welcome notification
  }

  public getActiveIncident(): IncidentScenario {
    return INCIDENTS[this.activeIncidentId] || INCIDENTS['incident-1'];
  }

  public setActiveIncident(incidentId: string): IncidentScenario {
    if (INCIDENTS[incidentId]) {
      this.activeIncidentId = incidentId;
      this.customLogs = [];
    }
    return this.getActiveIncident();
  }

  public getAllIncidentsList() {
    return Object.values(INCIDENTS).map(i => ({
      id: i.id,
      name: i.name,
      description: i.description,
      symptom: i.symptom
    }));
  }

  public searchLogs(service?: string, query?: string, level?: string): LogEntry[] {
    const incident = this.getActiveIncident();
    const allLogs = [...incident.logs, ...this.customLogs];
    
    return allLogs.filter(log => {
      if (service && log.service !== service && service !== 'all') return false;
      if (level && level !== 'ALL' && log.level !== level) return false;
      if (query && query.trim() !== '') {
        const q = query.toLowerCase();
        const matchesMsg = log.message.toLowerCase().includes(q);
        const matchesAttr = JSON.stringify(log.attributes).toLowerCase().includes(q);
        if (!matchesMsg && !matchesAttr) return false;
      }
      return true;
    });
  }

  public fetchTraces(traceId?: string, minDurationMs?: number, onlyErrors?: boolean): TraceSpan[] {
    const incident = this.getActiveIncident();
    return incident.traces.filter(span => {
      if (traceId && span.traceId !== traceId && !span.traceId.includes(traceId)) return false;
      if (minDurationMs && span.durationMs < minDurationMs) return false;
      if (onlyErrors && span.status !== 'ERROR') return false;
      return true;
    });
  }

  public getMetrics(service: string, metricName?: string): ServiceMetrics | null {
    const incident = this.getActiveIncident();
    const metrics = incident.metrics.find(m => m.service === service);
    return metrics || null;
  }

  public getDeployments(service?: string, limit: number = 5): DeploymentEvent[] {
    const incident = this.getActiveIncident();
    let deps = incident.deployments;
    if (service && service !== 'all') {
      deps = deps.filter(d => d.service === service);
    }
    return deps.slice(0, limit);
  }

  public addOutboxEmail(email: Omit<OutboxEmail, 'id' | 'sentAt'>): OutboxEmail {
    const newEmail: OutboxEmail = {
      ...email,
      id: `msg-${Math.random().toString(36).substring(2, 9)}`,
      sentAt: new Date().toISOString()
    };
    this.outbox.unshift(newEmail);
    return newEmail;
  }

  public getOutbox(): OutboxEmail[] {
    return this.outbox;
  }

  public clearOutbox(): void {
    this.outbox = [];
  }
}

// Global instance for the Worker
export const globalStore = new TelemetryStore();
