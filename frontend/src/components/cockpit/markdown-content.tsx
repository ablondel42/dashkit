/** Memoized GitHub Flavored Markdown renderer styled with semantic Dashkit theme tokens. */

import { memo } from "react";
import Markdown from "react-markdown";
import type { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";

interface MarkdownContentProps {
  content: string;
  variant?: "compact" | "reader";
  className?: string;
}

const REMARK_PLUGINS = [remarkGfm];

function buildMarkdownComponents(variant: "compact" | "reader"): Components {
  const isReader = variant === "reader";

  return {
    h1: ({ children }) => (
      <h1
        className={cn(
          "mt-3 border-b border-border/60 pb-1 font-semibold tracking-tight text-foreground first:mt-0",
          isReader ? "text-lg" : "text-sm",
        )}
      >
        {children}
      </h1>
    ),
    h2: ({ children }) => (
      <h2
        className={cn(
          "mt-3 border-b border-border/60 pb-1 font-semibold tracking-tight text-foreground first:mt-0",
          isReader ? "text-base" : "text-[13px]",
        )}
      >
        {children}
      </h2>
    ),
    h3: ({ children }) => (
      <h3
        className={cn(
          "mt-2.5 font-semibold text-foreground first:mt-0",
          isReader ? "text-sm" : "text-xs",
        )}
      >
        {children}
      </h3>
    ),
    h4: ({ children }) => (
      <h4
        className={cn(
          "mt-2 font-semibold text-foreground/90 first:mt-0",
          isReader ? "text-xs" : "text-[11px]",
        )}
      >
        {children}
      </h4>
    ),
    p: ({ children }) => <p className="my-0 leading-relaxed">{children}</p>,
    ul: ({ children }) => (
      <ul className="my-1.5 list-disc space-y-1 pl-4">{children}</ul>
    ),
    ol: ({ children }) => (
      <ol className="my-1.5 list-decimal space-y-1 pl-4">{children}</ol>
    ),
    li: ({ children }) => <li className="leading-relaxed">{children}</li>,
    blockquote: ({ children }) => (
      <blockquote className="my-2 rounded-r-sm border-l-2 border-primary/50 bg-muted/30 py-1 pr-2 pl-3 italic text-muted-foreground">
        {children}
      </blockquote>
    ),
    hr: () => <hr className="my-3 border-border" />,
    a: ({ href, children }) => (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium text-primary underline underline-offset-3 transition-opacity hover:opacity-80"
      >
        {children}
      </a>
    ),
    strong: ({ children }) => (
      <strong className="font-semibold text-foreground">{children}</strong>
    ),
    em: ({ children }) => <em className="italic">{children}</em>,
    del: ({ children }) => (
      <del className="text-muted-foreground line-through">{children}</del>
    ),
    table: ({ children }) => (
      <div className="my-2 max-w-full overflow-x-auto rounded-md border border-border">
        <table
          className={cn(
            "w-full border-collapse text-left",
            isReader ? "text-xs" : "text-[11px]",
          )}
        >
          {children}
        </table>
      </div>
    ),
    thead: ({ children }) => (
      <thead className="border-b border-border bg-muted/60 text-foreground">
        {children}
      </thead>
    ),
    tbody: ({ children }) => <tbody>{children}</tbody>,
    tr: ({ children }) => (
      <tr className="border-b border-border/80 last:border-b-0">{children}</tr>
    ),
    th: ({ children }) => (
      <th
        className={cn(
          "font-semibold whitespace-nowrap text-foreground",
          isReader ? "px-3 py-2" : "px-2 py-1.5",
        )}
      >
        {children}
      </th>
    ),
    td: ({ children }) => (
      <td
        className={cn(
          "align-top text-foreground/90",
          isReader ? "px-3 py-2" : "px-2 py-1.5",
        )}
      >
        {children}
      </td>
    ),
    pre: ({ children }) => (
      <pre
        className={cn(
          "my-2 max-w-full overflow-x-auto rounded-md border border-border bg-muted/50 font-mono text-foreground/90",
          isReader ? "p-3 text-xs leading-relaxed" : "p-2 text-[11px] leading-relaxed",
        )}
      >
        {children}
      </pre>
    ),
    code: ({ className, children }) => (
      <code
        className={cn(
          "rounded bg-muted px-1 py-0.5 font-mono text-[0.9em] text-foreground [pre_&]:rounded-none [pre_&]:bg-transparent [pre_&]:p-0 [pre_&]:text-inherit",
          className,
        )}
      >
        {children}
      </code>
    ),
    input: ({ type, checked }) => {
      if (type !== "checkbox") return null;
      return (
        <input
          type="checkbox"
          checked={Boolean(checked)}
          readOnly
          disabled
          aria-label="Task list item"
          className="mr-1.5 inline-block size-3.5 align-text-bottom accent-primary"
        />
      );
    },
  };
}

const COMPACT_COMPONENTS = buildMarkdownComponents("compact");
const READER_COMPONENTS = buildMarkdownComponents("reader");

function MarkdownContentInner({
  content,
  variant = "compact",
  className,
}: MarkdownContentProps) {
  return (
    <div
      className={cn(
        "min-w-0 max-w-full break-words text-foreground",
        variant === "reader"
          ? "space-y-3 text-sm leading-relaxed"
          : "space-y-2 text-xs leading-relaxed",
        className,
      )}
    >
      <Markdown
        remarkPlugins={REMARK_PLUGINS}
        components={variant === "reader" ? READER_COMPONENTS : COMPACT_COMPONENTS}
      >
        {content}
      </Markdown>
    </div>
  );
}

/**
 * Render sanitized GitHub Flavored Markdown with compact (400px sidebar) or wide reader sizing.
 */
export const MarkdownContent = memo(MarkdownContentInner);
MarkdownContent.displayName = "MarkdownContent";
