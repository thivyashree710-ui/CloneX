/** The CloneX mark: an angular "C" joined to an "X". Drawn with the text colour, so it works on both themes. */
export function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={Math.round(size * 1.34)} height={size} viewBox="0 0 64 48" fill="none">
      <path d="M33 8H13a6 6 0 0 0-6 6v20a6 6 0 0 0 6 6h20" stroke="var(--color-ink)" strokeWidth="8.5" strokeLinejoin="round" strokeLinecap="butt" opacity=".92" />
      <path d="M39 8l21 32" stroke="var(--color-ink)" strokeWidth="8.5" strokeLinecap="butt" opacity=".6" />
      <path d="M60 8L39 40" stroke="var(--color-ink)" strokeWidth="8.5" strokeLinecap="butt" />
    </svg>
  );
}

export function Logo() {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark size={28} />
      <span translate="no" className="text-[17px] font-semibold">CloneX</span>
    </span>
  );
}
