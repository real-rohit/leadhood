# Texts for Meta forms (copy-paste)

Meta reviews in English. Keep what we say here true to what the app actually does — reviewers compare it with the screencasts.

## App description (App settings → Basic / App Review)
```
VentaIQ (ventaiq.in) is a WhatsApp-first CRM for small and medium businesses in India, starting with the marble and granite trade. Businesses connect their own WhatsApp Business Account to VentaIQ through Embedded Signup. Their sales team then uses VentaIQ to reply to customer enquiries from a shared inbox, track each enquiry as a lead, schedule follow-ups, send approved template messages, and get AI-suggested replies that the business controls.

VentaIQ is operated by STONE EXPERT (partnership firm, Kishangarh, Rajasthan, India). Each business sees only its own data; no data is shared between businesses or used for advertising.
```

## Access verification — submitted 2026-10-15 (for reference)
```
VentaIQ (ventaiq.in) is a CRM software that small and medium businesses in India (mainly marble, granite and building-material traders) use to handle customer enquiries on their own WhatsApp Business number.

Each client business signs up on VentaIQ and connects its own WhatsApp Business Account through Embedded Signup. We use Platform Data only to run that client's account inside VentaIQ: receive its customers' WhatsApp messages and show them in the client's shared team inbox, send the replies and approved template messages that the client's staff write or approve, create and manage the client's message templates, and show message delivery status and number quality.

The client's sales team uses VentaIQ to reply to enquiries, track each enquiry as a lead, and schedule follow-ups. Each client sees only its own data. We do not sell Platform Data, use it for advertising, or share it with other businesses. Clients can disconnect at any time.
```

## Permission: whatsapp_business_messaging
```
VentaIQ uses whatsapp_business_messaging to send and receive WhatsApp messages on behalf of businesses that have connected their WhatsApp Business Account to VentaIQ.

How it is used:
1. When a customer messages the business, our webhook receives the message and shows it in the business's VentaIQ inbox, linked to the matching lead.
2. A sales agent of that business types a reply (or approves an AI-suggested reply) in VentaIQ, and we send it via the Cloud API messages endpoint from the business's own phone number.
3. Outside the 24-hour window, the business can send only its approved message templates (for example a follow-up or a quotation reminder).
4. We show delivery and read status for each message in the inbox.

Messages are only sent to customers who contacted the business or opted in to hear from it. Message data is visible only to that business's team.
```

## Permission: whatsapp_business_management
```
VentaIQ uses whatsapp_business_management to let a business manage its own WhatsApp Business Account from inside VentaIQ after connecting it through Embedded Signup.

How it is used:
1. After Embedded Signup, we read the WhatsApp Business Account ID and phone number ID the business selected, so we can link them to the business's VentaIQ workspace.
2. We subscribe our app to the business's WhatsApp Business Account webhooks so incoming messages reach VentaIQ.
3. The business creates message templates (for example follow-up, catalogue or quotation templates) in VentaIQ; we submit them to Meta for approval and show their approval status.
4. We show phone number display name, quality rating and messaging limit in the business's settings page.

We access only the WhatsApp Business Accounts that a business has explicitly shared with VentaIQ.
```

## Data handling answers
| Question | Answer |
|---|---|
| Share data with third parties? | Only processors acting on our instructions (hosting, storage, AI model API). No selling, no advertising use. |
| Processors | Cloud hosting (VPS), object storage (Cloudflare R2), AI model API (Google Gemini) |
| Responsible entity | STONE EXPERT, India |
| Public authority requests | Only when legally required; we review each request and disclose the minimum needed |
| Data deletion URL | https://ventaiq.in/data-deletion |

## Screencast scripts
1. **Messaging:** log in to VentaIQ → inbox → send a message to a test customer → arrives on phone → customer replies → reply appears in VentaIQ with ✓✓ status.
2. **Management:** Settings → Connect WhatsApp → Embedded Signup popup → choose WABA + number → connected. Then Templates → create template → submit → status "Pending" in VentaIQ and in WhatsApp Manager.
