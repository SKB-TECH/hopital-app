"use client";

import { Children, isValidElement, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { useLocale } from "next-intl";
import { cn } from "@/lib/utils";
import { hospitalValueLabel } from "@/shared/config/hospital-i18n";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type SelectOptionProps = { value: string | number; disabled?: boolean; children: ReactNode };

export function SelectOption({ children }: SelectOptionProps) {
  return <>{children}</>;
}

type SelectProps = {
  value?: string | number | null;
  defaultValue?: string | number | null;
  onValueChange?: (value: string) => void;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
  "aria-label"?: string;
  children: ReactNode;
};

export function Select({ value, defaultValue, onValueChange, name, disabled, required, className, placeholder, children, "aria-label": label }: SelectProps) {
  const locale = useLocale();
  const options = Children.toArray(children).flatMap((child) => isValidElement<SelectOptionProps>(child) && child.type === SelectOption ? [child.props] : []);
  const [internal, setInternal] = useState(() => String(defaultValue ?? options.find((option) => !option.disabled)?.value ?? ""));
  const selected = value === undefined ? internal : String(value ?? "");
  const selectedOption = options.find((option) => String(option.value) === selected);
  const optionLabel = (option: SelectOptionProps) => typeof option.children === "string"
    ? hospitalValueLabel(option.children, locale)
    : option.children;
  const prompt = placeholder ?? (locale === "en" ? "Select an option" : "Sélectionner une option");

  function choose(next: string) {
    if (value === undefined) setInternal(next);
    onValueChange?.(next);
  }

  return (
    <>
      {name && <input type="hidden" name={name} value={selected} disabled={disabled} />}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger
          type="button"
          disabled={disabled}
          aria-label={label}
          aria-required={required}
          className={cn(
            "inline-flex min-h-10 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-card px-3 py-2 text-left text-sm text-foreground outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
            className,
          )}
        >
          <span className="min-w-0 truncate">{selectedOption ? optionLabel(selectedOption) : prompt}</span>
          <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="z-[120] w-[var(--radix-dropdown-menu-trigger-width)] max-w-[calc(100vw-2rem)]">
          <DropdownMenuRadioGroup value={selected} onValueChange={choose}>
            {options.map((option) => (
              <DropdownMenuRadioItem
                key={option.value}
                value={String(option.value)}
                disabled={option.disabled}
                textValue={typeof option.children === "string" ? hospitalValueLabel(option.children, locale) : undefined}
                className="cursor-pointer whitespace-normal py-2"
              >
                {optionLabel(option)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
