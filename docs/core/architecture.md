# System Architecture — AI WhatsApp CRM

This document describes the foundational system architecture for the production-grade AI-powered WhatsApp CRM SaaS platform.

## High-Level Topology

The system is built as a separate frontend/backend architecture to ensure scalability, ease of deployment, and clear separation of concerns.

```mermaid
graph TD
    Client[Next.js App / Client] <-->|HTTPS / WSS| Backend[NestJS / Fastify Backend]
    Backend <-->|SQL Queries| DB[(PostgreSQL)]
    Backend <-->|Pub/Sub & Caching| Cache[(Redis Cache)]
    Backend <-->|HTTPS / Webhooks| WhatsApp[WhatsApp Business Cloud API]
    Backend <-->|API Calls| OpenAI[OpenAI / LLM API]
```

## Backend Architecture (NestJS + Fastify)

The backend follows a **Modular Monolith Architecture** pattern. We isolate infrastructure configurations and platform concerns from the feature modules, using strict encapsulation.

### Core Architecture Layers

1. **Presentation / Controller Layer**: Handles HTTP requests (Fastify endpoints) and WebSocket connections (Socket.IO Gateway). Handles validation via Class Validator / Zod pipes and maps payloads to application models.
2. **Business / Application Layer (Services)**: Contains core business logic, use cases, and flows.
3. **Core / Platform Infrastructure Layer**:
   - **Database (Drizzle ORM & Postgres)**: Typesafe database persistence, schema definitions, and automated migration runner.
   - **Caching & KV store (Redis)**: Performance caching, key-value store, and shared connection pool provider via `ioredis`.
   - **Asynchronous Task Queue (BullMQ)**: Manages asynchronous processing (such as LLM workflows, whatsapp notifications) with failure retries and concurrency limits across 4 default queues: `ai-processing`, `workflow-execution`, `notifications`, and `message-dispatch`.
   - **Real-Time (Socket.IO)**: Serves duplex communication, authenticated via JWT query/headers in the handshake phase, and automatically isolated into organization-scoped rooms (`org_${organizationId}`).
   - **Auth Foundation**: Secure JWT authentication featuring password hashing (bcrypt), refresh token rotation (RTR) to prevent token theft/compromise, and Role-Based Access Control (RBAC) guards (`owner`, `admin`, `manager`, `agent`).
   - **Structured Logger**: A unified logging system outputting colorized logs in development and structured JSON logs in production.

### Why Fastify?
- **Throughput**: Up to 2-3x higher throughput compared to Express, enabling high-performance webhook handling from WhatsApp.
- **Low Overhead**: Minimizes memory usage and latency per request.
- **FastifyAdapter**: NestJS abstracts the underlying engine, but Fastify adapter is used natively for routing and middleware.

---

## Frontend Architecture (Next.js + Mantine)

The frontend is structured around Next.js App Router, using React Server Components (RSC) for initial page loads and Client Components for dynamic client interaction.

### State & Sync Strategy

- **Server-State Synchronization (React Query)**: Responsible for fetching, caching, and updating server data. Avoids manual state-binding and handles loading, error, and optimistic updates out-of-the-box.
- **Global Client State (Zustand)**: Used exclusively for local UI/UX state that does not require database persistence (e.g., sidebar collapse states, active modals, websocket connection state, or active chat tab).
- **Styling (Mantine + PostCSS)**: Standardized components and customized styling using CSS Modules. Dark mode support is native via Mantine's ColorSchemeScript.

---

## Domain Feature Modules

### Product, Service & Catalog System
As of Phase 4, the platform integrates a flexible Product & Catalog management module:
- **Product Types**: Supports both `Physical Products` (inventory goods with standard base prices/units) and `Services` (time-scoped or recurring salon, logistics, consulting packages).
- **Custom Metadata (JSONB)**: Employs a dynamic JSONB schema mapping to allow SMB tenants to define custom attributes (e.g., stone thickness, polish type, service duration) without modifying database schemas.
- **WhatsApp Catalog Sharing**: Generates unauthenticated, mobile-first, public-facing Web views of catalogs. Includes built-in WhatsApp inquiry buttons that pre-format messages indicating specific product interest.
- **PDF Catalog Compilation**: Uses native CSS page-break rules (`@media print` stylesheets) on the public catalog page, allowing browser printing to generate lightweight, perfectly formatted catalog PDFs without heavy server-side engines.
- **AI Integration Preparation**:
  - `AI Product Extraction`: A regex-assisted scanning API matching unstructured chats against the inventory catalog names to extract requested items and quantities.
  - `AI Product Lookup`: A semantic search hook allowing future LLM agents to query inventory records.
  - `AI Catalog Suggestions`: Recommends products to target contacts based on context transcripts.

### Lead Management & Sales Pipeline System
As of Phase 5, the platform integrates a robust Lead Management module:
- **Kanban Board & List View**: Visual pipeline management with drag-and-drop state changes and detailed table view.
- **Lead Entity**: Extended tracking with value estimation, confidence scoring, temperature (Cold, Warm, Hot), and source tracking.
- **Activity Timeline**: Full audit trail of lead interactions (creation, stage changes, notes, assignments).
- **Real-Time Sync**: Socket.IO integration to synchronize stage changes and assignments instantly across all connected clients in the organization.
- **Team Assignment**: Agent/Owner assignment capabilities with activity logging.

### Workflow Experience Layer (Conversational Automations)
As of Phase 6, the platform features a "Smart Employee" workflow engine designed for non-technical SMB users:
- **3-Level UX Design**:
  - *Level 1 (Templates)*: 12 pre-built industry templates (Transport, Real Estate, Granite/Stone, Retail, Services).
  - *Level 2 (Rule Builder)*: Visual IF/THEN cards with natural Hinglish translation (e.g., "Agar customer rate puche to quotation bhej dena").
  - *Level 3 (Chat Builder)*: Conversational intent capture ("Apni boli mein likho") with parsing into structured workflows.
