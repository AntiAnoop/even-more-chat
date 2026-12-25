# Pakkachat brand

Status: proposed on 25 December 2026. The owner has not confirmed the name. Nothing is registered, published or submitted.

**Name.** Pakkachat, one word, capital P. "Pakka" is Hindi for confirmed. On 25 December 2026 a basic check found no app or company with this name, and no registration for the .com, .app or .in. This was not a trademark search.

**Mark.** A chat bubble shaped like the letter P, with a tick inside. `mark.svg` is the source and `render.mjs` draws every picture from it.

| Use | Colour |
|---|---|
| Marigold, main colour and icon background | `#FFB41F` |
| Deep green, mark and dark areas | `#0B3D30` |
| Text | `#10231D` |
| Stamp red, sparingly | `#B92C1A` |

**Type.** Baloo 2 for the logo and headings, Mukta for text. Both cover Hindi. The website loads them from Google Fonts, so a visitor's internet address reaches Google. Host the files ourselves before launch, or say so on the privacy page.

## Staying clear of WhatsApp

- No "WhatsApp", "Whats", "Wapp", "WA", "Zap" or similar in the app name, developer name, domain or social names.
- No phone in a bubble, no round bubble on green, no WhatsApp green as the brand colour, no Meta logos.
- Write WhatsApp in full, in plain text the size of the words around it, only to state a fact. Never as a verb and never as the headline.
- Never "official", "partner" or "approved" unless Meta has granted it in writing.
- Keep the "not affiliated" line on the website, in the store text and inside the app.

Sources: [WhatsApp brand rules](https://www.meta.com/brand/resources/whatsapp/whatsapp-brand/), [Google Play impersonation](https://support.google.com/googleplay/android-developer/answer/9888374), [store text](https://support.google.com/googleplay/android-developer/answer/9898842), [store pictures](https://support.google.com/googleplay/android-developer/answer/9866151).

## Before the store

1. Trademark search and advice from an Indian trademark lawyer (classes 9, 38 and 42 are the likely ones; the lawyer confirms).
2. Change the app's own colours and chat background. ADR 011 copies WhatsApp Web's published colours, and this is the largest remaining resemblance. The `play/draft-screen-*` pictures show the old look and must be taken again.
3. Replace `mobile/icon.png` and `mobile/icon-front.png` (white bubble on green) with `icon-1024.png` and `icon-front-1024.png`, with `#FFB41F` as the adaptive background.
4. Replace the page title "WhatsApp CRM" in `web/index.html`.
5. Decide where the landing page lives. `/` is the app today. The page's Privacy, Terms and Delete account links work only on the address that serves those pages.
