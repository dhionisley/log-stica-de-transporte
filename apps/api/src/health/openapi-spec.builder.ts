export interface OpenApiOperationSummary {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  path: string;
  tag: string;
  summary: string;
  requiresTenantHeader?: boolean;
  requiresApiKey?: boolean;
}

export const PLATFORM_OPENAPI_ENDPOINTS: OpenApiOperationSummary[] = [
  // Health & Contracts
  { method: 'get', path: '/health/live', tag: 'health', summary: 'Liveness probe', requiresTenantHeader: false },
  { method: 'get', path: '/health/ready', tag: 'health', summary: 'Readiness probe (PostgreSQL + Redis)', requiresTenantHeader: false },
  { method: 'get', path: '/health/sli', tag: 'health', summary: 'SLI snapshot (latency p95, error rate, SOS throughput)', requiresTenantHeader: false },
  { method: 'get', path: '/health/contracts', tag: 'health', summary: 'Platform domain contract manifest', requiresTenantHeader: false },
  { method: 'get', path: '/health/openapi.json', tag: 'health', summary: 'OpenAPI 3.1 specification document', requiresTenantHeader: false },

  // Platform & IAM
  { method: 'post', path: '/platform/tenants', tag: 'platform', summary: 'Provision tenant', requiresTenantHeader: false },
  { method: 'post', path: '/auth/login', tag: 'iam', summary: 'Authenticate user and issue JWT pair' },
  { method: 'post', path: '/auth/mfa/verify', tag: 'iam', summary: 'Verify TOTP MFA challenge' },
  { method: 'post', path: '/auth/refresh', tag: 'iam', summary: 'Rotate refresh token' },
  { method: 'get', path: '/iam/users', tag: 'iam', summary: 'List tenant users' },
  { method: 'get', path: '/iam/authorization/check', tag: 'iam', summary: 'Evaluate RBAC permission' },

  // Clients, Workforce, Fleet & Locations
  { method: 'post', path: '/clients', tag: 'clients', summary: 'Create client company' },
  { method: 'get', path: '/clients', tag: 'clients', summary: 'List client companies' },
  { method: 'post', path: '/workforce/drivers', tag: 'workforce', summary: 'Register driver' },
  { method: 'get', path: '/workforce/drivers', tag: 'workforce', summary: 'List drivers' },
  { method: 'post', path: '/fleet/vehicles', tag: 'fleet', summary: 'Register vehicle' },
  { method: 'get', path: '/fleet/vehicles', tag: 'fleet', summary: 'List vehicles' },
  { method: 'get', path: '/fleet/vehicles/{id}/eligibility', tag: 'fleet', summary: 'Evaluate vehicle operational eligibility' },
  { method: 'post', path: '/locations/places', tag: 'locations', summary: 'Create operational place / geofence' },

  // Work Services, Transport Requests, Trips & Planning/Optimization
  { method: 'post', path: '/work-services', tag: 'work-services', summary: 'Create work service' },
  { method: 'post', path: '/work-services/{id}/geofence-events', tag: 'work-services', summary: 'Ingest geofence presence event' },
  { method: 'post', path: '/transport-requests', tag: 'transport-requests', summary: 'Create transport request' },
  { method: 'post', path: '/transport-requests/{id}/confirm', tag: 'transport-requests', summary: 'Confirm transport request' },
  { method: 'post', path: '/trips/plan', tag: 'trips', summary: 'Plan trip with stops and passengers' },
  { method: 'get', path: '/trips', tag: 'trips', summary: 'List trips' },
  { method: 'post', path: '/trips/{id}/dispatch', tag: 'trips', summary: 'Dispatch confirmed trip' },
  { method: 'post', path: '/trips/{id}/complete', tag: 'trips', summary: 'Complete trip' },
  { method: 'post', path: '/planning/snapshots', tag: 'planning', summary: 'Create reproducible planning snapshot' },
  { method: 'post', path: '/optimization/runs', tag: 'optimization', summary: 'Execute OR optimization solver run' },

  // Boarding, Mobile Sync, Tracking & Operations Center
  { method: 'post', path: '/trip-passengers/{passengerId}/boarding/driver-confirm', tag: 'boarding', summary: 'Driver confirms passenger boarding' },
  { method: 'post', path: '/trip-passengers/{passengerId}/boarding/passenger-confirm', tag: 'boarding', summary: 'Passenger confirms own boarding' },
  { method: 'post', path: '/trip-passengers/{passengerId}/pickup-wait/no-show', tag: 'boarding', summary: 'Mark passenger no-show after pickup wait' },
  { method: 'post', path: '/mobile-sync/commands', tag: 'mobile-sync', summary: 'Submit offline-first idempotent mobile command batch' },
  { method: 'post', path: '/tracking/sessions/open', tag: 'tracking', summary: 'Open GPS tracking session' },
  { method: 'post', path: '/tracking/positions', tag: 'tracking', summary: 'Ingest GPS position batch' },
  { method: 'get', path: '/tracking/passenger/current-vehicle', tag: 'tracking', summary: 'Get live assigned vehicle position for passenger' },
  { method: 'get', path: '/operations/overview', tag: 'operations-center', summary: 'Get operations control center snapshot' },
  { method: 'get', path: '/operations/realtime/stream', tag: 'operations-center', summary: 'Subscribe to Server-Sent Events (SSE) realtime stream' },

  // Fleet Operations, Safety & Contingencies
  { method: 'post', path: '/vehicles/{id}/inspections', tag: 'fleet-operations', summary: 'Submit pre/post-trip vehicle inspection' },
  { method: 'post', path: '/vehicles/{id}/handovers', tag: 'fleet-operations', summary: 'Create vehicle custody handover' },
  { method: 'post', path: '/vehicles/{id}/refuelings', tag: 'fleet-operations', summary: 'Record vehicle refueling' },
  { method: 'post', path: '/fleet/compliance/evaluate-expiry', tag: 'fleet-operations', summary: 'Evaluate document expiry across fleet' },
  { method: 'post', path: '/occurrences', tag: 'safety', summary: 'Report operational occurrence' },
  { method: 'post', path: '/emergencies/sos', tag: 'safety', summary: 'Trigger critical SOS emergency alert' },
  { method: 'post', path: '/emergencies/{id}/acknowledge', tag: 'safety', summary: 'Acknowledge SOS emergency' },
  { method: 'post', path: '/contingencies/breakdown', tag: 'safety', summary: 'Trigger vehicle breakdown rescue plan' },
  { method: 'post', path: '/contingencies/{id}/execute', tag: 'safety', summary: 'Execute approved contingency rescue' },

  // Contracts, Billing, Fiscal & Payments
  { method: 'post', path: '/contracts', tag: 'contracts', summary: 'Create commercial contract' },
  { method: 'post', path: '/contracts/{contractId}/versions', tag: 'contracts', summary: 'Publish immutable contract version' },
  { method: 'post', path: '/billing/cycles', tag: 'billing', summary: 'Create billing cycle' },
  { method: 'post', path: '/billing/cycles/{cycleId}/calculate', tag: 'billing', summary: 'Calculate idempotent pre-invoice' },
  { method: 'post', path: '/billing/pre-invoices/{preInvoiceId}/invoices', tag: 'billing', summary: 'Issue invoice from approved pre-invoice' },
  { method: 'post', path: '/billing/invoices/{invoiceId}/fiscal-documents', tag: 'fiscal', summary: 'Emit NFS-e fiscal document' },
  { method: 'post', path: '/billing/invoices/{invoiceId}/charges', tag: 'fiscal', summary: 'Create PIX/Boleto payment charge' },
  { method: 'post', path: '/billing/payments/webhooks', tag: 'fiscal', summary: 'Ingest HMAC-signed payment provider webhook' },

  // Reporting, Public API v1, Webhooks & Notifications
  { method: 'post', path: '/reporting/projections/refresh', tag: 'reporting', summary: 'Refresh materialized operational and financial KPIs' },
  { method: 'get', path: '/reporting/kpis', tag: 'reporting', summary: 'Query operational and financial KPIs' },
  { method: 'post', path: '/reporting/exports', tag: 'reporting', summary: 'Generate scoped CSV/JSON/PDF export' },
  { method: 'post', path: '/integrations/api-keys', tag: 'public-v1', summary: 'Issue scoped Public API v1 key' },
  { method: 'post', path: '/integrations/webhooks/subscriptions', tag: 'public-v1', summary: 'Register outbound HMAC webhook subscription' },
  { method: 'get', path: '/public/v1/trips', tag: 'public-v1', summary: 'Public API v1 — list trips', requiresApiKey: true },
  { method: 'get', path: '/public/v1/invoices', tag: 'public-v1', summary: 'Public API v1 — list invoices', requiresApiKey: true },
  { method: 'post', path: '/notifications/intents', tag: 'notifications', summary: 'Enqueue and dispatch multichannel notification intent' },
  { method: 'get', path: '/notifications/intents', tag: 'notifications', summary: 'List recent tenant notification intents' },

  // Assets & Runtime Workers
  { method: 'post', path: '/assets/upload', tag: 'assets', summary: 'Upload evidence/document asset and issue presigned URL' },
  { method: 'post', path: '/assets/presign-download', tag: 'assets', summary: 'Generate tenant-scoped HMAC presigned download URL' },
  { method: 'get', path: '/assets/download', tag: 'assets', summary: 'Download asset with verified HMAC token', requiresTenantHeader: false },
  { method: 'post', path: '/runtime/workers/outbox-drain', tag: 'runtime-workers', summary: 'Trigger outbox publish & notification drain for tenant' },
  { method: 'post', path: '/runtime/workers/compliance-sweep', tag: 'runtime-workers', summary: 'Trigger fleet compliance expiry sweep' },
  { method: 'post', path: '/runtime/workers/reporting-refresh', tag: 'runtime-workers', summary: 'Trigger reporting materialized projection refresh' },
  { method: 'post', path: '/runtime/workers/tracking-purge', tag: 'runtime-workers', summary: 'Trigger LGPD GPS telemetry retention purge' },
];

