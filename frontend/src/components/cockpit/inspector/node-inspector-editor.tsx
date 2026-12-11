/** Stateful node inspector editor coordinating header actions, spec form, connections, and prompt turns. */

import { useEffect, useMemo, useState } from "react";
import type { KeyboardEvent } from "react";
import {
  Bot,
  Box,
  Check,
  Layers,
  Link2,
  Loader2,
  Plus,
  Trash2,
  User,
  X,
} from "lucide-react";
import { ConnectionListGroup } from "@/components/cockpit/inspector/connection-list-group";
import { DeleteNodeDialog } from "@/components/cockpit/inspector/delete-node-dialog";
import { NodePromptSection } from "@/components/cockpit/inspector/node-prompt-section";
import { NodeSpecSection } from "@/components/cockpit/inspector/node-spec-section";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { mergeTags, tagsEqual, withoutPromptDraft } from "@/lib/inspector";
import { cn } from "@/lib/utils";
import { useCockpitStore } from "@/store/useCockpitStore";
import type {
  GraphEdge,
  GraphNode,
  PromptEntry,
  StagedChange,
} from "@/types/cockpit";
import type { NodeDraftOverrides } from "@/types/inspector";

interface NodeInspectorEditorProps {
  node: GraphNode;
  isProposed: boolean;
  stagedCreateChange: StagedChange | null;
  parentName: string | null;
  descendantCount: number;
  dependentStagedCount: number;
  outgoingEdges: GraphEdge[];
  incomingEdges: GraphEdge[];
  reverseRelationEdgeIds: Set<string>;
  proposedEdgeIds: Set<string>;
  nodesById: Map<string, GraphNode>;
  history: PromptEntry[];
  isRunning: boolean;
}

