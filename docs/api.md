# Lead API

Status: tested locally with synthetic data. There is no hosted address yet.

An owner creates a key in More, API keys. The key is shown once. Keep it on a server, never in a public web page or an app.
Calls go to the Supabase REST address with the project's publishable key in the `apikey` header. Limit: 60 calls a minute for each key.

## Add a lead

`POST /rest/v1/rpc/api_add_lead`

```json
{"api_key":"crm_...","reference":"form-1042","lead_name":"Mira Example","lead_phone":"+919800000001","lead_source":"Website"}
```

- `reference` is your own ID for this submission. Sending it again never creates a second lead.
- `lead_phone` is optional and needs `+` and the country code. `lead_phone` and `lead_source` must be present, but may be `null`.
- Result: `{"status":"created","id":"..."}`, `{"status":"exists","id":"..."}` or `{"status":"duplicate_phone"}`.

New leads are unassigned and have no marketing consent.

## Read leads

`POST /rest/v1/rpc/api_list_leads` with `{"api_key":"crm_...","after":null}` returns up to 100 leads. Pass the last `id` as `after` for the next page.

## Errors

A `reference` whose lead was erased or merged is refused with HTTP 400 and code `22023`. Do not retry it.

Other errors come back with HTTP 200 as `{"error":"..."}`: `invalid_key`, `not_allowed`, `rate_limited` (wait for the next minute) or `invalid_input`.

## Webhooks

Status: practice mode only. Events are recorded and signed, but no network request is made. `sendHttps` in `server/webhooks.ts` is the real sender. It is not connected, and its live request has not been tested.

An owner adds a public `https` address in More, Webhooks. Events: `lead.created` and `lead.stage_changed`.

```json
{"type":"lead.created","timestamp":"2026-12-22T18:00:00+00:00","data":{"lead_id":"...","stage":"New"}}
```

Only IDs and the stage are sent. Read the lead through the API when you need more.

- Headers: `webhook-id`, `webhook-timestamp`, `webhook-signature`.
- To verify: HMAC-SHA256 over `id.timestamp.body`, using the base64-decoded secret after `whsec_`. Compare with the value after `v1,`. There can be two signatures, separated by a space, for 24 hours after the secret changes. Reject old timestamps.
- Reply with any 2xx status within 10 seconds. Otherwise it is tried up to six times over about 15 hours.
- An event can arrive twice or out of order. Ignore a `webhook-id` you have already handled.
- Status 410, or 20 failures in a row, turns the webhook off.
