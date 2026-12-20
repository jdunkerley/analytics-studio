# Graph snapshots

Use `WorkflowSession.readGraph()` for an applied document when an adapter supplies
a graph projection. It returns undefined for unsupported adapters, drafts,
pending edits and closed sessions. Reading a graph never runs the workflow.
Treat the graph ID and revision as a pair. Opening a new Bike session creates
a fresh scope, even for the same file.

A structured adapter can supply a `GraphSnapshot` directly without source,
execution or result data. List nodes in dependency order and keep independent
ties stable. Use persistent IDs for nodes and local IDs for each port direction.
Preserve IDs across rename and re-evaluation. Names and expression text are
display data. Bike uses its existing declaration roles and a single output
called `result`. Its only input literal is a numeric filter threshold.

A primary input continues a stream. Secondary inputs join other streams and
parameters configure an operation. An input retains its role when its binding
changes. Call `graphEdges(snapshot)` to check structural invariants and derive
connections. Type compatibility and expression validity belong to the adapter.
This check assumes typed SDK data. Validate untrusted files separately.

## Identity and capabilities

Bike IDs identify declaration slots. They survive renames and evaluation
of the same declarations. Structural edits in Code may reassign a slot.
For example, removing the first sum changes the surviving sum from
`secondTotal` to `total`. Reconcile selections after structural edits and
never apply a stored target against a different revision.

The source flag indicates a Code representation, execution indicates
runtime support and history indicates undo and redo support. These flags
describe features, not whether an action is currently available. Read the
session's canUndo and canRedo properties for current history availability.
Repeated reads of the same applied revision return the same frozen snapshot.
The session copies only declared graph fields before caching them. Keep
adapter-specific metadata outside this boundary.
