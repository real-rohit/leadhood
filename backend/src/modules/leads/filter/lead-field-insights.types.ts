import { FilterSource } from './lead-filter.types.js';

export interface FieldInsightValue {
  label: string;
  count: number;
  /** Filter value when it differs from the display label (e.g. phone calling code). */
  value?: string;
}

export interface FieldInsightWidget {
  fieldKey: string;
  label: string;
  source: FilterSource;
  type: string;
  filterOp: 'eq' | 'contains';
  /** JSONB keys coalesced for this widget — send back on filter click. */
  aliases?: string[];
  /** Lead Fields role (city, timeline, …) when the widget is a Lead Field. */
  role?: string;
  values: FieldInsightValue[];
  fillRate: number;
  /** Leads/photos where this field is missing or empty. */
  missingCount: number;
}

export interface FieldFillRate {
  fieldKey: string;
  label: string;
  source: FilterSource;
  fillRate: number;
}

export interface LeadFieldInsightsResponse {
  widgets: FieldInsightWidget[];
  fillRates: FieldFillRate[];
  total: number;
}
