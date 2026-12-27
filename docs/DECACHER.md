# Decacher strategies

Decacher is intentionally opt-in. It can defeat provider-side prompt caching
and increase cost/quota use. The **Decacher** switch is the master control;
the strategy is global and can be overridden per provider in the provider
drawer.

| Strategy | Effect | When to use |
| --- | --- | --- |
| `prompt_cache_key` | Writes a fresh `prompt_cache_key` on Responses requests, matching the original behavior. | Upstreams that honor the OpenAI Responses cache-affinity field. |
| `session_affinity` | Replaces existing Codex/harness session IDs in body metadata and known request headers, and rotates an existing `prompt_cache_key` when present. | Relays that ignore `prompt_cache_key` but cache by session/thread affinity. |
| `prompt_nonce` | Prepends a fresh nonce to the native prompt slot. | Relays that cache only by prompt prefix and ignore affinity metadata. |
| `aggressive` | Applies session-affinity rotation, a fresh Responses cache key and a prompt nonce together. | Relays that ignore several signals; this disables normal prompt caching. |
| `off` | No decaching for this provider, even while the global switch is on. | Provider overrides and debugging. |

Session-affinity rotation only changes headers and body fields that already
exist; it does not invent unsupported identity fields. Prompt-nonce decaching
is carried through Exo Switch's protocol bridges and is preserved across
Silent Compaction. Silent Compaction's own session rotation remains compatible
with all modes.

Each provider's effective mode is resolved as:

1. If the global Decacher switch is off: `off`.
2. Otherwise, use the provider override when it is set and not `inherit`.
3. Otherwise, use the global strategy.

The provider drawer's **Decacher Override** field saves the per-provider value;
`/_api/settings` accepts `decacher_enabled` and `decacher_mode` for the global
controls. The mode names are accepted exactly as shown in the table.
