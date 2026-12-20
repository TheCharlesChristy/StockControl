# Buying: orders, deliveries and invoices

## Who can use this feature?

Office and Admin users. Engineers do not see Buying.

## The Overview

**Buying** opens on **Overview**, a board of what needs doing next, left to right:

1. **To send**: orders written but not yet sent to the supplier.
2. **Waiting for delivery**: orders sent, with something still to come.
3. **Needs an invoice**: delivered orders with no invoice yet.
4. **To check and pay**: invoices that are in but not yet paid.

Select a card to open that order or invoice. The other tabs (Orders, Reorder, Invoices, Suppliers)
hold the full lists.

## What an order says

| Status                 | Meaning                                                |
| ---------------------- | ------------------------------------------------------ |
| **Not sent yet**       | Written, but you have not told the supplier.           |
| **Ordered**            | Sent to the supplier. Nothing has arrived yet.         |
| **Some still to come** | Part of it has arrived and the rest is still expected. |
| **All delivered**      | Everything on the order has arrived.                   |
| **Cancelled**          | Will not be delivered.                                 |

Select **I have sent this order** on the order page once the supplier has it. Orders that are not
sent yet still count as on order when StockControl works out what to reorder.

## Book in a delivery

Use **Book in a delivery** (on Stock, on Buying, and on each order) whenever something arrives.

1. The page lists the orders waiting for delivery. Select the one that arrived.
2. Enter how many of each line came, and choose where it goes.
3. Select **Add to stock**. The stock is added at once, and the order becomes **Some still to come**
   or **All delivered** by itself.

If it was not on any of those orders, select **It is not on any of these** at the bottom. With
assisted stock capture on, **Photograph or add by hand** opens [Goods in](add-stock.md). With it
off, you search for the part and add it to its own page.

## Invoices

Open an order and choose **Add an invoice**, or use **Invoices** under Buying. Then choose how you
have it:

- **Photo or file**: upload the photo or PDF. **Read this invoice** can fill the lines in for you,
  but it uses AI credit, so it only runs when you press it.
- **Type it in**: for an invoice you cannot upload. Select **Fill the lines from this delivery** to
  start from what was booked in, then correct the prices. You can add the photo or PDF later with
  **Add the photo or PDF**.

Check the lines against the paper, then select **Save and mark as checked**. A checked invoice is
**To pay**; mark it paid when it is. Use **Query with supplier** if something is wrong, and
**Cancelled** for an invoice that no longer counts.
