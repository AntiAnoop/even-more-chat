# 011: Familiar chat design

Status: owner request, 23 December 2026. Replaces the provisional palette in the design section of BUILD_BRIEF.md.

**Decision.** The app looks and behaves like WhatsApp: tabs, chat list with unread counts, bubbles, ticks, chat background, settings list, side-by-side view on wide screens, and light or dark following the device.

**Limits.** We do not use the WhatsApp or Meta logo, their background drawing, or their icon files, and the app must not present itself as WhatsApp. Icons are Material Design Icons (Apache 2.0); the chat background is our own arrangement of them. The public name is still undecided (K-008) and should not contain "WhatsApp".

**Honest status.** One tick means accepted. Delivered and read ticks appear only when a provider reports them, so never in practice mode.

**Contrast.** Text on green uses a darker green than WhatsApp does, to stay readable (WCAG AA). Phones on Android stay light until the system setting is wired in.
