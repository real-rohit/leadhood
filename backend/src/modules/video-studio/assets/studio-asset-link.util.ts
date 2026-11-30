import { createHmac, timingSafeEqual } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';

/**
 * A one-time upload link for a Studio video's own picture / clip. An AI (MCP) cannot pass a
 * 100 KB+ file as base64 in a tool call, so it asks for this link and PUTs the raw file with
 * curl. The signed token is the auth: org, project, member, file name and note, for 30 minutes.
 */
export interface StudioAssetUploadTicket {
  org: string;
  pid: string;
  uid: string | null;
  fileName: string | null;
  note: string | null;
  exp: number;
}

export const STUDIO_ASSET_LINK_TTL_MS = 30 * 60 * 1000;

function secret(): string {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error('JWT_SECRET is not set');
  return `studio-asset-upload:${s}`;
}

export function signStudioAssetTicket(ticket: StudioAssetUploadTicket): string {
  const body = Buffer.from(JSON.stringify(ticket)).toString('base64url');
  const mac = createHmac('sha256', secret()).update(body).digest('base64url');
  return `${body}.${mac}`;
}

export function verifyStudioAssetTicket(
  token: string,
  now = Date.now(),
): StudioAssetUploadTicket {
  const [body, mac] = (token || '').split('.');
  if (!body || !mac) throw new UnauthorizedException('Invalid upload link');
  const expected = Buffer.from(createHmac('sha256', secret()).update(body).digest('base64url'));
  const given = Buffer.from(mac);
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    throw new UnauthorizedException('Invalid upload link');
  let ticket: StudioAssetUploadTicket;
  try {
    ticket = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    throw new UnauthorizedException('Invalid upload link');
  }
  if (!ticket?.org || !ticket?.pid || !(ticket.exp > now))
    throw new UnauthorizedException('This upload link has expired: ask for a new one');
  return ticket;
}

export function studioApiBase(): string {
  const base = (process.env.API_PUBLIC_URL || process.env.BACKEND_URL || 'http://localhost:4000').replace(/\/+$/, '');
  return base.endsWith('/api') ? base : `${base}/api`;
}
