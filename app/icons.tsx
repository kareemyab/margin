export default function Icon({ name, size = 18 }: { name: string; size?: number }) {
  const paths: Record<string, React.ReactNode> = {
    library: <><path d="M4 4h5v16H4zM12 4h4v16h-4zM18 5l3 14" /></>,
    queue: <><path d="M5 5h14v14H5zM9 9h6M9 13h4" /></>,
    highlights: <><path d="m5 16 9-11 5 5-9 10H5zM14 5l5 5M3 21h15" /></>,
    star: <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z" />,
    archive: <><path d="M4 8h16v12H4zM3 4h18v4H3zM10 12h4" /></>,
    import: <><path d="M12 3v12m-4-4 4 4 4-4M4 16v5h16v-5" /></>,
    search: <><circle cx="10" cy="10" r="6" /><path d="m15 15 5 5" /></>,
    arrow: <path d="m8 4 8 8-8 8" />,
    back: <path d="m15 4-8 8 8 8" />,
    plus: <path d="M12 4v16M4 12h16" />,
    check: <path d="m4 12 5 5L20 6" />,
    close: <path d="m5 5 14 14M19 5 5 19" />,
    sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1" /></>,
    moon: <path d="M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11z" />,
    focus: <><path d="M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6" /></>,
    link: <><path d="M14 3h7v7m0-7L10 14M10 5H4v15h15v-6" /></>,
    folder: <path d="M3 5h7l2 3h9v12H3z" />,
    image: <><rect x="3" y="3" width="18" height="18" rx="1" /><circle cx="8" cy="8" r="1" /><path d="m3 17 6-6 4 4 3-3 5 5" /></>,
    video: <><rect x="3" y="5" width="18" height="14" rx="1" /><path d="m10 9 5 3-5 3z" /></>,
    play: <polygon points="8,5 19,12 8,19" fill="currentColor" stroke="none" />,
    thread: <><circle cx="6" cy="5" r="2" /><circle cx="6" cy="19" r="2" /><path d="M6 7v10M11 5h9M11 12h9M11 19h9" /></>,
    shield: <><path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6z" /><path d="m8 12 3 3 5-6" /></>,
    more: <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>,
    menu: <><path d="M4 6h16M4 12h16M4 18h16" /></>,
    eyeOff: <><path d="M3 3l18 18" /><path d="M10.6 10.6A2 2 0 0 0 13.4 13.4" /><path d="M9.9 4.2A10.9 10.9 0 0 1 12 4c5 0 9.3 3.1 11 8a11.7 11.7 0 0 1-3.2 4.7M6.6 6.6A11.8 11.8 0 0 0 1 12c1.7 4.9 6 8 11 8 1.5 0 3-.3 4.3-.9" /></>,
    refresh: <><path d="M21 12a9 9 0 1 1-2.6-6.4L21 8" /><path d="M21 3v5h-5" /></>,
    sliders: <><path d="M4 6h16M4 12h16M4 18h16" /><circle cx="9" cy="6" r="2" fill="var(--bg-panel)" /><circle cx="15" cy="12" r="2" fill="var(--bg-panel)" /><circle cx="11" cy="18" r="2" fill="var(--bg-panel)" /></>,
    panelRight: <><rect x="3" y="4" width="18" height="16" rx="1" /><path d="M15 4v16" /></>,
    lock: <><rect x="5" y="11" width="14" height="10" rx="1" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true">
      {paths[name] || paths.library}
    </svg>
  );
}
