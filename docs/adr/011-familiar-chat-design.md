# 011: Familiar chat design

Status: owner request, 23 December 2026. Replaces the provisional palette in the design section of BUILD_BRIEF.md.

**Decision.** The app looks and behaves like WhatsApp: tabs, chat list with unread counts, bubbles, ticks, chat background, settings list, side-by-side view on wide screens, and light or dark following the device.

**Limits.** We do not use the WhatsApp or Meta logo, their background drawing, or their icon files, and the app must not present itself as WhatsApp. Icons are Material Design Icons (Apache 2.0); the chat background is our own arrangement of them. The public name is still undecided (K-008) and should not contain "WhatsApp".

**Honest status.** One tick means accepted. Delivered and read ticks appear only when a provider reports them, so never in practice mode.

**Closer match (owner request, 23 December 2026).** Colours, text sizes, corner sizes, thin borders and animation timing now follow the values WhatsApp Web publishes in its own page styles, in light and dark. The chat background is our own set of line drawings in `shared/doodles.ts`.

**Contrast.** The owner chose WhatsApp's exact green for buttons and badges. White on that green is about 3:1, below WCAG AA for small text, so this replaces the earlier darker green. Green text on white uses WhatsApp's darker green. Phones on Android stay light until the system setting is wired in.

**Movement.** `shared/motion.tsx` holds it all: pages slide in on phones, new messages rise in, colours fade on the web. Nothing moves when the device asks for reduced motion.
