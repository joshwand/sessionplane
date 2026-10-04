/**
 * The turning "working" mark shared by the sidebar and the session view.
 *
 * Circular arrows, drawn as two 120-degree arcs with a filled head on the end
 * of each. The heads are what make it a cycle rather than a broken ring, which
 * is what has to survive when the rotation is taken away from a reader who
 * asked for reduced motion: the stylesheet stills the turn and leaves the
 * shape, so the state stays identifiable without motion.
 *
 * The caller's class styles the svg; the arrowheads take `<className>-head` so
 * each surface sizes and colours its own copy. The mark is decoration, and the
 * caller supplies the text alternative, if any.
 */
export function RunningGlyph({ className }: { className: string }): JSX.Element {
  return (
    <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.8 8A5.2 5.2 0 0 1 10.6 3.5" />
      <polygon className={`${className}-head`} points="12.5,4.6 9.8,4.89 11.4,2.11" />
      <path d="M13.2 8A5.2 5.2 0 0 1 5.4 12.5" />
      <polygon className={`${className}-head`} points="3.5,11.4 6.2,11.11 4.6,13.89" />
    </svg>
  );
}
