const icon = (children: React.ReactNode): React.ReactNode => (
  <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
);

export const CV_ICON = {
  select: icon(<path d="M4 3l12 6-5 1.6L8.6 16z" />),
  hand: icon(
    <path d="M6.9 11.8V4.8a1.1 1.1 0 0 1 2.2 0V9.5V3.3a1.1 1.1 0 0 1 2.2 0V9.5V4.5a1.1 1.1 0 0 1 2.2 0V10V7a1.1 1.1 0 0 1 2.2 0v5.5a5 5 0 0 1-5 5H9.8a4.2 4.2 0 0 1-3.4-1.7L3.8 12.1a1.1 1.1 0 0 1 1.7-1.4L6.9 12" />,
  ),
  pen: icon(<path d="M3 17l1-4L13.5 3.5a1.8 1.8 0 0 1 2.6 0l.4.4a1.8 1.8 0 0 1 0 2.6L7 16l-4 1zM12 5l3 3" />),
  pencil: icon(<path d="M7.5 2h5v10L10 17.5 7.5 12zM7.5 12h5M9.3 16h1.4M7.5 5h5" />),
  marker: icon(<path d="M7 11V7.5L13 3v8M6 11h8v3H6zM8 14v3l4-1.5V14" />),
  eraser: icon(<path d="M8.5 16.5 3.4 11.4a1.5 1.5 0 0 1 0-2.1l5.9-5.9a1.5 1.5 0 0 1 2.1 0l5.2 5.2a1.5 1.5 0 0 1 0 2.1l-5.8 5.8zM6.5 6.3l7.2 7.2M8 16.5h9" />),
  shape: icon(
    <>
      <rect x="2.5" y="2.5" width="9.5" height="9.5" rx="1.5" />
      <circle cx="13" cy="13" r="4.5" />
    </>,
  ),
  text: icon(<path d="M4 6V4h12v2M10 4v12M7.5 16h5" />),
  sticky: icon(<path d="M3.5 3.5h13V12L12 16.5H3.5zM12 16.5V12h4.5" />),
  image: icon(
    <>
      <rect x="2.5" y="3.5" width="15" height="13" rx="2" />
      <circle cx="7" cy="8" r="1.4" />
      <path d="M3 15l4.5-4 3 2.8 2.5-2 4.3 3.4" />
    </>,
  ),
  ruler: icon(<path d="M2 13 13 2l5 5L7 18zM5 10l1.8 1.8M7.7 7.3l2.4 2.4M10.4 4.6l1.8 1.8" />),
  magic: icon(<path d="M3 13c0-6 2-9 5-9 4 0 1 8-2 8M12 9h5.5v7.500H12zM9 12.500h1" />),
  finger: icon(<path d="M8 11V4.500a1.300 1.300 0 0 1 2.600 0V9l4 .9a1.800 1.800 0 0 1 1.400 2l-.6 3.600a2 2 0 0 1-2 1.700H9.500a2.500 2.500 0 0 1-2-1L4.800 12.500c-.7-1 .6-2.200 1.600-1.400z" />),
  paper: icon(
    <>
      <rect x="3" y="3" width="14" height="14" rx="1.500" />
      <path d="M3 7.700h14M3 12.300h14M7.700 3v14M12.300 3v14" />
    </>,
  ),
  bar: icon(
    <>
      <rect x="3" y="3" width="14" height="14" rx="1.500" />
      <path d="M7.500 3v14M5.200 6.500v0M5.200 10v0M5.200 13.500v0" />
    </>,
  ),
  undo: icon(<path d="M7.500 4 3.500 8l4 4M4 8h7.500a4.500 4.500 0 0 1 0 9H8" />),
  redo: icon(<path d="M12.500 4l4 4-4 4M16 8H8.500a4.500 4.500 0 0 0 0 9H12" />),
  copy: icon(
    <>
      <rect x="7" y="7" width="10" height="10" rx="2" />
      <path d="M13 4.500V4a1.500 1.500 0 0 0-1.500-1.500H4.500A2 2 0 0 0 2.500 4.500v7A1.500 1.500 0 0 0 4 13h.5" />
    </>,
  ),
  front: icon(<path d="M10 16V7M6.500 10.500 10 7l3.500 3.500M4 3.500h12" />),
  back: icon(<path d="M10 4v9M6.500 9.500 10 13l3.500-3.500M4 16.500h12" />),
  trash: icon(<path d="M3.500 5.500h13M8 5.500V3.500h4v2M5 5.500l.8 11h8.400l.8-11M8.500 9v4.500M11.500 9v4.500" />),
  all: icon(<path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4" />),
  lock: icon(
    <>
      <rect x="4.5" y="9" width="11" height="8" rx="1.8" />
      <path d="M7 9V6.5a3 3 0 0 1 6 0V9" />
    </>,
  ),
  unlock: icon(
    <>
      <rect x="4.5" y="9" width="11" height="8" rx="1.8" />
      <path d="M7 9V6.5a3 3 0 0 1 5.7-1.2" />
    </>,
  ),
};
export const CARD_ICON = icon(
  <>
    <rect x="2.500" y="5" width="15" height="10" rx="2" />
    <path d="M5.500 10l1.300 1.300L9 8.800M11 10h4" />
  </>,
);
export const SHAPE_ICON = {
  line: icon(<path d="M4 16 16 4" />),
  arrow: icon(<path d="M4 16 16 4M9 4h7v7" />),
  rect: icon(<rect x="3" y="5" width="14" height="10" rx="0.500" />),
  ellipse: icon(<ellipse cx="10" cy="10" rx="7" ry="5.500" />),
  triangle: icon(<path d="M10 4l7 12H3z" />),
  diamond: icon(<path d="M10 3l7 7-7 7-7-7z" />),
};
