import { z } from 'zod';

export const ZodExtractionSchema = z.object({
  budget: z
    .number()
    .nullable()
    .transform((val) => {
      if (val === null) return null;
      // LLM Hallucination fix: if LLM outputs 80 instead of 80000 for "80k"
      if (val < 1000 && val > 0) return val * 1000;
      return val;
    }),
  budget_confidence: z.number().min(0).max(1).default(0),

  location: z
    .string()
    .nullable()
    .transform((val) => val?.trim() || null),
  location_confidence: z.number().min(0).max(1).default(0),

  timeline: z
    .string()
    .nullable()
    .transform((val) => val?.trim() || null),
  timeline_confidence: z.number().min(0).max(1).default(0),

  property_type: z
    .string()
    .nullable()
    .transform((val) => val?.trim() || null),
  property_type_confidence: z.number().min(0).max(1).default(0),

  contact_name: z
    .string()
    .nullable()
    .transform((val) => val?.trim() || null),
  contact_name_confidence: z.number().min(0).max(1).default(0),
});

export type ExtractedData = z.infer<typeof ZodExtractionSchema>;