/** Render full node inspector actions, spec editor, connections, and agent prompt panel for one node. */
export function NodeInspectorEditor({
  node,
  isProposed,
  stagedCreateChange,
  parentName,
  descendantCount,
  dependentStagedCount,
  outgoingEdges,
  incomingEdges,
  reverseRelationEdgeIds,
  proposedEdgeIds,
  nodesById,
  history,
  isRunning,
}: NodeInspectorEditorProps) {
  const wsStatus = useCockpitStore((state) => state.wsStatus);
  const storeError = useCockpitStore((state) => state.error);
  const updateNode = useCockpitStore((state) => state.updateNode);
  const addChildNode = useCockpitStore((state) => state.addChildNode);
  const deleteNode = useCockpitStore((state) => state.deleteNode);
  const flipEdge = useCockpitStore((state) => state.flipEdge);
  const deleteEdge = useCockpitStore((state) => state.deleteEdge);
  const setStagedStatus = useCockpitStore((state) => state.setStagedStatus);
  const setActiveTab = useCockpitStore((state) => state.setActiveTab);
  const setSelectedNodeId = useCockpitStore((state) => state.setSelectedNodeId);
  const sendPrompt = useCockpitStore((state) => state.sendPrompt);
  const cancelPrompt = useCockpitStore((state) => state.cancelPrompt);

  const [draft, setDraft] = useState<NodeDraftOverrides>({});
  const [tagInput, setTagInput] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  const [isAddingChild, setIsAddingChild] = useState(false);
  const [childName, setChildName] = useState("");
  const [isCreatingChild, setIsCreatingChild] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deletingEdgeId, setDeletingEdgeId] = useState<string | null>(null);
  const [flippingEdgeId, setFlippingEdgeId] = useState<string | null>(null);
  const [isUpdatingSession, setIsUpdatingSession] = useState(false);
  const [pendingStagedDecision, setPendingStagedDecision] = useState<
    "accepted" | "rejected" | null
  >(null);

  useEffect(() => {
    if (!justSaved) return;
    const timer = window.setTimeout(() => setJustSaved(false), 2000);
    return () => window.clearTimeout(timer);
  }, [justSaved]);

  const isRootNode = node.id === "system";
  const nameValue = draft.name ?? node.name;
  const descriptionValue = draft.description ?? node.description;
  const tagsValue = draft.tags ?? node.tags;
  const promptText = draft.prompt ?? node.prompt;

  const effectiveTags = useMemo(
    () => mergeTags(tagsValue, tagInput),
    [tagsValue, tagInput],
  );

  const trimmedName = nameValue.trim();
  const isDirty =
    trimmedName !== node.name ||
    descriptionValue !== node.description ||
    promptText !== node.prompt ||
    !tagsEqual(effectiveTags, node.tags);

  const canSave = isDirty && trimmedName.length > 0 && !isSaving;

  const commitTagInput = (): void => {
    const merged = mergeTags(tagsValue, tagInput);
    if (!tagsEqual(merged, tagsValue)) {
      setDraft((prev) => ({ ...prev, tags: merged }));
    }
    setTagInput("");
  };

  const handleRemoveTag = (tagToRemove: string): void => {
    setDraft((prev) => ({
      ...prev,
      tags: (prev.tags ?? node.tags).filter((tag) => tag !== tagToRemove),
    }));
  };

  const handleTagKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      commitTagInput();
    } else if (
      event.key === "Backspace" &&
      tagInput.length === 0 &&
      tagsValue.length > 0
    ) {
      setDraft((prev) => ({
        ...prev,
        tags: (prev.tags ?? node.tags).slice(0, -1),
      }));
    }
  };

  const handleSave = async (): Promise<void> => {
    if (!canSave) return;
    setIsSaving(true);
    setJustSaved(false);
    const nextTags = effectiveTags;
    try {
      await updateNode(node.id, {
        name: trimmedName,
        description: descriptionValue,
        tags: nextTags,
        prompt: promptText,
      });
      if (useCockpitStore.getState().error === null) {
        setTagInput("");
        setDraft({});
        setJustSaved(true);
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleRevert = (): void => {
    setTagInput("");
    setDraft({});
  };

  const handleFormKeyDown = (
    event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  ): void => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      void handleSave();
    }
  };

  const handleCreateChild = async (): Promise<void> => {
    if (isCreatingChild) return;
    setIsCreatingChild(true);
    try {
      const cleaned = childName.trim();
      await addChildNode(
        node.id,
        cleaned.length > 0 ? { name: cleaned } : undefined,
      );
      if (useCockpitStore.getState().error === null) {
        setChildName("");
        setIsAddingChild(false);
      }
    } finally {
      setIsCreatingChild(false);
    }
  };

  const handleDelete = async (): Promise<void> => {
    if (isRootNode || isDeleting || isRunning) return;
    setIsDeleting(true);
    try {
      await deleteNode(node.id);
      if (useCockpitStore.getState().error === null) {
        setConfirmDeleteOpen(false);
      }
    } finally {
      setIsDeleting(false);
    }
  };

  const handleIsolatedSessionChange = async (
    checked: boolean,
  ): Promise<void> => {
    if (isUpdatingSession) return;
    setIsUpdatingSession(true);
    try {
      await updateNode(node.id, { isolatedSession: checked });
    } finally {
      setIsUpdatingSession(false);
    }
  };

  const canSendPrompt =
    wsStatus === "connected" && promptText.trim().length > 0 && !isRunning;

  const handleSendPrompt = (): void => {
    if (!canSendPrompt) return;
    const sent = sendPrompt(node.id, promptText.trim(), node.isolatedSession);
    if (sent) {
      setDraft((prev) => withoutPromptDraft(prev));
    }
  };

  const handleFlipEdge = async (edgeId: string): Promise<void> => {
    if (deletingEdgeId !== null || flippingEdgeId !== null) return;
    setFlippingEdgeId(edgeId);
    try {
      await flipEdge(edgeId);
    } finally {
      setFlippingEdgeId(null);
    }
  };

  const handleDeleteEdge = async (edgeId: string): Promise<void> => {
    if (deletingEdgeId !== null || flippingEdgeId !== null) return;
    setDeletingEdgeId(edgeId);
    try {
      await deleteEdge(edgeId);
    } finally {
      setDeletingEdgeId(null);
    }
  };

  const handlePromptKeyDown = (
    event: KeyboardEvent<HTMLTextAreaElement>,
  ): void => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      handleSendPrompt();
    }
  };

  const handleStagedDecision = async (
    status: "accepted" | "rejected",
  ): Promise<void> => {
    if (!stagedCreateChange || pendingStagedDecision !== null) return;
    const nextStatus =
      stagedCreateChange.status === status ? "pending" : status;
    setPendingStagedDecision(status);
    try {
      await setStagedStatus(stagedCreateChange.id, nextStatus);
    } finally {
      setPendingStagedDecision(null);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Node Header & Quick Actions */}
      <div className="shrink-0 space-y-2.5 border-b border-border px-4 py-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge
                variant={node.kind === "system" ? "default" : "secondary"}
                className="gap-1"
              >
                {node.kind === "system" ? (
                  <Layers className="size-3" />
                ) : (
                  <Box className="size-3" aria-hidden="true" />
                )}
                {node.kind === "system" ? "System" : "Component"}
              </Badge>

              <Badge variant="outline" className="gap-1 text-muted-foreground">
                {node.createdBy === "agent" ? (
                  <Bot className="size-3" />
                ) : (
                  <User className="size-3" />
                )}
                {node.createdBy === "agent" ? "Agent" : "User"}
              </Badge>

              {isProposed && (
                <Badge
                  variant="outline"
                  className="border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                >
                  Proposed
                </Badge>
              )}

              {isProposed && stagedCreateChange?.status === "accepted" && (
                <Badge
                  variant="outline"
                  className="border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                >
                  Accepted
                </Badge>
              )}

              {isRunning && (
                <Badge
                  variant="outline"
                  className="gap-1 border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                >
                  <Loader2 className="size-3 animate-spin" />
                  Running
                </Badge>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
              <span className="truncate font-mono">{node.id}</span>
              {parentName && (
                <span className="truncate">
                  in <span className="font-medium text-foreground/80">{parentName}</span>
                </span>
              )}
            </div>
          </div>
        </div>

        {isProposed ? (
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant={
                stagedCreateChange?.status === "accepted"
                  ? "default"
                  : "outline"
              }
              size="sm"
              className={cn(
                "flex-1 gap-1.5",
                stagedCreateChange?.status === "accepted" &&
                  "bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-600 dark:hover:bg-emerald-500",
              )}
              disabled={!stagedCreateChange || pendingStagedDecision !== null}
              onClick={() => void handleStagedDecision("accepted")}
            >
              {pendingStagedDecision === "accepted" ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Check className="size-3.5" />
              )}
              Accept
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              className="flex-1 gap-1.5 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
              disabled={!stagedCreateChange || pendingStagedDecision !== null}
              onClick={() => void handleStagedDecision("rejected")}
            >
              {pendingStagedDecision === "rejected" ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <X className="size-3.5" />
              )}
              Reject
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setActiveTab("review")}
            >
              Review Diff
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="flex-1"
              onClick={() => setIsAddingChild((prev) => !prev)}
              disabled={isCreatingChild}
            >
              <Plus className="size-3.5" />
              Add Child Node
            </Button>

            <span
              title={
                isRootNode
                  ? 'The root "system" node cannot be deleted'
                  : isRunning
                    ? "Cannot delete a node while an agent prompt is running"
                    : "Delete this node (requires confirmation)"
              }
            >
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={isRootNode || isDeleting || isRunning}
                onClick={() => setConfirmDeleteOpen(true)}
                aria-label={
                  isRootNode
                    ? "Root system node cannot be deleted"
                    : isRunning
                      ? "Cannot delete while prompt is running"
                      : "Delete node"
                }
              >
                {isDeleting ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Trash2 className="size-3.5" />
                )}
                Delete
              </Button>
            </span>
          </div>
        )}

        <DeleteNodeDialog
          open={confirmDeleteOpen}
          onOpenChange={setConfirmDeleteOpen}
          nodeId={node.id}
          nodeName={node.name}
          descendantCount={descendantCount}
          dependentStagedCount={dependentStagedCount}
          isDeleting={isDeleting}
          isRunning={isRunning}
          onConfirmDelete={handleDelete}
        />

        {isAddingChild && (
          <div className="flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 p-2">
            <Input
              value={childName}
              onChange={(event) => setChildName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void handleCreateChild();
                } else if (event.key === "Escape") {
                  setIsAddingChild(false);
                  setChildName("");
                }
              }}
              placeholder="New component name…"
              className="h-7 bg-background text-xs"
              autoFocus
              disabled={isCreatingChild}
            />
            <Button
              type="button"
              size="sm"
              onClick={() => void handleCreateChild()}
              disabled={isCreatingChild}
            >
              {isCreatingChild ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                "Add"
              )}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => {
                setIsAddingChild(false);
                setChildName("");
              }}
              aria-label="Cancel adding child node"
            >
              <X className="size-3.5" />
            </Button>
          </div>
        )}
      </div>

      {/* Scrollable Inspector Body */}
      <ScrollArea className="min-h-0 flex-1 overflow-hidden">
        <div className="min-w-0 space-y-5 p-4">
          <NodeSpecSection
            nodeId={node.id}
            isProposed={isProposed}
            nameValue={nameValue}
            trimmedName={trimmedName}
            descriptionValue={descriptionValue}
            tagsValue={tagsValue}
            tagInput={tagInput}
            isDirty={isDirty}
            isSaving={isSaving}
            justSaved={justSaved}
            canSave={canSave}
            onNameChange={(value) =>
              setDraft((prev) => ({ ...prev, name: value }))
            }
            onDescriptionChange={(value) =>
              setDraft((prev) => ({ ...prev, description: value }))
            }
            onTagInputChange={setTagInput}
            onTagKeyDown={handleTagKeyDown}
            onCommitTagInput={commitTagInput}
            onRemoveTag={handleRemoveTag}
            onFormKeyDown={handleFormKeyDown}
            onSave={handleSave}
            onRevert={handleRevert}
          />

          <Separator />

          {/* Connections Section (Edge Labels) */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Link2 className="size-3.5" />
                Connections
              </h3>
              <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                {outgoingEdges.length + incomingEdges.length}
              </Badge>
            </div>

            {outgoingEdges.length === 0 && incomingEdges.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-3 text-center text-xs text-muted-foreground">
                No connections for this node yet.
              </div>
            ) : (
              <div className="space-y-3">
                <ConnectionListGroup
                  direction="outgoing"
                  edges={outgoingEdges}
                  nodesById={nodesById}
                  reverseRelationEdgeIds={reverseRelationEdgeIds}
                  proposedEdgeIds={proposedEdgeIds}
                  deletingEdgeId={deletingEdgeId}
                  flippingEdgeId={flippingEdgeId}
                  onSelectNode={setSelectedNodeId}
                  onFlipEdge={handleFlipEdge}
                  onDeleteEdge={handleDeleteEdge}
                />
                <ConnectionListGroup
                  direction="incoming"
                  edges={incomingEdges}
                  nodesById={nodesById}
                  reverseRelationEdgeIds={reverseRelationEdgeIds}
                  proposedEdgeIds={proposedEdgeIds}
                  deletingEdgeId={deletingEdgeId}
                  flippingEdgeId={flippingEdgeId}
                  onSelectNode={setSelectedNodeId}
                  onFlipEdge={handleFlipEdge}
                  onDeleteEdge={handleDeleteEdge}
                />
              </div>
            )}
          </section>

          {!isProposed && (
            <>
              <Separator />

              <NodePromptSection
                nodeId={node.id}
                nodeName={node.name}
                isolatedSession={node.isolatedSession}
                promptText={promptText}
                wsStatus={wsStatus}
                storeError={storeError}
                isRunning={isRunning}
                isUpdatingSession={isUpdatingSession}
                canSendPrompt={canSendPrompt}
                history={history}
                onIsolatedSessionChange={handleIsolatedSessionChange}
                onPromptChange={(value) =>
                  setDraft((prev) => ({ ...prev, prompt: value }))
                }
                onPromptKeyDown={handlePromptKeyDown}
                onClearPrompt={() =>
                  setDraft((prev) => ({ ...prev, prompt: "" }))
                }
                onSendPrompt={handleSendPrompt}
                onCancelPrompt={() =>
                  cancelPrompt(node.id, node.isolatedSession)
                }
              />
            </>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
