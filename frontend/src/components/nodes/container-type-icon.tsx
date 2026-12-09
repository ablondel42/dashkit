/** Shared Lucide icon component mapped to Dashkit container types. */

import { Cloud, Database, Globe, Server, Workflow } from "lucide-react";
import type { ContainerType } from "@/types/cockpit";

interface ContainerTypeIconProps {
  type: ContainerType;
  className?: string;
}

/**
 * Render the canonical icon for a Dashkit container role.
 */
export function ContainerTypeIcon({
  type,
  className = "size-3.5",
}: ContainerTypeIconProps) {
  switch (type) {
    case "webapp":
      return <Globe className={className} aria-hidden="true" />;
    case "service":
      return <Server className={className} aria-hidden="true" />;
    case "database":
      return <Database className={className} aria-hidden="true" />;
    case "queue":
      return <Workflow className={className} aria-hidden="true" />;
    case "external":
      return <Cloud className={className} aria-hidden="true" />;
  }
}
