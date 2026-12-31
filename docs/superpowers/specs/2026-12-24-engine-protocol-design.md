# Engine protocol version 1

Status: **approved by the owner on 30 December 2026**, after Council's approval in its fourteenth round. Nothing is built
yet. The approval covers the guarantees and everything outside the provisional area. The rules for opening a project,
leaving it and reconnecting to it remain **provisional**, and are settled by amendments, as
[What is provisional](#what-is-provisional) says.

**Plans and code may now follow, in the order that the specs give.** The
[typed values spec](2026-12-24-typed-values-design.md) is built first, as an epic of its own. The
[execution model design](#the-execution-model-design) does not exist yet. It is written in parallel with that epic, and
its first part must be approved before any protocol code. Then comes the epic for this protocol. See
[Typing the SDK before the client](#typing-the-sdk-before-the-client).

**How it came about.** The first version went through three rounds of design review on 24 December 2026, and Council
reviewed an update to `main` at e9a9ea9 on 25 December. On 30 December 2026 the owner answered all 25 decisions. Two
answers reversed the design: v1 is JSON-RPC 2.0 over a WebSocket and no longer requests over HTTP, and engines push
changes from the first build. The document was reworked to match, which raised 20 more questions. The owner answered those
on the same day, and accepted every recommendation, some with an addition or a condition. Council's reviews of the result
asked for changes, mostly in how a page returns to its session and closes it. That left seven questions, 46 to 52, and the
owner answered them on the same day as well. Two of those answers differ from the recommendation (47 and 52), and the
document follows them. The reviews kept finding open points in one area, the rules for opening a project, leaving it and
reconnecting to it. The owner therefore decided that this area is provisional: what it guarantees is fixed, and the slices
that build it settle how. Every slice that changes or settles a provisional rule brings that to the owner as an amendment.
Slices 21 and 22 begin with a spike in a real browser. A later review raised question 53, about a write limit that is set
above an hour. The owner answered it on the same day too, and took the recommendation.

All 53 points are answered. Each answer stands under its decision in [Decisions needed](#decisions-needed).

The answer to decision 6 types v1's values from the start, as the [typed values spec](2026-12-24-typed-values-design.md)
sets out. The owner has accepted the other 28 decisions of that spec as well, and has approved it as a whole. What depends
on it is in [one place](#what-comes-from-the-typed-values-spec), so that it can be revised.

## Goal

A typed, versioned, backend-neutral protocol between Studio and a remote
engine. A Python or C# engine can replace Enso by implementing the protocol
and being registered in configuration. Studio's browser code does not change,
with one exception: colouring Code by a new language's own grammar.

The goal is met when a second engine, written in another language, opens
from Studio's File menu and is edited on the shared canvas, and the
application code contains nothing specific to either engine.

## Terms

- **Engine**: a service that owns projects, plans edits and may run them.
- **Host**: what stands between a page and its engines. It owns sessions and checks every message. Its rules are in a
  **core** that needs no server. The core runs in the process that serves the Studio page, which today is Vite, and
  later in the page as well.
- **Channel**: a two-way line that carries whole messages in order. A WebSocket is one, and so is a message port.
- **Push**: a message that the engine sends without being asked. JSON-RPC calls it a notification.
- **v0**: today's unversioned `/api/studio` protocol, described in
  [protocol.md](../../protocol.md).
- **v1**: the protocol proposed here.
- **Session contract**: `SessionCore` and its rules, from the merged
  [session spec](2026-12-23-studio-session-design.md). "Session rule 2" is a rule of its
  [list](2026-12-23-studio-session-design.md#contract-rules), and "session slice 9" one of its slices.
- **State version**: a counter that rises whenever anything a client can read
  changes. It is separate from the graph revision.
- **Execution model design**: a separate document, not written yet. See
  [The execution model design](#the-execution-model-design).

## Current state

The session interface is done: every project reaches the canvas through a `StudioSession`, and shared code cannot tell
which backend it was given. A test reads the source of `src/features` and fails if it names one. What is left is below
the session, between Enso's adapter and its server, apart from [one gap in the shared
card](#a-gap-in-the-shared-card). Issue [#81](https://github.com/jdunkerley/analytics-studio/issues/81) lists what the
Enso backend lacks. This spec covers its protocol group, and
[#108](https://github.com/jdunkerley/analytics-studio/issues/108) in part.

| Problem                       | Where                                                                                                                                                                                                                                                         |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No schema or version          | `src/projects.ts` reads replies without validation. `transport.mjs` checks keys by hand.                                                                                                                                                                      |
| Source-shaped state           | `snapshot.steps` carries expression text, character ranges, receivers and results. An engine without text cannot fill it.                                                                                                                                     |
| Private fields on the wire    | Nodes leak `call`, `member`, `bindingOffset`, `receiverTypes` and `range`, and inputs leak `offset`. The graph leaks `imports`, `importSource` and `resultId`.                                                                                                |
| Undeclared command            | `setSource` is sent as a graph command but is not a `GraphCommand`.                                                                                                                                                                                           |
| Planning in the browser       | `previewGraphEdit` in `src/projects.ts`, with `src/enso-append.ts` and `src/enso-wires.ts`. The server imports those two, `src/enso-transport.ts` and `src/import-table.ts` from `src/`.                                                                      |
| Preview is weaker than commit | The browser's rename preview is `ready` for any name, even an empty one. The server's `plan` refuses an empty name. Only the rewrite in `editSource` refuses a duplicate. Session rule 2 asks only the reverse, that commit refuses whatever preview refuses. |
| Connections sent by name      | `values` names the producing step. This needs unique names and one output per step, and nothing says so.                                                                                                                                                      |
| Errors are bare status codes  | The client guesses a message. A malformed request looks like a lost connection.                                                                                                                                                                               |
| A conflict cannot be repaired | The reply carries only a revision, so the page has to reopen the project. The adapter publishes `lost` for it (#108).                                                                                                                                         |
| One engine                    | The provider list, label, path and messages are written into `src/projects.ts`. `src/studio-providers.ts` turns each entry into one of the File menu.                                                                                                         |
| Enso port name in shared code | `calls.ts` and `graph.tsx` in `src/features/workflow`, and `sdk/src/incomplete-calls.ts`, test for a port called `"self"`.                                                                                                                                    |
| Little is testable in CI      | CI covers transport and planning. The orchestration in `project.mjs` needs a real engine, and the test double in `src/test/enso-double.ts` copies it by hand and can drift from it.                                                                           |

What works stays: revision-guarded edits, session tokens chosen by the client,
recovery of saved source, verified rollback, and strict loopback and origin checks.

## Scope

1. A machine-readable schema and written semantics that an engine can be built
   from, with version, engine identity and feature negotiation.
2. JSON-RPC 2.0 messages over a WebSocket, written against a small channel interface.
3. Pushed state changes, and a client that recovers from a dropped connection.
4. A graph-first document, with source text as an optional part.
5. Preview answered by the engine.
6. A structured error.
7. One remote client in the SDK that implements `SessionCore`, and engines
   registered by configuration.
8. A conformance suite, a reference engine in CI, and a small Python engine.
9. Engines that run as their own process behind the host.
10. An asynchronous commit with pushed node results, on the reference engine.
11. Enso moved to v1, v0 removed, and Enso then committing edits whose evaluation fails.
12. Bike and Structured moved to v1, inside the page.

## Non-goals

- Building typed values or a widget registry. The [typed values spec](2026-12-24-typed-values-design.md) does that first.
- Writing the [execution model design](#the-execution-model-design), or building it beyond slice 17. Enso gains no
  asynchronous commit and no progress here, and can cancel only a read.
- Wires into part of an argument, and browsing the engine's files. Both are
  [follow-up epics](2026-12-24-typed-values-design.md#follow-up-work) of their own.
- Requests for visualisation data.
- Listing, opening or saving projects.
- New Enso commands. It still lacks delete, insert, bypass and move (#81).
- Moving the read-only sample to v1. It stays in process.
- Remote or multi-user engines. Everything stays on loopback.

[Room for later work](#room-for-later-work) shows how each fits.

## Approaches

### A. Versioned requests over HTTP, beneath the session contract (not taken)

The first version of this document recommended this. It kept v0's shape of JSON over `POST` and whole-state replies, with
a schema, a hello exchange and planning in the engine.

- It reused the session rules that v0 has already proven. Any web framework could serve it, and `curl` could try it.
- A long evaluation held a request open, and metadata changes were polled every five seconds.
- Push would have been added later as a second mechanism, once the execution model needed it.

### B. JSON-RPC over a WebSocket (chosen by the owner)

One ordered, two-way channel, like a language server or a notebook kernel. The owner chose it on 30 December 2026,
because it is the long-term solution and push is needed.

- Push, progress and cancel come naturally, and there is one mechanism and not two.
- The meaning of the messages does not depend on it. What v0 proved about sessions, edits and conflicts stays.

Its costs, and where this document deals with them:

| Cost                                                                                | Dealt with in                                                                                 |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| The client must handle a dropped connection, and learn what it missed.              | [When a connection drops](#when-a-connection-drops), once in the host and once in the client  |
| Replies have to be matched to requests.                                             | JSON-RPC does it, with the request's `id`                                                     |
| A browser cannot set headers on a WebSocket. The session token needs another route. | [Hello](#hello), the first message                                                            |
| A WebSocket has no preflight. Any website can attempt a connection to a local port. | Checks on the [upgrade](#security-and-trust)                                                  |
| A half-dead connection can go unnoticed.                                            | [Pings](#keeping-a-connection-alive)                                                          |
| An engine needs a WebSocket library, and has to answer pings while it runs.         | [Engine rule 17](#engine-rules). The Python engine is no longer standard library only.        |
| The first build pushes before the execution model is designed.                      | The first build pushes only [two things](#notifications), and the design comes before slice 1 |

### C. Add types and a version to v0 in place

- Rejected. It freezes the source-shaped state, the browser planner and the
  bare errors. Those are what stop a second engine.

Adopting an existing standard was considered under B. Language servers describe
text positions and notebook kernels describe cells. Neither describes a typed
graph with ports, revisions and edit previews, so the interesting part would
still be private extensions.

## Architecture

```text
 Shared canvas ── StudioSession ── SessionCore ── read-only sample
                                       │
                             remoteSession (SDK)
                                       │ v1 over a channel
                 ┌─────────────────────┴─────────────────────┐
                 │ WebSocket, same origin                    │ within the page
 ┌───────────────┴───────────────┐           ┌───────────────┴───────────────┐
 │ Host core, in the server:     │           │ The same host core, in the    │
 │ sessions, checks, one write   │           │ page                          │
 │ at a time, reconnection       │           │                               │
 └──────┬─────────────────┬──────┘           └───────────────┬───────────────┘
 mounted│                 │ WebSocket, loopback, token       │ message ports, slice 19
   Enso engine    Python, C#, reference             Bike, Structured
```

For each session the host holds one connection to the page and one to the engine.

| Unit              | Location (names can change in review) | Responsibility                                                                                                                            |
| ----------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Protocol          | `sdk/src/protocol/`, `sdk/protocol/`  | Message schemas, TypeScript types, conversion to SDK types, published JSON Schema and examples.                                           |
| Channel           | `sdk/src/channel.ts`                  | The [interface](#the-channel), and an in-memory pair.                                                                                     |
| Remote session    | `sdk/src/remote-session.ts`           | `SessionCore` over v1. No DOM. The app injects a function that opens a channel, timers and the consent prompt.                            |
| Host core         | `sdk/src/engine-host/`                | Sessions, slots, validation, one write at a time, limits, relaying and reconnection. Uses channels and injected timers, and nothing else. |
| Server's part     | `server/engine/`                      | The WebSocket endpoint and its checks, pings, and connections to separate engines.                                                        |
| Serving a session | `sdk/src/serve-session.ts`            | Presents a `SessionCore` as a v1 engine on a channel. Used by the reference engine, and by Bike and Structured from slice 19.             |
| Enso engine       | `server/enso/`                        | All Enso planning, translation and execution. Private state never leaves it.                                                              |
| Reference engine  | `src/test/reference-engine/`          | Serves existing in-process sessions over v1, for tests only.                                                                              |
| Python engine     | `examples/python-engine/`             | A small second engine. Reads CSV tables and really computes its results. Needs a WebSocket library and a schema validator.                |
| Registration      | `vite.config.ts`                      | Reads engine configuration. Gives addresses to the host and labels to the page.                                                           |
| Conformance suite | `sdk/src/engine-conformance.ts`       | Protocol rules for any engine. Calls the existing session contract suite.                                                                 |

### The channel

_Provisional in the reasons for closing. See [What is provisional](#what-is-provisional)._

`remoteSession` and the host's core are written against this from their first slice, and against nothing else:

```ts
interface Channel {
	/** One whole message: JSON-RPC text, or bytes where a feature declares them. Always
	 * accepted, and sent in order. */
	send(message: string | Uint8Array): void;
	/** True from a `send` until everything sent has left this side. */
	readonly busy: boolean;
	/** There is one receiver. Messages arrive whole and in order. */
	receive(receiver: {
		message(message: string | Uint8Array): void;
		/** `busy` was true and is false now. */
		ready(): void;
		/** Called once. `ended`: the other side left on purpose. `dropped`: anything else. */
		closed(how: "ended" | "dropped"): void;
	}): void;
	/** `ended`: this side has finished. `abandoned`: it gives up on this line, and means to
	 * come back on another. The other side hears `ended` for the first, and `dropped` for the second. */
	close(how: "ended" | "abandoned"): void;
}
```

- A WebSocket, a message port to a worker and a pair in memory can all provide it. It has no address, header, close
  code or ping, so no rule in the core can depend on one.
- **Messages are text on every channel**, although a message port could carry objects. One form means one parser, one size
  limit and one set of tests. What that costs Bike is measured early, in [slice 4](#4-the-v1-host), before anything is
  built on the channel. If text costs too much, a message port carries objects after all, and this section changes then.
- **Giving up on a channel is not leaving.** A client whose connection has gone silent, or carries something unreadable,
  closes it with `abandoned`. The host hears `dropped` and keeps the session. If it could only close, the host would take it
  for a page that had left, and end the session.
- **An amendment may change the reasons for closing.** The reasons are `ended`, `abandoned` and `dropped`. What each maps
  to on the other side, and in each adapter below, is [provisional](#what-is-provisional) with them. The rest is fixed:
  `send`, `receive`, whole messages in order, `busy` and `ready`, and that a side hears nothing more after its own
  `close`. One thing besides can still change, and not through that area: the form of a message on a message port, text
  or an object, which [slice 4](#4-the-v1-host) decides by measurement, as the owner's answer to question 33 allows.
- **`busy` tells the sender that the line is slow.** `send` always accepts a message, so without this the host could not know
  that a state is still waiting in a queue, and could not [replace it](#notifications). It is yes or no and not a number of
  bytes, because only a socket can count. The table below says what each adapter means by "left".
- **After `close`, this side hears nothing more**: no message, no `ready` and no `closed`. It does not wait for the
  other side, which may no longer answer. What it sent before can still arrive there. A browser says so of its
  WebSocket: `close()` does not discard messages that were sent earlier. The host therefore needs a rule for a message
  that [comes too late](#one-channel-owns-a-session). A side that wants an answer waits for it before it closes.
- A message port does not report every way in which its other end can die. `alive`, one of the
  [notifications](#notifications), covers that. A port also has no reason for closing. Its adapter sends one first, as a small
  object. Messages of the protocol are text or bytes, so the two cannot be confused.
- The host's core has no server dependency, because its session rules must also run in the page. A test imports it with
  no Node module available.

| Adapter                            | A message has left when                                                                                                                                        | `close`                                                   |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| WebSocket in the server, with `ws` | The package has handed all of it to the operating system, and `bufferedAmount` is 0. Its callback for each `send` says when to look.                           | `ended` is code 1000. The host never abandons.            |
| WebSocket in a page                | `bufferedAmount` is 0. No event says so, so the adapter looks again on a timer while it is not. A page sends only requests, and none of them is ever replaced. | `ended` is code 1000, and `abandoned` is 4001.            |
| Message port                       | The adapter at the other end has taken it, and has answered with a small object that says so. A port itself has nothing like `bufferedAmount`.                 | A small object with the reason, and then the port closes. |
| Pair in memory                     | The other end has taken it. A test can make that end stop taking, and then take one message at a time.                                                         | Direct.                                                   |

What the operating system holds for a socket has left, as far as this goes. Its buffers are limited, and nothing in them can
be taken back.

**On a WebSocket, "left" does not mean that the page's code has seen it.** A browser may go on reading a socket while the
page's JavaScript is stalled. It [queues each message](https://websockets.spec.whatwg.org/) that it has received until the
code runs again. The standard neither limits that queue nor asks a browser to go on reading. One that stops lets the socket
fill, and the host then sees `busy` and replaces states. One that goes on tells neither side how many wait. Over a socket
`busy` therefore limits what the host holds, and v1 promises no limit for what the browser queues. Over a message port or a
pair in memory the other end confirms each message, so there it limits both.

### Data flow

**Open.** The File entry opens a channel, which for a remote engine is one WebSocket to Studio's own address. Its
first message is `hello`, with the session token. The host connects to the engine and passes it on. The client picks a
version both sides speak. It sends `open` with the features it understands. The host claims a session slot and
forwards. The reply holds the whole state. If saved user code would run, the reply is `consent`, the user is asked,
and the client sends `open` again.

**Edit.**

1. A control builds a `GraphEdit` against the revision it was opened on and calls
   `preview`. The client converts it to wire form and the host forwards it. The
   engine plans it and answers without running anything.
2. The control calls `commit`. The client asks for consent if this session needs
   it, publishes `pending` before `commit` returns its promise, and sends
   the edit once. Undo and redo do the same with `pending.kind` set to `history`.
3. The host marks the session as writing. The engine plans again, evaluates and
   replies with a result and the new state. The host keeps a copy of that state.
4. The client validates the reply, converts it to SDK types and publishes graph,
   source, results and history together. `pending` clears.

If the page's connection drops meanwhile, the client reconnects and asks for the
[outcome](#when-a-connection-drops). If it cannot, or an error does not say that the session is unaffected, the client
cannot know whether the edit was saved. It then answers `unknown` and the connection is `lost`.

**Conflict.** If the revision has moved on, the reply is `conflict` with the
current state. The client publishes it. The control keeps the user's text and
explains that the workflow changed. Nothing is resent automatically.

**Change without an edit.** When something else that a client can read changes, such as argument metadata after Enso's
suggestions refresh, the engine pushes the whole state. The host relays it and the client publishes it like any other.
Nothing polls.

## Schema

### Options

| Option                                                  | For                                                                                                                          | Against                                                                                                              |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **Zod in the SDK, JSON Schema generated and committed** | One source for types, runtime checks and the neutral form. Smallest browser cost measured.                                   | First runtime dependency in the SDK. The neutral file is an output, and Zod and JSON Schema validators can disagree. |
| TypeBox in the SDK                                      | The definition **is** JSON Schema, so there is no conversion to disagree with. Types are inferred.                           | Also a runtime dependency. About 19 KB more in the browser in the probe below.                                       |
| JSON Schema by hand, TypeScript generated               | The neutral file is the source. Compiled validators need no library.                                                         | Two generators, generated code to review, and awkward types for unions.                                              |
| TypeScript interfaces, JSON Schema generated            | Keeps the present interfaces. `ts-json-schema-generator` 3.0 brings its own TypeScript 7.1, so our 7.0.2 pin is no obstacle. | Needs a separate validator, and rules a type cannot express must live in comments.                                   |
| Protocol Buffers or similar                             | Strong code generation in Python and C#.                                                                                     | Needs tooling in the browser and is hard to inspect. Previews are small, so size is no reason.                       |

A probe with one union, one array and nested objects, bundled and compressed
with gzip, measured `zod/mini` 4.6.7 at 7 KB, full Zod at 27 KB, and TypeBox
1.4.12 at 26 KB with narrow imports. Slice 2 records the real figure.

The owner chose Zod, with its `mini` build, and added that the Python engine validates against the published schema.
OpenAPI describes HTTP and no longer applies. OpenRPC is its counterpart for JSON-RPC. A description in that form could be
generated from the same definitions later, and is not part of this work.

**Zod and JSON Schema disagreeing.** Examples alone cannot rule this out. Two
measures limit it. The definitions may use only a listed set of Zod features that
convert exactly: no custom check functions, defaults, coercion or transforms. Regular
expressions convert, so they are allowed. A test then
makes thousands of small mutations of the examples and requires Zod and Ajv to
agree on every one.

### What is published

- `sdk/protocol/hello.schema.json`: the hello exchange, outside any version and
  open in both directions. It holds the request, `Hello` and, for the v1 entry, `HelloV1`.
- `sdk/protocol/v1/request.schema.json`, `reply.schema.json` and `notification.schema.json`: JSON Schema
  2020-12 with a named, described definition for each message and shared type.
- `sdk/protocol/v1/examples/`: a valid request and reply for each method and
  outcome, one of each notification, and invalid ones with the expected error code.
- `docs/engine-protocol.md`: the author guide. It holds the behaviour that a
  schema cannot express, starting from [Meaning](#meaning) and
  [Rules](#rules) below. It must stand alone: no rule may depend on reading
  SDK source. It is part of slice 2 and not an afterthought.

A request or a notification names its method, so its definition covers the whole JSON-RPC message, with `jsonrpc`,
`method` and `params`. A reply does not name its method. Its `result` is checked against the definition for the method
that was asked, and one definition covers every error.

`pnpm protocol:generate` writes the schemas, and a test fails if they are stale.
CI also checks the examples with a validator outside JavaScript, Python's
`jsonschema`. The Python engine then uses the published files in earnest: it validates each request it receives and, in
its tests, each message it sends. In slice 2 the schema is run once through a C# type
generator, and the result is recorded, including anything that has to change.

### Closed requests, open replies and notifications

A shared type such as `PortRef` travels both ways, so one definition cannot be
strict for requests and tolerant for replies. Each shared type is therefore
declared once in code and generated for each file, with its own copy in each.

- In `request.schema.json` every object is closed, at every depth.
- In `reply.schema.json` and `notification.schema.json` every object is open, at every depth. Both travel from the
  engine to the client.
- The client removes unknown fields while validating a reply or a notification. A command that
  arrived inside a `TargetChoice` can therefore be sent back safely.

**Unions that may grow.** A plain string value that may grow, such as `widget`, is
typed as a string, and the known values are in its description. A tagged object that
may grow, such as `preview`, has an extra branch whose tag must match

```text
^(?!(?:table|scalar)(?![\s\S]))[a-z][A-Za-z0-9-]*(?![\s\S])
```

with the known tags in the middle. This is an ordinary JSON Schema `pattern`, so it
needs no custom check. A known tag with a bad payload is still an error. Without that
the extra branch would hide mistakes. `(?![\s\S])` means the end of the text. `$` is not
used, because in Python it also matches before a final newline, and the validators would
then disagree. Slice 2 tests that Zod, Ajv and Python agree, including on that case, and
records what the C# generator does with the pattern.

### Wire types and SDK types

Wire types are separate from `graph.ts` and `discovery.ts`, so the SDK can change
without breaking engines. Type-level tests stop them drifting apart:

- **Replies**: the wire type, after conversion, is assignable to the SDK type.
- **Requests**: the SDK type, after conversion, is assignable to the wire type, so
  Studio cannot build a request that the protocol does not allow.

Conversion happens in one module, `sdk/src/protocol/convert.ts`, delivered in slice 2
because the type tests need it. The SDK is typed before slice 2 and refers to connections by port, as the wire does.
Argument values, commands and bindings therefore need no translation. What is left is graph capabilities, source
steps, and replacing unknown members of growing unions with their stated fallback, so that none reaches the SDK or the UI.

## Transport

v1 is [JSON-RPC 2.0](https://www.jsonrpc.org/specification) in text messages. Between processes it travels over a
WebSocket ([RFC 6455](https://www.rfc-editor.org/rfc/rfc6455)), and within the page over another
[channel](#the-channel). One WebSocket message holds one JSON-RPC message.

### Addresses

- The page opens `ws://127.0.0.1:<port>/api/engines/<id>`, on the port that served it. `id` names the engine and matches
  `[a-z][a-z0-9-]{0,31}`.
- The host opens the address in the engine's [registration](#registering-engines).
- **A connection carries at most one session.** A message is matched to its session by the connection it arrives on, and
  no message after the first repeats the token. A page with two remote projects open has two connections.
- No subprotocol is requested. **No compression is accepted**, because both ends are on one machine. A browser offers
  `permessage-deflate` in every handshake, and a page cannot turn that off. The host leaves it out of its answer, and the
  connection then goes on without it. Towards an engine the host does not offer it.

### Messages in JSON-RPC

```json
{ "jsonrpc": "2.0", "id": 7, "method": "v1/undo", "params": { "graphId": "g1", "baseRevision": 4 } }
{ "jsonrpc": "2.0", "id": 7, "result": { "result": { "status": "unchanged" } } }
{ "jsonrpc": "2.0", "id": 8, "error": { "code": 4, "message": "Another project is open on this engine.", "data": { "code": "busy", "retryable": true, "session": "none" } } }
{ "jsonrpc": "2.0", "method": "v1/state", "params": { "state": { "version": 12 } } }
```

The last line is shortened. A pushed state is always whole.

v1 uses a part of JSON-RPC 2.0:

- `params` is always an object. It may be left out where a method takes none.
- An `id` is an integer from 1 to 2147483647 that rises through the whole session, across reconnections. It is never null, a
  fraction or reused. The host uses its own IDs towards an engine and answers the page with the page's.
- **Every language carries that range exactly.** JSON-RPC allows any number, and strings too. Python would accept 2^53 + 1,
  and JavaScript would read it as 2^53, which is another request. The limit is the largest signed 32-bit integer, so that
  the usual integer type of C# is enough too. No session gets near two thousand million requests.
- **An `id` that cannot be used is not repeated in the answer.** That is one which is null, a string, a fraction or out of
  range, and one that is not higher than the last on that connection. The host does nothing with such a request. It answers
  `bad_request` with -32600 and a **null** `id`. **This is v1's own convention.** JSON-RPC asks for a null `id` only when the
  request's own cannot be determined. Here the host can often read it, and leaves it out on purpose: an error that carried a
  repeated `id` could be taken for the reply to the first request with it. That first request still gets its own reply.
- **Replies can arrive in any order.** Only the `id` says which request a reply belongs to.
- **Requests go one way**, from the page to the host and from the host to the engine. An engine sends replies and
  notifications. A page and a host send no notification to an engine, so an engine may ignore any that arrives.
- A notification has no `id` and is never answered, not even with an error.
- **No batches.** JSON-RPC lets a client send an array of requests. No client of v1 does, and an array is answered with
  one error, as an invalid request. This is narrower than the specification, and the guide says so, because a
  general JSON-RPC library may accept one.
- Methods of version 1 start with `v1/`. `hello` has no prefix, because it is how a version is found. Names that start
  with `rpc.` are reserved by JSON-RPC and never used. **This document leaves the prefix out** outside examples.

**An outcome is not an error.** A `result` means that the request was carried out and answered, and that includes
`rejected`, `conflict`, `unavailable`, `unchanged` and `consent`. An `error` means that the request itself could not be
carried out: it was malformed, no session was open, or the engine failed. A user's mistake is therefore never a
JSON-RPC error. See [Errors](#errors).

### Methods

| Method         | Request                                            | Success reply           | Answered by | Notes                                                                                                                                                        |
| -------------- | -------------------------------------------------- | ----------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `hello`        | `{ client, session, projectKey }`                  | `Hello`                 | engine      | The first message. Starts nothing and claims nothing. Outside versioning.                                                                                    |
| `open`         | `{ accepts, project?, runSaved? }`                 | `Opened`                | engine      | Claims a session.                                                                                                                                            |
| `state`        | `{ version? }`                                     | `{ state? }`            | engine      | Omits `state` if `version` is current. Does not extend the idle time.                                                                                        |
| `discover`     | `{ graphId, revision, context, search? }`          | `WireDiscovery`         | engine      | `search` needs the feature `search`.                                                                                                                         |
| `preview`      | `{ graphId, baseRevision, commands }`              | `EditPreview`           | engine      | Plans and never evaluates.                                                                                                                                   |
| `commit`       | `{ graphId, baseRevision, commands }`              | `EditReply`             | engine      | Waits for evaluation.                                                                                                                                        |
| `source`       | `{ graphId, baseRevision, text, confirmRenames? }` | `SourceReply`           | engine      | Replaces the whole text, and v0's `setSource` command.                                                                                                       |
| `undo`, `redo` | `{ graphId, baseRevision }`                        | `EditReply`             | engine      |                                                                                                                                                              |
| `saved-source` | `{ project? }`                                     | `{ text? }`             | engine      | Feature `saved-source`, from `hello` alone. Needs no session. Never runs anything.                                                                           |
| `close`        | none                                               | `{}`                    | engine      | Repeatable. The page [waits for the reply](#client-behaviour) before it closes its channel.                                                                  |
| `resume`       | none                                               | `{}`                    | host only   | Makes this connection the [only one](#one-channel-owns-a-session) of a session that is open. Never opens one.                                                |
| `outcome`      | `{ request, channel }`                             | The reply the write had | host only   | For a write whose reply was lost. `request` is its `id`, and `channel` [names the channel](#one-channel-owns-a-session) it was sent on. Waits while it runs. |

`state` replaces v0's `read` and `status`, and nothing polls it. The client asks it once after a `resume`, and after the
`outcome` if it needs one. The conformance suite uses it to read what an engine holds. An engine never receives `resume` or
`outcome`. The other names carry over from v0.

### Notifications

The first build pushes two things. Both come from the engine, and the host relays them.

| Notification | `params`                            | Sent                                                                                                                                                                                                                                                                                                          |
| ------------ | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `state`      | `{ state }`, a whole `ProjectState` | Whenever anything a client can read has changed, unless the reply to a request carries that change.                                                                                                                                                                                                           |
| `gone`       | `{ reason, message }`               | The session has ended and nobody asked for it. The host sends it when the engine's connection drops. An engine sends it first if it ends the session itself. The host also sends it to a page that has [lost its session to another](#one-channel-owns-a-session). It is the last message about that session. |
| `alive`      | none                                | By the host to the page only, every five seconds. See [Keeping a connection alive](#keeping-a-connection-alive). It says nothing about the project.                                                                                                                                                           |

`reason` is `stopped`, `taken`, `idle` or `failed`, and may grow. An unknown one is treated as `failed`. The client shows
`message` and acts on none of them differently. Some uses of `gone` are fixed and others are
[provisional](#what-is-provisional).

- **A commit still waits for its evaluation and is answered once.** Its reply carries the new state, and no `state`
  notification repeats it. Until the execution model is built, a pushed state never shows an edit that has not been
  answered.
- **States are numbered**, and each is whole. A client applies one only if its `version` is higher than the one it
  holds. A gap in the numbers therefore means nothing, and a late or repeated state does no harm.
- **Only the newest state waits in the host.** It sends a pushed state at once if the page's [channel](#the-channel) is not
  `busy`. Otherwise it keeps the state, a newer one replaces it, and the one that is left goes when the channel is `ready`.
  So the host holds at most one pushed state that is on its way and one that waits, however slow the channel is. Its memory
  stays bounded, and nothing is lost, because each state is whole.
- **A browser can still queue states for a page whose code is stalled**, because a [WebSocket](#the-channel) does not tell
  the host. When the code runs again, the page takes them in order and ends with the newest. In the first build few can
  gather, because a state is pushed only when something changes without an edit. To limit them as well, the page would have
  to confirm each one. The first build does not. Whether pushed results need it is a subject of the first part of the
  [execution model design](#the-execution-model-design).
- **Replies and `gone` do not wait.** There is one for each request, or one at the end. When the host sends a reply that
  carries a state, it throws away a waiting one that is not newer, and `gone` throws away any. An `alive` is left out while
  the channel is `busy`, so that these do not pile up either.
- An invalid `state` puts the project in doubt, exactly as in a reply. The host ends the session and sends `gone`.
- A client ignores a notification that it does not know. An engine still sends a new one only under an
  [agreed feature](#compatibility-rules).

Each state repeats every table. That is acceptable for one state per change and would not be for progress. What an
asynchronous commit pushes is therefore for the [execution model design](#the-execution-model-design).

### Sizes

- `limits.requestBytes` in `hello` counts the whole message in UTF-8. The host applies the smaller of that and its own
  1 MiB. Enso keeps 64 KiB. A larger request is answered with `too_large`, and the session stays open. The client
  checks first, so a user normally meets the limit before anything is sent.
- **A socket has a second, higher limit**: 8 MiB from the page, and 64 MiB from an engine or to the page. RFC 6455 has
  no error reply for a message beyond a receiver's limit. The receiver closes the connection, normally with code 1009.
  This is a guard and not a rule that anyone should meet.
- An engine's author must allow messages of `requestBytes` in the WebSocket library, which can have a smaller limit of
  its own. The guide says so.
- **Bytes.** The base protocol has text messages only. A feature may add a binary message: one line of JSON that holds the
  request, a line feed, and the bytes. It has an `id` and is answered like any other request. The feature states its
  size, and the socket's limit is raised for it. `files/add` in the
  [typed values spec](2026-12-24-typed-values-design.md#what-this-requires-of-v1) is the first. A binary message without
  such a feature is a `bad_request`.
- **A binary message stays whole and small.** If much larger files are wanted one day, they need a new feature that sends
  a file in parts, and not a larger single message.

### What is provisional

The rules for **opening a project, leaving it and reconnecting to it** are provisional. The owner decided this on 30 December
2026. These rules rest on the standards and on reasoning, and nothing in them has been tried in a real browser. What they
guarantee to the user is fixed. How they do it is written here as a starting point.

**Which parts:**

| Where                                                                                                             | What is provisional                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [The channel](#the-channel)                                                                                       | The reasons that a channel can give for closing, `ended`, `abandoned` and `dropped`, and what each maps to on the other side and in each adapter. The rest of the channel is not. |
| [Keeping a connection alive](#keeping-a-connection-alive)                                                         | What concerns the page: `alive`, how silence is noticed, and counting in ticks. The pings to an engine are not (31).                                                              |
| [A limit by the clock](#a-limit-by-the-clock)                                                                     | All of it.                                                                                                                                                                        |
| [When a connection drops](#when-a-connection-drops) and [One channel owns a session](#one-channel-owns-a-session) | All of both, with what they say about leaving and closing.                                                                                                                        |
| [Close codes](#close-codes)                                                                                       | What a channel reports for each code, and so which code stands for which reason.                                                                                                  |
| [Host rules](#host-rules)                                                                                         | Rules 2, 9 and 11. Of rule 1, that a session whose page has dropped keeps its slot. Of rules 7 and 8, how the time is measured. Of rule 12, `alive`.                              |
| [Engine rules](#engine-rules)                                                                                     | Rule 8. Of rule 11, one session at a time for each project. Of rule 13, what the answer to a `close` means. Of rule 16, what happens after the session has ended.                 |
| [Client behaviour](#client-behaviour)                                                                             | Rules 7 and 10. Of rule 4, how the client learns the outcome of a write.                                                                                                          |
| [Waiting for an earlier session](#waiting-for-an-earlier-session)                                                 | All of it.                                                                                                                                                                        |
| [The project key across a reload](#the-project-key-across-a-reload)                                               | All of it.                                                                                                                                                                        |

Where another part repeats one of these rules, such as [The proxy](#the-proxy), [Failure handling](#failure-handling) or a
slice, it is provisional there too. So is how every other deadline is counted across a sleep or a changed clock: the 10
seconds for a read, for a `close` and for connecting to an engine, the 5 seconds for `hello`, and the 2 minutes for an
upload. Their figures, like every figure in this area, change only with the owner.

**What is fixed** is every answer of the owner, and these guarantees, which restate them. The numbers are those of the
[questions](#decisions-needed):

- An edit that was running when the page's connection dropped goes on. The page learns how it ended, or is told truthfully
  that it cannot know, which is `unknown`. It is never told that nothing was saved when something was (28, and the
  [session contract](2026-12-23-studio-session-design.md#contract-rules)).
- A dropped connection between the host and the engine ends the session (30).
- Unsaved text stays on screen when a session is lost, and through every reopen, until the user dismisses it (29, 30, 46).
- A laptop that sleeps and a tab in the background do not by themselves lose a session (29, 47). If the connection has
  survived, the session still works afterwards, unless a limit that applies to it has passed: the one for an unused session,
  or the one for an `open` or a write. If the connection really dropped, the times for reconnecting apply. A sleep does not
  use them up until the [limit by the clock](#a-limit-by-the-clock) has passed. A tab in the background can miss them,
  because its timer is slow.
- For a page that is away, **what is bounded is how long the host waits before it may start to end the session**: 30 seconds
  in ticks, or the limit by the clock, which starts at an hour, whichever is reached first. Neither is a promise by the
  clock. The host acts on either only with the next tick of its timer, a machine that sleeps has no ticks, and a timer can
  be late. Until that tick this wait has not ended the session, so a `resume` that arrives is treated as at any other time.
  It can still be refused for another reason, as when the engine's connection has ended or another page has taken the
  session. **When the slot is free again is not bounded.** That waits for that tick, and then for the engine's cleanup,
  which has no deadline (29, 47).
- Leaving a project lets the next one on the same engine open, after a wait that is bounded in the same way, in ticks and by
  the clock. If the engine has not finished by then, the next one can say `busy` (51).
- An engine has one session at a time for each project (51).
- After a lost connection, **Reopen** says why it waits and for roughly how long, and tries again by itself (51).
- A reload keeps this tab's edits for as long as the engine keeps them, and the user is asked before saved code runs again. A
  duplicated tab does not take them. While the old session ends, the project waits after a reload and tries again by itself.
  There is another way to start afresh. Studio does not promise more than the engine keeps (52).
  - **This holds where the browser gives the page storage for the tab.** The page can write to the session storage and read
    it, and nothing has cleared it since.
  - **Elsewhere a reload behaves as on `main`**: the page has a new key, and the project opens as it first was. Studio says so
    to the user, and not silently. If there is a case that the page cannot notice, such as storage that was cleared in
    between, slice 22 brings it to the owner.
- Only the newest whole state waits in the host (36, 50).

**What is not fixed** is the mechanisms, the exact figures and the order of the messages that deliver this. That includes the
figures that an answer names, such as the 15 and 30 seconds of question 29. The work starts with them, and none of them
changes without the owner.

**How it is settled.** **Every slice that changes or settles a provisional rule brings that to the owner, as an amendment to
this spec.** An open point below is such a rule. What a slice settles is final only once the owner has approved its amendment,
and the rest stays provisional. The slices known today are 4, 5, 7, 8, 13, 14, 19, 20, 21 and 22. They are examples, and not
the full list:

- [Slice 21](#21-reconnection) has most of the rules for a connection that drops and for leaving, and
  [slice 22](#22-the-project-key-across-a-reload) those for a reload. Each begins with a spike in a real browser, which the
  answer to question 49 already asks of slice 21. What the spike and the build show goes into the amendment.
- [Slice 5](#5-reference-engine-and-protocol-conformance) settles two `open`s that overlap,
  [slice 14](#14-switch-studio-to-v1) builds all of [the wait for an earlier session](#waiting-for-an-earlier-session), and
  [slice 20](#20-the-websocket-endpoint) builds the close codes.
- Slices [4](#4-the-v1-host), [7](#7-the-v1-client-and-session-conformance) and
  [8](#8-separate-process-registration-proxy-and-conformance-command) build other parts of the area.

**No slice merges on top of a settlement that is not approved yet.** The owner decided this on 30 December 2026. A slice
that builds on a rule which another slice changed or settled does not merge until the owner has approved that slice's
amendment. Slice 7, for example, builds on slice 21, so it does not merge before the amendment of slice 21 is approved.
Where the [order](#order) lets two such slices run side by side, one may be **built** beside the other, but it merges only
after that approval.

A slice follows what is written here when it starts. The [freeze of v1](#freezing-v1) waits until nothing is provisional any
more.

**Three points are open.** The reviews found them. They are not designed here, and each is a criterion of the slices that
settle it:

- **A `close` that arrives during an `open`** ([host rule 2](#host-rules), [engine rule 8](#engine-rules)): when the cleanup
  counts as confirmed, what an engine does with the `open` it was still working on, what the page is told about the cancelled
  `open` while its channel is still up, and what becomes of an `opened` that comes late. Slices 4, 5, 8 and 21.
- **Two `open`s of one project at once** ([engine rule 11](#engine-rules)): when the one session at a time begins, and what
  releases it. Slice 5.
- **A duplicated tab** ([the project key across a reload](#the-project-key-across-a-reload)): how a page can tell that it is
  the duplicate and not the first tab after a reload. Slice 22.

**What is not provisional** is everything else in this document, and all of the
[typed values spec](2026-12-24-typed-values-design.md) but two rows of its
[table of the new methods](2026-12-24-typed-values-design.md#what-this-requires-of-v1), which rest on rules of this area:

- **What `resolve` and `files/add` do when the page's connection drops.** Both say what follows once the client has
  resumed. That an upload is never `unknown` is fixed. Resuming, and how the client learns what became of an upload with
  `outcome`, are provisional.
- **How their two deadlines are counted.** The figures, 10 seconds and 2 minutes, change only with the owner. That an
  upload whose deadline has passed is `rejected` with the session open is fixed. What counts towards them across a sleep
  or a changed clock follows [A limit by the clock](#a-limit-by-the-clock), and is provisional with it.

What is not provisional includes [unsaved text](#unsaved-text-when-a-session-is-lost) and the messages of v1. Of these,
only the following belong to the provisional area:

- the methods `resume` and `outcome`
- the notification `alive`
- the notification `gone`, in some of its uses:
  - **Fixed:** it reports an engine's end (30). It comes with `taken` when a second Studio takes the engine, as
    [engine rule 15](#engine-rules) requires (17). It ends a session that was unused for too long, or that had an invalid
    pushed state ([host rules 6 and 7](#host-rules)).
  - **Provisional:** its use when ownership moves from one page to another, which is the `taken` that a
    [`resume`](#one-channel-owns-a-session) causes. Also what a page is told about a session that the host gave up after the
    wait. As written that is not a `gone`, because no page is connected then. A later `resume` gets `session_closed`.
- the errors `not_received` and `outcome_unknown`

`hello`, `open`, `close`, `busy`, `session_closed` and `engine_timeout` are used there too, but belong to the base. Their form
is not in question, only when they are sent in the cases above. The rest of the schema is not affected.

### Keeping a connection alive

_Provisional in what concerns the page. See [What is provisional](#what-is-provisional)._

A process that dies closes its connections, and the other side learns at once. Pings find what is left: a process that
hangs, and a connection that is gone without a word.

- **The host pings**, on every WebSocket it holds, to pages and to engines. It sends an RFC 6455 ping frame every five
  seconds. Two in a row without an answer mean that the connection has dropped. The host counts pings and not time, so a
  machine that slept is not mistaken for a dead one.
- RFC 6455 requires an endpoint to answer a ping, and WebSocket libraries and browsers do it by themselves. **An engine
  must keep doing so while it evaluates.** One that computes on the thread that serves its connection would look dead
  during every long run. See [engine rule 17](#engine-rules). The author guide says this in a prominent place, with the
  pattern for Python.
- **A page can neither send nor see ping frames.** The browser's WebSocket API does not expose them. The host therefore
  sends the page an `alive` notification as often. The page checks every five seconds whether anything has come. After
  three checks in a row with nothing, 15 seconds, it abandons its connection and makes another.
- **A laptop that slept for a while is not mistaken for a lost connection.** Host and page count the ticks of a running
  timer, here and for the times [below](#when-a-connection-drops) and the time that a [close](#client-behaviour) may take.
  The host counts its limits on an unused session and on a write in the [same way](#host-rules).
  The clock jumps during sleep, and the ticks do not. "30 seconds" therefore means 30 ticks of one second, which can take
  longer by the clock. How much longer has a [limit](#a-limit-by-the-clock), which takes effect with the next tick.
- **A tab in the background** has slower timers, in some browsers one tick a minute. That cannot make a live connection look
  dead, because messages keep arriving between two ticks. It can delay every attempt to reconnect after the first, so that
  the session has ended by the time one succeeds. The page then says so, and
  [keeps the unsaved text](#unsaved-text-when-a-session-is-lost).
- Neither replaces the limits on a request. A ping says that the engine's process answers, and not that a run makes
  progress. [Host rule 8](#host-rules) still ends a write after 15 minutes.

#### A limit by the clock

_Provisional. See [What is provisional](#what-is-provisional)._

Six waits are counted in ticks. Each also ends when its limit has passed by the clock, whichever comes first, and it ends in
the same way as after its last tick. The limit is a setting, and starts at **one hour**. For an `open` or a write it is the
larger of that setting and the engine's configured [write limit](#registering-engines), as the owner decided in
[question 53](#raised-by-the-reviews). Where this document says "an hour" of that limit, it means the setting.

**The limit bounds the wait, and not the time for which a slot is taken.** It takes effect with the next tick, and a machine
that sleeps has none. After that the engine may still have to clean up, and the slot is free only when it has finished.

| Wait                                                                               | Ticks                               | Measured from                                                              | When the limit by the clock has passed first                                                          |
| ---------------------------------------------------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| The host keeps a session whose page has [dropped](#when-a-connection-drops)        | 30 seconds                          | The moment its core hears `dropped` from the channel that owns the session | The host ends the session. Its slot is free once the engine has cleaned up.                           |
| The page [tries to reconnect](#when-a-connection-drops)                            | 15 seconds                          | The moment its channel reports `dropped`, or the client abandons it        | The client stops trying. The connection is `lost`, and an edit that waits is `unknown`.               |
| The page hears nothing on a connection that looks open                             | 15 seconds                          | The last message that arrived                                              | The client abandons the connection and resumes on another. The host counts its 30 seconds from there. |
| The next project waits for the [close](#client-behaviour) of the one that was left | 15 seconds                          | The call that closes the project                                           | The client gives up on the close, and the next `open` goes ahead.                                     |
| The host keeps a session that is [unused](#host-rules)                             | 15 minutes                          | The last use, as host rule 7 counts it                                     | The host closes the session, with the reason `idle`.                                                  |
| The host waits for an `open` or a [write](#host-rules)                             | 15 minutes, or the limit set for it | The moment the host takes it                                               | The host answers `engine_timeout`, as host rule 8 says.                                               |

- The hour is a setting of the host and of the client, like the 15 and the 30 seconds. One hour is the starting value.
- **The hour does not shorten a write limit that someone set on purpose.** An `open` or a write on an engine whose
  `writeLimitSeconds` is 7200 may take two hours, in ticks and by the clock. On an engine with the usual 15 minutes, the
  hour stays the limit by the clock.
- Both sides read the clock at each tick, and only then. A limit that passed while the machine slept therefore takes effect
  with the first tick after it. The clock is the time of day, because other timers can stand still during sleep.
- **A user or a time service can change the time of day** while nothing sleeps. As written, a clock that is set forwards past
  a limit ends the wait with the next tick, as a sleep of that length does. One that is set backwards ends nothing early, and
  the ticks still end the wait. Slices [4](#4-the-v1-host) and [21](#21-reconnection) test both.
- **The shorter deadlines of the host are measured in the same way**: the 10 seconds for a read and for a `close`, and the 2
  minutes for an upload with `files/add`. They are ticks, so a sleep does not use them up, and they end with the next tick
  once an hour has passed by the clock, whatever the engine's write limit is. Slices [4](#4-the-v1-host) and
  [13](#13-features-from-70) test this.
- **A `resume` can arrive after the hour and before the tick that acts on it.** This wait has then not ended the session,
  so the `resume` is treated as at any other time. If it [counts](#one-channel-owns-a-session), it ends the wait. It can
  still be refused for another reason, as when the engine's connection has ended or another page has taken the session.
- **A sleep does not drop a healthy connection, but its session can still end.** The first
  tick after the sleep ends it if more than an hour has passed since it was last used, or if an edit still runs and its own
  limit has passed since it started. That edit is then `unknown`. Otherwise the session goes on, with the ticks that it had
  left.
- **It ends nothing else.** Pings are counted and have no limit by the clock, and neither has an engine's cleanup.

### When a connection drops

_Provisional. See [What is provisional](#what-is-provisional)._

**Between the page and the host**, the session survives for a while:

1. The host keeps the session, its slot and its connection to the engine for 30 seconds. A write goes on. The host keeps
   its reply, which it sends only when asked, and the newest state. These 30 seconds, and the 15 of step 2, are ticks with
   a [limit by the clock](#a-limit-by-the-clock).
2. The client tries to connect again at once, and then every second for 15 seconds. It says `hello` with the same
   `session` and `projectKey`, and then `resume`. It has one attempt at a time, and abandons it before it starts the next.
   - **An attempt whose channel ends before the `resume` is answered says nothing about the session**, whether it reports
     `dropped` or `ended`. The host closes a connection whose `hello` comes too late, for example, and can still have the
     session. The client goes on with the next attempt, within the same 15 seconds.
   - **An error to `hello` or to `resume` is final.** The host answers the `hello` for a session that it has
     [from its last copy](#hello), without the engine. An error such as `engine_unreachable` therefore proves that it no
     longer has the session, as after a restart. The client makes no further attempt, whatever `retryable` says. An answer
     that it cannot use, such as a `hello` without the version of the session, counts as an error.
3. If a write was waiting for its reply, the client asks for the `outcome` **first**:

| What happened to the write             | `outcome` answers                                     | The edit's result                     |
| -------------------------------------- | ----------------------------------------------------- | ------------------------------------- |
| It has finished                        | The reply that was lost, whether a result or an error | What it would have been               |
| It still runs                          | The same, once it has finished                        | The same                              |
| The host never took it, and never will | The error `not_received`, with the session `open`     | `rejected`, because nothing was saved |
| The host cannot say which              | The error `outcome_unknown`, and the session ends     | `unknown`                             |

4. Once no write is waiting, it asks for `state` once, with the version it holds. The answer is the newest state if that is
   newer. **It is told nothing about the states in between**, because the newest one is whole.
5. If the session has ended, `resume` is answered with `session_closed` and the reason, unless `hello` has already been
   answered with an error. If the client has not resumed within its 15 seconds, it stops trying. Either way the connection
   is `lost`, and a waiting edit is `unknown`. What the user typed and did not submit
   [stays on screen](#unsaved-text-when-a-session-is-lost). If the project is closed while the client still tries, the
   15 seconds of the [close](#client-behaviour) take the place of these.

**Why the outcome comes before the state.** If the edit finished while the page was away, the newest state already holds it.
Asked first, it would put the new graph on the canvas while the edit still shows as `pending`. If the outcome then could not
be had, the new graph would stand beside `unknown`. The session contract allows neither: an edit is published once, with its
result, and `unknown` keeps the last confirmed document. A state that is pushed in between is held back by [client rule
2](#client-behaviour), as in any write. That rule could have held back the answer to `state` as well. Asking later is simpler,
because nothing is fetched that cannot be used yet.

A write is never sent again by itself. An upload with `files/add` is a write too, so the client asks for its `outcome` in
the same way. If it cannot learn it, for whatever reason, the upload is [`rejected`](#errors) and never `unknown`. A read
that was waiting fails and can be asked again. A connection that drops while an `outcome` is waiting starts again at step 1,
and the client asks once more.

**A connection that drops or ends before the project has opened** leaves the page without a session, and the user can press
**Retry**. That is so while the channel connects, while `hello` or an `open` is unanswered, and while the user is asked about
saved code. What the host keeps after a drop depends on the `open`:

- **It still waits for the engine.** The host [cancels](#host-rules) it, and no 30 seconds run. The slot is held until the
  cleanup has finished.
- **It was answered with `opened`, and only that reply was lost.** The host has a session that the page never heard of, and
  keeps it for 30 seconds like any other. The slot is held until those are over and the cleanup has finished.
- **It was answered with `consent` or an error, or none was sent.** There is no session to keep, and no 30 seconds run. A slot
  can be held only after an error, while something is still [cleaned up](#client-behaviour).

For as long as the slot is held, an `open` that needs it gets `busy`, and so does one for the [same
project](#engine-rules).

#### One channel owns a session

_Provisional. See [What is provisional](#what-is-provisional)._

**What names a session** is three things together: the engine, the project key and the token. The host looks up all three.
This is a new rule of v1. v0 recognises an open session by its token alone, and compares the key as well only for an upload.
If one of the three differs, there is no such session. The caller gets `session_closed`, and the session that has the other
two notices nothing.

**One channel owns it at any time.** The `open` that starts a session makes its channel the owner. Only a `resume` changes
that. A `hello` does not, and an `open` that names an existing session from another connection is a `bad_request`.

**The `id` of that `open` or `resume` names the channel.** No two channels of a session have the same one, because a
`resume` counts only with a higher `id` than any before it. An `outcome` repeats it as `channel`, for the channel that the
write was sent on. The `id` of the write would not be enough. Two pages with the same token count their requests separately,
so each can send a write 41, and one could be told that the other's was its own. Naming both prevents a mix-up between pages
that keep to the rules, and nothing more. A page has no identity of its own within a session, so one that names the other's
channel and `id` on purpose is given that reply.

**The host takes a message** when its core receives it from the channel that owns the session. If the `id`
[can be used](#messages-in-json-rpc), the host notes it in the same step, and for a write also that this is the session's
last write, and the channel it came on. It does so before it checks anything else or forwards the message.

**A `resume` counts if the session is open and its `id` is higher than every one that the host has taken in that session.**
Whether the old channel seems alive does not matter. On the channel that is the owner already, a `resume` changes nothing and
is answered. Otherwise, in one step, with no other message taken in between, the host:

1. detaches the old channel. Whatever it has received there and not taken is thrown away, and so is everything that arrives
   there later. Replies that are waiting are no longer sent there.
2. makes the new channel the owner, notes the `id` of the `resume`, stops the 30 seconds if they run, and answers.
3. sends `gone` with the reason `taken` on the old channel, and closes it with `ended`.

| Case                                                                                                             | What happens                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The old channel still looks alive when the `resume` arrives                                                      | It is replaced, as above. This is normal after a client has abandoned a silent connection, whose end can reach the host late or never. The client hears nothing of the `gone`.                                                                                                                                                                                                                                                                                    |
| Two pages hold the same token, and both resume                                                                   | The later `resume` with a higher `id` wins. The other page gets `gone`, shows its project as `lost` with that message, and does not try again. If its connection had already dropped, the `gone` does not reach it. It then resumes like any client, and takes the session back if its `id` is higher. If both keep to the rules, neither is given the outcome of the other's write. Studio makes a new token for each opening, so only a copied one can do this. |
| A `resume` comes with an `id` that is not higher, such as an earlier attempt of the same client that was held up | `session_closed`. The owner stays.                                                                                                                                                                                                                                                                                                                                                                                                                                |
| A new channel ends before the host has taken a `resume` on it                                                    | Nothing, whether it says `ended` or `dropped`. It never owned the session, which stays as it was. The client's next attempt can still resume.                                                                                                                                                                                                                                                                                                                     |
| The old channel ends after the new one has taken over                                                            | Nothing, whether it says `ended` or `dropped`. Only the end of the owner starts the 30 seconds or ends the session.                                                                                                                                                                                                                                                                                                                                               |

**When the host can say that a write never arrived.** Both of these have to hold for the `request` of an `outcome`:

- It is higher than the `id` of the last write that the host has taken in this session, or there was none. A write that was
  taken would have become the last one.
- It is lower than the `id` of the `resume` that made this channel the owner. It was then sent on a channel that is
  detached now, so it cannot be taken later either.

The host then answers `not_received`. That makes the edit `rejected`, which says for certain that nothing was saved. Without
the detaching, a write that was still on its way could be saved after that answer. If `request` and `channel` are both those
of the last write, the answer is its reply, even if the host refused it. In any other case the host has no proof, and that
includes a last write with the same `id` from another channel. It answers `outcome_unknown` and ends the session, so an edit
is `unknown`. A client that keeps to the rules has one write at a time, and gets there only if another page has used its
token.

**Leaving is not dropping.** A page that closes its project sends `close`, waits for the reply, and then closes its channel
with `ended`. If it is reconnecting, it [resumes first](#client-behaviour). A `close` that the host has taken ends the
session, even if the channel drops before the reply. Only the owner can end it so. A page that has lost the session to
another, and does not get it back with a `resume`, leaves it as it is. One that never heard the `gone`, and resumes with a
higher `id` in order to close, owns it again. Its `close` ends the session, and the other page has lost it. When a document
goes away, the browser itself closes its WebSocket with code 1001, which a page's own code cannot send. The host then ends
the session at once, as if it had received `close`. Without this, every reload would hold an engine's only slot for 30
seconds.

**The host cannot rely on that code.** It may get no Close frame at all, as when the browser crashes, or when the connection
had already gone silent or been abandoned. It then sees `dropped` and keeps the session for 30 seconds. The reloaded page
chooses a new token, so it can neither resume that session nor end it. With or without the frame, the slot is free only once
the engine's [cleanup](#host-rules) has finished, which can take longer than the reload. If no other slot is free, as on an
engine with one, an `open` before that gets `busy`.

**If another slot is free, it depends on the project key.** Until [slice 22](#22-the-project-key-across-a-reload), a reload
behaves as on `main`: the page has a new key, so what it opens is not the [same project](#engine-rules) as before, and it
opens at once. From slice 22 on, the tab [keeps its key](#the-project-key-across-a-reload). It asks for the same project, and
gets `busy` until the old session has ended, on every engine. Studio then
[tries again by itself](#waiting-for-an-earlier-session).

**Between the host and an engine**, nothing survives. If that connection drops, the session is over: the host sends
`gone`, and an edit that was running is `unknown`. The engine for its part ends the session and frees its slot, whether
the host left on purpose or crashed. An engine that restarted has nothing to resume, and on one machine a connection
does not drop for other reasons that are worth a second recovery scheme. Here too the page keeps the
[unsaved text](#unsaved-text-when-a-session-is-lost) on screen. An upload that was running is `rejected`, and
the copies that no edit refers to go with the session.

### Close codes

_The last column of the table is provisional, and so is which code a page sends for which reason. See
[What is provisional](#what-is-provisional)._

No rule depends on a close code except the last column of this table, because a channel need not have one. They help when
reading a log.

| Code               | Sent by                 | When                                                                              | The channel reports                                                   |
| ------------------ | ----------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| 1000               | Either                  | After `close` or `gone`, or when nothing more is needed.                          | `ended`                                                               |
| 1001               | Browser, host or engine | The page has gone, if the browser could still say so, or the process is stopping. | `ended` to a host or engine. `dropped` to a page, which may try again |
| 1009               | Either                  | A message beyond the socket's limit.                                              | `dropped`                                                             |
| 4000               | Host or engine          | The first message was not a valid `hello`, or did not come within five seconds.   | `ended`                                                               |
| 4001               | Page                    | It gives up on this connection and makes another.                                 | `dropped`                                                             |
| Any other, or none | –                       | Anything else. A browser reports 1006 when no code was received.                  | `dropped`                                                             |

A browser reports 1006 for every connection that could not be made, and deliberately hides why. An address that was
refused, an engine host that has stopped and a wrong path look the same to the page. Studio therefore gives reasons in
messages, never in codes. The one exception is a page opened at the wrong address. See
[Security and trust](#security-and-trust).

## Messages

Signatures are normative in shape. All fields are read-only. Types not defined
here have the shape of the SDK type with that name, and the
[meaning](#meaning) given below.

### What comes from the typed values spec

The owner decided that the SDK is typed before v1's client is built (decision 6 here, and decision 11 there). v1
therefore has typed values from its first draft. The string encoding of an earlier draft is gone and is never published.
**This document does not define values.** It refers to the [typed values spec](2026-12-24-typed-values-design.md), whose
[requirements on v1](2026-12-24-typed-values-design.md#what-this-requires-of-v1) are taken over here as they stand:

| Place in v1                                 | What it uses from there                                                                                                                                                                                                 |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Values in commands, bindings and components | `Value` and `ArgumentValue`, from [the value model](2026-12-24-typed-values-design.md#the-value-model)                                                                                                                  |
| `configure`                                 | `changes` by argument name, from [Sending only what changed](2026-12-24-typed-values-design.md#sending-only-what-changed)                                                                                               |
| A component's arguments                     | `ArgumentDescriptor`, from [the argument descriptor](2026-12-24-typed-values-design.md#the-argument-descriptor), and `values` in place of `defaults`                                                                    |
| Inputs of a node                            | `ArgumentValue` or `missing` as the binding, and `within` for a step [named inside an expression](2026-12-24-typed-values-design.md#steps-named-inside-an-expression)                                                   |
| What a command may carry                    | Its [capability rules](2026-12-24-typed-values-design.md#commands-and-capabilities)                                                                                                                                     |
| Equal values                                | Its [three rules](2026-12-24-typed-values-design.md#three-separate-rules)                                                                                                                                               |
| Tables and scalar results                   | `boolean` cells, an optional `valueKind` on a column, and its text spellings, from [table cells](2026-12-24-typed-values-design.md#table-cells)                                                                         |
| Text for value bindings in `sourceSteps`    | `describeValue`                                                                                                                                                                                                         |
| The host's checks                           | `parseValue` and `parseComponent` after the schema, on requests, replies and notifications. An error names the node, the argument and the reason, and never the value                                                   |
| Conformance                                 | A test for every spelling rule, named in the report                                                                                                                                                                     |
| Author guide, samples, reference engine     | The spelling table with an example of each kind, typed `values` and `changes`, and components that accept every kind that needs no feature and, from [slice 13](#13-features-from-70) on, resolve types and take a file |
| Features                                    | `resolve-arguments` and `argument-files`. `nested-connections` and `browse-files` are reserved for two committed [follow-up epics](2026-12-24-typed-values-design.md#follow-up-work)                                    |
| Freezing v1                                 | [Two conditions](#freezing-v1): an engine that uses `opaque`, and an approved short design for `nested-connections`                                                                                                     |
| The execution model design                  | [Three subjects](#the-execution-model-design) of its second part: real types on every card, save locations and folders, and lists that commit at once                                                                   |

**The owner has accepted all 29 decisions of that spec**, and the two questions that followed, on 30 December 2026, and
has approved it as a whole on the same day. If it changes later, the change belongs in that spec, in the row above, and in
the passages below that are marked _(typed values)_. No other part of this document depends on it.

### Hello

```ts
/** Always the first message on a connection. */
interface HelloRequest {
	client: { name: string; version: string };
	/** The session token. Both are UUIDs chosen by the page. */
	session: string;
	/** Identifies saved work, across sessions. */
	projectKey: string;
}
interface Hello {
	engine: {
		id: string;
		name: string;
		/** Of the service, not of a runtime it starts later. */
		version: string;
	};
	protocols: { major: number }[];
}
/** What a v1 entry in `protocols` adds. */
interface HelloV1 {
	major: 1;
	/** Present only while v1 is a draft. */
	draft?: number;
	features: string[];
	/** Project IDs that `open` accepts. The first is the default. Absent if the
	 * engine has a single project, which has no ID. */
	projects?: string[];
	/** Whether any project can run code that the user writes. */
	runsUserCode: boolean;
	limits: {
		/** Of one message, in UTF-8. */
		requestBytes: number;
		/** Most commands accepted in one edit. */
		commands: number;
		/** Most sessions open at once. Enso has 1. */
		sessions: number;
	};
}
```

**It identifies the connection.** v0 sends the session token and the project key as headers on every request. A browser
cannot set a header on a WebSocket, so both travel in the first message, and everything after it on that connection
belongs to them. A connection whose first message is anything else is closed, and so is one that stays silent for five
seconds. The token opens nothing by itself. `resume` accepts it only for a session of the same engine and project key, and a
page never puts it in an address, where a log could keep it.

`hello` is how two sides that may not share a version find out. It therefore never
changes incompatibly. Both sides ignore unknown fields in it, **including the
engine in the request**, and only optional fields are ever added. The part that is
frozen for good is `HelloRequest` and `Hello` above, and is kept very small. Everything else belongs to a
version, and another version can replace it.

The client picks the highest major version that both speak. If there is none,
the project does not open and the message names both sides' versions. Nothing
depends on the engine's identity.

**The host reads it too.** It connects to the engine when the page says `hello`, and passes the message on. It keeps
that connection for the session. A `hello` that names a session which the host already has, as after a drop, is
answered from its last copy and makes no new connection. If the connection has gone by the time of an `open`, or was
never made because the engine was busy, the host connects and says `hello` again first. It uses that last answer for
the life of the session. While an engine that allows one session is busy, the host answers the page from its last
copy, as [host rule 5](#host-rules) says. An engine restarted with other limits is therefore noticed at the next open.
If a session's state says `runsUserCode: true` when `hello` said false, the host closes the session and answers
`engine_failed`.

### Open

```ts
type Opened =
	| { status: "opened"; state: ProjectState }
	/** Saved user code would run. Nothing has started and no session exists. */
	| { status: "consent" };
```

- `accepts` lists the features the client understands. See
  [Compatibility rules](#compatibility-rules). An engine ignores names it does not
  know.
- `consent` is returned only when the project would run **code the user wrote**, and
  only if `runSaved` is not true. Restricted Enso also saves its edits, but it can
  only replay its own allowed operations. It has `runsUserCode: false`, so it never
  asks, as today.
- `consent` claims nothing. A user who declines needs no `close`.
- Repeating `open` on a connection that has a session returns the current state. A different
  `project` is a `bad_request`, and the session carries on. The host answers
  both, so an engine sees one `open` for each session.
- A `project` that `hello` does not list is `not_found`, and so is any `project` when
  `projects` is absent. The host answers this. An engine asked for a project that it no
  longer has gives the same error.
- A project key that the engine has not seen opens the project as it first was. It never
  shows another key's work. The contract suite relies on this to start clean.
- Saved work is kept per project key and project ID. The key comes from `hello`, and `saved-source` takes the
  same optional `project`.
- The page makes a key for each entry when it first opens it. Opening the entry again from the same page uses the same key,
  and another tab has its own. Until [slice 22](#22-the-project-key-across-a-reload) the page keeps the key only in memory, as
  on v0. A reloaded page then has a new one, and an engine with saved work opens the project as it first was. From slice 22
  on, a tab [keeps its key across a reload](#the-project-key-across-a-reload).

As in v0, consent prevents accidents. It is not a security control.

### Project state

```ts
interface ProjectState {
	version: number;
	graph: {
		graphId: string;
		revision: number;
		/** Dependency order. Each producer comes before every use. */
		nodes: WireNode[];
	};
	capabilities: WireCapabilities;
	history: { position: number; canUndo: boolean; canRedo: boolean };
	/** Results for this revision. An output without a result is left out. */
	results?: { output: PortRef; preview: Preview }[];
	/** Problems with the document as it now stands. */
	diagnostics?: Diagnostic[];
	source?: SourceDocument;
	logs: string[];
}

interface WireNode {
	id: string;
	name: string;
	/** Kind of step to show when there is no expression. */
	label?: string;
	/** Display text. Required for every node of a project that has `source`. */
	expression?: string;
	/** The node is itself a literal, and this is what it holds. */
	value?: Value;
	/** The node's current call, with its values in `values`. */
	parameters?: WireComponent;
	inputs: GraphInput[];
	outputs: {
		id: string;
		type: string;
		/** What to call the type on screen. Left out, Studio shows the last part of `type`.
		 * Empty, the component picker shows no type. */
		typeName?: string;
		shape: "table" | "scalar" | "unknown";
	}[];
}

interface WireCapabilities extends SessionCapabilities {
	/** Setting a value in place. New in the session contract too. */
	setValue?: Availability;
	/** A commit in this session runs code the user wrote. */
	runsUserCode: boolean;
	/** Pause in typing before Code is submitted. Required if `code` is "draft". */
	submitDelayMs?: number;
}

interface Diagnostic {
	severity: "error" | "warning";
	message: string;
	nodeId?: string;
	portId?: string;
	range?: TextRange;
}
```

- `inputs` have the shape of the SDK's `GraphInput`, with its `typeName`, `insertable` and typed binding _(typed
  values)_. An input is `insertable` if a step can be inserted on its wire, and the canvas then shows a **+** there.
- An **empty** `typeName` is not the same as none. Send it when `type` only names the kind of result, such as `table`,
  and would tell the user nothing. The SDK's `stepGraph` does this. The conversion keeps the two cases apart.
- `graph.capabilities` is not sent. The client fills the SDK's
  `GraphSnapshot.capabilities` from the session capabilities, so there is one
  source for each answer.
- `type` is opaque. `shape` tells the card whether to draw a table or a value
  before a result exists. Today that is guessed from the result, or by testing
  whether the type is `"table"`. `unknown` is drawn as a value, and becomes `scalar`
  where the SDK allows only two kinds.
- `value` is on a node that is itself a literal, such as a number with a name. It says that `setValue` on the node changes
  it. Bike needs it for its number cards. See [question 39](#raised-by-the-rework).
- Values that JSON cannot carry are sent as text, in the spellings of the typed values spec: `NaN`, the infinities, and
  an integer beyond 2^53 − 1 in either direction, which the browser would round. A cell may be a boolean, and a column may
  name its `valueKind` _(typed values)_.

### Source as an optional part

```ts
interface SourceDocument {
	text: string;
	/** Name of the language in lower case, such as `python` or `csharp`. */
	language?: string;
	nodes: {
		nodeId: string;
		/** The node's expression in `text`. */
		range: TextRange;
		/** Where each connected input's producer is named, when it is. */
		inputs?: { portId: string; range: TextRange }[];
		/** For a call written on its input, as in `trips.take 2`. */
		receiver?: { portId: string; callFrom: number };
	}[];
}
/** Half-open offsets in UTF-16 code units. */
interface TextRange {
	from: number;
	to: number;
}
```

Everything positional is here, and nothing positional is on a node. A project has
`source` exactly when `capabilities.code` is not `none`.

UTF-16 matches the browser and C#. A Python engine must convert, because Python
counts code points. An example containing an emoji checks this.

A project that has `source` sends an `expression` for every node, because `Step.expression` is required and
`sourceSteps` takes it from the node. A reply that leaves one out is invalid.
Where a node has both, `text.slice(range.from, range.to)` equals its `expression`.
`callFrom` is where the method name starts. A collapsed call shows
`text.slice(callFrom, range.to)`. `receiver` also describes `df.head(2)` in Python
or a C# method call, and is optional.

**Colours.** Studio colours all Code with one small generic tokeniser. Text from a new engine
is readable and editable at once, but colouring that knows its grammar needs
browser code. This is the exception named in the [goal](#goal). `language` prepares for it: a later Studio can bring
a grammar for a language and choose it by this name, with no change to v1. Until then Studio ignores the field, and an
unknown name always gets the generic colours. It is on the source and not in `hello` for three reasons. It describes the
text it travels with, projects of one engine can differ, and an engine without Code has nothing to say.

**What happens to `snapshot.steps`.** It leaves the wire. The SDK's
`WorkflowSnapshot` and `Step` stay, because Bike and the present UI use them. One
SDK function, `sourceSteps(graph, source, results)`, builds them in the client:

| `Step` field               | Comes from                                                                                                                                    |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`, `name`, `expression` | the node                                                                                                                                      |
| `kind` (new)               | the first output's `shape`, or `scalar` if it is `unknown` or there is no output                                                              |
| `result`                   | the first output's entry in `results`. Absent if there is none, once [change 3](#changes-to-the-session-contract) allows that.                |
| `blocked`                  | true if an input is `missing`, here or upstream                                                                                               |
| `range`, `member`          | the source map                                                                                                                                |
| `bindings` for connections | the node's connected inputs. `kind` comes from the connected output in the same way, and `offset` is the input's range within the expression. |
| `bindings` for values      | inputs with any other value, as text from `describeValue` _(typed values)_                                                                    |
| `editableValue`            | true if the node has a `value`                                                                                                                |

**`graph` is the one from the wire**, before it is converted. That matters for `value`: the SDK's `GraphNode` has no such field,
and `immutableGraph` copies only the fields it names. The client therefore reads `value` in this function and the SDK does not
change. It follows that only a project with `source` shows it, which is all that Bike needs. An engine without Code can
send `value`, and its card gives no sign of it. Showing it there would need the field on `GraphNode` and in that copy, once
for every backend. It is one of the [gaps left open](#reused-components-and-shared-gaps).
`editableExpression`, `insert` and `replacements` have left `Step`. Capabilities, `insertable` and the
`actions` query replaced them.

An engine with no text supplies no `document`, as Structured does, and the canvas draws its cards from the graph. On
`main` those cards show no result and no diagnostic, even if the session has them. Slice 1 closes
[that gap](#a-gap-in-the-shared-card).

### Edits

```ts
/** The SDK's `EditResult` without `unknown`, which only the client can give. */
type WireEditResult = Exclude<EditResult, { status: "unknown" }>;
interface EditReply {
	result: WireEditResult;
	state?: ProjectState;
}
interface SourceReply {
	result: WireEditResult | { status: "confirm"; renames: Rename[] };
	state?: ProjectState;
}
```

- `state` is required with `committed` and `conflict`, and with `rejected` when
  `restored` is present. A stale client can recover without reopening.
- An edit that ran out of time is `rejected` if the engine restored the document. It is an
  error only if the engine cannot say what state it is in.
- **`unknown` is never on the wire.** The session contract has it for a write whose reply was lost. An
  engine that can answer knows the outcome, and one that does not know it answers `engine_failed`. A reply that
  holds `unknown` is invalid. For an edit, the client turns `engine_failed`, or no answer at all, into `unknown`, as
  [client rule 4](#client-behaviour) says.
- `rejected` gains optional `diagnostics`, for problems with an edit that was not
  applied. A `range` there refers to the submitted text for `source`, and to the
  current text otherwise. `message` must always be enough by itself.

**Outcomes.** These words have one meaning for every engine:

| Status      | The document                                                       | What may have run                                                           |
| ----------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| `committed` | Changed, and one undo step was added.                              | Anything. Some nodes may have failed.                                       |
| `rejected`  | The same as before.                                                | Nothing if planning refused it. Otherwise `message` says code may have run. |
| `conflict`  | Untouched by this edit.                                            | Nothing.                                                                    |
| `unchanged` | Already as requested.                                              | Nothing.                                                                    |
| `unknown`   | Not known. Given by the client and never sent. Reopening shows it. | Anything.                                                                   |

**When an evaluation fails**, an engine may do either of two things:

- **Reject** the edit and restore the document. Enso and Bike do this today. Enso changes in
  [slice 18](#18-enso-commits-failed-evaluations). Bike keeps doing it.
- **Commit** the edit. The failed node and everything downstream of it have no
  entry in `results`, and `state.diagnostics` holds an error for the failed node.
  Other nodes keep their results. It is one undo step, published once.

**This applies to Code as well as cards.** When an engine commits a failure from `source`,
the submitted text becomes the document. The user sees it as confirmed Code with a problem
marked on it, and not as an unconfirmed draft to correct or discard. Undo brings the previous
text back. Text typed during the run stays as a draft on the new revision, as it does after
any other commit.

The second is what live re-evaluation needs. A user part-way through a change
should not lose it because one step fails. Requiring rejection now would force a
new major version later, because it would change what `committed` means.

The merged session contract already allows it: session rules 4 and 8, `SessionState.diagnostics`, and a fixture that
declares `commits`. The shared card and the Inspector show a step's diagnostic in place of its result, but only in a
project with a `document`. [Slice 1](#1-session-contract-additions) adds the rest. No backend in the app commits
failures yet, so only an in-memory backend with Code, in tests, has proven it. The owner has approved it as a choice for
each engine, and wants Enso to make it in a slice of its own.

**What differs.** The SDK's `StepDiagnostic` is a node ID and a message, and says why a step has **no result**. The
`Diagnostic` above is wider: it can be a warning, can concern the whole document and can have a range. If the client
passed a warning on as it is, the card would show it in place of a healthy result. The wider form therefore needs
[change 1](#changes-to-the-session-contract). Until then the client passes on only errors that name a node, and the
rest are not shown.

### Errors

An error has the form that JSON-RPC gives it, and what v1 needs is in `data`:

```ts
interface ProtocolError {
	/** For JSON-RPC. Studio never acts on it. */
	code: number;
	/** Plain text that can be shown to the user. */
	message: string;
	data: {
		/** What went wrong, from the table below. */
		code: string;
		/** Whether the same request may succeed if sent again. */
		retryable: boolean;
		/** The caller's session after this request. */
		session: "open" | "closed" | "none";
	};
}
```

`open` means the session is unaffected. `closed` means it has ended. `none` means the
request had no session, which is so for `hello`, `saved-source` and a failed `open`. JSON-RPC wants an integer `code` and
reserves those from -32768 to -32000. v1 uses the reserved ones with their given meaning, and small positive numbers
for its own.

| `data.code`           | `code`                                                               | From   | On `hello`, `open`, `saved-source`                               | On a session                                                                         | Meaning, and what the client does                                                                                                                                                                                                                                                |
| --------------------- | -------------------------------------------------------------------- | ------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bad_request`         | -32700 not JSON, -32600 not a request or an array, -32602 bad params | host   | `none`, no retry. `open` if the connection already has a session | `open`, no retry                                                                     | The message does not match the schema, or uses a feature that is not active. A defect: the action fails.                                                                                                                                                                         |
| `not_found`           | -32601 for a method, 1 otherwise                                     | either | `none`, no retry                                                 | `open`, no retry                                                                     | Unknown method, engine or project.                                                                                                                                                                                                                                               |
| `not_allowed`         | 2                                                                    | host   | `none`, no retry                                                 | does not occur                                                                       | The engine can run user code and this host does not permit it. Names the setting.                                                                                                                                                                                                |
| `unsupported_version` | 3                                                                    | host   | `none`, no retry                                                 | `closed`, no retry                                                                   | Says which side to update.                                                                                                                                                                                                                                                       |
| `busy`                | 4                                                                    | either | `none`, retry                                                    | does not occur                                                                       | Every session slot is taken, one is still closing, another session [has this project open](#engine-rules), or saved source cannot be read during a run. Offers **Retry**. After **Reopen**, Studio [tries again by itself](#waiting-for-an-earlier-session).                     |
| `session_closed`      | 5                                                                    | either | `none`, no retry                                                 | `closed`, no retry                                                                   | This connection has no open session, or the session has ended. After a `resume` the message says why.                                                                                                                                                                            |
| `not_received`        | 6                                                                    | host   | does not occur                                                   | `open`, no retry                                                                     | Only for `outcome`. The host never took that write and [never will](#one-channel-owns-a-session), so nothing was saved.                                                                                                                                                          |
| `too_large`           | 7                                                                    | host   | `none`, no retry                                                 | `open`, no retry                                                                     | The edit is rejected and the text is kept.                                                                                                                                                                                                                                       |
| `engine_failed`       | 8                                                                    | either | `none`, retry                                                    | `closed`, no retry                                                                   | The engine stopped, its state is uncertain, or its reply was invalid. [Host rule 6](#host-rules) has the exceptions.                                                                                                                                                             |
| `engine_refused`      | 9                                                                    | host   | `none`, no retry                                                 | does not occur                                                                       | The engine rejected the host's token. Says to check the engine's configuration.                                                                                                                                                                                                  |
| `engine_unreachable`  | 10                                                                   | host   | `none`, retry                                                    | does not occur                                                                       | Nothing answers at the engine's address.                                                                                                                                                                                                                                         |
| `engine_timeout`      | 11                                                                   | either | `none`, retry                                                    | read, or `files/add`: `open`, retry. Any other write, or `close`: `closed`, no retry | A read or an upload passed its deadline, an `open` passed its limit, another write passed its limit and its outcome is unknown, or a `close` was not confirmed in time. Except after a read or an upload, the slot can stay taken until the cleanup [has finished](#host-rules). |
| `outcome_unknown`     | 12                                                                   | host   | does not occur                                                   | `closed`, no retry                                                                   | Only for `outcome`. The host cannot say what became of that write.                                                                                                                                                                                                               |

In reply to a `resume`, `session_closed` has the session `none`, because the new connection has no session. A client whose
`resume` is refused, or the `hello` before it, treats the project as `lost`, whatever the error.

The last two of v0's reasons for a refused request, a wrong address and a wrong origin, are not errors here. They are
refused [before there is a connection](#security-and-trust).

The client acts on `session` and `retryable`, never on the code. Studio makes one exception, for
`busy` where its [own earlier session](#waiting-for-an-earlier-session) may be in the way. `closed` always makes the
connection `lost`. So does any error to a write unless it says `open`. A `none` in reply to a
read counts as one failed read. An unknown code is handled the same way and shows its message. A missing
or malformed `data` is treated as `engine_failed`. A write is never sent again, whatever
`retryable` says.

If a message cannot be read at all, JSON-RPC answers with a null `id`, so the reply belongs to no request. v1 does the same
for an `id` that [cannot be used](#messages-in-json-rpc). A client that receives one abandons the connection, resumes on
another and asks for the `outcome` of its write. The host does not resume with an engine, so there it ends the session.

An error to a write also decides its result. `open` proves that the document has not changed, so the result is `rejected`
with the message. Any other error, or no answer, gives `unknown` for an edit and `rejected` for an upload. That can call an
edit unknown that was in fact refused, but never the reverse. Session slice 5 chose the same direction for Enso.

**An upload is never `unknown`.** `files/add` stores a copy that nothing refers to yet, so the document cannot have changed.
Whatever keeps the client from learning the outcome, the upload is `rejected`, and the user can choose the file again. Only
the session differs. If the upload is not confirmed in time, the host answers `engine_timeout` with the session `open`, and
the session goes on. If the session ends or the page cannot reconnect, the connection is `lost` as at any other time, and
the copy goes with the session. See [the typed values spec](2026-12-24-typed-values-design.md#what-this-requires-of-v1).

**A known cost.** `session_closed` says that the session had already ended when an edit arrived. Nothing can have been
saved, but the result is still `unknown`, because the
client acts on `session` and never on the code. The user reads that the change may have been saved, and reopening shows
that it was not. A connection that drops and cannot be made again has the same effect if the edit never arrived.

**Engine text.** v0 replaces engine messages with fixed text, because they can
contain values. v1 allows an engine to send its own, since the reader is the owner
of the data. Messages are shown as text and never as HTML, and are never written to
server logs, which record only the code and stage. Enso keeps its fixed messages in
this feature.

**Size of text.** An engine should keep each message under 2,000 Unicode code
points and send at most the latest 200 log lines. These are not in the schema. The
client cuts longer text and keeps the rest of the reply. A long message must never
turn a successful commit into an invalid reply.

## Meaning

This is the core of the author guide. Slice 2 completes it with an example for each
row.

### Identity

- A graph ID is new for every open. Revisions rise within it.
- Node IDs are unique in the project and survive rename, evaluation, undo and redo.
- Port IDs are unique within a node and direction.
- Node names are unique within a graph and are never empty. The wire does not need
  this, because it refers to nodes by ID. Studio does, because users and Code tell steps apart by
  name. All three present backends already enforce it.
- A node may have several outputs on the wire. Studio can offer connections only
  from nodes with exactly one, and explains this for others. That is a limit of
  today's UI.

### Inputs

| Field               | Meaning                                                                                                                                                                                                                                                                                       |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `role`              | `primary` continues the stream and is the producer of the node's call. At most one per node. `secondary` joins another stream. `parameter` configures the step. Layout and wires use this.                                                                                                    |
| `required`          | The node cannot run without it.                                                                                                                                                                                                                                                               |
| `binding`           | An `ArgumentValue`: a value, a `connection`, or `omitted` if the engine supplies a default or the input is optional and empty. Or `missing`: required and empty, because its producer was deleted. A node with a `missing` input has no result, nor has anything downstream. _(typed values)_ |
| `within`            | Set if the producer is named inside an expression of this argument, so that the wire is drawn and cannot be dragged. _(typed values)_                                                                                                                                                         |
| `compatibleSources` | Node IDs known to fit. If absent, compatibility is unknown and preview decides.                                                                                                                                                                                                               |

### Commands and capabilities

```ts
/** `GraphCommand` of the typed SDK. */
type WireCommand =
	| {
			kind: "create";
			operationId: string;
			producer?: PortRef;
			name: string;
			values: ArgumentValue[];
	  }
	| {
			kind: "configure";
			nodeId: string;
			operationId: string;
			producer?: PortRef;
			/** Arguments that are not named keep what they hold. */
			changes: { argument: string; value: ArgumentValue }[];
	  }
	| {
			kind: "insert";
			target: PortRef;
			operationId: string;
			values: ArgumentValue[];
	  }
	| { kind: "rename"; nodeId: string; name: string }
	| { kind: "setExpression"; nodeId: string; expression: string }
	| { kind: "setValue"; nodeId: string; value: Value }
	| { kind: "setInput"; target: PortRef; binding: ArgumentValue }
	| { kind: "swapInputs"; first: PortRef; second: PortRef }
	| { kind: "delete" | "bypass"; nodeIds: string[] }
	| { kind: "move"; nodeId: string; target: PortRef };
```

The value types in it are _(typed values)_. A capability that is `true` works. `{ unavailable }` means supported but not
now: the client shows the reason, and the engine rejects the command. An absent one means
unsupported, and the engine rejects it too.

| Command                        | Capability      | After it commits                                                                                                                                                                                                                          |
| ------------------------------ | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `create` without `producer`    | `createSource`  | One new node with the given name. No other node changes. `affected[0]` is its ID.                                                                                                                                                         |
| `create` with `producer`       | `append`        | As above, and its primary input is connected to `producer`.                                                                                                                                                                               |
| `configure`                    | `configure`     | The node has the same ID and name. Each argument in `changes` has a value [equal](#equal-values) to the one sent, and every other argument is as it was.                                                                                  |
| `rename`                       | `rename`        | The node has the new name. Every ID and every connection is the same. Text that names it is rewritten, so its consumers' `expression`, a value that is an `expression`, and the source may change. An empty or duplicate name is refused. |
| `setExpression`                | `setExpression` | The node has the same ID and name, and an equal expression.                                                                                                                                                                               |
| `setValue`                     | `setValue`      | A node that is itself a literal has the new value.                                                                                                                                                                                        |
| `setInput` with a value        | `setValue`      | That input has an equal value.                                                                                                                                                                                                            |
| `setInput` with `omitted`      | `setValue`      | That optional input is empty, or has the engine's default. Refused for a required one.                                                                                                                                                    |
| `setInput` with a `connection` | `connect`       | That input is connected to that output. Refused if it would form a cycle.                                                                                                                                                                 |
| `swapInputs`                   | `connect`       | Two connected inputs have exchanged sources, together.                                                                                                                                                                                    |
| `insert`                       | `insert`        | One new node sits on that wire: its primary input has the old source, and the target has the new node.                                                                                                                                    |
| `delete`                       | `delete`        | The nodes are gone. Inputs they fed are `missing` if required and `omitted` if not.                                                                                                                                                       |
| `bypass`                       | `bypass`        | The nodes are gone. What they fed is connected to their primary source.                                                                                                                                                                   |
| `move`                         | `move`          | The node keeps its ID and values. It is bypassed where it was, and inserted on the target wire.                                                                                                                                           |

- A value inside a command can need a further capability. An `expression` also needs `setExpression`, for example. The
  [capability rules](2026-12-24-typed-values-design.md#commands-and-capabilities) say which _(typed values)_.
- `delete`, `bypass`, `move` and `insert` are refused where a step is
  [named inside an expression](2026-12-24-typed-values-design.md#steps-named-inside-an-expression), as that spec
  lists. `targets` and `sources` report such an input as `rejected`, even for its present connection _(typed values)_.
- `setInput` with `missing` is not allowed, and the schema refuses it.
- `setValue` is new in the session contract. Today no capability covers these
  commands, although Bike and Structured accept them and the UI sends them.
- An edit is atomic. The engine rejects one with more than `limits.commands` commands.
- `source` when `capabilities.code` is not `draft` is `rejected`, with an unchanged document.
- An unknown node, port or component is `rejected` in an edit and `unavailable` in discovery.
- `affected` follows session rule 11. For a `committed` edit it names the nodes that the edit created and
  removed, and those that its commands name and that it changed. It may name others as well, such as the consumers
  of a renamed step. An edit whose only command is a `create` names the new node first. In any other edit the order
  says nothing. It is empty for `source`, `undo` and `redo`.
- `operationId` is the `key` of a component returned by `discover` for the matching
  context at that revision.

#### Equal values

An engine may write a value back in its own form. The [three rules](2026-12-24-typed-values-design.md#three-separate-rules)
of the typed values spec say when that is the same value: for the client before it sends, for the engine when it decides
that an edit is `unchanged`, and for conformance after a commit. The last is what "equal" means in the table above. Times
compare exactly, and no longer to the millisecond _(typed values)_.

### Discovery

| Context   | The engine returns                                                                                                                                                                                                                                               |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `source`  | Components that can be created with no producer.                                                                                                                                                                                                                 |
| `append`  | Components whose primary input accepts `producer`.                                                                                                                                                                                                               |
| `insert`  | Components that fit on the wire feeding `target`.                                                                                                                                                                                                                |
| `targets` | **Every** input of every node, in graph order, each with the command that would connect it and the preview of that command. Refused ones are included with their reason, and an existing connection is `unchanged`. With `from`, each command is a swap instead. |
| `sources` | The outputs that can feed the input `target`, each named by its step, with the command that would connect it and the preview of that command. An output suits an input if `compatibleSources` names its node, or if there is no such list and the types match.   |
| `actions` | What can be done with the node `nodeId`: bypass, one move for each wire it can go to, and delete, each with its command and preview. An action whose capability is absent is left out. An impossible one is included with its reason.                            |

`sources` and `actions` came with session slices 7 and 8. Today the Enso adapter answers them in the page, because v0
ends the session on a query that it does not know. Both are in v1's base and not behind a feature, so every engine has
to answer them. `discoverGraph` answers all of them from a planner, so an engine in JavaScript can call it with its
own.

```ts
type WireDiscovery =
	| { kind: "conflict" }
	| { kind: "unavailable"; message: string; retryable?: boolean }
	| {
			kind: "components";
			components: WireComponent[];
			/** Paging, only with the feature `search`. */
			version?: number;
			next?: number;
	  }
	| {
			kind: "targets" | "sources";
			choices: {
				target: PortRef;
				name: string;
				command: WireCommand;
				preview: EditPreview;
			}[];
	  }
	| {
			kind: "actions";
			choices: { label: string; command: WireCommand; preview: EditPreview }[];
	  };
```

`WireCommand` appears in these answers, so a client can send back what it was given.

`configureNodeId` on `source` or `append` narrows the answer to the component the
node already uses, with its current values in `values`. If the engine cannot map
the node to one component, it returns `unavailable` with a reason.

A component that exists but cannot be used is listed with `unavailable`. A stale
graph ID or revision gives `conflict`. `retryable` means that the same question may
soon succeed. `search` and paging follow #74, under the feature `search`.

### Arguments

```ts
interface WireComponent extends ComponentInfo {
	/** The output it is added to. Set in every answer to `append`. A `source` answer can also
	 * offer components that need one. */
	producer?: PortRef;
	label: string;
	name: string;
	arguments: ArgumentDescriptor[];
	/** One per argument: suggested for a new step, current for an existing one. */
	values: ArgumentValue[];
}
```

`ArgumentDescriptor` is the one of the [typed values spec](2026-12-24-typed-values-design.md#the-argument-descriptor):
`name`, `label`, `type`, `portId`, `accepts`, `feeds`, `optional`, `default` and `resolve` _(typed values)_. In short:

- `accepts` lists the types that the argument takes. Each brings its own control, and may ask for a particular `widget`.
- `resolve` says that the types depend on data or on other arguments. An engine sends it only under the feature
  `resolve-arguments`, and a `file` type or value only under `argument-files`.
- A password or other secret is a type that accepts no value, because Studio has no secure way to supply one. If a node
  already has one bound, its `parameters` are `unavailable` and `configure` on it is rejected, as Enso does today.
- **An argument's `expression` value is shown by its widget in every project**, with or without Code. It is not the
  `expression` of the [node](#project-state), which a card shows only in a project with Code. The author guide says both,
  side by side, so that an engine without Code does not avoid the value or expect the other to be shown.

**Connections use references, not names.** v0 sends the producing step's name, which
can be confused with a listed choice or an expression, and `outputChoicePrefix`
exists to work round that. On the v1 wire both are gone, and in the SDK as well, where a connection also names a node
and a port. A step may share its name with a listed choice, and nothing has to tell the two apart.

A value that the engine cannot accept is refused by preview. If an expression
names another node, the graph must show the resulting connection.

## Compatibility rules

1. **A major version** changes only when a correct older client or engine would
   misbehave. Each has its own prefix and schemas, and an engine can serve several.
2. **Ignorable additions.** An optional field that a client can safely ignore
   may be added to a reply or a notification at any time.
3. **Everything else needs an agreed feature.** A feature is active in a session when
   the engine lists it in `hello` **and** the client lists it in `open`. Only then may
   either side use what it adds. This covers:
   - new methods and new request fields
   - new notifications
   - binary messages
   - new members of request unions, such as a command or a discovery context
   - new members of reply unions, such as `commit` answering `accepted`
   - new forms of an existing value in either direction, such as a new `Value.kind`

   The host is part of this. It removes any feature it cannot carry from `hello` and from
   `accepts`, so neither side can agree on something that would be lost between them. A
   method that needs no session, such as `saved-source`, depends on `hello` alone.
4. **Requests are closed.** The host rejects unknown fields and union members, and also known
   ones whose feature is not active in that session, with `bad_request`. In the base that is `search` on
   `discover`. An engine therefore never receives either and need not check. Rule 3 means a
   correct client never sends one. `hello`, and the names listed in `accepts`, are the exceptions.
5. **Replies and notifications are open to fields.** A client ignores unknown ones.
6. **A few unions in them may grow without a feature**, because each has a harmless
   fallback:

   | Value                 | Fallback                               |
   | --------------------- | -------------------------------------- |
   | `accepts[].kind`      | that type is left out _(typed values)_ |
   | `widget`              | the type's default control             |
   | `preview.kind`        | "Result unavailable"                   |
   | `diagnostic.severity` | `warning`                              |
   | `shape`               | `unknown`                              |
   | `gone.reason`         | `failed`                               |
   | `data.code`           | act on `retryable` and `session`       |

   Every other union is closed, including `Value.kind`. An unknown member makes the message invalid.
7. **Meaning never changes** under an existing name.
8. **Feature names** are listed in the author guide. An engine's private experiments
   start with `x-`, and Studio ignores them.

An invalid reply is never partly applied. For `discover` the result is `unavailable`,
and for `preview` it is `rejected`. For an open, a state or a write the client can no
longer be sure of the project, so the connection becomes `lost`. A pushed state is no different. Two methods that come with
features leave the project in no doubt either: an invalid reply to `resolve` is `unavailable`, and one to `files/add` is
`rejected` _(typed values)_. [Host rule 6](#host-rules) follows this.

### Drafts

Until it is frozen, v1 carries a draft number in `hello`. Any change to the schema or
its meaning raises it. A client opens a draft engine only if the numbers are equal, and
otherwise says which side is older. A frozen version has no draft number, so a frozen
client refuses every draft engine. Without this, an early engine and a final one would
both claim to be version 1.

### Freezing v1

v1 is frozen in the last slice, and only when all of these hold:

1. The owner has approved a **value model design**, and v1 has whatever it needs. That is the
   [typed values spec](2026-12-24-typed-values-design.md).
2. The owner has approved **the rest of the [execution model design](#the-execution-model-design)**: asynchronous commits
   in full, control of which outputs run, and the three subjects that the typed values spec adds. All five are needed. The
   design must show that it fits v1 as a feature, or v1 changes first. Its first part was approved before slice 1.
3. The Python engine and real Enso both pass conformance.
4. The slices that could still change v1 are done: reconnection (21), the asynchronous commit (17), Enso's failed
   evaluations (18), Bike and Structured over v1 (19), and the project key across a reload (22). **Nothing is
   [provisional](#what-is-provisional) any more**: the owner has approved the amendment of every slice that changed or settled
   a provisional rule, and no point in that area is open.
5. The owner has approved a **short design for `nested-connections`**, checked against the
   [form that is reserved for it](2026-12-24-typed-values-design.md#connections). If that form does not hold, v1 changes
   first. See [Follow-up work](2026-12-24-typed-values-design.md#follow-up-work).
6. The Python engine has used an **`opaque` value** in at least one argument, through conformance and in Studio. No present
   backend needs that kind, so nothing else would have tried it.

Building the execution model for Enso or any other engine is not a condition, and neither is building
`nested-connections`. Approving their designs is, because they change what the central messages carry, and that is cheap
only before the freeze. From then on a test compares the schemas with frozen copies and allows only what these rules
allow.

### The execution model design

This is a separate document. **It does not exist yet, and this one does not write it.** It is one of three pieces of work,
each with its own approval: the typed values epic comes first, the execution model design is written in parallel with
it, and then comes the protocol epic. It has two parts, because they are needed at different times.

**The first part has to be approved before slice 1.** It has seven subjects. Four are the owner's from decision 5, the
smallest commit and the cancel of a read came with question 37, and flow control came with question 50. This document needs
it to settle:

| Subject                         | What it has to say                                                                                                                                                                                                                                                                                            |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Push                            | What is pushed beyond the two notifications here, and how node results travel without repeating every table. Whether each message has the state's number or one of its own.                                                                                                                                   |
| State of each node              | Its names, such as waiting, running, done and failed, what each means for the card, and where it sits in `ProjectState`.                                                                                                                                                                                      |
| Cancel of a run                 | What the document and results are afterwards, and what the user sees. How [host rule 3](#host-rules) treats a second write then. Whether Code that runs can be abandoned.                                                                                                                                     |
| Cancel of a read                | How a page says that it no longer wants an answer, such as a list of live choices, and what the host and the engine do with the query. It has to exist before [slice 13](#13-features-from-70) brings live choices to v1.                                                                                     |
| Reconnection                    | Whether the newest whole state and the [outcome](#when-a-connection-drops) are still enough once results arrive one by one, or what a client is told in addition.                                                                                                                                             |
| A smallest commit               | The asynchronous commit that [slice 17](#17-an-asynchronous-commit-on-the-reference-engine) builds: what `commit` answers at once, what is pushed, how the end is told, and what `pending` and `canEdit` mean meanwhile in the session contract.                                                              |
| Flow control for pushed results | What happens when results arrive one by one, faster than a page takes them. Whether a page has to confirm what it has taken, and what becomes of a confirmation that is lost with its connection. The host's memory stays bounded, and a browser that queues for a stalled page [tells nobody](#the-channel). |

**The second part has to be approved before the freeze.** The first two subjects are the owner's from decision 5. The
others come from the answers to the [typed values spec](2026-12-24-typed-values-design.md#decisions-needed):

| Subject                                       | What it has to say                                                                                                                                                                                                                                                |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Asynchronous commits in full                  | Several at once, one that replaces another, undo during a run, and reuse of earlier results.                                                                                                                                                                      |
| Control of outputs                            | Which outputs run, and when.                                                                                                                                                                                                                                      |
| Real types on every card (14)                 | **A requirement.** Once push and cancel exist, every card shows its real types after an evaluation without being asked, as the Enso IDE does. How the types arrive without a queued query for each card after every edit. Consent still comes first.              |
| Save locations and folders (16)               | The types `save-target` and `folder`, whose names are reserved. They belong with control of outputs, because saving is an output that must not run by itself.                                                                                                     |
| Lists and conditions that commit at once (18) | **A decision to look at again.** Apply and the lock of the canvas are provisional. The target is the Enso IDE, which commits each change at once. What an asynchronous commit and a cancel have to do before Studio can do that too, with undo that stays usable. |

The form of the pushes in the first part must leave room for the third subject here. The owner has confirmed that all five
have to be approved before the freeze.

Whatever it decides has to hold to the following, or this document changes with it:

- Every addition is a feature under rule 3. An engine that knows nothing of it still works, and still answers a commit once.
- It works over any [channel](#the-channel), with no assumption of a socket.
- It keeps to the [sizes](#sizes), and the host's memory stays bounded when a page is slow.
- `rejected`, `conflict` and `committed` keep their meaning.

If the first part asks for something else than the pushes and the reconnection described here, this document is amended
before slice 1. That is why it comes first: these messages are the ones that are expensive to change.

## Who owns sessions

v0 keeps sessions in `transport.mjs`: one owner, close overtaking open, cancelled tokens,
idle expiry, and retry of failed cleanup. v1 has to put that somewhere.

| Option                     | For                                                                                                                                                                              | Against                                                                                                         |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| **The host owns sessions** | The code already exists and is well tested. Every engine gets it. A page's dropped connection is dealt with in one place, and the engine never notices. Written and proven once. | The host remembers sessions and reads replies. An engine used without Studio's host needs a replacement for it. |
| Each engine owns sessions  | The host is a plain proxy. Engines stand alone.                                                                                                                                  | Every author rewrites the most subtle part of v0, and an outside test cannot prove much of it.                  |

The owner chose the host. For each session it holds one connection to the page and one to the engine. Messages are the
same on both sides of it, apart from `resume`, `outcome` and `alive`, which exist only towards the page. An engine sees a
well-behaved caller: valid requests, one `open` on a connection, one write at a time in it,
and a `close` at the end, or the end of the connection. The one write that can still run when the next arrives is an
[upload](#errors) that the host has given up on.

v0 allows one owner because Enso runs one project at a time. That becomes
`limits.sessions`, so an engine that can serve several sessions may.

## Rules

### Who enforces what

An engine's author needs only the rows marked engine. The suite reaches an engine in one of
two ways: **directly**, with its token, or **through the host**, as the page does.

| Rule                                                                          | Enforced by       | Tested                                             |
| ----------------------------------------------------------------------------- | ----------------- | -------------------------------------------------- |
| Address and origin of a page's connection                                     | host              | in this repository                                 |
| Request shape, unknown fields, inactive features, batches and size            | host              | in this repository                                 |
| Slots, one `open` a session, `close` during `open`, idle limit                | host              | in this repository                                 |
| One write at a time                                                           | host              | in this repository                                 |
| Reconnection, `resume`, `outcome`, `alive`, and only the newest state waiting | host and client   | in this repository                                 |
| Agreement on version and features                                             | host and client   | in this repository                                 |
| Shape of replies and notifications                                            | engine            | directly, and the host checks every message in use |
| Spelling of values, one test for each rule                                    | engine            | directly, and the host checks every message in use |
| Refusing what it cannot do or does not know (engine rule 12)                  | engine            | through the host                                   |
| Token required (14)                                                           | engine            | directly. Separate engines only                    |
| Ending an old host's sessions (15)                                            | engine            | directly. Separate engines only                    |
| Ending a session whose connection drops (16)                                  | engine            | directly                                           |
| Answering pings during a run (17)                                             | engine            | directly. Separate engines only                    |
| Refusing a request without a session, and a repeated `close` (13)             | engine            | directly                                           |
| Ignoring unknown fields in `hello` and names in `accepts`                     | engine            | directly                                           |
| Saved work kept apart by project key, with one session at a time (11)         | engine            | through the host                                   |
| Engine rules 1 to 8, and 10 (9 cannot be tested from outside)                 | engine            | through the host                                   |
| Session contract                                                              | client and engine | through the host and `remoteSession`               |

An engine still checks **meaning**: an unknown node, port or component, a value it cannot read,
a missing capability. Those are ordinary `rejected` or `unavailable` results and not protocol
errors.

**These refusals are a safety boundary.** In restricted Enso, hiding a control in the page
prevents nothing. The host checks only the shape of a request, and a `setExpression` or `source`
request has a valid shape. What stops arbitrary code from running is that the engine refuses it.
That is why rule 12 is tested, and why it is tested by sending the forbidden requests.

The conformance command starts its own host. A separate engine is put behind its proxy, and
Enso is mounted in it. A mounted engine has no address or token, so "directly" means a channel to it
without the host. The three rows marked for separate engines do not apply to it. The others
do.

### Host rules

_Rules 2, 9 and 11 are provisional, and so are parts of 1, 7, 8 and 12. See [What is provisional](#what-is-provisional)._

Tested once, in this repository. They are in the host's core, and so hold in the page as well, unless a rule says
otherwise.

1. **Slots.** At most `limits.sessions` sessions are open on an engine. Another gets
   `busy` until a slot is free **and** its cleanup has finished. `hello` and
   `saved-source` need no slot. A session whose page has dropped keeps its slot until it is resumed or given up.
2. **Close wins.** A `close` during its own `open` cancels it, and so does the end of the connection, `dropped` included.
   That token never opens or resumes again. An `open` can be cancelled only until the host has answered it.
   An `opened` makes a session, which rule 11 keeps after a drop. After `consent` or an error there is no session to keep.
   **Open:** when the cleanup after such a `close` counts as confirmed, and what the page is told about the `open`. Slices 4,
   8 and 21 settle it. See [What is provisional](#what-is-provisional).
3. **One write at a time.** A second write during a write gets `conflict`, with the newest
   state the host has. It is not forwarded. An upload with `files/add` is a write here, whether it comes first or second.
   This lasts until the first write is **answered**, and says nothing about a run
   that goes on after that. So with an agreed asynchronous commit, whose answer comes before its run ends, the next write
   and a `cancel` are forwarded and the engine decides what becomes of the run. `cancel` is never a write. The
   [execution model design](#the-execution-model-design) confirms or changes this.
4. **Progress is relayed.** Notifications pass to the page at once, or as soon as its channel is
   [ready](#notifications), also during a write, and the host never answers in their place. A `state` during an `open`
   or a write is answered from the newest state that the engine has sent, pushed ones included, because an engine that
   does one thing at a time may not answer. At any other time it is forwarded.
5. **Other reads during an `open` or a write** do not reach an engine that allows only one session,
   because it may be unable to answer until the run ends. The host checks slots first, so another
   page gets `busy` at once and not a timeout. `hello` is answered from the last copy. `discover`
   gives a retryable `unavailable`, and `preview` gives `conflict`. `saved-source` for the project
   that is running gives the text in the newest state, and for any other gives `busy`.
6. **Validation.** Requests are checked against the schema, the session's active features and the
   size limit before forwarding, and replies and notifications before they are passed on. Values are then checked with
   `parseValue` and `parseComponent` _(typed values)_. If a value is at fault, the message for the user names the node, the
   argument and the reason, and never the value. An invalid reply becomes
   `engine_failed`, which ends the session. There are two exceptions, as the
   [compatibility rules](#compatibility-rules) say: an invalid reply to `discover` becomes `unavailable`, and one to
   `preview` becomes `rejected`. Neither puts the project in doubt, so the session stays open. With the features of
   [slice 13](#13-features-from-70), `resolve` follows `discover`, and `files/add` follows `preview`. An invalid pushed state
   ends the session with `gone`.
7. **Idle.** A session unused for 15 minutes is closed, with `gone` and the reason `idle`. Only the page's requests count
   as use. `state`, `resume`, pushes and pings do not. The
   time does not run during an `open` or a write. It is counted in ticks, with a [limit by the clock](#a-limit-by-the-clock).
   A host in the page has no idle limit, because it saves no engine for anyone else.
8. **Write limit.** An `open` or a write may take 15 minutes, or the time set for that engine in
   its registration, counted in ticks and with a [limit by the clock](#a-limit-by-the-clock), which is the larger of the
   setting for that limit, an hour unless it is changed, and that time.
   After that the host answers `engine_timeout` and sends `close`. v0's idle
   timer has the same effect today, because it runs during a write. Without a limit, a stuck
   engine would leave the card pending for ever, and Studio does not let the user switch
   projects while a card is pending. Pings do not replace it. An upload with `files/add` has 2 minutes. After that the host
   answers `engine_timeout` too, but the session [stays open](#errors) and no `close` is sent.
9. **Cleanup.** The host holds the slot of a session that it closes until the engine confirms the `close`. `session_closed`
   in reply counts as confirmed, because an engine gives it only [once its cleanup has finished](#engine-rules). No other
   error does. The page's own `close` is answered with `{}` once the engine has confirmed, or after 10 seconds with
   `engine_timeout`. From then on, an `open` that needs this slot gets `busy` until the cleanup has finished, whichever kind
   of engine it is. Who says so differs:
   - **A mounted engine.** The host keeps the slot and goes on waiting, and answers the `busy` itself. If the engine's
     `close` fails, before or after the 10 seconds, the host tries it again as `transport.mjs` does now: once by itself, 10
     seconds after the failure, and then whenever an `open` asks for the slot.
   - **A separate engine.** After the 10 seconds the host closes the connection, which ends the session as well. No
     confirmation can come any more, so the host lets go of the slot, and passes the next `open` on. The engine answers
     that with `busy`.

   If an engine of either kind ends its connection before it has confirmed, the page's `close` gets `engine_failed`, unless it
   has already been answered with `engine_timeout`. It is answered once. Either way the host lets go of the slot, and
   [engine rule 16](#engine-rules) gives the `busy`.
10. **Identity.** The host sends an ID in `X-Studio-Host` when it connects to a separate engine, new each time it starts.
11. **Reconnection.** The host keeps a session whose owner has dropped for 30 seconds, counted in ticks and with a
    [limit by the clock](#a-limit-by-the-clock). It keeps the reply to the last write until the next one, whether or not it
    was sent, because it cannot know that a reply arrived. One channel owns a session, and a valid `resume` replaces it at
    any time. See [When a connection drops](#when-a-connection-drops) and [One channel owns a session](#one-channel-owns-a-session).
12. **Pings.** The server's part pings every WebSocket, and the core sends `alive` to the page. See
    [Keeping a connection alive](#keeping-a-connection-alive).

### Engine rules

_Rule 8 is provisional, and so are parts of 11, 13 and 16. See [What is provisional](#what-is-provisional)._

Checked by the conformance suite, with the limits stated under
[What cannot be proven](#what-cannot-be-proven).

1. **Revision guard.** A different graph ID or base revision returns `conflict` and
   changes nothing.
2. **Outcomes** mean what the table under [Edits](#edits) says. If the engine cannot tell
   which one happened, it answers `engine_failed` and ends the session.
3. **History.** One committed edit is one undo step. With nothing to restore, `undo` and
   `redo` return `unchanged`. Every `commit`, `source`, `undo` or `redo` that is `committed`
   raises the revision by exactly one.
4. **State version** rises on every readable change, including metadata at the same
   revision. The engine sends a `state` notification for each change that no reply carries. Until an asynchronous commit
   is agreed, no such state shows an edit that is not answered yet.
5. **Preview agrees with commit.** What preview refuses, commit refuses, for the same reason, so a
   caller may commit without a preview. Preview refuses everything that can be known without evaluating.
6. **Reading never runs user code.** This covers `hello`, `state`, `discover`, `preview`
   and `saved-source`. A later feature that must, such as `resolve`, which replaces the live argument choices of v0,
   adds its own method and needs consent.
7. **Commands and discovery** behave as in [Meaning](#meaning).
8. **Close** may arrive during a write or an `open`. It ends the session once that work can stop, and
   is safe to repeat. **Open:** what the engine does with an `open` that it was still working on, and how rule 13 applies
   while no session is open yet. Slices 4, 5 and 8 settle it. See [What is provisional](#what-is-provisional).
9. **Own limits.** An engine should bound its own work and restore the document. The host's
   write limit is the backstop.
10. **Several sessions.** An engine that allows more than one must answer reads for one session
    while another is writing. One that cannot must declare one session. Otherwise a long run in
    one tab would make another look disconnected.
11. **Saved work** is kept by project key and project ID. A new key opens the project as it
    first was. **The same project** means the same key and the same project ID. In Studio that is a project opened again from
    the same page and, once [slice 22](#22-the-project-key-across-a-reload) has landed, from the same tab after a reload.
    Another tab has [another key](#open), and until slice 22 a reloaded page has one too. **One session at a time** works on the
    same project. While a session has it open, or its cleanup has not finished, another `open` of it gets `busy`, also when a
    slot is free. **Open:** whether this begins when the engine receives the `open`, and when `consent`, a refusal or a
    cancellation releases it. [Slice 5](#5-reference-engine-and-protocol-conformance) settles it. See
    [What is provisional](#what-is-provisional).
12. **Refusals.** The engine itself refuses what it does not support or recognise, however the
    request reached it. The suite sends each command whose capability is absent, `source` when
    `code` is not `draft`, unknown node, port and component IDs, a value that cannot be read, and
    one command more than `limits.commands`. Each must be `rejected` with the state unchanged.
    Discovery with an unknown ID must be `unavailable`.
13. **Without a session.** Any request except `hello`, `open`, `saved-source` and `close` on a connection
    that has no open session gets `session_closed`. It never opens one. `close` on such a connection
    succeeds or gives `session_closed`. **Either answer to a `close` means that the cleanup has finished.** An engine that is
    still cleaning up, after an earlier `close` or because it ended the session itself, answers only then.

A separate engine has more duties. The third applies to a mounted engine too, with a channel in place of the socket:

14. **Token.** A handshake without the right token is refused with HTTP 401, before there is a WebSocket. No message is
    ever read from a caller without it.
15. **Meant for one host.** When an `open` needs a slot and none is free, the engine ends sessions
    that belong to a different `X-Studio-Host` ID and uses theirs. It first sends each of them `gone` with the reason
    `taken` and a clear message, such as "Another Studio has started using this engine." An ID alone never ends a session
    in any other case. If two running Studios share one engine, the second can take the first
    one's session when slots run out, so each needs its own engine.
16. **A lost connection ends its session**, as `close` does, with or without a close code. The slot is free once the work
    has stopped, and an `open` before that gets `busy`. That `open` comes on a new connection, so an engine that still cleans
    up has to accept one and answer its `hello` and its `open` meanwhile, also if it allows only one session. This recovers the
    slots of a host that crashed at once. An engine does not wait for a host to return.
17. **Pings during a run.** An engine answers every ping frame at once, evaluation included, and never leaves one waiting
    for a run to end. Libraries answer by themselves as long as the engine does not block the thread or event loop that
    serves the connection. An engine that computes in Python therefore runs its work in another thread, or in another
    process if the work holds Python's interpreter lock for long. A cancel will need the same. This is the rule that a
    simple engine breaks most easily, so the author guide has it at the start and shows the pattern:

    ```python
    async def commit(edit):
        # The event loop stays free, so the library goes on answering pings.
        return await asyncio.to_thread(evaluate, edit)
    ```

### Profiles

An engine that declares nothing would pass every test by skipping it. The suite therefore
reports which profiles an engine meets, never just "passed":

| Profile | Requires                                                                                                |
| ------- | ------------------------------------------------------------------------------------------------------- |
| Core    | `hello`, `open`, `state`, `close`, `discover`, `preview`, errors, and a project with at least one node. |
| Editor  | Core, with `createSource`, `append`, `configure`, `rename`, `connect` and history.                      |
| Results | Core, with `execution` and at least one result.                                                         |
| Code    | Core, with `code` set to `draft`.                                                                       |

Core alone is a read-only viewer. An engine that replaces Enso needs all four, or the
first three if it has no text.

**Passing conformance** means that no rule failed, the profiles required of that engine are met,
and its report equals the expected one. The expected report of each engine in this repository is
a committed file that lists every rule as passed, not applicable or unproven. A rule cannot then
slip from passed to unproven unnoticed.

| Engine                 | Required profiles                                                                     | From     |
| ---------------------- | ------------------------------------------------------------------------------------- | -------- |
| Reference projects     | What each declares: together, all four                                                | slice 5  |
| Python                 | Core, Editor and Results                                                              | slice 10 |
| Real Enso, editing on  | Core, Editor, Results and Code                                                        | slice 12 |
| Real Enso, editing off | Core and Results, with `append` and `configure` proven and every other refusal tested | slice 12 |
| Enso in CI             | Core, with its other rows as its expected report lists them                           | slice 12 |
| Bike                   | Core, Editor, Results and Code, from inside the page                                  | slice 19 |
| Structured             | Core and Editor, from inside the page                                                 | slice 19 |

At the freeze, the Python engine, both modes of real Enso, Bike and Structured must pass.

## Preview

The engine answers `preview` with the planner that `commit` uses. A duplicate name,
unknown component, bad literal, cycle or incompatible connection must be refused here.
An evaluation failure cannot be. Commit plans again and stays the authority.

For Enso this means running `plan` and then the syntax-tree rewrite in `prepareEdit`, and
discarding the text. `plan` already refuses a duplicate name on `create`. The rewrite is
what refuses one on `rename`, so both are needed.

The client answers without a request only when no engine knowledge is needed: the edit is
already stale, a write or a Code draft is in progress, the capability is absent, the
request is too large, or the session is closed or reconnecting. `src/enso-session.ts` applies some of these on top of the
browser planner, which this removes.

**A commit is not previewed first.** Session rule 2 lets a caller commit without a preview, and incomplete calls do.
Today Enso's adapter plans the edit in the page, so it refuses a bad one before it sends anything or asks for consent.
Over v1 the plan is in the engine. The client sends the commit once, and the engine refuses it with the same reason
as its preview. Two things follow:

- A refused commit shows as `pending` for one round trip. Nothing is evaluated or saved.
- If the user has not agreed to run code yet, they may be asked about an edit that the engine then refuses.

The client could send a `preview` first and avoid both, at the cost of one more round trip for each edit. That is an
option and is not proposed here.

The rule itself holds, but the comment on `SessionCore.commit` also says that a refused commit "sends nothing". See
[Wording to follow](#wording-to-follow).

Previews cost a round trip on loopback. They run when a form is submitted or a connection
menu opens. `targets` already returns previews in bulk, so a drag makes one request. Slice
12 records the time on a real engine.

## Client behaviour

_Rules 7 and 10 are provisional, and so is a part of 4. See [What is provisional](#what-is-provisional)._

`remoteSession` returns a `SessionCore`, which `createStudioSession` wraps like any other. It generalises the state
machine in `src/enso-session.ts` and keeps `DraftSession` for Code. It is given a function that opens a
[channel](#the-channel), and knows nothing of sockets.

1. **Order.** A state is applied only if its graph ID matches and its version is higher
   than the one held, whether it came in a reply or was pushed.
2. **During its own write** the client publishes no state but the one in the write's own reply, or in its `outcome`.
   Otherwise a push could overtake the commit reply and publish the new graph while `pending` is still set, which the
   session contract forbids. It keeps the newest one and applies it once the write has settled, because nothing asks
   again and a `rejected` reply carries no state. This lasts through a reconnection. If the write ends as `unknown`,
   the kept state is thrown away, because it may hold the edit.
3. **Identity.** `state.graph` keeps its object identity when neither the revision nor its
   metadata changed.
4. **Writes** are sent once and never retried. If a reply is lost, the client reconnects and asks for the
   [outcome](#when-a-connection-drops) before anything else, and `pending` stays set meanwhile. If it learns the outcome,
   the user notices nothing. If it cannot, the outcome is `unknown` and the connection becomes `lost`. This holds for
   `commit`, `undo`, `redo` and `source` alike. An upload is `rejected` instead. The state keeps the last confirmed
   document, `pending` clears, and submitted Code stays as a draft. Reopening shows what the engine saved. A write that is
   refused because the connection was already lost is `rejected`, since nothing was sent.
5. **One write at a time, shown at once.** `pending` is published before `commit`, `undo` or `redo` returns its
   promise, and not when the reply arrives. For Code, `draft.status` becomes `pending` in the same way. Until the
   reply is processed, every other write, `preview` and `discover` answers `conflict` and sends nothing. Two history
   steps can therefore never overlap. Session slice 5 found that an overlap can bring back a later edit before a
   waiting call. The [host](#host-rules) enforces the same limit for any other client.
6. **Reads.** A failed `discover` gives a retryable `unavailable`, and a failed `preview`
   gives `rejected`. Neither ends the session, unless the error says it is closed. The reply to a read that nobody waits
   for any more is ignored.
7. **Reconnecting.** A dropped channel does not end the session by itself, and neither does one that the client
   abandons because it is silent or answers with a null `id`. The client keeps `connection: "open"`, tries for 15
   seconds, with a [limit by the clock](#a-limit-by-the-clock), and then says `lost`. If the project is closed before
   that, the limit in rule 10 applies instead. A project that has not opened yet has no session to come back to, and
   [offers **Retry**](#when-a-connection-drops). Meanwhile
   `discover` gives a retryable `unavailable`, and `preview` and every new write are `rejected` with "Studio is
   reconnecting. Try again in a moment.", because nothing is sent. `gone`, a
   `session_closed`, any error whose session is `closed`, any error to the `hello` or `resume` of a reconnection, and a
   channel that reports `ended` all mean `lost` at once, with the message if there is one. That includes a separate engine
   that has stopped. v0 needed up to five seconds to notice, and one failed poll ended the session. A channel that ends before its
   `resume` is answered is not such a case. It is only [one attempt that failed](#when-a-connection-drops). A `lost` state
   keeps the draft of Code, the cards that wait and every value that was not submitted.
8. **Code.** Every v1 engine is treated as unable to abandon running Code, as Enso is today
   (session rule 8). Cancel belongs to the execution model.
9. **Consent.** When the session's `runsUserCode` is true, the client asks before the first
   write, and after a `consent` reply. A session is open in the first case, and not in the second. The wording is
   Studio's and includes the engine's name.
10. **Close** ends the session for the user at once, and the client finishes the rest by itself. It drops the replies to
    reads, sends `close`, waits for the reply, and only then closes the channel with `ended`, because it hears nothing
    after that. If the client is reconnecting, or the channel drops before the reply, it goes on reconnecting, resumes and
    sends `close` then, without asking for `outcome` or `state`. An attempt whose channel ends before the `resume` is
    answered is followed by the next one, as in any [reconnection](#when-a-connection-drops). This ends in one of three
    ways:
    - **The cleanup is confirmed.** The host answers the `close` with `{}`. The slot is free, and the next `open` cannot get
      `busy` because of this session.
    - **The client no longer has the session, or never had it.** The `hello` or `resume` of a reconnection is answered with an
      error, a `gone` comes, the `close` is answered with an error, or the channel reports `ended` after its `open` or `resume`
      has been answered. A channel that ends in any way while its `open` still waits counts too, because no reply ever gave
      this client the session. The client stops trying, and closes any channel that it has with `ended`. It cannot tell which
      of these is so, and does nothing more about it:
      - The session has ended, or there never was one, because its `open` was [cancelled](#host-rules) or was answered with
        `consent` or an error that did not arrive. A cleanup may still run.
      - The host had already answered the `open` with `opened`, and that reply was lost with a channel that `dropped`. The host
        [keeps that session](#when-a-connection-drops) for 30 seconds and then cleans it up.
      - Another page has [taken the session over](#one-channel-owns-a-session), and it lives on with that owner.

      The next `open` goes ahead at once. It can get `busy`, with **Retry**, for as long as that session holds the slot, or has
      the [same project](#engine-rules) open.
    - **The time runs out**, 15 seconds after the call, or an hour after it [by the clock](#a-limit-by-the-clock) if that
      comes first. That is the only limit once a project is closed. What was left of a reconnection's own time no longer
      counts, so the attempts go on until then, and the time does not start again if the channel drops again. The client
      gives up, and closes any channel that it has with `ended`.
      The next `open` goes ahead. It can get `busy`, with **Retry**, because the host may still keep the session for the rest
      of its 30 seconds, or be cleaning it up.

    What else holds for a close:
    - **A project can be left before it has opened.** What the client does then depends on how far it had come:
      - **No `open` was sent**, because the channel still connects, or `hello` is unanswered or was answered with an error.
        There is nothing to close. The client closes the channel with `ended` and does not reconnect, and the next `open`
        does not wait. It cannot get `busy` because of this project, which has claimed no slot. A late reply to `hello` does
        not send the `open` of a project that was left.
      - **The user is asked about saved code**, after an `open` that was answered with `consent`. An `open` was sent, but
        [no session exists](#open) and no slot is claimed. The client does the same, and the next `open` can expect the same.
        A late answer from the user does not send the second `open`.
      - **The `open` was answered with an error.** The client has nothing to close and does the same, and the next `open` does
        not wait. But the slot can still be held. After `engine_timeout` or `engine_failed`, the engine may have opened a
        session that has to be [cleaned up](#host-rules). The host ends it after the time limit, an invalid reply or a
        `runsUserCode` that contradicts `hello`, and an engine whose connection ends does so [itself](#engine-rules). Until
        the cleanup has finished, the next `open` can get `busy`, with **Retry**.
      - **The `open` still waits.** Leaving sends `close`, as described above, and that [cancels](#host-rules) the `open`.
    - **While the user is asked before a first write, the session is open.** Leaving then is a close like any other.
    - An edit that the close interrupts resolves with `unknown`, because the engine may still save it (session rule 10). An
      upload resolves with `rejected`.
    - The next `open` of **any** entry on the same engine waits until one of the three has happened. Slots belong to the
      engine, so waiting for each entry alone would let two entries of a single-session engine race and get `busy`. A project
      that is itself left while it waits never sends its `open`.
    - On a healthy connection, the next project waits for the engine's cleanup, for up to about 10 seconds. Resuming in order
      to close can make it wait for up to 15. Without it the host would hold an engine's only slot for its 30 seconds after
      every such switch, although most connections should be back within one. This is one rule for every engine, also where
      another project would find a free slot.
    - A project that is already `lost` has given up its session. The client closes any channel that it still has with
      `ended`, sends nothing, and no `open` waits. That `open` can get `busy` as after the third ending. If it came from
      **Reopen**, Studio [tries again by itself](#waiting-for-an-earlier-session).
    - When the page itself goes, it sends nothing and waits for nothing. The browser normally closes the connection with a
      code that says so.

**What this repairs.** Today a conflict that only Enso's server can see ends the session, because the page cannot
fetch the newer version (#108). With v1 the reply carries it. The client publishes it, answers `conflict` and stays
open. A write whose reply was lost also no longer needs a reopen, as long as the session itself is not lost. It is lost if
the host or the engine has gone, and also if the time for reconnecting runs out, in ticks or [by the
clock](#a-limit-by-the-clock).

### Unsaved text when a session is lost

A session can end with text that was never submitted: it expired while the page was away or idle, or the engine has gone.
The owner decided that such text stays on screen, so that it can be submitted again after reopening. `main` keeps it in
sight only until then. Its banner asks the user to switch projects in **File** and come back, and that asks whether to
discard the text and does so. From [slice 14](#14-switch-studio-to-v1) on, for every backend:

- **Reopen** is in the banner of a lost project, and opens the same project in the same place. It skips the question about
  discarding, because it throws nothing away. The question about [saved code](#open) still comes if the engine asks it. If
  the old session is still in the way, Studio [says so and tries again by itself](#waiting-for-an-earlier-session).
- **The unsaved text is shown with the reopened project**, with **Copy** and **Dismiss**. It holds the whole draft of
  Code. For each card that waits, and each name, expression, value, list or condition that was changed and not submitted,
  it holds the step, the component, the argument and the value as text.
- **Nothing is put back or submitted by itself.** The reopened project can differ from the one that the text was written
  for, because an edit whose outcome was unknown may have been saved. A waiting card refers to its producer by an ID that
  no rule keeps from one opening to the next. The user decides.
- **It stays until the user dismisses it.** A reopen that fails does not lose it, and neither does reopening twice or
  choosing another project meanwhile. It is on screen whenever this project is, open or not. If a later session of the
  project is lost with other unsaved text, that is added and replaces nothing.
- It extends the section **Last saved Code**, which already offers text to copy when a project cannot open. It lives in
  the memory of the page, and leaving the page asks first, as today. A reload loses it, also once a tab
  [keeps its project key](#the-project-key-across-a-reload).

### Waiting for an earlier session

_Provisional. See [What is provisional](#what-is-provisional)._

After a lost connection the host can keep the old session for about 30 seconds, and then the engine cleans up. Until that is
done, the project that **Reopen** asks for gets [`busy`](#errors), even on an engine with free slots. From
[slice 14](#14-switch-studio-to-v1) on, the user does not have to press anything again:

- Studio shows the message that came with the `busy`. It adds that an earlier session of this project usually ends within
  about 30 seconds, and that Studio tries again by itself. The page cannot tell whether its own old session is in the way
  or a project in another tab, so it does not promise a time.
- **The message changes once that time has clearly passed.** It then says that the engine may be in use elsewhere, such as in
  another tab. Studio goes on trying.
- It sends the `open` again every two seconds, until the project opens, an attempt gets another error, or the user leaves the
  project.
- **A `consent` reply suspends the attempts**, and Studio asks the user about running saved code. If they agree, it sends the
  `open` with their answer and goes on as before, and a later attempt does not ask again. If they decline, the attempts end,
  as at any opening that is declined. An answer that comes after the user has left the project sends nothing.
- **An attempt whose channel drops or ends before the project has opened** ends the attempts and offers **Retry**, as at
  [any opening](#when-a-connection-drops).
- **Only `busy` is repeated.** It says that nothing has started. Other errors that can be retried, such as `engine_timeout`, can
  come after saved code has run. They offer **Retry**, as at any opening.
- From [slice 22](#22-the-project-key-across-a-reload) on, the first `open` of a project after a reload does the same, if the
  tab [kept its key](#the-project-key-across-a-reload).
- Any other `open` that gets `busy` offers **Retry**, as before.

### The project key across a reload

_Provisional. See [What is provisional](#what-is-provisional)._

Until [slice 22](#22-the-project-key-across-a-reload) a reload behaves as on `main`: every page starts with new keys, and a
remote project opens as it first was. From that slice on, a tab keeps the key of each entry in the browser's session
storage, which belongs to one tab and outlasts a reload. The reason for it concerns remote projects. Whether Bike and Structured
keep their keys too, once [slice 19](#19-bike-and-structured-over-v1) has moved them to v1, is
[still to be decided](#22-the-project-key-across-a-reload).

- **After a reload the project is the [same project](#engine-rules) to the engine.** The user chooses it in **File**, as
  today, and it opens with the edits that the engine still holds. While the old session has not ended and cleaned up, the
  engine says `busy`, and Studio [tries again by itself](#waiting-for-an-earlier-session).
- **The user is asked before saved code runs again**, by the rules for [consent](#open). An answer given before the reload
  does not count. Without consent nothing starts, and the last saved Code is shown if the engine can supply it.
- **File → Start afresh** opens the project as it first was. It asks first, because the edits can then no longer be reached
  from Studio. It closes the project like any other that is left, replaces the key in the storage with a new one, and opens
  the entry with that. It is also there when the project could not open or the user declined to run its code, because a
  reload no longer helps then. Only an entry whose key is kept offers it, and shared code does not ask which engine that is.
- **A duplicated tab gets a new key**, and opens the project as it first was. The first tab keeps its key and its edits, also
  when it is reloaded while the duplicate is open. That is the guarantee. **How it is kept is open.** A duplicate begins with
  a copy of the storage, and so of the key. The starting point is the browser's Web Locks, which Studio already uses when it
  saves projects: a page holds a lock named after its key for as long as it lives. A lock shows that a key is in use. It does
  not show which tab had the key first, and a tab that reloads lets go of its lock.
  [Slice 22](#22-the-project-key-across-a-reload) settles it in a real browser. If no mechanism keeps the guarantee, that
  comes back to the owner.
- **This is not saving.** The key only finds what the engine still holds. Enso keeps the last confirmed code of up to eight
  recently edited projects in memory, and none of it once its server stops. After that the same key opens the project as it
  first was, and the page cannot tell. Studio therefore goes on calling it a temporary project, and never says that work is
  saved or restored.
- What was typed and not submitted does not survive a reload. Leaving the page asks first, as today.
- **If the page cannot use the session storage**, it keeps the key in memory, and a reload behaves as on `main`. Studio says so
  to the user, and not silently. This is the only fallback that is settled. Any other that weakens the
  [guarantee](#what-is-provisional) needs the owner's approval, such as one for a browser that has the storage and no locks.

### Changes to the session contract

**Accepted by the owner on 30 December 2026** (decision 1): changes 1 to 5 and the three under [Wording to
follow](#wording-to-follow). Changes 6 to 8 were approved with the session spec. Slices 1 and 7 deliver them, apart from
change 4, which comes earlier, with typed values slice 5.

Each is made once for all backends, in the slice shown. The session interface was built while this spec was in review,
and the last column says what `main` has now.

| #   | Change                                                                                                                                                                                                            | Reason                                                                | Slice          | On `main`                                                                                                                                                                                                                                                       |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `rejected`, `SessionState` and `WorkflowSnapshot` gain optional `diagnostics`. `expectFailure` in the contract suite has to [change with it](#changes-this-spec-asks-of-the-session-spec).                        | Structured problems reach the canvas.                                 | 1              | **In part.** `SessionState.diagnostics` exists as a node ID and a message, for failed steps only.                                                                                                                                                               |
| 2   | `GraphPort` gains optional `shape`.                                                                                                                                                                               | Cards need it without steps or results.                               | 1              | Not yet. `typeName` was added, which only words the type on screen.                                                                                                                                                                                             |
| 3   | `Step` gains `kind`, and `result` becomes optional. `tone()` in `syntax.ts`, `stepGraph` in `sdk/src/step-graph.ts` and `sessionCards` in `cards.ts` use `kind`, and `stepResults` skips a step without a result. | A missing result is not invented. `InputBinding.kind` stays required. | 1              | Not yet. In a project with a `document`, cards already take the result from `results`, but its kind and colour still come from `Step.result`. A backend with a failed step has to invent one and mark the step `blocked`, as `sdk/src/lenient-backend.ts` does. |
| 4   | `SessionCapabilities` gains `setValue`.                                                                                                                                                                           | `setValue`, and `setInput` with a value, have no capability.          | Typed values 5 | Not yet.                                                                                                                                                                                                                                                        |
| 5   | `hold` in the contract suite allows `fail` to be missing.                                                                                                                                                         | Only an engine in this repository can fail on cue.                    | 1              | Not yet. A fixture can leave out `hold`, but not `fail` alone.                                                                                                                                                                                                  |
| 6   | A failed `discover` does not have to publish `lost`.                                                                                                                                                              | A brief fault should not end a session.                               | 7              | **Holds**, in session rule 3. Enso's adapter still ends the session on an HTTP error, and not on a failed fetch.                                                                                                                                                |
| 7   | A server-reported Code conflict clears on discard.                                                                                                                                                                | v1 supplies the newer state.                                          | 7              | **Holds.** The contract allows it. Enso's adapter keeps the conflict, only because v0 cannot supply the newer document.                                                                                                                                         |
| 8   | A fixture declares whether a failed evaluation `rejects` or `commits`. Three tests have a second form for `commits`.                                                                                              | An engine that commits a failure could not pass otherwise.            | 1              | **Done.** `failedEvaluation` in the fixture, and session rules 4 and 8.                                                                                                                                                                                         |

#### A gap in the shared card

This is a further difference between `main` and what this spec assumed. It is in the shared UI and not in the contract,
so it is not one of the eight changes.

- `sessionCards` in `src/features/workflow/cards.ts` builds each card from a step of the `document`. Without a
  `document` it builds them from the graph alone, and passes on neither `results` nor `diagnostics`.
- `step-view.tsx` draws the result area, and the diagnostic in it, only for a card that has such a step.
- The Inspector reads the same card. On a project that runs steps it says "Result unavailable", whatever the session
  holds. For such a card without a `label` it also shows the raw `type` of the first output and ignores `typeName`.
- The same cards drop the `expression` of a node. The card offers the expression field, and the Inspector shows an
  expression, only for a step of the `document`. An engine without Code that sends `expression`, or offers
  `setExpression`, would pass conformance and show nothing. No required profile of the Python engine needs it. The owner
  decided to leave this part open for now ([question 45](#raised-by-the-rework)). It concerns only the expression of the
  node itself. The `expression` value of an [argument](#arguments) is shown by its widget on every card.
- `immutableGraph` in `sdk/src/session.ts` copies named fields only. It keeps `typeName` on outputs and drops it on
  inputs, which nothing reads today. Change 2's `shape` has to be added to that copy in slice 1.

No backend on `main` has results without a `document`, so nothing shows this today. The reference project
"Structured with results" would be the first, in slice 14, and then the Python engine. That engine has no
Code but must meet the Results [profile](#profiles), and [slice 16](#16-a-second-language-in-studio-and-the-freeze)
requires it to work with no change under `src/` or `sdk/src/`. The conformance suite would not notice, because it does
not look at the canvas.

[Slice 1](#1-session-contract-additions) closes the gap, once for every backend. Changes 2 and 3 alter the same code
there, an in-memory backend is enough to prove it, and every later slice can then rely on it. A project that runs nothing,
such as Structured, goes on showing no result area. It also makes true what `sdk/README.md` says today, that results
and diagnostics show on every card.

#### The three rule changes that this spec asked for first

An earlier draft said that changes 6, 7 and 8 had to be recorded in the session spec before that was approved. They
were. The owner approved them on 24 December 2026 with that spec, which lists them at the end of its
[approved decisions](2026-12-23-studio-session-design.md#approved-decisions). The merged text:

- **Change 6**, rule 3: "A backend that treats this as the end of the session publishes `connection: "lost"` first. It
  does not have to, because a brief fault should not end a session. The session then stays open and the same query can
  be sent again."
- **Change 7**, session slice 3: "A backend that can supply the newer document may clear such a conflict on discard. The
  contract therefore does not distinguish the two kinds." With v1 there is no need to.
- **Change 8**, rule 4: "A backend may instead commit an edit whose evaluation failed. The new document then has
  diagnostics and no result for the failed steps." It adds that steps which the failure does not affect keep their
  results. Rule 8: "A late **rejection** of superseded Code still shows no diagnostic or log. A run that commits is a
  confirmed outcome even if some steps failed. It is published with its diagnostics, which belong to the document and
  not to the newer draft."

The three tests with a second form are in the suite. For `commits` they are "commits a write whose evaluation failed,
until it is undone", "commits superseded Code that failed and keeps newer text free of its reason" and "commits running
Code that failed after a discard, with its reason until it is undone".

#### Changes this spec asks of the session spec

These are changes 1 to 5, which the owner has accepted. None alters a contract rule or what a backend does today. Each
adds to or loosens a type, so
the [interface](2026-12-23-studio-session-design.md#the-interface) in the session spec is amended when slice 1 lands.
Typed values slice 5 adds change 4 before that. Change 1 also loosens the contract suite, as explained below the table.

| #   | Current text                                                                                                                                   | Proposed text                                                                                                                                                                                                                                                                                                                                                                               |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `StepDiagnostic { nodeId: string; message: string }`. In the state: "Why steps of the confirmed document have no result. Never about a draft." | `StepDiagnostic { severity?: "error" \| "warning"; message: string; nodeId?: string; portId?: string; range?: TextRange }`. "Problems with the confirmed document. An error that names a step says why it has no result. A warning never replaces a result. Never about a draft." `rejected` and `WorkflowSnapshot` gain `diagnostics?` of the same type. An absent severity means `error`. |
| 2   | `GraphPort { id; type; typeName? }`                                                                                                            | Adds `shape?: "table" \| "scalar"`.                                                                                                                                                                                                                                                                                                                                                         |
| 3   | `Step { …; result: Preview }`                                                                                                                  | `Step { …; kind: "table" \| "scalar"; result?: Preview }`                                                                                                                                                                                                                                                                                                                                   |
| 4   | `SessionCapabilities` lists ten actions, from `createSource` to `delete`.                                                                      | Adds `setValue?: Availability`, for setting a value in place on a node or an input.                                                                                                                                                                                                                                                                                                         |
| 5   | In the suite: `hold?(): { release(): void; fail(): void }`                                                                                     | `hold?(): { release(): void; fail?(): void }`. Without `fail`, the tests that need it are skipped and listed.                                                                                                                                                                                                                                                                               |

**Change 1 needs the contract suite changed too.** `expectFailure` in `sdk/src/session-contract.ts` checks a failure
that was committed. It requires **every** diagnostic to name a node in the graph, and that node to have no result. A
warning beside a healthy result, or a problem with the whole document, would fail it. It has to apply those checks only to
errors that name a node, and require at least one of them. Two related checks change in the same way: `affected` counts
every node with a diagnostic as touched by the failure, and three tests expect no diagnostics at all, where they should
expect those that were there before: the two that undo a failure, and the one that submits Code again after a
superseded run. Slice 1 changes all of these with `expectFailure`.

#### Wording to follow

The approved session contract needs three more small changes, which the owner has accepted. None changes what a backend
does today, and none is one of the eight changes above.

- **Session rule 2** says that one write runs at a time. That a waiting backend shows it **before the call returns** is
  only implied. The SDK README says to publish `pending` first. Proposed addition: "A backend that has to wait publishes
  `pending` before `commit`, `undo` or `redo` returns its promise."
- **The contract suite** checks this for `commit`, and only the Enso adapter's own tests check it for history. Slice 7
  adds a test for undo and redo, for every backend that makes them wait.
- **The comment on `SessionCore.commit`** says: "Refuses whatever `preview` refuses, for the same reason, and sends
  nothing." Proposed: "Refuses whatever `preview` refuses, for the same reason, and saves and evaluates
  nothing." See [Preview](#preview).

Slice 7 makes the two wording changes together with its test.

## Registering engines

```sh
STUDIO_ENGINES='[{
  "id": "python",
  "url": "ws://127.0.0.1:8123",
  "entries": [{ "label": "Python tables", "project": "tables" }],
  "allowUserCode": false,
  "writeLimitSeconds": 900
}]'
STUDIO_ENGINE_TOKEN_PYTHON=…
```

- The File menu lists **entries**, each an engine with one of its projects. `project` can be
  left out to use the default, and must be if the engine lists none. An entry naming a project
  that `hello` does not list fails to open, with a message saying so.
- Labels come only from here, because the menu is drawn before any engine is contacted.
- The page receives the ID, label and project. The host receives the rest.
- The token variable is the ID in capitals, with hyphens changed to underscores.
- IDs must be unique. `enso` is reserved for the built-in registration, which `ENSO_BIN` and
  `ENSO_IDE_ROOT` still switch on with no change for existing users.
- `allowUserCode` and `writeLimitSeconds` are optional, with the defaults shown. A `writeLimitSeconds` above an hour is
  honoured in full on a machine that stays awake and whose clock runs normally, because the
  [limit by the clock](#a-limit-by-the-clock) for an `open` or a write is the larger of the setting for that limit, an
  hour unless it is changed, and that figure. After a sleep or a clock set forwards, that limit can still end the edit.
  The owner decided this in [question 53](#raised-by-the-reviews).
- With nothing configured, the build has no remote entries, as now.
- Bad configuration stops Studio at start and names the entry.

`src/studio-providers.ts` lists every entry of the File menu. The entries that it takes from `providers` in
`src/projects.ts` become a loop over the configured ones, all using `remoteSession` inside `createStudioSession`.
`lastConfirmed`, which shows saved Code when a project cannot open, uses the method `saved-source`.
A list fetched while Studio runs was considered. It needs an asynchronous menu and a
deployed host, and there is no such host yet.

**Who starts a separate engine?** The user does, as they would a database. The host starting
it from a configured command was considered. That would make the host responsible for
finding runtimes, restarts and orphaned processes on every platform. It can be added to the
registration later.

## Where the engine runs

| Option                                | For                                                                  | Against                                                                                                         |
| ------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Inside Vite only                      | No change.                                                           | A Python or C# engine cannot run inside Vite.                                                                   |
| Separate process, called by the page  | The host does nothing.                                               | Every website can try the engine's port, and the page would have to hold its token. No one place owns sessions. |
| **Separate process, behind the host** | One origin, one trust check and one owner of sessions. Any language. | Relaying messages has to be specified and maintained.                                                           |

Enso stays mounted in Vite for now, over a channel in memory. Its shutdown is tuned to Vite's lifecycle and
well tested. Moving it out later needs only its registration to change. A production host is
separate work. Bike and Structured run in the page, from [slice 19](#19-bike-and-structured-over-v1).

**The endpoint.** The host listens for the HTTP server's `upgrade` event, on the development server and the preview
server alike, and takes only addresses under `/api/engines/`. Vite uses the same event for its own reload connection.
In the version used here, 8.4.2, its listener leaves connections with another path alone. Node has no WebSocket server of
its own, so the host needs the package `ws`. It becomes a dependency of the server's part and never reaches the browser.
When Vite stops, it closes every connection to a page before it calls a plugin's own shutdown. A page therefore learns of
it from the dropped connection and not from a message.

### The proxy

| Matter                 | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Connections            | One to the engine for each connection from a page, made at its `hello` and kept for the session. After a `resume` the page's new connection takes over the engine's old one, and the page's old one is [detached](#one-channel-owns-a-session).                                                                                                                                                                                                                                                                                |
| Handshake              | To the engine: `Authorization` and `X-Studio-Host`. No cookie, no `Origin` and nothing else from the page. Redirects are not followed.                                                                                                                                                                                                                                                                                                                                                                                         |
| Methods                | Only those in the [table](#methods), and those of features the host knows. The host removes from `hello` and `accepts` any version or feature it cannot carry.                                                                                                                                                                                                                                                                                                                                                                 |
| IDs                    | The host gives each request an ID of its own towards the engine, and answers the page with the page's.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Requests               | Read whole and validated, then sent on. The limit is the smaller of the engine's `requestBytes` and the host's 1 MiB. A feature that needs bytes or a larger size declares both, and the host then allows them for that method only.                                                                                                                                                                                                                                                                                           |
| Replies                | Up to 64 MiB, read whole and validated. A reply whose ID the host does not know, or knew and gave up on, is ignored.                                                                                                                                                                                                                                                                                                                                                                                                           |
| Notifications          | Validated and relayed at once. The host keeps the newest state. While the page's channel is `busy`, one state waits, and a newer one replaces it.                                                                                                                                                                                                                                                                                                                                                                              |
| Other messages         | A request from an engine, an array or a message that is not JSON-RPC is `engine_failed`.                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Deadlines              | Reads and `close`: 10 seconds, then the host answers `engine_timeout`. `open` and writes: the engine's write limit, 15 minutes unless configured. `files/add`: 2 minutes, and the session stays open. `outcome`: as long as the write it asks about. Making the connection: 10 seconds. How the first three are measured across a sleep is said under [A limit by the clock](#a-limit-by-the-clock).                                                                                                                           |
| Page's connection ends | Once there is a session, only the one that owns it counts. `ended`: the host closes the session. `dropped`: it keeps the session for 30 seconds, with a [limit by the clock](#a-limit-by-the-clock). Either one [cancels](#host-rules) an `open` that is not answered yet. After `consent` or an error there is no session to keep. A write continues. A read is left to finish and its reply is dropped. From [slice 17](#17-an-asynchronous-commit-on-the-reference-engine) on it is cancelled, where the feature is agreed. |
| Leaving during a write | The page sends `close`, or its channel reports `ended`. The host stops waiting for the write and sends `close`. [Host rule 9](#host-rules) says when the slot is free. A `dropped` is not leaving, and the row above applies.                                                                                                                                                                                                                                                                                                  |
| Engine's end           | The host sends the page `gone`, with the engine's own message if it sent one. Requests that are waiting get `engine_failed` first.                                                                                                                                                                                                                                                                                                                                                                                             |
| Engine's 401           | `engine_refused`, in reply to `hello`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Host stops             | It sends `close` for each session, waits up to 5 seconds, and exits. It does not stop an engine process that it did not start.                                                                                                                                                                                                                                                                                                                                                                                                 |

## Security and trust

The boundary is unchanged: one trusted user on one machine.

**What loopback does not give.** Any program on the machine can reach a loopback port,
including one run by **another user** of that machine. A website can also reach it through
the browser unless the server checks `Host` and `Origin`.

**From the page to the host.** The checks in `transport.mjs` move to the WebSocket handshake, and are stricter in effect,
because they are the only ones:

- **A WebSocket has no preflight.** A browser sends the handshake to any address for any website, and CORS does not apply.
  Every website the user visits can therefore attempt a connection to Studio's port. Nothing but the server's own check
  stops it.
- The host checks each handshake before it accepts it. The peer is `127.0.0.1`, `Host` is the exact address and port, and
  `Origin` is exactly Studio's own. A browser always sends `Origin` on a WebSocket, and a page's code cannot change it. The
  first check stops other machines, the second DNS rebinding, and the third other websites. A handshake
  without an `Origin` is refused too.
- A refused handshake is answered with HTTP 403 and never becomes a WebSocket. No message is read from it.
- The first message must be a valid `hello` with a session token, within five seconds.
- After that, a message is trusted because of the connection it came on. The handshake is checked once.
- These rules, and those of reconnection, are tested in this repository and not left to an engine.

The browser does not tell a page why a handshake was refused. A page opened at `localhost` in place of `127.0.0.1` would
see only that it cannot connect. Studio therefore checks its own address before it connects, and says which one to open.

**From the host to a separate engine.**

- The address comes only from configuration and must be `ws` on `127.0.0.1` with an explicit
  port. The page can choose an engine ID and nothing else.
- The host sends a bearer token of at least 32 characters in the `Authorization` header of the handshake, and refuses to
  start without one. A process may set that header, unlike a page.
  The engine must refuse a handshake that lacks it with 401, and must listen only on `127.0.0.1`.
- The token matters more than it did over HTTP. A website can attempt a WebSocket to the engine's port directly, and an
  engine's author may not think of checking `Origin`. No website has the token, and a browser cannot send it. It also stops
  other programs and users from calling the engine
  directly. It does **not** stop a program that imitates the page to the host, which is
  possible today.
- The token never reaches the page, the build output or a log.

**Within the page** there is no boundary. The host's core runs there with the engines it serves, for its session rules
and not for protection.

**Running user code.** For Enso, `STUDIO_ENSO_EDIT=1` still permits free editing, only on the
development server at `127.0.0.1`. The preview server always restricts it.

A separate engine has no such switch unless Studio provides one. The owner approved
`allowUserCode` in its registration, false by default. If `hello` says `runsUserCode` and it is
not set, or the host is the preview server, the host answers `not_allowed` and does not open.
This relies on the engine telling the truth. It protects against surprise and not against a
hostile engine, which the user has already chosen to run.

**Untrusted content.** Every reply and notification is validated. Labels, documentation, messages and cells are
shown as text.

## How each backend relates

| Backend          | Relation to v1                                                                                     | Tests                                                                                                |
| ---------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Enso             | Over a channel in memory, mounted in Vite. The page reaches it over a WebSocket.                   | Conformance on a real engine locally. In CI, partly simulated. See [Enso in CI](#enso-in-ci).        |
| Python, C#       | Over a WebSocket, behind the proxy.                                                                | Conformance.                                                                                         |
| Bike, Structured | Until slice 19 in process, implementing `SessionCore` directly. After it, over v1 within the page. | The session contract directly until then, and served by the reference engine. After it, conformance. |
| Read-only sample | In process, for good.                                                                              | The reading half of the session contract.                                                            |

After slice 19 every editable backend reaches the canvas through `remoteSession`, so one session implementation serves
them all, and v1's rules are exercised by the two built-in projects each time someone uses them. The canvas cannot tell
the difference, before or after.

Until then the reference engine serves Bike and Structured in tests. That gives two quite different engines without
inventing a third.

## Conformance

### Three layers

1. **Messages.** Every reply and notification in the run is checked against the published schemas, and so is
   every request the suite sends. Values are then checked by the [spelling rules](2026-12-24-typed-values-design.md#spelling), and
   **each rule is a test of its own**, the four that need code included. A failure names the rule, the node and the
   argument. An author then meets a badly spelled value in a test run, and not as a lost connection in Studio. A rule for a
   kind of value that the engine never sent is unproven.
2. **Protocol.** Raw requests check the rows marked engine in
   [Who enforces what](#who-enforces-what). For each command with a sample, the suite performs it
   and checks the "After it commits" column against the new graph. For each discovery context
   it checks the answer against the graph.
3. **Session.** `readingContract` and `editingContract` from `@analytics-studio/sdk/session-contract` run through the
   host and `remoteSession`, and again with it wrapped in `createStudioSession`. They are not copied.

A new backend has to pass two suites, as the [SDK guide](../../../sdk/README.md#how-to-add-a-backend) describes: this
contract, and the shared interactions in `e2e/session.spec.ts`, which run through the File menu. The third layer covers
the first. [Slice 14](#14-switch-studio-to-v1) covers the second. The interactions need a backend with wires.

### Running it against any engine

```sh
pnpm conformance path/to/engine.json
```

```json
{
	"url": "ws://127.0.0.1:8123",
	"tokenVariable": "STUDIO_ENGINE_TOKEN_PYTHON",
	"project": "tables",
	"allowUserCode": false,
	"writeLimitSeconds": 900,
	"onFailure": "commits",
	"expected": "expected-report.json",
	"samples": {
		"createSource": {
			"component": "Read table",
			"name": "a",
			"values": [{ "kind": "string", "value": "orders" }]
		},
		"append": {
			"producer": "a",
			"component": "Take",
			"name": "b",
			"values": [{ "kind": "integer", "value": "2" }]
		},
		"configure": {
			"node": "b",
			"changes": [
				{ "argument": "count", "value": { "kind": "integer", "value": "3" } }
			]
		},
		"connect": { "target": ["b", "table"], "source": "customers" },
		"swapInputs": {
			"first": ["joined", "left"],
			"second": ["joined", "right"]
		},
		"slow": {
			"producer": "a",
			"component": "Wait",
			"name": "c",
			"values": [{ "kind": "integer", "value": "5" }]
		},
		"failing": {
			"producer": "a",
			"component": "Take",
			"name": "d",
			"values": [{ "kind": "integer", "value": "99" }]
		}
	},
	"cannotApply": {
		"setInput omitted": "No component has an optional input."
	}
}
```

Values are _(typed values)_, and `{ "output": "a" }` stands for a connection to the output of the step called `a`. An
engine that accepts several commands in one edit adds a `batch`, a list of samples like these.

An engine with editable Code adds two different valid texts, and with `failing` a third that fails:

```json
{
	"code": ["a = read orders\n", "a = read customers\n"],
	"failingCode": "a = read nothing\n"
}
```

- The command starts its own host, which applies `allowUserCode` as Studio does. An engine that runs
  user code answers `not_allowed` without it, and so could never prove the Code profile.
- A file for Enso has `"mounted": "enso"` in place of `url` and `tokenVariable`.
- `expected` is optional for an outside engine. If given, any difference from it is a failure.

Names stand for IDs, which the suite looks up. They can be nodes from an earlier sample or, like
`customers`, nodes that the project opens with. The author writes no JavaScript.

There is **one sample for each row** of the command table, since one capability can cover several.
`setValue`, for example, has separate samples for a node, an input's value and an empty input. A
row without a sample is reported as unproven, because not every engine has a suitable node. A
capability that is declared with **no** proven row is a failure. A profile is met only if every
row its capabilities cover is proven or is listed in `cannotApply` with the author's reason.

The suite forms `rename`, `delete`, undo and redo by itself. `bypass` needs a sample, because an
engine may allow it only on some nodes, as Bike and Structured allow it only on a filter. `batch`
is needed only if `limits.commands` is above 1, and the texts only if Code can be edited.

`slow`, lasting at least five seconds, and `failing` are optional. They allow the tests of
`close`, a lost connection and a ping during a write, of reads during another session's write, and of a failed evaluation.

`"slowOpen": true` is optional too, beside `project`. The author declares with it that opening this project takes at least
five seconds. It allows the tests of a `close` during an `open`, and of two `open`s that overlap.

**A slow run must not lose the session.** For a separate engine the suite's host pings every second during `slow`, and not
every five, so that five seconds are enough to show it. An engine that cannot answer until its run ends misses two pings
and loses its session, and the suite says which rule that breaks and where the guide explains it.

### What cannot be proven

The report lists each rule as passed, failed, not applicable or **unproven**, by name. It never
hides an unproven rule in a total. From outside an engine:

- Without `slow`, "close during a write", "a repeated `close` during the cleanup", "several sessions",
  "a lost connection ends its session" during a write, and "pings during a run" are unproven. Holding back a
  reply does not help, because by then the engine has finished.
- **One session at a time on the same project** ([rule 11](#engine-rules)) shows only on an engine that allows several
  sessions. For an engine that allows one, the report lists it as not applicable: the host answers `busy` before the engine is
  asked. For an engine that allows several, it is tested while a session has the project open. That it also holds until the
  cleanup has finished is listed separately, and is unproven without `slow`. That only one of two overlapping `open`s
  proceeds has a line of its own too. An engine that opens quickly may never show two that overlap. The line is then
  unproven, unless `slowOpen` makes them overlap. An engine that allows one session, such as Enso, cannot show it, and its
  report lists that line as not applicable. That saved work is kept apart by key is tested on every engine.
- What an engine does with a `close` during an `open` ([rule 8](#engine-rules)) shows only if its `open` is slow. Without
  `slowOpen`, that part of the rule is unproven.
- Without `failing`, the outcome of a failed evaluation is unproven.
- **That an engine pushes a change** is unproven for most, because nothing outside can make its metadata change. If it does
  push, the suite checks each state. A change that it can read with `state` and was not pushed is a failure.
- "Reading never runs user code" is only partly provable: the suite can see that nothing it can
  read has changed.
- `engine_failed` when the state is uncertain, and an engine's own time limits, are always
  unproven. The guide tells authors to test them.

Slots, the host's part in a `close` during an `open`, one write at a time, the write limit, idle expiry, reconnection and
relaying are not on this list. They belong to the host, which is tested here.

### Skips in the session contract

The contract suite may skip a test for three reasons only, and reports which:

1. The capability is absent.
2. The fixture lacks a hook, such as `fail`.
3. The fixture declares the other of two permitted behaviours: `abandonsCode`, or whether a failure
   rejects or commits. The test for the declared behaviour then runs instead.

Over v1, `abandonsCode` is always false, even for Bike, because the client treats every engine as
unable to abandon Code. The execution model design may change that with cancel.

**Lost replies.** Any reply over v1 can be lost, and a fixture for `remoteSession` can hold back or drop one between
the host and the client, whatever the engine. To lose one it drops the channel **and** refuses the client's attempts
to reconnect, because otherwise the client learns the outcome. It therefore always supplies `hold` and `lose`. That
turns on three tests, which require `unknown` and never `rejected` or `conflict`. Those for a commit and an undo are
never skipped over v1. The one for Code is skipped only where the first reason applies, as for the two Structured
[reference projects](#reference-engine), which have no Code. Supplying `lose` also makes the suite expect `unknown`
from a write that `close` interrupts.

**`affected` is checked in both layers.** The session suite checks session rule 11 only for the edits that a fixture
supplies and for one `create`. The protocol layer checks it for every command that has a sample.

### Reference engine

The reference engine serves a `SessionCore` as a v1 engine, using the real host code. It has
four projects:

- **Structured**, using the real `StructuredGraph`. No Code and no execution.
- **Structured with results**, the same with a small fixed evaluator, which commits failures. This
  covers an engine that runs but has no text, which no present backend does.
- **Bike**, using the real parser, planner and `WorkflowSession` with the test evaluator in
  `src/test/bike-fixture.ts`. Code, execution and history. It rejects failures.
- **Bike that commits failures**, the same with an evaluator that returns a snapshot with a missing
  result and a diagnostic. This covers a failure in an engine with Code.

`main` has two more small backends that could help: `sdk/src/lenient-backend.ts`, which has Code and commits failures,
and `src/test/number-session.ts`, the complete example in the SDK guide, without Code, results or wires. Slice 5 may
serve them where they save new code. The four projects above stay the ones that have to pass.

**Tests can act on it.** A hook makes it change its metadata, end a session, stop answering pings and drop its connection,
so that pushes and drops are proven somewhere. [Slice 17](#17-an-asynchronous-commit-on-the-reference-engine) adds an
asynchronous commit.

**Loading.** Node cannot run these files directly. Its built-in type stripping refuses the
constructor shorthand in `structured.ts`, `session.ts`, `draft.ts` and `incomplete-calls.ts`, and it does not resolve
imports without an extension or `@/` paths. The Bike fixture also imports Vitest. So:

- The reference engine is bundled by Vite's server build, into an ignored directory, before the
  tests start it. In-process tests need no bundle, because Vitest already resolves these.
- The Bike evaluator moves out of the fixture into a file without Vitest, which both use.
- As its own process, it takes the suite's `hold`, `release`, `fail` and the hooks above as messages over the pipe
  between Node parent and child processes. They are never part of the protocol or reachable over
  a socket.
- `server/engine/` is loaded by plain Node with Vite's configuration, as `server/enso` is today.
  It, `sdk/src/engine-host/` and `sdk/src/protocol/` therefore use only syntax that Node can strip, and import with full
  `.ts` names. A test imports them with plain Node.

It is a test double, so it lives under `src/test/`, where it can use Bike's code. What serves a session as an engine is in
the SDK, because the app needs it from slice 19. A lint rule already stops
application files from importing anything under `src/test/`. The reference engine is a separate process that only the test
configuration registers, so it appears in the File menu only in browser tests. That use is deliberate: it proves the real
menu, host and canvas with no Enso installed. From slice 19 the ordinary menu has two engines over v1, Bike and
Structured, and they take over that part. The reference engine stays for what those two cannot show: results without Code,
committed failures, faults on cue, and a separate process.

Serving our own sessions through our own client could hide a shared mistake. The raw requests,
the outside schema validator and the Python engine guard against that.

### Enso in CI

Less of Enso can be tested in CI than its size suggests. `projectGraph`, `editSource` and
`appendMethod` all load Enso's own syntax tools from an IDE checkout, which CI does not have.

- **CI proves** the host, routing, `plan`, discovery, history and rollback decisions in
  `openProject`. Its engine session, result reader and **syntax tools** are passed in, and
  simple stand-ins supply them. The hand-copied orchestration in `src/test/enso-double.ts` is deleted. Today that copy
  can drift from the server without a test failing, and it does not simulate a rollback that fails.
- **CI does not prove** the source map, the rewrite, the duplicate-name check on rename,
  evaluation or real results. They are reported as skipped.
- **On a machine with Enso**, the conformance suite and `e2e/enso.spec.ts` run with editing off
  and on, `src/enso-engine.test.ts` and `e2e/session.spec.ts` run with it on, and the results go in the PR. The engine
  has to be one that Studio can open. Newer builds do not start yet
  ([#77](https://github.com/jdunkerley/analytics-studio/issues/77)).
- **By hand**, before v0 is removed, three fault cases from
  [session slice 3](2026-12-23-studio-session-design.md#3-enso-adapter-and-test-double) are repeated: engine lost during
  an edit, a second write during a run, and close during a run. The fourth, a state check during a
  long run, no longer occurs, because nothing polls. In its place the page's connection is dropped during a run, and the
  edit has to end with its real outcome.

## Failure handling

| Failure                                                                     | Behaviour                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Engine not running                                                          | "Could not reach _label_" with **Retry**. Other projects are unaffected.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Studio opened at the wrong address                                          | Studio says which address to open, before it connects.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| No common version, or a different draft                                     | The project does not open. The message says which side is older. There is no **Retry**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| All sessions in use, or this project in another                             | Message and **Retry**, as now. After **Reopen**, Studio [tries again by itself](#waiting-for-an-earlier-session).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Saved code would run                                                        | The user is asked. If they decline, nothing starts, and the last saved source is shown if the engine can supply it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Edit refused by planning                                                    | `rejected` from preview or commit. Nothing ran.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Evaluation fails                                                            | `rejected` with the document restored, or `committed` with a diagnostic. The engine chooses.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Rollback uncertain                                                          | `engine_failed`, and the connection is `lost`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Stale edit                                                                  | `conflict` with the newer state, which the canvas shows. The user's text is kept.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Page's connection drops                                                     | The client reconnects within 15 seconds. A write that was running ends with its real outcome, and then the client takes the newest state. New edits are refused meanwhile with a reason. A project that has not opened yet offers **Retry** instead.                                                                                                                                                                                                                                                                                                                                                                          |
| Page is reloaded or closed                                                  | If the browser's Close frame arrives, the session ends at once, and its slot is free as soon as the engine has cleaned up. If none arrives, the slot is held for 30 seconds more. Until it is free, a reloaded page gets `busy`, with **Retry**, but only if the engine has no other free slot. From [slice 22](#22-the-project-key-across-a-reload) on it gets `busy` for the same project on every engine, and Studio [tries again by itself](#waiting-for-an-earlier-session). Where the browser gives the page no storage for the tab, the project then still opens as it first was, and Studio says so.                  |
| Page's connection stays open and goes silent                                | The client abandons it after about 15 seconds and resumes on a new one, as above. The host lets go of the old one, even if it still looks alive.                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| The machine sleeps, or a tab gets hardly any ticks, for longer than an hour | A connection that had not dropped is still used, or replaced by a new one that resumes the session. The [limit by the clock](#a-limit-by-the-clock) takes effect with the next tick. The host ends a session that has not been used for that long, and one with an edit that has run for longer than its own limit, which is an hour or the engine's write limit if that is longer. The edit is then `unknown`. If the connection had dropped before, it is `lost`, a waiting edit is `unknown`, and the host ends the session. The slot is free once the engine has cleaned up. A project that waits for a close goes ahead. |
| A project is left while Studio reconnects                                   | Studio resumes in order to close it, for up to 15 seconds after it was left, and the next project on that engine waits. If the close is not confirmed, an engine with one slot can answer `busy`, with **Retry**, until that session has given up the slot.                                                                                                                                                                                                                                                                                                                                                                   |
| A project is left and the engine cleans up slowly                           | The next project on that engine waits, for up to 10 seconds. After that its `open` goes ahead, and an engine with one slot answers `busy`, with **Retry**, until the cleanup has finished.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| It cannot reconnect, or the session has ended                               | The connection is `lost`. A waiting edit is `unknown`. The card keeps its value, with "Your change may have been saved." Reopening shows what was saved. While the old session has not finished, Studio says why it waits and for roughly how long, and [tries again by itself](#waiting-for-an-earlier-session). A waiting upload is `rejected`.                                                                                                                                                                                                                                                                             |
| Engine stops, or its connection drops                                       | The host says `gone` at once. The connection is `lost`. A waiting edit is `unknown`, and a waiting upload is `rejected`. Results become stale and drafts stay readable.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Engine or host hangs                                                        | Found by pings within about 15 seconds, and then as above.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Another Studio takes the engine                                             | The connection is `lost`, with the message "Another Studio has started using this engine."                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Session unused for 15 minutes                                               | The connection is `lost`, with a message that says why. Reopening continues from the saved work.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| A read fails once                                                           | The menu or form explains and can try again. The session stays open.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| An upload is not confirmed in time                                          | The upload is `rejected`, the previous value stays, and the user can choose the file again. The session stays open. If the session is lost meanwhile, the upload is `rejected` as well, and the connection is `lost`.                                                                                                                                                                                                                                                                                                                                                                                                         |
| Invalid reply                                                               | As in [Compatibility rules](#compatibility-rules). The console names the method and field, never the value.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| A badly spelled value in a state                                            | The connection is `lost`. The message names the node, the argument and the reason.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| A session ends with unsaved text                                            | The text [stays on screen](#unsaved-text-when-a-session-is-lost), also beside the reopened project, until the user dismisses it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| An `open` or a write never ends                                             | After the write limit, `engine_timeout`. A session is then `lost`, and a project that was opening offers **Retry**. Until the engine has finished its cleanup, an `open` gets `busy`.                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Host restarts                                                               | The page cannot resume, because the new host does not know the session, and shows `lost`. The engine has ended the session, because the old host's connection closed.                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

## Migration

1. v1 is added beside v0. v0 stays at `/api/studio` over HTTP. For Enso both share one set of session slots, so an old tab
   and a new tab can never run two engines.
2. The UI keeps using v0 until the remote session, Enso's v1 methods and every feature then on
   `main` are ready.
3. One PR switches the File entries to `remoteSession`. To go back, revert that PR. No saved data
   changes.
4. After the owner has used it with a real engine, a later PR deletes v0.

There is no fallback switch. Client and server ship together, so the only mixed case is a tab left
open across an upgrade. An old tab then gets a 404, which it reports as a lost connection.

**The planners stay in `src/` until v0 is removed.** The UI no longer stands in the way of asking the server: since the
session work every caller awaits `preview`. But v0 has no preview operation, and both the browser and the server use the
planners today. Adding one to a protocol that is about to go would be wasted work. Slice 15 moves them to `server/enso`.

## Dependencies

### What it builds on

Everything that this spec waited for is on `main`. The first draft was written against open pull requests, which have
since merged:

| Work                                                                                                                                                                                                                                                                                                                      | State                                                                                                             | Gives this spec                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Session spec](2026-12-23-studio-session-design.md), epic #82                                                                                                                                                                                                                                                             | Approved on 24 December 2026 and delivered in twelve slices. Closed.                                              | `SessionCore`, `StudioSession`, capabilities, the contract and interaction suites, and one File menu                                                                                                           |
| [#71](https://github.com/jdunkerley/analytics-studio/pull/71)                                                                                                                                                                                                                                                             | Merged                                                                                                            | Session slice 1: the contract and the Structured adapter                                                                                                                                                       |
| [#75](https://github.com/jdunkerley/analytics-studio/pull/75)                                                                                                                                                                                                                                                             | Merged. It carries [#72](https://github.com/jdunkerley/analytics-studio/pull/72), which was closed in its favour. | Session slices 2 and 3: `restored`, `sourceSession`, the Bike fixture, the remote state machine and the rules for Code that cannot be abandoned                                                                |
| #96 to #98, and #100 to #105                                                                                                                                                                                                                                                                                              | Merged                                                                                                            | Session slices 4 to 12: the interaction suite, incomplete calls in the SDK, `unknown`, `sources` and `actions`, diagnostics on the card of a project with a `document`, and the end of the old editing surface |
| [#74](https://github.com/jdunkerley/analytics-studio/pull/74), [#76](https://github.com/jdunkerley/analytics-studio/pull/76), [#78](https://github.com/jdunkerley/analytics-studio/pull/78), [#79](https://github.com/jdunkerley/analytics-studio/pull/79), [#80](https://github.com/jdunkerley/analytics-studio/pull/80) | Merged. #70 is closed.                                                                                            | Paged search, component metadata, live choices, CSV files, conditions and the blank project                                                                                                                    |

Still open, and related:

| Issue                                                           | Relation                                                                                                                                                                                                                                                                                          |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #81                                                             | What the Enso backend needs. This spec is its group 6, apart from packaging, and the tested refusals of group 7. The commands of its group 1 need no change to v1, which already has them.                                                                                                        |
| #108                                                            | v1 brings the newer state with a conflict, and the outcome of an edit whose reply was lost. A reopen is still needed if the session itself is lost: because the host or the engine has gone, or because the time for reconnecting has run out, in ticks or [by the clock](#a-limit-by-the-clock). |
| #77                                                             | Newer engine builds do not open. Runs on real Enso need an older one until then.                                                                                                                                                                                                                  |
| [#99](https://github.com/jdunkerley/analytics-studio/issues/99) | A focus fault in the shared argument fields. Fixed on 25 December in #115. Typed values slice 2 waited for it.                                                                                                                                                                                    |

### What the merged session work changes here

- **Discovery** has two more contexts, `sources` and `actions`, an optional `producer` on a component, and `insertable`
  and `typeName` on ports. They are in the draft [messages](#messages) now.
- **`SessionCore` has live choices.** It has `controls`, `argumentForm` and `state.controlVersion`. An earlier draft
  left open whether it would. v1's base has no method for them. The typed values epic replaces them with
  `resolve` before this one starts, and [slice 13](#13-features-from-70) carries that to v1.
- **Cards without a `document` show no results or diagnostics.** This spec assumed that they do. See
  [A gap in the shared card](#a-gap-in-the-shared-card).
- **`SessionFiles` is about saving a project** in the browser. A remote engine supplies none. It has nothing to do with
  a file that is an argument's value.
- **Rules for Code** affect only `remoteSession`, unless running Code must be abandoned. That needs
  cancel on the wire.
- **One state machine.** Slice 6 moves it out of `src/enso-session.ts`. Typed values slice 5 changes that file first.

### Component picker and widgets (#70)

All of #70 landed on v0, as this spec assumed. Live argument controls travel in `/discover`, a
file is sent with an edit as `application/octet-stream`, `/open` takes `blank`, and `/status` answers with a control
version. [protocol.md](../../protocol.md) describes each.

- Slices 3, 11 and 12 no longer wait for a gap. They all change `server/enso`, so they take turns with each other, and
  with the two [follow-up epics](2026-12-24-typed-values-design.md#follow-up-work). The typed values slices that change it
  come before them.
- `src/enso-conditions.ts` builds Enso syntax in the browser. That is the same leak
  this feature removes. Typed values slice 9 gives it a neutral form and deletes it.
- `server/enso/project-data.mjs` reads CSV with `src/import-table.ts`, which the page also uses. Slice 15 has to give it
  a home that both may import.

### Typing the SDK before the client

The [typed values spec](2026-12-24-typed-values-design.md) and the [engine protocol spec](2026-12-24-engine-protocol-design.md)
meet in one decision. It is number 11 in the typed values spec: **type the SDK before the
protocol's client is built?** The owner answered it on 30 December 2026: **yes**. This section says
the same, word for word, in both specs.

- **The protocol has typed values from its first draft.** Its spec is amended with the table and features under
  [What this requires of v1](2026-12-24-typed-values-design.md#what-this-requires-of-v1). Its string encoding is
  gone, and so is its slice 9. The other slices keep their numbers.
- **The owner has since answered the other 28 decisions of the typed values spec too**, and the two questions that the
  answers raised, on the same day, and accepted every recommendation. The owner approved both specs as a whole on that day
  too, after Council's approval. If the typed values spec changes later, the protocol spec follows in
  [one place](2026-12-24-engine-protocol-design.md#what-comes-from-the-typed-values-spec).
- **There are three pieces of work, and not one epic.** The typed values epic comes first. The design of the
  [execution model](2026-12-24-engine-protocol-design.md#the-execution-model-design), a document that does not exist
  yet, is written in parallel with it. The protocol epic follows.
- **Two follow-up epics are committed as well.** They run beside the protocol epic, which does not wait for them:
  `nested-connections` first, after the typed values epic, and then `browse-files`. They have
  [a list of their own](2026-12-24-typed-values-design.md#follow-up-work). Only one part of them is in the order below, a
  short design that is needed before v1 is frozen.

**The combined order.** "V" is a slice of the typed values spec and "P" a slice of
the protocol spec. "E1" is the approval of the first part of the execution model design, and "E2" of the rest. "N" is the
approval of the short design for `nested-connections`. Work in the
same stage can run in parallel unless a note says otherwise. The session slices, #70 and the fix of
[#99](https://github.com/jdunkerley/analytics-studio/issues/99) are done and no longer appear.

| Stage | Work                              | Notes                                                                                                                                                                                                          |
| ----- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | V1. E1                            | V1 needs the approval of the typed values spec. E1 needs no slice. It can take until the end of stage 4.                                                                                                       |
| 2     | V2, then V3, V4. V5, then V6      | V2 needs V1, V3 needs V2, and V4 needs V3. V5 needs V1. V6 needs V3 and V5.                                                                                                                                    |
| 3     | V7, then V8, V9, V10, V12. V11    | V7 needs V6. V8 needs V4 and V7. V9, V10 and V12 need V7. V11 needs V4 and V9. V7, V9, V10 and V12 change `server/enso`, so they take turns.                                                                   |
| 4     | V13, then V14                     | V13 needs only V1, and can go earlier. It takes turns with the others that change `server/enso`. V14 needs all of V.                                                                                           |
| 5     | P1, P3, P6, P11                   | All need E1 and the approval of the protocol spec. P1 needs V1 and V5. P6 follows V5, because both change Enso's client. P11 follows P3, because both change `server/enso`.                                    |
| 6     | P2, then P4, then P5, P20, P21    | P2 needs P1 and V1. P4 needs P2 and P3. P5, P20 and P21 need P4.                                                                                                                                               |
| 7     | P7, then P8, then P10, P17        | P7 needs P5, P6, P21, V5 and V6. P8 needs P7 and P20. P10 and P17 need P8, and P17 needs E1.                                                                                                                   |
| 8     | P12, then P13, then P14, then P15 | P12 needs P8, P10, P11, P17 and V7. P13 needs P12, V9, V11 and V12. P14 needs P13. P15 needs P14 and the owner's own use of it.                                                                                |
| 9     | P18, P19, P22. E2, N              | P18 needs P15. P19 needs P10, P14 and V6, and the limit that the owner sets after P4. P22 needs P14. E2 needs E1, and N needs the approval of the typed values spec. Both can be given at any time after that. |
| 10    | P16                               | P16 needs P10, P15, P17, P18, P19, P22, E2 and N.                                                                                                                                                              |

By need alone, P3 and P11 wait for no slice of the typed values spec, and the client waits only for V1, V2, V3, V5 and V6.
The owner put the whole typed values epic first. That also keeps the two epics from changing the same files at once.
P9 does not exist. Nothing in this order waits for something in a later stage.

## Slices

Each is one PR, passes `pnpm verify` and `pnpm e2e`, and is tracked as a sub-issue. Slices 1 to 8 and 10 to 16 keep the numbers
that they had before the rework, because the typed values spec refers to them. There is no slice 9 any more. Slices 17 to 22
are new. **The numbers are not the order.** The order is in the
[table above](#typing-the-sdk-before-the-client) and in the [picture below](#order).

This document is approved. None of them starts before the first part of the
[execution model design](#the-execution-model-design) is approved as well. No slice before 14 changes what a user sees.

**Every slice that changes or settles a [provisional](#what-is-provisional) rule brings that to the owner as an amendment to
this spec**, whether or not its criteria say so again. A slice that builds on such a rule does not merge until the owner has
approved that amendment.

### 1. Session contract additions

Needs typed values slices 1 and 5. Contract changes 1, 2, 3 and 5, for the backends that exist, with the change to
`expectFailure` that [change 1 needs](#changes-this-spec-asks-of-the-session-spec), and [the gap in the shared
card](#a-gap-in-the-shared-card). Typed values slice 5 has already brought change 4. Change 8 is already on
`main`, with its tests and a small in-memory backend with
Code that commits failures (`sdk/src/lenient-backend.ts`).

- [ ] Bike and Structured pass the suite.
- [ ] A step without a result shows "Result unavailable" on the card and in the Inspector, keeps its colour, and
      does not make other results absent.
- [ ] A session with `execution`, `results` and `diagnostics` but no `document` shows the result of each step, on the card
      and in the Inspector. A failed step shows its diagnostic in both places instead. An in-memory backend without Code
      proves it through the shared canvas.
- [ ] A warning, and a diagnostic without a node, reach the state and never replace a result.
- [ ] `expectFailure` accepts both of those beside an error that names a node. It still fails a backend that gives no such
      error, or that keeps a result for the step it names.
- [ ] The three tests of change 8 still pass, without an invented result in the in-memory backend. A broken one fails.
- [ ] Existing screens are unchanged.

### 2. Schema, meaning and conversion

Needs 1 and typed values slice 1. Schemas for requests, replies and notifications, examples, the author guide, and
`convert.ts` with `sourceSteps`. Values are typed from the start.

- [ ] Every message here has a named definition and an example, in the right file.
- [ ] The author guide covers every method, notification, command, capability, discovery context and descriptor field, with
      no reference to SDK source. It has the spelling of every kind of value, with an example. It says that a `file` may be
      sent only under `argument-files`.
- [ ] It says at the start, and prominently, that an engine must stay responsive while it evaluates, and shows the pattern
      for Python. It warns as prominently that one badly spelled value in a state loses the connection.
- [ ] It says that an argument's `expression` value is shown by its widget in every project, and that this is separate
      from a node's own `expression`, which shows only with Code.
- [ ] Zod and Ajv agree on every example and on the mutation test. Python's `jsonschema` agrees on
      every example, including the growing unions.
- [ ] A C# type generator has been run, with its result recorded, including how it treats growing unions.
- [ ] A changed schema without regenerated files fails CI.
- [ ] Unknown fields fail in requests and pass in replies and notifications, at every depth. `hello` accepts them in both
      directions. A known tag with a bad payload fails in a growing union.
- [ ] An error has an integer `code`, and a notification with an `id` fails. So does a request whose `id` is outside its
      [range](#messages-in-json-rpc).
- [ ] Type tests run in both directions, through `convert.ts`.
- [ ] Converting a component to SDK form and back changes nothing, including where a choice and a node share a name.
- [ ] Unknown widgets, previews, severities, shapes and reasons for `gone` become their fallback.
- [ ] The compressed size that validation adds to the browser is recorded.

### 3. Move session ownership into the host's core

Needs no other slice. A move only: `sdk/src/engine-host/` takes ownership, limits, idle expiry and cleanup from
`transport.mjs`, which keeps what is about HTTP. v0 uses it.

- [ ] Every `transport.test.mjs` test passes with its assertions unchanged.
- [ ] The ownership code exists once and names no engine.
- [ ] It imports nothing from Node, uses no DOM type, and takes its timers from outside. Plain Node can load it.

### 4. The v1 host

Needs 2 and 3. The channel and its in-memory pair, and the host's core on it: JSON-RPC, `hello`, features, validation,
errors, the write limit and relaying. It also measures what the channel will cost Bike, because
the form of the channel can still change here. `resume`, `outcome` and the 30 seconds for which a session outlives its page
are [slice 21](#21-reconnection), with the tests of a laptop that sleeps. Until that lands, the host ends a session whose
channel is `dropped`, as it does for `ended`.

- [ ] Every host rule has a test over in-memory channels, using a small stub engine, except the ping frames (slice 20),
      reconnection (11, in slice 21), and what only a separate engine has, which is in slice 8: the connection that the host
      closes after 10 seconds (in 9) and the `X-Studio-Host` header (10). Limits, timers and the clock are passed in.
- [ ] The limits of [host rules 7 and 8](#host-rules) are tested with a clock that jumps. As long as less than the
      [limit by the clock](#a-limit-by-the-clock) has passed since a wait began, the jump included, an unused session, an
      `open` and a write all go on until their ticks are used up. Once more has passed, the next tick closes the unused
      session with the reason `idle`, and an `open` or a write that still runs gets `engine_timeout`. A session that was
      used after the jump and before that tick goes on. No slot is freed while its engine still cleans up. What the limit
      ends for a page that has dropped comes with slice 21.
- [ ] An engine has a configured write limit above an hour, which the hour does not shorten, as the owner decided in
      [question 53](#raised-by-the-reviews). On a machine that stays awake, so that ticks and clock advance together, an
      `open` and a write that take longer than an hour go on until that limit has been used in full, and only then get
      `engine_timeout`. A clock that jumps by more than an hour does not end them either, as long as less than that limit
      has passed since they started.
- [ ] The 10 seconds for a read and for a `close` are measured [across a sleep](#a-limit-by-the-clock) as written there.
      As long as less than the limit by the clock, an hour unless it is set, has passed since it began to wait, the jump
      included, each still has the ticks that it had left. Once more has passed, the next tick answers with
      `engine_timeout`.
- [ ] The clock is changed without a sleep, while a session is unused, an `open` or a write runs, and a read or a `close` waits.
      Set backwards, it ends nothing early, and each wait still ends by its ticks. Set forwards past a limit, it ends the wait
      with the next tick, and the PR records what the user would see.
- [ ] A mounted engine with one slot that takes longer than 10 seconds to confirm a `close`, and one whose `close` fails at
      first: the page's `close` gets `engine_timeout` after 10 seconds, and the host keeps the slot. Every `open` gets `busy`
      until the cleanup has succeeded, and the next one opens. A failed `close` is tried again as [host rule 9](#host-rules)
      says.
- [ ] A `close` during an `open` that a mounted engine is still working on, sent because the page leaves and because the `open`
      has passed its limit. This slice settles the [open point](#what-is-provisional) for a mounted engine, and tests what it
      settles: when the cleanup counts as confirmed and the slot is free, what the page is told about the `open` while its
      channel is still up, and what becomes of an `opened` that comes late.
- [ ] An engine that answers a `close` with `session_closed` has confirmed it: the page gets `{}`, and the next `open` does not
      get `busy`.
- [ ] A mounted engine ends its connection before it has confirmed a `close`. If that is within the 10 seconds, the page gets
      `engine_failed` and no `engine_timeout` later. If it is after them, the page has had `engine_timeout` and gets nothing
      more. In both cases there is exactly one reply. Checked separately: the host lets go of the slot when the connection
      ends, and the next `open` reaches the engine.
- [ ] Every cell of the error table that the host can produce for a mounted engine has a test. `engine_refused`,
      `engine_unreachable` and `not_allowed` follow in slice 8, and `not_received` and `outcome_unknown` in slice 21.
- [ ] A feature the host cannot carry is missing from both `hello` and `accepts`. A request using a feature that is not
      active gets `bad_request`.
- [ ] A batch, a message that is not JSON, and an `id` that is null, a string, a fraction, 0 or 2147483648 each get one error
      with a null `id`, and nothing is forwarded. A notification is never answered.
- [ ] A second request with the `id` of one that still waits gets an error with a null `id`. The first is answered afterwards,
      once, with its own reply. The same goes for an `id` lower than the last.
- [ ] A state pushed during a write reaches the page before the write's reply, unless the channel is `busy`.
- [ ] **A slow channel carries the newest state and not each one.** The test holds the page's end of the in-memory pair, so
      that it takes nothing, and has the engine push five states. The page's end is then released. It gets the first, which
      was already on its way, and the fifth, and never the three between. While it is held, the host has handed over one
      state and keeps one. A reply sent meanwhile with a newer state leaves none waiting, and no `alive` is added.
- [ ] The adapter for a message port passes the same test, with the confirmations of the other end held back.
- [ ] A badly spelled value in a state gives an error that names the node, the argument and the reason, and not the value.
- [ ] **Bike's speed over the text channel is measured.** Real states of Bike, from its sample and from the largest table
      that it accepts, are turned into messages, sent as text through the in-memory pair and through a message port,
      validated by the host and read back. The time from an edit to the finished card today is recorded beside it. No
      engine over v1 is needed for this.
- [ ] The PR gives the owner these figures, and the owner sets the [limit for Bike](#raised-by-the-rework) (question 42). If
      text alone would break it, a message port carries objects instead, and this slice changes the channel before
      anything is built on it.
- [ ] A page that ends its connection ends its session at once. The slot is free when the engine has confirmed its cleanup,
      and an `open` before that gets `busy`.
- [ ] v0 and v1 share session slots.
- [ ] Plain Node can load the host and the schemas, and the core loads with no Node module available.
- [ ] The limit by the clock is measured from the start of a wait, and not from a jump. A jump that is shorter than the
      limit ends a wait when the time already waited by the clock and the jump together pass the limit, as after an earlier
      sleep, and ends none when they do not. This holds for the idle limit, an `open`, a write and a read alike.

### 5. Reference engine and protocol conformance

Needs 4. Delivers `engine-conformance.ts` with its first two layers, and `serve-session.ts`.

- [ ] All four reference projects pass every engine rule that applies to them.
- [ ] Each rule has been shown to fail against a deliberately broken engine.
- [ ] With a slot free, an `open` of the [same project](#engine-rules) as another session's, with the same project key, gets
      `busy`, and succeeds once that session's `close` has been answered. An engine that opens it twice fails. An `open` of
      that project ID with another key succeeds at once, and shows the project as it first was.
- [ ] The same test runs with one project named in two ways: one `open` leaves out the ID of the engine's default project, which
      is the first that [`hello`](#hello) lists, and the other gives that ID. They are the same project, whichever comes
      first. An engine that opens both fails.
- [ ] The file that describes an outside engine can declare with [`slowOpen`](#running-it-against-any-engine) that an `open` is
      slow, and the suite uses it for the tests that need one. The command that reads the file comes with slice 8.
- [ ] Two `open`s with the same project key and project overlap, on an engine with several slots. Exactly one of them proceeds.
      An engine that opens both, or neither, fails. This slice settles the [open point](#what-is-provisional) of when the one
      session begins, and tests what releases it: `consent`, a refusal and a cancellation. The report lists this part
      separately, as not applicable for an engine with a single slot. If the first `open` was answered before the two could
      overlap, the report says **unproven**, and never passed. This is tested with an engine that opens at once.
- [ ] The report lists that rule as [stated](#what-cannot-be-proven) for three engines: one with a single slot, where it is not
      applicable, one with several slots and no `slow`, where the part about the cleanup is unproven, and one with several
      slots and `slow`, where both parts are passed.
- [ ] Every spelling rule has a test of its own, and a broken engine that fails it. The report names the rule, the node and
      the argument.
- [ ] With `slow`, a second `close` is sent while the engine still cleans up after the first. Once either has been answered, with
      `{}` or `session_closed`, an `open` on another connection does not get `busy`. An engine that answers early fails.
- [ ] The suite sends a `close` during a slow `open`. It fails an engine that answers the `close` before its work has stopped,
      and one that finishes the `open` afterwards.
- [ ] The bundled engine loads in plain Node and serves a channel. It runs as its own process from slice 8.
- [ ] An engine that declares nothing is reported as Core. A declared capability with no proven row fails.
- [ ] An engine that accepts an undeclared command, or `source` when Code is not editable, fails.
- [ ] Each project's expected report is committed, and a rule that becomes unproven fails CI.
- [ ] The reference engine pushes a change of metadata, and the suite fails an engine that changes without pushing.
- [ ] The harness sends the second of two overlapping `open`s before it has seen the reply to the first, and still cannot
      show that the engine received it while the first was waiting. The report then lists the overlap as **unproven**, and
      not as passed. `slowOpen` is a declaration in the command's file and not a field of v1.

### 6. Move the state machine into the SDK

Needs typed values slice 5, which changes the same file first. Still v0, with no change of behaviour.

`sdk/src/remote-session.ts` takes a small `EngineConnection` interface: the current state, preview, commit, source,
history, discovery, change and loss events, and close. It knows nothing of HTTP or a socket. The first implementation
wraps today's `Project`, and is all
that remains of `src/enso-session.ts` until slice 15.

- [ ] The tests in `src/enso-session.test.ts` pass with their assertions unchanged.
- [ ] The SDK uses no DOM types and names no engine.
- [ ] The state machine exists once.

### 7. The v1 client and session conformance

Needs 5, 6 and 21, and typed values slices 5 and 6. The second `EngineConnection`, which speaks v1 over a
[channel](#the-channel), the use of contract changes 6 and 7, which the session
contract already allows, and the third conformance layer.

- [ ] The session contract passes on all four reference projects, with skips only for the
      [permitted reasons](#skips-in-the-session-contract).
- [ ] The reference engine has a component that accepts every kind of value that needs no feature, which is all of them but
      `file`, with `decimal` and `opaque` included. Each value reaches the session and goes back unchanged. A `file` follows
      in slice 13, with the feature that allows it.
- [ ] A late, repeated or overtaking state never replaces a newer one or appears during a write.
- [ ] A state that was pushed during a write is applied after it, also when the write was `rejected`.
- [ ] A conflict brings the newer state without reopening.
- [ ] A write whose reply was lost ends with its real outcome once the client has reconnected. If it cannot reconnect, a
      commit, an undo, a redo and submitted Code are `unknown`, as they are after every error
      that does not say `open`. One that says `open` is `rejected`, and the session stays usable.
- [ ] When an edit has finished while the page was away, the client asks for the outcome before the state. The new graph, the
      result and the end of `pending` are published together, also if the state was pushed again in between. If the outcome
      cannot be had, the last confirmed document stays, and the newer state is never shown.
- [ ] A client abandons a connection that has been silent for 15 seconds, and one that answers with a null `id`. It resumes on
      another and learns the outcome of its write. Nothing that the old channel still delivers changes anything.
- [ ] `pending` is readable as soon as `commit`, `undo` or `redo` has been called. The contract suite checks this for
      undo and redo as well, for every backend that makes them wait.
- [ ] A commit without a preview is refused with the words of the preview, and saves and evaluates nothing.
- [ ] A dropped channel does not end the session. Fifteen seconds without a connection do, and so do `gone` and an error
      that says it is closed. A new write in between is `rejected` and sends nothing.
- [ ] While the client reconnects, the session goes on saying `connection: "open"`, and a write that waits goes on as `pending`
      (29). The session contract gains no new state for it.
- [ ] While the host still has the session, a new channel ends before its `resume` is answered: with `ended`, because its
      `hello` came after the deadline, and with `dropped`. The next attempt resumes within the same 15 seconds. A write that
      waits gets its real outcome. If the project is being closed, the `close` is sent then, and the next `open` waits for its
      answer, within the 15 seconds of the close.
- [ ] An error to the `hello` of a reconnection, such as `engine_unreachable` from a host that has restarted, makes the
      connection `lost` at once. The client makes no further attempt.
- [ ] With injected timers and an injected clock: as long as less than the [limit by the clock](#a-limit-by-the-clock)
      has passed since the last message, the jump included, as when a laptop sleeps, the client keeps a connection that
      still lives.
      With one tick a minute, as in a tab in the background, it keeps one too. If it cannot resume, it says why.
- [ ] The clock jumps past that limit, which is an hour unless it is set. On a connection that had not dropped, the client
      keeps it if a message arrives before its next check, and otherwise resumes on another. In neither case does the client
      end the session. If the host does, because it was unused or a write still ran, the client says why. During a
      reconnection, the connection is `lost` with the next tick, a waiting edit is `unknown`, and the text that was not
      submitted can still be read. During a close, the next `open` goes ahead with the next tick. A limit that is set to
      another value is kept to.
- [ ] In a `lost` state the draft of Code, waiting cards and values that were not submitted can all still be read,
      whether the session expired or the engine went.
- [ ] Switching between two entries of a single-session engine never gives `busy` once the host has answered the `close` with
      `{}`, also when the engine takes some seconds to clean up. The channel stays open until the reply has come, and the
      next `open` waits for it.
- [ ] A project that is closed while the client reconnects, with and without a write that waits, resumes, sends `close` and
      asks for nothing else. Once that is answered with `{}`, the next entry opens without `busy`. The same holds if the
      channel drops before the host has taken the `close`.
- [ ] A project is closed 14 seconds into a reconnection. The attempts go on past the 15 seconds of the reconnection. If a
      `resume` succeeds after those and within 15 seconds of the close, the client sends `close`, and the next `open` waits for
      its answer, but for no longer than those 15 seconds. At that limit the next `open` goes ahead, and not when the
      reconnection's time is over. This is tested without a `resume` that succeeds, with one that succeeds 14 seconds after
      the close and a `close` that is not answered by the limit, and with a channel that drops again after a `resume`,
      which does not start the time again.
- [ ] If the `hello` or `resume` for such a close is refused, a `gone` comes, the `close` gets an error, or a channel that has
      the session reports `ended`, the client sends nothing more for that session. The next `open` goes ahead at once, and
      not after 15 seconds, and a `busy` is shown with **Retry**. This is tested with a session that has ended, with a host
      that has restarted and cannot reach its engine, with an engine whose cleanup outlasts the 10 seconds of the `close`,
      with a channel that ends while the `open` still waits, and with a session that another page has taken over, which stays
      open.
- [ ] The host has answered an `open` with `opened`, and the channel drops before the reply reaches the client. On an engine
      with one slot, the next `open` gets `busy` for up to 30 seconds and until the cleanup has finished, and then succeeds.
      This is tested with **Retry** and with a project that is left instead. If the reply that was lost is `consent`, the next
      `open` does not get `busy`, and **Retry** gets `consent` again.
- [ ] The channel drops or ends before the project has opened: while it connects, while `hello` or the `open` is unanswered,
      and while the user is asked about saved code. The client does not try to resume, and the user can press **Retry**.
- [ ] Closing a project that is already `lost` sends nothing, and the next `open` does not wait.
- [ ] A project is left before its `open` was sent, while the channel connects and while `hello` is unanswered. The client
      closes the channel, sends nothing more and does not reconnect, and the next `open` does not wait. A `hello` reply that
      comes afterwards sends no `open`. The same holds for a project that is left while the user is asked about saved code,
      after an `open` that was answered with `consent`: an answer that comes afterwards sends no second `open`.
- [ ] A project is left while the user is asked before a first write. The client sends `close`, and the next `open` waits for
      its answer.
- [ ] An `open` is answered with `engine_timeout`, and in another test with `engine_failed` after an invalid reply from the
      engine. The project is then left. The client sends no `close`, closes the channel and does not reconnect, and the next
      `open` goes at once. On an engine with one slot that still cleans up it gets `busy`, shown with **Retry**, and an `open`
      after the cleanup succeeds.
- [ ] If the client cannot connect while it reconnects in order to close, or gets no reply to the `close`, the next `open` goes
      ahead 15 seconds after the project was closed, and a `busy` is shown with **Retry**. An `open` on another engine does
      not wait at all.
- [ ] On an engine with several slots, after an ending of a close that confirms nothing, which are the second and the third:
      another project opens in a free slot at once. The [same project](#engine-rules), opened again from the same page, gets
      `busy`, with **Retry**, until the old session has finished, and then shows what that session saved. The two are never
      open side by side. The same holds for an `open` after a lost connection, which is what **Reopen** sends from slice 14 on.
- [ ] The session has no timer that asks for the state.
- [ ] During a reconnection, and during a close, as long as less than the limit has passed by the clock since it began,
      the jump included, the client still has the ticks that it had left. A `resume` that it sends then is not refused
      for the time that has passed. It is checked as at any other time, and succeeds if it is valid and the session has
      not ended for another reason. A client that counted its 15 seconds by the clock fails this. The client's limit for
      a close starts at the close, and the host's at the drop. A project that is closed late in a reconnection can
      therefore be within the client's limit when the host's has passed. This is tested as well, once the host's next tick
      has acted on its limit and ended the session: the `resume` then gets `session_closed`, and the next `open` goes
      ahead at once. It can still get `busy` while the engine cleans up. Before that tick a valid `resume` succeeds, as
      [slice 21](#21-reconnection) tests.

### 8. Separate process, registration, proxy and conformance command

Needs 7 and 20. This slice reads `STUDIO_ENGINES`. The File menu does not use it until slice 14.

- [ ] Studio refuses to start with bad configuration, a repeated or reserved ID, an address that is not loopback, or a
      missing or short token. The message names the entry and never prints a token.
- [ ] An engine that can run user code gets `not_allowed` without `allowUserCode`, and always on the preview server.
- [ ] `engine_refused`, `engine_unreachable` and a configured write limit are tested.
- [ ] A `writeLimitSeconds` above an hour in the registration of a separate engine is honoured in full on a machine that stays
      awake, for an `open` and for a write, as the owner decided in [question 53](#raised-by-the-reviews). Timers and clock
      are passed in, so the test does not take that long.
- [ ] The reference engine passes the same suite mounted, and as its own process behind the proxy.
- [ ] Every row of the [proxy table](#the-proxy) has a test.
- [ ] A separate engine takes longer than 10 seconds to confirm a `close`, also one that was sent during a write. The page's
      `close` gets `engine_timeout`, and the host closes the connection to the engine. The next `open` reaches the engine,
      which answers `busy` while its cleanup runs. An `open` after the cleanup succeeds. This part of
      [host rule 9](#host-rules) is tested here and not in slice 4 or 21, because only a separate engine has a connection that
      the host closes then.
- [ ] A `close` during an `open` that a separate engine is still working on, sent because the page leaves and because the `open`
      has passed its limit. This slice settles the [open point](#what-is-provisional) for a separate engine, and tests the
      same as slice 4 does for a mounted one, also when the host has closed the connection after 10 seconds.
- [ ] A write on a separate engine with one slot passes its limit, and the engine is still cleaning up when the host closes the
      connection. For the next project the host makes a new connection. During the cleanup the engine answers its `hello`,
      and its `open` with `busy`. An `open` after the cleanup succeeds. An engine that leaves that `hello` waiting until its
      cleanup is over fails the test.
- [ ] The ID in `X-Studio-Host` ([host rule 10](#host-rules)) is the same on every connection of one host, and a new one after
      the host has restarted.
- [ ] An engine without the right token in the handshake is refused before any message, and the suite proves it for an engine.
- [ ] No token appears in the build output, a reply or a log.
- [ ] Stopping the engine during an edit gives `lost`, and the host keeps serving the page and other engines.
- [ ] An engine that stops answering pings is dropped within about 15 seconds, and one that answers during a long run is not.
- [ ] The suite's test that a slow run does not lose the session passes for the reference engine as its own process, and
      fails for one that blocks its connection while it runs.
- [ ] In a real browser, over the endpoint of slice 20: a tab that was in the background for ten minutes, and a laptop that
      slept for longer than 30 seconds, idle and during an edit. The laptop is tested by hand, and the PR records both. For
      each run, page and host record whether the connection dropped and which [limits](#a-limit-by-the-clock) had passed, so
      that the test can tell the cases apart. **If the connection survived and no limit that applies had passed, the session
      must still work**: an edit that was running ends with its real outcome, and a new edit is committed. A lost session then
      fails the test, whatever reason is shown. A reason is enough only if the connection really dropped or a limit that
      applies had passed. A connection that still lived, and that the page or the host gave up on because of the sleep or the
      slow timer, counts as one that survived.
- [ ] In a real browser, the laptop is left asleep for longer than the limit by the clock, set to a few minutes for this, with a
      connection that was cut just before. The page then says that the connection is lost, and the slot is free once the
      engine has cleaned up.
- [ ] In a real browser, a page is reloaded after its connection was cut without a Close frame. On an engine with one slot it
      sees `busy` with **Retry**, and the project opens once the 30 seconds are over and the cleanup has finished. On an
      engine with a free slot it opens at once, because the page has a new project key. In Studio
      [slice 22](#22-the-project-key-across-a-reload) changes that.
- [ ] After a host crash, a new `open` succeeds without waiting for a time limit. When a second host takes the
      engine, the first page shows the message that says so.
- [ ] `pnpm conformance` runs from a JSON file alone, names each unproven rule, and fails when a rule fails.
- [ ] In the real-browser run, a page in front whose connection really dropped during a sleep shorter than the limit
      resumes. The run tells apart a session that ended because nothing had used it and a write that passed its limit. An
      upload that times out is told apart in [slice 13](#13-features-from-70), which brings uploads to v1.
- [ ] How the 10 seconds for making a connection to an engine behave across a sleep is stated and tested. That is
      [provisional](#what-is-provisional), so it goes to the owner as an amendment. Nothing tries the connection again by
      itself: a failed one is reported, with **Retry**.

### 10. A minimal Python engine

Needs 8. It is typed from the start and stays small. It uses a WebSocket library and a JSON Schema validator, both named
and pinned in its folder, and nothing else outside Python's own library. It is run by the conformance command in CI. It has no menu
entry yet. It comes before Enso because it is the best test of the design, while the design is still cheap to change.

- [ ] It [passes conformance](#profiles) in CI, with results it computes from real CSV data.
- [ ] It validates each request against the published schema, and its tests validate what it sends.
- [ ] It answers pings during a run, and ends a session whose connection drops.
- [ ] It is built with the pattern of the guide, and this is verified over a real socket with a real WebSocket library at
      each end: a run that lasts longer than 15 seconds keeps its session. In its expected report, "pings during a run" is
      passed and not unproven.
- [ ] **It uses `opaque`** for at least one argument, such as a sort key that is a Python function. The value goes out with
      a label, is still held after another argument of that step has changed, and is `unchanged` when it is sent back. A
      token that the engine did not issue is refused.
- [ ] It was written from the guide, schema and examples. Every question that needed Studio's source is recorded,
      and answered in the guide.
- [ ] Problems it finds in the protocol are fixed in the draft, or listed for the owner.

### 11. Prepare the Enso server

Needs 3, because both change `server/enso`. It must not overlap another change there. Still v0,
with no change of behaviour.

- [ ] `openProject` receives its engine session, result reader and syntax tools.
- [ ] A server-side preview runs `plan` and the rewrite. It refuses an empty, invalid or duplicate name on
      `create` and `rename`.
- [ ] The hand-copied orchestration in `src/test/enso-double.ts` is gone.
- [ ] All existing Enso tests pass, in CI and on a real engine.

### 12. Enso over v1

Needs 8, 10, 11 and 17, and typed values slice 7. By then the asynchronous commit has been proven on the reference engine, so
Enso is moved to a protocol that is known to carry it. Enso itself still answers a commit once and rejects failures.

- [ ] Enso [passes conformance](#profiles) in CI, and on a real engine with editing off and on, against a committed
      expected report for each.
- [ ] With editing off, a real engine refuses `setExpression`, `rename`, `source` and an unlisted component, sent past the
      page.
- [ ] No private field reaches the wire.
- [ ] Restricted mode never asks for consent.
- [ ] For every source in the graph tests, `sourceSteps` gives the same value as v0 for each field that v0 sends.
      This runs locally.
- [ ] A refresh of its suggestions is pushed, and reaches an open card without a poll.
- [ ] A page that reloads or drops during a run behaves as [stated](#when-a-connection-drops).
- [ ] A v0 session blocks a v1 open, and the reverse.
- [ ] Preview time and state size on a real engine are recorded.

### 13. Features from #70

Needs 12, and typed values slices 9, 11 and 12. The features are on v0 now, so they are known. The
[typed values spec](2026-12-24-typed-values-design.md#what-this-requires-of-v1) proposes the form of the first three.
**What is left is to write them in v1's terms.** This spec is then
amended, and the amendment needs owner approval before planning. It will be split into one PR for each feature.

| On v0                                                                                               | Needs in v1                                                                    |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Live argument choices: `controls` in `/discover`, with `draftName` and connected `feeds`            | The method `resolve`, behind `resolve-arguments`, with consent                 |
| Conditions for Join and Filter: the nested editors in those replies, and `argumentForm` in the page | Variants, a neutral form                                                       |
| A CSV file sent with an edit, as `application/octet-stream`                                         | The method `files/add`, behind `argument-files`, as a [binary message](#sizes) |
| The blank project: `blank` in `/open`                                                               | A second entry with its own `project`                                          |

The control version is already covered by the state version, and its refresh by the pushed state. The typed values epic
has given the first three their new form on v0 by the time this slice starts. If one of the two
[follow-up epics](2026-12-24-typed-values-design.md#follow-up-work) is on `main` by then, its feature is carried over too. If
`browse-files` has not started when slice 12 moves Enso to v1, it is built once, on v1, and this slice has nothing to carry
over for it.

- [ ] Every request that v0 accepts on `main` has a v1 equivalent, listed in the PR.
- [ ] The conformance suite covers each feature, and the reference engine implements it.
- [ ] The reference engine has a component that takes a file. Once `argument-files` is agreed, a `file` value reaches the
      session and goes back unchanged, which completes the test of every kind from slice 7. If it is not agreed, a `file` type
      or value from an engine is an invalid reply, and one from a client a `bad_request`.
- [ ] An upload that reaches the host during a write, and an edit or a second upload that reaches it during an upload, each get
      `conflict` with the newest state. None of them reaches the engine.
- [ ] An upload that the engine does not answer within its 2 minutes is `rejected`, and the next edit on the same session
      works, also while the engine still stores the file. If the page drops during an upload and resumes, it learns the
      outcome. If the engine's connection drops during one, the page cannot resume or the host cannot say what became of it,
      the connection is `lost` and the upload is `rejected`. It is `rejected` too if the project is closed meanwhile. It is
      never `unknown`.
- [ ] The 2 minutes are measured [across a sleep](#a-limit-by-the-clock) as written there. As long as less than the limit
      by the clock, an hour unless it is set, has passed since the host took the upload, the jump included, the upload
      still has the ticks that it had left. Once more has passed, the next tick answers with `engine_timeout`, the upload
      is `rejected` and the session stays open, unless a limit of the session itself has passed.
- [ ] Leaving a list of live choices cancels its query in Enso, with the `cancel` that slice 17 built.
- [ ] No Enso syntax remains in the browser path that v1 uses.
- [ ] The limit by the clock for an upload is measured from the moment the host took it. An upload that had already
      waited for most of it by the clock, as after an earlier sleep, is ended by a jump that is shorter than the limit
      but longer than what was left of it. One that had only just begun is not.
- [ ] The real-browser run of [slice 8](#8-separate-process-registration-proxy-and-conformance-command) is repeated here
      with an upload that the engine answers slowly, and with the limit by the clock set low, as there. It is the run in
      which the connection survives the sleep and is not cut. An upload that times out after the sleep is `rejected`,
      and a later edit then succeeds in the same session, which shows that the session itself survived.

### 14. Switch Studio to v1

Needs 13. Every File entry has opened a session since session slice 10, so the switch is in
`src/studio-providers.ts`.

- [ ] The session interaction suite passes in CI from the File menu against the reference engine, and locally
      against real Enso. This replaces the browser-level Enso double from session slice 4. A project skips only what the
      suite can check, as the SDK guide lists.
- [ ] `calls.ts`, `graph.tsx` and `sdk/src/incomplete-calls.ts` use the `primary` role and no port name.
- [ ] A failed node shows its diagnostic on the shared card, from an engine over v1, both with Code and without. The
      card can do the first since session slice 9, and the second since [slice 1](#1-session-contract-additions).
- [ ] `e2e/enso.spec.ts` passes on a real engine with editing off and on, with assertions changed only where this
      spec says so.
- [ ] A second configured engine appears in the File menu with no source change.
- [ ] [Unsaved text](#unsaved-text-when-a-session-is-lost) stays on screen when a session has expired and when its engine
      has gone, and is still there beside the project once **Reopen** has opened it. This covers Code, a waiting card, and a
      changed value, on Enso and the reference engine. The text can be copied and submitted again. Nothing is submitted by
      itself.
- [ ] That text is still there after a **Reopen** that failed, after a second one that succeeded, after a second loss, which
      adds its own, and after a visit to another project. **Dismiss** removes it, and nothing else does while the page lives.
- [ ] While Studio reconnects, the canvas shows no new state (29): a running card goes on showing as running, and a new edit is
      refused with a reason.
- [ ] **Reopen** while the host still keeps the old session says why it waits and for roughly how long (51), which is that an
      earlier session usually ends within about 30 seconds. It opens the project once the old session has ended, with nothing
      pressed in between. This is tested on an engine with one slot and on one with a free slot. An attempt that gets another
      error, such as `engine_timeout`, is not repeated and offers **Retry**. Leaving the project ends the attempts.
- [ ] An attempt of **Reopen** gets `busy`, and a later one `consent`. No `open` is sent while the user is asked. If they agree,
      the attempts go on, also after another `busy`, and they are not asked again. If they decline, no further `open` is sent
      and nothing starts. An answer that comes after the user has left the project sends no `open`.
- [ ] An attempt of **Reopen** whose channel drops or ends before the project has opened offers **Retry**, and Studio makes no
      further attempt by itself.
- [ ] An engine with one slot has a project open in another tab, and **Reopen** gets `busy` for longer than an earlier session
      can explain. The message changes, says that the engine may be in use elsewhere, and no longer speaks of about 30
      seconds. The attempts go on, and the project opens once the other tab has closed its own.
- [ ] While a project waits for the [close](#client-behaviour) of the one before it, Studio shows that it is opening, as for
      any project. The user can choose another one meanwhile, and one on another engine opens without waiting.
- [ ] Project B waits for project A to close, and the user selects C. When A's close ends, B's `open` is not sent, and C stays
      on screen. This is tested with C on the same engine, where C waits for A as well, and with C on another.
- [ ] The user selects C while B still connects or waits for its `hello`, with no earlier project to wait for. C opens without
      waiting, and B sends no `open`. If the question about running saved code leaves the File menu usable, C opens without
      waiting while it shows too, and an answer to it afterwards opens nothing. If the question before a first write does, B
      has a session, and C on the same engine waits for its close.
- [ ] B's `open` was answered with `engine_timeout` or `engine_failed`, and the user selects C on the same engine. C does not
      wait. While an engine with one slot still cleans up, C shows `busy` with **Retry**, which opens it once the cleanup has
      finished.
- [ ] The ordinary build has no remote entry and no reference engine.
- [ ] Screenshots show Enso and the reference engine on the shared canvas, in both themes and at a narrow width.

### 15. Remove v0

Needs 14, and the owner's own use of it with real Enso.

- [ ] The v0 routes, `localProject`, `Project`, the v0 connection and its five-second poll are deleted. The planners move
      to `server/enso`.
- [ ] Nothing outside tests names Enso or its receiver port, in a file's name or its content. Both commands print
      nothing:

      ```sh
      git ls-files src sdk/src ':!*.test.*' ':!src/test' | grep -E '(^|[/-])enso'
      git grep -nE '(^|[^A-Za-z])enso|Enso|ENSO|"self"' -- src sdk/src ':!*.test.*' ':!src/test'
      ```

- [ ] No file under `src/` or `sdk/` imports from `server/`, apart from tests and `src/test/`. No file under `server/`
      imports from `src/`, apart from tests. That includes `src/import-table.ts`.
- [ ] The three fault cases, and the dropped connection, have been [repeated by hand](#enso-in-ci).
- [ ] `docs/protocol.md` and the architecture page describe v1.

### 16. A second language in Studio, and the freeze

Needs 10, 15, 17, 18, 19 and 22, and the conditions in [Freezing v1](#freezing-v1). It is the last slice. Slice 22 changes no
message of v1. It comes first so that anything it shows to be missing can still be added.

- [ ] The Python engine opens from Studio's File menu and is edited on the shared canvas, with no change under `src/`
      or `sdk/src/` in the PR.
- [ ] A step with an `opaque` argument shows its label on the card, and the value can be kept, replaced and removed there.
- [ ] The four design approvals are linked: typed values, both parts of the execution model, and the short design for
      `nested-connections`.
- [ ] The approved amendment of every slice that changed or settled a provisional rule is linked as well, and nothing is left
      under [What is provisional](#what-is-provisional).
- [ ] The draft number is gone, and a test rejects any schema change that the rules do not allow.

### 17. An asynchronous commit on the reference engine

Needs 8 and the first part of the [execution model design](#the-execution-model-design). It comes **before Enso moves to
v1**, on the owner's condition: the protocol has to have carried an asynchronous commit before a real engine depends on it. It
builds the smallest one that the design describes, as a feature, on the reference engine, in the host and in
`remoteSession`. Its criteria come from that design. At least:

- [ ] A commit is answered before its run ends, and the results of nodes arrive one after another, over a real socket.
- [ ] A second write and a cancel during the run behave as the design says.
- [ ] `cancel` stops a read as well as a run. A page that no longer wants an answer cancels its query, the reference engine
      stops working on it, and the session goes on.
- [ ] A page that drops and resumes during the run ends with the same state as one that did not.
- [ ] Results that are pushed faster than a stalled page takes them are held to what the design says about flow control.
- [ ] The host, the client and an engine without the feature behave as before. The reference engine passes the whole suite
      with and without it.
- [ ] What it teaches is written into the draft, or listed for the owner, before slice 12 starts.

### 18. Enso commits failed evaluations

Needs 15, so that only one path changes. It carries out the note on [decision 4](#for-active-thought). Today Enso restores
the document when an evaluation fails, which may run the old one again.

- [ ] A card edit or Code whose evaluation fails is `committed`. The failed step has a diagnostic, steps after it have no
      result, and the others keep theirs. Undo brings the old document back.
- [ ] An edit that cannot be planned or read is still `rejected`, and nothing ran.
- [ ] An engine that stops, or whose state is uncertain, still gives `engine_failed`.
- [ ] Enso's expected reports and its file for the conformance command say `commits`, on a real engine, with editing off and on.
- [ ] The user guide says what a user now sees, and screenshots show a failed step on a card and in Code.

### 19. Bike and Structured over v1

Needs 10, 14 and typed values slice 6, and the limit that the owner sets after slice 4. It comes before the freeze, so
that whatever Bike needs is in v1 or is dropped on purpose before then. The host's core and both engines run in the
page, joined by message ports. The app opens a channel to them as it would open a WebSocket.

| What Bike and Structured use today                          | After this slice                                                                                                                                                    |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WorkflowSnapshot` and `Step`                               | Built in the client by `sourceSteps`, as for any engine with Code. Not on the wire.                                                                                 |
| `editableValue`, for number cards                           | The node's `value`, which v1 has from slice 2.                                                                                                                      |
| Completions in Code (`SourceDrafts.complete`)               | Supplied in the page beside the session, as `files` is. They need only the confirmed text. This is not the final design. See the [known gap](#room-for-later-work). |
| Saving and opening files (`SessionFiles`)                   | Stays in the page. Bike's file is written from the confirmed Code. Structured's comes from its graph, which the app still holds.                                    |
| Abandoning Code that runs                                   | Given up, until the execution model brings cancel. Newer text waits for the run.                                                                                    |
| An edit that is applied before `commit` returns its promise | `pending` for a round trip in the page.                                                                                                                             |

- [ ] Both pass conformance and the shared interactions, from the ordinary File menu.
- [ ] No file in the app implements `SessionCore` for an editable backend. The read-only sample still does.
- [ ] The host's core is the same code as in the server.
- [ ] Neither is closed for being idle, and each keeps its undo history when the user switches away and back.
- [ ] Saved projects of both open and save unchanged.
- [ ] The time from an edit to the finished card is recorded before and after, for Bike's sample and for its largest accepted
      table, and is within the [limit](#raised-by-the-rework) that the owner has set after slice 4 (question 42). Until one
      is set, the placeholder is: under 100 ms in all on the sample in 95 of 100 edits, and the added delay on the largest
      table reported and not capped.
- [ ] If [slice 22](#22-the-project-key-across-a-reload) has landed before this one, it is decided and recorded here whether the
      entries of Bike and Structured keep their project keys across a reload. The rules for that key are
      [provisional](#what-is-provisional), so the decision goes to the owner with an amendment.
- [ ] If the limit cannot be met, Bike stays in process and the owner decides again before the freeze.

### 20. The WebSocket endpoint

Needs 4. The server's part for pages: the handshake and its checks, pings, sizes and close codes, on the development server
and the preview server. Enso's registration does not use it until slice 12. What a channel reports for each close code is
[provisional](#what-is-provisional), and so is how the 5 seconds for `hello` are counted across a sleep. Whatever this
slice changes or settles in either goes to the owner as an amendment.

- [ ] A handshake with a wrong or missing `Origin`, a wrong `Host` or a wrong peer gets 403 and never becomes a WebSocket.
      A browser test does this from a page of another origin.
- [ ] A connection that says nothing, or says something else than `hello`, is closed after five seconds or at once.
- [ ] Two missed pings drop a page. A browser tab in the background is not dropped for being quiet.
- [ ] The server's part gives the core the time of day as its clock. When that jumps past the
      [limit by the clock](#a-limit-by-the-clock), the pings drop no page that answers the next ones, because pings are
      counted. Whether its session goes on is a matter for [host rules 7 and 8](#host-rules).
- [ ] A message over `requestBytes` gets `too_large` and the connection stays. One over the socket's limit closes it.
- [ ] A client that stops reading its socket, while an engine pushes more than the operating system's buffers hold, gets the
      last state after it reads again, and fewer states than were pushed. What the server holds for that page does not grow with
      the number of pushes. This limits the server. It says nothing about a browser, which may go on reading.
- [ ] In a real browser, an engine pushes twenty states to a page whose code is stalled. When the code runs again, the states
      that arrive are in order and end with the newest. Fewer than twenty is allowed, because the host may have replaced some.
- [ ] Vite's own reload connection still works beside it, and stopping Vite leaves no session open.
- [ ] After a reload whose Close frame the host has received, and once the engine's cleanup has finished, the page opens the
      project again without waiting for anything else. An `open` before the cleanup has finished gets `busy` if no other slot
      is free. With a free slot it opens at once, until [slice 22](#22-the-project-key-across-a-reload) keeps the project key.
- [ ] A connection that ends without a Close frame, with a frame without a code, or with 4001 reaches the core as `dropped`,
      and one that ends with 1000 or 1001 as `ended`.
- [ ] How the 5 seconds for `hello` behave across a sleep is stated and tested.

### 21. Reconnection

Needs 4. What the host does for a page that comes back: host rule 11, `resume` and `outcome`, in the host's core, over
channels in memory. It is apart from slice 4 because it has the most subtle rules of the host, and they are reviewed better
on their own. What the client does is in slice 7.

**It begins with a spike in a real browser.** Until then the rules for opening, leaving and reconnecting are
[provisional](#what-is-provisional). What this slice settles is final once the owner has approved the amendment that it
brings. The rest of the area stays provisional until the slices that settle it, such as 8 and 14, have brought theirs.

- [ ] **The spike comes first.** A page in a real browser is joined to a small WebSocket server that is thrown away
      afterwards, so it does not wait for slice 20. It tries a dropped socket, including what a reload and a closed tab send, a
      throttled timer in a tab in the background, a page whose code is stalled, and a laptop that sleeps. It also tries a tab
      that the browser freezes, and one that it discards to save memory. The PR records for each what the page and the server,
      in the place of the host, saw: close codes, ticks, the clock and messages that waited. Where that contradicts a
      rule here, this document is amended, with the owner's approval, before the rest of the slice is built.
- [ ] A page that drops during a write and resumes gets the outcome of that write, for a write that has finished, that
      still runs and that never arrived. After 30 seconds the session is closed.
- [ ] A channel closed with `abandoned` keeps the session, and one closed with `ended` ends it.
- [ ] When a page has gone and its channel says `dropped`, an `open` with a new token on an engine with one slot gets `busy`
      until the 30 seconds are over and the cleanup has finished. The next one succeeds.
- [ ] A channel drops during `open`, on an engine with one slot. If the engine has not answered yet, the `open` is cancelled
      and no 30 seconds run. An `open` with a new token gets `busy` until the cleanup has finished, and the next one succeeds.
      If the host has already sent `opened`, although the page never got it, the host keeps the session. An `open` with a new
      token then gets `busy` until the 30 seconds are over and the cleanup has finished, and the next one succeeds. If the
      host has sent `consent`, or an error that leaves nothing to clean up, it keeps nothing, and an `open` with a new token
      does not get `busy`.
- [ ] A reply to an `open` that was lost and an `open` that was cancelled are told apart, as the
      [open point](#what-is-provisional) requires. This is tested with an `opened` that is lost with its channel, with an `open`
      that is cancelled because its channel dropped, and with one that is cancelled while its channel is still up.
- [ ] Each row of the table under [One channel owns a session](#one-channel-owns-a-session) has a test: a `resume` while the
      old channel is open, two pages with one token, a `resume` that is held up behind a later one, a new channel that ends
      as `ended` or as `dropped` before its `resume`, and an old channel that ends in either way after the new one has taken
      over.
- [ ] A page that resumes and then sends `close` gets `{}` when the cleanup has finished, and `engine_timeout` if that takes
      more than 10 seconds, also while a write runs. After `{}` the slot is free, with no 30 seconds to wait for. After
      `engine_timeout` the host keeps the slot of this mounted engine, and an `open` gets `busy` until the cleanup has
      finished. If the channel drops after the host has taken the `close`, the session ends all the same, and a later
      `resume` gets `session_closed`. That answer does not say that the slot is free: an `open` before the cleanup has finished
      gets `busy`.
- [ ] A page that has lost its session to another page, and does not get it back, does not end it. A `close` on its
      detached channel is thrown away, a `resume` whose `id` is not higher gets `session_closed`, and the session goes on with
      its owner. An `open` with a new token on an engine with one slot gets `busy` until the owner has closed it.
- [ ] A page that lost its session while its connection was down, and so heard no `gone`, resumes with the higher `id` in order
      to close. It gets the session back, and the other page gets `gone` with `taken`. Its `close` then ends the session.
- [ ] A write that the old channel delivers after a `resume` never reaches the engine, and its `outcome` is `not_received`. The
      same holds when the client had to connect twice before it could ask.
- [ ] A write that the host took just before the `resume` is never `not_received`, whether it is still being checked, was
      refused by the host or is running. An `outcome` for a write older than the last one is `outcome_unknown`, and ends the
      session.
- [ ] Two pages with one token, which both keep to the rules, each send a write with the same `id`. The first page's is lost,
      and the second's is committed.
      When the first page has resumed, its `outcome` is `outcome_unknown` and never the other's reply. A page that the `gone`
      did not reach can take the session back.
- [ ] A `resume` with the right token and another project key, or on another engine, gets `session_closed`, and the session
      goes on.
- [ ] As long as less than the [limit by the clock](#a-limit-by-the-clock) has passed since the page dropped, the jump
      included, a clock that jumps between two ticks, as after a laptop has slept, ends no session that still has ticks
      left of its 30 seconds, unless another limit that applies to the session has passed, such as the one for a write
      or for an unused session.
- [ ] A clock that jumps past that limit, which is an hour unless it is set, ends the session of a page that has dropped with
      the next tick, during a write as well. The slot is free once the engine has cleaned up. A later `resume` gets
      `session_closed`, and an `open` with a new token succeeds. The hour counts from the drop: a `resume` stops it, and
      another drop starts it again. A `resume` that arrives after the hour and before that tick is not refused for the
      hour. It is checked as at any other time, by every rule of
      [One channel owns a session](#one-channel-owns-a-session): its token, project key, engine and request ID. If it is
      valid and the session has not ended for another reason, it succeeds and the session goes on.
- [ ] Each wait has its own limit. While a page has dropped and its 30 seconds still have time left, a write that has
      passed its own limit still gets `engine_timeout` with the next tick. It is the write's limit that ends the
      session, as [host rule 8](#host-rules) says, and not the wait for the page. A later `resume` gets
      `session_closed`. That the client then reports the edit as `unknown` is tested with the client, in
      [slice 7](#7-the-v1-client-and-session-conformance).
- [ ] A `resume` with a wrong project key, and one with a stale request ID, sent after the limit by the clock and before
      the tick that acts on it, are refused as at any other time. Neither takes the session, and neither stops the wait
      that is about to end it.
- [ ] The clock is changed without a sleep while a page has dropped. Set backwards, it ends nothing early, and the session still
      ends after its 30 ticks. Set forwards past the limit, it ends the session with the next tick, and the PR records that.

### 22. The project key across a reload

Needs 14, which moves Studio to v1 and builds the message that Studio tries again by itself. It can run beside 15, 18 and 19.
It is small, and changes only the page: [the project key across a reload](#the-project-key-across-a-reload). Until it lands,
a reload behaves as on `main`.

**It begins with a spike in a real browser**, like slice 21. The spike has to show how a duplicated tab can be told from the
first one, which is [open](#the-project-key-across-a-reload). The rules for a reload are [provisional](#what-is-provisional)
until the owner has approved the amendment that this slice brings.

- [ ] An edit is made, the page is reloaded and the project is chosen in **File** again. It opens with that edit, in CI on the
      reference engine and locally on real Enso, for **Enso tables** and the blank project, each with its own key.
- [ ] After a reload, with and without a Close frame, a project whose old session has not ended says why it waits and for
      roughly how long, and opens with nothing pressed in between. This holds on an engine with one slot and on one with a
      free slot.
- [ ] The user is asked before saved code runs, also if they agreed before the reload. If they decline, nothing starts and the
      last saved Code is shown. Restricted Enso does not ask.
- [ ] The first `open` after a reload gets `busy`, and a later attempt `consent`. The attempts wait for the user. They go on if
      the user agrees and end if they decline, and an answer that comes after the user has left the project sends no `open`.
- [ ] **File → Start afresh** asks first, and then opens the project as it first was. A reload afterwards does not bring the
      old edits back. It works too when the saved code no longer runs and when the user declined to run it. If the user
      cancels, nothing changes.
- [ ] **The spike comes first**, in a real browser. It looks for a mechanism that keeps a key with the first tab and never gives
      it to a duplicate. The PR records what it saw. If it finds none, that comes back to the owner before the rest of the
      slice is built.
- [ ] In a real browser, a duplicated tab opens the project as it first was, while the first tab goes on with its edits. Each
      keeps its own work over a reload of its own. Reloading one tab twenty times in a row never gives it a new key.
- [ ] In a real browser, the first tab is reloaded while a duplicate is open, once before the duplicate has opened the project
      and once after. The first tab keeps the edits both times, and the duplicate never shows them.
- [ ] In a real browser, it is tested and recorded which key and which edits a tab has that was closed and restored, a tab that
      comes back after the browser crashed, and one in private browsing.
- [ ] A new tab has its own key.
- [ ] Where the page cannot use the session storage, the key stays in memory and a reload opens the project as it first was, as
      before this slice. Studio says so to the user. The test looks for that message, and fails if the edits are lost without
      one.
- [ ] **Any other fallback that weakens the [guarantee](#what-is-provisional) has the owner's approval**, and the PR links it.
      That includes what happens in a browser that has the storage and no locks, if the mechanism uses locks, and any case in
      which the page cannot notice that its key is gone.
- [ ] An engine that no longer holds the work, after a restart or because newer projects took its place, opens the project as
      it first was. No text in Studio says that a project was saved or restored.
- [ ] It is decided and recorded whether the entries of Bike and Structured keep their keys as well. That can be decided only
      once slice 19 has landed. If this slice lands first, the decision is made with
      [slice 19](#19-bike-and-structured-over-v1), which has a criterion for it.
- [ ] The user guide and [Enso's guide](../../enso-local.md) say what a reload keeps, for how long, what it needs from the
      browser, and how to start afresh.

### Order

```text
 typed values epic ───────────────┐
 execution model design, part 1 ──┤
                                  │
 1 ─── 2 ─┐                       └─ before every slice
 3 ─┬─────┴─ 4 ─┬─ 5 ──┐
    │           ├─ 21 ─┤
    │           └─ 20 ─┼──────┐
 6 ─┼──────────────────┴─ 7 ──┴─ 8 ─┬─ 10 ─┐
    │                               └─ 17 ─┤
    └─ 11 ─────────────────────────────────┴─ 12 ─ 13 ─ 14 ─┬─ 15 ─ 18 ─┐
                                                            ├─ 19 ──────┤
                                                            └─ 22 ──────┤
 execution model design, part 2 ────────────────────────────────────────┤
 short design for nested-connections ───────────────────────────────────┴─ 16
```

Slices 1, 3 and 6 can start at once, and 11 after 3. Slices 5, 20 and 21 can run side by side, and so can 10 and 17.
Slices 18, 19 and 22 are independent of each other.

This says what can be **built** side by side. If one of these slices builds on a provisional rule that another of them has
changed or settled, it merges only after the owner has approved that slice's amendment, as
[What is provisional](#what-is-provisional) says. That can happen among 5, 20 and 21, between 7 and 20, and between 19 and
22.

## Acceptance for the whole feature

On merged `main`, through the normal Studio entry point:

1. With a real engine, **File → Enso tables** opens, adds, configures, renames, rewires and undoes steps, and edits
   Code, with the same results as before. An edit whose evaluation fails now stays, with the problem marked, and undo takes
   it back.
2. With only configuration changed, the Python engine opens from the same menu and is edited with the same cards,
   wires, picker and Inspector. Code is hidden because it has none.
3. In CI the conformance suite passes for the reference engine, the Python engine, Bike and Structured, and for the parts of
   Enso listed under [Enso in CI](#enso-in-ci). It passes for real Enso locally.
4. No browser code names Enso or plans for a remote engine. Bike's and Structured's planners are reached only through v1.
5. Bike and Structured behave as before, apart from what [slice 19](#19-bike-and-structured-over-v1) lists.
6. A page whose connection drops during an edit shows how that edit ended, without being reopened. An engine that dies is
   noticed at once. If the session is lost, text that was not submitted is still there after reopening.
7. The reference engine commits asynchronously, with the results of nodes pushed as they finish.
8. A page that is reloaded finds the edits to its Enso project again, as long as the engine still holds them and the browser
   gives the page storage for the tab. **File → Start afresh** opens the project as it first was.

## Reused components and shared gaps

**Reused in the UI:** the shell, File and Edit menus, the shared host, `Workflow`, `WorkflowCanvas`, cards, ports, wires,
`ComponentBrowser`, `CardArguments`, `SourceEditor`, the Inspector and `DataTable`. This feature adds no controls to the
canvas. What it adds to the shared UI is **Reopen**, which [tries again by itself](#waiting-for-an-earlier-session), and the
section with [unsaved text](#unsaved-text-when-a-session-is-lost), once for every backend, and **Start afresh** in the File
menu for the entries that offer it. A test
(`src/features/session-shape.test.ts`) fails if shared features name a backend, import an adapter or ask what kind of
session they have. This feature needs no exception to it.

**Reused in the SDK:** `SessionCore`, `createStudioSession` and the contract suite, `DraftSession`, `GraphCommand`,
`discoverGraph`, `projectResults`, `tablePreview`, `StructuredGraph`, `WorkflowSession` and `notifySubscribers`.

**Moved, not rewritten:** session ownership from `transport.mjs`, the state machine from `src/enso-session.ts`, and
Enso's wire and append planners. The checks of address and origin move from each request to the handshake.

**Shared gaps closed once:** the [contract changes](#changes-to-the-session-contract), of which five of eight remain,
the receiver port, and [results and diagnostics on cards without a `document`](#a-gap-in-the-shared-card).

**Gaps left open:** connections from nodes with several outputs, Code colouring for each language, completions that an
engine supplies, the expression of a node and the `value` of a literal node in a project without Code, and, on every
engine but the reference one, no per-node progress and no cancel of a run.

## Room for later work

Each is a feature under rule 3, agreed by both sides, unless stated.

| Later work                                         | How it fits                                                                                                                                                                                                                                                                  |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Execution model on engines                         | `commit` may answer before its run ends, with progress in notifications. Per-node status is a state field. `cancel` and `run` are methods. The channel already goes both ways. A failed node can already be committed.                                                       |
| Large states                                       | Each state repeats every table. That is acceptable for one state per change, and wasteful for progress. `results` is optional, so a feature can leave it out and push or fetch results by output.                                                                            |
| Output control                                     | Optional fields on `run` and `open`, and an execution mode in the state.                                                                                                                                                                                                     |
| Grammars for Code                                  | Chosen in the page by `source.language`. No change to v1.                                                                                                                                                                                                                    |
| Widget registry                                    | `widget` may already grow. Extra settings are ignorable optional fields.                                                                                                                                                                                                     |
| Visualisations                                     | A `view` method with graph ID, revision, output, view name and parameters. It may answer with a binary message. `preview` stays as the summary.                                                                                                                              |
| Projects                                           | Methods to list, create and save. `open` already takes an ID.                                                                                                                                                                                                                |
| Browsing files, and wires into part of an argument | The features `browse-files` and `nested-connections`. Both are committed as [follow-up epics](2026-12-24-typed-values-design.md#follow-up-work), which describes them.                                                                                                       |
| Much larger files                                  | A new feature that sends a file in parts. A binary message stays one whole file under its [limit](#sizes).                                                                                                                                                                   |
| Completions in Code                                | **A known gap.** v1 has no way for an engine to supply completions, so another engine with Code offers none. Bike's come from the page, beside its session. That is a stopgap and not the design. A method that takes a position in the source can bring them, as a feature. |
| Nested graphs, functions                           | Node IDs are unique in the project and not just in one graph, so a node can later own a graph without making a `PortRef` ambiguous.                                                                                                                                          |
| Chat and data explorer                             | Both build `GraphEdit`s in the page through the same session and need no change. An agent outside the page would need two clients to share one session, which v1 does not offer.                                                                                             |
| A formal service listing                           | An OpenRPC description, generated from the same definitions as the schemas.                                                                                                                                                                                                  |

## Risks

- **Waiting on other work.** The typed values epic comes first, with fourteen slices. Its spec is approved, and none of it
  is built. The first part of the execution model design comes before slice 1, and does not exist. Nothing of the protocol
  is built before both. The owner chose this order knowingly.
- **The smallest push is designed before the execution model.** If that design wants something else, this document changes.
  It comes before slice 1 for that reason, and slice 17 tests it before Enso depends on it.
- **Length.** There are 21 slices. Most are small, and the owner can stop after slice 10 with a tested protocol, a
  second engine and no user-visible change. Slice 4 is the largest, even without the reconnection that slice 21 takes
  from it.
- **More moving parts than requests over HTTP.** Reconnection, pings and waiting messages are new, and v0 has proven none of
  them. They are in the host and the client, once each, and slices 4, 7, 20 and 21 test them with failures on cue. The rules
  for opening, leaving and reconnecting are [provisional](#what-is-provisional) until the owner has approved what the slices
  that build them bring back.
- **Two protocols for a while.** v0 and v1 coexist from slice 12 to 15. Sharing sessions and planning limits the
  duplicate to routing and projection.
- **A host that is no longer simple.** Owning sessions puts more in the host. Part of it is existing code, and the alternative
  puts it in every engine.
- **Engines have more to do.** A simple web server is no longer enough, and an engine must stay responsive while it computes.
  The Python engine shows what that costs. If it costs too much, slice 10 is early enough to say so.
- **A protocol shaped by Enso.** Expression text, calls written on a receiver and one output per node all come from it.
  The project without text and the early Python engine exist to expose this before the freeze.
- **Bike may feel slower.** Every edit is copied as text twice and no longer applies at once. Slice 4 measures the cost of
  the text while the channel can still change, and the owner sets a limit from it. Slice 19 is held to that limit. If it
  is not met, Bike stays as it is and the owner decides again before the freeze.
- **The second part of the execution model design has grown.** It now also covers types on every card, save locations and
  lists that commit at once, and the freeze waits for all of it, as the owner has confirmed. Only designs are needed, and
  slices 17 to 19 give it time.
- **Preview delay.** Planning now needs a round trip and a parse. If a real run shows visible delay, a form can submit
  without a separate preview, because commit plans again anyway.
- **CI time.** The job limit is 15 minutes, and the session work has already added a second browser build. The reference
  engine should share that build. Slices 8, 10, 14 and 19 record the time.

## Decisions needed

All 53 points are answered. Each stands as it was put to the owner, with its recommendation, and with the answer
below it. Where an answer differs from the recommendation or adds to it, the rest of this document follows the answer.
**No question is open**, and the owner approved the document as a whole on 30 December 2026. One area of it is
[provisional](#what-is-provisional), with three open points that are left to slices. The owner is asked again by every slice
that changes or settles a provisional rule.

> **Before you approve**
>
> _Note, 30 December 2026:_ the document is approved. This list stays as the record of what the owner was told, brought up
> to date with the owner's last two answers, on question 53 and on the merging of slices.
>
> - **The hour by the clock does not cut short a write limit that was set above it** (53), as you answered on 30 December.
>   The limit by the clock for an `open` or a write is the larger of the setting for that limit, which starts at an hour,
>   and the engine's write limit. After a sleep it can still end an edit. See
>   [Raised by the reviews](#raised-by-the-reviews).
> - **Approving this document approves no code yet.** Slice 1 also waits for the typed values epic and for the first part of
>   the execution model design, which nobody has written.
> - **Restricted mode rests on the engine.** With editing off, the engine's own refusals are what stop arbitrary Enso code.
>   Hiding controls in the page does not. The suite tests those refusals.
> - **Every website you visit can try to reach Studio's port over a WebSocket.** The check of `Origin` in the handshake is what
>   stops it. See [Security and trust](#security-and-trust).
> - **Committing a failed evaluation changes Code too**, and not only cards. From slice 18 on, Enso Code that fails becomes the
>   document, with the problem marked on it. Today it stays as a draft.
> - **The rules for opening, leaving and reconnecting are provisional**, as you decided on 30 December. You approve what they
>   guarantee to a user, and not yet how they do it. Nothing in them has been tried in a real browser. Slices 21 and 22 each
>   begin with a spike there (49). Every slice that changes or settles one of these rules brings you an amendment to approve.
>   Today those are slices 4, 5, 7, 8, 13, 14, 19, 20, 21 and 22, and there can be more. As you decided on 30 December, a
>   slice that builds on such a rule does not merge until you have approved that amendment. See
>   [What is provisional](#what-is-provisional).
> - **An engine must answer pings while it computes** (31). A simple single-threaded engine would look dead during a long run.
>   The guide says so at the start, and the suite tests it.
> - **A lost connection to an engine still loses the session** (30), and an edit that was running is then unknown. Only the
>   page's own connection can recover. Text that was not submitted stays on screen in both cases.
> - **A reload normally opens the project again at once, but not always.** If the browser crashed or its connection had already
>   failed, an engine that allows one session, such as Enso, says that it is busy for about 30 seconds. This follows from the
>   answers to 28 and 29.
> - **A reload loses the edits to an Enso project until slice 22, as it does today** (52). From then on the tab finds them
>   again, for as long as the engine holds them. That is not saving: Enso keeps a limited number of recently edited projects
>   in memory, and none once its server stops. You are asked before saved code runs again. **File → Start afresh** takes over
>   what a reload did until then. A duplicated tab starts from the beginning and does not show the edits of the first. All
>   this needs a browser that gives the page storage for the tab. Where it does not, a reload goes on losing the edits, and
>   Studio tells you so. See [The project key across a reload](#the-project-key-across-a-reload).
> - **Two Studios should not share an engine.** The second can end the first one's session. The first now says so.
> - **A refused edit is noticed later than today.** The page now plans Enso's edits itself, and refuses what its planner can
>   refuse before it sends anything. Over v1 only the engine plans. The card of a refused edit shows as running for a round
>   trip, and you may be asked for permission to run code for an edit that the engine then refuses. As an option, the client
>   could ask for a preview before each commit, at the cost of one more round trip. See [Preview](#preview).
> - **Bike and Structured change a little in slice 19**, although nothing in them is broken: an edit shows as running for a
>   moment, and new Code waits for the run before it. See [slice 19](#19-bike-and-structured-over-v1).
> - **How much slower Bike may become is not settled** (42). You set the limit after the measurement in slice 4.
> - **The freeze waits for more than before**: a short design for `nested-connections`, an engine that uses `opaque`, a
>   longer second part of the execution model design (48), and your approval of every amendment that changes or settles a
>   provisional rule. See [Freezing v1](#freezing-v1).
> - **The limit on waiting states holds in Studio's server, and not in the browser** (36, 50). This is weaker than what
>   question 36 said when you approved it. The server never holds more than the newest state and one on its way. A browser
>   may queue any number of states while the page's code is stalled, and the page works through them afterwards. The first
>   part of the execution model design has to say whether that is good enough once results arrive one by one.
> - **The 15 and 30 seconds that you approved are counted in ticks of a timer, with a limit of an hour by the clock** (47).
>   So are the 15 seconds that closing a project may take, and the 15 minutes after which an unused session is closed or
>   an edit is given up. They last longer by the clock while a machine sleeps or a browser slows a tab in the background.
>   The hour is not a hard cap. It takes effect when a timer next ticks, which is when the program runs again and can be
>   later, and the slot is free only after the engine has cleaned up. A page that lost its connection just before a
>   night's sleep therefore normally finds its session ended, and an edit that was running is unknown. With a healthy
>   connection, the session goes on after a sleep unless a limit has passed by the clock. A session in which nothing runs
>   ends once more than an hour has passed since you last used it, and that time does not count while an edit runs. An
>   edit that still runs is given up once its limit by the clock has passed since it started. That limit is an hour, or
>   the engine's own write limit where that was set above an hour (53). After either, reopening continues from the saved
>   work. The hour is a starting value and a setting. See [A limit by the clock](#a-limit-by-the-clock).
> - **Leaving a project can hold up the next one on the same engine** (51). With a healthy connection, Studio waits until the
>   engine has cleaned up, for up to about 10 seconds if the engine is slow. While Studio reconnects, it can be up to 15
>   after you leave, however long Studio had been reconnecting before, because it first tries to reach the old session, in
>   order to close it. Meanwhile it shows that the next project is opening. If the engine has not finished by then, the next
>   project can get "busy", with **Retry**. The wait holds on every engine, including one with free slots, where another
>   project need not wait. Projects on other engines are not held up. **Reopen** after a lost connection can also have to wait,
>   even on an engine with free slots. Studio then says why and for roughly how long, and tries again by itself. It cannot
>   tell its own old session from a project that is open in another tab. Once the time has clearly passed, it says that the
>   engine may be in use elsewhere, and goes on trying until you leave the project.

### For active thought

Three of these are the most costly to reverse and are marked **costly**.

1. **Approve the session spec first**, with contract changes 6, 7 and 8 recorded in it, and accept all eight
   [contract changes](#changes-to-the-session-contract)?
   Recommended: yes. Everything below assumes it.
   _Note, 25 December: mostly settled._ The session spec is approved and built, with 6, 7 and 8 in it. What is left is
   to accept changes 1 to 5, which add to or loosen types and alter no rule. Change 1 also loosens a check in the contract
   suite. Three requests under [Wording to follow](#wording-to-follow) belong here too:
   - a sentence added to session rule 2: a backend that has to wait publishes `pending` before `commit`, `undo` or `redo`
     returns its promise
   - a changed comment on `SessionCore.commit`: a refused commit "saves and evaluates nothing", in place of "sends nothing"
   - a new test in the contract suite for undo and redo, on every backend that makes them wait

   _Owner, 30 December 2026:_ accepted: contract changes 1 to 5 and the three wording changes. See [Changes to the
session contract](#changes-to-the-session-contract).
2. **Approve approach A**, versioned requests over HTTP beneath `SessionCore`?
   Recommended: yes.
   _Owner, 30 December 2026:_ **no, approach B.** v1 is JSON-RPC 2.0 over a WebSocket from the first slice, because it
   is the long-term solution and push is needed. Approach A is the alternative not taken. See
   [Approaches](#approaches) and [Transport](#transport).
3. **Costly. Who owns sessions, the host or each engine**?
   Recommended: the host. It reuses proven code and keeps engines simple. Changing later alters what every engine must do.
   _Owner, 30 December 2026:_ **the host.** With approach B it also handles reconnection, relays notifications, and
   holds one connection to the page and one to the engine for each session. See [Who owns
sessions](#who-owns-sessions) and host rules 3, 4 and 11 in [Host rules](#host-rules).
4. **Costly. May an engine commit an edit whose evaluation fails**, for Code as well as cards? For Code, the text the user
   submitted becomes the document even though it failed, and undo brings the old text back.
   Recommended: yes, as a choice for each engine. Enso and Bike keep rejecting for now. Changing later alters what
   `committed` means.
   _Note, 25 December: partly settled, and cheaper._ The owner approved this for the session contract on 24 December. The
   contract and its tests support it. So do the card and the Inspector in a project with a `document`, and
   [slice 1](#a-gap-in-the-shared-card) adds the rest. This point now asks only whether v1 carries it too.
   _Owner, 30 December 2026:_ approved, as a choice for each engine, **with a note**: moving Enso to commit failures
   is a named later slice and is not left open-ended. See [slice 18](#18-enso-commits-failed-evaluations).
5. **Costly. What must be settled before v1 is frozen**?
   Recommended: approved designs, but not builds, for the value model and the execution model.
   _Owner, 30 December 2026:_ approved, **with the execution model split.** Before slice 1: an approved design for
   push, per-node state, cancel, and what a reconnecting client is told it missed. Before the freeze: the rest, which
   is asynchronous commits in full and control of which outputs run. The other two conditions stand. See [The
execution model design](#the-execution-model-design) and [Freezing v1](#freezing-v1).
6. **Start the value model design now**, and require its approval before slice 9?
   Recommended: yes. It then changes only code in this repository.
   _Note, 25 December: the first half is moot._ The design is drafted in the
   [typed values spec](2026-12-24-typed-values-design.md). Its decision 11 asks to go further, so that slice 9 disappears.
   _Owner, 30 December 2026:_ approved, and the shared question is answered **yes**: the SDK is typed before the
   protocol's client is built. Slice 9 goes. This approves no other decision of the typed values spec. See [What comes
from the typed values spec](#what-comes-from-the-typed-values-spec) and [Typing the SDK before the
client](#typing-the-sdk-before-the-client).
7. **Refer to connections by port or by name**?
   Recommended: by port on the wire. The SDK keeps names until the value model is built.
   _Note, 25 December:_ if the SDK is typed first, it refers by port as well before the client is built, and the
   conversion between names and ports is not needed.
   _Owner, 30 December 2026:_ **by port, in the SDK as well as on the wire.** The conversion between names and ports
   is not needed. See [Arguments](#arguments).
8. **Zod or TypeBox as the schema source**, either being the SDK's first runtime dependency?
   Recommended: Zod, for its smaller cost in the browser. TypeBox if having no conversion step matters more.
   _Owner, 30 December 2026:_ Zod, with its `mini` build, and JSON Schema generated and committed. **In addition**,
   the Python engine validates against the published schema. There are three sets of schemas: requests, replies and
   notifications. See [Schema](#schema).
9. **Defer push**, keeping five-second checks and numbered states?
   Recommended: yes, as the first part of the execution model.
   _Owner, 30 December 2026:_ **no, push from the first build, minimal first.** It pushes whole-state changes and that
   an engine has gone. A commit still waits for its evaluation and is answered once. There is no polling fallback: a
   client that reconnects asks for the current state once. **On one condition**: an asynchronous commit with pushed
   node results is built and proven on the reference engine before Enso moves to v1. See
   [Notifications](#notifications) and [slice 17](#17-an-asynchronous-commit-on-the-reference-engine).
10. **Run other engines as separate processes behind Studio's own address**, with Enso staying inside Vite for now?
    Recommended: yes.
    _Owner, 30 December 2026:_ yes. The page opens one WebSocket to Studio's own address. `Origin` and `Host` are
    checked on the upgrade, the session token travels in the first message, the proxy works on messages, and the
    host's reconnection and security rules are tested in this repository. See [Where the engine
runs](#where-the-engine-runs) and [Security and trust](#security-and-trust).
11. **Require an explicit setting before a separate engine may run user code**, and refuse it on the preview server?
    Recommended: yes, matching the policy for Enso.
    _Owner, 30 December 2026:_ approved. See [Security and trust](#security-and-trust).
12. **Accept generic colouring for a new engine's Code**, as the one exception to "no browser change"?
    Recommended: yes. The Code is still readable and editable.
    _Owner, 30 December 2026:_ approved, **plus an optional language name**, so that Studio can pick a bundled grammar
    later without a protocol change. It is `language` on the source and not in `hello`. The reasons are under [Source
as an optional part](#source-as-an-optional-part).

### Defaults, unless the owner objects

13. A draft protocol carries a number that must match exactly.
    _Owner, 30 December 2026:_ accepted. See [Drafts](#drafts).
14. #70 finishes on v0, and slice 13 carries its features over.
    _Note, 25 December: the first half is done._ #70 is closed and on `main`.
    _Owner, 30 December 2026:_ accepted. See [slice 13](#13-features-from-70).
15. The user starts a separate engine. The host could later start one from a configured command.
    _Owner, 30 December 2026:_ accepted. See [Registering engines](#registering-engines).
16. A token is required between Studio and a separate engine.
    _Owner, 30 December 2026:_ accepted. The host sends the token when it connects to the engine. See [Security and
trust](#security-and-trust).
17. An engine is meant for one Studio at a time.
    _Owner, 30 December 2026:_ accepted. The first Studio gets a clear message when a second one takes its engine. See
    [engine rule 15](#engine-rules).
18. Engines are registered through start-up configuration.
    _Owner, 30 December 2026:_ accepted. An engine's address is a `ws://127.0.0.1` one. See [Registering
engines](#registering-engines).
19. An open or a write may take 15 minutes, unless configured otherwise.
    _Owner, 30 December 2026:_ accepted, **plus a regular ping** on each connection, so that a dead engine or a
    dropped connection is noticed in seconds. See [Keeping a connection alive](#keeping-a-connection-alive).
    _Note, 30 December:_ [question 53](#raised-by-the-reviews) asked whether the later limit of an hour by the clock may
    shorten a time that was configured above it. The owner has answered that it may not.
20. Engines may send their own error text to the page, never to logs. Enso keeps its fixed messages for now.
    _Owner, 30 December 2026:_ accepted. See [Errors](#errors).
21. A small Python engine is built in slice 10, before Enso moves to v1 if possible, and is proven in the menu before the
    freeze. It waits for the value model only if that design is approved by the time slice 8 merges.
    _Note, 25 December:_ if the SDK is typed first, the engine is typed from the start and waits, through slice 7, for
    five typed values slices and the fix of #99.
    _Owner, 30 December 2026:_ accepted, **adjusted.** The engine is typed from the start, stays small and is still
    built before Enso moves to v1. It is no longer standard library only, because it needs a WebSocket library and a
    schema validator. See [slice 10](#10-a-minimal-python-engine).
22. A command with no sample is reported as unproven, and does not fail by itself.
    _Owner, 30 December 2026:_ accepted. See [Running it against any engine](#running-it-against-any-engine).
23. The reference engine appears in the File menu, but only in browser tests.
    _Owner, 30 December 2026:_ accepted, **but replaced by decision 25.** The reference engine is in the menu of the
    browser tests until Bike and Structured run over v1 there. See [Reference engine](#reference-engine).
24. This is a new epic with one sub-issue per slice, linked to #70, with the closed #36 and #50 as background.
    _Note, 25 December:_ #70 is closed too. #81 is the open issue that this work serves.
    _Owner, 30 December 2026:_ accepted, **adjusted**: three pieces of work and not one epic. The typed values epic
    comes first, the execution model design is written in parallel with it, and then comes the protocol epic. Slice 9
    goes, and at least slices 17, 18 and 19 are added. See [the combined order](#typing-the-sdk-before-the-client).

### Added in the owner's review

Added on 26 December 2026 and numbered last so that no earlier point is renumbered. It needs active thought.

25. **Should Bike and Structured use v1 as well**, so that every editable backend reaches the canvas through
    `remoteSession`? As drafted they stay in the browser and implement `SessionCore` themselves, and only tests serve
    them over v1. See [How each backend relates](#how-each-backend-relates).
    - **As drafted.** Nothing moves. The cost is two kinds of backend in the app, and rules of v1 that the two built-in
      projects never exercise outside tests.
    - **Over v1, inside the browser.** `remoteSession` already takes its `fetch` from the app, so the app can hand it one
      that passes each request to an engine in the page or in a worker. Bike and Structured become v1 engines, and the
      app has one session implementation for every editable backend. The costs: every state and result is copied as
      JSON where it is shared in memory today; what Bike uses and v1 does not carry (`WorkflowSnapshot`, `Step`,
      `editableValue`) must enter v1 or be dropped; Bike is treated as unable to abandon Code, as every engine over v1
      is; and the host's work (sessions, one write at a time, limits) needs an equivalent in the page.

    Recommended: keep them in process for this epic, and settle the question before [the freeze](#freezing-v1), because
    whatever Bike needs from v1 is cheap to add before it and costly after. If the answer is yes, the move is one more
    slice after the Python engine and before slice 16, and the slices before it are unchanged.

    _Owner, 30 December 2026:_ **yes, decided now.** From the first slice, `remoteSession` and the host's core are
    written against a small channel interface that assumes neither a WebSocket nor a server, and the core has no
    server dependencies. The move is a late slice, after the Python engine and before the freeze, so that whatever
    Bike needs is in v1 or deliberately dropped before then. The read-only sample stays in process. Bike's latency is
    measured. See [The channel](#the-channel) and [slice 19](#19-bike-and-structured-over-v1).

### Raised by the rework

The answers above left choices that the owner had not seen. The owner answered all twenty on 30 December 2026 as well, and
accepted every recommendation.
Those marked **costly** are hard to change once another engine exists or v1 is frozen. Questions 41, 43 and 44 are
defaults, and the others need active thought.

26. **Costly. One WebSocket for each session, or one for each page?**
    - **For each session.** A message belongs to a session because of its connection. No message carries an identifier that
      could be wrong, a large state of one project does not hold up another, and one that drops affects one project. The
      cost is another connection for each remote project that is open.
    - **For each page.** One connection to keep alive. Every message then names its session, for engines too, and the host
      has to share one line fairly.

    Recommended: for each session. See [Addresses](#addresses).

    _Owner, 30 December 2026:_ approved: one WebSocket for each session.

27. **Costly. Where do the session token and the project key travel?** The owner asked for the first message.
    - **In `hello`**, which is always that message. The whole connection is identified at once. The cost: both become part
      of the one message that is frozen for good.
    - **In `open`, `resume` and `saved-source`.** `hello` stays smaller. Three messages then carry them, and the host has a
      connection that it cannot name.

    Recommended: in `hello`. See [Hello](#hello).

    _Owner, 30 December 2026:_ approved: in `hello`.

28. **What happens to an edit that is running when the page's connection drops and returns?**
    - **The edit goes on, and the page asks for its outcome.** The user sees how it ended. The cost is a method `outcome`, a
      reply that the host keeps, and a rule that tells leaving from dropping.
    - **The outcome is unknown and the session is lost**, as on v0. Simpler, but the page would be told less than the host knows.

    Recommended: the first. A page that is closed or reloaded ends its session at once, because the browser says so with
    close code 1001. This concerns only the page and the host, so it can change later. See
    [When a connection drops](#when-a-connection-drops).

    _Owner, 30 December 2026:_ approved: the edit goes on, and the page asks for its `outcome`.

29. **How long may a page be away, and what does the user see meanwhile?**
    - **The host waits 30 seconds, the page tries for 15, and nothing new is shown.** A running card goes on showing as
      running, and a new edit is refused with a reason. The session contract does not change.
    - **A new state, "reconnecting", in the session contract.** Clearer for a long gap. Every backend and the canvas would
      have to know it, for something that should be rare on one machine.
    - **Longer times.** They survive a page that the browser has suspended, and hold an engine's only slot for as long.

    Recommended: the first. The times are settings of the host and the client.

    _Owner, 30 December 2026:_ approved: the host waits 30 seconds, the page tries for 15, and there is no new state. **With
    two additions**: the slice that builds it tests a laptop that sleeps and a tab in the background, and when a session has
    expired, the page keeps the user's unsaved text on screen, in Code and in cards that were not submitted, so that it can
    be submitted again after reopening. See [Keeping a connection alive](#keeping-a-connection-alive), slices
    [4](#4-the-v1-host), [7](#7-the-v1-client-and-session-conformance) and
    [8](#8-separate-process-registration-proxy-and-conformance-command), and
    [Unsaved text when a session is lost](#unsaved-text-when-a-session-is-lost).

30. **Costly. Does a session survive a dropped connection between the host and the engine?**
    - **No.** The engine ends the session and frees its slot. Every author has one simple rule, and a crashed host leaves
      nothing behind.
    - **Yes, with `resume` for engines too.** Each author then has to keep sessions without a connection, time them out and
      store replies. That is the work which decision 3 gave to the host.

    Recommended: no. See [engine rule 16](#engine-rules).

    _Owner, 30 December 2026:_ approved: it does not. **With the same addition**: when the engine goes, the page keeps
    unsaved text on screen. See [Unsaved text when a session is lost](#unsaved-text-when-a-session-is-lost).

31. **Costly. Who sends pings, and in what form?**
    - **The host, as WebSocket ping frames, every five seconds**, to engines and pages, and an `alive` notification to the page,
      because a page cannot see ping frames. Libraries answer them without any work by the author. The cost: an engine
      must not block the thread that serves its connection, even during a run.
    - **A JSON-RPC method `ping`.** The same on every channel. Each engine has to implement it, and it blocks in the same way.
    - **The engine pings too.** It notices a dead host sooner. On one machine a dead host closes its connections anyway.

    Recommended: the first. Two missed in a row count as dropped. See
    [Keeping a connection alive](#keeping-a-connection-alive).

    _Owner, 30 December 2026:_ approved: ping frames from the host every five seconds, and `alive` to the page. **With three
    additions**: the author guide says prominently that an engine must stay responsive while it evaluates, and shows the
    pattern for Python; the conformance suite tests that a slow run does not lose the session; and the small Python engine
    is built that way and verified against a real WebSocket library. See [engine rule 17](#engine-rules),
    [Running it against any engine](#running-it-against-any-engine) and [slice 10](#10-a-minimal-python-engine).

32. **Costly. How does the host give an engine its token?**
    - **In the `Authorization` header of the handshake.** The engine refuses a stranger before it has a connection and before
      it reads a message. The host may set headers. Only a page may not.
    - **In the first message**, as the page does with its session token. One way for both, but every engine then accepts a
      connection from any website and must reject it itself.

    Recommended: the header. See [Security and trust](#security-and-trust).

    _Owner, 30 December 2026:_ approved: the `Authorization` header of the handshake.

33. **What is the form of the channel interface?**
    - **Whole messages as text, or as bytes where a feature says so, and an end that is `ended` or `dropped`.** One parser and
      one size limit for sockets and message ports.
    - **Objects on a message port, and text on a socket.** Saves writing and reading JSON in the page. There would be two forms to
      validate and test, and an object can hold what JSON cannot.

    Recommended: the first. If Bike proves slow, the second can be added inside the page without changing v1. See
    [The channel](#the-channel).

    _Owner, 30 December 2026:_ approved, **on a condition**: Bike's speed over the text channel is measured early, in the
    slice that builds the channel and the in-memory pair, and not left to slice 19. If text costs too much, objects on a
    message port are taken then. See [slice 4](#4-the-v1-host).

34. **Costly. How much of JSON-RPC 2.0 does v1 use?** As written: parameters by name only, integer IDs that rise through a
    session, no batches, no requests from an engine, a `v1/` prefix on methods, and Studio's own error code in `data` beside
    the integer that JSON-RPC wants.
    - **This part.** An author can still use a general library, and has less to get wrong. Refusing batches is narrower than
      the specification.
    - **All of it.** Batches have no use here, because the replies to a batch come together.

    Recommended: this part. See [Messages in JSON-RPC](#messages-in-json-rpc).

    _Owner, 30 December 2026:_ approved: the stated part.

35. **Costly. How are large messages and files carried?** `files/add` was designed as an HTTP body.
    - **One binary message**: a line of JSON, then the bytes. The same framing as designed, and nothing is a third larger. One
      file of 5 MiB holds up the page's other requests for a moment.
    - **Base64 in JSON.** Text only, simpler to describe, a third larger, and held twice in memory.
    - **A separate HTTP upload.** The engine and the host would need a second protocol, with its own checks.

    Recommended: a binary message, only under the feature that needs it, and the two limits under [Sizes](#sizes).

    _Owner, 30 December 2026:_ approved, **with a note**: a much larger upload limit later means an upload in parts, as a
    new feature, and not a larger single message.

36. **What does the first build do when states come faster than a page takes them, and what is a returning page told?**
    - **Only the newest whole state waits, and a returning page asks for the newest once.** Memory is bounded. A page is never
      told that it missed something in between.
    - **Keep and replay every state.** Needed only if each message carries a part. The execution model design may need it for
      node results, and then brings it as a feature.

    Recommended: the first. See [Notifications](#notifications).

    _Owner, 30 December 2026:_ approved: only the newest whole state waits, and a returning page asks once.

    _Note, 30 December:_ "Memory is bounded" holds for the host only. Over a WebSocket, v1 promises no bound for what a browser
    queues while the page's code is stalled. See [question 50](#raised-by-the-reviews).

37. **What must the first part of the execution model design cover besides the owner's four subjects?** Two gaps:
    - Slice 17 builds an asynchronous commit before Enso moves, but "asynchronous commits in full" are only due before the
      freeze. Recommended: the first part describes the **smallest** asynchronous commit, and slice 17 builds that one. The
      alternative is a separate approval before slice 17.
    - On v0, closing a list of live choices also stops the engine's query. The first build of v1 cannot cancel a read. It
      ignores the late reply. Recommended: `cancel` covers reads as well as runs, and is there before slice 13 brings live
      choices to v1. The alternative is a method that cancels only reads, from slice 4 on.

    _Owner, 30 December 2026:_ **both recommendations approved.** The first part also describes the smallest asynchronous
    commit, which slice 17 builds. `cancel` covers reads as well as runs, and exists before slice 13. The first part
    therefore has six subjects. See [The execution model design](#the-execution-model-design).

    _Note, 30 December:_ [question 50](#raised-by-the-reviews) adds a seventh, flow control for pushed results.

38. **When does Enso start to commit failed evaluations?**
    - **After v0 is removed, and before the freeze**, as slice 18. One path changes, and a real engine with Code proves the
      outcome while v1 can still change. The freeze waits for it.
    - **With the move to v1**, in slice 12. Sooner, but that slice promises the same behaviour as before, which is how it is checked.
    - **After the freeze.** The freeze comes sooner, and only small engines have proven it.

    Recommended: the first.

    _Owner, 30 December 2026:_ approved: slice 18, after v0 is removed and before the freeze.

39. **Costly. What enters v1 for Bike?**
    - **One field**: `value` on a node that is itself a literal, in place of `editableValue`. Any engine with named numbers can
      use it. `WorkflowSnapshot` and `Step` are built in the client. Completions in Code and project files stay in the page,
      beside the session.
    - **Completions as well**, as a method. Another engine with Code could then offer them. No such engine exists, and a
      feature can bring the method later without a new major version.
    - **Nothing.** Number cards would then lose their colour and their simple value field.

    Recommended: the one field. See [slice 19](#19-bike-and-structured-over-v1).

    _Owner, 30 December 2026:_ approved: `value` on a literal node. **With an addition**: completions supplied by an engine
    are recorded as a known gap, so that Bike's completions in the page are not taken for the final design. See
    [Room for later work](#room-for-later-work).

40. **Where do Bike's and Structured's engines run?**
    - **In the page, joined to the host's core by message ports.** Structured's file is written from its graph, which the page
      can then still read. DuckDB already has a worker of its own. Planning runs where it runs today.
    - **In a worker.** The page stays free while an engine plans. Saving Structured then needs a method, and Bike's worker
      would start another.

    Recommended: in the page. Moving to a worker later changes only which end of the port is where. In both cases the host has
    no idle limit there, so that a project that waits behind another one keeps its undo history.

    _Owner, 30 December 2026:_ approved: in the page, over message ports, with no idle limit.

41. **How does a user learn that Studio is open at the wrong address?** A refused handshake looks like any failure to the page.
    Recommended: refuse it with 403, and let Studio check its own address first. The alternative is to accept the connection,
    explain, and close it, which also answers any website that asks.

    _Owner, 30 December 2026:_ approved: 403, and Studio checks its own address first.

42. **How much slower may Bike become?** The owner asked for its latency to be measured, and not what follows from it.
    Recommended: the finished card appears at most 50 ms later than before in 95 of 100 edits, on the sample and on the
    largest table that Bike accepts. If slice 19 cannot meet that, Bike stays in process and the owner decides again before
    the freeze. The figure is a proposal and rests on no measurement.

    _Owner, 30 December 2026:_ **the shape approved, and not the figure of 50 ms.** The limit is set after the early
    measurement of question 33. Until then the placeholder is: the whole time from an edit to the finished card stays under
    100 ms on Bike's sample, and the added delay on the largest accepted table is reported and not capped. If slice 19 cannot
    meet the limit, Bike stays in process and the owner decides again before the freeze. See
    [slice 19](#19-bike-and-structured-over-v1).

43. **Are the slices cut and numbered well?** Old numbers stay, because the typed values spec refers to them, and the new
    slices are 17 to 20. Slice 20, the WebSocket endpoint, is an addition that the owner did not ask for. It keeps the
    handshake and its security out of the largest slice, so that they are reviewed on their own.
    Recommended: yes. Nothing travels over HTTP in between. Until slice 20 lands, v1 runs only over channels in memory.

    _Owner, 30 December 2026:_ approved, with slice 20.

44. **May the server's part depend on the package `ws`?** Node has a WebSocket client and no server.
    Recommended: yes. It is pinned like every other dependency and never reaches the browser.

    _Owner, 30 December 2026:_ approved.

45. **Should a card show an `expression` when the project has no Code?** This is older than the rework, and was left to the owner
    without a number. Today such an engine would pass conformance and show nothing. See
    [A gap in the shared card](#a-gap-in-the-shared-card).
    Recommended: not now. The author guide says that expressions show only with Code, and a slice is added when an engine
    needs more. The alternative is to include it in slice 1.

    _Owner, 30 December 2026:_ **not now, with an addition**: the spec and the author guide state clearly that an argument's
    `expression` value is shown by its widget in any project, and that it is separate from a node's own expression, which
    shows only with Code. See [Arguments](#arguments) and [slice 2](#2-schema-meaning-and-conversion).

### Raised by the answers

The answers to questions 29 and 30 left one choice that the owner had not seen. The owner answered it on 30 December 2026
as well. It changes the shared UI and not v1, so it can change later.

46. **How does unsaved text get from a lost session to the reopened project?** On `main`, reopening goes through **File** and
    discards it.
    - **It is shown with the reopened project, to copy.** The banner has **Reopen**, and the text stays in a section of its
      own until the user dismisses it. Nothing is overwritten, and the user sees what the project holds now. The cost is that
      a card has to be filled in again by hand.
    - **It is put back by itself**, as a draft of Code and as waiting cards. The least work for the user. But the draft of
      Code is the whole text of an older document, and submitting it could undo an edit that was saved after all. A waiting
      card may no longer find its producer.
    - **It stays only in the lost project**, as today, and has to be copied before reopening. Nothing to build, but whoever
      reopens first loses the text, which is what the owner wants to avoid.

    Recommended: the first. Putting Code back with one press can be added later, once it can show what differs. See
    [Unsaved text when a session is lost](#unsaved-text-when-a-session-is-lost).

    _Owner, 30 December 2026:_ approved: the first, with **Reopen** on the banner. **With an addition**: the text survives the
    reopen itself. A reopen that fails, or reopening twice, does not lose it, and it stays until the user dismisses it. See
    [slice 14](#14-switch-studio-to-v1).

### Raised by the reviews

Council's reviews of the answers found six choices that the owner had not made, 47 to 52. The owner answered them on 30
December 2026 as well, and took the recommendation of four. In questions 47 and 52 the owner chose another option. None of
the answers changes a message of v1. A later review found one more, 53. The owner answered it on the same day
too, and took the recommendation.

47. **Are the 15 and 30 seconds of question 29 counted by a running timer or by the clock?** While a machine is awake and the
    tab is in front, both are the same. The same choice holds for the 15 seconds of silence after which a page gives up on a
    connection, and for the 15 seconds that [closing a project](#client-behaviour) may take while the next one on the same
    engine waits.
    - **By the ticks of a timer.** Time counts only while the program runs. After a laptop has slept, page and host go on
      where they stopped, and the session is still there. The cost is that it can take longer by the clock. A tab in the
      background may get one tick a minute, and then needs three minutes to notice a silent connection and up to 15 to give
      up on a host that has gone. A session whose page dropped just before the lid was closed holds the engine's slot until
      up to 30 seconds after it is opened again. A project that waits for a close is held up in the same way: until up to 15
      seconds after the lid is opened, or for up to 15 minutes in a tab that stays in the background. The figures for such a
      tab assume that the browser still delivers one tick a minute. If it delivers fewer, or none, the waits are longer.
    - **By the clock.** 30 seconds are always 30 seconds. A page that dropped just before the machine slept for longer than
      that finds its session ended afterwards, and an edit that was running is unknown. If a sleep takes the silence past 15
      seconds, the page can also take a healthy connection for a silent one, and has to resume. A shorter sleep need not
      cause that. A close that takes longer than 15 seconds by the clock is given up as soon as the page runs again, and the
      next project goes ahead. It can get `busy` if the old session still holds the slot.
    - **By ticks, with an upper limit by the clock**, such as an hour. Nothing is held overnight. It is one more rule and one
      more number to choose and test.

    Recommended: ticks. A laptop that sleeps is the case that the owner asked to have tested, and ticks lose nothing there.
    The price is the longer waits, which cost time and no work.
    See [Keeping a connection alive](#keeping-a-connection-alive).

    _Owner, 30 December 2026:_ **the third**: by the ticks of a timer, with an upper limit by the clock. The owner named no
    figure. This document starts with one hour, as a setting of the host and of the client, with tests. See
    [A limit by the clock](#a-limit-by-the-clock).

    _Note, 30 December:_ "Nothing is held overnight" says more than the limit does. It takes effect with the first tick after
    a sleep, and the slot is free only once the engine has cleaned up. The limits on an unused session and on a write are now
    measured in the same way. All of this is [provisional](#what-is-provisional).

    _Note, 30 December:_ [question 53](#raised-by-the-reviews) asked whether the hour may shorten a write limit that was set
    above it. The owner has answered that it may not: for an `open` or a write, the limit by the clock is the larger of
    its setting, an hour unless it is changed, and the engine's configured write limit.

48. **Must all five subjects of the second part of the execution model design be approved before the freeze?** The owner named
    the first two for that time, in decision 5. The other three come from the answers to decisions 14, 16 and 18 of the typed
    values spec, which do not say when. This document put them there as well. The freeze waits for whatever takes longest.
    - **All five.** Together they show what results, cancel and saving need from v1, while a change is still cheap. Only
      designs are needed, and slices 17 to 19 give them time.
    - **Only the first three**: asynchronous commits in full, control of outputs, and real types on every card. These can
      change what the central messages carry. Save locations and folders are new types, and an older Studio leaves out a
      type that it does not know. Lists that commit at once build on the first subject. Both could be designed after
      the freeze, and would come as features. The risk is a need that shows up too late, and then costs a feature or a new
      major version.
    - **Only the first two**, which are the ones that the owner named for this. The freeze waits for the least. But the
      owner has since made real types on every card a requirement, and they have to arrive without a query for each card.
      That can change the central messages, and v1 would be frozen before anyone had looked.

    Recommended: all five. See [The execution model design](#the-execution-model-design).

    _Owner, 30 December 2026:_ approved: all five.

49. **Do `resume` and `outcome` get a slice of their own?** Slice 4 is the largest. Council asked for exact rules on who
    owns a session, and they made it larger still.
    - **Yes, as slice 21**, after slice 4 and before slice 7, beside slices 5 and 20. Both PRs are easier to review, and the
      rules that decide whether an edit is reported truthfully are reviewed alone. The cost is one more PR that slice 7 waits
      for. In between, a dropped channel ends its session. No user sees that, because nothing uses v1 yet.
    - **No, they stay in slice 4.** One PR fewer, and the host is complete when it lands.

    Recommended: yes. No other slice changes its number or its place. See [slice 21](#21-reconnection).

    _Owner, 30 December 2026:_ approved: slice 21. **With an addition**: it begins with a short spike in a real browser, with a
    dropped socket, a throttled timer in a background tab, a stalled page and a laptop that sleeps, before its design is
    treated as final. If the spike changes a rule, this document is amended then, with the owner's approval.

    _Note, 30 December:_ the owner has since marked the whole area [provisional](#what-is-provisional). Slice 22 begins with a
    spike as well.

50. **Does a page confirm each state that it has taken?** Question 36 said that memory is bounded when states come faster
    than a page takes them. Over a WebSocket that is true of the host only. A browser may go on reading and queue messages
    for a page whose code is stalled, and it tells nobody.
    - **Not in the first build.** The host's memory is bounded, and the browser's queue is not. Few states can gather,
      because one is pushed only when something changes without an edit, and the page still ends with the newest. A
      confirmation can come later as a feature. The first part of the execution model design has to say whether results that
      arrive one by one need it.
    - **Yes, from the first build.** The host sends the next state only when the page has confirmed the last, so at most one
      waits in the browser, as over a message port. The cost is one more message from the page, and rules for a confirmation
      that is lost with its connection.

    Recommended: not in the first build. See [Notifications](#notifications).

    _Owner, 30 December 2026:_ approved: not in the first build. **With an addition**: flow control for pushed results is a
    subject of its own in the **first** part of the execution model design, which is approved before any protocol code. That
    part now has seven subjects. See [The execution model design](#the-execution-model-design).

51. **Which projects wait while Studio closes the one that was left?** On a healthy connection that takes as long as the
    engine's cleanup, and up to about 10 seconds. If the connection has dropped, it can take up to 15 after the project was
    left, however long Studio had been reconnecting before, because Studio first reconnects in order to close the old session.
    - **Every project on the same engine.** One rule for every engine. The cost is a wait that is not needed when another
      project is opened on an engine that still has a free slot.
    - **Only a project that finds no free slot.** The page cannot see the slots. It would send the `open` at once and, after a
      `busy`, wait for the close and try once more. The same project would still wait from the start. The cost is two rules
      and a second attempt. If the engine stays full because of another tab, the wait and the second attempt are wasted.
    - **Every project on an engine that allows one session**, which `hello` says, and on other engines only the same project.
      There is no second attempt. If other tabs hold the remaining slots, the user sees `busy`, with **Retry**, although a slot
      is about to be free.

    **The same project is a choice of its own**, whichever is taken. It means a project opened again from the same page. The
    wait can end without a confirmation, when Studio loses the old session or the time runs out. On an engine with a free slot,
    the same project could then open while the old session is still saving. It would show an older state, and the late save
    could overwrite what the user does next. The page cannot prevent that, because it does not know when the old session has
    finished.
    - **The engine allows one session at a time for each project**, and answers `busy` until then. This is
      [engine rule 11](#engine-rules). An engine with one slot does so anyway. The others have one more rule to follow, and
      the user may have to press **Retry**. That includes **Reopen** after a lost connection: even on an engine with free
      slots, the project can say `busy` until the host has given up the old session, after up to 30 seconds, and the engine
      has cleaned up. The rule does not forbid two tabs. Another tab or a reloaded page has a project key of its own, so its
      project is another one to the engine and is not affected.
    - **No rule.** The project opens at once, and an engine with several slots may lose work in this case.

    Recommended: the first of the three, with the rule for the same project. Enso allows one session, so it would gain nothing
    from the other two. None of these choices changes a message of v1, so the wait can be narrowed once an engine with several
    slots is in use. See [Client behaviour](#client-behaviour).

    _Owner, 30 December 2026:_ **both parts approved**: every project on the same engine waits, and an engine allows one
    session at a time for each project. **With an addition**: after a lost connection, **Reopen** says why it is waiting and for
    roughly how long, and tries again by itself, so that the user does not have to go on pressing a button. See
    [Waiting for an earlier session](#waiting-for-an-earlier-session) and [slice 14](#14-switch-studio-to-v1).

    _Note, 30 December:_ the answer to question 52 changes one sentence above. Until
    [slice 22](#22-the-project-key-across-a-reload) a reloaded page has a project key of its own. From then on a page that is
    reloaded in the same tab has the same key, so its project **is** the same project, and waits like **Reopen**. Another tab
    still has another key, also when it was duplicated.

52. **Does a page keep its project key across a reload?** An engine finds saved work by this key. On `main` the page keeps it
    only in memory, so after a reload an Enso project opens as it first was. The edits made before the reload cannot be
    reached any more, although the engine may still hold them.
    - **No, as today.** Nothing to build, and a reload stays the way to start afresh, as
      [Enso's guide](../../enso-local.md) says. The cost is that an accidental reload, or a browser that crashes, loses the
      edits to a project on a remote engine.
    - **Yes, for each tab**, in the browser's session storage, which belongs to one tab and outlasts a reload. This protects
      the edits for as long as the engine keeps them. The project after a reload is then the
      [same project](#engine-rules), so if the old session has not ended, it says `busy` for up to 30 seconds and the cleanup,
      even on an engine with free slots. The user is asked before saved code runs again, and needs another way to start
      afresh. A duplicated tab can begin with a copy of the storage, and so of the key. Only one of the two could then have
      the project open, unless a rule is added for that.
    - **Yes, for all Studio tabs on the same origin**, which means the same address and port. The key is then in the browser's
      local storage, which these tabs share. This also protects the edits when a tab is closed. The costs are those of the
      second, and every such tab has the same key, so two of them can no longer have the same project open.

    Recommended: no, for this feature. It is what users have now. The page chooses the key, so keeping it later changes no
    message of v1. How a user gets back to earlier work belongs with listing, opening and saving projects, which is a
    [non-goal](#non-goals) here. See [Open](#open).

    _Owner, 30 December 2026:_ **the second: yes, for each tab**, in the browser's session storage, as a small slice of its
    own. **With it**: engine rule 11 applies after a reload, with the same message as **Reopen**; the user is asked before saved
    code runs again; there is another way to start afresh; a duplicated tab gets a new key; and Studio does not promise more
    than the engine keeps. See [The project key across a reload](#the-project-key-across-a-reload) and
    [slice 22](#22-the-project-key-across-a-reload).

53. **May the hour by the clock shorten a write limit that was set above it?** An `open` or a write may take 15 minutes, unless
    configured otherwise (19). The answer to question 47 added a [limit by the clock](#a-limit-by-the-clock), which starts at
    an hour, and this document later applied it to these limits too. An engine can be registered with a `writeLimitSeconds`
    above 3600, and the registration has no field that raises the hour.
    - **No. The limit by the clock for an `open` or a write is the larger of an hour and the engine's write limit.** A limit
      that someone set on purpose is honoured in full on a machine that stays awake. The cost is that the limit by the clock
      is no longer one number. After a sleep, the host waits for as long as that engine's limit, and not only for an hour,
      before it starts to end such an edit, and the engine can hold the slot during its cleanup after that. With the usual
      15 minutes an edit has 45 minutes to spare before the clock matters. With a limit above an hour it has none: ticks and
      clock then have the same figure, so any sleep comes straight off the time that the edit has to run. "Stays awake"
      also means a clock that runs normally, because a clock set forwards counts as time passed.
    - **Yes. The hour ends every write**, as this document said before. One number holds for every wait. The cost is that an
      edit on such an engine is given up after an hour, also on a machine that never sleeps, and its outcome is `unknown`.
      A configured limit above an hour then works only if the hour is raised as well, for every wait at once.
    - **A write has no limit by the clock at all**, only its ticks. The simplest rule for a long edit, and a sleep never ends
      one. The cost is that an edit that hangs when the lid is closed holds the engine's slot through the whole sleep and
      then for the ticks that it had left, on every engine, also with the usual 15 minutes.

    Recommended: the first. The hour is there so that nothing is held long after a sleep, and not to overrule a setting. For an
    engine with the usual 15 minutes nothing changes. None of the options changes a message of v1.

    _Owner, 30 December 2026:_ approved: the first. The limit by the clock for an `open` or a write is the larger of one
    hour and the engine's configured write limit. See [A limit by the clock](#a-limit-by-the-clock).

    _Note, 30 December:_ the hour is the starting value of a setting. Where the setting is changed, the larger is taken of
    the setting and the engine's write limit, so that a host whose limit by the clock is set above an engine's write limit
    is not cut back to that write limit.