export function buildPlatformOpenApiSpec(serverUrl = '/internal/api/v1'): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  const tagSet = new Set<string>();

  for (const op of PLATFORM_OPENAPI_ENDPOINTS) {
    tagSet.add(op.tag);
    if (!paths[op.path]) {
      paths[op.path] = {};
    }

    const parameters: Array<Record<string, unknown>> = [];
    const pathParamMatches = op.path.match(/\{([^}]+)\}/g) ?? [];
    for (const rawParam of pathParamMatches) {
      const name = rawParam.slice(1, -1);
      parameters.push({
        name,
        in: 'path',
        required: true,
        schema: { type: 'string' },
      });
    }

    if (op.requiresTenantHeader !== false) {
      parameters.push({ $ref: '#/components/parameters/TenantIdHeader' });
    }

    const security: Array<Record<string, string[]>> = [];
    if (op.requiresApiKey) {
      security.push({ PublicApiKey: [] });
    } else if (op.requiresTenantHeader !== false) {
      security.push({ BearerAuth: [] });
    }

    paths[op.path][op.method] = {
      tags: [op.tag],
      summary: op.summary,
      ...(parameters.length > 0 ? { parameters } : {}),
      ...(security.length > 0 ? { security } : {}),
      responses: {
        '200': { description: 'Success response' },
        '400': { $ref: '#/components/responses/BadRequest' },
        '401': { $ref: '#/components/responses/Unauthorized' },
        '403': { $ref: '#/components/responses/Forbidden' },
        '429': { $ref: '#/components/responses/RateLimited' },
      },
    };
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'Transport Platform SaaS API',
      version: '1.0.0',
      description:
        'Multitenant SaaS platform for corporate/charter passenger transportation with RLS isolation, offline-first mobile sync, OR optimization, exact BigInt billing, fiscal/payments and real-time SOS operations.',
    },
    servers: [{ url: serverUrl, description: 'Internal API v1' }],
    tags: [...tagSet].map((name) => ({ name })),
    components: {
      securitySchemes: {
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
        PublicApiKey: {
          type: 'apiKey',
          in: 'header',
          name: 'x-api-key',
        },
      },
      parameters: {
        TenantIdHeader: {
          name: 'x-tenant-id',
          in: 'header',
          required: true,
          description: 'Tenant UUID for PostgreSQL RLS isolation',
          schema: { type: 'string', format: 'uuid' },
        },
      },
      responses: {
        BadRequest: { description: 'Validation error or malformed input' },
        Unauthorized: { description: 'Missing or invalid credentials / API key' },
        Forbidden: { description: 'RBAC denied or cross-tenant scope violation' },
        RateLimited: { description: 'Sliding-window rate limit exceeded (SOS_CRITICAL isolated)' },
      },
    },
    paths,
  };
}
