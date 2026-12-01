import { api } from '../utils/api';

export type CallReportLeadRow = {
  leadId: string | null;
  conversationId: string | null;
  name: string | null;
  phone: string | null;
  totalCalls: number;
  crmIn: number;
  crmOut: number;
  nonCrmIn: number;
  nonCrmOut: number;
  visitCount: number;
  lastCalledAt: string | null;
};

export type CallReportLeadsResponse = {
  items: CallReportLeadRow[];
  total: number;
  limit: number;
  offset: number;
};

export type CallReportEvent = {
  id: string;
  phone: string | null;
  direction: string | null;
  isCrm: boolean | null;
  calledAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  durationSeconds: number | null;
  hasRecording: boolean | null;
  fileName: string | null;
  noteId: string | null;
  leadId: string | null;
  conversationId: string | null;
  userId: string | null;
};

export type CallReportRecording = {
  noteId: string;
  conversationId: string | null;
  mediaUrl: string | null;
  storageKey: string | null;
  fileName: string | null;
  transcript: string | null;
  callDirection: string | null;
  calledAt: string | null;
  createdAt: string | null;
};

export type CallReportLeadDetail = {
  leadId: string | null;
  conversationId: string | null;
  events: CallReportEvent[];
  recordings: CallReportRecording[];
};

export type CallRecordingSource = 'phone' | 'whatsapp_group';

export type CallRecordingRow = {
  id: string;
  source: CallRecordingSource;
  at: string;
  agentKey: string;
  agentName: string;
  customerName: string | null;
  customerPhone: string | null;
  durationSeconds: number | null;
  transcript: string | null;
  storageKey: string | null;
  fileName: string | null;
  leadId: string | null;
  conversationId: string | null;
  submissionId: string | null;
  formId: string | null;
  groupName: string | null;
  /**
   * WhatsApp group recordings: attached (the phone missed this call's recording), saved (no such call
   * on the phone), waiting (for the phone's upload), needs_number, no_agent, no_lead, failed.
   */
  groupStatus?: string | null;
  groupError?: string | null;
};

export type CallRecordingsAgentRow = {
  agentKey: string;
  agentName: string;
  recordings: number;
  phone: number;
  whatsappGroup: number;
  /** Recordings the phone missed that the WhatsApp group filled in. */
  fromGroup?: number;
  groupPending?: number;
  /** Posted in the group though the phone sent them too. */
  groupDuplicates?: number;
  talkSeconds: number;
  lastAt: string;
};

export type CallRecordingsReport = {
  range: { from: string; to: string; timeZone: string };
  totals: {
    recordings: number;
    phone: number;
    whatsappGroup: number;
    fromGroup?: number;
    groupAttached?: number;
    groupOnly?: number;
    groupPending?: number;
    groupDuplicates?: number;
    talkSeconds: number;
    withTranscript: number;
    agents: number;
  };
  byAgent: CallRecordingsAgentRow[];
  byDay: Array<{ day: string; recordings: number; talkSeconds: number }>;
  agents: Array<{ key: string; name: string }>;
  items: CallRecordingRow[];
  pagination: { page: number; limit: number; total: number };
};

export const CallReportService = {
  /** Every call recording — phone imports + WhatsApp group recordings — for a date range. */
  recordings: (params: { from: string; to: string; source?: string; agent?: string; search?: string; page?: number; limit?: number }) =>
    api.get<CallRecordingsReport>('call-report/recordings', params),

  listLeads: (params?: {
    search?: string;
    limit?: number;
    offset?: number;
  }) => api.get<CallReportLeadsResponse>('call-report/leads', params),

  listCalls: (leadId: string, conversationId?: string) =>
    api.get<CallReportLeadDetail>(
      `call-report/leads/${encodeURIComponent(leadId)}/calls`,
      conversationId ? { conversationId } : undefined,
    ),

  saveTranscript: (noteId: string, transcript: string) =>
    api.patch<{ noteId: string; transcript: string; mediaUrl: string | null }>(
      `call-report/recordings/${encodeURIComponent(noteId)}/transcript`,
      { transcript },
    ),
};

export default CallReportService;
