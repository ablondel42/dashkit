/** Floating slash command autocomplete popover anchored above the Agent composer. */

import { memo } from "react";
import type { SlashCommandItem } from "@/lib/slash-commands";
import { cn } from "@/lib/utils";

interface SlashCommandMenuProps {
  items: SlashCommandItem[];
  selectedIndex: number;
  onSelect: (item: SlashCommandItem) => void;
}

/** Floating autocomplete popover anchored above the chat composer for slash commands. */
export const SlashCommandMenu = memo(function SlashCommandMenu({
  items,
  selectedIndex,
  onSelect,
}: SlashCommandMenuProps) {
  if (items.length === 0) return null;

  return (
    <div
      role="listbox"
      aria-label="Slash commands"
      className="absolute right-0 bottom-full left-0 z-30 mb-1.5 overflow-hidden rounded-xl border border-border bg-popover p-1 shadow-lg"
    >
      {items.map((item, index) => {
        const Icon = item.icon;
        const isSelected = index === selectedIndex;
        return (
          <button
            key={item.id}
            type="button"
            role="option"
            aria-selected={isSelected}
            onMouseDown={(event) => {
              event.preventDefault();
              onSelect(item);
            }}
            className={cn(
              "flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors",
              isSelected
                ? "bg-accent text-accent-foreground"
                : "text-popover-foreground hover:bg-muted/60",
            )}
          >
            <Icon className="size-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-semibold">
                  {item.command}
                </span>
              </div>
              <p className="truncate text-[11px] text-muted-foreground">
                {item.description}
              </p>
            </div>
          </button>
        );
      })}
    </div>
  );
});
