# Typed argument values and a widget registry

Status: **approved by the owner on 30 December 2026**, after Council's approval in its fourteenth round. Nothing is built
yet. Two rows of the [table of the new methods](#what-this-requires-of-v1) rest on rules that the protocol spec marks as
provisional, as the note under that table says.

**Plans and code may now follow, in the order that the specs give.** This feature is built first, as an epic of its own.
The [execution model design](2026-12-24-engine-protocol-design.md#the-execution-model-design) does not exist yet. It is
written in parallel with this epic, and its first part must be approved before any protocol code. Then comes the epic for
the [engine protocol](2026-12-24-engine-protocol-design.md). See
[Typing the SDK before the client](#typing-the-sdk-before-the-client).

**How it came about.** The document went through two rounds of design review on 24 December 2026. On 25 December it was
brought up to date with `main` at e9a9ea9, where the session interface (epic
[#82](https://github.com/jdunkerley/analytics-studio/issues/82)) and the Enso component picker stack
([#70](https://github.com/jdunkerley/analytics-studio/issues/70)) are complete. Council reviewed that update on 25
December. On 30 December 2026 the owner answered all 29 decisions. Every recommendation was accepted, some with an
addition or a condition, and the document was made to agree with the answers. Council has reviewed what they changed, and
the points that it raised are corrected here. The owner has answered the two questions that the answers raised, 30 and 31,
on the same day.

All 31 points are answered. Each answer stands under its decision in [Decisions needed](#decisions-needed). Point 11 also
concerns the engine protocol spec.

## Goal

A node argument has one typed value, in the same form in the SDK, on the wire and in
the UI. One registry chooses the control that edits it.

When this is done:

- Boolean, integer, float, string, date, time, datetime, file, enum and array arguments
  each have a proper control. Every backend uses the same one.
- The browser never builds or parses an engine's syntax for an argument. The only syntax
  it carries is an expression that the user typed or the engine sent.
- A Python or C# engine can offer all of these controls by describing its arguments. It
  needs no browser code.
- Adding a control means adding one widget to one list.

## Terms

- **Value**: what an argument holds, such as an integer or a list.
- **Value type**: what an argument accepts, such as "an integer from 0 to 10".
- **Option**: one entry in a list to pick from. It can hold a value of any kind.
- **Variant**: a value that is one of an engine's named cases and can carry its own
  arguments, such as "Greater, than 10".
- **Current value**: what a call holds now. **Suggested value**: what Studio sends for a
  new step unless the user changes it. **Engine default**: what the engine uses when an
  argument is omitted. All three were called "default" before.
- **Widget**: the control that edits one value type.
- **Engine**: whatever plans edits for a project. Bike and Structured are engines in the
  page. Enso is one in the server, which the page reaches over HTTP on v0 and over a WebSocket on v1.
- **v0**: today's `/api/studio` protocol, in [protocol.md](../../protocol.md).
- **v1**: the versioned engine protocol, in its own [spec](2026-12-24-engine-protocol-design.md). "v1 slice 7"
  means a slice of that design.
- **Session contract**: `SessionCore` and its rules, in the merged
  [session spec](2026-12-23-studio-session-design.md). "Session slice 5" means a slice of that design. All of them are
  done.
- **#70**: the merged stack that brought Enso's component picker, live choices, CSV files, conditions and the blank
  project. "#70's rule" means what it put on `main`.

## Current state

### Values and controls

Architecture [gap 2](../../architecture.md#known-structural-gaps) records the problem:
values are strings with reserved tokens.

| Where                                                                                                              | What it does today                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [edits.ts](../../../sdk/src/edits.ts)                                                                              | `create`, `configure` and `insert` carry `values: string[]`. `setValue` and a literal `setInput` carry a JSON string, number, boolean or null instead.                                                                                                                   |
| [graph.ts](../../../sdk/src/graph.ts)                                                                              | `GraphBinding` separates connections, literals and expressions. `booleanArgument` reserves `boolean:true` and `boolean:false`.                                                                                                                                           |
| [discovery.ts](../../../sdk/src/discovery.ts)                                                                      | An argument is described by `widget`, `editor`, `literal`, `choices`, `feeds`, `outputChoicePrefix`, `optional`, `defaultExpression` and `file`. The meaning of a string depends on several of them together.                                                            |
| [arguments.ts](../../../sdk/src/arguments.ts)                                                                      | Connections are step names inside the same string. `feedPort` and `refreshFeed` turn names back into ports.                                                                                                                                                              |
| [incomplete-calls.ts](../../../sdk/src/incomplete-calls.ts)                                                        | Cards that wait, and cards being edited, for every backend. `CallActions.change` takes the argument's position and a string, or a file.                                                                                                                                  |
| [arguments.tsx](../../../src/features/workflow/arguments.tsx)                                                      | `ArgumentWidget` parses the string, picks a control with a chain of conditions, validates and encodes. Datetimes with a zone or more than three decimals fall back to a text field. `ConditionFields` and `useControls` stand beside it for conditions and live choices. |
| [literals.mjs](../../../server/enso/literals.mjs)                                                                  | Converts strings to Enso syntax (`literalCode`) and back (`displayValue`).                                                                                                                                                                                               |
| [graph.mjs](../../../server/enso/graph.mjs)                                                                        | `buildCall` rebuilds the whole call for every `configure`. `editableBlock` refuses any reference to a step that is not a receiver or a whole argument.                                                                                                                   |
| [enso-append.ts](../../../src/enso-append.ts), [projects.ts](../../../src/projects.ts)                             | For restricted mode, the browser checks integers and step names with `ensoInteger` and `validateAppend` before asking the server.                                                                                                                                        |
| [bike-operations.ts](../../../src/bike-operations.ts), [bike-edits.ts](../../../src/bike-edits.ts)                 | Parse digits. Only non-negative safe integers are allowed.                                                                                                                                                                                                               |
| [structured-document.ts](../../../sdk/src/structured-document.ts), [structured.ts](../../../sdk/src/structured.ts) | Parse numbers. Steps that supply numbers are listed as `From <name>`, because a name can look like a number.                                                                                                                                                             |
| [src/ui](../../../src/ui)                                                                                          | Shared Select, Tooltip, DisclosureButton, icons and problem text. `ArgumentWidget` uses none of them. It uses native `select`, checkbox, number, date, time and datetime inputs.                                                                                         |

Consequences:

- The same number has two forms, depending on the command that carries it.
- An unchanged value is recognised by comparing strings. Enso returns `09:30:00` as
  `09:30:00.000`, so equal values can look different.
- Nothing can hold a list, a file or a case with its own arguments as a value. A condition is Enso text, and a file is
  the placeholder `Selected CSV` with the bytes beside the edit.
- **A step can be used only as a whole argument.** The Enso language allows
  `t1.union [t2, t3]`. Studio's adapter refuses it, in Code as well as on cards.
- Native date and time controls look different in each browser and cannot follow the theme.

### What #70 put on main

The stack is complete, and this feature builds on it.

| Merged in                                                            | Provides                                                                                                                                                                                                                                                                                       | Gap left for this feature                                                                                                                                                     |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [#74](https://github.com/jdunkerley/analytics-studio/pull/74)        | The component picker, with paged search, categories and help.                                                                                                                                                                                                                                  | No change to argument values.                                                                                                                                                 |
| [#76](https://github.com/jdunkerley/analytics-studio/pull/76)        | Public Enso sources, resolved import bindings, and previews of a local File value.                                                                                                                                                                                                             | No change to argument values.                                                                                                                                                 |
| [#78](https://github.com/jdunkerley/analytics-studio/pull/78)        | `ArgumentControl` and `ArgumentEditor` in the SDK, with kinds `boolean`, `number`, `text`, `file`, `list`, `single` and `multiple`. `server/enso/widgets.mjs` decodes Enso's own widget metadata, from both the current and the older engine interface.                                        | The editor describes a control, not a value. `itemDefault` and choice values are Enso tokens.                                                                                 |
| [#79](https://github.com/jdunkerley/analytics-studio/pull/79)        | Live choices. `controls()` asks the engine, `server/enso/controls.mjs` answers one at a time, and a control version triggers a refresh. Requests wait for consent, are limited, can be cancelled, and ignore late replies. They run by themselves only for a new card, or after the user asks. | Only for a component appended to an output. Sends connected inputs, but not the other values. Renders `single` only, by merging tokens into `choices`, apart from conditions. |
| [#80](https://github.com/jdunkerley/analytics-studio/pull/80), files | `file` on an argument, `GraphEdit.attachment`, a commit body that carries JSON and bytes, and `server/enso/project-data.mjs`, which stores copies under generated names with limits, history and pruning.                                                                                      | CSV up to 5 MiB, one file per edit, and only on source components. The value is the placeholder text `Selected CSV`.                                                          |
| #80, conditions                                                      | Conditions for Join and Filter, edited as a draft with Apply and Cancel. While one is open, arguments on every card are locked. Saved choices that no longer exist are reported.                                                                                                               | `src/enso-conditions.ts` builds and parses Enso syntax **in the browser**, and `ArgumentForm` puts that in the shared SDK. One condition only, with number or listed fields.  |
| #80, blank project                                                   | A blank editable Enso project.                                                                                                                                                                                                                                                                 | None. It is the best place to prove this feature.                                                                                                                             |

This work settled hard interaction questions: consent, stale choices, focus and
obsolete selections. This design keeps those behaviours and replaces the string forms
beneath them. In return, [slice 9](#9-resolved-types-and-variants) commits to removing the browser-built conditions.

### What the session interface settled

The session spec left values as strings on purpose, and says that their type "can widen without a new
session method". What it built bears on this design:

- **One place to change.** Every project reaches the canvas through `StudioSession`, and incomplete calls live in the
  SDK as `IncompleteCalls`. The canvas has no second path left that carries values.
- **Live choices are part of the session**: `SessionCore.controls`, `argumentForm` and `state.controlVersion`. This
  design replaces them. See [What this requires of the session contract](#what-this-requires-of-the-session-contract).
- **Two more queries.** `sources` lists the outputs that can feed an input, and `actions` what can be done with a card.
  An input can also be `insertable`.
- **An unknown outcome.** An edit whose reply was lost is `unknown`, and not `rejected`. The value stays in its field.
- **Small backends that prove the contract**: the example `src/test/number-session.ts` and
  `sdk/src/lenient-backend.ts`. Only the first has arguments, whose values are strings, so it changes with the others. The
  second offers no component and accepts only `setExpression`.
- **A guard.** `src/features/session-shape.test.ts` fails if shared features import an adapter, name a backend, or ask
  for a property with `in`. New widgets are covered without being listed. Code that tells values apart has to use
  `kind`.

### What the protocol design assumes

The v1 draft defines no values of its own. It
[refers to this document](2026-12-24-engine-protocol-design.md#what-comes-from-the-typed-values-spec), so it has typed
values from its first version, and it makes the approval of this document a condition of freezing v1.
[Protocol requirements](#what-this-requires-of-v1) lists exactly what v1 takes from here.

## Scope

- The value model, its validation and its equality rules, in the SDK.
- A descriptor that says what an argument accepts.
- A widget registry, and widgets for every kind above.
- Conversion in the Bike, Structured and Enso adapters.
- Showing a step that is used inside an expression.
- Uploading a file for an argument, and editing lists.
- Typed cells in the wire form of a table, as far as [stated](#table-cells).
- Requirements on the session contract and on v1.
- Moving off strings, and deleting them.

## Non-goals

- **The full expression editor.** An expression stays one line of text with no completion.
  The registry is where that editor will plug in.
- **Visualisations.** They will need their own registry and contract.
- **Widgets that connect an output to part of a value.** The form is
  [reserved](#connections), and the work is the first [follow-up epic](#follow-up-work).
- **Browsing the engine's files.** The form is [reserved](#files), and this is a follow-up epic too.
- **Choosing where to save, or choosing a folder.** Both belong with control of outputs, in the
  [execution model design](2026-12-24-engine-protocol-design.md#the-execution-model-design).
  Their names are [reserved](#files) too.
- Storing credentials. A secret never carries a value.
- Widgets supplied by an engine or loaded at run time.
- Dictionaries, durations, binary data and colours. The model can
  [grow](#adding-a-kind-later).
- New operations for Bike or Structured.

## Approaches

### A. Tagged values, and arguments that list what they accept (chosen by the owner)

Every value is an object with a `kind`. An argument lists the value types it accepts.
Engines convert between values and their own syntax.

- One value reads the same everywhere, without its descriptor.
- Unions such as "a file or text" and "a number or a column" are natural.
- Values with no neutral form have an honest place.
- Cost: more verbose than strings, and every adapter changes once.

### B. Keep strings and define their grammar

Add prefixes for lists, files and choices beside `boolean:true`, and build the registry on
top.

- Smallest change to the wire and to `CallSession`.
- Rejected. Every engine and every widget needs the same parser. Nested values need escaping
  inside escaping. A string can still be confused with a choice or a step name, which
  `outputChoicePrefix` and `From` exist to work round.

### C. Plain JSON, typed by the descriptor

Send `5`, `"abc"` or `[1, 2]`, and use the descriptor to interpret it.

- Compact and familiar.
- Rejected. A date, text, a choice and an expression are all JSON strings, so unions are
  ambiguous. A saved value cannot be read if its descriptor has changed. JavaScript rounds
  large integers. It would need tags for connections and expressions anyway.

### D. JSON Schema for arguments, with a form library

- A standard vocabulary for constraints.
- Rejected. It does not describe connections, engine expressions, live choices or uploads, so
  half the model would be extensions. A form library brings its own controls, which breaks the
  rule of one implementation.

## The value model

New module `sdk/src/values.ts`. Names can change in review. Shapes are normative.

```ts
/** A value that stands on its own. The same object is used in every position. */
export type Value =
	| { readonly kind: "boolean"; readonly value: boolean }
	/** Decimal digits, of any size. */
	| { readonly kind: "integer"; readonly value: string }
	/** An exact decimal, with its scale. */
	| { readonly kind: "decimal"; readonly value: string }
	/** Text for one binary64 number. */
	| { readonly kind: "float"; readonly value: string }
	| { readonly kind: "string"; readonly value: string }
	| { readonly kind: "date"; readonly value: string }
	| { readonly kind: "time"; readonly value: string }
	| {
			readonly kind: "datetime";
			/** Wall-clock date and time. */
			readonly value: string;
			readonly offset?: string;
			readonly zone?: string;
	  }
	| { readonly kind: "file"; readonly ref: string; readonly name: string }
	| {
			readonly kind: "variant";
			/** The engine's identity for the case. Never shown or interpreted. */
			readonly id: string;
			readonly arguments?: readonly NamedValue[];
	  }
	| { readonly kind: "array"; readonly items: readonly Value[] }
	/** An explicit null, such as None. Different from omitted. */
	| { readonly kind: "null" }
	/** Engine syntax, typed by the user or sent by the engine. */
	| { readonly kind: "expression"; readonly text: string }
	/** Something the engine holds that has no neutral form and no syntax. */
	| { readonly kind: "opaque"; readonly token: string; readonly label: string };

export interface NamedValue {
	readonly name: string;
	readonly value: Value;
}

/** What one argument of a call holds. */
export type ArgumentValue =
	| Value
	| { readonly kind: "connection"; readonly source: PortRef }
	/** Not supplied. The engine applies its default, if it has one. */
	| { readonly kind: "omitted" };

/** What an input of a node holds. Replaces today's `GraphBinding`. */
export type GraphBinding =
	| ArgumentValue
	/** Required and empty, because its producer was deleted. */
	| { readonly kind: "missing" };

/** A place in an argument's *type*, so it can name a part that no value holds yet. */
export interface TypeAddress {
	readonly argument: string;
	/** Outermost first. Absent means the argument itself. */
	readonly path?: readonly (
		| { readonly step: "item" }
		| { readonly step: "field"; readonly id: string; readonly name: string }
	)[];
}
```

`Value.kind` is a **closed** set. [Growth](#adding-a-kind-later) needs an agreed feature.

**Places are named by type and not by value.** A search or an upload often concerns a list row or a
condition that the user has just added and the engine has never seen. An index into a value would
point at nothing. The right-hand key of a new join condition is:

```json
{
	"argument": "on",
	"path": [
		{ "step": "item" },
		{ "step": "field", "id": "..Equals", "name": "right" }
	]
}
```

`item` means any item of the list, and `field` a field of the option whose variant has that `id`.
The address is the same for a saved row, a new one and a moved one. It is never ambiguous, because a
list of types holds [each kind once](#constraints).

### Spelling

These patterns are normative and go into v1's schema. Each must match the whole text. The
schema writes the end as `(?![\s\S])` and not `$`, for the reason the v1 design gives.

```text
integer   0|-?[1-9][0-9]*
decimal   -?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?
float     NaN|-?Infinity|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?
date      [0-9]{4}-[0-9]{2}-[0-9]{2}
time      (?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:\.[0-9]{0,8}[1-9])?
datetime  <date>T<time>
offset    Z|(?![+-]00:00)[+-](?:0[0-9]|1[0-8]):[0-5][0-9]
```

Four things need code as well as a pattern:

- A `decimal` zero has no sign, so `-0.0` is refused.
- A finite `float` must stay finite. `1e999` is refused, and so is `1e-999`, which would
  become zero.
- A date must exist, and its year is 0001 to 9999.
- A datetime follows both the date and the time rule.

Notes:

- **Numbers are text.** JavaScript rounds JSON integers beyond 2^53 − 1. Its
  `JSON.stringify` also writes negative zero as `0` and `NaN` as `null`. With text, all number
  kinds share one rule in every language.
- **Floats accept what languages print.** `1e-05` and `1e+16` from Python and `1E+16` from C#
  are valid. `-0` and `-0.0` are negative zero. An integer has no `-0`.
- `.5` and `5.` are not valid on the wire. The widget accepts them and writes `0.5` and `5.0`.
- `NaN`, `Infinity` and `-Infinity` are spelled exactly so. An engine whose language prints
  `nan` or `∞` must translate.
- A time always has seconds, and no trailing zero after the point. There is no leap second.

### Dates, times and zones

- With neither `offset` nor `zone`, a datetime is a wall-clock time. The engine decides what it
  means, as Enso does today.
- `zone` is an IANA name such as `Europe/London`. The engine checks that it knows the name.
- With both, `offset` settles a time that happens twice when clocks go back. The engine rejects
  an offset that is wrong for that zone and time.
- With a zone and no offset, an engine that finds the time ambiguous uses the earlier one, and
  reports the offset it used.
- A time that a zone **skips** when clocks go forward is rejected. An engine never moves it.
- Offsets with seconds, as in some zones before 1900, have no form. An engine reports such a
  value as an expression, or with its zone alone.
- The offset pattern allows up to `+18:59`. Languages differ on the real limit, so an engine rejects one
  that it cannot hold. The author guide says so.
- `min` and `max` compare wall-clock time and ignore the zone. An engine that needs to compare
  instants does so itself in preview.
- Engines differ in precision. An engine rejects digits it cannot hold and never rounds. The
  descriptor says how many it holds.

### Null, omitted and missing

| State   | Form                        | Meaning                                                                                                                           |
| ------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Omitted | `omitted`                   | The call does not mention the argument. The engine uses its default, or the card shows the argument as missing if it is required. |
| Null    | `null`                      | The call passes the engine's null. Offered only where the type accepts it.                                                        |
| Missing | `missing`, on an input only | A required input whose producer was deleted.                                                                                      |

Today's `default` and `unbound` bindings both become `omitted`. False, zero, empty text and an
empty list are all values, and none is omitted.

- **The invariant stays.** `graphEdges` throws today when a required input is `unbound`. It will
  throw when a required input is `omitted`. A required input is connected, holds a value, or is
  `missing`.
- **On a card**, the argument for a `missing` input has the current value `omitted`. The card
  reads the state from the input that the argument's `portId` names, and says "Missing".
- **An accepted loss.** The two old bindings said whether a default exists. Now the argument
  descriptor says so. An input with no descriptor shows "Not set" and cannot say more. No backend
  produces `default` today, so nothing visible is lost.

### Variants

A filter condition is a variant with arguments:

```json
{
	"kind": "variant",
	"id": "..Greater",
	"arguments": [
		{ "name": "than", "value": { "kind": "integer", "value": "10" } }
	]
}
```

- Arguments are named, not positional. A saved variant stays readable if the engine later
  changes its fields.
- An omitted optional field is left out. Names are unique, and order carries no meaning.
- The browser sees `..Greater` as an identity. It shows the label from the descriptor and sends
  the identity back.

A join on two keys is an array of two variants.

### Values Studio does not understand

There are two escapes, and an engine must use one of them instead of guessing:

- `expression`, if the engine has syntax for it. The user can read it, and edit it where the
  argument accepts expressions. Elsewhere it can only be kept, replaced or removed.
- `opaque`, if it has none. The card shows `label`. The user can keep it, replace it or remove
  it, but not edit it. `token` goes back exactly as it came. An engine checks a token it
  receives, because a client could invent one, and refuses one that this document does not hold.
  No present backend needs it. The small Python engine of the protocol work therefore has to use it in at least one
  argument [before v1 is frozen](2026-12-24-engine-protocol-design.md#freezing-v1).

Either can appear inside a list or a variant, so one odd element does not hide the others.
There is one exception: a composite that names another step is reported whole, as
[one expression](#steps-named-inside-an-expression).

**An argument's expression shows in every project.** Its widget shows and edits it, whether the project has Code or
not. It is separate from the expression of a whole step, which a card shows only in a project with Code. An engine
without Code can therefore still use `expression` for a value.

### Connections

`connection` refers to an output by node and port ID, never by name. Renaming a step no longer
touches a value, a step may share its name with an option, and the `From` prefix goes.

**In this feature, a connection is allowed only as a whole argument.** This is Studio's limit
and not Enso's. Today's adapter refuses anything else, because a reference inside an argument
has no port and would be a dependency that the canvas does not show. The Enso language allows
it, and the Enso IDE connects outputs to nested parts of a widget.

What that gives up:

| Example                                                                     | In the Enso IDE           | Here                                                          |
| --------------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------- |
| Any number of inputs: `t1.union [t2, t3]`, or `concat([a, b, c])` in pandas | Wires into the list       | Typed as an expression. The wires are shown but not editable. |
| A threshold from another step: `..Greater threshold`                        | A wire into the condition | The same                                                      |
| A list of columns taken from other steps                                    | Wires into the list       | The same                                                      |

A connected threshold works in Bike and Structured today only because it is a whole argument
there.

**Relaxing this later does not change saved documents, but it does change the contract.** The owner has committed to
it as the first [follow-up epic](#follow-up-work), and a short design for it has to be approved before v1 is frozen.
These forms are reserved for it now, under the feature `nested-connections`:

- `connection` may then appear wherever a `Value` may appear inside an `array` or a `variant`.
- The item and field types that allow it gain `feeds`, with the same form as on an argument.
- Each one gets its own `GraphInput`, with an engine-chosen port ID and a `within` that gives its
  place by `path` and has `readOnly: false`. IDs stay opaque and are valid for one revision, so
  moving a list item may change them.
- `setInput` and `swapInputs` may then target such a port.

#### Steps named inside an expression

v1 requires that expression text naming another node shows the connection. One value cannot be
both an expression and a connection, so the connection is reported **beside** it:

```ts
export interface GraphInput extends GraphPort {
	// existing fields
	/** This input is part of an argument and not the whole of it. */
	readonly within?: {
		/** The argument's `name`. Absent if the engine does not know the component. */
		readonly argument?: string;
		/** Shown, not edited. Always true in this feature. */
		readonly readOnly: boolean;
		/** Reserved for `nested-connections`: item indexes and field names, outermost first. */
		readonly path?: readonly (string | number)[];
	};
}
```

**What is reported.** For `[a, b]`, `a + 1` or `..Greater a`, the argument's value is one
`expression` with the whole text. The node also has one input for each output it names, with a
`connection` binding, `role: "secondary"`, `required: true` and `within`. The same output named
twice in one argument gives one input.

- A bare reference that is the whole argument is always a `connection`. It is never an expression with
  `within`.
- `readOnly` is stated and not inferred from `path`, so a client never has to guess whether it may
  edit a wire.
- An engine may not know the argument's name. Enso projects the graph before it has descriptors, and some
  calls never get one. It then leaves `argument` out, and the canvas draws the wire to the card itself.
- The canvas draws the other wires to the argument. All are ordinary edges for ordering, cycles and
  staleness.
- An `expression` that is an item or a field must not name a step. An engine reports the whole argument
  as an expression instead, and refuses such a part in a command.
- If `nested-connections` is later agreed in a session, the engine may report the same document as a list
  with connections.

**What each command does.** Only a rename changes the text. Everything else is refused with the name of the
step that uses it, because an engine cannot tell what the user would want the expression to say.

| Command                                        | Result                                                                                          |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `rename` the producer                          | The text is rewritten.                                                                          |
| `delete`, `bypass` or `move` the producer      | `rejected`. No part of an expression can be `missing`, or be given another source by guesswork. |
| `insert` on a `within` wire                    | `rejected`                                                                                      |
| `setInput` or `swapInputs` on a `within` input | `rejected`                                                                                      |
| Replacing or removing the argument             | Allowed. Its `within` inputs go.                                                                |

`targets` always lists a `within` input as `rejected` with the reason. That wins over `unchanged`, even
for the output that is already connected, because the input can never be a target. The session contract's newer
queries follow from the same table. `sources` for a `within` input offers nothing that is ready, `actions` on the
producer gives the reason why it cannot be deleted, bypassed or moved, and a `within` input is never `insertable`.

**On a waiting card**, an expression is only text. If a step that it names is renamed, the text is not
rewritten, because the page cannot parse it. The engine refuses it when the card is submitted, and the text
stays for the user to correct.

Enso refuses these documents today, so accepting them is new behaviour, in
[slice 10](#10-steps-named-inside-an-expression). It also restores part of what the limit gives
up: the user can write `[t2, t3]` on a card or in Code and see both wires.

**This covers arguments of a call and nothing else.** In `total = a + b` the whole step is the expression. It
has no argument to belong to, so it has no `within` input, and Enso goes on refusing it in Code.

### Limits

Types and values may nest 13 levels, counting the outermost. That is the depth #70's decoder
allows. Request size limits still apply.

### Validation

```ts
/** Check an untrusted value: spelling, calendar, unique names, depth. Returns a frozen copy, or throws. */
export function parseValue(value: unknown): ArgumentValue;
/** Undefined when one of the types accepts the value. Otherwise a message for the user. */
export function checkValue(
	types: readonly ValueType[],
	value: Value,
): string | undefined;
/** Check a component: every type, unique names, and one type of each kind in a list. */
export function parseComponent(component: unknown): ComponentDescriptor;
/** The type that a value belongs to, by the matching rule below. */
export function matchType(
	types: readonly ValueType[],
	value: Value,
): ValueType | undefined;
export function equalValues(a: ArgumentValue, b: ArgumentValue): boolean;
/** Short text for a card, a placeholder or a screen reader. */
export function describeValue(
	value: ArgumentValue,
	context: DescribeContext,
): string;
```

| Check                                                                                     | In v1's schema                                 | Done by                                                             | On failure                                |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------- |
| Shape, known fields, spelling patterns                                                    | Yes                                            | Host                                                                | Request: `bad_request`. Reply: see below. |
| Real dates, overflow, signed decimal zero, unique names, one type of each kind, 13 levels | No. The allowed schema subset cannot say them. | Host, by running `parseValue` and `parseComponent` after the schema | The same                                  |
| Allowed kinds, constraints, known `id`, `ref`, `token` or zone                            | No                                             | Engine                                                              | `rejected`                                |

- `parseValue` refuses unknown fields. For replies, unknown fields are removed first, so an
  engine may still add some.
- A correct Studio never sends a request that fails the first two rows, so `bad_request` is
  right: it marks a defect. The conformance suite lists them as host rules. An engine that is
  used without our host must check them itself.
- **An invalid reply to `discover` or `resolve` gives `unavailable`**, and the session stays open. These
  replies describe choices and not the project, so nothing about the project is in doubt. v1's compatibility
  rules and its host rule 6 already say this for `discover`. `resolve` joins it there.
- **An invalid state makes the connection lost.** One badly spelled value in `values` or a binding is enough,
  because Studio can no longer be sure what the project holds. The author guide must say so prominently, and
  advise an engine to send an `expression` or `opaque` whenever it is unsure. This is
  [decision 23](#protocol-strictness).
- **The error says where and why.** What `parseValue` and `parseComponent` throw names the part and the rule that it
  breaks. The host adds the node and the argument. A user then reads, for example: "The engine sent a value that
  Studio cannot read, in **count** of **b**: an integer cannot start with a zero." The value itself is never repeated.
- **An author should meet this in a test run, and not in Studio.** The conformance suite has a test for every
  [spelling](#spelling) rule, the four that need code included, and its report names each one.

### Equality

Two values are equal if they have the same kind and:

- `decimal`: the same text. Scale is part of an exact decimal, so `1.5` and `1.50` differ.
  Otherwise a user could never change the scale from a card.
- `float`: the same binary64 number, so `1e3` equals `1000`. `NaN` equals `NaN`. Zero and
  negative zero differ.
- `file`: the same `ref`. `opaque`: the same `token`. Names and labels do not count.
- `variant`: the same `id` and equal arguments by name
- `array`: equal items in the same order
- `expression`: the same text after trimming
- anything else: the same content

Values of different kinds are never equal here. An engine may still find that they mean the
same, which the next section covers.

## Who converts

**The engine, or its adapter, and never the browser.** For Enso that is `server/enso`. For Bike
and Structured it is their adapters, which happen to run in the page.

| Step                     | Where                                 | Does                                             |
| ------------------------ | ------------------------------------- | ------------------------------------------------ |
| Typing to value          | Widget                                | Turns `9:30` into `09:30:00`. Knows no engine.   |
| Shape                    | `parseValue`, in the SDK and the host | Refuses a malformed value from either side.      |
| Constraints              | `checkValue`                          | Immediate feedback. A hint, never the authority. |
| Meaning                  | Engine, in preview and commit         | Decides whether the value is allowed.            |
| Value to syntax and back | Engine                                | Writes the document and reads it again.          |

### Sending only what changed

```ts
| {
		readonly kind: "configure";
		readonly nodeId: string;
		readonly operationId: string;
		/** Absent leaves the primary input as it is. */
		readonly producer?: PortRef;
		/** Arguments to change, by name. Every other argument keeps what it holds. */
		readonly changes: readonly {
			readonly argument: string;
			readonly value: ArgumentValue;
		}[];
  }
```

Today `configure` sends every value, so each value the engine reported must survive the trip
there and back even when the user edits something else. That is where most of the difficulty lies.
Sending only the changes removes it: an argument that is not mentioned cannot be disturbed, even
if Studio does not understand it.

`omitted` removes an argument. Names are unique in one command, and each must exist in the component. An empty
`changes` is allowed, for a change of `producer` alone. With the same or no producer it is `unchanged`. An
`operationId` that is not the node's own component is `rejected`: `configure` never turns a step into another. `create` and
`insert` still send `values`, one for each argument in order, because there is nothing to keep.

**What survives an edit.** The text **inside** every argument that was not changed stays exactly
as it was. The text between arguments may not. Enso's `buildCall` rebuilds the call, so spacing,
the order of named arguments and whether one is named can change, as they do today. Their meaning
never does.

### Three separate rules

1. **The client's check.** If the new value equals the one shown, nothing is sent. The exception
   is a rejected value that may be retried, as today.
2. **The engine's check.** A sent value is **held** if the document already says it. Either of these is
   enough:
   - The syntax that the engine would write for the sent value is the same as the argument's present syntax.
     Both are compared as parsed trees, ignoring outer brackets.
   - The engine would report the present syntax, at this revision, as a value equal to the one sent.

   A held value leaves the text alone. The edit is `unchanged` if every change is held **and** the producer is
   absent or the same.
3. **After a commit**, which is what conformance checks. The argument reads back as:
   - a value equal to the one sent, or
   - for an `expression`, any value that means the same. `5` may come back as an integer, and
     `..Greater 10` as `(..Greater 10)` or as a variant. Or
   - for a `decimal`, the same number, if the engine's type does not keep scale. Or
   - for a `datetime` sent with a zone and no offset, the same value with the offset that the engine used.

   In every case, sending the reported value back at once is `unchanged`. The rule applies inside lists and
   variants too.

**Which document.** With several commands in one edit, each is judged against the document as the commands before
it left it. The first is judged against the document at `baseRevision`.

**Trees and not text**, because spacing can carry meaning. Enso reads `1+2 * 3` and `1 + 2*3` differently, and
spaces inside a text literal are part of it. An engine with no syntax compares its stored values.

**Changing only the kind works.** Apart from the exceptions in rule 3, a kind is preserved. If an argument accepts
both integer and float, float `10.0` is written so that it reads back as a float. For an argument written `10`:

| Sent                                                         | Held?                                                                       |
| ------------------------------------------------------------ | --------------------------------------------------------------------------- |
| Integer `10`, or the expression `10` or `(10)`               | Yes                                                                         |
| Float `10.0`, where the argument accepts integer and float   | **No.** The engine would report `10` as an integer, and would write `10.0`. |
| Float `10.0`, where the argument accepts only float          | Yes. `10` is reported as that float.                                        |
| Decimal `10`, where the argument accepts integer and decimal | No                                                                          |

A metadata refresh is safe for the same reason. Enso can report another kind for the same text at the same revision,
because suggestions have loaded. Studio sends only what the user changed, so the new kind is never sent back by
itself.

## The argument descriptor

```ts
export interface ArgumentDescriptor {
	/** Identifies the argument within its component. Used in commands and addresses. */
	readonly name: string;
	/** Shown to the user. Absent means `name`. */
	readonly label?: string;
	/** The engine's own type name. Shown, and compared with output types for "same-type". Never parsed. */
	readonly type?: string;
	readonly portId?: string;
	/** What it accepts, with the preferred type first. Empty means connection only. */
	readonly accepts: readonly ValueType[];
	/** Outputs that can be connected. */
	readonly feeds?: readonly PortRef[] | "same-type";
	readonly optional?: boolean;
	/** What the engine uses when omitted. Display only. */
	readonly default?: Value;
	/** `accepts` depends on data or on other arguments. Ask with `resolve`. */
	readonly resolve?: {
		/** Names of arguments that affect the answer. Absent means any of them. */
		readonly dependsOn?: readonly string[];
	};
}

/** Every type may ask for a particular widget. Ignored if unknown or unsuitable. */
export type ValueType = { readonly widget?: string } & (
	| { readonly kind: "boolean" }
	| {
			readonly kind: "integer";
			readonly min?: string;
			readonly max?: string;
			readonly step?: string;
	  }
	| {
			readonly kind: "decimal";
			readonly min?: string;
			readonly max?: string;
			readonly step?: string;
	  }
	| {
			readonly kind: "float";
			readonly min?: string;
			readonly max?: string;
			readonly step?: string;
	  }
	| {
			readonly kind: "string";
			/** Counted in Unicode code points. */
			readonly minLength?: number;
			readonly maxLength?: number;
			/** A rule in words, such as "Starts with a letter". The engine checks it. */
			readonly hint?: string;
	  }
	| { readonly kind: "date"; readonly min?: string; readonly max?: string }
	| {
			readonly kind: "time";
			readonly min?: string;
			readonly max?: string;
			readonly fractionDigits?: number;
	  }
	| {
			readonly kind: "datetime";
			readonly min?: string;
			readonly max?: string;
			readonly fractionDigits?: number;
			readonly zone: "none" | "optional" | "required";
	  }
	/** An existing file to read. */
	| {
			readonly kind: "file";
			readonly extensions?: readonly string[];
			readonly maxBytes?: number;
	  }
	/** One of these. */
	| {
			readonly kind: "options";
			readonly options: readonly Option[];
			/** The engine has more than it listed. */
			readonly more?: boolean;
			/** `resolve` accepts search text for this list. */
			readonly searchable?: boolean;
	  }
	| {
			readonly kind: "array";
			readonly item: readonly ValueType[];
			readonly minItems?: number;
			readonly maxItems?: number;
			readonly newItem?: Value;
	  }
	| { readonly kind: "null" }
	| { readonly kind: "expression" }
	/** Accepts no value. Explains why, so the argument is not silently absent. */
	| { readonly kind: "secret" }
);

export interface Option {
	readonly label: string;
	/** Used when picked. For one with fields, a variant with no arguments. */
	readonly value: Value;
	/** Headings above it in the list, outermost first. */
	readonly groups?: readonly string[];
	readonly description?: string;
	readonly fields?: readonly Field[];
}
export interface Field {
	readonly name: string;
	readonly label?: string;
	readonly accepts: readonly ValueType[];
	readonly optional?: boolean;
	readonly default?: Value;
}
```

`ComponentDescriptor` keeps its shape, except that `defaults` is renamed `values`:
`ArgumentValue[]`, one for each argument in order. They are suggested values for a new step, which
Studio does send, and current values for an existing one.

**`name` and `label` are separate**, because `name` is now a reference in commands, and `label` may
be translated or tidied. Today's `label` serves as both. The bridge copies it to `name`.

**A field has no `resolve` of its own.** An argument is resolved whole, and the reply contains its
fields. A search can still point [inside a field](#types-that-depend-on-data).

**Possible later, and not part of this work:** an optional field in which an engine says that it keeps no scale for a
decimal. Studio could then skip a change that only alters the scale. Until then it sends the change, and the engine
finds that it already holds that number.

### What replaces today's fields

| Today                                                                   | Becomes                                                                                                             |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `editor: "feed"`                                                        | `accepts: []` with `feeds`                                                                                          |
| `choices` with no `literal`                                             | An `options` type alone                                                                                             |
| `choices` with `literal`                                                | An `options` type, and the type that may be typed                                                                   |
| `editor: "text"`, or `widget: "string"`                                 | A `string` type                                                                                                     |
| Any other `widget`                                                      | The type of that kind. `password` becomes `secret`.                                                                 |
| `editor: "expression"`, or `literal` with neither `editor` nor `widget` | An `expression` type. Bike's insert **Minimum** is the second case. Its adapter then declares the integer it means. |
| `outputChoicePrefix`                                                    | `feeds: "same-type"`                                                                                                |
| `defaultExpression`                                                     | `default`, usually an `expression` value                                                                            |

### Which type a value belongs to

**`options` and `variant` are different things.** `options` is a type: a list to pick from.
`variant` is a kind of value. A list of column names is an `options` type whose options hold
`string` values, so the argument holds the text `Units`. A list of conditions is an `options` type
whose options hold variants.

`matchType` uses the first rule that applies:

1. An `options` type, if the value equals one of its options. A variant matches on `id` alone. So
   text that equals a listed column shows as that option, even if it was typed. Today's widget does
   the same.
2. The type whose `kind` is the value's kind.
3. An `options` type with `more`, if one of its options holds a value of the same kind. A column that lies beyond
   the first 500 is still a column. It shows in the list's control as the current choice.
4. None. The value is shown as text, and can be kept, replaced or removed.

`checkValue` for a **new** value:

- A variant must match a listed `id`. Its fields are then checked: each against its own `accepts`,
  no unknown names, and no required one missing.
- An unlisted value that no other type accepts is refused with "No longer available", unless `more`
  is set. Then the engine decides. An option picked from search results counts as listed.
- An `expression` is accepted only if the types list `expression`, or if it is a listed option. As a part of a list or variant, an
  `expression` or `opaque` that the argument already held is also accepted.

A value that is already held is never blocked by `checkValue`. The message is shown beside it.

### Constraints

**Structure.** These are checked by `parseComponent`, and a component that breaks one is an invalid reply:

- Argument names are unique in a component, and field names in an option.
- One list of types holds each `kind` at most once. An engine with two lists of options merges them.
- Variant `id`s are unique in one `options` type.

**Limits for the user.** `min`, `max`, `step`, lengths and `fractionDigits` are hints for the control. The engine is the
authority.

There is **no regular expression** in the descriptor. A pattern from an engine would run in the page,
a length limit does not stop one from taking exponential time, and languages disagree on the syntax.
A string type instead has `hint`, which is shown, and the engine checks the rule in preview.

**Unknown types.** Studio drops a type whose `kind` it does not know. If nothing usable is left, the
argument is shown but cannot be edited.

**Secrets.** An argument that accepts `secret` can only be omitted, and any other value is refused
before it is sent. If it is required, or already bound in the document, the component is
`unavailable`. This is today's behaviour. A password never appears in `values`, `default`, a message
or a log.

### Types that depend on data

Column names depend on the connected table, and a join's right-hand columns depend on another
argument. `resolve` generalises the `controls` request from #70.

```ts
export interface ResolveRequest {
	readonly graphId: string;
	readonly revision: number;
	readonly context: ComponentContext;
	readonly operationId: string;
	/** Name of a step that is not in the graph yet. */
	readonly name?: string;
	/** What the card holds, including unfinished arguments as `omitted`. */
	readonly values: readonly ArgumentValue[];
	/** Find options for one list, which may be inside a field or a list item. */
	readonly search?: { readonly at: TypeAddress; readonly text: string };
}
export type ResolveResult =
	| { readonly kind: "conflict" }
	| {
			readonly kind: "unavailable";
			readonly message: string;
			readonly retryable?: boolean;
	  }
	/** The answer to a request without `search`. */
	| {
			readonly kind: "arguments";
			readonly arguments: readonly {
				readonly name: string;
				/** Absent if the descriptor's own types still apply. */
				readonly accepts?: readonly ValueType[];
				/** The value sent for this argument, read again with these types. */
				readonly value?: ArgumentValue;
				/** Why this one could not be resolved. The others still apply. */
				readonly message?: string;
			}[];
	  }
	/** The answer to a request with `search`. */
	| {
			readonly kind: "options";
			readonly options: readonly Option[];
			readonly more?: boolean;
	  };
```

**A search changes one popup and nothing else.** Its reply is a different kind for that reason. It never replaces
`accepts`, for its own argument or any other, and `matchType` and `checkValue` never see the narrowed list. An
option that the user picks from it is kept with the draft, so its label and fields stay known.

**Reading a value again.** An engine often cannot name a condition's fields until it has resolved
them. Enso learns them only from live widget metadata. Before that, a saved `(..Greater 10)` arrives
as an `expression`. The reply to `resolve` therefore returns the same value in its better form, a
variant with `than` set to `10`:

- This is not an edit. It makes no draft and no undo step, and does not change the graph.
- Both forms are held, by rule 2, so neither can cause a change by being sent.
- `value` must mean exactly what was sent. An engine that cannot do better leaves it out.
- Until then the card shows the expression's text and **Load choices**, as #70 does.

**When a reply is used.** The card keeps two things apart: the **reported** value, from the engine's state or from
the waiting card itself, and the **resolved** form made from it.

1. A reply is used only if the graph ID and revision are still those of the request.
2. For each argument, `value` is used only if the card still holds a value equal to the one sent. This matters on a
   waiting card, which can change without a new revision, and for arguments outside `dependsOn`.
3. When `state.graph` is replaced or the reported value changes, the resolved form is dropped and must be asked for
   again. The same holds for a new `state.controlVersion` while the contract has one. Until the reply comes, if the new
   reported value equals the one it was made from, the card shows the old
   form as disabled text, marked as refreshing. Otherwise it shows the reported value.
4. An open draft remembers the **reported** value it started from. "Argument changed while a composite draft was
   open" compares that with the newly reported value, and never with a resolved form. So a refresh alone does not
   block Apply, and a real change always does. If only the reported kind changed, Apply is also blocked. That is
   safe, and rare.

**When it runs.** An engine may have to run code to answer. Enso evaluates widget metadata against
real data.

- `resolve` runs only if the session has no `consent`, or `state.authorized` is true. Otherwise the
  card offers **Load choices**, which asks for consent first.
- **Restricted Enso never offers it.** Such a session has no consent to ask for, so the rule above would let it run.
  The server therefore sends no `resolve` on any argument, and refuses the request itself, as `project.mjs` does for
  `controls` today unless editing is on. The page is not what prevents it.
- With permission, it runs by itself for a new card, a card created in this session, and a card where
  the user has already loaded choices. Other cards wait for **Load choices**. This is #70's rule.
  Asking for every card whenever the graph changes would queue one engine query per card after each
  edit, and Enso answers them one at a time.
- For those cards it runs again when a value in `dependsOn` changes, when `state.graph` is replaced,
  and after a pause in searching.
- One request per card is live. Studio cancels or ignores the older one. #70's limits of two in
  flight and ten seconds stay.
- **An open composite draft is not sent.** `values` holds what the card held when the draft opened, so
  a field cannot depend on another unapplied field. A search in a new row still works, because its place is a
  `TypeAddress` and does not refer to the row.
- It never changes the document, and never runs the proposed call.

**This is where the rule starts, and not where it ends.** The target is that every card shows its real types after an
evaluation, without being asked, as in the Enso IDE. It becomes possible once an engine can push and a query can be
cancelled. The rules above on consent and on restricted Enso stay. How the types reach the cards without one queued
query for each card after every edit is a requirement on the
[execution model design](2026-12-24-engine-protocol-design.md#the-execution-model-design).

**Long lists.** An engine lists at most 500 options and sets `more` if there are others. With
`searchable`, Studio sends what the user types. Without it, Studio says that only the first are shown.
There is no paging: narrowing is quicker than scrolling through thousands of columns.

While waiting, old options stay visible but cannot be picked. After a failure, the current value and a
retry remain. Studio never invents options.

**Not carried over.** #70 also decodes whether Enso wants an argument always shown or only when
modified. No control uses it there, and optional arguments already sit under **+**. It can become a
descriptor field when something needs it.

## The widget registry

### Structure

`arguments.tsx` splits along its existing responsibilities. Code moves out of `ArgumentWidget` and is
not written twice.

| Unit                   | File under `src/features/workflow`  | Responsibility                                                                                               |
| ---------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `CardArguments`        | `arguments.tsx`, stays              | Lists arguments, adds and removes optional ones, names a draft, shows errors, holds an open composite draft. |
| `ValueField`           | `widgets/value-field.tsx`           | For one argument or part: picks the type, shows the source picker, finds the widget, shows messages.         |
| `useDraftField`        | `widgets/use-draft-field.ts`        | Typing, Enter, blur, Escape, rejection, focus return and unsaved work. Today's rules, once.                  |
| Registry               | `widgets/registry.ts`               | Lookup and nothing else.                                                                                     |
| Widgets                | `widgets/<kind>.tsx`                | One control each.                                                                                            |
| `useResolvedArguments` | `widgets/use-resolved-arguments.ts` | The live choice logic from #70's `useControls`.                                                              |

### Contract

```ts
type Kind = ValueType["kind"];
/** An `options` type can hold any value. The others hold their own kind. */
type ValueOf<K extends Kind> = K extends "options"
	? Value
	: K extends "secret"
		? never
		: Extract<Value, { kind: K }>;

/** What has been entered so far. Entries nest, so an unfinished part keeps its text. */
export type Entry<V extends Value = Value> =
	| { readonly status: "valid"; readonly value: V }
	| { readonly status: "unset" }
	/** Unfinished or malformed. The text is kept so that nothing typed is lost. */
	| {
			readonly status: "invalid";
			readonly text: string;
			readonly message: string;
	  }
	/** A list being edited. */
	| { readonly status: "items"; readonly items: readonly EntryItem[] }
	/** A variant being edited. A field that is not present is unset. */
	| {
			readonly status: "fields";
			readonly id: string;
			readonly fields: readonly {
				readonly name: string;
				readonly entry: Entry;
			}[];
	  };
export interface EntryItem {
	/** Made by the host. Stays with the row when it moves. Never sent. */
	readonly key: string;
	readonly entry: Entry;
}

export interface WidgetProps<K extends Kind> {
	readonly type: Extract<ValueType, { kind: K }>;
	/** Undefined when unset, or when `matchType` gives the value to another type. */
	readonly value: ValueOf<K> | undefined;
	/** What has been entered, including unfinished parts. A list or variant draws from this. */
	readonly entry: Entry<ValueOf<K>>;
	readonly label: string;
	readonly describedBy?: string;
	readonly placeholder?: string;
	readonly disabled: boolean;
	readonly invalid: boolean;
	/** Report every change, including malformed text. Sends nothing. */
	change(entry: Entry<ValueOf<K>>): void;
	/** Submit the last entry. The host checks it, compares it and sends it. */
	commit(): void;
	/** Escape. The host restores the confirmed value. */
	cancel(): void;
	/** For `options`. */
	readonly choices?: {
		readonly status: "ready" | "loading" | "failed";
		readonly message?: string;
		retry(): void;
		search?(text: string): void;
	};
	/** For `file`. Already bound to this argument and session. */
	upload?(file: UploadFile): Promise<UploadResult>;
	/** For a list. Makes an item with a new key. */
	newItem(entry?: Entry): EntryItem;
	/** For a list or a variant's fields. Renders a `ValueField` for one part. */
	readonly Part: ComponentType<PartProps>;
}
export interface PartProps {
	/** A field name or an item's key. */
	readonly part: string;
	readonly accepts: readonly ValueType[];
	readonly label: string;
	readonly entry: Entry;
	change(entry: Entry): void;
}
export interface Widget<K extends Kind = Kind> {
	/** Unique. A type's `widget` refers to this. */
	readonly id: string;
	readonly kind: K;
	/** Whether it can edit this type, for a widget with narrower needs. */
	supports?(type: Extract<ValueType, { kind: K }>): boolean;
	readonly Component: ComponentType<WidgetProps<K>>;
}
```

**The host does everything with an effect.** Here the host is `ValueField` and `CardArguments`. A
widget cannot import a session, a backend or `ArgumentFiles`. It receives bound functions, and only
those that its type needs. `ValueField` works out unsaved work from `change`, so a widget cannot forget
to report it.

**Where a composite draft lives.** `CardArguments` holds it, keyed by argument name, as #70 does for conditions. It
is one `Entry`. When a list opens, the host turns its value into an `items` entry with a key for each row. A row's
`Part` reports its own entry, and the list reports the whole tree through `change`. So a half-typed number in a row
survives a refresh of its options and a move to another place. Apply is possible when the whole tree turns into a
value: every entry is `valid` in turn, or is an unset optional field.

**Lookup.** For a type:

1. The widget whose `id` is the type's `widget`, if it edits this kind and supports the type.
2. The default for the kind, whose `id` is the kind's name.
3. Read-only text from `describeValue`, with a note.

Registration is one list in `widgets/registry.ts`. A duplicate `id`, or a kind with no default, fails a
test. The lookup never sees a backend, a project or a component name.

**Adding a widget** takes one component, one line in the list and one entry in the widget test table.
The table then runs the shared tests. A new widget for an existing kind, such as a slider for a float
inside a list, needs nothing else.

### Choosing between types and connections

An argument may accept a connection, a listed option and a typed value. Today a drop-down sits before
the field. `ValueField` keeps that arrangement:

- With one type and no feeds, only the widget is shown.
- Otherwise a **source picker** comes first. It groups **Outputs**, then **Options**, then entries such
  as **Enter text**, **Enter a number** and **Write an expression**. Picking an output or a plain option
  commits at once. Picking an entry shows its widget and focuses it.
- `matchType` on the current value decides the starting state. If unset, the first type does.
- Where a number could be an integer or a float, one field serves both. Text with no decimal point or
  exponent becomes an integer. An existing float `5` is shown there as `5.0`, so retyping what is shown
  gives a float again.
- Typing the exact name of an offered output into an expression field still connects it, as today.

### Unset, invalid and pending

- **Unset** looks different from every value. The placeholder shows the engine default, or the type if
  there is none. A checkbox is indeterminate and offers **False**.
- **Invalid** input stays in the field with a message and is not sent.
- **Rejected** by the engine: the value stays with the engine's message. Enter retries only when the
  session allows it, as today.
- **Pending**: controls are disabled, and focus returns afterwards.
- **Remove** sets an optional argument to `omitted`.

### Editing composite values

A list, or a variant with fields, is **one edit**. Each change to it updates a draft. **Apply** or
Ctrl+Enter commits the draft, and **Cancel** or Escape drops it. Only one can be open at a time. `main` does this for
conditions already. Lists will be far more common than conditions are today, so users will meet the lock much more
often.

**The lock stops every other edit.** That is the arguments, the name and the expression of every card, wires, adding,
inserting, moving, bypassing and deleting steps, undo and redo, and typing in Code. **Load choices** on another card
waits too, as the owner has [confirmed](#raised-by-the-answers). Every **+** says "Apply or cancel the open condition first."

**The lock never stops looking.** While a list or condition is open, the user can:

- select another card, by pointer or keyboard, and return to the draft, which is as they left it
- open and close the expression and the result of any card, scroll a table and see its column profile
- open the Inspector, and read whichever card is selected in it
- open Code and Logs, read them, and go from a card to its place in Code
- open the menu of a card, which lists its actions and says why they wait

**On `main`** the lock exists for conditions, and only Enso with editing on has those. Checked at 63885ed: all of the
above is possible there. Two things are missing around it:

- **A card without Code cannot be reached by keyboard** while the lock is on. Every control on such a card is disabled.
  Only a pointer can then select it. No project on `main` has both conditions and no Code, so nobody meets this yet.
  [Slice 11](#11-lists) closes it, because its lists are for every backend: the menu button of a card stays usable
  while the lock is on, as it does in a project with Code.
- **Code refuses typing without a word.** For an open name or expression it says what to do first, and for an open
  condition it says nothing. Slice 11 closes this too.

No test on `main` covers looking during the lock, so [slice 3](#3-conditions-and-files-in-the-registry) adds one before
the code moves.

**Apply is provisional.** The owner accepted it for now ([decision 18](#what-the-user-sees)). It is looked at again once
v1 has an asynchronous commit and a cancel. The target then is the Enso IDE, where each change commits at once. The
[execution model design](2026-12-24-engine-protocol-design.md#the-execution-model-design) has to say what that needs.

Committing each inner change would run the workflow on half-finished conditions and fill the undo
history. An option without fields still commits as soon as it is picked.

### Keyboard and focus

| Key                | Simple widget                                                       | Inside a composite                                 |
| ------------------ | ------------------------------------------------------------------- | -------------------------------------------------- |
| Enter              | Commit                                                              | Move to the next field, or to Apply after the last |
| Blur               | Commit if changed and valid, unless the whole window lost the focus | Keep the draft                                     |
| Escape             | Restore the confirmed value                                         | Close an open popup, then cancel the draft         |
| Ctrl+Enter         | –                                                                   | Apply                                              |
| Arrow up or down   | Step a number, date part or time part                               | The same                                           |
| Alt+Up or Alt+Down | –                                                                   | Move a list item                                   |

After a commit, focus returns to the control that made it. If that control has gone, it goes to the
source picker. If the user has already moved on with Tab, focus belongs on the field that they moved to. It could
get lost there until the fix of [#99](https://github.com/jdunkerley/analytics-studio/issues/99). `useDraftField`
takes over the fixed rule.

### Shared controls

Widgets use controls from `src/ui`, built on Base UI and the theme tokens. When all slices have landed,
no widget uses a native `select`, checkbox, number, date or time input.

| Control in `src/ui`                        | Base UI part                           | Used by                                         |
| ------------------------------------------ | -------------------------------------- | ----------------------------------------------- |
| Select (exists, extended with groups)      | Select                                 | Up to 12 options, source picker                 |
| Combobox (new)                             | Combobox                               | More options, search, zones, several selections |
| Checkbox (new)                             | Checkbox, with its indeterminate state | Boolean                                         |
| TextInput (new)                            | Input and Field                        | Every typed widget                              |
| Popover (used directly today, now wrapped) | Popover                                | Calendar                                        |
| Calendar (new)                             | none exists                            | Date and datetime                               |

- New controls follow the [recorded shadcn procedure](2026-12-20-enso-components-design.md): a dry run
  of `pnpm dlx shadcn@latest add <component>`, a review of the diff, then adapting it to our tokens once.
- **Numbers do not use Base UI's NumberField.** Version 1.9.0 reports a JavaScript `number`, which would
  round a large integer. TextInput with exact stepping replaces it.
- **Calendar.** Base UI 1.9.0 has none. shadcn's calendar is built on `react-day-picker`, which is
  recommended here, in our Popover. It loads only when a calendar opens.
- **Reordering adds no library.** It uses pointer events, as the canvas wires do.
- The browser's file dialog stays, opened by our own button. A page cannot replace it.

## Behaviour by type

| Type       | Default widget                                                  | Entry and display                                                                          | Constraints shown                  |
| ---------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------- |
| Boolean    | Checkbox, indeterminate when unset, with **False**              | Commits at once                                                                            | –                                  |
| Integer    | Text field with step buttons                                    | Any size. Refuses a decimal point.                                                         | min, max, step                     |
| Decimal    | As above                                                        | Exact text, with its scale                                                                 | min, max, step                     |
| Float      | As above                                                        | Accepts an exponent. An existing `NaN` or infinity is shown and kept, but cannot be typed. | min, max, step                     |
| String     | Text field                                                      | Distinguishes empty from unset. Text with line breaks is shown in full.                    | length, hint                       |
| Date       | Text field with a calendar button                               | ISO, the same in every locale                                                              | min, max                           |
| Time       | Text field                                                      | 24-hour. Accepts `9:30` and shows `09:30:00`.                                              | min, max, precision                |
| Datetime   | Date and time fields, and a zone picker unless `zone` is `none` | "No zone", offsets and IANA names                                                          | min, max, precision, zone required |
| File       | Name with **Choose file** or **Replace**                        | See [Files](#files)                                                                        | extensions, size                   |
| Options    | Select, or Combobox above 12 options or when searchable         | Label, group and description. Fields appear below.                                         | –                                  |
| Array      | Rows with their own controls                                    | See [Lists](#lists)                                                                        | item count                         |
| Null       | An entry in the source picker                                   | **No value**                                                                               | –                                  |
| Expression | Text field in the code font                                     | One line. Several lines are shown in full.                                                 | –                                  |
| Secret     | Disabled field                                                  | "Secure binding unavailable"                                                               | –                                  |

An `opaque` value has no type of its own. It shows its label.

`min`, `max` and `step` are compared and added as decimals, not as floats, so stepping 0.1 three times
gives 0.3.

**What a card cannot edit.** Text or an expression with line breaks, and a very long list, are shown but
not edited on the card. If `capabilities.code` is `draft`, the message says to edit it in Code. If not,
it says that the value can only be kept, replaced or removed.

### Lists

- Each row has the item's widget, a drag handle, **Move up**, **Move down** and **Remove**. **Add**
  appends a row with `newItem`, or an unset one, and focuses it.
- Removing a row moves focus to the next one, then the previous one, then Add.
- A row may accept several types, and may itself be a list or a variant with fields.
- Apply is disabled while a row is unset or invalid, and the first problem is named.
- An empty list is a value. Remove on the argument makes it omitted.
- Reordering by pointer and by keyboard use the same function. A live region says "Moved to 2 of 4".
- A list of more than 200 items is not edited on a card. Rows for thousands of items would make it
  unusable.
- `widget: "multi-select"` asks for a Combobox with several selections. It is a list like any other, so ticking an
  option changes the draft, and **Apply** commits. Choosing three columns runs the workflow once and not three times. It
  supports an item type of listed options without fields. It suits a set of columns, and is the proof that the registry can hold
  two widgets for one kind.

### Files

**A file value is a reference that the engine issued.** `ref` means nothing to Studio. `name` is for
display only and is never treated as a path.

A widget needs one thing from a backend: somewhere to put the bytes.

```ts
export interface ArgumentFiles {
	/** Copy a file the user picked. The document does not change. */
	add(request: {
		readonly graphId: string;
		readonly revision: number;
		readonly context: ComponentContext;
		readonly operationId: string;
		/** The argument, or a list item or field inside it, even in a row not yet applied. */
		readonly at: TypeAddress;
		readonly file: UploadFile;
	}): Promise<UploadResult>;
}
/** New name for the shape of today's `ArgumentFile.file`. */
export interface UploadFile {
	readonly name: string;
	readonly size: number;
	arrayBuffer(): Promise<ArrayBuffer>;
}
export type UploadResult =
	| {
			readonly status: "added";
			readonly value: Extract<Value, { kind: "file" }>;
	  }
	| { readonly status: "conflict" }
	| { readonly status: "rejected"; readonly message: string };
```

The engine needs the graph, revision and context to find the argument and check that it accepts such a
file. A different revision gives `conflict`.

**Upload first, then edit.** #70 sends the bytes inside the commit, with one file for each edit.
Uploading first gives a real value, so preview works, a list can hold several files, and the edit is
plain JSON. The cost is a copy that may never be used:

- A new copy is **staged** until an edit refers to it. It belongs to the session and survives later
  revisions.
- An engine may drop the oldest staged copies when it needs room, and drops them all on close. An edit
  that refers to a dropped copy is rejected with "Choose the file again."
- Once used, a file is kept while the document or its undo history refers to it. This is #70's existing
  pruning rule.

How the bytes travel is not part of the value. On v0 an upload is a request of its own, with the framing that #70 has
now. On v1 it is [one binary message](#what-this-requires-of-v1).

**While a file uploads**, `state.pending` has `kind: "file"`, so `canEdit` is false and no edit can
overtake it.

**Security.**

- Only a file that the user picked is copied, and only to the engine's project. #70's storage rules stay:
  generated names, no overwriting, limits on size, count and total, and no path separators or control
  characters in a name.
- The engine checks the extension, size and contents. `extensions` only filters the dialog.
- Uploading needs the same permission and consent as an edit. A read-only or restricted session refuses
  it.
- An engine accepts only a `ref` that it issued for this project.
- A **file value or an upload reply** never contains a path on the engine's machine. If the document
  holds a path that the user wrote, it appears as the string or expression that it is. This does not
  cover results. #70 previews a File as its path, which can include Studio's own copy. That is a separate
  choice about results.

**What this does not give.** The Enso IDE opens any file on the engine's machine, of any size, in place.
Here the file is copied, up to #70's limit of 5 MiB. A user with a larger local file must type its path,
where the argument also accepts text or an expression. The limit is a server setting, but copying a file
of many gigabytes to the same machine is the wrong tool.

**Browsing files on the engine's side** is the real answer. It is a different request with a different
risk, because it reveals names on a disk. The owner has committed to it as the second [follow-up epic](#follow-up-work)
after this feature. It is reserved as the feature `browse-files`, with this form:

```ts
list(folder?: { ref: string }): Promise<{
	entries: (
		| { file: Extract<Value, { kind: "file" }> }
		| { folder: { ref: string; name: string } }
	)[];
}>
```

It would list only folders that the person who starts the engine has configured, and nothing by default.
The engine resolves links and refuses to leave those folders. It returns file values, so nothing else in
this design changes.

**Saving and folders.** The `file` type means an existing file to read, and always will. A place to save,
or a folder, will be a new type `kind`, reserved as `save-target` and `folder`. They must not be a setting
on `file`: an older Studio would ignore it and offer an upload for a save. It drops an unknown `kind`
safely. Both are designed with control of outputs, in the
[execution model design](2026-12-24-engine-protocol-design.md#the-execution-model-design). Until then Enso's Save and
Directory actions stay unsupported, as in #70, and the user can write an expression where the argument accepts one.

## How each backend adapts

No widget, registry or card code tests which backend it is serving.

### Enso

`server/enso/values.mjs` replaces `literals.mjs`. It works on Enso's syntax tree and not on text, using the
helpers that #70 already exports.

- **Types.** `Text`, `Integer`, `Float`, `Boolean`, `Date`, `Time_Of_Day` and `Date_Time` map to their
  kinds. A union maps to several. A constructor from the signature becomes an option. Anything else accepts
  an expression.
- **Its own widget metadata.** `widgets.mjs` keeps reading both engine interfaces, and produces
  `ValueType` instead of `ArgumentEditor`:

  | Enso metadata                                  | Value type                                                                                                                                                             |
  | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `Text_Input`, `Numeric_Input`, `Boolean_Input` | `string`, `integer` or `float` by the argument's type, `boolean`                                                                                                       |
  | `Single_Choice`                                | `options`. A text literal becomes a `string` option, a number a number, a constructor with parameters a variant with fields, and anything else an `expression` option. |
  | `Multiple_Choice`                              | `array` of `options`, asking for `multi-select`                                                                                                                        |
  | `Vector_Editor`                                | `array`, with `item_default` as `newItem`                                                                                                                              |
  | `File_Browse`                                  | `file` with its extensions, for the Open action only                                                                                                                   |

- **Conditions.** The logic of `src/enso-conditions.ts` moves to the server and is deleted from the
  browser. That includes its recognition of a numeric operand by Enso's placeholder option. Several join
  keys become editable, because they are a list.
- **Reading back.** The adapter gives a kind only to syntax whose meaning is exactly that value. It need
  not be the syntax it would write itself: `(10)` is the integer 10. Anything it is unsure of is an
  `expression`.
- **Precision and zones.** Today's code handles three decimal places and no zone. More is offered only
  after a real engine has proved the round trip. Until then those values stay expressions, and nothing is
  lost.
- **Restricted mode.** The server accepts only `integer` and `omitted`, on the operations it allows today.
  It refuses every other kind before planning, because an `id` or text could otherwise carry code.
- **Editing mode.** A variant `id` must have the exact form of a constructor name. #70's syntax and
  reference checks still run on the finished call.
- **Passwords** keep today's refusal.

**What stays in the browser until v1.** `src/projects.ts` previews restricted edits with `ensoInteger` and
`validateAppend` from `src/enso-append.ts`, and wires with `src/enso-wires.ts`. They check integers and
step names, and never build an argument. They go when v1 previews on the server and its slice 15 removes
the v0 client.

### Bike

- `at_least` and Number accept `integer` with `min: "0"` and `max: "9007199254740991"`. Column accepts
  `options` with one `string`.
- The planner receives values and writes its own grammar. It refuses expressions as it does now. Saved
  source is unchanged.

### Structured

- `minimum` and `value` accept `float`. `right` accepts only a connection.
- The document format keeps JSON numbers and is unchanged. The adapter still refuses non-finite numbers and
  negative zero.
- `feedChoice` and the `From` prefix go, because connections are references.

### Another engine

It sends descriptors and reads values. A minimal one can offer only `string` and `integer`. It needs no
knowledge of widgets, and ignoring `widget`, `resolve` and files is complete behaviour. The example backend
`src/test/number-session.ts` is converted in slice 6, and shows this in the SDK guide.

## Commands and capabilities

`setValue` and `setInput` can now carry any kind, so a value must not slip past a capability:

| What a command carries                                                                                                                           | Capability needed                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| `setInput` with `connection`                                                                                                                     | `connect`                                              |
| `setInput` with any other `ArgumentValue`, including `omitted` and `null`                                                                        | `setValue`                                             |
| `setValue` on a node that is itself a value                                                                                                      | `setValue`                                             |
| `create`, `configure`, `insert` with values                                                                                                      | `createSource` or `append`, `configure`, `insert`      |
| Any of these, with an `expression` at any depth, unless the argument already holds it or the engine lists it as an option there at this revision | Also `setExpression`                                   |
| Any of these, with a `file`                                                                                                                      | Also the feature `argument-files`                      |
| Any of these, with an `opaque`                                                                                                                   | Nothing more, but only a token that the document holds |

A listed option is the engine's own text and not the user's, so picking one needs no permission to write expressions.
The engine checks the text against its own list and refuses it if it cannot tell. Restricted Enso refuses every
expression regardless.

An engine also refuses a kind that the argument's current types do not list, unless it is held. `setValue`
on a node takes a `Value`, so it cannot connect or empty one.

After `delete`, inputs that the node fed are `missing` if required and `omitted` if not. The exception is a node that a
remaining step [names inside an expression](#steps-named-inside-an-expression), where `delete`, `bypass` and `move` are
refused.

## Data flow

1. Discovery returns a component with `accepts` and `values`. The SDK checks and freezes them.
2. The card renders a `ValueField` for each argument. If one has `resolve`, and the rules above allow it,
   the card asks for its types.
3. The registry picks a widget. The user edits, and the widget reports entries.
4. On commit, `ValueField` runs `checkValue` and the call session runs the client's check. It then updates
   the draft or submits `configure` with the changes.
5. The engine checks the meaning, converts to its syntax, and commits as today.
6. The new state carries `values` read back from the document. The widget shows those.

A connection drawn on the canvas sets the same `connection` value.

## Failure handling

| Failure                                                    | Result                                                                                                                                                                         |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Unfinished or malformed input                              | Stays in the field with a message. Nothing is sent.                                                                                                                            |
| Constraint not met                                         | As above, naming the limit.                                                                                                                                                    |
| Engine refuses the value                                   | The value stays, with the engine's message.                                                                                                                                    |
| Malformed value or type in a `discover` or `resolve` reply | `unavailable`. The session stays open.                                                                                                                                         |
| Malformed value or type in an engine's state               | On v1 the connection is lost, and the message names the node, the argument and the reason, as under [Validation](#validation). On v0 the reply is treated as a failed request. |
| Unknown type `kind` in `accepts`                           | That type is dropped.                                                                                                                                                          |
| Producer deleted while a draft refers to it                | The value becomes `omitted`, with today's "Connection lost" message.                                                                                                           |
| Types cannot be resolved                                   | Only that argument shows a message and a retry. Its value is kept.                                                                                                             |
| Saved variant or column has gone                           | "No longer available", and the value is kept.                                                                                                                                  |
| Reported value changed while a composite draft was open    | Apply is blocked with the reason. Cancel remains.                                                                                                                              |
| Late reply to `resolve`                                    | Used only as [set out above](#types-that-depend-on-data). Otherwise ignored.                                                                                                   |
| Upload refused, cancelled or not confirmed                 | The previous value stays. The message is beside the button. The session stays open.                                                                                            |
| Session lost during an upload                              | The connection is `lost`, as at any other time. The upload is `rejected` and never `unknown`, because the document cannot have changed. Its copy goes with the session.        |
| Staged file dropped                                        | The edit is rejected with "Choose the file again."                                                                                                                             |
| Widget throws                                              | An error boundary around one `ValueField` shows the value as text. The rest of the card works.                                                                                 |

Messages that Studio writes, and logs, never contain a value.

## Accessibility

- Each control's name is the argument label. Fields inside a composite are in a named group, such as
  "filter, than".
- Messages are linked with `aria-describedby`. Invalid controls set `aria-invalid`.
- Unset is stated in text and not by colour or an indeterminate mark alone.
- Everything works by keyboard. Dragging a row always has a button equivalent.
- Popups return focus to their button. Escape closes the innermost thing first.
- Targets are at least 24 px. Cards stay usable at 320 px wide, with rows wrapping.
- Both themes meet 4.5:1 for text and 3:1 for control edges.
- Formats are stated in the description ("Date, year-month-day"), not only in a placeholder that
  disappears.

## Table cells

Tables share the **names and spellings** above, but not the tagged objects. Tagging every cell would repeat
the kind on every row.

- `Cell` gains `boolean`, beside text, number and null.
- A column gains an optional `valueKind`, one of the kinds above. A client may ignore it.
- Numbers that JSON carries exactly stay JSON numbers. A cell it cannot carry is text in the spelling above:
  large integers, decimals, non-finite floats, dates, times and datetimes.
- A scalar result follows the same rule.

**Floats therefore have two wire forms**: text in an argument, and a JSON number in a cell. That is
deliberate. Cells are bulk data for tables and charts, and are never sent back in a command.

**Without `valueKind`, text is ambiguous.** `2026-12-24` could be a date or a string. Studio then shows it
as text, which is right in both cases. A column of mixed types leaves `valueKind` out.

[Slice 1](#1-the-value-model-in-the-sdk) adds the types and shows a boolean, so that v1 has them from the start. On
`main` only a card of a project with a `document` shows a result at all. [v1 slice
1](2026-12-24-engine-protocol-design.md#a-gap-in-the-shared-card) closes that for the others. [Slice
13](#13-table-cells) makes Enso send them. Formatting, sorting and editing by type are separate work.

## What this requires of v1

v1 is still a draft, so its base form is typed. **No feature flag introduces typed values**, and the
string encoding of its first draft is never published. The protocol spec has
[taken over](2026-12-24-engine-protocol-design.md#what-comes-from-the-typed-values-spec) what this section lists.

| Place in v1                                  | Needs                                                                                                                                                                                                                                        |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ArgumentValue`                              | The union above. The string encoding, its reading order and its rules for clashing names are deleted.                                                                                                                                        |
| `values` in `create` and `insert`            | `ArgumentValue[]`. Missing entries at the end are omitted, as now.                                                                                                                                                                           |
| `configure`                                  | `changes` by argument name, in place of `values`, with the results stated for an empty list and for another `operationId`.                                                                                                                   |
| `defaults` in a component                    | Renamed `values`: `ArgumentValue[]`, one for each argument.                                                                                                                                                                                  |
| Argument descriptor                          | `name`, `label`, `type`, `portId`, `accepts`, `feeds`, `optional`, `default` and `resolve`. Replaces `choices`, `editor`, `literal`, `widget` and `defaultExpression`.                                                                       |
| `GraphInput.binding`                         | `ArgumentValue`, or `missing`. `literal`, `default` and `unbound` go.                                                                                                                                                                        |
| `GraphInput.within`                          | New and optional, for a step named inside an expression, with `readOnly`.                                                                                                                                                                    |
| `rename` row                                 | "Every binding is the same" becomes "every connection is the same". An `expression` that names the node is rewritten, so that binding changes.                                                                                               |
| `delete`, `bypass`, `move` and `insert` rows | Refused where a `within` input is involved, as in the table [above](#steps-named-inside-an-expression).                                                                                                                                      |
| `targets` and `sources`                      | "An existing connection is `unchanged`" gains an exception: a `within` input is always `rejected`.                                                                                                                                           |
| Host rule on invalid replies                 | The exception for an invalid `discover` reply covers `resolve` too: it gives `unavailable` and leaves the session open.                                                                                                                      |
| `setInput.binding`                           | `ArgumentValue`. `omitted` replaces `unbound`. `missing` is not allowed.                                                                                                                                                                     |
| `setValue.value`                             | `Value`.                                                                                                                                                                                                                                     |
| Command table                                | The [capability rules](#commands-and-capabilities) above, including the changed `delete` row.                                                                                                                                                |
| "Equal values"                               | The [three rules](#three-separate-rules) here. Times compare exactly and not to the millisecond.                                                                                                                                             |
| Table and scalar previews                    | `boolean` cells, optional `valueKind`, and the text spellings.                                                                                                                                                                               |
| `sourceSteps`                                | Text for value bindings comes from `describeValue`.                                                                                                                                                                                          |
| Host validation                              | `parseValue` and `parseComponent` after the schema, for requests, replies and notifications. An error about a value names the node, the argument and the reason.                                                                             |
| Author guide                                 | The spelling table, zones, kinds and one example for each, the warning under [Validation](#validation), and the three rules. Examples include an integer beyond 2^53 − 1. It says that an argument's `expression` is shown in every project. |
| Conformance suite                            | A test for every spelling rule, named in the report.                                                                                                                                                                                         |
| Conformance samples                          | Typed `values` and `changes`. A sample refers to a step's output by name with `{ "output": "a" }`.                                                                                                                                           |
| Reference engine                             | One component that accepts every kind that needs no feature, which is all but `file`. Then one with resolved types and one that takes a file, when v1 slice 13 brings the two features.                                                      |
| Python engine                                | At least one argument that holds an `opaque` value, before v1 is frozen.                                                                                                                                                                     |
| Freeze conditions                            | The use of `opaque` above, and an approved short design for [`nested-connections`](#follow-up-work).                                                                                                                                         |

**Features.** These are agreed in `hello` and `open`:

| Feature                              | Adds                                                                                                                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `resolve-arguments`                  | The method `resolve`. Without it, an engine must not send `resolve` on an argument.                                                                                       |
| `argument-files`                     | The method `files/add`, and `limits.fileBytes`. Without it, an engine sends neither a `file` type nor a `file` value, and uses `expression` or `opaque` for one it holds. |
| `nested-connections`, `browse-files` | Reserved, as described above, for the two [follow-up epics](#follow-up-work).                                                                                             |

**The new methods in v1's terms:**

|                                                              | `resolve`                                                                                                                                | `files/add`                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Class                                                        | A read of the project that may run code, so it is outside the rule that reading never runs user code. The client asks for consent first. | A write, because it changes what the engine stores. It does not change the revision, history or state version.                                                                                                                                                                                                                                 |
| Deadline, kept by the host                                   | 10 seconds                                                                                                                               | 2 minutes                                                                                                                                                                                                                                                                                                                                      |
| During a run                                                 | A single-session engine is not asked. The host answers a retryable `unavailable`.                                                        | Not forwarded while another write is unanswered. The host answers `conflict`, as to [any second write](2026-12-24-engine-protocol-design.md#host-rules).                                                                                                                                                                                       |
| Stale revision                                               | `conflict`                                                                                                                               | `conflict`                                                                                                                                                                                                                                                                                                                                     |
| Invalid reply                                                | `unavailable`. The session stays open.                                                                                                   | `rejected`. The session stays open.                                                                                                                                                                                                                                                                                                            |
| Deadline passed                                              | The session stays open. The user can retry.                                                                                              | **The session stays open.** The host answers `engine_timeout` with the session `open`, and the upload is `rejected`: "The file was not confirmed. Choose it again." This differs from other writes, because the document cannot have changed. Any copy that was made is staged and will be dropped.                                            |
| The page's connection drops                                  | The read fails. After the client has resumed, the user can retry.                                                                        | After the client has resumed, it asks for the `outcome`, as for any write. If it cannot resume, or cannot learn the outcome, the connection is `lost` and the upload is `rejected`. An upload is never `unknown`. That is fixed. How the client learns the outcome is [provisional](2026-12-24-engine-protocol-design.md#what-is-provisional). |
| The engine's connection drops, or it answers `engine_failed` | The session is lost, as at any other time.                                                                                               | The same. Staged copies go with the session, so the upload is `rejected`.                                                                                                                                                                                                                                                                      |
| Extends idle time                                            | Yes                                                                                                                                      | Yes                                                                                                                                                                                                                                                                                                                                            |

After a deadline the host no longer waits, and may send the next edit while the engine still stores the file. An engine
therefore keeps an upload apart from the document, so that a late one leaves a staged copy and nothing else.

As with a commit, the host cannot verify that the client asked for consent. Consent prevents accidents and
is not a security control.

**Two rows of this table rest on rules that the protocol spec marks as
[provisional](2026-12-24-engine-protocol-design.md#what-is-provisional).** The row "The page's connection drops" says
what follows once the client has resumed, and resuming is provisional, as is how the client learns the outcome of an
upload. The row "Deadline, kept by the host" gives two figures, which change only with the owner. What counts towards
them across a sleep or a changed clock is provisional. That an upload is never `unknown`, and that one whose deadline
has passed is `rejected` with the session open, are fixed.

`files/add` is the one message of v1 that is not text. It is a single binary WebSocket message: a line of JSON that
holds the request, a line feed, and then the bytes. It has an `id` and is answered like any other request. It is allowed
only under the feature `argument-files`, whose `limits.fileBytes` gives the largest file, and the
[size limits](2026-12-24-engine-protocol-design.md#sizes) are raised for it. #70 frames the body of its request in the
same way today. Base64 in JSON would be simpler to specify, but a third larger, and it makes the engine hold the file
twice. A much larger limit would one day mean sending a file in parts, as a new feature, and not a larger message.

**Growth.** `accepts[].kind` and `widget` join the reply unions that may grow without a feature, because each
has a harmless fallback. `Value.kind` is closed.

### Adding a kind later

A new kind, such as a duration, is a feature named `value-duration`. An engine sends it only when it is
agreed, and otherwise sends `expression` or `opaque`. The client therefore never receives a value it does not
know.

### Effect on the v1 slices

The whole of this feature comes before v1's first slice. No slice here therefore waits for v1 or takes turns with it.
v1's client returns a `SessionCore`. While that carries strings, there is no lossless way down for a list, a
file or a variant. A lossy conversion would have to be designed, tested and thrown away. Typing the SDK first avoids one:

| v1 slice                      | Takes from here     | Why                                                                                                                                                          |
| ----------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. Session contract additions | Slices 1 and 5      | Slice 5 brings the `setValue` capability. Slice 1 has already changed `sdk/src/results.ts` and how a card shows a result.                                    |
| 2. Schema and conversion      | Slice 1             | Schemas are typed from the start, including boolean cells and `valueKind`. `convert.ts` maps the wire to the typed SDK types, so its round trip is lossless. |
| 4. Host                       | Slice 1             | Runs `parseValue`.                                                                                                                                           |
| 5. Reference engine           | Through 4           | Bike and Structured are typed by then, so it serves them as they are. The component with every kind but `file` comes with v1 slice 7.                        |
| 6. State machine              | Slice 5             | Both change Enso's client.                                                                                                                                   |
| 7. Client                     | **Slices 5 and 6**  | `SessionCore` must carry typed commands, bindings and components.                                                                                            |
| 8, 10                         | Through 7           | The Python engine starts typed, and proves `opaque`.                                                                                                         |
| 12. Enso over v1              | Slice 7             | Reuses `values.mjs`.                                                                                                                                         |
| 13. Features from #70         | Slices 9, 11 and 12 | Carries over `resolve`, variants, lists and `files/add`. The reference engine takes a `file` from then on.                                                   |
| 19. Bike and Structured       | Slice 6             | Their calls are typed by then.                                                                                                                               |
| 3, 11, 14 to 18, 20 to 22     | Nothing more        | There is no slice 9. It was to convert v1 from strings.                                                                                                      |

**The cost** is that v1 waits. By need alone its client would wait only for slices 1, 2, 3, 5 and 6 here. The
alternative was to build v1 on strings and to convert it later. Its client could then have started sooner, and the
schema, guide, conversion, suite and reference engine would have been built twice.

## What this requires of the session contract

That contract is approved and delivered. These changes add to it, and take some of it away again. The owner accepted them
on 30 December 2026 with decisions 1, 6 and 24.

- `CallActions.change` takes an `ArgumentValue`, and `cancelArgument` returns one. Arguments are named and not
  numbered. Today `change` takes a position, a string or a file, and `{ live: true }` for a value from a live list. The
  file case goes, because a file is a value. The mark goes, because an option picked from a reply is
  [kept with the draft](#types-that-depend-on-data).
- `SessionCore` gains two optional members: `resolve(request, signal)`, with the signal shape that `controls` has, and
  `argumentFiles`. The name avoids `files`, which holds `SessionFiles` for saving projects. Absent means
  unsupported.
- **`resolve` replaces `controls` and `argumentForm`**, which session slice 5 made part of the contract. They leave in
  slice 9 together with `ControlRequest`, `ControlResult`, `ArgumentControl` and `ArgumentForm`. The contract suite's
  test for live choices then checks `resolve`.
- `state.pending.kind` gains `"file"`.
- `state.authorized` decides whether `resolve` may run by itself. The contract already has it.
- **`state.controlVersion` goes.** The contract has it beside `state.graph`, because a new version can be announced
  without a new graph. This design wants one signal: a backend replaces `state.graph` whenever earlier answers may be out
  of date. Today a change of version alone does not do that, so slice 9 has to make Enso's client do it before the
  field can leave. Until then the UI follows both.
- The contract suite gains `valueContract`, described under [Testing](#testing), and tests for `resolve` and files that
  run when a fixture supplies them.
- `SessionCapabilities` gains `setValue`, which the v1 design proposed and the owner has accepted. `main` does not have it
  yet. Slice 5 brings it, because it comes before v1's first slice.
- Session rule 11, on the nodes that `affected` names, is unchanged. An upload changes no node and is not an edit.

## Migration

### No flag day

`sdk/src/legacy-values.ts` is a temporary bridge from today's descriptors and strings up to the new types:

```ts
export function typedArguments(
	component: LegacyDescriptor,
	graph: GraphSnapshot,
): {
	readonly arguments: readonly ArgumentDescriptor[];
	readonly values: readonly ArgumentValue[];
	/** The string this backend expects. An unchanged value gives its original string. */
	encode(argument: string, value: ArgumentValue): string;
};
```

It only ever wraps a backend that speaks strings. A legacy choice becomes an option holding an `expression`, or a
boolean or connection where the descriptor proves it. The bridge never offers a type that this backend cannot
carry, so `encode` cannot fail on something that was offered. It refuses anything else.

Slice 1 covers plain arguments. Slice 3 adds the two forms that #70 brought:

- **Conditions.** An `ArgumentForm` appears as options with fields, and is encoded with the form's own `encode`.
  After slice 7 that text travels as an `expression`, until slice 9 deletes the form.
- **CSV files.** A picked file still travels as `GraphEdit.attachment` until slice 12. The widget holds a `file`
  value whose `ref` is `attachment:` and a new UUID, so picking a second file is a different value. Enso's client
  turns it into the placeholder. This `ref` is never part of v1.

**Where the bridge lives.** It starts in `sdk/src/legacy-values.ts`, because the shared UI uses it. In slice 6 the only
string backend left is Enso, so the file moves to `src/enso-legacy-values.ts`, beside Enso's client. `LegacyDescriptor`,
`booleanArgument` and `outputChoicePrefix` move with it and leave the SDK. Slice 7 cuts it down to conditions and
files, slices 9 and 12 each remove one of those, and whichever lands second deletes the file.

The bridge moves outwards as slices land, and is then deleted:

| After slice | UI    | SDK bindings | SDK calls | Bike, Structured | Enso                                       |
| ----------- | ----- | ------------ | --------- | ---------------- | ------------------------------------------ |
| 3           | typed | today's      | strings   | strings          | strings                                    |
| 5           | typed | typed        | strings   | bindings typed   | strings, bindings converted in its client  |
| 6           | typed | typed        | typed     | typed            | strings, bridged in its client             |
| 7           | typed | typed        | typed     | typed            | typed over v0, except conditions and files |
| 12          | typed | typed        | typed     | typed            | typed                                      |

The last row assumes that slice 9 has landed too. Enso's client and server ship together from this repository, so
v0 can change its value form in one PR without a version. No stored data changes: Bike saves source, Structured
saves numbers and node IDs, and incomplete cards are never saved.

### Order against other work

| Work                                                            | Relationship                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| #70                                                             | Done. Slices 2, 3 and 7 waited for it and no longer do.                                                                                                                                                                                                                                                                                                                  |
| Session slices 1 to 12                                          | Done. Slices 5 and 6 were meant to go before session slices 6 to 8, so that those would be written once, against the final types. They were written against strings instead. Slices 5 and 6 therefore also change `incomplete-calls.ts`, `cards.ts`, the input and card menus, the contract suite and the example backend.                                               |
| #99                                                             | A fix in `arguments.tsx`. Merged on 25 December in #115, so where this spec says that work waits for the fix of #99, that wait is over. Slice 2 moves that code, and has to keep the hook `useNextFocus` and interaction 19 working.                                                                                                                                     |
| [#81](https://github.com/jdunkerley/analytics-studio/issues/81) | What the Enso backend needs. This feature delivers the lists of its group 5, and typed cells from group 4. Wires into part of an argument and browsing files are the [follow-up epics](#follow-up-work). Secrets stay there. If `insert`, `delete` or `setValue` are built for Enso meanwhile, they change `server/enso` and take turns with slices 7, 9, 10, 12 and 13. |
| [#77](https://github.com/jdunkerley/analytics-studio/issues/77) | Newer engine builds do not open in Studio. The recorded runs need an older one until then, so the newer widget interface is only tested on captured replies.                                                                                                                                                                                                             |
| v1                                                              | Comes after this feature, as [above](#effect-on-the-v1-slices) and below.                                                                                                                                                                                                                                                                                                |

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

Each is one PR that passes `pnpm verify` and `pnpm e2e`. PRs that change the UI include screenshots in both themes
and at a narrow width. Slices 7 to 13 also need a recorded run on a real Enso engine.

### 1. The value model in the SDK

Depends on nothing. `values.ts`, the descriptor types, the bridge for plain arguments, and their tests. Also the table
types: `boolean` in `Cell` and in a scalar preview, and `valueKind` on `Column`. No visible change, because no backend
sends them yet.

The new `GraphBinding`, component and command types are exported only from a separate entry point,
`@analytics-studio/sdk/typed`. That gives slices 2 to 4 something to compile against without two types of one name in
shared code. The guard on shared features allows only listed imports, so slice 2 adds this one to its list. Slices 5
and 6 move the types into place and remove the entry point and that line.

- [ ] A table of valid and invalid spellings for every kind passes, including `-0`, `.5`, `5.`, `1e-05`, `1E+16`,
      `1e999`, `NaN`, `+00:00`, year 0001, 29 February, nine decimals and a 40-digit integer.
- [ ] `equalValues` is symmetric. `1.5` and `1.50` differ as decimals and are equal as floats.
- [ ] Every value survives JSON unchanged.
- [ ] `parseValue` accepts 13 levels and refuses 14. It refuses unknown kinds and fields, duplicate names, and a
      connection or omission inside a list or variant.
- [ ] `matchType` gives typed text that equals an option to the option. With `more`, an unlisted value of the options' kind
      belongs to the options.
- [ ] `parseComponent` refuses a repeated argument name, field name, variant `id` or type `kind`.
- [ ] Each spelling rule has an error of its own. What `parseValue` and `parseComponent` throw names the place and the
      rule, also deep inside a list or variant, and never repeats the value.
- [ ] A `TypeAddress` finds the right field through a list and an option.
- [ ] [results.ts](../../../sdk/src/results.ts) accepts boolean cells and keeps `valueKind` when it copies a table.
      `DataTable` and the card show `true` and `false`. React shows nothing for a bare boolean, so this needs its own test.
- [ ] For every descriptor and value without a condition or a file that Bike, Structured, `src/test/number-session.ts`
      and the Enso tests produce, the bridge returns the original string for an unchanged value.

### 2. The field and the registry

Depends on 1. The scalar parts of `ArgumentWidget` become `ValueField`,
`useDraftField` and registered widgets over the bridge. Same controls and behaviour. `ArgumentWidget` is deleted in
this slice.

- [ ] Existing card, picker and browser tests pass with their assertions unchanged.
- [ ] `arguments.test.tsx` renders `ArgumentWidget` directly in 15 places on main. Those tests render `ValueField`
      through one test helper that applies the bridge. Only the render call changes. Their assertions on committed
      strings and native input types stay.
- [ ] No code outside the registry chooses a control by kind, apart from the conditions and files that slice 3 moves.
- [ ] A widget added only in a test is found by its `id`, including inside a list item type. An unknown or unsuitable
      `id` gives the default.
- [ ] A test fails if a file in `widgets/` imports a backend or a session, or names one. The guard on shared features
      already refuses a backend. It allows the SDK's session types, so that half is new.

### 3. Conditions and files in the registry

Depends on 2. #70's `ConditionFields`, file picker and `useControls` move behind the same contract, and the bridge
learns their forms. Same controls and behaviour.

- [ ] #70's condition, file and live choice tests pass with their assertions unchanged.
- [ ] Picking a second file while a card has an unsent one replaces it.
- [ ] A half-typed operand survives a refresh of its options. The draft is a nested `Entry`.
- [ ] While a condition is open, the user can select another card by pointer and by keyboard, read it in the Inspector,
      open and close its result, and open Code and Logs. The draft is unchanged afterwards. `main` allows this, and no
      test there covers it.
- [ ] `CardArguments` contains no condition or file code apart from holding the open draft.

### 4. Shared controls for simple values

Depends on 3. Checkbox, TextInput, grouped Select and Combobox in `src/ui`, used by boolean, number, string, options,
expression and the source picker.

- [ ] Existing interactions pass. Tests change only where a native element was queried, and the PR lists them.
- [ ] `9007199254740993` typed into an integer argument that allows it is offered unrounded.
- [ ] Stepping by 0.1 is exact. `.5` is accepted and becomes `0.5`.
- [ ] Typing in the Combobox finds an option out of 500, by keyboard alone.
- [ ] No widget uses a native `select`, checkbox or number input. Date and time inputs stay native until slice 8.

### 5. Typed bindings

Depends on 1. `GraphBinding`, `setInput`, `setValue` and `GraphInput.within` in the SDK, `graphEdges`, the cards that
show inputs, `discoverGraph`, Bike and Structured. The two small backends have no inputs, so they have no bindings to
convert. Enso's client converts what v0 sends. A name or expression field on a card also sends `setValue` for a number
that is a step of its own, and builds a typed value from then on.

- [ ] A required input that is `omitted` fails `graphEdges`. Deleting a producer gives `missing` or `omitted` as
      stated.
- [ ] An engine without `setExpression` refuses an expression in `setValue` and `setInput`, at any depth, unless it is
      already held or is a listed option.
- [ ] An input with `within` is drawn, orders the graph, and is refused as a target. This uses a test graph until
      slice 10.
- [ ] Saved Bike and Structured projects from before this change open and save unchanged.
- [ ] Bike and Structured declare the capability `setValue`. A backend that leaves it out refuses `setValue`, and
      `setInput` with a value.

### 6. Typed calls

Depends on 3 and 5. `ComponentDescriptor`, `create`, `insert`, `configure` with changes, and targets, in
`IncompleteCalls` and `CallSession`. Bike, Structured and `src/test/number-session.ts`, the example in the SDK guide,
convert natively. `sdk/src/lenient-backend.ts` has no arguments to convert. The bridge moves into Enso's client.

- [ ] Renaming a step while a draft refers to it keeps the connection, with no lookup by name.
- [ ] A step named like a listed option, and one named `42`, can both be told apart from the values.
- [ ] Changing one argument sends only that one. An argument the UI cannot read is never sent.
- [ ] `valueContract` passes for Bike and Structured, including a held value, a changed producer with held values, an empty
      `changes`, and an `operationId` from another component.
- [ ] On a fixture whose argument accepts integer and float, changing `10` to `10.0` is a commit and not `unchanged`, and
      reads back as a float.
- [ ] Two `configure` commands in one edit that set a value and set it back leave the document `unchanged`.
- [ ] `outputChoicePrefix`, `booleanArgument`, `refreshFeed` and the `From` prefix are gone from shared code.
      What Enso's client still needs is in `src/enso-legacy-values.ts`.

### 7. Enso literals and options

Depends on 6. `server/enso/values.mjs`, typed descriptors, and typed values on v0.

- [ ] For each kind it offers, a value goes to a real engine and back by the three rules, and the result shows that the
      engine received it.
- [ ] Changing one argument leaves the text inside each of the others byte for byte the same.
- [ ] `(10)` reads as an integer, and sending `10` for it is `unchanged`.
- [ ] Where an argument accepts integer and float, sending float `10.0` to `10` commits, writes `10.0` and reads back as a
      float.
- [ ] `1+2 * 3` and `1 + 2*3` are different expressions. `(1 + 2)` and `1 + 2` are the same.
- [ ] A picked expression option is accepted, and the same text typed where expressions are not accepted is refused.
- [ ] In restricted mode every kind except `integer` and `omitted` is refused, sent past the page.
- [ ] In `src/`, Enso argument syntax is built or parsed only in `enso-conditions.ts`, which slice 9 deletes. The
      restricted-mode checks named [above](#enso) remain.
- [ ] Which zones and precision the engine proved is recorded, and nothing more is offered.

### 8. Date, time and datetime

Depends on 4 and 7. After 7, because Enso is the only backend that offers these kinds. Calendar, time field and zone
picker.

- [ ] A date, a time and a datetime are set through Studio on real Enso components found in the picker. The PR names
      them.
- [ ] The same date shows the same text in `en-US` and `de-DE` browsers.
- [ ] The calendar works by keyboard, respects min and max, and returns focus.
- [ ] `9:30` commits as `09:30:00`. An impossible date is refused and kept in the field.
- [ ] The zone picker follows `zone` in the type, in a component test. If slice 7 proved zones, it is also proven on
      Enso.
- [ ] The size added is recorded, and the calendar loads only on first use.

### 9. Resolved types and variants

Depends on 7. `resolve` replaces `controls`. The options widget edits fields natively. **This slice is a commitment and
not a clean-up.** Until it lands, the shared SDK contains a function that builds an engine's syntax in the browser, and
this feature is not finished.

- [ ] A saved Filter from a reopened Enso project shows its text and **Load choices**. Loading them shows Greater and 10
      in the condition's own fields, and makes no edit or undo step.
- [ ] In a blank Enso project, Filter with Units, Greater and 10 works from the card. Undo and redo work.
- [ ] Replacing the lookup table refreshes the right-hand keys, and a key that has gone is reported and kept.
- [ ] Nothing resolves by itself before consent. With 20 saved cards, an edit causes no request for those where the user
      has not loaded choices.
- [ ] A key among 2,000 columns can be found by searching inside a condition field, including in a condition that was just
      added and not applied. The search changes no other argument.
- [ ] A saved column beyond the first 500 shows as the current choice.
- [ ] While a condition is open on one card, **Load choices** on a second card sends no query, and the text of the second card
      can still be read. After **Apply**, and in another test after **Cancel**, the second card can load its choices again.
- [ ] A late reply does not overwrite a value that changed on a waiting card, in an argument outside `dependsOn`.
- [ ] With a draft open on `..Greater 10`, a metadata refresh does not block Apply. Changing the document to `..Greater 20`
      does, and 20 is kept.
- [ ] An invalid reply to `resolve` shows a retry and leaves the session open.
- [ ] In restricted mode no argument offers `resolve`, and the server refuses a request sent past the page.
- [ ] #70's tests for late replies, retry and cancellation pass.
- [ ] `src/enso-conditions.ts`, `ArgumentForm` and `ArgumentEditor` are deleted, and `controls`, `argumentForm` and
      `controlVersion` have left the session contract.
- [ ] A reply with a new kind of field changes the card with no UI change.

### 10. Steps named inside an expression

Depends on 7. Enso accepts and reports them.

- [ ] `[t2, t3]` typed as the argument of a union, on a card and in Code, runs on real Enso, shows two wires, and reads
      back as one expression.
- [ ] Those wires cannot be dragged or swapped, and say why. Replacing the argument removes them.
- [ ] Renaming `t2` rewrites the text. A waiting card that names `t2` keeps its text, and is refused with a reason when
      submitted.
- [ ] The contract suite checks each refusal in the [command table](#steps-named-inside-an-expression), on a fixture that can
      delete, bypass, move and insert. Enso can do none of these yet.
- [ ] A bare step name as the whole argument is reported as a `connection` and has no `within`.
- [ ] On a call with no descriptor, the wire is drawn to the card.
- [ ] `total = a + b` in Code is refused, as today.
- [ ] A name that is not an earlier step, and one that would form a cycle, are refused.

### 11. Lists

Depends on 4 and 9. The array widget and `multi-select`.

- [ ] Add, edit, remove and reorder work by pointer and by keyboard, and announce the new position.
- [ ] Apply makes one undo step. Cancel makes none. The same is true of `multi-select`.
- [ ] A half-typed row keeps its text and focus when another row moves.
- [ ] A join on two keys works on real Enso, and gives the right rows.
- [ ] A list of lists edits and round-trips.
- [ ] `multi-select` chooses three columns out of 50 on real Enso.
- [ ] A list of 201 items is shown, kept and not editable. The message is right with and without Code.
- [ ] While a list is open, everything under [What stays possible](#editing-composite-values) works, by pointer and by
      keyboard, in a project with Code and in a fixture without it. There the card's menu button stays usable.
- [ ] While a list is open on one card, **Load choices** on a second card sends no query, and the text of the second card can
      still be read. After **Apply**, and in another test after **Cancel**, the second card can load its choices again.
- [ ] Typing in Code while a list or condition is open is refused with the reason. The reason names a list as a list.

### 12. Files

Depends on 7. Can run alongside 11. It takes turns with 9 and 10 on `server/enso`. `argumentFiles`, staging, and the
shared file widget.

- [ ] In a blank Enso project, `Data.read` reads a chosen CSV. Replace, undo, redo and reopen work.
- [ ] Two files picked for two cards are both kept until their cards are complete.
- [ ] Wrong type, too large, a name with a path, a full store and a cancelled dialog leave the card unchanged.
- [ ] A made-up `ref`, one from another project and a dropped one are refused.
- [ ] A reply lost during an upload leaves the session open, and the upload is `rejected`. If the session has ended meanwhile,
      the connection is `lost`, and the upload is still `rejected`.
- [ ] No file value or upload reply contains a path on the engine's machine.
- [ ] `GraphEdit.attachment`, `ArgumentFile` and the `Selected CSV` placeholder are deleted.

### 13. Table cells

Depends on 1, which adds the types. It can land at any time after that, but not beside another change to `server/enso`.
Enso's preview reader sends booleans, large integers, decimals and dates in the forms above, with `valueKind`. Profiles in
[table.ts](../../../sdk/src/table.ts) count booleans, and [data-table.tsx](../../../src/components/data-table.tsx) aligns
cells by `valueKind`.

- [ ] A real Enso table with a boolean column shows its values. Today the reader refuses that preview.
- [ ] An integer beyond 2^53 − 1 shows every digit.
- [ ] A mixed column has no `valueKind` and shows as text.
- [ ] Bike's results are unchanged. Structured runs nothing and has none.

### 14. Finish

Depends on all the others.

- [ ] No bridge and no string value form remains anywhere, including in tests.
- [ ] The full suite below passes on Bike, Structured and the Enso double in CI, and on real Enso locally.
- [ ] No native value field is left on the canvas. The forms that `graph.tsx` and `stream-action.tsx` had are already
      gone, with session slices 7 and 8.
- [ ] The architecture page, protocol page, user guide and SDK README describe the result, and what was
      [not proven](#proof-through-studio).
- [ ] Each of the two [follow-up epics](#follow-up-work) has an issue.

```text
Slice  Needs here   Needs elsewhere
 1     –            –
 2     1            the fix for #99, which is done
 3     2            –
 4     3            –
 5     1            –
 6     3, 5         –
 7     6            –
 8     4, 7         –
 9     7            –
10     7            –
11     4, 9         –
12     7            –
13     1            –
14     all          –
```

Slices 7, 9, 10, 12 and 13 all change `server/enso`, so they take turns with each other. No slice waits for v1, and v1
starts after the last of them.

## Follow-up work

The owner committed to two epics on 30 December 2026. They are the next work on arguments, and no longer an option.
This is the only list of them, and the [engine protocol spec](2026-12-24-engine-protocol-design.md) refers to it.

| Order | Epic                 | Brings                                                                                                                    | Reserved form               |
| ----- | -------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| 1     | `nested-connections` | Wires into part of an argument: any number of inputs, connected list items and connected condition fields                 | [Connections](#connections) |
| 2     | `browse-files`       | Choosing a file where the engine is, in place and of any size, from folders that whoever starts the engine has configured | [Files](#files)             |

- Each gets a spec of its own, which the owner approves before planning.
- **A short design for `nested-connections` comes before its epic.** It is a condition of
  [freezing v1](2026-12-24-engine-protocol-design.md#freezing-v1), because the feature changes what every engine sends.
  It checks the reserved form against real cases: the ports of list items and condition fields, what happens to them when
  an item moves or goes, which commands may target them, and what the canvas draws. If the form does not hold, v1 changes
  before it is frozen.
- **Both run beside the protocol epic, one after the other.** `nested-connections` starts directly after this feature, once
  slice 14 is done, and `browse-files` follows it. The protocol epic does not wait for them. They take turns with it where
  both change the same files, above all `server/enso` and the canvas.
- **Which protocol they are built on.** If one is on `main` when
  [v1 slice 13](2026-12-24-engine-protocol-design.md#13-features-from-70) starts, that slice carries it to v1. One that comes
  later is built on v1. If `browse-files` has not started when
  [v1 slice 12](2026-12-24-engine-protocol-design.md#12-enso-over-v1) moves Enso to v1, it is built once, on v1.

## Testing

**Model (Vitest).** One JSON file of values, spellings and equal pairs is the source for the SDK tests. v1's examples,
the Enso server tests and later engines read the same file, so the rules cannot drift.

**Adapters.** One function, `valueContract`, checks any backend and joins the session contract suite. It covers:

- the three rules, including changing only the kind where an argument accepts two number kinds, and several commands in one
  edit
- each kind the backend offers, and refusal of the others
- the capability rules, including a listed expression option
- an empty `changes`, and an `operationId` from another component
- that other arguments are left alone

**Widgets (Testing Library).** One table covers every registered widget: change, commit, cancel, unset, malformed,
disabled, rejected, focus return and accessible name. A widget without a row fails.

**Interactions (Playwright).** One list runs against each project from the File menu. It joins the interactions in
`e2e/session.spec.ts`, which already cover setting, removing, refusing and restoring an argument:

1. See an unset argument and its default. Set it. Remove it.
2. For each kind offered: enter by keyboard, commit, undo and redo.
3. Enter an invalid value, see why, correct it.
4. Submit a value the engine refuses. See it kept.
5. Switch an argument from a value to an output and back.
6. Rename the connected step while editing another argument.
7. Edit an option with fields. Apply, then cancel another.
8. Add, reorder and remove list items.
9. Choose, replace and undo a file.
10. Change the input table and see options refresh.

A step is skipped only if no component of that project offers the kind. Skips are listed with reasons, and a listed skip
that becomes possible fails, as in that suite today. Bike offers integers and a column option. Structured offers floats.
Neither can cover the rest, so in CI the Enso double does, and later v1's reference engine. The double offers no live
choices in the browser and refuses files today, so slices 9 and 12 have to extend it. It can also drift from the server,
which is why those slices need a recorded run as well.

**Doubles stay in tests.** They are never in the ordinary build, and they do not count as the proof below.

## Proof through Studio

Recorded with the final slices, starting from the File menu, with a real engine, no Code panel and no typed syntax except
in steps 5 and 6:

1. Open a blank Enso project. Add `Data.read` twice and choose two CSV files.
2. Join them on two keys. Filter with a condition. Choose three columns. See the right rows.
3. Set an optional boolean, a string, an integer and a float.
4. Set a date, a time and a datetime.
5. Edit one argument of a call whose others hold hand-written expressions. The text inside those is the same.
6. Type a list of two steps as an argument, and see both wires.
7. Undo everything, redo it, reopen the project and compare. Load choices on the saved Filter.
8. Repeat the integer and float steps in Bike and Structured, and compare screenshots of the same widget.

**Where each kind is proven:**

| Kind                                      | Real backend through Studio                                                                                                                                                                                   | Slice              |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| Integer                                   | Bike, Enso                                                                                                                                                                                                    | 6, 7               |
| Float                                     | Structured, Enso                                                                                                                                                                                              | 6, 7               |
| Boolean, string, options, expression      | Enso                                                                                                                                                                                                          | 7                  |
| Date, time, datetime without a zone       | Enso                                                                                                                                                                                                          | 8                  |
| Variant                                   | Enso                                                                                                                                                                                                          | 9                  |
| Array                                     | Enso                                                                                                                                                                                                          | 11                 |
| File                                      | Enso                                                                                                                                                                                                          | 12                 |
| Datetime with a zone, and the zone picker | **Not promised.** Only if slice 7 proves the round trip. Otherwise component tests.                                                                                                                           | 7, 8               |
| `null`                                    | **Not promised.** Only if a listed Enso component accepts it.                                                                                                                                                 | 7                  |
| `decimal`                                 | **None.** Model and component tests, then v1's reference engine                                                                                                                                               | v1 slice 7         |
| `opaque`                                  | **None in this feature.** Every present backend has syntax or simple values. Model and component tests, then v1's reference engine, and then the small Python engine, which has to use it before v1 is frozen | v1 slices 7 and 10 |

`decimal` and `opaque` stay in the model because adding a kind after the freeze costs a feature. When this feature is
finished, it must say plainly that no real engine has used them yet. The Python engine changes that for `opaque`.

## Reused components and shared gaps

**Reused:** the shell and File menu, the shared host, `WorkflowCanvas`, `StepView`, `CardArguments`, ports and wires,
`ComponentBrowser`, the Inspector, `DataTable`, `StudioSession`, `IncompleteCalls`, `CallSession`, `DiscoveryCursor`,
`discoverGraph`, preview and commit, the contract and interaction suites, Select and Tooltip.
From #70: metadata decoding, live request handling, condition drafts and file storage.

**Moved, not rewritten:** the rules in `ArgumentWidget`, `ConditionFields` and `useControls`.

**Shared gaps closed once:** typed values, references to outputs, steps named in expressions, live types in every context,
files as values, lists, boolean cells, and missing controls in `src/ui`.

**Gaps left open:** several outputs on the canvas, editing text with line breaks on a card, saving files, and secure
credentials. Wires into part of a value and browsing files are [follow-up epics](#follow-up-work).

The forms in `graph.tsx` and `stream-action.tsx`, which also asked for values with native fields, went with session
slices 7 and 8. What is left outside the argument fields is the text field for an expression in `step-edit.tsx`, which
sends `setValue` with text for a number that is a step of its own.

## Visible changes

| #   | Today                                                           | After                                                                                   |
| --- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| 1   | Native drop-downs, checkbox, number, date and time controls     | One set of themed controls                                                              |
| 2   | Dates in the browser's locale                                   | ISO dates everywhere                                                                    |
| 3   | Outputs and choices in one flat list                            | Grouped as Outputs, Options and Enter                                                   |
| 4   | `From minimum` in Structured                                    | `minimum`, under Outputs                                                                |
| 5   | Datetimes with a zone are edited as text                        | A zone picker, if the engine supports it                                                |
| 6   | One condition on an Enso join                                   | A list of conditions                                                                    |
| 7   | A CSV is copied when the card is submitted                      | It is copied when chosen, and editing waits meanwhile                                   |
| 8   | `09:30:00.000` read back from Enso                              | `09:30:00`                                                                              |
| 9   | Naming a step inside an **argument** of an Enso call is refused | It works, and its wire is shown. A whole step such as `total = a + b` is still refused. |
| 10  | An Enso table with a boolean column has no preview              | It shows                                                                                |

**Load choices** on saved cards works as in #70 and is not a change.

## Risks

- **Efforts share files.** The session work and #70 are done, but the Enso work in #81 and this still meet in
  `sdk/src`, Enso's client and `server/enso`. v1 meets neither, because it starts afterwards. The price is that any slip
  here moves all of v1. Slice 1 is safe at any time.
- **Fourteen slices.** The first visible gain is slice 4. The owner can stop after 9 with typed values, dates, conditions
  and no browser-built syntax, but without lists or the new upload.
- **The descriptor may be too rich for a small engine.** The minimal Python engine is the test. Everything except `name`
  and `accepts` is optional.
- **Focus regressions.** Today's field handles many small cases that took several reviews. Slices 2 and 3 move that code
  before any control changes.
- **A new dependency** for the calendar. It stays behind `src/ui`, so it can be replaced.
- **Enso coverage in CI.** CI has no engine. The double is known to drift, so slices 7 to 13 need a recorded local run.
- **Read-only wires** may look like a fault. They need a distinct style and a reason on focus.
- **The lock may annoy people** once lists are common. The list above says what stays possible, and the decision is
  provisional.
- **Card size.** Lists and conditions make cards taller. Layout measures cards, but the PRs must show a long one.
- **Two forms for a while.** The bridge exists from slice 1 to 14. Its round-trip test is what makes that safe.

## Decisions needed

All 29 decisions, and the two questions that they raised, are answered. Each stands as it was put to the owner, with its
recommendation and the notes of 25 December, and with the answer below it. Where an answer adds something, the rest of this
document follows the answer.
**No question is open**, and the owner approved the document as a whole on 30 December 2026.

> **Before you approve**
>
> _Note, 30 December 2026:_ the document is approved. This list stays as the record of what the owner was told.
>
> - **Wires into part of an argument do not come with this feature** (decision 7). In the Enso IDE you can drop an output into
>   a list, as for a union of three tables, or into a filter's threshold. Here you can only type it, and see a wire that you
>   cannot drag. Bike and Structured keep the connected thresholds they have. The first follow-up epic brings the rest. It
>   changes the contract for every engine, though not saved work.
> - **`total = a + b` in Code stays refused** for Enso. Only the arguments of a call may name other steps this way.
> - **Files are copied, up to 5 MiB** (decisions 6 and 17). The Enso IDE opens any local file in place. A larger file here
>   means typing its path, until the follow-up epic for browsing. Choosing where to save waits for the execution model design.
> - **After reopening a project, every saved Filter or Join condition shows raw Enso text** until you press **Load choices** on
>   that card (decision 14). That is the start and not the target.
> - **An open list or condition stops every other edit** (decision 18), Code included, until you apply or cancel it. You can go
>   on looking at everything.
> - **All of v1 waits for this feature** (decision 11), and not only its client and the first Python engine.
> - **One badly spelled value in an engine's state loses the connection** (decision 23). The message says where and why.
> - **The session contract that you approved, and that is delivered, changes again.** Slice 9 removes `controls`,
>   `argumentForm` and `state.controlVersion` from it, and `resolve` replaces them. `CallActions.change` takes a typed value
>   for a named argument, and no longer a position with a string or a file. `state.pending.kind` gains `"file"`, so nothing
>   can be edited while a file uploads. Decisions 1, 6 and 24 cover this. See
>   [What this requires of the session contract](#what-this-requires-of-the-session-contract).

Those marked **costly** become hard to change once v1 is frozen or another engine exists.

### The value model

1. **Costly. Approve approach A**: tagged values, converted by the engine?
   Recommended: yes.
   _Note, 25 December:_ this changes the delivered session contract. `CallActions.change` takes an argument's name and a
   typed value, in place of its position and a string or a file.
   _Owner, 30 December 2026:_ approved.
2. **Costly. Send every number in an argument as text**, including floats?
   Recommended: yes. The alternative is JSON numbers for floats only. It is a little more natural, but loses negative zero
   and needs special cases for `NaN` and infinity.
   _Owner, 30 December 2026:_ approved.
3. **Costly. Close the set of value kinds**, so that a new kind needs an agreed feature?
   Recommended: yes. If it were open, an old Studio could receive a value it cannot show or keep.
   _Owner, 30 December 2026:_ approved. A new kind is an agreed feature.
4. **Costly. Include `opaque`** for engines that have no source text, although no present engine uses it?
   Recommended: yes. Without it, such an engine must misreport a value that Studio does not know. The alternative is to
   leave it out and add it as a feature when one needs it.
   _Owner, 30 December 2026:_ included, **on a condition**: the small Python engine of the protocol work uses it in at
   least one argument before v1 is frozen. See [Values Studio does not understand](#values-studio-does-not-understand).
5. **Costly. Datetimes keep wall time, offset and zone separately**, and engines reject what they cannot hold?
   Recommended: yes. Storing one instant would lose the zone that the user chose.
   _Owner, 30 December 2026:_ approved.
6. **Costly. Files are references issued by the engine**, uploaded before the edit, with no paths in them?
   Recommended: yes. It replaces the upload inside a commit from #70, which lands first as it is.
   _Note, 25 December:_ #70 has landed as it is. Uploading first also changes the delivered session contract:
   `SessionCore` gains `argumentFiles`, and `state.pending.kind` gains `"file"`.
   _Owner, 30 December 2026:_ approved. Browsing the engine's files follows soon after, as decision 17 says. On v1 an
   upload is one binary message and not an HTTP body. See [What this requires of v1](#what-this-requires-of-v1).

### Connections

7. **Costly. Connections only as a whole argument for now**, which leaves out any number of inputs, connected list items and
   connected condition fields?
   Recommended: yes, with the form reserved under `nested-connections`, and as the first follow-up. Building it now means a
   port for each list item on the canvas, which is a feature of its own.
   _Owner, 30 December 2026:_ approved, **with two additions**. `nested-connections` is committed as the first follow-up
   epic after this one, and is not left as an option. A short design for it, checked against the reserved form, is a
   further condition of freezing v1. See [Follow-up work](#follow-up-work).
8. **Costly. Report a step named inside an expression as a read-only input beside the expression**?
   Recommended: yes. v1 requires the connection to be shown, and it gives a typed way to use several inputs meanwhile. The
   alternative is to go on refusing such text, as today.
   _Owner, 30 December 2026:_ approved.

### Commands and descriptors

9. **Costly. `configure` sends only the arguments that changed**, by name?
   Recommended: yes. An argument that nobody edited then cannot be damaged. The alternative, sending all of them as today,
   needs every engine to recognise its own values perfectly.
   _Owner, 30 December 2026:_ approved.
10. **Costly. One list, `accepts`, one `omitted` state, and a stable `name` beside `label`** for each argument?
    Recommended: yes to all three. The first is the only way to describe "a file or text" without special rules. Without the
    third, tidying a label would break commands.
    _Owner, 30 December 2026:_ all three approved.
11. **Type the SDK before v1's client**, so that v1 is typed from its first draft and its slice 9 disappears?
    Recommended: yes. Two consequences:
    - **It delays the minimal Python engine.** The v1 design puts that engine early, as the cheapest independent test of the
      protocol. It would now wait for #70 up to its Join and Filter slice, for session slice 5, and for slices 2, 3, 5 and 6
      here. The session design holds its slices from 4 onwards until #70 has landed, so in practice most of #70 comes first.
    - **It means amending the v1 design before you approve it**, with the changes under
      [What this requires of v1](#what-this-requires-of-v1).

    If an early engine matters more, keep v1's slice 9, build its client on strings, and accept building that part twice.
    _Note, 25 December: cheaper than before._ #70 and session slices 1 to 5 are done. The engine would now wait only
    for slices 1, 2, 3, 5 and 6 here and, through slice 2, for the fix of #99. Both specs describe this decision [in
the same words](#typing-the-sdk-before-the-client).
    _Owner, 30 December 2026:_ **yes.** The protocol spec is amended with the changes under
    [What this requires of v1](#what-this-requires-of-v1), and its slice 9 is gone. The whole of this feature now comes
    before the protocol's first slice, and not only the slices named above. In the same answers the owner chose JSON-RPC
    over a WebSocket for v1, and this spec describes it that way. This answer covered this decision only. The other 28 were
    answered later the same day.
12. **Costly. Is the scale of a decimal part of its value**, so that `1.5` and `1.50` differ?
    Recommended: yes. It lets a user change the scale. An engine that does not keep scale may return the shorter form.
    _Owner, 30 December 2026:_ approved. An optional field for an engine that keeps no scale is
    [noted](#the-argument-descriptor) as possible later, and is not part of this work.
13. **Costly. Tables share names and spellings, but cells are not tagged**, so a float is a JSON number in a cell and text in
    an argument?
    Recommended: yes. Tagging every cell would multiply the size of a preview.
    _Owner, 30 December 2026:_ approved: untagged cells, an optional `valueKind` on the column, and boolean cells.

### Live types and files

14. **When may types be resolved by themselves**? All three need consent first.
    - **As in #70:** only for new cards, and cards where the user has pressed **Load choices**. Cheapest. Saved conditions show
      raw text after a reopen until then.
    - **Also when a card gets focus.** One query for each card the user visits. Conditions read properly as soon as they are used. But
      moving through cards by keyboard starts queries, and a card can change size as it is entered.
    - **For every card.** Smoothest to look at, but queues an engine query for each card after every edit.

    Recommended: as in #70 to begin with. Then try resolving on focus once slice 9 can measure how long a query takes on a real
    engine. It is a change to one hook and not to the contract.
    _Owner, 30 December 2026:_ as in #70 to begin with, **plus a recorded target**: once push and cancel exist, every card
    shows its real types after an evaluation without being asked, as the Enso IDE does. It is a requirement on the
    [execution model design](2026-12-24-engine-protocol-design.md#the-execution-model-design). See
    [Types that depend on data](#types-that-depend-on-data).
15. **List at most 500 options, with search and no paging**?
    Recommended: yes.
    _Owner, 30 December 2026:_ approved.
16. **Leave choosing a save location and folders out**, with their names reserved?
    Recommended: yes, and design them with control of outputs.
    _Owner, 30 December 2026:_ approved. They are designed in the
    [execution model design](2026-12-24-engine-protocol-design.md#the-execution-model-design).
17. **Ship uploads only, with #70's 5 MiB limit**, and build browsing of the engine's files later?
    Recommended: yes, but plan browsing soon after. Uploads cover the example workflow. They do not replace the Enso IDE for
    large local files.
    _Owner, 30 December 2026:_ approved, **with `browse-files` committed** as a follow-up directly after this feature,
    alongside `nested-connections`. See [Follow-up work](#follow-up-work).
    _Note, 30 December:_ [question 31](#raised-by-the-answers) has since given the order: `nested-connections` first, and then
    `browse-files`.

### What the user sees

18. **Commit lists and conditions with Apply**, not after each change?
    Recommended: yes. It matches #70, runs once, and is one undo step. The cost is the lock: while any list or condition is open,
    arguments on every card, undo and redo, and adding a source are all unavailable. #70 has this for conditions, which are
    rare. Lists, including choosing columns, will be far more common.
    _Note, 25 December:_ on `main` the lock now also disables every **+**, and says why.
    _Owner, 30 December 2026:_ approved, **with two additions**. Looking is not editing: selecting another card, opening its
    results and reading the Inspector stay possible while a list or condition is open. And the decision is provisional: it is
    looked at again once the protocol's asynchronous commit and cancel exist, with the immediate commits of the Enso IDE as
    the target. See [Editing composite values](#editing-composite-values).
19. **Show dates in ISO form for everyone**?
    Recommended: yes. It is unambiguous and matches Code. The cost is that it ignores the user's locale.
    _Owner, 30 December 2026:_ approved.
20. **Add `react-day-picker`** for the calendar?
    Recommended: yes. Building our own avoids a dependency, but means owning its keyboard and screen reader behaviour.
    _Owner, 30 December 2026:_ approved.
21. **Approve the ten [visible changes](#visible-changes)**?
    Recommended: yes.
    _Owner, 30 December 2026:_ approved.
22. **Type Enso on v0** after #70, and not wait for v1?
    Recommended: yes. The widgets arrive sooner, and v1 reuses the conversion.
    _Note, 25 December:_ the "after #70" part is met.
    _Owner, 30 December 2026:_ approved.

### Protocol strictness

23. **Costly. Check every value strictly**, so that one badly spelled value in an engine's state loses the connection?
    Recommended: yes. Studio can no longer be sure what the project holds, and guessing could write a wrong value back. A bad reply
    about choices only makes those choices unavailable. The alternative is to show a bad value as unreadable and carry on, which
    is kinder to a new engine but hides its faults.
    _Owner, 30 December 2026:_ approved, **with two additions**. The error names the node, the argument and the reason. The
    conformance suite has a test for every spelling rule, so that an author meets the failure in a test run before trying
    Studio. See [Validation](#validation).

### Defaults, unless the owner objects

The owner accepted all six on 30 December 2026.

24. #70 lands unchanged. Slice 9 is committed to removing the conditions it builds in the browser.
    _Note, 25 December: the first half is done._ #70 landed unchanged. The commitment stands. Slice 9 also takes
    `controls`, `argumentForm` and `state.controlVersion` out of the session contract, which has since been approved and
    delivered with them. `resolve` replaces them.
    _Owner, 30 December 2026:_ accepted.
25. Slice 6 waits for session slice 5, and slices 5 and 6 go before session slices 6 to 8.
    _Note, 25 December: moot._ All session slices are done, so nothing waits. The second half did not happen, and slices 5
    and 6 have somewhat more code to change. See [Order against other work](#order-against-other-work).
    _Owner, 30 December 2026:_ accepted, and recorded as moot.
26. Lists over 200 items are not edited on a card.
    _Owner, 30 December 2026:_ accepted.
27. String rules are described in words and checked by the engine. No regular expressions are sent to the page.
    _Owner, 30 December 2026:_ accepted.
28. Widgets are part of Studio. An engine can ask for one by name, but cannot supply one.
    _Owner, 30 December 2026:_ accepted.
29. This is a new epic with one sub-issue for each slice, linked to #70.
    _Note, 25 December:_ #70 is closed. #81 is the open issue that this work serves.
    _Owner, 30 December 2026:_ accepted.

### Raised by the answers

The answers of 30 December left two choices that the owner had not seen. The owner answered both on the same day, and
accepted the recommendations. Neither changes a contract.

30. **May another card load its choices while a list or condition is open?** The owner said that looking stays possible.
    **Load choices** is on the border: it changes no document, but it asks the engine to run a query.
    - **No, as on `main`.** A saved condition on another card shows its text meanwhile, which can still be read. The engine
      answers one query at a time, so nothing holds up the choices of the open draft.
    - **Yes.** The other card can then be read in its best form. It may have to ask for consent in the middle of an edit,
      and it leads to fields that are still locked.

    Recommended: no. The question disappears when every card shows its real types without being asked. See
    [Editing composite values](#editing-composite-values).

    _Owner, 30 December 2026:_ approved: no, as on `main`.

31. **When do the two follow-up epics run, next to the protocol epic?** The owner put both directly after this feature. The
    protocol epic starts then as well.
    - **Beside it.** Both start after slice 14, and v1 does not wait for them. They take turns where they change the same
      files. An epic that lands early is carried to v1 in v1 slice 13, which makes that slice larger.
    - **Before it.** No two epics then change the same files. All of v1 waits for two more epics, and both are built on v0
      first and carried over later.
    - **After v0 is removed.** Each is built once, on v1. Users wait longest for what the Enso IDE has today.

    Recommended: beside it. In every case the short design for `nested-connections` comes before the freeze. See
    [Follow-up work](#follow-up-work).

    _Owner, 30 December 2026:_ approved: beside it, **with an order**. `nested-connections` comes first and `browse-files`
    second. If `browse-files` has not started by the time Enso moves to v1, it is built once, on v1. See
    [Follow-up work](#follow-up-work).
