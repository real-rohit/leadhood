# Sign-up questions → Veda's onboarding flow

The "VentaIQ – Your Business" pop-up (`frontend/src/components/onboarding/SignupBriefModal.tsx`)
saves its answers in `organizations.settings.signupBrief`. Right after that,
`OnboardingFlowService.recordSignupBrief` (event `signup.brief.submitted`) copies them into the
workspace's onboarding flow run (`settings.onboardingFlowRun`), so Veda never asks the same thing
twice. Code: `backend/src/modules/onboarding-flow/signup-brief-link.ts` (keep this table and
`BRIEF_FLOW_MAP` in step).

## Answer mapping

| Sign-up answer (key) | Flow step | Flow question id | Built-in question text |
| --- | --- | --- | --- |
| `companyName` (business name) | `business` | `business_company_name` | Is this your company name? |
| `about` + `city` | `business` | `business_sells_city` | What do you sell, and in which city? |
| `customers` | `business` | `business_customers` | Who are your customers? |
| `hours` + `pricePolicy` + `payment` | `ai_salesperson` | `ai_hours_promises` | Working hours, and what it may and may not promise? |
| (not asked at sign-up) | `ai_salesperson` | `ai_bot_name`, `ai_reply_language` | Bot name, reply language: keep their defaults |

Several keys in one row are joined as labelled lines ("What they sell: …", "Where they sell: …").

- A question is found by its id, or (a flow a Super Admin copied from an older built-in one, with
  ids `q1`, `q2` …) by the same question text in the same step.
- An answer already in the run is never overwritten.

## Steps marked done

| Flow step | Marked done when | Setup checklist steps it covers |
| --- | --- | --- |
| `business` | company name, what they sell and customers are all answered | `company_profile` (also needs a time zone: the pop-up sends the browser's), `business_identity` |
| `ai_salesperson` | hours or price policy or payment is answered | `ai_salesperson` (the checklist item itself still turns green only with a behaviour rule; the bot already follows the sign-up answers through `business_profiles.advanced_prompt`) |

A step is never marked when one of its *required* questions has no answer, or when the owner
already finished or skipped it. Veda's prompt then shows the step as "already set up: confirm in one
line and move on" with the answers, and the next open step comes first.

## "Finish later"

After name, business name and type of business, the owner can tap **Finish later**. The question on
screen, every question after it that is still empty, and any required one still empty are saved in
`signupBrief.skipped`. Then:

- the setup checklist shows **Finish your business questions** until they are all answered;
- Veda's onboarding prompt lists them and asks them one at a time; each answer is saved with the MCP
  tool `answer_signup_question {key, answer}` (owner / admin), which adds it to the sign-up answers,
  refreshes the bot's instructions while the owner has not edited them, and records it in the flow run
  again (so a step can turn done later).

Workspaces that existed before the pop-up, and team members, never see it
(`needsBusinessBrief` = owner / admin and `signupBrief.required`).
