import type { ReactNode } from "react";

type TooltipLabelProps = {
  label: ReactNode;
  tooltip: string;
  className?: string;
};

export function TooltipLabel({ label, tooltip, className = "" }: TooltipLabelProps) {
  return (
    <span className={`tooltip-label ${className}`.trim()}>
      <span>{label}</span>
      <span
        className="button-tooltip-anchor tooltip-help-badge"
        data-tooltip={tooltip}
        aria-label={tooltip}
        tabIndex={0}
      >
        ?
      </span>
    </span>
  );
}
