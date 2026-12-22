# Buying: orders, deliveries and invoices

## Who can use this feature?

Office and Admin users. Engineers do not see Buying.

## The Overview

**Buying** opens on **Overview**, a board of what needs doing next, left to right:

1. **To send**: orders written but not yet sent to the supplier.
2. **On its way**: orders sent, with something still to come.
3. **Needs an invoice**: delivered orders with no invoice yet.
4. **To pay**: invoices that are in but not yet paid.

Each card leads with the supplier. Select it to open that order or invoice. The other tabs (Orders, Reorder, Invoices, Suppliers)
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

## Start an order

Select **New order** at the top of Buying, choose the supplier it is for, then pick the parts and
how many packs of each. It stays a draft until you have sent it from your own email. The Reorder
tab does the same thing for everything that is running low at once.

## Confirm a delivery

Whenever something arrives, select **Confirm delivery** on its card in the Buying overview (or on
the order itself).

1. A box opens for that order. Enter how many of each line came, and choose where it goes.
2. Select **Add to stock**. The stock is added at once, and the order becomes **Some still to come**
   or **All delivered** by itself.

If it was not on any order, use **Add stock** on the Stock pages to open [Goods in](add-stock.md).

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
