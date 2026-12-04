# Adding stock from photographs

## Who can use this feature?

Office and Admin users, and only when your administrator has turned assisted stock capture on.
When it is off, **Intake** does not appear in navigation or on the inventory page, and the
camera never offers to identify a photo.

Nothing you do here changes stock until you select **Confirm receipt**.

## Count a shelf for opening stock

Choose **Count a shelf** in Intake, then pick the storage location. The location stays pinned
while you scan or photograph stock. **Switch shelf** changes the location for future scans.
Pending counts resume from the same browser after you leave Intake.

- Scan a known part and enter the **Total on shelf**. A repeat scan shows the previous count.
  Change the total or tap **+1**, then select **Save and scan next** to continue.
- For an unidentified item, add a photo and choose **Count, then identify with AI**. Enter the
  count while you have the part in hand. Once the photo finishes uploading you can keep scanning
  while recognition runs. When you review it later, the quantity and shelf are already filled in.
- Choose **Review count** to check and confirm the recognised stock together. Items needing a
  match stay in Intake. A saved opening count establishes the first balance for an item at that
  location. If it already has stock history there, use **Correct count** on the inventory item.

## Start a photo receipt

1. Open **Intake** in navigation or on Inventory.
2. Choose **Add photos**. Take a photo or select one you already have. **Another angle** lets you add more photos of the same item.
3. If a barcode or QR code matches an active item, StockControl opens a receipt for it. Otherwise choose **Identify with AI** for suggestions or **Enter details manually** to fill in the item yourself.

Choosing **Identify with AI** sends the photos for recognition and may use AI credit. Opening the camera, choosing photos and entering details manually do not send photos for recognition. The global **Scan an item** button still opens the catalogue record directly when it recognises the label.

If you attached photos to an Assistant message, choose **Start photo receipt** on its reply to bring the photos and any suggested details into this page. You can reuse the photos while the chat is open. If you have reopened the conversation from history, attach the photos again.

## Find work in progress

**Add photos** is available even when other items are waiting. Choose **Default store** from the intake menu to set the receiving store for this batch on the same browser. You can change the location on each receipt.

- **Ready to review** — choose **Review** to check the suggested item.
- **Processing** — recognition continues after you leave the page.
- **Drafts** — choose **Resume**. Your item selection, editable fields, quantity and location are saved on the browser where you entered them.
- **Needs attention** — retake the photo, remove the entry, or start a manual receipt.

**Stock movements** in **Activity** shows confirmed receipts. Recognition photos are cleared after confirmation, removal or expiry.

## Use a suggestion from Assistant or ChatGPT

Ask Assistant or the StockControl ChatGPT plugin to go through your ready review queue and fill in
product details. This saves editable suggestions on the relevant receipts. Open a marked receipt
and choose **Use AI suggestion** to apply the fields or catalogue match. If you already started
editing, **Fill empty fields** keeps the product details you typed and fills only the blanks.
Quantity, location and stock confirmation are still yours.

## Check the suggestion

StockControl shows up to five suggestions. The one it considers most likely is marked **Best
match**.

- **Strong** — the evidence points clearly at this item.
- **Possible** — it matches, but check it before confirming.
- **Weak** — a long shot; check it carefully.

Each suggestion lists what it was based on, such as a barcode or the text on a label. **Show
analysis details** lists everything that was checked, for every photograph.

Select the correct suggestion. If none is right, select **Enter details manually** and type the item in
yourself.

An archived item is shown but cannot receive stock. Use **Open this item** to bring it back into
use first.

Choose **Review later** to return to the list. While StockControl is reading photos, you can choose **Photograph another item**.

## Confirm the receipt

The confirmation screen shows the item, its reference, how it is counted, and how much is on hand
now. Enter the quantity and check the store, then read the summary line before selecting **Confirm
receipt**.

Choose **Save draft and return** if you need to come back. Confirmation shows the item, quantity and store. Select **View this item** to check its record or **Add another item** to continue receiving.

## When something goes wrong

- **The photos could not be sent** — they are still on screen. **Send them again** retries with the
  same photos; **Discard these photos** throws them away.
- **This item was not recognised** — photograph it again, or add it from inventory without
  photographs. This appears when AI is not switched on, the monthly AI spending limit has been reached, or the
  AI service could not give an answer, which your administrator can confirm.
- **This item expired** — it waited too long and its photographs were cleared away. Photograph it
  again.
- **StockControl cannot reach the server** — nothing has been lost. Check your connection; the page
  keeps trying, and **Check now** retries immediately.
- Before photos have finished uploading, keep the page open. Once recognition has started, you can leave and return to the item.
