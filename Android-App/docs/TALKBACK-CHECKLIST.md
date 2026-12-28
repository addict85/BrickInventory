# TalkBack check on a device

*[Deutsch](TALKBACK-CHECKLIST.de.md) · English*

> **No results yet.** Nobody has walked through this list on a device; the table at the end is empty.

The automatic checks (Accessibility Test Framework in the Robolectric tests, Lint) find missing
labels, too small touch targets and weak contrast. Whether the app can be *operated* with TalkBack –
order, announcements, feedback – is shown only by a walk-through on a device. This list leads through the
main flows; the results go into the table at the end.

The expected announcements are given by meaning: depending on the version TalkBack adds the role (“button”,
“edit box”), the state (“selected”, “off”) and hints (“double-tap to activate”).
What is checked is that the **content** is right, not the exact wording. The German version of this page
lists the German interface texts; with the device in English, the English texts of the app are announced.

## Short version: 30 minutes

The path of a normal day, in this order. Tick each line: works / works with trouble / does not work.

| Min. | Steps | The question |
| --- | --- | --- |
| 0–5 | Preparation 1, 3, 4 | |
| 5–10 | 1.1, 1.5–1.9 | Can you sign in without looking at the screen? |
| 10–15 | 2.1–2.3, 2.5 | Do you find a set by its name? |
| 15–20 | 3.1, 3.4–3.6 | Can you change a quantity, delete, and **reach "Undo" in time**? |
| 20–25 | 4.1, 4.2, 4.5 | Can you add a set and hear that it worked? |
| 25–30 | 5.2, 5.4, 6.1, 6.2 | Do you understand a part and the value of the collection? |

Do one of the paths with the screen dark (TalkBack has a setting to hide the screen). Enter what
you did in the results table and note "short" in the column "App version".

## Preparation

1. Device with Android 13 or newer, language *Deutsch (Schweiz)* or *English*, default font size. A second walk-through
   with the largest font is desirable (column “Large font”).
2. Test server with an account that has at least five sets, some parts and minifigures, a voucher with a PIN
   and an active share (e.g. the sample account from `Web-App/scripts/ops/profile-account.js`).
3. Install the app fresh (release or `benchmarkRelease` build), do not sign in yet.
4. Switch on *Settings → Accessibility → TalkBack*. Gestures: swipe right/left = next/previous
   element, double-tap = activate, swipe with two fingers = scroll, *swipe down, then left* = back.
5. Optional: *TalkBack settings → Advanced → Developer settings → Display speech output*; then
   every announcement can be read and copied into the table.

## 1. Sign-in

| Step | Action | Expected announcement / behaviour |
| --- | --- | --- |
| 1.1 | Open the app | Focus on the title “Server setup” (heading) |
| 1.2 | Swipe on | “Scan QR code, button”, then the hint where the web app shows the code |
| 1.3 | Swipe to “Address”, double-tap, dictate or type the address | “Address, edit box”, then the help text with an example address |
| 1.4 | Enter a wrong address, “Next” | The error message (“Address not found …” or “No BrickInventory Manager is running at this address.”) is announced **without a focus change** |
| 1.5 | Correct address, “Next” | Focus on “Sign in to your server” (heading) |
| 1.6 | User name and password | “User name or email, edit box”; “Password, edit box”; the password is not read out |
| 1.7 | Swipe to the eye icon | “Show password, button”; after a double-tap “Hide password” |
| 1.8 | Wrong password, “Sign in” | “User name, password or code wrong.” is announced |
| 1.9 | Correct password, “Sign in” | After loading, focus in the collection; any hint about the app lock is read out and can be closed |

## 2. Gallery (collection)

| Step | Action | Expected announcement / behaviour |
| --- | --- | --- |
| 2.1 | Swipe through the bottom bar | Every tab with name and state: “Collection, selected”, “Finance”, “Catalog”, “Wishlist”, “More” |
| 2.2 | Search field | “Search…, edit box”; after input “Clear search, button” appears |
| 2.3 | A set tile | **One** focus per tile with name, “Set 10305”, year, number of parts, number in the collection and value – not every field on its own |
| 2.4 | Scroll with two fingers | The list scrolls, TalkBack announces the position; no tile is skipped |
| 2.5 | Search without results | “No results for «…»” is announced |
| 2.6 | Make a change without a network (flight mode) | The tile says “Change waiting for the connection” |

## 3. Set detail

| Step | Action | Expected announcement / behaviour |
| --- | --- | --- |
| 3.1 | Double-tap a tile | Focus on the set name (heading); the “Back” button is labelled |
| 3.2 | Image | “Enlarge image, button” |
| 3.3 | Menu at the top right | “More actions for <set>, button”; the menu entries can be reached one by one |
| 3.4 | Change quantity | “Increase quantity” / “Decrease quantity”; the new value is announced |
| 3.5 | Delete the set | “Delete <set>”; afterwards a snackbar with “Undo” that TalkBack reads out and that stays long enough to reach it |
| 3.6 | Back gesture | Focus returns to the tile in the gallery, not to the start of the list |

