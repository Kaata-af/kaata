# Kaata Gold WhatsApp listener for Windows

Run this helper in a terminal on the PC that receives WhatsApp Desktop notifications. It watches only the international numbers you enter. It starts no scheduled job and sends no WhatsApp messages.

## Try it

Use Windows 11, Windows PowerShell 5.1, Node 22.13 or later, and the installed Microsoft Store version of WhatsApp Desktop. Optional drafting uses the [Codex CLI](https://learn.chatgpt.com/docs/non-interactive-mode) signed in through ChatGPT Pro. Run from the repository root.

```powershell
# Check Windows access and the CLI account without calling a model.
node scripts/whatsapp-listener/listener.mjs --check --draft

# Group fictional messages locally. Add --draft to try one real Codex draft.
node scripts/whatsapp-listener/listener.mjs --demo

# Watch for matching notifications, locally only.
node scripts/whatsapp-listener/listener.mjs --listen

# Watch and request drafts for human review in this terminal.
node scripts/whatsapp-listener/listener.mjs --listen --draft
```

At the prompt, type full numbers including the plus sign, separated by commas. Spaces and parentheses are fine. Numbers stay in memory for this run and may appear in terminal scrollback. Keep the terminal open. Press **Ctrl+C** to stop. A draft already submitted may still use allowance.

## What triggers a draft

The script checks the [Windows notification list](https://learn.microsoft.com/en-us/windows/apps/develop/notifications/app-notifications/notification-listener) locally every three seconds. The unpackaged Windows helper could read the list on the test PC, but Windows rejected a direct event subscription. Local checks cost no model tokens.

Windows grants access across applications. The helper checks the exact WhatsApp application ID before opening a notification preview. It skips the initial snapshot, ignores other numbers and requires a title containing only a matching phone number. No contacts, conversation history, WhatsApp web session or local WhatsApp database are needed.

Each buyer's alerts are grouped after eight quiet seconds. Draft mode sends only that batch of message previews to a separate, ephemeral Codex run. The current desktop chat does not receive the drafts. The helper does not save a chat log. It masks common phone numbers, emails and URLs and holds some sensitive or ambiguous batches for manual review. Redaction is incomplete. Use draft mode only for customer messages you may share with Codex. Read the original chat before using the suggestion.

The helper attempts at most ten drafts per run. Before each one it checks [Codex account usage](https://learn.chatgpt.com/docs/app-server). It skips drafting if a window is at least 90% used, if paid credits are present, if the CLI is not signed in through ChatGPT Pro, or if usage cannot be confirmed. It passes no API keys. These checks cannot reserve allowance against other sessions. [OpenAI's usage rules](https://help.openai.com/en/articles/12642688-chatgpt-rate-card-for-plus-pro-and-business) still apply.

## Coverage

This is a notification-based pilot. Muted chats, an open chat, saved names, missing previews, grouped alerts, brief notifications and nonstandard app IDs can all lead to missed messages. A notification can also be a reaction or a call. The helper cannot verify a payment, identify a Kaata account, grant access or know what the seller already wrote.

## Offline tests

```powershell
node --test "scripts/whatsapp-listener/*.test.mjs"
```

The Windows tests simulate notification snapshots. The Codex tests use fake account and model responses. No live messages or model calls are needed for this suite.
