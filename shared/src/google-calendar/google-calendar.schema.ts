import { z } from 'zod';

export const googleCalendarStatusSchema = z.object({
  enabled: z.boolean(),
  connected: z.boolean(),
  calendar_id: z.string(),
  email: z.string().nullable().optional(),
});
export type GoogleCalendarStatus = z.infer<typeof googleCalendarStatusSchema>;

export const googleCalendarSettingsRequestSchema = z.object({
  refresh_token: z.string().optional(),
  calendar_id: z.string().optional(),
  enabled: z.boolean().optional(),
});
export type GoogleCalendarSettingsRequest = z.infer<typeof googleCalendarSettingsRequestSchema>;

export const googleCalendarSyncResultSchema = z.object({
  success: z.boolean(),
  total: z.number(),
  synced: z.number(),
  failed: z.number(),
  errors: z.array(z.string()).optional(),
});
export type GoogleCalendarSyncResult = z.infer<typeof googleCalendarSyncResultSchema>;

/** The consent URL a user is sent to, and the redirect it comes back to. */
export const googleCalendarAuthUrlSchema = z.object({
  url: z.string(),
  redirect_uri: z.string(),
});
export type GoogleCalendarAuthUrl = z.infer<typeof googleCalendarAuthUrlSchema>;
