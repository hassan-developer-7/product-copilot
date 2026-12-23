# Product Copilot — Product Specification

Status: v1.1 — Requirements locked. Sections 1–7 approved by the developer; Section 8 includes explicit decisions and delegated MVP defaults.

## 1. Product brief

Product Copilot is a five-day, single-store product management CMS with a real AI assistant. It demonstrates practical full-stack development, secure tool calling, human approval, automated verification, and maintainable AI-assisted engineering. Prefer free or free-tier services; public deployment is optional.

## 2. Users and permissions

Two seeded accounts share one catalog: ADMIN and VIEWER. ADMIN can read, create, update and archive products. VIEWER can read products and use read-only AI and content assistance. Only ADMIN can propose and approve AI writes. Neither role can delete products or manage users or roles. No registration, invitations, team management, or multi-tenancy.

## 3. Functional requirements

| ID | Requirement |
|---|---|
| FR-01 | Authenticate seeded users and enforce permissions on the server. |
| FR-02 | Provide a dashboard for listing, retrieving, searching and filtering products. |
| FR-03 | Allow ADMIN to create, update and archive products manually without a separate approval step. |
| FR-04 | Integrate one real AI provider for natural-language catalog queries and content assistance. |
| FR-05 | Expose only listProducts, getProductBySku, proposeCreateProduct and proposeUpdateProduct as AI tools, subject to authorization. |
| FR-06 | Limit listProducts to at most 20 results per call on the backend. Dashboard supports price, stock, category and status filters; AI list supports search, category and status. |
| FR-07 | Generate or improve descriptions without automatically modifying stored products or inventing specifications. |
| FR-08 | Restrict each AI write proposal to one product and each chat request to at most one write proposal; allow updates only to explicitly permitted fields, including status for archival. |
| FR-09 | Require explicit ADMIN approval before any AI-initiated mutation. Persist the proposed payload on the server; approval identifies the stored proposal by approvalId and cannot replace its payload. |
| FR-10 | Enforce PENDING to APPROVED, REJECTED or EXPIRED transitions. Commit successful approval, product mutation and success audit record atomically; prevent replay and concurrent duplicate execution. |
| FR-11 | Record successful mutations with actor, MANUAL or AI_APPROVED source, before/after state and correlation ID. Preserve denied security attempts independently of mutation rollback. |

## 4. Product data requirements

| Field | Requirement |
|---|---|
| id | Stable internal identifier; UUID. |
| sku | Unique, required business identifier for product lookup. |
| name | Required product name. |
| description | Product description. |
| price | Non-negative, exact monetary representation; no floating-point arithmetic for money. Decimal(10,2) required. |
| stock | Non-negative integer. |
| category | Simple text field. |
| status | DRAFT, ACTIVE or ARCHIVED. |
| createdAt, updatedAt | Server-managed timestamps. |

## 5. Non-functional requirements

| ID | Requirement |
|---|---|
| NFR-01 | Both manual and approved AI writes use the same product business logic and server-side authorization and validation. |
| NFR-02 | Treat model output as untrusted; enforce tool allowlists, input/output schemas and authorization independently of prompts. No direct AI database, SQL, shell or unrestricted administrative access. |
| NFR-03 | Keep credentials and API keys out of frontend code, repositories and audit records. Do not deploy known demo credentials publicly. |
| NFR-04 | Isolate the AI provider behind a small abstraction; enforce rate limits, timeouts, bounded tool calls and controlled errors. |
| NFR-05 | Provide unit and integration tests, including authorization, approval concurrency, payload integrity and prompt injection. Use a deterministic provider test double in CI and real-provider smoke tests separately. |
| NFR-06 | Provide Docker configuration, GitHub repository, basic CI, English README, five focused engineering documents and a working demo. The developer must be able to explain and modify the implementation. |

## 6. Scope and priorities

**P0 — Must have:** authentication and authorization; product management; real AI integration; secure human approval; audit logging; AI resilience; automated tests; developer setup and documentation; end-to-end demonstration.

**P1 — Should have:** responsive dashboard, audit log viewer, approval history UI, dashboard statistics, short recorded demo.

**P2 — Could have:** public deployment, streaming AI responses, dark mode, persistent chat history, advanced dashboard visualizations.

