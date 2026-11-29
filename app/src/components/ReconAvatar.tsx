/** Recon: the avatar for the in-app AI assistant (a lime badge, matching the app's accent). */
export default function ReconAvatar({ size = 22 }: { size?: number }) {
  return (
    <span aria-hidden="true" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: size, height: size, borderRadius: "50%", background: "var(--accent)", color: "var(--accent-ink)", fontWeight: 800, fontSize: Math.round(size * 0.55), lineHeight: 1, flex: "0 0 auto" }}>R</span>
  );
}
