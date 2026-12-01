# AI Training & Coaching Architecture

This document outlines the architecture and implementation details for the AI Training and Coaching system.

## 1. AI Provider & Prompt Architecture

The AI brain actively pulls from database rules and dynamically assembles a complex multi-block prompt.

### Dynamic Prompt Assembly (`AiAgentService`)
Instead of a monolithic hardcoded system prompt, the prompt is constructed dynamically by injecting grouped blocks from the `ai_behavior_rules` table:
- `[STYLE RULES]`
- `[BRAND]`
- `[QUALIFICATION FLOW]`
- `[OBJECTION HANDLING]`

### Output Formatting
The system forces strict JSON output from OpenAI/Gemini models. The prompt explicitly includes an `[OUTPUT FORMAT INSTRUCTION]` block specifying a JSON schema:
```json
{
  "message": "Response text",
  "images": [
    { "url": "...", "caption": "..." }
  ]
}
```

### Tool Refactoring & Image Handling
- The AI is instructed to retrieve image URLs via tools (e.g., `search_inventory`).
- Instead of using a separate tool to send images, the AI inserts fetched image URLs directly into its JSON output's `images` array.
- The `InboxService` parses the JSON, queues a text message for `message`, and queues media messages for each item in `images` via the Evolution API.

## 2. The Coaching Agent Service (Meta AI)

The "Meta AI" is a background agent responsible for reading user coaching feedback, understanding what the sales AI did wrong, and automatically drafting a new system rule to fix the behavior.

### Coaching Flow
1. **User Feedback:** In the AI Training Center (Playground), the user presses 👎 on an AI message and submits plain-text feedback (e.g., "Never escalate pricing objections right away").
2. **Context Gathering:** `CoachingService` (`backend/src/modules/ai/services/coaching.service.ts`) gathers:
   - The flagged AI message.
   - The recent chat history.
   - The Decision Trace of the flagged message (intent, tools called, rules used).
   - The user's feedback.
3. **Meta-Prompt Execution:** The Coaching LLM is instructed to: *"Analyze this sales AI mistake and the user's feedback. Write a new deterministic business rule to prevent this from happening again."*
4. **Structured Rule Proposal:** The LLM generates a structured JSON output representing the proposed rule:
   - `ruleType` (e.g., `behavior_rule`, `followup_rule`, `negotiation_rule`, `escalation_rule`)
   - `category`
   - `ruleName`
   - `proposedRule`
   - `confidence`
5. **Review & Approval:** 
   - The proposed rule is shown in the UI as a type-aware Proposal Card.
   - When approved by the user, the rule is inserted into the appropriate configuration table (e.g., `ai_behavior_rules` or `followup_rules`) and takes effect immediately in subsequent inferences.

## 3. Frontend JSON Message Rendering

The frontend UI explicitly handles the parsed JSON output from the AI to render complex messages appropriately.

- The `ChatMessage` component detects if the content is valid JSON.
- If JSON, it renders the `message` text and maps over the `images` array to display `Image` components inline.
- The Playground UI supports inline feedback mechanisms (thumbs up/down) that directly trigger the `CoachingService` endpoints.
