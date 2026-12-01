# Event Naming Conventions & Event-Driven Patterns

This document defines standard event naming conventions and payloads for Redis Pub/Sub, WebSocket gateways, and application-level event dispatchers.

## Event Naming Scheme

To maintain consistency and observability across asynchronous services, all events must follow a hierarchical, lower-case, colon-separated format:

```
[service_domain]:[entity_type]:[action_verb]
```

- **`service_domain`**: The module or component domain emitting the event (e.g. `whatsapp`, `chat`, `ticket`, `agent`).
- **`entity_type`**: The subject resource being modified (e.g. `message`, `session`, `status`, `presence`).
- **`action_verb`**: The state change event descriptor in past tense or continuous form (e.g. `received`, `sent`, `updated`, `assigned`).

---

## Standard Event List

### 1. WhatsApp Domain (`whatsapp:*`)
- **`whatsapp:message:received`**: Emitted when a new message is received via WhatsApp Business Webhooks.
- **`whatsapp:message:sent`**: Emitted when the API successfully sends an outbound message.
- **`whatsapp:message:failed`**: Emitted when an outbound message fails to deliver (e.g., rate limit, invalid number).

### 2. Chat / CRM Domain (`chat:*`)
- **`chat:session:created`**: A new chat conversation thread has started.
- **`chat:session:assigned`**: A chat room has been assigned to an agent.
- **`chat:session:closed`**: A conversation has been marked resolved.

### 3. Agent / Presence Domain (`agent:*`)
- **`agent:presence:online`**: An agent has logged on.
- **`agent:presence:offline`**: An agent has logged off.
- **`agent:status:changed`**: An agent has changed status (e.g. "away", "busy").

---

## Standard Event Payload Schema

All event messages wrapped inside Redis Pub/Sub or WebSocket channels must adhere to a standardized wrapper structure:

```json
{
  "eventId": "uuid-v4-string",
  "eventName": "whatsapp:message:received",
  "timestamp": "2026-05-26T10:12:00.000Z",
  "actor": {
    "id": "system",
    "type": "system | agent | customer"
  },
  "data": {
    "payload": "custom properties here"
  }
}
```

- **`eventId`**: Unique identifier for event deduplication and tracing.
- **`eventName`**: The exact event namespace.
- **`timestamp`**: ISO-8601 string of when the event occurred.
- **`actor`**: The entity initiating the event (e.g., system webhooks, user clicks).
- **`data`**: The concrete change details.

---

## Client-Side Real-time Socket.IO Events

In addition to colon-separated back-end and pub/sub events, the Socket.IO real-time gateway broadcasts the following events directly to frontend clients under the active organization channel:

### 1. `message_created`
- **Description**: Broadcast when any message (inbound from WhatsApp or outbound from CRM agent/AI) is successfully processed and saved.
- **Payload**:
  ```json
  {
    "conversationId": "conversation-uuid",
    "message": {
      "id": "message-uuid",
      "senderType": "user | customer | system | ai",
      "content": "Message content...",
      "createdAt": "timestamp"
    }
  }
  ```

### 2. `conversation_updated`
- **Description**: Broadcast when a conversation's state changes (e.g. unread count increments, new last message, assignment changed, status updated, or restored from soft-deletion).
- **Payload**:
  ```json
  {
    "conversation": {
      "id": "conversation-uuid",
      "unreadCount": 3,
      "lastMessageAt": "timestamp",
      "deletedAt": null,
      "status": "open | closed | snoozed"
    }
  }
  ```

### 3. `conversation_deleted`
- **Description**: Broadcast when an agent deletes a conversation thread, triggering a soft-delete on the backend.
- **Payload**:
  ```json
  {
    "conversationId": "conversation-uuid"
  }
  ```

### 4. `presence_update`
- **Description**: Emitted when an agent joins or leaves the dashboard to update online/offline badges in real time.

### 5. `typing_status`
- **Description**: Emitted to show typing indicator status when agents are active in the input box.

---

## Soft-Delete & Automatic Restoration Lifecycle

The CRM implements a seamless soft-delete and automatic restoration pattern for Operational Inboxes:

1. **Delete**: Clicking delete hides the thread from active view. The backend API handles this by setting the conversation's `deletedAt` field to the current date and broadcasting `conversation_deleted`.
2. **Restoration**: If the customer sends a new message (or an incoming message is simulated), the backend automatically clears the soft-delete (`deletedAt = null`), records the new message, and broadcasts `conversation_updated`. This causes the chat to instantly reappear in the active inbox list.
