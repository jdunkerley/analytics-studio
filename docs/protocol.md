# Studio HTTP protocol

The browser reaches a remote engine through JSON requests under
`/api/studio`. This page records the protocol as implemented by the
[Enso adapter](../server/enso/transport.mjs) and its
[client](../src/projects.ts). It is the starting point for a second
engine, so the [limitations](#limitations) matter as much as the
endpoints.

The protocol has no version number and no shared schema yet. Treat this
page as a description, not a stable contract.

## Transport

- Every request is a `POST` with a JSON object body. `Content-Type` must
  be exactly `application/json`, with no charset suffix. A `/commit` that
  carries a file is the [one exception](#file-uploads).
- Requests must come from `127.0.0.1` with matching `Host` and `Origin`
  headers. `localhost` and `::1` are refused.
- JSON bodies are limited to 64 KiB.
- The server never pushes. The client polls `/status` every five seconds.

### Headers

| Header             | Value                     | Purpose                                                                                                          |
| ------------------ | ------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `X-Studio-Session` | UUID chosen by the client | Identifies the owner of the open session. One owner at a time.                                                   |
| `X-Studio-Project` | UUID chosen by the client | Identifies the project's saved source across connections from one page. Optional. Defaults to the session token. |

## Endpoints

| Endpoint    | Request body                              | Success body                                                                                                                          |
| ----------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `/open`     | `{ blank? }`                              | [Project state](#project-state). If the project key has saved source, opening runs that source again, including its external effects. |
| `/read`     | `{}`                                      | Project state. The client does not call this today.                                                                                   |
| `/status`   | `{ revision? }`                           | `{ controlVersion?, graph? }`. `graph` appears when argument metadata changed for that revision.                                      |
| `/source`   | `{}`                                      | `{ source }`, or `{}` before any edit is saved. The last saved source for the project key. Never starts, runs or closes a session.    |
| `/discover` | `{ graphId, revision, context, search? }` | A `DiscoveryResult` from the SDK, or a `ControlResult` for [live choices](#live-argument-choices).                                    |
| `/commit`   | `{ graphId, baseRevision, commands }`     | An [edit result](#edit-results). See [commands](#commands) for what is accepted.                                                      |
| `/undo`     | `{ graphId, baseRevision }`               | An edit result.                                                                                                                       |
| `/redo`     | `{ graphId, baseRevision }`               | An edit result.                                                                                                                       |
| `/close`    | `{}`                                      | Empty. Closes the session and removes the temporary project.                                                                          |

Unknown keys in a request body return 400. Both header values must be
36 characters of lowercase hexadecimal digits and hyphens.

`{ "blank": true }` opens a project without the sample. Only a server that
allows editing accepts it. Others return 400, as does any other value. If
the project key has saved source, that opens instead.

`context.kind` in `/discover` is `source`, `append` or `targets`. See
[discovery.ts](../sdk/src/discovery.ts) for the shapes. `search` pages
through components beyond the initial menu. Send the `version` from the
previous result with every later page.

### Live argument choices

`/discover` also accepts `controls` with an `append` context, and then no
`search`. It holds the component `key`, the `feeds` already connected as
`{ name, nodeId }` and, for a card not yet added, an optional `draftName`.
The answer is a `ControlResult` from
[discovery.ts](../sdk/src/discovery.ts). The engine evaluates code to
answer, so the client asks for consent first. Closing the request cancels
it. An edit cancels every running one.

`controlVersion` in `/open`, `/status` and committed edits changes whenever
earlier choices may be out of date.

### File uploads

A `/commit` with `Content-Type: application/octet-stream` adds one file to
an edit. The body is one line of JSON, a newline and the file's bytes. The
line is `{ edit, index, name }`: the usual commit body, the position of the
argument in the command's `values` and a display name. The value at that
position must be the SDK's `selectedFile` placeholder. The server never uses
the name as a path.

The line is limited to 64 KiB and the file to 5 MiB. Going over either
limit returns 413. A body without the newline returns 400. Only the current
owner can upload. Anyone else gets 409 before the body is read.

### Project state

```ts
{
  graph: GraphSnapshot;          // sdk/src/graph.ts
  snapshot: {
    source: string;              // module text
    steps: Step[];               // sdk/src/index.ts, including previews
    logs: [];
  };
  historyPosition: number;
  canUndo: boolean;
  canRedo: boolean;
}
```

### Edit results

`/commit`, `/undo` and `/redo` answer with HTTP 200 and a `status` field.

| `status`    | Other fields                                         | Meaning                                                                                                                                           |
| ----------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `committed` | `revision`, `description`, `affected`, project state | The edit ran. The body carries the whole new state.                                                                                               |
| `unchanged` |                                                      | The edit produced the same document, or there was no history to undo or redo.                                                                     |
| `conflict`  | `revision`                                           | The base revision is stale, or `/undo` or `/redo` arrived while another edit was running. Refresh and plan again.                                 |
| `rejected`  | `message`                                            | Validation or evaluation failed. The document is unchanged. If evaluation started, the rejected code has run and its external effects may remain. |

### Commands

Command shapes follow `GraphCommand` in [edits.ts](../sdk/src/edits.ts).
The Enso adapter accepts far less than that vocabulary.

- A commit must hold exactly one command. A larger batch is rejected.
- Accepted kinds are `create`, `configure`, `rename`, `setExpression`,
  `setInput` and `swapInputs`. `setInput` accepts a connection only.
- `setValue`, `insert`, `delete`, `bypass` and `move` are always rejected.
- Editing is unrestricted only on the development server at 127.0.0.1
  with `STUDIO_ENSO_EDIT=1`. Otherwise, and always on the preview server,
  only two things are accepted. `create` can add the sample's `take` or
  `row_count` to an output, and `configure` can change the argument of an
  existing `take`.

The adapter also accepts one command that the SDK type does not declare.
It needs the editing switch.

```ts
{ kind: "setSource", source: string }   // replace the whole module
```

### HTTP errors

Failures outside an edit result return a bare status code with an empty
JSON object.

| Code | Meaning                                                                                                                                                                         |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400  | Malformed body or unknown key.                                                                                                                                                  |
| 403  | Not loopback, wrong origin, wrong method or content type, bad token.                                                                                                            |
| 404  | Unknown endpoint.                                                                                                                                                               |
| 409  | Another owner holds the session, the session is closing, no session is open (including after idle expiry), the token has already sent `/close`, or the engine has disconnected. |
| 413  | Body over its size limit. See [file uploads](#file-uploads) for the larger one.                                                                                                 |
| 503  | The engine failed or the server is stopping. The session is closed, except when `/source` fails.                                                                                |

## Session rules

- `/open` claims the session for its token. Any other token receives 409
  until the owner closes and cleanup finishes. After `/close`, a token can
  only repeat `/close` or call `/source`.
- `/source` skips the owner check. Any request that sends the project key
  can read the saved source, even while another token owns the session.
  Treat the project key as private.
- A session expires after 15 idle minutes. `/status` does not extend it.
- One edit runs at a time. A second `/commit` during a run is rejected.
  `/undo` and `/redo` return `conflict` instead.
- A commit blocks until the engine has evaluated the new module and the
  adapter has read every preview.
- If evaluation fails, the adapter restores the previous module and
  answers `rejected`. The rejected code has already run, and restoring
  can run the previous module again. External effects of both may remain.
- The server keeps the last saved source for eight project keys in
  memory. That includes an edit that ran when the connection closed
  before the save was acknowledged. A restart loses them.

## Limitations

These block a second engine or a richer interface today.

1. **No schema or version.** The server is plain JavaScript. The client
   reads responses without validation. Nothing negotiates capabilities
   beyond the flags in `GraphSnapshot.capabilities`.
2. **Source-shaped state.** `snapshot.steps` carries expression text,
   character ranges and method-call receivers. An engine without a text
   module cannot fill it.
3. **Undeclared fields.** Graph nodes on the wire carry fields that the
   SDK types do not declare, and `setSource` is not a `GraphCommand`.
4. **Preview runs in the client.** `previewGraphEdit` in the Enso client
   repeats some server planning rules, including Enso integer syntax. It
   does not repeat all of them. A rename preview is `ready` for any
   non-empty name, and the commit can still reject it. A new engine would
   need its own browser code.
5. **No per-node state.** There is no pending, running, failed or warning
   state for a node. One failing node rejects the whole edit.
6. **No progress, cancel or push.** Long evaluations hold the request
   open. Each stage has a 30-second limit, so a request can last longer.
   A timeout in an engine request or evaluation closes the session. A
   timeout while reading previews restores the previous module and
   answers `rejected`, or closes the session if the restore fails. Engine startup has its own 100-second limit.
7. **Fixed result shape.** A preview is a table of up to 100 rows with
   text, number or missing cells, or a scalar. A client cannot ask for
   more rows or for data shaped for a chart.
8. **No structured error.** Engine messages are replaced by fixed text.
9. **Narrow command support.** See [commands](#commands). A second
   engine should implement the SDK vocabulary, not this subset.
10. **Vite middleware only.** The adapter runs inside the Vite development
    and preview servers and has no standalone deployment.