- **Simulation Engine**: An in-memory, stateful preview engine that allows users to test multi-turn automated conversations in a "WhatsApp-style" chat UI before activating them. Features collapsible rule traces and live data collection tracking.
- **Guided Onboarding Wizard**: 5-step interactive setup wizard (Industry → Business Desc → Queries → Templates → Launch) to simplify day-one adoption.
- **NL Parsing Stub**: Backend structure prepared for Phase 7 AI integration, mapping raw Hinglish intents into `keyword_match` or `inactivity_timer` triggers and `send_message`/`collect_data`/`send_document` actions.

### Operational Dashboards & Business Analytics
As of Phase 7, the platform features a comprehensive business intelligence and analytics system:
- **Visual KPI Overview**: Real-time aggregated cards showing core pipeline health, won deals value, lead conversion rates, AI automation percentage, and workflow execution rates.
- **Interactive Visual Charts (Recharts)**: High-performance React charting visualizers representing monthly won sales trends (Area chart with gradients), leads stage distribution (Bar chart), product popularity (Horizontal Bar chart), and workflow action outcomes (Pie chart).
- **Role-Aware Security Scoping**: Strict row-level isolation in the analytics queries:
  - *Agents*: Filtered to only view metrics relevant to their assigned leads, personal conversations, and individual response times.
  - *Managers, Admins, Owners*: Granted access to team-wide aggregates and an active Team Performance leaderboard.
- **SLA & Response Time Tracking**: Advanced SQL analysis using database window functions (`LEAD` partitions) measuring average duration between incoming customer inquiries and outgoing team or AI automated responses.
- **Live Conversation Auditing**: Real-time stream of recent customer conversations with active statuses and last-received message previews.

### Realtime Shared Inbox & Human Agent Operations
As of Phase 9, the platform features a collaborative, realtime, WhatsApp-style operational inbox:
- **Three-Pane Dashboard**:
  - *Conversations List*: Side pane with tabs for Status (Open, Snoozed, Closed), text search, and assignee filters. Supports unread indicators.
  - *Duplex Chat Thread*: Visual distinction between customer messages, agent replies, system events, and private agent-only internal notes. Integrates typing indicator animations and clickable AI reply suggestions.
  - *Customer Detail Sidebar*: Accordion panes displaying linked Lead info, interested products, AI conversation summary (stub), activity timelines, quick label changes, and a one-click button to convert unknown contacts into pipeline Leads.
- **Realtime WebSocket synchronization**:
  - Leverages Socket.IO to instantly synchronize new message events (`message_created`) and metadata changes (`conversation_updated`) across connected browser sessions.
  - Broadcasts typing indicators (`typing_status`) dynamically as team members write messages.
- **Tab-Safe Presence System**:
  - Integrates Redis sets to track agent presence on connection handshake and disconnection.
  - Resolves agent identity/name from the database upon connection to cache metadata in the session, and broadcasts presence updates (`presence_update`) to the team.
- **Operational Quick Actions**:
  - Status management (Open / Snoozed / Closed) and quick agent assignments.
  - Incoming WhatsApp simulator module to allow manual end-to-end testing of live chat states.

### AI Layer & AI Workflow Assistant
As of Phase 11, the platform integrates a provider-agnostic Artificial Intelligence architecture:
- **Provider-Agnostic Core**: Dynamic factory-based adapter design supporting OpenAI (GPT-4o), Google Gemini, Anthropic Claude, and self-hosted (vLLM/Ollama) inferences based on per-tenant settings.
- **AI Operations Engine**:
  - *Intent Classification*: Maps unstructured customer messages to categorized intents with confidence scores.
  - *Entity Extraction*: Extracts structured fields (cities, dates, price points) from natural language.
  - *Conversation Summarization*: Generates rapid 2-sentence briefs of lengthy chat threads.
  - *Suggested Replies*: Evaluates conversation state and sales pipeline context to generate context-aware agent reply options.
- **Structured State Engine**: Assembles and injects a unified, token-minimized `CrmState` (Customer Profile, Conversation slice, Sales Pipeline metrics, AI Memory) into context windows, preventing hallucination.
- **Generative Workflow Builder**: Translates conversational prompts (e.g., "Agar customer rate puche...") into strict structured JSON representing deterministic workflow trees. Includes a mock conversation simulation generator.
- **AI Telemetry & Optimization**: Built-in usage tracking interceptor routing telemetry (prompt/completion tokens, latency, cost) into `aiUsageLogs`. Utilizes Redis string caching via SHA256 prompt hashing to return identical generative responses without re-triggering upstream APIs.

### AI Training Center (Coaching & Debugging)
As of Phase 12, the platform features a dedicated AI Training Center to allow non-technical business owners to coach their AI agents:
- **3-Panel Playground UI**: 
  - *Active Rules*: Left sidebar to toggle individual AI behaviors (e.g. Tone, Distance Rules, Flows).
  - *Live Chat*: Central WhatsApp-style interface with inline coaching buttons (👍, 👎, 🪄 Coach).
  - *Decision Trace*: Right panel exposing the "X-Ray" of the AI's brain (Confidence Score, Tools Called, Rules Triggered).
- **Meta-AI Coaching Engine**: A specialized background LLM service that interprets user feedback in natural language ("Don't escalate on discount") and automatically drafts deterministic rules for the `ai_behavior_rules` database table.
- **Strict JSON Enforcement**: The AI prompt architecture mandates strict JSON outputs (`{ message, images[] }`) which the frontend securely parses and renders via a custom `MessageRenderer`, preventing crashes and enabling rich media output directly from the AI.
