const PATHS = {
  power: 'M12 3v9M6.3 6.8a8 8 0 1 0 11.4 0',
  plus: 'M12 5v14M5 12h14',
  import: 'M12 4v11m0 0-4-4m4 4 4-4M5 19h14',
  export: 'M12 15V4m0 0-4 4m4-4 4 4M5 19h14',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z',
  unlock: 'M7 11V8a5 5 0 0 1 9.6-2M6 11h12v9H6z',
  sliders: 'M4 7h9m4 0h3M4 17h3m4 0h9M15 4.5v5M9 14.5v5',
  shield: 'M12 3 5 6v5.5c0 4.3 2.9 7.6 7 9.5 4.1-1.9 7-5.2 7-9.5V6z',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
  close: 'M6 6l12 12M18 6 6 18',
  minimize: 'M6 12h12',
  maximize: 'M6.5 6.5h11v11h-11z',
  key: 'M14.5 9.5a4 4 0 1 1-3.6 5.7L4 15v-3h3v-2h3l1.2-1.2a4 4 0 0 1 3.3.7z',
  copy: 'M9 9h10v11H9zM5 15V4h10',
  cycle: 'M4 12a8 8 0 0 1 14-5.3L20 8m0-4v4h-4M20 12a8 8 0 0 1-14 5.3L4 16m0 4v-4h4',
  alert:'M12 4 3 19h18zM12 10v4m0 3v.01'
} as const

export type IconName = keyof typeof PATHS

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  )
}
