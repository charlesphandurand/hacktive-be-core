import { logger } from './logger';

export interface ExpoPushMessage {
  to: string;
  title: string;
  body: string;
  sound?: string;
  priority?: string;
  channelId?: string;
  badge?: number;
  ttl?: number;
  data?: Record<string, unknown>;
}

export interface ExpoPushTicket {
  to?: string;
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: {
    error?: string;
  };
}

const EXPO_CHUNK_LIMIT = 100;
const mockPushQueue: ExpoPushMessage[] = [];

/** Returns a shallow snapshot of mock-captured Expo Push messages when EXPO_PUSH_ENABLED=false. */
export function getMockPushQueue(): ExpoPushMessage[] {
  return [...mockPushQueue];
}

/** Clears all captured messages from the local/test mock push queue. */
export function clearMockPushQueue(): void {
  mockPushQueue.length = 0;
}

/**
 * Dispatches Expo Push notifications via the Expo Push Service HTTP API
 * (Android FCM v1 & iOS APNs), chunked to <=100 messages per request,
 * or captures them in memory when EXPO_PUSH_ENABLED !== 'true'.
 */
export async function sendExpoPushMessages(
  messages: ExpoPushMessage[]
): Promise<ExpoPushTicket[]> {
  if (messages.length === 0) {
    return [];
  }

  if (process.env.EXPO_PUSH_ENABLED !== 'true') {
    for (const msg of messages) {
      mockPushQueue.push({ ...msg });
    }
    return messages.map((msg, idx) => ({
      to: msg.to,
      status: 'ok' as const,
      id: `mock-ticket-${idx + 1}`,
    }));
  }

  const endpoint = process.env.EXPO_PUSH_API_URL || 'https://exp.host/--/api/v2/push/send';
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Accept-Encoding': 'gzip, deflate',
    'Content-Type': 'application/json',
  };

  if (process.env.EXPO_ACCESS_TOKEN) {
    headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
  }

  const allTickets: ExpoPushTicket[] = [];

  for (let i = 0; i < messages.length; i += EXPO_CHUNK_LIMIT) {
    const chunk = messages.slice(i, i + EXPO_CHUNK_LIMIT);
    const response = await globalThis.fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(chunk),
    });

    if (!response.ok) {
      logger.error('Expo Push API HTTP error', {
        status: response.status,
        chunkSize: chunk.length,
      });
      throw new Error(`Expo Push API returned HTTP ${response.status}`);
    }

    const parsed = (await response.json()) as { data?: ExpoPushTicket[] };
    const tickets = Array.isArray(parsed.data) ? parsed.data : [];

    for (let j = 0; j < chunk.length; j += 1) {
      const ticket = tickets[j];
      if (ticket) {
        allTickets.push({
          ...ticket,
          to: ticket.to ?? chunk[j].to,
        });
      } else {
        allTickets.push({
          to: chunk[j].to,
          status: 'error',
          message: 'Missing ticket entry in Expo response',
        });
      }
    }
  }

  return allTickets;
}
