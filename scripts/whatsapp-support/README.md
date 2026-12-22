# Kaata WhatsApp support demo

Try a local support inbox with eight fictional customers. The server only uses Pinlyx’s in-memory store and demo adapter. It has no live send mode, WhatsApp login, webhook listener, Kaata account access or real phone numbers. Every process starts fresh. Use invented examples only.

## Try it on Windows

Use Node 22.13 or newer. From the repository root, install dependencies once on a fresh checkout. The prototype has its own lockfile.

```powershell
Set-Location scripts/whatsapp-support
npm ci --ignore-scripts
npm run demo
```

The demo starts a real MCP client and server over stdio, searches for a Gold question, simulates a reply and runs an idle check. No model is needed.

For a clickable version, run `npm run inbox` in that same directory. Open the printed loopback address. Stop with **Ctrl+C**. No account or model is used.

1. Open **Safa Market**. Change the suggested price reply, save it and select **Simulate reply**.
2. Select **+ Customer message**. Enter “Where is the calculator?” and choose **Check inbox**.
3. Add “I already paid” before replying. The previous draft disappears. Check again to see the payment handoff.
4. Search for **Atlas Exchange** to hear a synthetic English voice note. Its sample script was written in advance. The demo cannot transcribe audio. **Mina Stationery** and **Noor Bakery** show Dari and Pashto examples.
5. Select **Flag for Matee** on a draft to keep that chat under human review for this session. No alert is sent outside the demo.

## Use from Codex

For a temporary [local MCP connection](https://developers.openai.com/codex/mcp/), run these commands in PowerShell from this directory. Only that CLI session gets the server.

```powershell
$server = (Resolve-Path -LiteralPath ./server.mjs).Path
codex -c "mcp_servers.kaata_demo={command='node',args=['$server','--demo']}"
```

Try asking “Use kaata_demo to list unanswered conversations, find the PDF request, and show me the draft and the customer's demo plan. Leave all replies unsent.”

To set up the desktop client separately, choose **Settings → MCP servers → Add server → STDIO**. Use the absolute path to Node from `(Get-Command node.exe).Source` as the command. Add the absolute server path from `$server` and `--demo` as two arguments. No environment variables are required. Restart when prompted. The prototype never changes that configuration itself.

| Tools                                                          | Purpose                                                                                                               |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `list_unanswered_chats`, `search_messages`, `get_conversation` | Look up active work, find text in stored history and read up to 100 recent messages.                                  |
| `get_customer_subscription`, `listen_to_voice_note`            | Read a fictional plan or the packaged Atlas Exchange recording.                                                       |
| `simulate_incoming`, `check_inbox`                             | Add a fictional message and process new threads.                                                                      |
| `flag_for_matee`, `edit_draft`, `simulate_reply`               | Hold a thread, revise its draft or simulate a reply using the matching chat ID, current draft ID and `confirm: true`. |

The CLI, desktop and standalone panel each get their own in-memory session. Add `--panel` to the MCP arguments to share that server’s state with its local panel. The URL is printed on stderr. Refresh the page to see changes made through MCP. Any local process on this machine may be able to access this temporary panel. It is for fictional data only.

## Optional six-minute checks

By default the demo prepares the initial drafts locally and then waits for a manual check. To try a timer with the standalone panel, run `npm run inbox -- --watch`. The timer runs only while that process stays open. It creates no scheduled job. Add a message to an answered chat, wait six minutes and refresh the page. **Check inbox** runs the same check immediately.

The standard mode uses local FAQ answers for simple questions about Gold, customer accounts, statements and the calculator. Payment issues, voice notes, opt-outs, unknown requests and mixed requests require human attention. Human holds persist for this session. A new inbound message or an edit invalidates an earlier draft. Held, answered, expired and unchanged threads cost no model calls during a timer check.

An optional `--codex` argument on the **stdio server only** enables [Codex CLI](https://learn.chatgpt.com/docs/non-interactive-mode) rewriting for new matched FAQs. This can be paired with `--watch`. The separate CLI receives only the fixed answer, never raw message text. The MCP client itself sees any tool results it requests. The panel cannot enable this mode. Use the ordinary demo first.

The optional CLI uses the Windows listener’s Pro checks, including a 90% usage cutoff, no available paid credits and a maximum of ten attempts per process. A failed check holds the thread. Usage checks are snapshots and cannot reserve quota across sessions. The demo has no API key requirement. Normal Codex usage applies when you interact with Codex.

## Verification and limits

Run `npm test` for the offline workflow, timing, protocol and local HTTP tests. Run `npm audit` to check package advisories. The connector pins [Pinlyx messaging-mcp](https://github.com/Pinlyx/messaging-mcp) 0.1.0 and imports only the modules in `transport.mjs`. Its bundled server is unused. The Zod override keeps the tree on a patched version. Recheck those imports, the lockfile and the protocol tests on upgrade.

Inbound messages exercise the Cloud API payload parser and duplicate filter with fabricated data. An outgoing simulation uses the demo adapter and enforces a 24-hour window. The 1,000-reply counter resets when the demo closes. It cannot measure or enforce a real monthly allowance. There is no access to earlier WhatsApp chats.

Before considering a live pilot, use a Meta test number, verify [current pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing) and [coexistence restrictions](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users), especially the Windows limitation. A production service needs authenticated webhook intake, a separate business-only store, verified customer-to-account mapping, reliable handoff, durable duplicate and budget checks across restarts, and an authorized send flow. Keep the primary number disconnected during testing.
