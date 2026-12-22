# The real Meta connection (switched off)

`server/meta.ts` holds the real formats. Nothing imports it, and `tests/meta.test.ts` fails if anything does. It has only been tested with made-up answers, never with Meta. Turning it on needs P0 and the owner's approval (AGENTS.md).

## What it does
- Answers Meta's address check, and checks the signature on the exact bytes received (`X-Hub-Signature-256`).
- Reads messages, button taps, STOP, ad origin, delivery reports and ad leads, one by one. Anything unknown is marked, not dropped.
- Answers success only after saving. Meta repeats a failed call for up to 7 days.
- Sends a text or template once. A clear refusal counts as not sent. A timeout, server error or odd answer is **unknown** and must be held.
- Reads one ad lead, with the key in a header, never in the address.

## Still to build when there is a test number
1. A table that stores each event before answering, keyed by Meta's own IDs.
2. Matching: Meta uses text IDs for numbers and messages, the practice tables use UUIDs. Accepted message IDs must be stored to match delivery reports (`crm_fake.record_progress` already ignores late or repeated ones).
3. People without a phone number. Meta can leave `from` out for username accounts.
4. Template sync and upload, picture upload, the sign-up screen, key storage in a vault, number health.
5. Leads: look up the form and ad names, then call `receive_ad_lead`. Chats from ads: call `receive_ad_chat`.

## Facts, read on 23 December 2026
| Topic | Source |
|---|---|
| Version v27.0 | https://developers.facebook.com/docs/graph-api/changelog |
| Address check, signature | https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint.md |
| Repeats, batches, late order | https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview.md |
| Texts and ad origin | https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/text.md |
| Delivery reports | https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status.md |
| Sending | https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages.md |
| Template picture | https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/marketing-templates/custom-marketing-templates.md |
| Error codes | https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes.md |
| Ad leads | https://developers.facebook.com/docs/marketing-api/guides/lead-ads/retrieving |

Not confirmed: button payloads when sending an ordinary template, a picture sent by link, ad origin on messages that are not text. Check again before going live.
