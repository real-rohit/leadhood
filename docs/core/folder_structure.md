# Folder Structure & Directory Layout

This document establishes the repository directory layout conventions for both backend and frontend.

## Workspace Layout

```
workspace/
├── backend/            # NestJS + Fastify REST API Service
├── frontend/           # Next.js App Router Web Application
├── docs/               # System and Developer Documentation
└── docker-compose.yml  # Local developer infrastructure (PostgreSQL, Redis)
```

---

## Backend Layout (NestJS)

The backend follows a scalable modular monolith structure separating core components, infrastructure adapters, shared modules, and domain modules:

```
backend/
├── src/
│   ├── core/              # Core infrastructure and platform foundations
│   │   ├── config/        # Environment configurations and schemas (Zod)
│   │   ├── database/      # Drizzle ORM client, schemas, and migrations
│   │   ├── redis/         # Redis connection manager (ioredis)
│   │   ├── queue/         # BullMQ queue infrastructure
│   │   ├── logger/        # Structured logging system (AppLogger)
│   │   ├── filters/       # Global exception filters (HttpExceptionFilter)
│   │   └── pipes/         # Validation pipes
│   ├── infrastructure/    # External communication adapters and gateways
│   │   └── realtime/      # Socket.IO Gateway, auth, and organization rooms
│   ├── shared/            # Shared features across domain boundaries
│   │   └── auth/          # JWT authentication, guards, roles (RBAC)
│   ├── modules/           # Module-based business domains
│   │   ├── products/      # Products, categories, catalogs, and media management
│   │   ├── leads/         # Lead management and sales pipeline Kanban
│   │   ├── workflows/     # Conversational workflow automation engine
│   │   ├── analytics/     # Operational analytics and metrics reporting services
│   │   ├── team/          # Team management, user roles, invitations, and audit logs
│   │   ├── organizations/ # Organization-level settings and AI/WhatsApp configurations
│   │   ├── inbox/         # Realtime shared inbox and human agent operations
│   │   └── ai/            # AI Provider adapters, operations, workflows, and state engine
│   ├── app.module.ts      # Root App module wiring all core & domain modules
│   └── main.ts            # Entrypoint initializing Fastify adapter and filters
├── test/                  # E2E test suites
├── tsconfig.json          # Strict TypeScript configurations
└── package.json           # Scripts and dependencies
```

### Module Folder Convention
Each business domain module inside `src/modules/` (or platform feature) follows a structured layout:
- `dto/`: Data Transfer Objects for validation and serialization.
- `entities/`: Pure business entities or database schema relations.
- `interfaces/`: Repository or service interfaces.
- `*.controller.ts`: Handles HTTP requests and route definitions.
- `*.service.ts`: Implements business use cases.
- `*.module.ts`: Wires controller, services, and repository providers.

---

## Frontend Layout (Next.js)

The frontend uses Next.js App Router with the `src/` directory pattern:

```
frontend/
├── src/
│   ├── app/               # App Router pages and routes
│   │   ├── catalog/       # Unauthenticated shareable client catalogs
│   │   │   └── [slug]/    # Mobile-first customer view page
│   │   ├── dashboard/     # Authenticated tenant management dashboard
│   │   │   ├── catalogs/  # WhatsApp catalog list and builder
│   │   │   ├── categories/# Categories list and creation
│   │   │   ├── leads/     # Lead Kanban board & assignment
│   │   │   ├── products/  # Products list table and spec editors
│   │   │   ├── workflows/ # Rule builder & simulations
│   │   │   ├── settings/  # Organization settings, team, and RBAC management
│   │   │   ├── inbox/     # Realtime shared operational inbox page
│   │   │   └── page.tsx   # Dashboard Overview landing page
│   │   ├── layout.tsx     # Global HTML/body wrappers
│   │   ├── page.tsx       # Landing page (redirects to products dashboard)
│   │   └── globals.css    # Global CSS definitions
│   ├── components/        # Reusable visual components (atoms, molecules)
│   │   ├── common/        # Buttons, modals, loaders
│   │   └── dashboard/     # Dashboard panels, charts
│   ├── config/            # Client configuration and environment parsing
│   ├── hooks/             # Custom React Hooks
│   ├── providers/         # Client-side context providers (React Query, Mantine)
│   ├── store/             # Zustand global client-side state stores
│   └── utils/             # Helper libraries and formatters
├── public/                # Static public assets (images, fonts, SVGs)
├── tsconfig.json          # TS setup
└── postcss.config.mjs     # PostCSS configuration for Mantine UI
```