## 4. Adding a set

| Step | Action | Expected announcement / behaviour |
| --- | --- | --- |
| 4.1 | “Add set” in the gallery | The button is labelled; focus in the dialog on the title “Add set” |
| 4.2 | Enter a set number | Field with a label; invalid number: the error message is announced |
| 4.3 | “Scan barcode” | The first time the purpose of the camera, then “Allow”; in the scanner “Light on”, “Type number”, “Close” reachable |
| 4.4 | Barcode recognised | “Recognised: <number>” is announced without a focus change |
| 4.5 | Create the set | Progress and result (“… added” or an error) are announced; focus is not lost |

## 5. Parts

| Step | Action | Expected announcement / behaviour |
| --- | --- | --- |
| 5.1 | “Collection”, then “Parts” in the switcher at the top | The figures at the top are read as a group with value and label |
| 5.2 | Open the filter | Filter sheet: colour, category, spare parts each with a label and the current value; close reachable |
| 5.3 | Swipe through the list | Colour headers are announced as headings (jump from colour to colour with heading navigation) |
| 5.4 | A parts row | **One** focus with name, “Part 3001”, colour and quantity |
| 5.5 | Double-tap the row | Detail dialog: “Open details”, then the sets that contain the part |
| 5.6 | Delete an own part | The snackbar with “Undo” is read out |
| 5.7 | “Collection”, then “Minifigures” in the switcher | Tile with name, “Figure sw0001” and quantity in one focus |

## 6. Finances and vouchers

| Step | Action | Expected announcement / behaviour |
| --- | --- | --- |
| 6.1 | Tab “Finance” | Value tiles with amount and label in one focus; amounts with currency |
| 6.2 | Price chart | Has a description (period, value development), is not skipped as an empty image |
| 6.3 | “More” → “Vouchers” | Focus on “Vouchers” (heading); “Add voucher” reachable |
| 6.4 | Voucher card | Of the number only the last digits are read, the PIN not at all; “Show PIN, button” |
| 6.5 | “Show PIN” | First the device lock (fingerprint/PIN), then the PIN is read |
| 6.6 | “Copy PIN of voucher <number>” | Confirmation as a snackbar; the PIN itself is **not** read out (Android 13+: clipboard marked as sensitive) |
| 6.7 | Menu of a card | “Actions for voucher <number>”; balance, PDF, edit, delete reachable one by one |
| 6.8 | App into the background and back | The plain-text PIN is hidden again |

## 7. Share

| Step | Action | Expected announcement / behaviour |
| --- | --- | --- |
| 7.1 | “More” → “Account & settings” → “Shares” | Focus on “Shares”; the subtitle is read |
| 7.2 | “Invite a person” | Fields “Email address”, “Name of the person”, “Your name in the invitation” labelled |
| 7.3 | “What they may see” | Every area as a switch/checkbox with state (“on”/“off”) |
| 7.4 | “Invite” | “Invitation sent to <address>.” is announced |
| 7.5 | List “Your shares” | One focus per share with name, status (“active”), “valid until …”, “last opened …” |
| 7.6 | Guest view (open the invitation link on a second device) | Code entry labelled; afterwards the same announcements as in gallery and parts, without edit buttons |

## 8. Across the app

| Step | Action | Expected announcement / behaviour |
| --- | --- | --- |
| 8.1 | Trigger the app lock (wait for the lock time) | “BrickInventory is locked”; “Unlock” reachable; nothing of the app behind it is focusable |
| 8.2 | App overview (recents) | Preview is covered; TalkBack reads no content from the preview |
| 8.3 | Dialogs in general | Focus jumps into the dialog and after closing back to the triggering element |
| 8.4 | Loading indicators | A running fetch is announced (“loading …”), not silent |

## Results

Per step: **OK**, **Defect** (short description of what TalkBack actually says) or **n/c** (not checked,
with reason). A defect is filed as an issue with the step number.

| Date | Device / Android | TalkBack version | App version | Reviewer |
| --- | --- | --- | --- | --- |
| | | | | |

| Step | Result | Large font | Actual announcement / remark | Issue |
| --- | --- | --- | --- | --- |
| 1.1 – 1.9 Sign-in | | | | |
| 2.1 – 2.6 Gallery | | | | |
| 3.1 – 3.6 Set detail | | | | |
| 4.1 – 4.5 Adding a set | | | | |
| 5.1 – 5.7 Parts and minifigures | | | | |
| 6.1 – 6.8 Finances and vouchers | | | | |
| 7.1 – 7.6 Share | | | | |
| 8.1 – 8.4 Across the app | | | | |

Record deviations of individual steps below the table with the step number (e.g. “3.5: snackbar disappears
before TalkBack reaches it”).
