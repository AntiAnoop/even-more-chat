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

Errors come back with HTTP 200 as `{"error":"..."}`: `invalid_key`, `not_allowed`, `rate_limited` (wait for the next minute) or `invalid_input`.
