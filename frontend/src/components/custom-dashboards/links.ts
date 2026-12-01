/**
 * window.ventaiq.open(page, filters) from a custom dashboard → the Leadhood screen, filtered.
 * The pages and filter names are the contract in the MCP dashboard guide
 * (backend/src/modules/mcp/mcp-dashboards.tools.ts); the Android app maps the same ones.
 * Unknown pages give null; unknown or empty filters are dropped.
 */

type Filters = Record<string, unknown>;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function text(v: unknown): string | null {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s && s.length <= 500 ? s : null;
}

/** An id that is safe in a path segment. */
function idOf(v: unknown): string | null {
  const s = text(v);
  return s && /^[A-Za-z0-9_-]{1,100}$/.test(s) ? s : null;
}

function query(filters: Filters, keys: Record<string, (v: unknown) => string | null>) {
  const q = new URLSearchParams();
  for (const [key, read] of Object.entries(keys)) {
    const v = read(filters[key]);
    if (v != null) q.set(key, v);
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}

const oneOf =
  (...values: string[]) =>
  (v: unknown) => {
    const s = text(v);
    return s && values.includes(s) ? s : null;
  };
const date = (v: unknown) => {
  const s = text(v);
  return s && DATE_RE.test(s) ? s : null;
};

export function dashboardLinkHref(page: string, raw: unknown): string | null {
  const f: Filters = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Filters) : {};
  switch (page) {
    case 'leads':
      return `/dashboard/leads${query(f, {
        stageId: idOf,
        assignedUserId: idOf,
        priority: oneOf('low', 'medium', 'high', 'urgent'),
        tag: text,
        from: date,
        to: date,
        search: text,
      })}`;
    case 'lead': {
      const id = idOf(f.leadId);
      return id ? `/dashboard/leads/${id}` : '/dashboard/leads';
    }
    case 'tasks':
      return `/dashboard/tasks${query(f, {
        view: oneOf('all', 'agent', 'delegation', 'fms', 'checklist'),
        segment: oneOf('today', 'overdue', 'upcoming', 'done_today'),
        assignedToId: idOf,
        priority: oneOf('low', 'medium', 'high', 'urgent'),
      })}`;
    case 'task': {
      const id = idOf(f.taskId);
      return id ? `/dashboard/tasks?task=${id}` : '/dashboard/tasks';
    }
    case 'chat': {
      const id = idOf(f.conversationId);
      return id ? `/dashboard/inbox?conversationId=${id}` : '/dashboard/inbox';
    }
    case 'form': {
      const id = idOf(f.formId);
      if (!id) return '/dashboard/operations/forms';
      // { formId, submissionId } opens that entry pre-filled; saving updates the same entry.
      const submissionId = idOf(f.submissionId);
      if (submissionId) return `/dashboard/operations/forms/${id}?mode=fill&edit=${submissionId}`;
      // { formId, fill: true } opens the form for a new entry (a "Gaadi aayi" button).
      return f.fill === true ? `/dashboard/operations/forms/${id}?mode=fill` : `/dashboard/operations/forms/${id}`;
    }
    case 'records': {
      // { chainId, recordId? } — a chain's records board, or one record on it.
      const q = new URLSearchParams();
      const chain = idOf(f.chainId);
      const record = idOf(f.recordId);
      if (chain) q.set('chain', chain);
      if (record) q.set('record', record);
      const s = q.toString();
      return `/dashboard/operations/records${s ? `?${s}` : ''}`;
    }
    case 'dashboard': {
      const id = idOf(f.dashboardId);
      return id ? `/dashboard/custom-dashboards/${id}` : '/dashboard/custom-dashboards';
    }
    case 'product': {
      const id = idOf(f.productId);
      return id ? `/dashboard/products/${id}` : '/dashboard/products';
    }
    default:
      return null;
  }
}
