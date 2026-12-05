import type { ButtonHTMLAttributes, ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  variant?: ButtonVariant;
  size?: "md" | "lg";
  block?: boolean;
  icon?: ReactNode;
  children?: ReactNode;
}

/** Builds the shared button classes for elements that cannot use <Button> (links, labels). */
export function buttonClassName({ variant = "secondary", size = "md", block = false, className = "" }: {
  variant?: ButtonVariant;
  size?: "md" | "lg";
  block?: boolean;
  className?: string;
} = {}) {
  return [
    "vellium-button",
    `vellium-button-${variant}`,
    size === "lg" ? "vellium-button-lg" : "",
    block ? "vellium-button-block" : "",
    className
  ].filter(Boolean).join(" ");
}

/** The one text button of the app. Icon-only actions use IconButton instead. */
export function Button({ variant = "secondary", size = "md", block = false, icon, children, className = "", type = "button", ...rest }: ButtonProps) {
  return (
    <button type={type} className={buttonClassName({ variant, size, block, className })} {...rest}>
      {icon}
      {children}
    </button>
  );
}
