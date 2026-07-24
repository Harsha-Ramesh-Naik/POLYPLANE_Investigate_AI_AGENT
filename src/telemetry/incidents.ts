export interface LogEntry {
  id: string;
  timestamp: string;
  service: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  message: string;
  attributes: Record<string, any>;
}

export interface TraceSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  service: string;
  name: string;
  startTime: string;
  durationMs: number;
  status: 'OK' | 'ERROR';
  attributes: Record<string, any>;
}

export interface MetricPoint {
  timestamp: string;
  value: number;
}

export interface ServiceMetrics {
  service: string;
  p50LatencyMs: MetricPoint[];
  p99LatencyMs: MetricPoint[];
  errorRatePct: MetricPoint[];
  cpuUsagePct: MetricPoint[];
}

export interface DeploymentEvent {
  commitSha: string;
  author: string;
  timestamp: string;
  service: string;
  summary: string;
  diffSnippet?: string;
  envChanges?: Record<string, string>;
}

export interface ServiceTopologyNode {
  service: string;
  type: 'gateway' | 'service' | 'database' | 'cache' | 'queue';
  dependencies: string[];
  description: string;
}

export interface IncidentScenario {
  id: string;
  name: string;
  description: string;
  symptom: string;
  topology: ServiceTopologyNode[];
  logs: LogEntry[];
  traces: TraceSpan[];
  metrics: ServiceMetrics[];
  deployments: DeploymentEvent[];
}

const BASE_TOPOLOGY: ServiceTopologyNode[] = [
  { service: 'edge-router', type: 'gateway', dependencies: ['auth-service', 'checkout-api'], description: 'Global Cloudflare Edge API Gateway' },
  { service: 'auth-service', type: 'service', dependencies: ['redis-cache'], description: 'Authentication and JWT validation service' },
  { service: 'checkout-api', type: 'service', dependencies: ['billing-gateway', 'inventory-db'], description: 'Core e-commerce checkout orchestration' },
  { service: 'billing-gateway', type: 'service', dependencies: ['redis-cache', 'stripe-api'], description: 'Payment processing and invoice service' },
  { service: 'redis-cache', type: 'cache', dependencies: [], description: 'Distributed session and token cache cluster' },
  { service: 'inventory-db', type: 'database', dependencies: [], description: 'Postgres transactional database for stock management' }
];

