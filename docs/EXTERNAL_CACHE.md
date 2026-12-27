# External Cache

External Cache is an opt-in **exact-response** cache for repeated inference
requests. It saves upstream cost when the same provider route, request body and
relevant headers are sent again within the configured TTL. It is not a
semantic cache and does not extend a provider's native prompt cache.

Enable it in **Wiring & Engine → External Cache**. Leave the directory blank to
use `~/ExoProxy/external-cache`; a relative directory is resolved from
`~/ExoProxy`, and an absolute path is honored for a separate drive or shared
local folder.

## What is cached

- Successful HTTP `200` responses only.
- Exact request key: provider route/configuration, subpath, query, selected
  request headers and the request body, hashed with SHA-256.
- Both JSON and SSE responses. A miss is teed to the client as it arrives and
  is written only after a complete response within the 8 MiB per-response cap.
- TTL is clamped to 30 seconds–7 days; the entry cap is 1–5000. Expired and
  oldest entries are removed on lookup/store.

Cache entries are two files per response: `<sha256>.meta.json` and
`<sha256>.body`. On Unix they are created with user-only permissions. The
cache can contain prompts and model output; keep the directory private and
clear it when changing providers, notes or credentials.

## Bypass rules

The cache is bypassed when any of these is true:

- **Privacy Guard** is enabled (the request contains reversible placeholders;
  replaying a response without the matching private map is unsafe).
- The request has `Cache-Control: no-store` or `no-cache`.
- The request has `X-Exo-Cache: bypass`.
- The response is not a successful 200, is composed of more than 8 MiB, or
  is interrupted before completion.
- A plugin route or provider configuration changes the key inputs.

A hit carries `X-Exo-Cache: HIT` and is returned as `Cache-Control: no-store`.
A miss that reaches the upstream carries `X-Exo-Cache: MISS`; streaming chunks
are still delivered normally.

## Local API

| Route | Purpose |
| --- | --- |
| `GET /_api/cache/status` | Directory, entry count, bytes, TTL/entry limits and hit/miss/write counters. |
| `POST /_api/cache/clear` | Remove generated cache files without deleting unrelated files in the directory. |

`GET /_api/cache/status` is local read-only. `POST /_api/cache/clear` requires
`X-Exo-Editor: 1`; the dashboard uses both behind the **Refresh status** and
**Clear cache** buttons.

## Limitations

This is deliberately conservative: no cross-user cache, no semantic matching,
no compression of stored responses, no encryption at rest and no automatic
migration of cache entries between Exo Switch versions. It should be cleared
after provider credentials or routing instructions change. For provider-native
prompt caching, use the provider's own cache controls; Decacher is the opposite
feature and intentionally invalidates prompt affinity.
