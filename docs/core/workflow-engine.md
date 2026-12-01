# AI CRM Workflow Engine Documentation

## Overview

The Workflow Engine is a deterministic, event-driven execution system built on NestJS and BullMQ. It allows organizations to automate operations by defining JSON-based internal DSLs that react to system events (e.g., incoming messages, lead changes).

## Architecture

1. **Event Bus (`EventsModule`)**: Centralized internal event dispatcher using `EventEmitter2`. Typed contracts are defined in `event-contracts.ts`.
2. **Workflow Engine (`WorkflowEngineService`)**: Listens to core events, evaluates trigger conditions against active `workflowDefinitions`, and enqueues matches.
3. **Execution Queue (`BullMQ - workflow-execution`)**: Provides background asynchronous job processing, fault tolerance, transient retries, and scheduled delayed executions.
4. **Runtime (`WorkflowRuntimeService`)**: Iterates through the JSON DSL steps. It manages pausing (`wait_for_intent`), resuming, delays, and state (`workflowRuns`).
5. **Action Handler (`WorkflowActionService`)**: Deterministic executors for defined actions (e.g., sending templates, updating fields).

## Internal Workflow DSL

Workflows are stored in the database in a structured JSON format:

```json
{
  "trigger": {
    "type": "keyword_match",
    "config": {
      "rules": [
        {
          "conditions": [{ "type": "keyword_match", "value": "pricing" }],
          "actions": [{ "type": "send_quotation" }]
        }
      ]
    }
  },
  "steps": [
    {
      "id": "step-1",
      "type": "send_message",
      "message": "Hello, how can I help you today?"
    },
    {
      "id": "step-2",
      "type": "wait_for_intent",
      "intentName": "pricing_inquiry"
    },
    {
      "id": "step-3",
      "type": "send_template",
      "templateType": "quotation"
    }
  ]
}
```

### Supported Actions
- `send_message`: Sends a text message to the contact.
- `ask_question`: Prompts the user and pauses execution.
- `update_field`: Modifies a lead/contact field value.
- `assign_agent`: Assigns the active conversation to a specified user.
- `notify_user` / `notify_team`: Sends internal notifications.
- `create_task`: Generates a pending CRM task.
- `wait_for_intent`: Suspends the workflow until the AI classifies a matching intent.
- `send_template` / `send_document`: Dispatches structured media.
- `escalate_human`: Hands over control to a human agent.
- `delay`: Pauses execution for a specified duration (uses BullMQ delayed jobs).

## Delay and Retry Mechanisms

**Delays:** When an action returns `delayMs`, the `WorkflowRuntimeService` captures the `nextStepId`, updates the run status to `paused`, and adds a delayed job back into the `workflow-execution` queue. Once the delay elapses, BullMQ picks it up, and the runtime seamlessly resumes from `nextStepId`.

**Retries:** If an action fails and throws an error, the state is recorded in `workflowLogs`, the run is marked as `failed`, and the error bubbles up. BullMQ's built-in retry mechanisms will re-run the job according to the queue's backoff strategy.
