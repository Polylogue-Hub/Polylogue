import type { CSSProperties } from 'react'

const P: Record<string, string> = {
  rooms: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 2v3M22 12h-3M12 22v-3M2 12h3',
  members: 'M3 4h8v8H3zM17 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM3 20c0-2.5 2-4 4.5-4h1M13 20c0-2.5 1.8-4 4-4s4 1.5 4 4',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  plus: 'M12 5v14M5 12h14',
  send: 'M12 19V5M5 12l7-7 7 7',
  pause: 'M9 5v14M15 5v14',
  play: 'M7 4.5v15l12-7.5z',
  stop: 'M6 6h12v12H6z',
  skip: 'M5 5l10 7-10 7zM19 5v14',
  steer: 'M4 17c4 0 5-10 9-10h7M16 3l4 4-4 4',
  back: 'M15 5l-7 7 7 7',
  x: 'M6 6l12 12M18 6 6 18',
  menu: 'M4 7h16M4 12h16M4 17h16',
  spark: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6',
  logout: 'M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  warn: 'M12 3 2 20h20zM12 10v4M12 17v.5',
  home: 'M4 11 12 4l8 7M6 9.5V20h12V9.5M10 20v-5h4v5',
  user: 'M12 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM4.5 20c0-3.5 3.4-5.5 7.5-5.5s7.5 2 7.5 5.5',
  team: 'M9 5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zM2.5 20c0-3 2.9-5 6.5-5s6.5 2 6.5 5M16 5.2a3.3 3.3 0 0 1 0 6.6M18.5 15.4c1.9.7 3 2.3 3 4.6',
  agent: 'M5 7h14v12H5zM9 3v4M15 3v4M9 12h.01M15 12h.01M9.5 16h5',
  file: 'M7 3h7l5 5v13H7zM14 3v5h5',
  clip: 'M21 11.5 12.5 20a5 5 0 0 1-7-7L14 4.5a3.3 3.3 0 0 1 4.7 4.7L10.2 17.7a1.7 1.7 0 0 1-2.4-2.4L15.5 7.6',
  upload: 'M12 16V4M7 9l5-5 5 5M5 15v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4',
  retry: 'M4 12a8 8 0 0 1 14-5.3M20 4v5h-5M20 12a8 8 0 0 1-14 5.3M4 20v-5h5',
  relay: 'M4 7h11l-3-3M15 7l-3 3M20 17H9l3-3M9 17l3 3',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  share: 'M18 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8.6 13.5l6.8 4M15.4 6.5l-6.8 4',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  chevron: 'M9 6l6 6-6 6',
  down: 'M6 9l6 6 6-6',
  panel: 'M4 5h16v14H4zM15 5v14',
  search: 'M11 4.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM20 20l-4.2-4.2',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  key: 'M14.5 4a5.5 5.5 0 1 1-4.9 8L4 17.6V20h3v-2h2v-2h2l1.1-1.1A5.5 5.5 0 0 1 14.5 4zM16 8h.01',
  pulse: 'M3 12h4l3-7 4 14 3-7h4',
  enter: 'M10 17l5-5-5-5M15 12H3M14 4h5a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-5',
  puzzle: 'M9 4h3.5a1.5 1.5 0 0 1 3 0H19v4.5a1.5 1.5 0 0 0 0 3V16h-3.5a1.5 1.5 0 0 0-3 0H9v-3.5a1.5 1.5 0 0 1 0-3zM5 9h4',
  code: 'M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16',
  monitor: 'M3 4h18v12H3zM8 20h8M12 16v4',
  memory: 'M12 3a6 6 0 0 0-6 6c0 2.2 1.2 3.7 2.5 4.8V17h7v-3.2C16.8 12.7 18 11.2 18 9a6 6 0 0 0-6-6zM9.5 20h5M10 9.5h4',
  terminal: 'M3 4h18v16H3zM7 9l3 3-3 3M12 15h5',
  branch: 'M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9c0 6-12 3-12 9',
  folder: 'M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  eyeOff: 'M3 3l18 18M10.6 10.7a3 3 0 0 0 4.2 4.2M9.9 5.2A10.4 10.4 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.4 4.3M6.6 6.6C3.9 8.5 2 12 2 12s3.6 7 10 7c1.6 0 3.1-.4 4.4-1',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1',
  shield: 'M12 3l7 3v5c0 4.5-3 7.8-7 9.5C8 18.8 5 15.5 5 11V6z',
  merge: 'M6 4v16M18 15v-3c0-3-3-5-6-5H6M18 15a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  pin: 'M9 4h6l-.8 5.5L17 13H7l2.8-3.5zM12 13v7',
  download: 'M12 4v12M7 11l5 5 5-5M5 20h14',
  cloud: 'M6.5 18h10a4 4 0 0 0 .5-8 5.5 5.5 0 0 0-10.6 1.5A3.5 3.5 0 0 0 6.5 18z',
  bolt: 'M13 2L4.5 13H12l-1 9 8.5-11H12z',
  bell: 'M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
  review: 'M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2M9 5h6M9 14l2 2 4-4',
  device: 'M7 4h10a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM12 17h.01',
  sun: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 1v3M12 20v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M1 12h3M20 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
  crown: 'M3 17l2-9 5 4 2-6 2 6 5-4 2 9zM4 20h16',
  audit: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5',
  wifiOff: 'M2 2l20 20M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5.2-2.6M16.7 11.1A10 10 0 0 1 19 13M12 20h.01',
  install: 'M12 3v12M8 11l4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2',
}