export const INCIDENTS: Record<string, IncidentScenario> = {
  'incident-1': {
    id: 'incident-1',
    name: 'Incident #1: Redis Connection Pool Exhaustion in Billing Gateway',
    description: 'A recent deployment to billing-gateway introduced an unindexed query loop inside checkout validation, causing Redis connection pool exhaustion across services.',
    symptom: 'Spike in HTTP 504 Gateway Timeouts on /api/v1/checkout. p99 latency jumped from 120ms to over 3,500ms.',
    topology: BASE_TOPOLOGY,
    deployments: [
      {
        commitSha: 'a8f93c2',
        author: 'alex@polylane.io',
        timestamp: '2026-07-21T16:15:00Z',
        service: 'billing-gateway',
        summary: 'PR #412: Add real-time fraud risk score check before every invoice charge',
        diffSnippet: `+ // Fetch risk profile and all historical transaction hashes from cache synchronously
+ for (const tx of currentOrder.items) {
+   const riskInfo = await redisPool.query(\`GET risk:\${tx.sku}:\${user.id}\`);
+   if (!riskInfo) await redisPool.query(\`SET risk:\${tx.sku}:\${user.id}\`, defaultProfile);
+ }`,
        envChanges: { REDIS_POOL_MAX_CONNECTIONS: '25 (unchanged)' }
      },
      {
        commitSha: '7b22d10',
        author: 'sarah@polylane.io',
        timestamp: '2026-07-21T14:30:00Z',
        service: 'checkout-api',
        summary: 'PR #409: Optimize cart validation response payload formatting'
      }
    ],
    logs: [
      { id: 'l-101', timestamp: '2026-07-21T16:18:12Z', service: 'billing-gateway', level: 'INFO', message: 'Deployment v2.4.1 (a8f93c2) started successfully.', attributes: { version: 'v2.4.1' } },
      { id: 'l-102', timestamp: '2026-07-21T16:21:05Z', service: 'billing-gateway', level: 'WARN', message: 'Redis connection pool utilization at 85% (21/25 connections active).', attributes: { poolSize: 25, active: 21 } },
      { id: 'l-103', timestamp: '2026-07-21T16:23:44Z', service: 'billing-gateway', level: 'ERROR', message: 'TimeoutError: Redis connection pool exhausted after waiting 3000ms for connection slot.', attributes: { stack: 'TimeoutError: Pool exhausted at RedisClient.acquire (/app/node_modules/redis-pool/index.js:142)' } },
      { id: 'l-104', timestamp: '2026-07-21T16:23:45Z', service: 'checkout-api', level: 'ERROR', message: 'HTTP 503 from downstream service billing-gateway: Service Unavailable during invoice preparation.', attributes: { endpoint: '/charge', status: 503 } },
      { id: 'l-105', timestamp: '2026-07-21T16:24:02Z', service: 'edge-router', level: 'ERROR', message: 'Upstream request timeout on route POST /api/v1/checkout after 3500ms.', attributes: { clientIp: '198.51.100.42', route: '/api/v1/checkout' } },
      { id: 'l-106', timestamp: '2026-07-21T16:25:11Z', service: 'billing-gateway', level: 'ERROR', message: 'TimeoutError: Redis connection pool exhausted. Dropping 42 pending checkout requests.', attributes: { droppedRequests: 42 } }
    ],
    traces: [
      {
        traceId: 'tr-9981-b2',
        spanId: 'sp-1',
        service: 'edge-router',
        name: 'POST /api/v1/checkout',
        startTime: '2026-07-21T16:23:42.100Z',
        durationMs: 3512,
        status: 'ERROR',
        attributes: { httpStatusCode: 504, clientUserAgent: 'Mozilla/5.0' }
      },
      {
        traceId: 'tr-9981-b2',
        spanId: 'sp-2',
        parentSpanId: 'sp-1',
        service: 'checkout-api',
        name: 'process_order_orchestration',
        startTime: '2026-07-21T16:23:42.120Z',
        durationMs: 3490,
        status: 'ERROR',
        attributes: { orderId: 'ord_88421' }
      },
      {
        traceId: 'tr-9981-b2',
        spanId: 'sp-3',
        parentSpanId: 'sp-2',
        service: 'billing-gateway',
        name: 'POST /internal/charge',
        startTime: '2026-07-21T16:23:42.150Z',
        durationMs: 3450,
        status: 'ERROR',
        attributes: { amountUsd: 149.99, customerId: 'cust_009' }
      },
      {
        traceId: 'tr-9981-b2',
        spanId: 'sp-4',
        parentSpanId: 'sp-3',
        service: 'billing-gateway',
        name: 'redis.acquire_connection_slot',
        startTime: '2026-07-21T16:23:42.160Z',
        durationMs: 3001,
        status: 'ERROR',
        attributes: { poolName: 'redis-main', requestedBy: 'fraud_check_loop' }
      }
    ],
    metrics: [
      {
        service: 'billing-gateway',
        p50LatencyMs: [{ timestamp: '16:15', value: 45 }, { timestamp: '16:18', value: 52 }, { timestamp: '16:21', value: 410 }, { timestamp: '16:24', value: 1850 }],
        p99LatencyMs: [{ timestamp: '16:15', value: 120 }, { timestamp: '16:18', value: 140 }, { timestamp: '16:21', value: 1890 }, { timestamp: '16:24', value: 3510 }],
        errorRatePct: [{ timestamp: '16:15', value: 0.1 }, { timestamp: '16:18', value: 0.2 }, { timestamp: '16:21', value: 14.5 }, { timestamp: '16:24', value: 68.2 }],
        cpuUsagePct: [{ timestamp: '16:15', value: 28 }, { timestamp: '16:18', value: 31 }, { timestamp: '16:21', value: 74 }, { timestamp: '16:24', value: 92 }]
      }
    ]
  },
  'incident-2': {
    id: 'incident-2',
    name: 'Incident #2: ReDoS Backtracking Deadlock in Auth Service',
    description: 'A regex pattern update for email domain verification in auth-service suffers from exponential backtracking on nested subdomains, locking CPU threads.',
    symptom: 'Complete freeze of authentication verification endpoints (/api/v1/auth/verify). Auth service CPU stuck at 100%.',
    topology: BASE_TOPOLOGY,
    deployments: [
      {
        commitSha: 'c9014ab',
        author: 'sam@polylane.io',
        timestamp: '2026-07-21T15:00:00Z',
        service: 'auth-service',
        summary: 'PR #389: Tighten enterprise SSO email domain regex validation for multi-tenant users',
        diffSnippet: `+ // Validate email string against RFC compatible enterprise regex
+ const emailRegex = /^([a-zA-Z0-9_\\-\\.]+)@(([a-zA-Z0-9\\-]+\\.)+[a-zA-Z]{2,})$/;
+ if (!emailRegex.test(userInput.email)) throw new AuthError('Invalid SSO domain');`
      }
    ],
    logs: [
      { id: 'l-201', timestamp: '2026-07-21T15:05:00Z', service: 'auth-service', level: 'INFO', message: 'Loaded updated regex engine ruleset v1.9.', attributes: {} },
      { id: 'l-202', timestamp: '2026-07-21T15:12:18Z', service: 'auth-service', level: 'WARN', message: 'Event loop lag detected: 1840ms delay processing incoming HTTP events.', attributes: { eventLoopLagMs: 1840 } },
      { id: 'l-203', timestamp: '2026-07-21T15:14:02Z', service: 'auth-service', level: 'ERROR', message: 'Worker thread blocked for >4000ms inside validate_sso_token() during regex match on email "user.name.test.account-001@sub.domain.corp.internal.co.uk.invalid".', attributes: { blockedFunction: 'validate_sso_token' } },
      { id: 'l-204', timestamp: '2026-07-21T15:14:05Z', service: 'edge-router', level: 'ERROR', message: 'HTTP 504 Gateway Timeout on POST /api/v1/login. Downstream auth-service did not respond within 4500ms.', attributes: { route: '/api/v1/login' } }
    ],
    traces: [
      {
        traceId: 'tr-7712-c1',
        spanId: 'sp-201',
        service: 'edge-router',
        name: 'POST /api/v1/login',
        startTime: '2026-07-21T15:14:00.000Z',
        durationMs: 4502,
        status: 'ERROR',
        attributes: { httpStatusCode: 504 }
      },
      {
        traceId: 'tr-7712-c1',
        spanId: 'sp-202',
        parentSpanId: 'sp-201',
        service: 'auth-service',
        name: 'validate_sso_token',
        startTime: '2026-07-21T15:14:00.010Z',
        durationMs: 4490,
        status: 'ERROR',
        attributes: { emailLength: 64, regexTimeMs: 4488 }
      }
    ],
    metrics: [
      {
        service: 'auth-service',
        p50LatencyMs: [{ timestamp: '15:00', value: 18 }, { timestamp: '15:05', value: 20 }, { timestamp: '15:10', value: 1420 }, { timestamp: '15:15', value: 4490 }],
        p99LatencyMs: [{ timestamp: '15:00', value: 45 }, { timestamp: '15:05', value: 48 }, { timestamp: '15:10', value: 4500 }, { timestamp: '15:15', value: 4500 }],
        errorRatePct: [{ timestamp: '15:00', value: 0.0 }, { timestamp: '15:05', value: 0.1 }, { timestamp: '15:10', value: 35.4 }, { timestamp: '15:15', value: 89.1 }],
        cpuUsagePct: [{ timestamp: '15:00', value: 15 }, { timestamp: '15:05', value: 22 }, { timestamp: '15:10', value: 99 }, { timestamp: '15:15', value: 100 }]
      }
    ]
  },
  'incident-3': {
    id: 'incident-3',
    name: 'Incident #3: Postgres Lock Contention during Flash Sale',
    description: 'High concurrency checkout requests on flash sale items cause row-level lock contention in inventory-db because stock updates are not batched.',
    symptom: 'Transaction aborts and deadlocks on sku_stock table during high throughput spikes.',
    topology: BASE_TOPOLOGY,
    deployments: [
      {
        commitSha: '551a08e',
        author: 'dev@polylane.io',
        timestamp: '2026-07-20T18:00:00Z',
        service: 'inventory-db',
        summary: 'PR #425: Enable strict SERIALIZABLE transaction isolation level for all stock updates'
      }
    ],
    logs: [
      { id: 'l-301', timestamp: '2026-07-21T17:01:10Z', service: 'checkout-api', level: 'WARN', message: 'High transaction retry rate on inventory reservation (sku: FLASH-ITEM-99). Retrying...', attributes: { retryCount: 3 } },
      { id: 'l-302', timestamp: '2026-07-21T17:02:44Z', service: 'inventory-db', level: 'ERROR', message: 'ERROR: deadlock detected. Process 14820 waits for ShareLock on transaction 8812; blocked by process 14811.', attributes: { sqlState: '40P01', table: 'sku_stock' } },
      { id: 'l-303', timestamp: '2026-07-21T17:02:45Z', service: 'checkout-api', level: 'ERROR', message: 'Failed to reserve inventory stock after 5 retries. Aborting checkout order.', attributes: { sku: 'FLASH-ITEM-99', status: 500 } }
    ],
    traces: [
      {
        traceId: 'tr-5541-x9',
        spanId: 'sp-301',
        service: 'checkout-api',
        name: 'db.reserve_inventory_sku',
        startTime: '2026-07-21T17:02:40.000Z',
        durationMs: 4980,
        status: 'ERROR',
        attributes: { dbQuery: 'UPDATE sku_stock SET available = available - 1 WHERE sku = $1', isolationLevel: 'SERIALIZABLE' }
      }
    ],
    metrics: [
      {
        service: 'inventory-db',
        p50LatencyMs: [{ timestamp: '17:00', value: 8 }, { timestamp: '17:01', value: 120 }, { timestamp: '17:02', value: 1850 }, { timestamp: '17:03', value: 2400 }],
        p99LatencyMs: [{ timestamp: '17:00', value: 25 }, { timestamp: '17:01', value: 850 }, { timestamp: '17:02', value: 4980 }, { timestamp: '17:03', value: 5000 }],
        errorRatePct: [{ timestamp: '17:00', value: 0.0 }, { timestamp: '17:01', value: 4.2 }, { timestamp: '17:02', value: 42.8 }, { timestamp: '17:03', value: 55.0 }],
        cpuUsagePct: [{ timestamp: '17:00', value: 30 }, { timestamp: '17:01', value: 65 }, { timestamp: '17:02', value: 88 }, { timestamp: '17:03', value: 94 }]
      }
    ]
  }
};