**Excluded:** destructive operations, role escalation, user/team management, registration and invitations, dynamic permissions, multi-tenancy, external IAM, images and variants, suppliers, discount pricing, inventory history, bulk operations, RAG/vector databases, persistent AI memory, autonomous agents, external AI tools and multi-agent orchestration.

## 7. Acceptance criteria

| ID | Observable outcome |
|---|---|
| AC-01 | ADMIN can create, edit, filter and archive products manually. |
| AC-02 | A real model invokes a permitted read tool and returns database-grounded results. |
| AC-03 | AI generates or improves a description without modifying the database. |
| AC-04 | No mutation occurs before approval; valid approval executes the exact stored proposal. |
| AC-05 | VIEWER cannot write through direct APIs, forged tool calls or manipulated prompts; denied operations leave data unchanged. |
| AC-06 | Concurrent approvals, replay attempts, expired approvals and tampered requests cannot cause unauthorized or duplicate writes. |
| AC-07 | Provider failures are handled safely; successful and rejected operations are traceable. |
| AC-08 | Fresh setup works using documented instructions, CI passes, and the developer can explain and modify the code. |

## 8. Final requirements and MVP defaults

### Product validation and lifecycle

- Use server-generated UUIDs. Normalize SKU by trimming and uppercasing; require 3–32 ASCII letters, digits, hyphens or underscores. SKU is unique and immutable after creation.
- Name: required, 1–120 characters after trimming. Description: optional, maximum 2,000 characters. Category: required, 1–60 characters after trimming.
- Price: exact Decimal(10,2), from 0.00 to 99999999.99; API monetary values are decimal strings with at most two fractional digits. Reject excess precision. Fixed application currency: USD; no currency conversion.
- Stock: integer from 0 to 1,000,000. Timestamps are server-managed UTC.
- Default status: DRAFT, assigned exclusively by the server. Manual and AI create schemas reject client-supplied status. Empty PATCH changes are rejected with HTTP 400. Allow DRAFT to ACTIVE or ARCHIVED; ACTIVE to DRAFT or ARCHIVED; ARCHIVED to DRAFT only. Restore archived products before editing other fields. Exclude archived products from default listings; explicit archived queries and SKU lookup remain available. No hard delete.

### Approval behavior

- Expire pending proposals 15 minutes after creation using server time. Check expiration at execution; no background worker required.
- Only the authenticated ADMIN who created the proposal may approve or reject it. Recheck authorization at execution. Approval requests identify the stored immutable payload by approvalId only.
- Reject stale update proposals if the target product has changed since proposal creation; require a new proposal. No mutation on conflict.
- Repeated approval of an already committed proposal by its authorized owner returns the stored outcome without another mutation. Reject other invalid terminal-state transitions. Concurrent requests must not execute twice.
- Duplicate SKU at approval time rejects the proposal with DUPLICATE_SKU and HTTP 409; existing product stays unchanged. Stale versions reject with STALE_PRODUCT_VERSION and HTTP 409. AI cannot approve its own proposals. Successful approval, mutation and success audit record commit atomically; denied attempts are recorded independently of rollback.

### Query behavior

- Dashboard uses offset pagination, default 20 and maximum 50 products per page; default sort is newest first with a stable identifier tie-breaker.
- AI listProducts returns at most 20 products per call, with an indicator when additional matches exist. Enforce filters and bounds on the server.

### Operational limits

- AI request deadline: 20 seconds end-to-end, including provider and tool orchestration. Rate limit: 5 AI requests per minute per authenticated user. Maximum one concurrent AI request per user.
- Maximum 2,000 characters per user prompt and four tool calls per AI request. No automatic AI retries. Enforce bounded tool outputs and handle quota, timeout and provider failures safely.
- Maximum five provider calls, one write proposal, 16 KiB per serialized tool result, 16,000 cumulative model input tokens (conservative estimation permitted), and 1,024 output tokens per provider call. Default AI list size 10. Count denied tool attempts toward the four-call budget. Enforce configured global provider RPM and daily limits. Chat is stateless: one message per request, no persisted or automatically replayed history. Stop orchestration immediately after a successful proposal and return a server-generated approval card and fixed message.

All defaults and ADR-001 through ADR-006 are approved. Use decimal strings with two fractional digits in serialized output and JSONB payload, before, after and result. CREATE_PRODUCT audit before is null. SYSTEM is an additional audit source for non-mutation events. Architecture and AI security documents specify implementation details. The five engineering documents are separate from the required English README.