export function Icon({ name, size = 18, style }: { name: string; size?: number; style?: CSSProperties }) {
  return (
    <svg className="i" width={size} height={size} viewBox="0 0 24 24" style={style} aria-hidden>
      <path d={P[name]} />
    </svg>
  )
}

export function ModeGlyph({ mode, size = 26 }: { mode: string; size?: number }) {
  const s = { width: size, height: size }
  const line = { stroke: 'currentColor', strokeWidth: 1.4, fill: 'none' }
  if (mode === 'round')
    return (
      <svg viewBox="0 0 40 40" style={s} fill="currentColor" aria-hidden>
        <circle cx="20" cy="20" r="8" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <circle cx="20" cy="6" r="3" /><circle cx="33" cy="16" r="3" /><circle cx="28" cy="32" r="3" /><circle cx="12" cy="32" r="3" /><circle cx="7" cy="16" r="3" />
      </svg>
    )
  if (mode === 'pipe')
    return (
      <svg viewBox="0 0 40 40" style={s} fill="currentColor" aria-hidden>
        <circle cx="6" cy="20" r="3.5" /><circle cx="20" cy="11" r="3" /><circle cx="20" cy="20" r="3" /><circle cx="20" cy="29" r="3" /><circle cx="34" cy="20" r="3.5" />
        <path d="M9.5 20h7M9 18l8-6M9 22l8 6M23 11l8 7M23 20h7.5M23 29l8-7" {...line} />
      </svg>
    )
  if (mode === 'cross')
    return (
      <svg viewBox="0 0 40 40" style={s} fill="currentColor" aria-hidden>
        <circle cx="8" cy="9" r="3" /><circle cx="20" cy="9" r="3" /><circle cx="32" cy="9" r="3" />
        <path d="M8 13l12 13M20 13v13M32 13 20 26" {...line} />
        <rect x="15" y="27" width="10" height="8" rx="2.5" />
      </svg>
    )
  return (
    <svg viewBox="0 0 40 40" style={s} fill="currentColor" aria-hidden>
      <circle cx="8" cy="16" r="4" /><circle cx="32" cy="16" r="4" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M14 16h4M22 16h4" stroke="currentColor" strokeWidth="1.6" />
      <rect x="16" y="26" width="8" height="8" rx="2.5" />
    </svg>
  )
}

export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg viewBox="0 0 28 28" width={size} height={size} aria-hidden>
      <circle cx="14" cy="14" r="6.5" fill="#1A1A1C" />
      <circle cx="14" cy="3.2" r="2.2" fill="#C9842F" /><circle cx="24.3" cy="10.7" r="2.2" fill="#14996F" />
      <circle cx="20.4" cy="22.8" r="2.2" fill="#3C78F0" /><circle cx="7.6" cy="22.8" r="2.2" fill="#8659E8" />
      <circle cx="3.7" cy="10.7" r="2.2" fill="none" stroke="#1A1A1C" strokeWidth="1.4" />
    </svg>
  )
}
