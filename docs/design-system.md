# Design system

Source: `apps/web/app/globals.css` and `apps/web/components/`. Change a token or a component there, not on a page.

## Colour

| Token | Value | Use |
|---|---|---|
| `--menu`, `--menu-hover` | `#1e1b4b`, `#312e6b` | Side menu |
| `--brand`, `--brand-dark` | `#4338ca`, `#3730a3` | Buttons, links, the current tab |
| `--mark` | `#f5b93a` | Small marks only: unread count, current menu item. Never text on white |
| `--page`, `--card`, `--tint` | `#f6f6fb`, `#ffffff`, `#eeeefc` | Page, card, selected |
| `--ink`, `--ink-2` | `#1a1a2e`, `#585a72` | Text, secondary text |
| `--rule`, `--rule-soft`, `--control` | `#e2e2ee`, `#ececf5`, `#8587a3` | Lines, field borders |
| `--good`, `--wait`, `--bad` with `-bg` | green, amber, red | Status only, always with a word |

## Type, shape and space

- Headings in Anek Bangla, text in Hind Siliguri. Both cover Bangla. Text is 16px.
- Radius: 6px for controls, 12px for cards.
- Anything to press is at least 2.75rem high.
- Breakpoints: at 900px the side menu becomes a bottom bar (four items and **More**). At 640px tables become cards and fields stack.

## Structure

- Menu items are few. Related pages are tabs inside one item. Items follow the person's role (`NAV` in `components/ui.tsx`).
- A page is a title with one line of help, then cards. What needs action comes first.

## Components

| Component | Where | Rules |
|---|---|---|
| `Shell`, `SideNav` | `ui.tsx`, `nav.tsx` | Menu, top bar, account switcher, tabs |
| `Head`, `Empty`, `Status`, `Table`, `Totals`, `Money`, `DealFacts` | `ui.tsx` | An empty state says what to do next. Status is a word, not a colour alone |
| `Form`, `Field` | `form.tsx` | Keeps what was typed when refused, and says why. `danger` asks first |
| `Open` | `form.tsx` | A long form opens in a side panel, never inside a table row. Escape closes it and focus returns |
| `Steps` | `steps.tsx` | One step at a time for long forms |
| `Filters`, `Shelf` | `front.tsx` | Active filters show as removable chips |
| Loading, error, not found | `app/*/loading.tsx`, `app/error.tsx`, `app/not-found.tsx` | Every area has a placeholder while it loads |

## Words

Short sentences in the active voice. A button names what it does ("Request withdrawal", not "Submit"). An error says what to do.

## Checks

The browser tests open every page each role can reach, at 375, 768 and 1440 pixels, and fail on sideways scrolling or a WCAG 2.1 AA fault found by axe. Keyboard use of side panels has its own test.
