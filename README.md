# WhatsApp Finance Bot

A NestJS WhatsApp finance bot that receives Meta WhatsApp Cloud API webhook messages, parses finance transactions with a fast local fallback plus OpenAI, and stores data in a local JSON file.

## Overview

The bot currently supports:

- Meta WhatsApp Cloud API webhook verification and inbound message handling
- command handling before AI parsing
- shortcut parsing for signed messages like `-20000 makan` and `+50000 gaji`
- OpenAI parsing for free-form finance messages
- Indonesian amount normalization such as `50rb`, `1jt`, and `75.000`
- transaction storage in `data/store.json`
- daily and monthly summary commands
- inbound and outbound message logging
- duplicate protection using WhatsApp message IDs
- safe handling for non-text and status events

## Current Architecture

- Framework: NestJS + TypeScript
- Messaging: Meta WhatsApp Cloud API
- AI parsing: OpenAI Chat Completions
- Storage: local JSON file via `fs/promises`
- Persistence file: `data/store.json`

There is no database in the current version. `Prisma`, `PostgreSQL`, and `DATABASE_URL` are not required.

## Features

### Parsing order

The bot processes inbound text in this order:

1. commands
2. signed shortcut parser
3. OpenAI parser

### Supported commands

- `/today` -> returns today's income, expense, and balance
- `/month` -> returns monthly summary grouped by category
- `/help` -> lists available commands

### Supported text message styles

Shortcut format:

- `+50000 gaji`
- `-20000 makan`
- `+100000 bonus`

Free-form format:

- `Spent 45000 on lunch at Gacoan today`
- `Paid 175000 for internet bill`
- `Received salary 8500000 from ACME`

### Indonesian amount normalization

The parser normalizes common Indonesian formats such as:

- `50k` -> `50000`
- `50rb` -> `50000`
- `1jt` -> `1000000`
- `75.000` -> `75000`
- `100,000` -> `100000`

### WhatsApp webhook event handling

The webhook layer is defensive about real Meta payloads:

- ignores status-only events such as `delivered` and `read`
- scans all `entry` and `changes` items instead of assuming the first item contains the message
- treats `text.body` as a text message even if `type` is omitted
- supports image messages with a safe text fallback reply
- responds quickly with HTTP `200` even for ignored events

### Non-text message handling

- image messages are not parsed as finance transactions
- image messages receive a fallback reply asking the user to send the finance entry as text
- unsupported non-text messages receive a safe text-only instruction

### Duplicate protection

If Meta retries the same inbound message, the bot checks the WhatsApp message ID before processing. Duplicate events are skipped early so the app does not recreate logs, reparse transactions, or resend replies.

## Project Structure

- `src/bot` -> bot orchestration, OpenAI parser, parsing utilities
- `src/webhook` -> Meta webhook controller and module
- `src/whatsapp` -> WhatsApp Cloud API outbound message service
- `src/storage` -> file-based storage service and storage record types
- `data/store.json` -> local JSON store for users, transactions, and messages

## Storage Format

The JSON store uses this structure:

```json
{
  "users": [],
  "transactions": [],
  "messages": []
}
```

The storage service automatically creates `data/store.json` if it does not exist.

## Environment Variables

Copy `.env.example` to `.env` and update the values:

```env
PORT=3000
NODE_ENV=development
OPENAI_API_KEY="sk-..."
OPENAI_MODEL="gpt-4.1-mini"
WHATSAPP_TOKEN="EAAG..."
PHONE_NUMBER_ID="123456789012345"
VERIFY_TOKEN="your_verify_token"
```

### Required

- `OPENAI_API_KEY`
- `WHATSAPP_TOKEN`
- `PHONE_NUMBER_ID`
- `VERIFY_TOKEN`

### Optional

- `OPENAI_MODEL`

## Local Setup

1. Install dependencies:

```bash
npm install
```

2. Start the API:

```bash
npm run start:dev
```

3. Verify the app is up:

```text
GET /health
```

4. Expose the local app with a public HTTPS tunnel such as `ngrok` or `cloudflared`.

5. Configure the Meta webhook to:

```text
GET /webhook
POST /webhook
```

Example:

```text
https://your-public-url/webhook
```

## WhatsApp Cloud API Setup

- Verification endpoint: `GET /webhook`
- Event endpoint: `POST /webhook`
- Verify token source: `VERIFY_TOKEN`
- Outbound API: `POST https://graph.facebook.com/v19.0/{PHONE_NUMBER_ID}/messages`

Incoming messages are extracted from payloads like:

```text
entry[*].changes[*].value.messages[*]
```

The app ignores:

- webhook payloads with no messages
- status-only payloads

The app falls back for:

- image messages
- unsupported non-text message types

## API Endpoints

- `GET /health`
- `GET /webhook`
- `POST /webhook`

## Available Scripts

- `npm run start:dev` -> run in watch mode
- `npm run build` -> build the project
- `npm run start:prod` -> run built output
- `npm test` -> run tests
- `npm run lint` -> run ESLint

## Testing

This project currently includes automated tests for:

- amount normalization
- OpenAI parser amount fallback behavior
- `/today` and `/month` command summaries
- shortcut parser behavior
- OpenAI fallback behavior
- duplicate transaction protection behavior
- webhook verification and inbound Meta event handling
- status update ignoring
- image fallback replies
- safe nested payload scanning

Run them with:

```bash
npm test -- --runInBand
```

## Notes

- The bot stores all data locally in `data/store.json`.
- The storage service recreates the store file if it is missing or unreadable.
- If a write fails, the service logs the error and avoids crashing the request flow.
- Outbound replies are logged in the same JSON store.
- Time-based commands use the user's stored timezone, which currently defaults to `Asia/Jakarta`.
- Transaction confirmations currently include ISO timestamps.
- Duplicate inbound events are checked using the stored inbound `messageId`.

## Limitations

- File-based JSON storage is good for local use and light testing, but not ideal for multi-instance or high-volume production workloads.
- There is no authentication, whitelist, or rate limiting yet.
- There is no admin dashboard or export flow yet.
- There is no persistent database backup strategy yet beyond the JSON file itself.

## Suggested Next Steps

- add whitelist or access control for allowed WhatsApp numbers
- improve reply language and timestamp formatting for end users
- add export or backup support for `store.json`
- move to SQLite or PostgreSQL if concurrent usage grows
