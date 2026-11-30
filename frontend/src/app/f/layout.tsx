// The action card is a full-screen standalone page. The root providers already
// apply the theme and the single light color scheme, so this only sets the page
// surface.
export default function ActionCardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div
      style={{
        minHeight: '100dvh',
        background: 'var(--color-bg-page)',
        color: 'var(--color-text-primary)',
      }}
    >
      {children}
    </div>
  );
}
