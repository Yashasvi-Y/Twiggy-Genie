# Twiggy Genie

## Project overview

Twiggy Genie is an AI-powered food-ordering app. Ask Genie to find restaurants
and dishes, manage a cart, and review an order before confirming it. The
project includes a React web client, a Node.js API, MongoDB persistence, and
an authenticated MCP server.

## 🚀 Try the Live Demo

**Production app:** [https://genie-twiggy.netlify.app/](https://genie-twiggy.netlify.app/)

Create your own account to try the app.

## Features

- Natural-language restaurant and menu discovery.
- Saved dietary preferences, allergen restrictions, budget, and delivery
  address.
- Persistent chat conversations, cart management, order history, and delivery
  status updates.
- Order previews with itemized prices, address, ETA, total, and warnings.
- Explicit confirmation before placement, with additional approval for
  over-budget and high-value orders.

## Tech stack and architecture

- **Web client:** React, TypeScript, and Vite.
- **Backend:** Node.js, TypeScript, and Express.
- **Persistence:** MongoDB with Mongoose.
- **AI:** Google Gen AI SDK; the model is configurable with `GEMINI_MODEL`.
- **Tool integration:** Authenticated Streamable HTTP MCP endpoint at `/mcp`,
  backed by the Commerce services.

## Setup and installation

Requirements: Node.js 20+, MongoDB, and a Gemini API key.

From the repository root:

```sh
npm install
cp .env.example .env
```

Set the required environment variables described below, ensure MongoDB is
running and `MONGODB_URI` points to the intended database, then seed the
restaurant and dish catalog and start the app:

```sh
npm run seed
npm run dev
```

Open [http://localhost:5173](http://localhost:5173) and create an account.
The backend runs on port `4000` by default. To connect the client to a backend
other than the local Vite proxy, set `VITE_API_BASE_URL` in `client/.env`.

## Environment variables

Configure these in the root `.env` file:

| Variable | Purpose |
| --- | --- |
| `MONGODB_URI` | MongoDB connection string. |
| `JWT_SECRET` | Strong, private secret used to sign authentication tokens. |
| `GEMINI_API_KEY` | Private server-side Gemini API key. |
| `GEMINI_MODEL` | Gemini model name; defaults to `gemini-2.5-flash`. |
| `CLIENT_ORIGIN` | Allowed browser origin, such as `http://localhost:5173`. |
| `PORT` | Backend port; defaults to `4000`. |
| `JWT_EXPIRES_IN` | Authentication token lifetime. |

The client’s optional `VITE_API_BASE_URL` is a public API URL, not a place for
secrets. Never put Gemini credentials or `JWT_SECRET` in a `VITE_` variable.
Do not commit `.env`.

## API and MCP overview

- `GET /api/health` reports backend and database status.
- Authentication endpoints are under `/api/auth`; catalog, cart, and order
  endpoints are under `/api`.
- `POST /api/genie/chat` provides an authenticated, streaming chat API.
  `conversationId` can be supplied to continue a saved conversation.
- `POST /mcp` exposes the authenticated Streamable HTTP MCP server. Its tools
  include restaurant search, menu lookup, cart operations, order preview,
  placement, tracking, and cancellation.

Authenticated requests use `Authorization: Bearer <JWT>`. MCP tool calls use
the authenticated user context and do not accept a user ID as tool input.

## Example ordering workflow

1. Ask Genie to find food matching your preferences and constraints.
2. Choose an available menu item and review the order preview, including the
   restaurant, items, delivery address, ETA, total, and warnings.
3. Explicitly confirm that preview to place the order. Over-budget orders
   require separate budget approval; orders above ₹2,000 require explicit
   high-value confirmation.

Genie does not place an order automatically. The server validates availability,
prices, delivery serviceability, dietary and allergen restrictions, and
confirmation state. Restaurant and dish descriptions are treated as untrusted
catalog data.

## Testing

Run from the repository root:

```sh
npm run typecheck
npm run build
npm test
```
