/** Confirmation dialog shown before permanently deleting a committed node and its subtree. */

import { Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface DeleteNodeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  nodeId: string;
  nodeName: string;
  descendantCount: number;
  dependentStagedCount: number;
  isDeleting: boolean;
  isRunning: boolean;
  onConfirmDelete: () => Promise<void>;
}

/** Render subtree and staged-diff impact warnings before confirming node deletion. */
export function DeleteNodeDialog({
  open,
  onOpenChange,
  nodeId,
  nodeName,
  descendantCount,
  dependentStagedCount,
  isDeleting,
  isRunning,
  onConfirmDelete,
}: DeleteNodeDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" showCloseButton={!isDeleting}>
        <DialogHeader>
          <DialogTitle>Delete &ldquo;{nodeName}&rdquo;?</DialogTitle>
          <DialogDescription>
            This permanently deletes committed node{" "}
            <span className="font-mono text-foreground">{nodeId}</span> and all
            directly attached connections.
          </DialogDescription>
        </DialogHeader>
        {(descendantCount > 0 || dependentStagedCount > 0) && (
          <div className="space-y-1.5 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
            {descendantCount > 0 && (
              <p className="text-destructive">
                • <span className="font-semibold">{descendantCount}</span>{" "}
                child/descendant node
                {descendantCount === 1 ? "" : "s"} in this subtree will also be
                permanently deleted.
              </p>
            )}
            {dependentStagedCount > 0 && (
              <p className="text-amber-700 dark:text-amber-300">
                • <span className="font-semibold">{dependentStagedCount}</span>{" "}
                pending staged diff
                {dependentStagedCount === 1 ? "" : "s"} referencing this subtree
                will be discarded.
              </p>
            )}
          </div>
        )}
        <DialogFooter>
          <DialogClose
            render={
              <Button type="button" variant="outline" disabled={isDeleting} />
            }
          >
            Cancel
          </DialogClose>
          <Button
            type="button"
            variant="destructive"
            disabled={isDeleting || isRunning}
            onClick={() => void onConfirmDelete()}
          >
            {isDeleting ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Trash2 className="size-3.5" />
            )}
            Delete Node
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
