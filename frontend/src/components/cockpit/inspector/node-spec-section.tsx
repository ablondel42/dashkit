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
  const trimmedDescription = description.trim();

  return (
    <section className="space-y-3">
      <div className="space-y-2.5 text-xs leading-relaxed">
        <div className="wrap-break-word">
          <span className="font-medium text-foreground">Name: </span>
          <span className="text-muted-foreground">{name}</span>
        </div>

        <div
          title={trimmedDescription.length > 0 ? trimmedDescription : undefined}
          className="line-clamp-2 text-muted-foreground wrap-break-word"
        >
          <span className="font-medium text-foreground">Description: </span>
          <span>
            {trimmedDescription.length > 0 ? trimmedDescription : "—"}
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
