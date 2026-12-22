# Item details

An item detail page is available to every role at `/inventory/:itemId`. It is the main place to
inspect one item, perform direct stock operations, request stock, print a label, and open history.

## Understand the page

The large number at the top is what is **free to take**: stock in stores that is not set aside for a job.
Beneath it, one line gives the rest:

- **set aside for jobs**: stock held for open jobs but not yet taken.
- **out on job sites**: stock already taken to jobs.
- **in vans**: stock with engineers, which cannot be set aside (shown only when there is some).

The main buttons are the ones people use most: **Add stock** (Office and Admin), **Take from store**
and **Request stock**. **More** holds **Set aside for a job**, and for Office and Admin
**Move to another store**, **Fix the count**, **Edit its details** and **Archive this part**.

**Where it is** has one line for each place that holds the part. The blue label is the
location's code, the same one that is on the shelf. Office and Admin can press **Fix the count** on
the line that is wrong. Above the lines, a small plan shows the shelf in blue. Press it to see the
whole map. There is no plan for a part whose store has not been drawn on a map. Photos (**Show photos**),
**Cost** and **Label, QR code and barcode** are closed until you open them; **Print label** is inside
the last one. **Last movements** shows the latest five, with where each one came **From** and went
**To**, and a link to the full log.

## Direct stock operations

Office and Admin users have the full stock controls. Engineers can use **Take from store**, but do
not receive, transfer, adjust, or edit catalogue records.

### Add stock — Office and Admin

1. Select **Add stock**.
2. Choose a store in **Location**.
3. Enter **Quantity**.
4. Select **Add stock**.

Adding increases what is in stores and free to take. It can only target an active Store location.
For a whole delivery, use **Confirm delivery** on its order instead.

### Take stock out — all roles

1. Select **Take from store**.
2. Choose the location holding the stock.
3. Enter **Quantity**.
4. Select **Take from store**.

The available amount at the selected location is shown in the dialog. StockControl refuses an issue
that would take the location below zero, and no partial change is made.

### Move to another store — Office and Admin

1. Open **More** and select **Move to another store**.
2. Choose **From location** and **To location**.
3. Enter **Quantity**.
4. Select **Move stock**.

The total remains unchanged; the quantity moves from one store to another.

### Fix the count — Office and Admin

1. Select **Fix the count** beside the place that is wrong, or open **More** and select it there.
2. Check **Location**.
3. Enter the complete new count in **Total counted**. This replaces the recorded quantity; it is
   not added to it.
4. Enter a **Reason**.
5. Select **Save new count**.

The reason and your name are recorded in the transaction history.

## Request stock — all roles, normally used by Engineers

1. Select **Request stock**.
2. Enter the required **Quantity** in the item’s unit.
3. In **Where will you use it?**, choose an open job or leave **General stock request** selected.
4. Add an optional note, such as why the stock is needed or when it is required.
5. Select **Send request**.

A pending request changes no stock. If an Office or Admin user approves a request named for a job,
the approved quantity becomes a reservation for that job. A general request records demand without
creating a reservation.

## Catalogue and photos — Office and Admin

Open **More** and select **Edit its details** to change the name, unit, barcode,
manufacturer part number, or low-stock minimum. The item reference and its history do not change.

The item photo section allows up to ten photos. Select **Add photos**, choose PNG or JPEG files,
then use the photo controls to set a **Primary photo** or remove a photo. The primary photo appears
where the item is referenced elsewhere in the app.

Select **Archive this part** to take an item out of normal use while keeping its history. Archived items
cannot be added to, taken from a store, or set aside and are labelled as Archived in lists.

## Labels and history

- The page displays a QR code linking to the item and a barcode when available.
- Select **Print label** to print the item’s name, reference, QR code, and barcode in the print label
  layout.
- Select **See the full log** to open Transactions filtered to this item.

Office and Admin users see **Last movements** with who made each one. Engineers see **What you
moved**, limited to their own actions.

Related: [Parts](inventory.md), [Jobs](jobs.md), [Stock requests](stock-requests.md),
[Transactions](transactions.md), [Scanning items](scan-an-item.md).
