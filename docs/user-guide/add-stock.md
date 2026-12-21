# Goods in: adding stock from photographs

## Who can use this feature?

Office and Admin users, and only when your administrator has turned assisted stock capture on.
When it is off, **Goods in** does not appear and the camera never offers to add a photo to it.
Deliveries that were on an order are confirmed from the order or from the Buying overview; see
[Buying](buying.md). Use Goods in, with **Add stock** on the Stock pages, for stock that was not on
any order, and for stock you already hold that is not in StockControl yet.

Nothing you do here changes stock until you select **Add**.

## The idea

Goods in is one list. Photograph or scan what has arrived, one item at a time, and each item
becomes a line. StockControl fills in what it already knows, and you only deal with the lines it
could not settle. Then you add everything to stock with one press.

## Add a delivery

1. Open **Add stock** at the top of the Stock pages.
2. Choose **Receiving into** and pick the store. StockControl remembers it for next time on this
   browser, and picks it for you when there is only one store.
3. Choose **Scan or photograph** to open the camera, or **Choose photos** to use pictures you
   already have. The camera stays open between items, so you can go through the whole delivery
   without leaving it. Use **Another angle** to add more photos to the same item.
4. A barcode or QR code that matches an item in the catalogue is filled in straight away, at no
   cost. Everything else is held on the list as "Not identified yet".
5. Set the quantity on each line with the **+** and **−** buttons.
6. Choose **Identify N with AI**. This is the only step that sends photos anywhere, and the
   button says which service and model will read them. Each photo is read once, and the press
   uses AI credit. Barcodes the catalogue already knows are not sent.
7. Check what came back. A line marked **Check this** has a best guess and a few alternatives.
   Choose **Yes, that's it**, tap an alternative, or choose **Type the name** to say what it is
   yourself. When several lines are waiting for a yes, **Yes, these N look right** accepts them
   all at once.
8. If a line is about to create a new item, **Already in your catalogue?** lists up to three
   items you already hold that look like it, as you type and for what the AI read. Choose one
   to add to that item instead, so the same part is not created twice. This search is free and
   sends nothing anywhere.
9. Choose **Add N items to the store**. Lines that are added are marked as such. A line that
   cannot be added stays on the list with the reason, and the rest still go in.

## Several intakes at once

Each delivery is an **intake**: one list, going into one store. You can have as many open as you
like, for example one for the van while the workshop's is still being read.

- **Intake name** at the top of the list is yours to set ("Van 2 delivery"). Left blank, it is
  called after the store and the time it was started.
- **New intake** starts another one. Reading and adding carry on in the background for the ones
  you are not looking at.
- Once there is more than one, a list shows each intake with what it is waiting for, such as
  "Reading 3 of 5", "2 need you" or "4 ready to add". Choose one to switch to it. On a phone the
  list is behind the button at the top, which also warns you when another intake needs you.
- When everything on an intake has been added it moves to **History** by itself. Open it to see
  what went into stock and when, and choose **Start a new intake from this** for the next
  delivery to the same place, with the same name and store. History keeps the last 30 days.
- Intakes are private to the person who started them. Photographs that have not been sent yet
  live only on the device they were taken on, so they are not on an intake you open elsewhere.

## Typing instead of using AI

AI is optional. Nothing is ever sent unless you press **Identify**, and you can keep a photograph
out of it:

- **Type it myself** on a line takes that photograph out of the next **Identify** press. Type the
  name (the catalogue matches still appear as you type) and add it as usual. The photograph never
  leaves your device. **Read again** in the line's menu puts it back for AI if you change your mind.
- **Use AI to read photos** at the top of the page switches AI off for you on this browser. The
  Identify button disappears, every photographed item waits for you to type what it is, and the
  setting is remembered until you switch it back on.

## The menu on each line

The **⋮** menu on a line offers:

- **Add another photo** for a better look at the same item.
- **Read again** to send the photos once more. This uses a little more AI credit.
- **Edit details** to change the name, the unit it is counted in, or the part number.
- **Remove from the list**.

If the part number you typed already belongs to an item in the catalogue, StockControl says so and
offers **Use** that item or **Add as a new item anyway**.

## From the Assistant or the scan button

- **Scan an item** on the global camera still opens the catalogue record directly when it
  recognises the label. When it does not, choose **Add to Goods in** to bring the photographs onto
  the list. Nothing is sent for recognition until you press **Identify** there.
- If you attached photos to an Assistant message, choose **Start photo receipt** on its reply to
  bring the photos and any suggested details onto the list. Lines the Assistant suggested are
  marked **Suggested by the Assistant**, and you still say **Yes, that's it**. You can reuse the
  photos while the chat is open. If you have reopened the conversation from history, attach the
  photos again.

## Pick up where you left off

The list is kept on the server, so you can close the page while photos are being read and come back
to the same list, from any browser you sign in to. Quantities you typed and the store you chose are
remembered on the browser where you entered them; each intake keeps its own name and store on the server. **Stock movements** in **Activity** shows the
additions. Recognition photographs are cleared after the item is added, removed or expires.

## Check the suggestion

StockControl offers a best guess and up to three alternatives for each item.

- A suggestion that comes with a barcode or a very clear label is trusted more.
- A suggestion from a photograph alone always asks for your yes first.

Each guess is based on something StockControl can point to, such as a barcode or the text on a
label. An archived item cannot receive stock; open it from the inventory first to bring it back
into use.

## When something goes wrong

- **Identify is greyed out** — AI is not switched on, or the monthly AI spending limit has been
  reached. The reason is shown under the button, and your administrator can change either.
- **The photos could not be sent** — they are still on the line. Choose **Try again** on that line,
  or press **Identify** again to send everything that is waiting.
- **The AI could not read this** — the line says why, in the provider's own words, such as an
  expired API key, a used-up account or a busy service. A key or account problem is for your
  administrator to mend; once it is, choose **Try again**. Trying again is a press like
  **Identify**, so it may use AI credit.
- **Could not tell what this is** — the AI answered but could not recognise the item. Add another
  photo, use **Read again**, or choose **Type the name**.
- **A line says it expired** — it waited too long and its photographs were cleared away.
  Photograph it again.
- **StockControl cannot reach the server** — nothing has been lost. Check your connection; the page
  keeps trying.
- Until the photos have been sent, keep the page open: they are held on your device. Once reading
  has started you can leave and come back.
