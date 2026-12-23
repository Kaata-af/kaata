# Kaata WhatsApp sales ledger

This helper records customer service outcomes in a private Obsidian folder. The Codex desktop task checks the linked WhatsApp inbox through computer use. This code never opens WhatsApp, reads a message, sends a reply or changes billing. The separate listener and support demo remain independent.

## Local setup

Use Node 22.13 or newer. The default is the current user's `Documents/Obsidian Vault/Kaata/Sales`. Set `KAATA_SALES_DIR` to an existing private folder outside the checkout to override it. Keep all data outside source control. Notes can be synced by the vault's owner.

The managed notes are **Activity.md** (the source), **Scoreboard.md** (derived) and **Health.md** (most recent attempt and successful check). Keep handwritten notes separate. The local setup includes Home, Learning, Playbook, Owner queue, Runbook and Starting point. The ledger only requires Learning.md for daily review tracking.

To initialize an **empty** private folder, create Learning.md there, then run the following from the repository root. Existing ledgers refuse reinitialization.

```powershell
node --input-type=module -e "import {initialize, defaultDir} from './scripts/whatsapp-sales/ledger.mjs'; initialize(process.env.KAATA_SALES_DIR || defaultDir)"
node scripts/whatsapp-sales/ledger.mjs status
```

## During a check

The following examples use invented data. Do not run example writes against a live vault.

1. Run `node scripts/whatsapp-sales/ledger.mjs tick`. This reads the existing listener's CLI account check. It does not generate a model response. Continue only if `proceed` is true. The check requires ChatGPT Pro, no paid credits, and each known usage window below 90%. A failed check records a budget hold. A scheduler wake itself can consume usage. The CLI account snapshot cannot enforce a spending limit on the host or other sessions.
2. Inspect the actual linked inbox, including the recent automatic greeting as well as unread messages. Respect opt-outs and staff replies. Confirm the number in the original conversation. `node scripts/whatsapp-sales/ledger.mjs case K1234` returns recent events for a masked suffix. A suffix can collide. Use a distinct letter when a collision has been verified. Never treat any code as proof of identity.
3. Use the last inbound minute for a group of messages. Before preparing one reply run `node scripts/whatsapp-sales/ledger.mjs record K1234-20261223-1105-1 gold claim offer`. The date and time are Kabul local time. The last number distinguishes separate customer turns in a single minute. Only a fresh claim returns `send:true`. This is a duplicate check, never permission to contact someone. Follow the user's scope and current tool requirements.
4. Recheck the conversation and recipient. After verifying a sent bubble, repeat the command with `sent` instead of `claim`. If uncertain, use `uncertain` and reconcile with a human. A claim survives a crash and blocks further claims. If the original customer request is fully answered by the plan-selection greeting, record `greeting offer` directly. The greeting does not count as a direct reply. Record a human handoff as `hold handoff`, an opt-out as `optout stop`, and verified resolution as `resolved answer`. Only `resolved paid` based on verified payment evidence counts as a paid conversion.
5. Update the local Learning note for new observations, with no copied messages. Review each completed active day once, using a heading like `## Review 2026-12-23`. Finish a completed inbox check with `node scripts/whatsapp-sales/ledger.mjs finish ok`. Use `blocked` or `partial` for gaps. These preserve the last successful time.

All event fields have constrained formats or vocabularies. Keep names, full phone numbers, email addresses, receipts and all raw message data out of commands, notes and version control. A key and timestamp are still private data. The writer uses an exclusive lock and atomic replacement. If a process stops while writing, inspect the original chat and Activity, verify that no writer is active and resolve any abandoned lock before resuming. Do not replay a send to repair a note.

## Verification

```powershell
node --test "scripts/whatsapp-sales/*.test.mjs"
```

Tests use isolated temporary folders and fictional contacts. They require no live account. Running tests or initializing notes creates no scheduled task.
