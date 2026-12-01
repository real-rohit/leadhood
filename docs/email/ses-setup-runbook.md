# Amazon SES setup runbook (VentaIQ sending + Coolify no-reply)

Why: outbound port 25 is blocked on the AWS prod box, and own-IP sending lands in spam. All
outgoing mail goes through Amazon SES (API on 443, SMTP on 587). Receiving mail (inbound port 25
to our MX) is not affected.

Two kinds of SES credentials, two uses:

| Credential | Who uses it | Code setting |
|---|---|---|
| SES **SMTP** user (`ses-smtp-user.20261112-214827`, made 2026-11-12) | Coolify no-reply mail; VentaIQ fallback relay | Coolify SMTP settings; `EMAIL_RELAY_URL` |
| IAM **access key** of user `ventaiq-ses` (policy below) | VentaIQ `EMAIL_SEND_MODE=ses`: sends, registers tenant domains, reads status | `AWS_SES_ACCESS_KEY_ID`, `AWS_SES_SECRET_ACCESS_KEY` |

Never paste a secret in chat, a ticket or git. Secrets live only in Coolify env (and the owner's
password manager).

## 0. Pick ONE region and use it everywhere

SMTP passwords, verified identities, sandbox status and sending limits are all per region.
`REGION` below = the region the SMTP credentials were created in (the SES console region at the
time; check SES → SMTP settings → "SMTP endpoint"). If that is `us-east-1`, use `us-east-1` for
everything; the latency difference to Mumbai does not matter for email.

## 1. Production access (once, per region)

SES → Account dashboard (REGION). If it says "sandbox": Request production access.
- Mail type: Transactional (plus business marketing sent by our customers to their own customers).
- Website: https://ventaiq.ai
- Use case text: VentaIQ is a sales platform for Indian MSMEs. Businesses send replies, quotes and
  opt-in campaigns to their own customers from their own verified domains. Every marketing mail has
  one-click unsubscribe (List-Unsubscribe + List-Unsubscribe-Post). Hard bounces and complaints come
  back through an SNS event destination and are added to a per-business suppression list that is
  checked before every send. Per-business daily caps and per-minute throttling are enforced.
Usually answered within 24 hours. Until then mail only reaches verified addresses (200/day).

## 2. IAM user for VentaIQ `ses` mode

IAM → Users → Create user `ventaiq-ses` (no console access). Inline policy `ventaiq-ses-send`:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "VentaIqSesIdentitiesAndSend",
      "Effect": "Allow",
      "Action": [
        "ses:SendEmail",
        "ses:SendRawEmail",
        "ses:CreateEmailIdentity",
        "ses:GetEmailIdentity",
        "ses:DeleteEmailIdentity",
        "ses:PutEmailIdentityDkimSigningAttributes",
        "ses:PutEmailIdentityMailFromAttributes"
      ],
      "Resource": "*"
    }
  ]
}
```

Security credentials → Create access key → "Application running outside AWS". Download the CSV.
(The SMTP user cannot be reused for this: its SMTP password is derived from a secret you no
longer have, and its policy only allows sending.)

## 3. Bounce / complaint events

1. SNS (REGION) → Topics → Create topic, Standard, name `ventaiq-ses-events`. Copy the topic ARN.
2. SES (REGION) → Configuration sets → Create `ventaiq-events`.
   Event destinations → Add → event types: Sends, Deliveries, Hard bounces, Complaints,
   Rejects, Delivery delays → destination Amazon SNS → `ventaiq-ses-events`.
3. The HTTPS subscription is added in step 6, after the backend knows the topic ARN.

## 4. Verify the sending domains

SES (REGION) → Identities → Create identity → Domain.
- `ventaiq.si` (VentaIQ system mail, `EMAIL_PLATFORM_DOMAIN`). Prefer letting VentaIQ register
  it in step 7 (it then uses the DKIM key VentaIQ already signs with). For Coolify-only no-reply on
  another domain (e.g. `ventaiq.ai`), create it here with Easy DKIM and add the 3 CNAMEs at the DNS host.
- Custom MAIL FROM: `bounce.<domain>` → MX `10 feedback-smtp.REGION.amazonses.com`,
  TXT `v=spf1 include:amazonses.com ~all`.
- DMARC (if missing): TXT `_dmarc.<domain>` = `v=DMARC1; p=none; rua=mailto:dmarc@<domain>`.

Tenant domains need nothing here: VentaIQ registers them when the owner presses "Check again".

## 5. Coolify no-reply mail (SMTP user)

Coolify → Settings → Transactional email → SMTP:
host `email-smtp.REGION.amazonaws.com`, port 587, encryption STARTTLS, username + password from
the SMTP CSV, from `no-reply@<verified domain>`. Send a test mail.

## 6. Prod env (needs owner go-ahead; backend on AWS Coolify)

Set on the backend app, then redeploy:

```
AWS_SES_REGION=REGION
AWS_SES_ACCESS_KEY_ID=<from ventaiq-ses CSV>
AWS_SES_SECRET_ACCESS_KEY=<from ventaiq-ses CSV>
AWS_SES_CONFIGURATION_SET=ventaiq-events
EMAIL_SES_MAIL_FROM_SUBDOMAIN=bounce
EMAIL_SES_SNS_TOPIC_ARNS=arn:aws:sns:REGION:<account>:ventaiq-ses-events
EMAIL_DAILY_CAP_PER_ORG=2000
EMAIL_RELAY_URL=smtp://<smtp user>:<smtp password>@email-smtp.REGION.amazonaws.com:587
```

Keep `EMAIL_SEND_MODE` as it is for now (relay / direct). `EMAIL_RELAY_URL` makes SES SMTP the
fallback even before `ses` mode is on. URL-encode the SMTP password if it has `/`, `+` or `=`.

Then SNS → `ventaiq-ses-events` → Create subscription → HTTPS →
`https://api.ventaiq.ai/api/email/ses/sns`. The backend confirms it on its own (only if the
topic ARN is in `EMAIL_SES_SNS_TOPIC_ARNS`); status must turn "Confirmed".

## 7. Register VentaIQ's own domain

MCP `sync_email_domain_ses` (super admin) for `ventaiq.si`, or
`POST /api/email/domains/<id>/ses-sync`. Add the MAIL FROM records from step 4 if not there.
Settings → Email → domains must show SES verified, DKIM ok.

## 8. Switch on (last)

`EMAIL_SEND_MODE=ses`, redeploy. Checks:
- Send a login OTP and a mailbox reply to a Gmail address: arrives in Inbox, "mailed-by
  amazonses.com", "signed-by <domain>", SPF/DKIM/DMARC pass (Gmail → Show original).
- Send to `bounce@simulator.amazonses.com`: within a minute an `email_events` row (bounce) and an
  `email_suppressions` row appear; Settings → Email → Do-not-send list shows it.
- Send to `complaint@simulator.amazonses.com`: same, reason complaint.

## Rollback

Set `EMAIL_SEND_MODE` back to `relay` (SES SMTP) or `direct`, redeploy. Nothing else changes.
Rotate a key: create a new access key / SMTP credentials, update env, redeploy, then deactivate
the old one.

## Health to watch

SES → Reputation metrics: bounce rate under 2% (AWS reviews at 5%), complaint rate under 0.1%
(reviews at 0.5%). Settings → Email shows the same 30-day rates per domain.
