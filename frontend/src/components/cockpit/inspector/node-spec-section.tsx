/** Read-only node Name, Description, and Tags specifications section. */

import { Badge } from "@/components/ui/badge";

interface NodeSpecSectionProps {
  name: string;
  description: string;
  tags: string[];
}

/** Render node metadata fields in clean read-only inline Specifications mode. */
export function NodeSpecSection({
  name,
  description,
  tags,
}: NodeSpecSectionProps) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Specifications
        </h3>
      </div>

      <div className="space-y-2.5 text-xs leading-relaxed">
        <div className="wrap-break-word">
          <span className="font-medium text-foreground">Component: </span>
          <span className="text-foreground/90">{name}</span>
        </div>

        <div className="whitespace-pre-wrap wrap-break-word">
          <span className="font-medium text-foreground">Description: </span>
          <span className="text-muted-foreground">
            {description.trim().length > 0 ? description : "—"}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-foreground">Tags:</span>
          {tags.length > 0 ? (
            tags.map((tag) => (
              <Badge
                key={tag}
                variant="secondary"
                className="text-[11px]"
              >
                {tag}
              </Badge>
            ))
          ) : (
            <span className="text-muted-foreground italic">None</span>
          )}
        </div>
      </div>
    </section>
  );
}
