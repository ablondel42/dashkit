# Dashkit Glossary

Canonical vocabulary for UI copy, agent prompts, and team alignment. Update via `/glossary` (keep `<= 200` lines).

## UI Areas

| Term | Meaning | Avoid | Code Symbol |
| :--- | :--- | :--- | :--- |
| **Activity Bar** | Always-visible left icon rail switching left sidebar panels | Sidebar Nav, Left Rail | `ActivityBar` |
| **Components Panel** | Left panel showing selected component specs (`Name`, `Description`, `Tags`) and the `Explorer` | Nodes Panel, Inspector, Architecture Spec | `NodeInspector`, `activeTab: "inspector"` |
| **Explorer** | Collapsible hierarchy tree inside the Components panel | Node Tree, Component Tree | `NodeExplorer` |
| **Connections Panel** | Left panel showing grouped `Outgoing` / `Incoming` hierarchy and flow chains | Edges Panel, Links Panel | `ConnectionsPanel`, `activeTab: "connections"` |
| **Changes Panel** | Left panel reviewing staged agent proposals before applying to the project | Diff Panel, Review Panel | `ReviewDiffPanel`, `activeTab: "review"` |
| **Canvas** | Interactive center diagram workspace | Flow Area, Viewport, Board | `CockpitCanvas` |
| **Components View** | Radial/directional drill-down canvas view with ancestor spine and orbiting satellites | Architecture View, Container View | `diagramView: "architecture"` |
| **Graph View** | Full layered diagram canvas view with `DOWN`/`RIGHT` direction and edge filter controls | Full Graph, Flowchart View | `diagramView: "graph"` |
| **Agent Panel** | Right-hand chat panel with `ACP` connection status, turn activity, and slash-command prompt input | Chat Panel, Assistant Panel | `AgentPanel` |

## Domain Objects

| Term | Meaning | Avoid | Code Symbol |
| :--- | :--- | :--- | :--- |
| **Project** | Top-level workspace owning components, connections, staged changes, and agent history | Workspace, App | `Project` |
| **Project Root** | Single top-level component card representing the system being designed (`parentId: null`) | System Node, User Node | `findRootNode`, `!node.parentId` |
| **Component** | Any system or subcomponent entity in the hierarchy | Node *(in user-facing UI)*, Container, Box | `GraphNode`, `PreviewNode` |
| **Satellite** | Compact `32×32` rounded-square child or sibling-subtree preview orbiting a card in Components view | Mini-Node, Dot, Badge | `MiniSatelliteNode`, `type: "miniSatellite"` |
| **Ancestor** | Parent or higher-level component shown along the trailing spine behind the focused subtree in Components view | Breadcrumb Card, Back Node | `isAncestor`, `projection.ancestors` |
| **Staged Change** | Pending agent proposal (`create`, `update`, `delete`) previewed on the canvas before accept/reject | Diff Item, Ghost Change | `StagedChange` |
| **Plan** | Draft Markdown architecture plan created via `/plan` with a `Proceed` button | Spec Doc, Proposal Bubble | `PlanDocument`, `PlanSummaryCard` |
| **Reconciliation** | Diff summary created when modifying an existing project with `Revert` and `Reconcile` actions | Merge Card, Sync Diff | `ReconciliationDocument`, `ReconciliationSummaryCard` |

## States & Relationships

| Term | Meaning | Avoid | Code Symbol |
| :--- | :--- | :--- | :--- |
| **Hierarchy Edge** | Parent -> child containment link between components (solid line, dashed when proposed) | Tree Edge, Structural Edge | `kind: "hierarchy"` |
| **Flow Edge** | Data, event, or control flow between components (dashed line with directional label) | Relation Edge, Data Link | `kind: "relation"` |
| **Proposed** | Uncommitted staged component/edge rendered with dashed emerald styling and quick accept/reject actions | Draft, Pending Ghost | `ghostState: "proposed"` |
| **Modified** | Existing component with staged updates rendered with dashed amber styling | Changed, Edited | `ghostState: "modified"` |
| **Removed?** | Existing component staged for deletion rendered with dashed red styling | Deleted, Marked | `ghostState: "deleted"` |
| **ACP** | Agent Client Protocol live WebSocket status indicator in the Agent panel header | Connected Badge, WS Status | `wsStatus` |
