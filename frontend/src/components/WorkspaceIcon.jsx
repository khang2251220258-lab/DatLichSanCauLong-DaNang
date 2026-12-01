const paths = {
  analytics: 'M4 19V5m0 14h16M8 15v-3m4 3V8m4 7v-5',
  overview: 'M3 11l9-8 9 8M5 10v10h14V10M10 20v-6h4v6',
  facilities: 'M3 5h18v14H3zM12 5v14M7 5v14m10-14v14M3 12h18',
  requests: 'M5 4h14v16H5zM8 12l3 3 5-6',
  amenities: 'M12 3l2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z',
  bookings: 'M4 6h16v14H4zM8 3v6m8-6v6M4 11h16',
  users: 'M4 20v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z',
};

export function WorkspaceIcon({ name }) {
  return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}
