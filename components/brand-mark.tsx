import { useId } from "react";

import { BRAND_MARK_PATH, BRAND_MARK_TRANSFORM } from "@/lib/brand";

export type BrandMarkAnimation = "flow" | "stack";

export function BrandMark({ size = 32, animation }: { size?: number; animation?: BrandMarkAnimation }) {
  const id = useId();
  return (
    <svg
      className={animation ? `brand-mark brand-mark-${animation}` : "brand-mark"}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop className="brand-mark-from" offset="0" stopColor="#4146e6" />
          <stop className="brand-mark-to" offset="1" stopColor="#6a3fe0" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${id})`} />
      <path
        className="brand-mark-ink brand-mark-plan"
        d={BRAND_MARK_PATH}
        transform={BRAND_MARK_TRANSFORM}
        fill="#fff"
      />
    </svg>
  );
}
