# AI Agent Guidelines & System Instructions

This document provides instructions for AI coding agents collaborating on this workspace. All agents MUST read and adhere to these guidelines during execution.

---

## 1. Documentation Maintenance
Whenever you introduce new core files, modify the workspace structure, or add new platform systems (such as a database, caching service, websocket gateway, or queue framework):

- **Update Folder Structure**: Modify [folder_structure.md](file:///Users/harshitchoudhary/Desktop/AI%20CRM%20Workspace/docs/core/folder_structure.md) to accurately represent the current state of files and directories in both the `backend` and `frontend` environments.
- **Update Architecture**: Modify [architecture.md](file:///Users/harshitchoudhary/Desktop/AI%20CRM%20Workspace/docs/core/architecture.md) to document the high-level technology stack changes, data routing, databases, or third-party API integrations.

---

## 2. ESM & Module Resolution Suffixes (NodeNext)
The project runs on strict Node ESM standards:
- **Rule**: When writing TypeScript (`.ts`) files in the backend or frontend, **relative imports must explicitly include the `.js` extension** (e.g., use `import { users } from './users.js';` instead of `import { users } from './users';`).
- Do not omit the extension. TypeScript expects the compiled runtime extension (`.js`) to find and typecheck the corresponding source `.ts` file.

---

## 3. Strict Verification
Before concluding any task, verify the changes:
1. **Compilation**: Run `npm run build` in the respective workspace directory (backend/frontend) to ensure strict TypeScript compilation succeeds.
2. **Linting**: Run `npm run lint` and verify there are **zero (0) errors or warnings** reported. Do not leave implicit `any` bindings or unresolved type warnings.
